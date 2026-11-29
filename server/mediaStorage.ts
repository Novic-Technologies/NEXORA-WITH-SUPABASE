import crypto from 'node:crypto';

const ALLOWED_REMOTE_HOSTS = [
  'firebasestorage.googleapis.com',
  'storage.googleapis.com',
];

export function isCloudMediaStorageEnabled(): boolean {
  return false;
}

export function isAllowedRemoteImageUrl(urlStr: string): boolean {
  try {
    const parsed = new URL(urlStr);
    if (parsed.protocol !== 'https:') return false;

    const host = parsed.hostname.toLowerCase();
    if (
      host === 'googleusercontent.com' ||
      host.endsWith('.googleusercontent.com') ||
      ALLOWED_REMOTE_HOSTS.includes(host)
    ) {
      return true;
    }

    return false;
  } catch {
    return false;
  }
}

function parseDataUrlImage(dataUrl: string): { mime: string; ext: string; buffer: Buffer } | null {
  const match = /^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/i.exec(dataUrl.trim());
  if (!match) return null;
  const rawType = match[1].toLowerCase();
  const mime = rawType === 'jpg' ? 'image/jpeg' : `image/${rawType}`;
  const ext = rawType === 'jpeg' ? 'jpg' : rawType;
  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.length === 0) return null;
  return { mime, ext, buffer };
}

export async function persistMediaReference(
  imageRef: string | undefined,
  _folder = 'uploads'
): Promise<string | undefined> {
  if (!imageRef) return undefined;
  const trimmed = imageRef.trim();
  if (!trimmed) return undefined;

  if (!trimmed.startsWith('data:image/')) {
    return trimmed;
  }

  const parsed = parseDataUrlImage(trimmed);
  if (!parsed) return undefined;

  // Validate buffer integrity and keep compact data URL for Firestore / JSON persistence
  void crypto;
  return trimmed;
}
