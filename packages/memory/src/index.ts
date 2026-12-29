import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { type MemoryDocument, type NoteKind, NoteKindSchema } from '@viber-desktop/contracts';
import {
  type Anchor,
  anchoredNotes,
  anchorHash,
  anchorName,
  formatNote,
  parseAnchor,
  parseNote,
  type ReadCode,
} from './anchors.js';
import { knowledgeLine, parseKnowledge } from './knowledge.js';

export {
  type AnchoredNote,
  anchorName,
  currentNotes,
  parseAnchor,
  withoutHashes,
} from './anchors.js';
export {
  describeNote,
  type FoundNote,
  type KnowledgeNote,
  knowledgeLine,
  type NoteQuery,
  parseKnowledge,
  searchKnowledge,
} from './knowledge.js';

const begin =
  '<!-- viber-desktop:begin — otomatik üretilir; düzenlemeyi .viber-desktop/ altında yap -->';
const end = '<!-- viber-desktop:end -->';
const sources = {
  project: '.viber-desktop/memory/project.md',
  conventions: '.viber-desktop/memory/conventions.md',
  knowledge: '.viber-desktop/memory/knowledge.md',
};
const MAX_KNOWLEDGE = 256 * 1024;
const targets = ['AGENTS.md', 'CLAUDE.md'];
const manifest = '.viber-desktop/.compiled.json';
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
// Links, folders and very large files count as absent, like a file that does not exist.
export const codeOf =
  (root: string): ReadCode =>
  (path) => {
    try {
      return read(root, path);
    } catch {
      return undefined;
    }
  };

