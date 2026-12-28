import { lstat, readdir, readFile, realpath } from 'node:fs/promises';
import { isAbsolute, join, relative } from 'node:path';
import { ViberError } from '@viber-desktop/contracts';

const hidden =
  /^(?:\.|node_modules$|dist$|build$|target$|vendor$|coverage$|id_rsa|id_ed25519|credentials|secrets?|.*\.(?:key|p12|pfx|pem|sqlite|db|keystore)$)/i;
function safe(name: string) {
  return name.length > 0 && !hidden.test(name) && !/[\\/:\p{Cc}]/u.test(name);
}
export async function findFiles(root: string, query: string) {
  const results: string[] = [];
  const folders = [''];
  let count = 0;
  for (const dir of folders) {
    const path = join(root, dir);
    const info = await lstat(path).catch(() => null);
    if (!info?.isDirectory() || info.isSymbolicLink()) continue;
    for (const entry of await readdir(path, { withFileTypes: true }).catch(() => [])) {
      if (++count > 15000 || results.length >= 50) return results;
      if (!safe(entry.name) || entry.isSymbolicLink()) continue;
      const name = dir ? dir + '/' + entry.name : entry.name;
      if (entry.isDirectory()) folders.push(name);
      else if (entry.isFile() && name.toLowerCase().includes(query.toLowerCase()))
        results.push(name);
    }
  }
  return results;
}
export async function readSource(root: string, file: string) {
  const denied = new ViberError(
    'POLICY_DENIED',
    'Only regular UTF-8 project files up to 128 KiB are available',
  );
  let path = root;
  for (const part of file.split('/')) {
    if (!safe(part)) throw denied;
    path = join(path, part);
    const st = await lstat(path).catch(() => null);
    if (!st || st.isSymbolicLink()) throw denied;
  }
  const rel = relative(await realpath(root), await realpath(path));
  const st = await lstat(path);
  if (isAbsolute(rel) || rel.startsWith('..') || !st.isFile() || st.nlink !== 1 || st.size > 131072)
    throw denied;
  try {
    const text = new TextDecoder('utf8', { fatal: true }).decode(await readFile(path));
    if (text.includes('\0')) throw denied;
    return text;
  } catch {
    throw denied;
  }
}
