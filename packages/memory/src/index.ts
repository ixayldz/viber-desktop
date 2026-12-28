import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const begin = '<!-- dumen:begin — otomatik üretilir; düzenlemeyi .dumen/ altında yap -->';
const end = '<!-- dumen:end -->';
const sources = {
  project: '.dumen/memory/project.md',
  conventions: '.dumen/memory/conventions.md',
};
const targets = ['AGENTS.md', 'CLAUDE.md'];
const manifest = '.dumen/.compiled.json';
const hash = (s: string) => createHash('sha256').update(s).digest('hex');
function read(root: string, name: string) {
  let path = root;
  for (const part of name.split('/')) {
    path = join(path, part);
    const info = lstatSync(path, { throwIfNoEntry: false });
    if (!info) return undefined;
    if (info.isSymbolicLink() || (!info.isDirectory() && !info.isFile()))
      throw Error('Unsafe memory path: ' + name);
    if (info.isFile() && (info.nlink !== 1 || info.size > 512 * 1024))
      throw Error('Unsafe memory file: ' + name);
  }
  const raw = readFileSync(path);
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(raw);
}
function put(root: string, name: string, content: string, expected?: string) {
  if (read(root, name) !== expected) throw Error('File changed. Reload before saving.');
  const path = join(root, name);
  mkdirSync(dirname(path), { recursive: true });
  const temp = path + '.' + randomUUID() + '.tmp';
  writeFileSync(temp, content, {
    flag: 'wx',
    mode: lstatSync(path, { throwIfNoEntry: false })?.mode ?? 0o600,
  });
  try {
    if (read(root, name) !== expected) throw Error('File changed. Reload before saving.');
    renameSync(temp, path);
  } catch (error) {
    unlinkSync(temp);
    throw error;
  }
}

export { put as writeProjectFile, read as readProjectFile };

function validate(project: string, conventions: string) {
  const text = project + '\n' + conventions;
  if (project.trimEnd().split(/\r?\n/).length > 150)
    throw Error('Project memory exceeds 150 lines');
  if (
    /<!--\s*dumen:|\0|-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:sk-[\w-]{20,}|gh[pousr]_\w{20,}|dmn_[\w-]{20,})/i.test(
      text,
    )
  )
    throw Error('Remove credentials or reserved markers from memory');
  const context = [
    project.trim() && '## Project\n' + project.trim(),
    conventions.trim() && '## Conventions\n' + conventions.trim(),
  ]
    .filter(Boolean)
    .join('\n\n');
  const block = context ? [begin, context, end].join('\n') : '';
  const bytes = Buffer.byteLength(block);
  if (bytes > 12288) throw Error('Memory exceeds 12 KiB');
  return { context, block, bytes };
}
export function memorySource(root: string) {
  const project = read(root, sources.project) ?? '',
    conventions = read(root, sources.conventions) ?? '';
  return { project, conventions, ...validate(project, conventions) };
}
function inspect(root: string) {
  const { project, conventions, block, bytes } = memorySource(root);
  const raw = read(root, manifest);
  const data = raw === undefined ? { version: 1, blocks: {} } : JSON.parse(raw);
  if (data?.version !== 1 || !data.blocks || typeof data.blocks !== 'object')
    throw Error('Unsupported memory manifest');
  const drift: string[] = [],
    pending: string[] = [];
  const changes = new Map<string, { old: string | undefined; content: string }>();
  const originals = targets.map((name) => {
    const old = read(root, name);
    const text = old ?? '';
    const match = /<!-- dumen:begin[^\r\n]*?-->[\s\S]*?<!-- dumen:end -->/.exec(text);
    const existing = match?.[0] ?? '';
    const expected = data.blocks[name];
    const markers = text.match(/<!--\s*dumen:(?:begin|end)/g) ?? [];
    if (
      markers.length !== (match ? 2 : 0) ||
      (existing !== block && (existing || expected) && expected !== hash(existing))
    )
      drift.push(name);
    else if (existing !== block) {
      pending.push(name);
      const content = match
        ? text.slice(0, match.index) + block + text.slice(match.index + existing.length)
        : text + (text && !text.endsWith('\n') ? '\n' : '') + block + '\n';
      changes.set(name, { old, content });
    }
    return old;
  });
  const revision = hash(JSON.stringify([project, conventions, raw, originals]));
  return {
    status: { revision, project, conventions, bytes, drift, pending },
    raw,
    data,
    block,
    changes,
  };
}
export function memoryStatus(root: string) {
  return inspect(root).status;
}
function checked(root: string, revision: string) {
  const snapshot = inspect(root);
  if (snapshot.status.revision !== revision) throw Error('Memory changed. Reload before saving.');
  return snapshot;
}
export function saveMemory(
  root: string,
  params: { document: keyof typeof sources; text: string; revision: string },
) {
  const { status } = checked(root, params.revision);
  const next = { ...status, [params.document]: params.text };
  validate(next.project, next.conventions);
  const name = sources[params.document];
  const old = read(root, name);
  if ((old ?? '') !== status[params.document]) throw Error('Memory changed. Reload before saving.');
  if ((old ?? '') !== params.text) put(root, name, params.text, old);
  return memoryStatus(root);
}
export function compileMemory(root: string, revision: string) {
  const { status, raw, data, block, changes } = checked(root, revision);
  if (status.drift.length) throw Error('Managed text changed: ' + status.drift.join(', '));
  for (const [name, { old, content }] of changes) put(root, name, content, old);
  for (const name of targets) {
    if (block) data.blocks[name] = hash(block);
    else delete data.blocks[name];
  }
  const next = JSON.stringify(data, null, 2) + '\n';
  if ((block || raw) && next !== raw) put(root, manifest, next, raw);
  return { status: memoryStatus(root), files: [...changes.keys()] };
}

export function readProposals(root: string) {
  const notes = new Map<string, { id: string; text: string; justification: string }>();
  let raw: string;
  try {
    raw = read(root, '.dumen-artifacts/memory-proposals.md') ?? '';
  } catch {
    return undefined;
  }
  for (const line of raw.split(/\r?\n/)) {
    if (
      line.length > 800 ||
      /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]|(?:password|token|api[_-]?key|secret)\s*[:=]|bearer\s+/iu.test(
        line,
      )
    )
      continue;
    const match = /^[-*] +(.+?) +\| +(.+)$/.exec(line);
    const text = match?.[1]?.trim(),
      justification = match?.[2]?.trim();
    if (!text || !justification || text.length > 500) continue;
    try {
      validate('', line);
    } catch {
      continue;
    }
    const id = hash(text.normalize('NFC'));
    notes.set(id, { id, text, justification });
  }
  return notes;
}
