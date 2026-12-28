import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { imageTypes, type ToolImage } from '@viber-desktop/adapter-sdk';
import { createPrefixedId, type UploadId, type UserInput } from '@viber-desktop/contracts';

const MAX_BYTES = 20_000_000;

// Pictures from tools are kept beside the ones people attach, so the page loads both the same way.
export function storeImages(dir: string, images: ToolImage[]): UploadId[] {
  return images.slice(0, 10).flatMap((image) => {
    const ext = Object.keys(imageTypes).find((e) => imageTypes[e] === image.mimeType);
    const data = Buffer.from(image.data, 'base64');
    if (!ext || !data.length || data.length > MAX_BYTES) return [];
    const uploadId = createPrefixedId('upl') as UploadId;
    const storedName = `${uploadId}${ext}`;
    const filename = `image${ext}`;
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, storedName), data);
    writeFileSync(
      join(dir, `${uploadId}.json`),
      JSON.stringify({ uploadId, storedName, filename, mime: image.mimeType, size: data.length }),
    );
    return [uploadId];
  });
}

export function uploadPath(dir: string, uploadId: string) {
  const meta = JSON.parse(readFileSync(join(dir, `${uploadId}.json`), 'utf8'));
  return join(dir, basename(String(meta.storedName)));
}
const FOLDER = '.viber-desktop-artifacts/files';
// A copied conversation still talks about its attached files, and Git does not carry them over.
export function copyFiles(from: string, to: string) {
  const source = join(from, FOLDER);
  if (!existsSync(source)) return;
  cpSync(source, join(to, FOLDER), { recursive: true });
  hideFolder(to);
}
function hideFolder(workspace: string) {
  const ignore = join(workspace, '.viber-desktop-artifacts', '.gitignore');
  if (!existsSync(ignore)) writeFileSync(ignore, '*\n');
}
// Copies attached files into the task folder, which models may read without asking, and tells the
// model where they are. The folder never becomes part of a commit or of the applied changes.
export function placeFiles(dir: string, workspace: string, files: UserInput['files'] = []) {
  if (!files.length) return '';
  const target = join(workspace, FOLDER);
  mkdirSync(target, { recursive: true });
  hideFolder(workspace);
  const placed = files.map(({ uploadId, name }) => {
    const source = uploadPath(dir, uploadId);
    // biome-ignore lint/suspicious/noControlCharactersInRegex: Windows forbids them in names.
    const safe = basename(name.replaceAll('\\', '/')).replace(/[<>:"|?*\x00-\x1f]/g, '_');
    const ext = extname(safe);
    const stem = safe.slice(0, safe.length - ext.length).slice(0, 100) || 'file';
    const known = (n: string) =>
      existsSync(join(target, n)) && !readFileSync(join(target, n)).equals(readFileSync(source));
    let final = stem + ext;
    for (let i = 2; known(final); i++) final = `${stem}-${i}${ext}`;
    copyFileSync(source, join(target, final));
    return `- ${FOLDER}/${final}`;
  });
  return `The user attached these files, copied into the workspace:\n${placed.join('\n')}\n\n`;
}
