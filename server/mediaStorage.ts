import crypto from 'node:crypto';

const DEFAULT_BUCKET = (process.env.SUPABASE_STORAGE_BUCKET || 'nexora-media').trim() || 'nexora-media';
let bucketEnsured = false;

function getSupabaseConfig(): { url: string; serviceKey: string; bucket: string } | null {
  const url = (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || !serviceKey) return null;
  return { url, serviceKey, bucket: DEFAULT_BUCKET };
}

function getVercelBlobToken(): string | null {
  const token = (process.env.BLOB_READ_WRITE_TOKEN || '').trim();
  return token || null;
}

export function isCloudMediaStorageEnabled(): boolean {
  return Boolean(getSupabaseConfig() || getVercelBlobToken());
}

export function isAllowedRemoteImageUrl(urlStr: string): boolean {
  try {
    const parsed = new URL(urlStr);
    if (parsed.protocol !== 'https:') return false;

    const supa = getSupabaseConfig();
    if (supa) {
      const supaOrigin = new URL(supa.url).origin;
      if (parsed.origin === supaOrigin && parsed.pathname.startsWith('/storage/v1/object/public/')) {
        return true;
      }
    }

    if (parsed.hostname.endsWith('.public.blob.vercel-storage.com')) {
      return true;
    }

    return false;
  } catch {
    return false;
  }
}

async function ensureSupabaseBucket(url: string, serviceKey: string, bucket: string): Promise<void> {
  if (bucketEnsured) return;
  try {
    const checkRes = await fetch(`${url}/storage/v1/bucket/${encodeURIComponent(bucket)}`, {
      method: 'GET',
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
      },
    });
    if (checkRes.ok) {
      bucketEnsured = true;
      return;
    }
    const createRes = await fetch(`${url}/storage/v1/bucket`, {
      method: 'POST',
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        id: bucket,
        name: bucket,
        public: true,
      }),
    });
    if (createRes.ok || createRes.status === 409) {
      bucketEnsured = true;
    }
  } catch {
    // Non-fatal: bucket may already exist or permissions may be scoped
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
  if (!imageRef.startsWith('data:image/')) {
    return imageRef;
  }

  const parsed = parseDataUrlImage(imageRef);
  if (!parsed) return undefined;

  const safeFolder = folder.replace(/[^a-zA-Z0-9_-]/g, '') || 'uploads';
  const objectKey = `${safeFolder}/${Date.now()}-${crypto.randomUUID().slice(0, 10)}.${parsed.ext}`;

  const supa = getSupabaseConfig();
  if (supa) {
    try {
      await ensureSupabaseBucket(supa.url, supa.serviceKey, supa.bucket);
      const uploadRes = await fetch(
        `${supa.url}/storage/v1/object/${encodeURIComponent(supa.bucket)}/${objectKey}`,
        {
          method: 'POST',
          headers: {
            apikey: supa.serviceKey,
            Authorization: `Bearer ${supa.serviceKey}`,
            'Content-Type': parsed.mime,
            'x-upsert': 'true',
          },
          body: new Uint8Array(parsed.buffer),
        }
      );
      if (uploadRes.ok) {
        return `${supa.url}/storage/v1/object/public/${encodeURIComponent(supa.bucket)}/${objectKey}`;
      }
    } catch (err) {
      console.warn('Supabase media upload failed, keeping inline reference:', err);
    }
  }

  const blobToken = getVercelBlobToken();
  if (blobToken) {
    try {
      const blobRes = await fetch(`https://blob.vercel-storage.com/${objectKey}`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${blobToken}`,
          'Content-Type': parsed.mime,
          'x-content-type': parsed.mime,
          'x-access': 'public',
        },
        body: new Uint8Array(parsed.buffer),
      });
      if (blobRes.ok) {
        const data = (await blobRes.json()) as { url?: string };
        if (typeof data.url === 'string' && data.url.startsWith('https://')) {
          return data.url;
        }
      }
    } catch (err) {
      console.warn('Vercel Blob upload failed, keeping inline reference:', err);
    }
  }

  return imageRef;
}
