import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { compileMemory, memoryStatus, saveMemory } from '../src/index.js';

const dirs: string[] = [];
function temp() {
  const dir = mkdtempSync(join(tmpdir(), 'dumen-notes-'));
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
  for (const text of ['a\n'.repeat(151), '<!-- dumen:end -->', 'ç'.repeat(6500)])
    expect(() => save(text)).toThrow();
  mkdirSync(join(root, '.dumen'));
  symlinkSync(
    temp(),
    join(root, '.dumen', 'memory'),
    process.platform === 'win32' ? 'junction' : 'dir',
  );
  expect(() => save('x')).toThrow(/Unsafe memory/);
});
