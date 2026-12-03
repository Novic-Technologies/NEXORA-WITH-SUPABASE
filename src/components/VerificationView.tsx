import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  ArrowLeft,
  BadgeCheck,
  Camera,
  CheckCircle2,
  Clock,
  FileCheck2,
  ShieldAlert,
  Upload,
} from 'lucide-react';
import { submitVerificationRecords } from '../lib/api.ts';
import { useI18n } from '../lib/i18n.tsx';
import { compressImageToDataUrl } from '../lib/imageUpload.ts';
import type { IdentityDocType, InvestorProfile } from '../types.ts';
import { LanguageSelector } from './LanguageSelector.tsx';

interface VerificationViewProps {
  investor: InvestorProfile;
  onBack: () => void;
  onUpdated: (investor: InvestorProfile) => void;
}

const DOC_TYPES: IdentityDocType[] = [
  'National ID',
  'Passport',
  'Driver License',
];

const FUND_SOURCES = [
  'Business Revenue & Operations',
  'Employment / Salary Income',
  'Crypto & Investment Portfolio',
  'Corporate Treasury Reserve',
  'Personal Savings',
];

const CAPACITY_BRACKETS = [
  '$1,000 – $10,000',
  '$10,000 – $50,000',
  '$50,000 – $250,000',
  '$250,000+',
];

