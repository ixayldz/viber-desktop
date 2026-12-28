import { linkSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BrowserCheckSchema } from '@viber-desktop/contracts';
import { expect, it } from 'vitest';
import { assetRequest, previewOrigin, readPreviewFile } from '../src/preview-files.js';

it('allows only offline assets with safe names and approved types', () => {
  expect(assetRequest(previewOrigin + '/_next/static/chunks/main-1.js?v=3')).toEqual({
    path: '_next/static/chunks/main-1.js',
    contentType: 'text/javascript',
  });
  for (const path of [
    '/.git/config.js',
    '/node_modules/lib/bundle.js',
    '/test.txt',
    '/test.js.map',
    '/test%5Cbad.js',
    '/file%00.js',
    '/con.js',
    '/sub/%2E%2E%2Fsecret.js',
    '/%xx.js',
    '/x.json',
  ])
    expect(assetRequest(previewOrigin + path)).toBeUndefined();
  expect(assetRequest('https://external.invalid/main.js')).toBeUndefined();
});
it('requires an output directory for static builds and at most five steps', () => {
  const check = { file: 'index.html', visibleText: 'ok' };
  expect(BrowserCheckSchema.safeParse(check).success).toBe(true);
  expect(BrowserCheckSchema.safeParse({ ...check, mode: 'static' }).success).toBe(false);
  expect(
    BrowserCheckSchema.safeParse({ ...check, next: Array(5).fill({ visibleText: 'x' }) }).success,
  ).toBe(false);
});
it('refuses links and refuses oversized resources before allocating their bodies', async () => {
  const root = mkdtempSync(join(tmpdir(), 'viber-desktop-files-'));
  try {
    mkdirSync(join(root, 'dist'));
    mkdirSync(join(root, 'private'));
    writeFileSync(join(root, 'private', 'test.js'), 'hidden');
    writeFileSync(join(root, 'dist', 'asset.js'), 'app');
    linkSync(join(root, 'private', 'test.js'), join(root, 'dist', 'hard.js'));
    symlinkSync(
      join(root, 'private'),
      join(root, 'dist', 'link'),
      process.platform === 'win32' ? 'junction' : 'dir',
    );
    for (const name of ['dist/link/test.js', 'dist/hard.js', '../test.js'])
      expect(await readPreviewFile(root, name, 100)).toBe('blocked');
    expect(await readPreviewFile(root, 'dist/asset.js', 2)).toBe('blocked');
    expect(await readPreviewFile(root, 'dist/asset.js', 3, () => false)).toBe('blocked');
    expect(await readPreviewFile(root, 'dist/asset.js', 3)).toEqual(Buffer.from('app'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
