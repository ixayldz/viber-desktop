import { createHash } from 'node:crypto';

// A note can name the code it is about: "- Totals include tax [src/order.ts#total @1f2e3d4c]".
// The hash is taken when the note is accepted, so later changes to that code are noticed.
export interface Anchor {
  path: string;
  symbol?: string;
  hash?: string;
}
export type NoteState = 'fresh' | 'changed' | 'missing';
export interface AnchoredNote extends Anchor {
  line: string;
  text: string;
  state: NoteState;
}
// Reads a file of the project, or gives undefined when it is not there.
export type ReadCode = (path: string) => string | undefined;

const target = /^([^\s#@[\]|]+)(?:#([\w$.]+))?$/;
const tail = /^(.*\S) \[([^\s[\]|]+?)(?: @([0-9a-f]{8}))?\]\s*$/;
export function parseAnchor(raw: string): Anchor | undefined {
  const [, path = '', symbol] = target.exec(raw.trim()) ?? [];
  // Only plain paths inside the project. A name with a dot or slash keeps "[x]" from counting.
  const parts = path.split('/');
  if (!/[./]/.test(path) || /[\\:]/.test(path) || parts.some((p) => !p || p === '.' || p === '..'))
    return undefined;
  return { path, ...(symbol ? { symbol } : {}) };
}
export const anchorName = ({ path, symbol }: Anchor) => (symbol ? `${path}#${symbol}` : path);
export function parseNote(line: string): (Anchor & { text: string }) | undefined {
  const [, text, name, hash] = tail.exec(line) ?? [];
  const anchor = name && parseAnchor(name);
  if (!text || !anchor) return undefined;
  return { text: text.replace(/^[-*]\s+/, ''), ...anchor, ...(hash ? { hash } : {}) };
}
export const formatNote = (text: string, anchor: Anchor) =>
  `- ${text} [${anchorName(anchor)}${anchor.hash ? ` @${anchor.hash}` : ''}]`;
// The approval of the person covers the words of a note, not the fingerprint of the code.
export const withoutHashes = (notes: string) => notes.replace(/ @[0-9a-f]{8}\](?=\s*$)/gm, ']');

const indent = (line: string) => /^\s*/.exec(line)?.[0].length ?? 0;
const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const words =
  'function|class|interface|type|const|let|var|def|fn|func|struct|enum|trait|impl|record|object|module|namespace|sub|void|public|private|protected|internal|static|async|export|override|abstract';
// The lines of a definition, found by its name and its indentation. That needs no parser and works
// for any language whose code is indented.
export function symbolCode(code: string, symbol: string): string | undefined {
  const name = literal(symbol.split('.').at(-1) ?? symbol);
  const lines = code.split(/\r?\n/);
  const defined = [
    new RegExp(`^\\s*(?:[\\w@]+\\s+)*(?:${words})\\b.*(?<![\\w$])${name}(?![\\w$])`),
    // Methods, properties and keys have no keyword in front of them.
    new RegExp(`^\\s*(?:[\\w@*]+\\s+)*["']?${name}["']?\\s*(?:[(:={<]|\\?:)`),
  ];
  const start = defined.map((d) => lines.findIndex((l) => d.test(l))).find((at) => at >= 0);
  if (start === undefined) return undefined;
  const depth = indent(lines[start] ?? '');
  let end = start + 1;
  while (end < lines.length) {
    const line = lines[end] ?? '';
    if (line.trim() && indent(line) <= depth) {
      // A closing line still belongs to the definition, and so does a brace on its own line.
      if (/^\s*[)\]}{]/.test(line) || /^\s*end\b/.test(line)) end++;
      if (!/^\s*(?:\{|\).*\{\s*$)/.test(line)) break;
    } else end++;
  }
  return lines.slice(start, end).join('\n');
}
// Formatting alone does not make a note outdated.
export function anchorHash(read: ReadCode, { path, symbol }: Anchor): string | undefined {
  const code = read(path);
  const part = code === undefined || !symbol ? code : symbolCode(code, symbol);
  if (part === undefined) return undefined;
  return createHash('sha256').update(part.replace(/\s+/g, '')).digest('hex').slice(0, 8);
}
export function noteState(read: ReadCode, anchor: Anchor): NoteState {
  const now = anchorHash(read, anchor);
  if (now === undefined) return 'missing';
  return anchor.hash && anchor.hash !== now ? 'changed' : 'fresh';
}
export function anchoredNotes(document: string, read: ReadCode): AnchoredNote[] {
  return document.split(/\r?\n/).flatMap((line) => {
    const note = parseNote(line);
    return note ? [{ line, ...note, state: noteState(read, note) }] : [];
  });
}
// What the model gets: notes about code that is gone are left out, doubtful ones say so.
export function currentNotes(document: string, read: ReadCode): string {
  return document
    .split('\n')
    .flatMap((line) => {
      const note = parseNote(line);
      if (!note) return [line];
      const state = noteState(read, note);
      if (state === 'missing') return [];
      const doubt = state === 'changed' ? ' (this code has changed since, check before use)' : '';
      return [`- ${note.text} [${anchorName(note)}]${doubt}`];
    })
    .join('\n');
}