export function VerificationView({
  investor,
  onBack,
  onUpdated,
}: VerificationViewProps) {
  const { t, fmt, formatDateTime, translateServerMessage } = useI18n();
  const existing = investor.verification;

  const [avatarUrl, setAvatarUrl] = useState<string>(investor.avatarUrl || '');
  const [documentType, setDocumentType] = useState<IdentityDocType>(
    existing?.documentType || 'National ID'
  );
  const [documentNumber, setDocumentNumber] = useState(existing?.documentNumber || '');
  const [frontImageUrl, setFrontImageUrl] = useState(existing?.frontImageUrl || '');
  const [backOrSelfieUrl, setBackOrSelfieUrl] = useState(
    existing?.backOrSelfieUrl || ''
  );

  const [sourceOfFunds, setSourceOfFunds] = useState(existing?.sourceOfFunds || '');
  const [annualCapacity, setAnnualCapacity] = useState(existing?.annualCapacity || '');
  const [financialProofUrl, setFinancialProofUrl] = useState(
    existing?.financialProofUrl || ''
  );
  const [financialProofNote, setFinancialProofNote] = useState(
    existing?.financialProofNote || ''
  );

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [editingVerified, setEditingVerified] = useState(false);

  useEffect(() => {
    if (investor.kycStatus === 'verified') {
      setEditingVerified(false);
    }
    if (investor.avatarUrl) {
      setAvatarUrl(investor.avatarUrl);
    }
    if (existing) {
      setDocumentType(existing.documentType || 'National ID');
      setDocumentNumber(existing.documentNumber || '');
      setFrontImageUrl(existing.frontImageUrl || '');
      setBackOrSelfieUrl(existing.backOrSelfieUrl || '');
      setSourceOfFunds(existing.sourceOfFunds || '');
      setAnnualCapacity(existing.annualCapacity || '');
      setFinancialProofUrl(existing.financialProofUrl || '');
      setFinancialProofNote(existing.financialProofNote || '');
    }
  }, [investor.kycStatus, investor.avatarUrl, existing]);

  const handleImagePick = async (
    e: ChangeEvent<HTMLInputElement>,
    setter: (val: string) => void,
    maxDim = 960
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    try {
      const dataUrl = await compressImageToDataUrl(file, maxDim, 0.82);
      setter(dataUrl);
    } catch (err) {
      setError(
        err instanceof Error
          ? translateServerMessage(err.message)
          : t.verification.errSubmit
      );
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setSuccessMsg(null);

    if (!avatarUrl) {
      setError(t.verification.errPhotoRequired);
      return;
    }
    if (documentNumber.trim().length < 4) {
      setError(t.verification.errDocNumber);
      return;
    }
    if (!frontImageUrl || !backOrSelfieUrl) {
      setError(t.verification.errIdPhotos);
      return;
    }

    setSubmitting(true);
    try {
      const res = await submitVerificationRecords({
        avatarUrl,
        documentType,
        documentNumber: documentNumber.trim(),
        frontImageUrl,
        backOrSelfieUrl,
        sourceOfFunds: sourceOfFunds || undefined,
        annualCapacity: annualCapacity || undefined,
        financialProofUrl: financialProofUrl || undefined,
        financialProofNote: financialProofNote.trim() || undefined,
      });
      onUpdated(res.investor);
      setEditingVerified(false);
      setSuccessMsg(t.verification.successMsg);
    } catch (err) {
      setError(
        err instanceof Error
          ? translateServerMessage(err.message)
          : t.verification.errSubmit
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="pb-8 space-y-4">
      <header className="sticky top-0 z-30 h-14 px-4 bg-white/95 dark:bg-[#0F172A]/95 backdrop-blur-md border-b border-[#E5E7EB] dark:border-[#1E293B] flex items-center justify-between gap-2">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            aria-label={t.common.back}
            className="w-8 h-8 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#1E293B] flex items-center justify-center text-[#111827] dark:text-[#F8FAFC] shrink-0 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4 rtl:rotate-180" />
          </button>
          <div className="min-w-0">
            <h1 className="font-display text-base font-bold text-[#111827] dark:text-[#F8FAFC] truncate">
              {t.verification.headerTitle}
            </h1>
            <p className="text-[11px] text-[#6B7280] dark:text-[#94A3B8] truncate">
              {t.verification.headerSub}
            </p>
          </div>
        </div>
        <LanguageSelector variant="compact" />
      </header>

      <div className="px-4 space-y-4">
        <div
          className={`rounded-2xl border p-4 flex items-start gap-3 ${
            investor.kycStatus === 'verified'
              ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-900 text-emerald-950 dark:text-emerald-100'
              : investor.kycStatus === 'pending'
                ? 'bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-900 text-amber-950 dark:text-amber-100'
                : investor.kycStatus === 'rejected'
                  ? 'bg-red-50 dark:bg-red-950/50 border-red-200 dark:border-red-900 text-red-950 dark:text-red-100'
                  : 'bg-white dark:bg-[#111827] border-[#E5E7EB] dark:border-[#1E293B] text-[#111827] dark:text-[#F8FAFC]'
          }`}
        >
          <div className="mt-0.5 shrink-0">
            {investor.kycStatus === 'verified' ? (
              <BadgeCheck className="w-5 h-5 text-[#059669] dark:text-[#34D399]" />
            ) : investor.kycStatus === 'pending' ? (
              <Clock className="w-5 h-5 text-[#D97706] dark:text-[#FBBF24]" />
            ) : (
              <ShieldAlert className="w-5 h-5 text-[#2563EB] dark:text-[#60A5FA]" />
            )}
          </div>
          <div className="text-xs space-y-1 flex-1 min-w-0">
            <p className="font-semibold">
              {investor.kycStatus === 'verified'
                ? t.verification.statusVerifiedTitle
                : investor.kycStatus === 'pending'
                  ? t.verification.statusPendingTitle
                  : investor.kycStatus === 'rejected'
                    ? t.verification.statusRejectedTitle
                    : t.verification.statusUnverifiedTitle}
            </p>
            <p className="text-[11px] opacity-85 leading-relaxed">
              {investor.kycStatus === 'verified'
                ? t.verification.statusVerifiedDesc
                : investor.kycStatus === 'pending'
                  ? t.verification.statusPendingDesc
                  : investor.kycStatus === 'rejected'
                    ? existing?.reviewNote || t.verification.statusRejectedDesc
                    : t.verification.statusUnverifiedDesc}
            </p>
          </div>
        </div>

        {investor.kycStatus === 'verified' && !editingVerified ? (
          <div className="rounded-2xl border border-emerald-200 dark:border-emerald-900 bg-white dark:bg-[#111827] p-4 space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-[#059669] dark:text-[#34D399] flex items-center justify-center shrink-0">
                  <CheckCircle2 className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-bold text-[#111827] dark:text-[#F8FAFC]">
                    {t.verification.approvedLockedTitle}
                  </p>
                  <p className="text-[11px] text-[#6B7280] dark:text-[#94A3B8]">
                    {t.verification.approvedLockedDesc}
                  </p>
                </div>
              </div>
              <span className="px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/60 text-[#059669] dark:text-[#34D399] text-[10px] font-bold uppercase shrink-0">
                {t.enums.kycStatuses.verified}
              </span>
            </div>

            {existing && (
              <div className="rounded-xl bg-[#F9FAFB] dark:bg-[#0F172A] border border-[#E5E7EB] dark:border-[#1E293B] p-3 space-y-1.5 text-[11px]">
                <p className="font-semibold text-[#111827] dark:text-[#F8FAFC]">
                  {t.enums.docTypes[existing.documentType] ?? existing.documentType} ·{' '}
                  <span className="font-mono" dir="ltr">
                    {existing.documentNumber}
                  </span>
                </p>
                {existing.reviewedBy && (
                  <p className="text-[#4B5563] dark:text-[#CBD5E1]">
                    {fmt(t.verification.reviewedByLabel, {
                      reviewer: existing.reviewedBy,
                    })}
                    {existing.reviewedAt
                      ? ` · ${formatDateTime(existing.reviewedAt)}`
                      : ''}
                  </p>
                )}
                {existing.reviewNote && (
                  <p className="text-[#6B7280] dark:text-[#94A3B8] italic">
                    “{existing.reviewNote}”
                  </p>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={() => setEditingVerified(true)}
              className="w-full h-10 rounded-xl border border-[#D1D5DB] dark:border-[#334155] bg-[#F9FAFB] dark:bg-[#1E293B] text-[#111827] dark:text-[#F8FAFC] text-xs font-semibold cursor-pointer"
            >
              {t.verification.updateDocumentsBtn}
            </button>
          </div>
        ) : (
        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          {investor.kycStatus === 'verified' && editingVerified && (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => {
                  setEditingVerified(false);
                  setError(null);
                }}
                className="text-xs font-semibold text-[#2563EB] dark:text-[#60A5FA] cursor-pointer"
              >
                {t.verification.cancelUpdateBtn}
              </button>
            </div>
          )}
          <div className="rounded-2xl border border-[#E5E7EB] dark:border-[#1E293B] bg-white dark:bg-[#111827] p-4 space-y-3">
            <p className="text-xs font-semibold text-[#111827] dark:text-[#F8FAFC]">
              {t.verification.step1Title}
            </p>
            <div className="flex items-center gap-3.5">
              <div className="w-16 h-16 rounded-full bg-[#F3F4F6] dark:bg-[#1E293B] border border-[#D1D5DB] dark:border-[#334155] overflow-hidden flex items-center justify-center shrink-0">
                {avatarUrl ? (
                  <img
                    src={avatarUrl}
                    alt={investor.fullName}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <Camera className="w-6 h-6 text-[#9CA3AF]" />
                )}
              </div>
              <div className="flex-1 space-y-1.5">
                <p className="text-[11px] text-[#6B7280] dark:text-[#94A3B8] leading-snug">
                  {t.verification.profilePhotoHint}
                </p>
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#111827] dark:bg-[#2563EB] text-white text-[11px] font-semibold cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  <span>
                    {avatarUrl
                      ? t.verification.replacePhoto
                      : t.verification.uploadProfilePhoto}
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => handleImagePick(e, setAvatarUrl, 480)}
                    className="sr-only"
                  />
                </label>
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-[#E5E7EB] dark:border-[#1E293B] bg-white dark:bg-[#111827] p-4 space-y-3.5">
            <p className="text-xs font-semibold text-[#111827] dark:text-[#F8FAFC]">
              {t.verification.step2Title}
            </p>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label
                  htmlFor="kyc-doctype"
                  className="block text-[11px] font-semibold text-[#374151] dark:text-[#CBD5E1] mb-1"
                >
                  {t.verification.docTypeLabel}
                </label>
                <select
                  id="kyc-doctype"
                  value={documentType}
                  onChange={(e) => setDocumentType(e.target.value as IdentityDocType)}
                  className="w-full h-10 px-2.5 rounded-xl border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                >
                  {DOC_TYPES.map((docType) => (
                    <option key={docType} value={docType}>
                      {t.enums.docTypes[docType]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  htmlFor="kyc-docnum"
                  className="block text-[11px] font-semibold text-[#374151] dark:text-[#CBD5E1] mb-1"
                >
                  {t.verification.docNumberLabel}
                </label>
                <input
                  id="kyc-docnum"
                  type="text"
                  dir="ltr"
                  required
                  value={documentNumber}
                  onChange={(e) => setDocumentNumber(e.target.value)}
                  placeholder="e.g. P9048217A"
                  className="w-full h-10 px-3 rounded-xl border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] font-mono text-xs text-[#111827] dark:text-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <label className="rounded-xl border border-dashed border-[#D1D5DB] dark:border-[#334155] bg-[#F9FAFB] dark:bg-[#0F172A] p-3 flex flex-col items-center justify-center text-center gap-1.5 cursor-pointer hover:border-[#2563EB] min-h-[116px] overflow-hidden">
                {frontImageUrl ? (
                  <img
                    src={frontImageUrl}
                    alt={t.verification.uploadIdFront}
                    className="w-full h-20 object-cover rounded-lg"
                  />
                ) : (
                  <Upload className="w-5 h-5 text-[#6B7280] dark:text-[#94A3B8]" />
                )}
                <span className="text-[11px] font-semibold text-[#111827] dark:text-[#F8FAFC]">
                  {frontImageUrl
                    ? t.verification.changeIdFront
                    : t.verification.uploadIdFront}
                </span>
                <input
                  type="file"
                  accept="image/*"
                  onChange={(e) => handleImagePick(e, setFrontImageUrl)}
                  className="sr-only"
                />
              </label>

              <label className="rounded-xl border border-dashed border-[#D1D5DB] dark:border-[#334155] bg-[#F9FAFB] dark:bg-[#0F172A] p-3 flex flex-col items-center justify-center text-center gap-1.5 cursor-pointer hover:border-[#2563EB] min-h-[116px] overflow-hidden">
                {backOrSelfieUrl ? (
                  <img
                    src={backOrSelfieUrl}
                    alt={t.verification.uploadBackSelfie}
                    className="w-full h-20 object-cover rounded-lg"
                  />
                ) : (
                  <Upload className="w-5 h-5 text-[#6B7280] dark:text-[#94A3B8]" />
                )}
                <span className="text-[11px] font-semibold text-[#111827] dark:text-[#F8FAFC]">
                  {backOrSelfieUrl
                    ? t.verification.changeBackSelfie
                    : t.verification.uploadBackSelfie}
                </span>
                <input
                  type="file"
                  accept="image/*"
                  onChange={(e) => handleImagePick(e, setBackOrSelfieUrl)}
                  className="sr-only"
                />
              </label>
            </div>
          </div>

          <div className="rounded-2xl border border-[#E5E7EB] dark:border-[#1E293B] bg-white dark:bg-[#111827] p-4 space-y-3.5">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-[#111827] dark:text-[#F8FAFC]">
                {t.verification.step3Title}
              </p>
              <span className="px-2 py-0.5 rounded bg-[#F3F4F6] dark:bg-[#1E293B] text-[10px] font-semibold text-[#6B7280] dark:text-[#94A3B8]">
                {t.common.optional}
              </span>
            </div>
            <p className="text-[11px] text-[#6B7280] dark:text-[#94A3B8] leading-relaxed">
              {t.verification.step3Desc}
            </p>

            <div className="grid grid-cols-1 gap-2.5">
              <div>
                <label
                  htmlFor="kyc-source"
                  className="block text-[11px] font-semibold text-[#374151] dark:text-[#CBD5E1] mb-1"
                >
                  {t.verification.sourceOfFundsLabel}
                </label>
                <select
                  id="kyc-source"
                  value={sourceOfFunds}
                  onChange={(e) => setSourceOfFunds(e.target.value)}
                  className="w-full h-10 px-2.5 rounded-xl border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                >
                  <option value="">{t.verification.selectSourcePlaceholder}</option>
                  {FUND_SOURCES.map((s) => (
                    <option key={s} value={s}>
                      {t.enums.fundSources[s] ?? s}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="kyc-cap"
                  className="block text-[11px] font-semibold text-[#374151] dark:text-[#CBD5E1] mb-1"
                >
                  {t.verification.annualCapacityLabel}
                </label>
                <select
                  id="kyc-cap"
                  value={annualCapacity}
                  onChange={(e) => setAnnualCapacity(e.target.value)}
                  className="w-full h-10 px-2.5 rounded-xl border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                >
                  <option value="">{t.verification.selectCapacityPlaceholder}</option>
                  {CAPACITY_BRACKETS.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <label className="rounded-xl border border-dashed border-[#D1D5DB] dark:border-[#334155] bg-[#F9FAFB] dark:bg-[#0F172A] p-3 flex items-center gap-3 cursor-pointer hover:border-[#2563EB]">
              {financialProofUrl ? (
                <img
                  src={financialProofUrl}
                  alt={t.verification.finProofAttached}
                  className="w-12 h-12 rounded-lg object-cover shrink-0"
                />
              ) : (
                <div className="w-10 h-10 rounded-lg bg-white dark:bg-[#1E293B] border border-[#E5E7EB] dark:border-[#334155] flex items-center justify-center shrink-0">
                  <FileCheck2 className="w-5 h-5 text-[#6B7280] dark:text-[#94A3B8]" />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-[#111827] dark:text-[#F8FAFC]">
                  {financialProofUrl
                    ? t.verification.finProofAttached
                    : t.verification.finProofAttach}
                </p>
                <p className="text-[10.5px] text-[#6B7280] dark:text-[#94A3B8]">
                  {t.verification.finProofHint}
                </p>
              </div>
              <input
                type="file"
                accept="image/*"
                onChange={(e) => handleImagePick(e, setFinancialProofUrl)}
                className="sr-only"
              />
            </label>

            <div>
              <label
                htmlFor="kyc-fin-note"
                className="block text-[11px] font-semibold text-[#374151] dark:text-[#CBD5E1] mb-1"
              >
                {t.verification.reviewerNoteLabel}
              </label>
              <input
                id="kyc-fin-note"
                type="text"
                value={financialProofNote}
                onChange={(e) => setFinancialProofNote(e.target.value)}
                placeholder={t.verification.reviewerNotePlaceholder}
                className="w-full h-10 px-3 rounded-xl border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
              />
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/60 px-3.5 py-2.5 text-xs font-medium text-red-800 dark:text-red-200"
            >
              {error}
            </div>
          )}

          {successMsg && (
            <div className="rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/60 px-3.5 py-2.5 text-xs font-medium text-emerald-900 dark:text-emerald-100 inline-flex items-start gap-2 w-full">
              <CheckCircle2 className="w-4 h-4 text-[#059669] dark:text-[#34D399] shrink-0 mt-0.5" />
              <span>{successMsg}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full h-12 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold disabled:opacity-60 transition-colors cursor-pointer"
          >
            {submitting
              ? t.verification.submittingRecords
              : investor.kycStatus === 'pending'
                ? t.verification.updateSubmissionBtn
                : t.verification.submitRecordsBtn}
          </button>
        </form>
        )}
      </div>
    </div>
  );
}
