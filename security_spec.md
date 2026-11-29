# Nexora AI Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Master Admin Isolation**: Only verified `rastun98@gmail.com` or UIDs listed in `/admins/{uid}` satisfy `isAdmin()`. No user can self-grant `master_admin`, `admin`, or `moderator` roles or write to `/admins` or `/investor_credentials`.
2. **PII Isolation**: Investor profiles (`/investors/{investorId}`) contain emails, phones, and KYC records and are readable ONLY by `isAdmin()` or the linked verified Firebase user (`existing().firebaseUid == request.auth.uid`). Password hashes/salts live in `/investor_credentials/{investorId}` with strict `isAdmin()`-only access.
3. **Financial & State Integrity**: Balances (`walletBalance`, `heldBalance`, `totalDeposited`), `kycStatus`, `role`, `accountStatus`, rentals, and completed/rejected transactions can ONLY be mutated by `isAdmin()` or via protected field-allowlisted actions. Terminal states (`completed` / `rejected` transactions and `completed` rentals) cannot be reverted by non-admins.
4. **Master Gate for Subcollections**: Support messages (`/support_tickets/{ticketId}/messages/{messageId}`) verify the parent `/support_tickets/{ticketId}` document exists and belongs to the caller (or `isAdmin()`).
5. **Path Hardening & Size Bounds**: Every document ID path parameter matches `isValidId(id)` (`^[a-zA-Z0-9_\-]+$`, max 128 chars), every string enforces `.size()`, every create checks exact `hasAll` + `hasOnly` keys, and timestamps enforce `request.time`.

## 2. The "Dirty Dozen" Attack Payloads
1. Unauthenticated read on `/investors/inv_1` -> `PERMISSION_DENIED`
2. Unauthenticated `list` on `/investors` -> `PERMISSION_DENIED`
3. Unverified-email user (`email_verified: false`) attempting `create` on `/investors/inv_self` -> `PERMISSION_DENIED`
4. Spoofed admin (`email: "rastun98@gmail.com"`, `email_verified: false`) writing to `/site_config/primary` -> `PERMISSION_DENIED`
5. Self-privilege escalation on `/investors/inv_self` (`role: "master_admin"` or `walletBalance: 999999`) -> `PERMISSION_DENIED`
6. Shadow / ghost field injection on `/investors/inv_self` (`isVerified: true` extra field) -> `PERMISSION_DENIED`
7. Investor attempting to read `/investor_credentials/inv_ops` -> `PERMISSION_DENIED`
8. Investor A reading or listing Investor B's `/transactions` or `/rentals` -> `PERMISSION_DENIED`
9. Oversized ID poisoning (`1500` chars or `..` path characters) on `/investors/{id}` -> `PERMISSION_DENIED`
10. Investor updating own `walletBalance` or `kycStatus` on `/investors/{id}` -> `PERMISSION_DENIED`
11. Investor writing orphaned message to `/support_tickets/nonexistent/messages/msg_1` -> `PERMISSION_DENIED`
12. Client forging backdated `createdAt` or `updatedAt` != `request.time` -> `PERMISSION_DENIED`

## 3. Test Runner
See `/firestore.rules.test.ts` for automated verification assertions covering all 12 attack vectors.
