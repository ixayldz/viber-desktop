import { type NoteKind, noteKinds } from '@viber-desktop/contracts';
import {
  type Anchor,
  anchorName,
  formatNote,
  type NoteState,
  noteState,
  parseNote,
  type ReadCode,
} from './anchors.js';

// The knowledge of a project grows without end, so a model gets only what fits its task and looks
// up the rest. One line is one note: "- pitfall: Totals include tax [src/order.ts#total @1f2e3d4c]".
export interface KnowledgeNote {
  line: string;
  kind: NoteKind;
  text: string;
  anchor?: Anchor;
}
const entry = new RegExp(`^[-*]\\s+(?:(${noteKinds.join('|')}):\\s+)?(\\S.*)$`);
export function parseKnowledge(document: string): KnowledgeNote[] {
  return document.split(/\r?\n/).flatMap((line) => {
    const [, kind = 'fact', rest] = entry.exec(line) ?? [];
    if (!rest) return [];
    const note = parseNote(`- ${rest}`);
    return [
      {
        line,
        kind: kind as NoteKind,
        text: note?.text ?? rest.trim(),
        ...(note
          ? {
              anchor: {
                path: note.path,
                ...(note.symbol ? { symbol: note.symbol } : {}),
                ...(note.hash ? { hash: note.hash } : {}),
              },
            }
          : {}),
      },
    ];
  });
}
export const knowledgeLine = (kind: NoteKind, text: string, anchor?: Anchor) =>
  anchor ? formatNote(`${kind}: ${text}`, anchor) : `- ${kind}: ${text}`;

// Lower case without accents, so that "İşlem", "islem" and "ISLEM" are the same word.
const plain = (text: string) =>
  text.replace(/[İIı]/g, 'i').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
// Words that say nothing about a subject. A project with few notes cannot tell by counting.
const common = new Set(
  'the and for with that this from are was not but you can has have when then into its use used add fix make bir ile icin bunu gibi daha cok olan olarak var yok degil ama veya sonra once kadar her ekle duzelt yap'.split(
    ' ',
  ),
);
function wordsOf(text: string) {
  // "orderTotal" is found by "order" and by "total" too.
  const parts = `${text} ${text.replace(/(\p{Ll}|\d)(\p{Lu})/gu, '$1 $2')}`;
  return new Set(
    plain(parts)
      .split(/[^\p{L}\p{N}]+/u)
      .filter((word) => word.length > 2 && !common.has(word)),
  );
}
// Endings differ, in Turkish above all: "siparişler" and "siparişin" are about the same thing.
function alike(a: string, b: string) {
  if (a === b) return 1;
  let same = 0;
  while (same < a.length && same < b.length && a[same] === b[same]) same++;
  return same >= 5 && same >= Math.min(a.length, b.length) - 2 ? 0.7 : 0;
}
export interface FoundNote extends KnowledgeNote {
  score: number;
  state: NoteState | 'free';
}
export interface NoteQuery {
  text: string;
  // Files the task is about.
  paths?: string[];
}
export function searchKnowledge(
  document: string,
  { text, paths = [] }: NoteQuery,
  read: ReadCode,
  { limit = 10, least = 0 } = {},
): FoundNote[] {
  const notes = parseKnowledge(document);
  const indexed = notes.map((note) => {
    const place = note.anchor ? anchorName(note.anchor) : '';
    return { note, words: wordsOf(`${note.text} ${place}`) };
  });
  const asked = wordsOf(text);
  const scores = new Map<KnowledgeNote, number>();
  for (const word of asked) {
    const hits = indexed.flatMap(({ note, words }) => {
      const best = Math.max(0, ...[...words].map((other) => alike(word, other)));
      return best ? [{ note, best }] : [];
    });
    // A word that every note has tells nothing.
    const rare = Math.log(1 + notes.length / (hits.length || 1));
    for (const { note, best } of hits) scores.set(note, (scores.get(note) ?? 0) + rare * best);
  }
  const near = paths.map((path) => path.replaceAll('\\', '/').replace(/^\.\//, ''));
  for (const { note } of indexed) {
    const path = note.anchor?.path;
    if (!path) continue;
    const name = path.split('/').at(-1) ?? path;
    const about = near.some((p) => p === path || path.startsWith(`${p.replace(/\/$/, '')}/`));
    // The message may name the file, with or without its folder.
    if (about || plain(text).includes(plain(name))) scores.set(note, (scores.get(note) ?? 0) + 4);
  }
  return [...scores]
    .filter(([, score]) => score > least)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([note, score]) => ({
      ...note,
      score,
      state: note.anchor ? noteState(read, note.anchor) : 'free',
    }));
}
const doubt: Record<FoundNote['state'], string> = {
  fresh: '',
  free: '',
  changed: ' (this code has changed since, check before use)',
  missing: ' (this code is gone, probably out of date)',
};
export const describeNote = ({ kind, text, anchor, state }: FoundNote) =>
  `- ${kind}: ${text}${anchor ? ` [${anchorName(anchor)}]` : ''}${doubt[state]}`;