function validate(project: string, conventions: string, knowledge = '') {
  const text = [project, conventions, knowledge].join('\n');
  if (Buffer.byteLength(knowledge) > MAX_KNOWLEDGE) throw Error('Knowledge exceeds 256 KiB');
  if (project.trimEnd().split(/\r?\n/).length > 150)
    throw Error('Project memory exceeds 150 lines');
  if (
    /<!--\s*viber-desktop:|\0|-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:sk-[\w-]{20,}|gh[pousr]_\w{20,}|vbd_[\w-]{20,})/i.test(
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
    conventions = read(root, sources.conventions) ?? '',
    knowledge = read(root, sources.knowledge) ?? '';
  return { project, conventions, knowledge, ...validate(project, conventions, knowledge) };
}
function inspect(root: string) {
  const { project, conventions, knowledge, block, bytes } = memorySource(root);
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
    const match = /<!-- viber-desktop:begin[^\r\n]*?-->[\s\S]*?<!-- viber-desktop:end -->/.exec(
      text,
    );
    const existing = match?.[0] ?? '';
    const expected = data.blocks[name];
    const markers = text.match(/<!--\s*viber-desktop:(?:begin|end)/g) ?? [];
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
  const revision = hash(JSON.stringify([project, conventions, knowledge, raw, originals]));
  return {
    status: { revision, project, conventions, knowledge, bytes, drift, pending },
    raw,
    data,
    block,
    changes,
  };
}
export function memoryStatus(root: string) {
  const { status } = inspect(root);
  const code = codeOf(root);
  const notes = (['project', 'conventions', 'knowledge'] as const).flatMap((document) =>
    anchoredNotes(status[document], code).map((note) => ({ document, ...note })),
  );
  return { ...status, notes };
}
// Adds an accepted note. One about the same code that is out of date makes room for it.
export function addNote(
  root: string,
  params: {
    document: MemoryDocument;
    revision: string;
    text: string;
    anchor?: string;
    kind?: NoteKind;
    replaces?: string;
  },
  // The files the note was written from. They may still be ahead of the project.
  from = root,
) {
  const old = memoryStatus(root);
  const target = params.anchor ? parseAnchor(params.anchor) : undefined;
  const hash = target && (anchorHash(codeOf(from), target) ?? anchorHash(codeOf(root), target));
  const { document, text, replaces } = params;
  const place = target && { ...target, hash };
  if (document === 'knowledge') {
    // The same words again say that the note still holds for the code of today.
    const gone = new Set(
      parseKnowledge(old.knowledge)
        .filter((n) => n.text === text || n.text === replaces)
        .map((n) => n.line),
    );
    const kept = old.knowledge.split(/\r?\n/).filter((l) => !gone.has(l));
    while (kept.at(-1) === '') kept.pop();
    kept.push(knowledgeLine(params.kind ?? 'fact', text, place));
    const next = { document, revision: params.revision, text: `${kept.join('\n')}\n` };
    return saveMemory(root, next);
  }
  const line = place ? formatNote(text, place) : `- ${text}`;
  const replaced = new Set(
    old.notes
      .filter(
        (n) =>
          n.document === params.document &&
          target &&
          n.state !== 'fresh' &&
          anchorName(n) === anchorName(target),
      )
      .map((n) => n.line),
  );
  const lines = old[params.document].split(/\r?\n/).filter((l) => !replaced.has(l));
  while (lines.at(-1) === '') lines.pop();
  if (!lines.includes(line)) lines.push(line);
  return saveMemory(root, {
    document: params.document,
    revision: params.revision,
    text: `${lines.join('\n')}\n`,
  });
}
// The person looked at a doubtful note: it still holds for the code of today, or it goes.
export function reviewNote(
  root: string,
  params: {
    document: MemoryDocument;
    revision: string;
    line: string;
    action: 'confirm' | 'remove';
  },
) {
  const text = memoryStatus(root)[params.document];
  const note = parseNote(params.line);
  const lines = text.split(/\r?\n/);
  const at = lines.indexOf(params.line);
  if (!note || at < 0) throw Error('Memory changed. Reload before saving.');
  const anchor: Anchor = { path: note.path, symbol: note.symbol };
  const hash = anchorHash(codeOf(root), anchor);
  if (params.action === 'confirm' && !hash) throw Error('The code of this note no longer exists');
  lines.splice(
    at,
    1,
    ...(params.action === 'confirm' ? [formatNote(note.text, { ...anchor, hash })] : []),
  );
  return saveMemory(root, {
    document: params.document,
    revision: params.revision,
    text: lines.join('\n'),
  });
}
function checked(root: string, revision: string) {
  const snapshot = inspect(root);
  if (snapshot.status.revision !== revision) throw Error('Memory changed. Reload before saving.');
  return snapshot;
}
export function saveMemory(
  root: string,
  params: { document: MemoryDocument; text: string; revision: string },
) {
  const { status } = checked(root, params.revision);
  const next = { ...status, [params.document]: params.text };
  validate(next.project, next.conventions, next.knowledge);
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

export interface NoteProposal {
  id: string;
  text: string;
  justification: string;
  kind?: NoteKind;
  anchor?: string;
  replaces?: string;
}
// Nothing invisible, no secrets, and one line per note.
const unsafe =
  /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]|(?:password|token|api[_-]?key|secret)\s*[:=]|bearer\s+/iu;
export function noteProposal(note: Omit<NoteProposal, 'id'>, workspace?: string): NoteProposal {
  const fields = { text: 500, justification: 300, replaces: 500 } as const;
  for (const [name, size] of Object.entries(fields)) {
    const value = note[name as keyof typeof fields] ?? '';
    if (typeof value !== 'string' || value.length > size || unsafe.test(value))
      throw Error(`Not allowed in a note: ${name}`);
    validate('', value);
  }
  const text = note.text.trim();
  const place = note.anchor ? parseAnchor(note.anchor.replaceAll('\\', '/')) : undefined;
  if (!text) throw Error('A note needs a text');
  if (note.anchor && !place) throw Error('Name a file of the project, like src/a.ts or src/a.ts#b');
  const { justification, replaces } = note;
  const kind = NoteKindSchema.optional().parse(note.kind);
  // With the code in it, the same words can be suggested again once that code has changed.
  const code = place && workspace ? anchorHash(codeOf(workspace), place) : undefined;
  if (place && workspace && !code) throw Error(`There is no ${anchorName(place)} in this project`);
  const parts = [text.normalize('NFC'), note.anchor ?? '', replaces ?? '', code ?? ''];
  const id = hash(JSON.stringify(parts));
  return {
    id,
    text,
    justification: justification.trim(),
    ...(kind ? { kind } : {}),
    ...(place ? { anchor: anchorName(place) } : {}),
    ...(replaces ? { replaces } : {}),
  };
}

export function readProposals(root: string) {
  const notes = new Map<
    string,
    { id: string; text: string; justification: string; anchor?: string }
  >();
  let raw: string;
  try {
    raw = read(root, '.viber-desktop-artifacts/memory-proposals.md') ?? '';
  } catch {
    return undefined;
  }
  for (const line of raw.split(/\r?\n/)) {
    if (line.length > 800 || unsafe.test(line)) continue;
    const match = /^[-*] +(.+?) +\| +(.+)$/.exec(line);
    const text = match?.[1]?.trim();
    const parts = match?.[2]?.split(' | ') ?? [];
    const place = parts.length > 1 ? parseAnchor(parts.at(-1) ?? '') : undefined;
    const justification = (place ? parts.slice(0, -1) : parts).join(' | ').trim();
    if (!text || !justification || text.length > 500) continue;
    try {
      validate('', line);
    } catch {
      continue;
    }
    const id = hash(text.normalize('NFC'));
    notes.set(id, {
      id,
      text,
      justification,
      ...(place ? { anchor: anchorName(place) } : {}),
    });
  }
  return notes;
}
