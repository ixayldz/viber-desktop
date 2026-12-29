import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { changeParts, git, resetFiles, takeOut } from '../src/index.js';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});
async function change(before: Record<string, string>, after: Record<string, string | null>) {
  const root = mkdtempSync(join(tmpdir(), 'viber-desktop-parts-'));
  roots.push(root);
  const write = (files: Record<string, string | null>) => {
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(join(root, name, '..'), { recursive: true });
      if (text === null) rmSync(join(root, name));
      else writeFileSync(join(root, name), text);
    }
  };
  const commit = async () => {
    await git(root, ['add', '-A']);
    await git(root, ['commit', '-qm', 'x', '--allow-empty']);
    return git(root, ['rev-parse', 'HEAD']);
  };
  await git(root, ['init', '-b', 'main']);
  for (const [key, value] of [
    ['user.name', 'T'],
    ['user.email', 't@example.com'],
    ['core.autocrlf', 'false'],
  ] as const)
    await git(root, ['config', key, value]);
  write(before);
  const from = await commit();
  write(after);
  const to = await commit();
  const read = (name: string) => readFileSync(join(root, name), 'utf8');
  return { root, to, read, parts: await changeParts(root, from, to) };
}

it('takes out each part alone and brings the work back', async () => {
  const { root, to, read, parts } = await change(
    { 'a.js': 'one\ntwo\nthree\nfour\nfive\n' },
    { 'a.js': 'zero\none\nTWO\nthree\nfive\n' },
  );
  const without: string[] = [];
  for (const part of parts) {
    expect(await takeOut(root, part)).toBe(true);
    without.push(read('a.js'));
    await resetFiles(root, to);
    expect(read('a.js')).toBe('zero\none\nTWO\nthree\nfive\n');
  }
  expect(without).toEqual([
    'one\nTWO\nthree\nfive\n',
    'zero\none\ntwo\nthree\nfive\n',
    'zero\none\nTWO\nthree\nfour\nfive\n',
  ]);
  expect(parts.map((p) => [p.line, p.endLine, p.code])).toEqual([
    [1, 1, '+ zero'],
    [3, 3, '- two\n+ TWO'],
    [4, 4, '- four'],
  ]);
});

it('splits new code at its outer level and keeps the line ends', async () => {
  const code =
    'function a() {\r\n  x();\r\n\r\n  y();\r\n}\r\n\r\n// about b\r\nfunction b() {}\r\n';
  const { root, read, parts } = await change({ 'x.txt': 'x\n' }, { 'n.js': code });
  expect(parts.map((p) => [p.line, p.endLine, p.whole])).toEqual([
    [1, 5, false],
    [7, 8, false],
  ]);
  await takeOut(root, parts[0] as never);
  expect(read('n.js')).toBe('\r\n// about b\r\nfunction b() {}\r\n');
});

it('removes a new file of one part, restores old lines with CRLF and handles the first line', async () => {
  const { root, read, parts } = await change(
    { 'a.js': 'first\r\nsecond\r\n' },
    { 'a.js': 'second\r\n', 'ü b.js': 'only()\n\n' },
  );
  expect(parts.map((p) => p.path)).toEqual(['a.js', 'ü b.js']);
  for (const part of parts) expect(await takeOut(root, part)).toBe(true);
  expect(read('a.js')).toBe('first\r\nsecond\r\n');
  expect(existsSync(join(root, 'ü b.js'))).toBe(false);
});

it('leaves out what no check is meant to notice', async () => {
  const { parts } = await change(
    { 'gone.js': 'x\n', 'c.js': 'a();\n' },
    {
      'gone.js': null,
      'c.js': '// why\na();\n\n',
      'README.md': 'hi\n',
      'pnpm-lock.yaml': 'x\n',
      'src/a.test.ts': 'x\n',
      'tests/b.ts': 'x\n',
      'pkg/test_c.py': 'x\n',
      'pic.bin': 'a\0b',
      'src/latest.ts': 'x\n',
    },
  );
  expect(parts.map((p) => p.path)).toEqual(['src/latest.ts']);
});
