import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { parseAnchor, parseNote, symbolCode } from '../src/anchors.js';
import {
  addNote,
  codeOf,
  compileMemory,
  currentNotes,
  memoryStatus,
  readProposals,
  reviewNote,
  saveMemory,
  withoutHashes,
} from '../src/index.js';

const dirs: string[] = [];
function temp() {
  const dir = mkdtempSync(join(tmpdir(), 'viber-desktop-notes-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
it('preserves surrounding notes, rejects stale revisions and refuses to overwrite drift', () => {
  const root = temp();
  const target = join(root, 'AGENTS.md');
  writeFileSync(target, '# Original\r\n');
  const first = memoryStatus(root);
  const save = { revision: first.revision, document: 'project' as const, text: 'My project' };
  const fresh = saveMemory(root, save);
  expect(() => saveMemory(root, save)).toThrow(/changed/);
  const compiled = compileMemory(root, fresh.revision);
  expect(compiled.files).toEqual(['AGENTS.md', 'CLAUDE.md']);
  expect(compileMemory(root, compiled.status.revision).files).toEqual([]);
  const text = readFileSync(target, 'utf8');
  expect(text.startsWith('# Original\r\n')).toBe(true);
  writeFileSync(target, text + 'Outside\n');
  const edit = saveMemory(root, {
    revision: memoryStatus(root).revision,
    document: 'conventions',
    text: 'Use pnpm',
  });
  compileMemory(root, edit.revision);
  const updated = readFileSync(target, 'utf8');
  expect(updated).toContain('Use pnpm');
  expect(updated.endsWith('Outside\n')).toBe(true);
  writeFileSync(target, updated.replace('Use pnpm', 'Manual edit'));
  const drift = memoryStatus(root);
  expect(drift.drift).toEqual(['AGENTS.md']);
  expect(() => compileMemory(root, drift.revision)).toThrow(/changed/);
  expect(readFileSync(target, 'utf8')).toContain('Manual edit');
});
it('rejects unsafe paths, reserved markers and oversized memory', () => {
  const root = temp();
  const save = (text: string) =>
    saveMemory(root, { revision: memoryStatus(root).revision, document: 'project', text });
  for (const text of ['a\n'.repeat(151), '<!-- viber-desktop:end -->', 'ç'.repeat(6500)])
    expect(() => save(text)).toThrow();
  mkdirSync(join(root, '.viber-desktop'));
  symlinkSync(
    temp(),
    join(root, '.viber-desktop', 'memory'),
    process.platform === 'win32' ? 'junction' : 'dir',
  );
  expect(() => save('x')).toThrow(/Unsafe memory/);
});

const order = (body: string) =>
  `export const rate = 0.2;\n\nexport function total(sum: number) {\n  ${body}\n}\n\nfunction other() {\n  return 1;\n}\n`;
it('notices when the code of a note changes and lets the person decide', () => {
  const root = temp();
  const file = join(root, 'order.ts');
  writeFileSync(file, order('return sum * (1 + rate);'));
  const add = (text: string, anchor?: string) =>
    addNote(root, { document: 'project', revision: memoryStatus(root).revision, text, anchor });
  add('Uses pnpm');
  add('Totals include tax', 'order.ts#total');
  const states = () => memoryStatus(root).notes.map((n) => n.state);
  const sent = () => currentNotes(memoryStatus(root).project, codeOf(root));
  expect(memoryStatus(root).project).toMatch(/\[order\.ts#total @[0-9a-f]{8}\]\n$/);
  expect(sent()).toBe('- Uses pnpm\n- Totals include tax [order.ts#total]\n');
  // Other code in the file and formatting do not matter.
  writeFileSync(file, order('return sum *  (1 + rate);').replace('return 1;', 'return 2;'));
  expect(states()).toEqual(['fresh']);
  writeFileSync(file, order('return sum;'));
  expect(states()).toEqual(['changed']);
  expect(sent()).toContain('check before use');
  // Confirming keeps the words, so the approval of the project stays valid.
  const before = memoryStatus(root);
  const line = before.notes[0]?.line ?? '';
  const review = (action: 'confirm' | 'remove', revision = memoryStatus(root).revision) =>
    reviewNote(root, { document: 'project', revision, line, action });
  const after = review('confirm');
  expect(states()).toEqual(['fresh']);
  expect(withoutHashes(after.project)).toBe(withoutHashes(before.project));
  expect(() => review('confirm')).toThrow(/changed/);
  // A corrected note takes the place of the outdated one.
  writeFileSync(file, order('return sum - 1;'));
  add('Totals are net', 'order.ts#total');
  expect(sent()).toBe('- Uses pnpm\n- Totals are net [order.ts#total]\n');
  rmSync(file);
  expect(states()).toEqual(['missing']);
  expect(sent()).toBe('- Uses pnpm\n');
});
it('reads anchors only inside the project and finds definitions in several languages', () => {
  expect(parseAnchor('src/a.ts#Shop.total')).toEqual({ path: 'src/a.ts', symbol: 'Shop.total' });
  for (const bad of ['../x.ts', '/etc/passwd', 'C:/x.ts', 'a\\b.ts', 'word', 'a//b.ts'])
    expect(parseAnchor(bad)).toBeUndefined();
  expect(parseNote('- See the list [x]')).toBeUndefined();
  expect(parseNote('- Plain')).toBeUndefined();
  const python =
    'class Shop:\n    def total(self):\n        return 1\n\n    def next(self):\n        pass\n';
  expect(symbolCode(python, 'Shop.total')).toBe('    def total(self):\n        return 1\n');
  const csharp =
    'class A\n{\n    public int Total()\n    {\n        return 1;\n    }\n    int x;\n}';
  expect(symbolCode(csharp, 'Total')).toBe(
    '    public int Total()\n    {\n        return 1;\n    }',
  );
  expect(symbolCode('const a = {\n  key: 1,\n};\nconst b = 2;', 'a')).toBe(
    'const a = {\n  key: 1,\n};',
  );
  expect(symbolCode(python, 'missing')).toBeUndefined();
  const root = temp();
  mkdirSync(join(root, '.viber-desktop-artifacts'));
  writeFileSync(
    join(root, '.viber-desktop-artifacts', 'memory-proposals.md'),
    '- Tax | read it | order.ts#total\n- A | b | c\n',
  );
  expect([...(readProposals(root)?.values() ?? [])]).toMatchObject([
    { text: 'Tax', justification: 'read it', anchor: 'order.ts#total' },
    { text: 'A', justification: 'b | c' },
  ]);
});
