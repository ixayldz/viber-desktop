import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import {
  addNote,
  codeOf,
  describeNote,
  memoryStatus,
  noteProposal,
  parseKnowledge,
  saveMemory,
  searchKnowledge,
} from '../src/index.js';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function project() {
  const root = mkdtempSync(join(tmpdir(), 'viber-desktop-knowledge-'));
  dirs.push(root);
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, 'src/order.ts'), 'export function total() {\n  return 1;\n}\n');
  return root;
}
const document = [
  '# Notlar',
  '- pitfall: Sipariş toplamı KDV içerir [src/order.ts#total]',
  '- decision: Oturumlar SQLite dosyasında durur',
  '- bug: Clock skew broke the retryLimit of uploads',
  '- Ödemeler gece kapanır',
].join('\n');

it('finds the notes that fit a message in either language', () => {
  const read = codeOf(project());
  const find = (text: string, paths?: string[]) =>
    searchKnowledge(document, { text, paths }, read).map((n) => n.text);
  expect(parseKnowledge(document).map((n) => n.kind)).toEqual([
    'pitfall',
    'decision',
    'bug',
    'fact',
  ]);
  // Another ending, no accents, and the other case of the Turkish i.
  expect(find('SİPARİŞLER sayfasını değiştir')).toEqual(['Sipariş toplamı KDV içerir']);
  expect(find('odemeleri duzelt')).toEqual(['Ödemeler gece kapanır']);
  expect(find('raise the retry limit')).toEqual(['Clock skew broke the retryLimit of uploads']);
  expect(find('what is in order.ts')).toEqual(['Sipariş toplamı KDV içerir']);
  expect(find('anything', ['src'])).toEqual(['Sipariş toplamı KDV içerir']);
  expect(find('the button is blue')).toEqual([]);
});

it('says when the code of a note has changed, and takes the corrected one instead', () => {
  const root = project();
  const add = (text: string, more = {}) =>
    addNote(root, {
      document: 'knowledge',
      revision: memoryStatus(root).revision,
      text,
      kind: 'pitfall',
      ...more,
    });
  add('Total includes tax', { anchor: 'src/order.ts#total' });
  add('Total is rounded', { anchor: 'src/order.ts#total' });
  const found = (text: string) =>
    searchKnowledge(memoryStatus(root).knowledge, { text }, codeOf(root)).map(describeNote);
  expect(found('tax')).toEqual(['- pitfall: Total includes tax [src/order.ts#total]']);
  writeFileSync(join(root, 'src/order.ts'), 'export function total() {\n  return 2;\n}\n');
  expect(found('tax')[0]).toContain('has changed since');
  // The same words again: it still holds. The other note about this code stays as it is.
  add('Total is rounded', { anchor: 'src/order.ts#total' });
  expect(memoryStatus(root).notes.map((n) => [n.text, n.state])).toEqual([
    ['pitfall: Total includes tax', 'changed'],
    ['pitfall: Total is rounded', 'fresh'],
  ]);
  const { knowledge, project: always } = add('Total has no tax', {
    anchor: 'src/order.ts#total',
    replaces: 'Total includes tax',
  });
  expect(knowledge).not.toContain('includes tax');
  expect(knowledge.trim().split('\n')).toHaveLength(2);
  expect(always).toBe('');
});

it('refuses notes with secrets, hidden text or code that is not there', () => {
  const root = project();
  const note = (text: string, anchor?: string) =>
    noteProposal({ text, justification: 'seen', anchor }, root);
  expect(note('Uses tabs', 'src\\order.ts')).toMatchObject({ anchor: 'src/order.ts' });
  expect(() => note('password: hunter2')).toThrow('Not allowed');
  expect(() => note('a\nb')).toThrow('Not allowed');
  expect(() => note('Uses tabs', 'src/none.ts')).toThrow('There is no src/none.ts');
  expect(() => note('Uses tabs', '../x.ts')).toThrow('Name a file');
  const save = (text: string) =>
    saveMemory(root, {
      document: 'knowledge',
      revision: memoryStatus(root).revision,
      text,
    });
  expect(() => save('x'.repeat(257 * 1024))).toThrow('256 KiB');
  // Only the two short documents go into AGENTS.md, so the knowledge does not count for them.
  expect(save(`- fact: ${'y'.repeat(20_000)}\n`).bytes).toBe(0);
});

it('refuses to save over notes that were changed meanwhile', () => {
  const root = project();
  const { revision } = memoryStatus(root);
  const save = (text: string) => saveMemory(root, { document: 'knowledge', revision, text });
  save('- fact: first\n');
  expect(() => save('- fact: second\n')).toThrow();
  expect(memoryStatus(root).knowledge).toContain('first');
});
