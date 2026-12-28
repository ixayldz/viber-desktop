import type { UploadId } from '@viber-desktop/contracts';
import { useAppStore } from '../store/app-store';

export const imageTypes = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
const MAX_BYTES = 20 * 1024 * 1024;
const urls = new Map<string, Promise<string>>();
const headers = () => ({ Authorization: `Bearer ${useAppStore.getState().token}` });

export async function upload(file: File): Promise<UploadId> {
  if (file.size > MAX_BYTES) throw new Error('File too large');
  const body = new FormData();
  body.append('file', file, file.name || 'image.png');
  const response = await fetch('/api/uploads', { method: 'POST', headers: headers(), body });
  if (!response.ok) throw new Error('Upload failed');
  const { uploadId } = (await response.json()) as { uploadId: UploadId };
  urls.set(uploadId, Promise.resolve(URL.createObjectURL(file)));
  return uploadId;
}
// Uploads need the token, so an <img> cannot load them by address.
export function imageUrl(uploadId: string): Promise<string> {
  let url = urls.get(uploadId);
  if (!url) {
    url = fetch(`/api/uploads/${uploadId}`, { headers: headers() }).then(async (r) => {
      if (!r.ok) throw new Error('Image not found');
      return URL.createObjectURL(await r.blob());
    });
    urls.set(uploadId, url);
  }
  return url;
}
