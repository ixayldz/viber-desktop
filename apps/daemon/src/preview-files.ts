import { lstat, open, realpath } from 'node:fs/promises';
import { extname, isAbsolute, relative, resolve } from 'node:path';

const types = new Map(
  Object.entries({
    '.js': 'text/javascript',
    '.mjs': 'text/javascript',
    '.css': 'text/css',
    '.png': 'image/png',
    '.gif': 'image/gif',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    '.avif': 'image/avif',
    '.ico': 'image/x-icon',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.ttf': 'font/ttf',
    '.otf': 'font/otf',
  }),
);
export const previewOrigin = 'https://preview.invalid';
export function assetRequest(raw: string) {
  try {
    const url = new URL(raw);
    if (url.origin !== previewOrigin || url.username || url.password) return;
    const path = decodeURIComponent(url.pathname.slice(1));
    const contentType = types.get(extname(path).toLowerCase());
    if (contentType && validPath(path)) return { path, contentType };
  } catch {}
}
function validPath(path: string) {
  return (
    path.length <= 500 &&
    path
      .split('/')
      .every(
        (part) =>
          /^[A-Za-z0-9_@+~-][A-Za-z0-9_@+.~-]*$/.test(part) &&
          !part.endsWith('.') &&
          !/^(?:node_modules|con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part),
      )
  );
}
export type PreviewFile = Buffer | 'missing' | 'blocked';
export async function readPreviewFile(
  root: string,
  path: string,
  maxBytes: number,
  reserve?: (size: number) => boolean,
): Promise<PreviewFile> {
  if (!validPath(path)) return 'blocked';
  try {
    const base = await realpath(root);
    let current = base;
    for (const part of path.split('/')) {
      current = resolve(current, part);
      const info = await lstat(current);
      if (info.isSymbolicLink() || (!info.isFile() && !info.isDirectory())) return 'blocked';
    }
    const rel = relative(base, await realpath(current));
    if (isAbsolute(rel) || rel.startsWith('..')) return 'blocked';
    const file = await open(current, 'r');
    try {
      const info = await file.stat();
      if (!info.isFile() || info.nlink !== 1 || info.size > maxBytes) return 'blocked';
      if (reserve && !reserve(info.size)) return 'blocked';
      const data = Buffer.alloc(info.size);
      let offset = 0;
      while (offset < data.length) {
        const { bytesRead } = await file.read(data, offset, data.length - offset, offset);
        if (!bytesRead) return 'blocked';
        offset += bytesRead;
      }
      return data;
    } finally {
      await file.close();
    }
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'blocked';
  }
}
