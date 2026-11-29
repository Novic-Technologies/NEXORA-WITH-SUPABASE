import crypto from 'node:crypto';
import { isSupabaseConfigured, uploadMediaToSupabase } from './supabaseStore.ts';

const ALLOWED_REMOTE_HOSTS = [
  'firebasestorage.googleapis.com',
  'storage.googleapis.com',
];

export function isCloudMediaStorageEnabled(): boolean {
  return isSupabaseConfigured();
}

export function isAllowedRemoteImageUrl(urlStr: string): boolean {
  try {
    const parsed = new URL(urlStr);
    if (parsed.protocol !== 'https:') return false;

    const host = parsed.hostname.toLowerCase();
    if (
      host === 'googleusercontent.com' ||
      host.endsWith('.googleusercontent.com') ||
      (host.endsWith('.supabase.co') &&
        parsed.pathname.includes('/storage/v1/object/public/')) ||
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
  folder = 'uploads'
): Promise<string | undefined> {
  if (!imageRef) return undefined;
  const trimmed = imageRef.trim();
  if (!trimmed) return undefined;

  if (!trimmed.startsWith('data:image/')) {
    return trimmed;
  }

  const parsed = parseDataUrlImage(trimmed);
  if (!parsed) return undefined;

  if (isSupabaseConfigured()) {
    const uploadedUrl = await uploadMediaToSupabase(
      parsed.buffer,
      parsed.ext,
      parsed.mime,
      folder
    );
    if (uploadedUrl) {
      return uploadedUrl;
    }
  }

  // Fallback to validated compact data URL
  void crypto;
  return trimmed;
}
