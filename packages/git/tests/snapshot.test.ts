import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPrefixedId, type Thread } from '@viber-desktop/contracts';
import { afterEach, expect, it } from 'vitest';
import {
  changedRanges,
  createWorktree,
  git,
  heldRefs,
  holdFiles,
  recoverHeld,
  switchFiles,
  workspaceTree,
} from '../src/index.js';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});
async function repository() {
  const root = mkdtempSync(join(tmpdir(), 'viber-desktop-snapshot-'));
  roots.push(root);
  const main = join(root, 'main');
  await git(root, ['init', '-b', 'main', 'main']);
  await git(main, ['config', 'user.name', 'T']);
  await git(main, ['config', 'user.email', 't@example.com']);
  writeFileSync(join(main, 'a.txt'), 'one\n');
  writeFileSync(join(main, 'b.txt'), 'b\n');
  writeFileSync(join(main, '.env.example'), 'A=1\n');
  await git(main, ['add', '-f', '.']);
  await git(main, ['commit', '-m', 'init']);
  const linked = join(root, 'linked');
  await git(main, ['worktree', 'add', '-b', 'task', linked]);
  return { main, linked };
}
it('takes the same snapshot with the kept file list as without it', async () => {
  const { main, linked } = await repository();
  for (const cwd of [main, linked]) {
    const folder = await git(cwd, ['rev-parse', '--absolute-git-dir']);
    const kept = join(folder, 'viber-desktop-index');
    const both = async () => {
      const reused = await workspaceTree(cwd);
      expect(existsSync(kept)).toBe(true);
      rmSync(kept);
      expect(await workspaceTree(cwd)).toBe(reused);
      return reused;
    };
    const clean = await workspaceTree(cwd);
    expect(clean).toBe(await git(cwd, ['rev-parse', 'HEAD^{tree}']));
    // The size stays the same, so only the time tells Git that the file changed.
    writeFileSync(join(cwd, 'a.txt'), 'two\n');
    writeFileSync(join(cwd, 'new.txt'), 'new\n');
    rmSync(join(cwd, 'b.txt'));
    writeFileSync(join(cwd, '.env.example'), 'SECRET=1\n');
    const changed = await both();
    expect(await git(cwd, ['ls-tree', '-r', '--name-only', changed])).toBe(
      '.env.example\na.txt\nnew.txt',
    );
    expect(await git(cwd, ['show', `${changed}:.env.example`])).toBe('A=1');
    expect(await git(cwd, ['show', `${changed}:a.txt`])).toBe('two');
    // Nothing of this touches what the person has staged.
    expect(await git(cwd, ['diff', '--cached', '--name-only'])).toBe('');
    // A new commit also moves the files a snapshot never reads.
    await git(cwd, ['add', '-f', '-A']);
    await git(cwd, ['commit', '-m', 'next']);
    expect(await both()).toBe(await git(cwd, ['rev-parse', 'HEAD^{tree}']));
    // Two at the same moment, and a damaged list.
    writeFileSync(join(cwd, 'a.txt'), 'six\n');
    const [first, second] = await Promise.all([workspaceTree(cwd), workspaceTree(cwd)]);
    expect(first).toBe(second);
    writeFileSync(kept, 'damaged');
    expect(await workspaceTree(cwd)).toBe(first);
    expect(readdirSync(folder).filter((f) => f.startsWith('viber-desktop-index'))).toEqual([
      'viber-desktop-index',
    ]);
  }
}, 60000);
it('starts many tasks of one project at the same time', async () => {
  const { main } = await repository();
  const baseRef = await git(main, ['rev-parse', 'HEAD']);
  const start = (n: number) => {
    const path = join(main, '..', 'task-' + n);
    const branch = 'viber-desktop/' + createPrefixedId('thr');
    return createWorktree(main, { workspace: { path, branch, baseRef } } as Thread);
  };
  const started = await Promise.all(Array.from({ length: 12 }, (_, n) => start(n)));
  expect(started).toHaveLength(12);
  // One that fails does not hold up the next.
  const [again, next] = await Promise.allSettled([start(3), start(12)]);
  expect([again?.status, next?.status]).toEqual(['rejected', 'fulfilled']);
  expect((await git(main, ['worktree', 'list'])).split('\n')).toHaveLength(15);
}, 60000);

it('switches the files between two snapshots and leaves everything else alone', async () => {
  const { main } = await repository();
  const at = (name: string) => join(main, name);
  const files = () =>
    readdirSync(main)
      .filter((name) => name !== '.git')
      .sort();
  await git(main, ['config', 'core.autocrlf', 'false']);
  writeFileSync(at('same.txt'), 'same\n');
  await git(main, ['add', '.']);
  await git(main, ['commit', '-m', 'before']);
  const before = await git(main, ['rev-parse', 'HEAD']);
  writeFileSync(at('a.txt'), 'one\ntwo\n');
  writeFileSync(at('new.txt'), 'new\n');
  rmSync(at('b.txt'));
  await git(main, ['add', '-A']);
  await git(main, ['commit', '-m', 'after']);
  const after = await git(main, ['rev-parse', 'HEAD']);
  expect(await changedRanges(main, before, after, 'a.txt')).toEqual([[2, 2]]);
  expect(await changedRanges(main, before, after, 'b.txt')).toEqual([]);
  expect(await changedRanges(main, before, after, '*.txt')).toEqual([]);

  // What someone else put here: a new file, an edit and a deletion.
  writeFileSync(at('check.txt'), 'check\n');
  const { mtimeMs } = statSync(at('same.txt'));
  await switchFiles(main, after, before);
  expect(files()).toEqual(['.env.example', 'a.txt', 'b.txt', 'check.txt', 'same.txt']);
  expect(readFileSync(at('a.txt'), 'utf8')).toBe('one\n');
  expect(statSync(at('same.txt')).mtimeMs).toBe(mtimeMs);
  writeFileSync(at('same.txt'), 'edited\n');
  rmSync(at('a.txt'));
  await switchFiles(main, before, after);
  expect(files()).toEqual(['.env.example', 'a.txt', 'check.txt', 'new.txt', 'same.txt']);
  expect(readFileSync(at('a.txt'), 'utf8')).toBe('one\ntwo\n');
  expect(readFileSync(at('same.txt'), 'utf8')).toBe('same\n');
  expect(await git(main, ['status', '--porcelain'])).toBe('?? check.txt');
}, 60000);

it('brings the work back when a comparison was cut off', async () => {
  const { main, linked } = await repository();
  await git(main, ['config', 'core.autocrlf', 'false']);
  const at = (name: string) => join(linked, name);
  const start = await git(linked, ['rev-parse', 'HEAD']);
  const never = () => new Promise<never>(() => {});
  const work = () => {
    writeFileSync(at('a.txt'), 'work\n');
    writeFileSync(at('new.txt'), 'new\n');
    rmSync(at('b.txt'), { force: true });
  };
  const back = () => {
    expect(readFileSync(at('a.txt'), 'utf8')).toBe('work\n');
    expect(readFileSync(at('new.txt'), 'utf8')).toBe('new\n');
    expect(existsSync(at('b.txt'))).toBe(false);
  };
  // The process ends here: nothing after the run is executed.
  const cutOff = async () => {
    const onStart = await holdFiles(linked, await workspaceTree(linked), ['x'], start);
    await new Promise<void>((done) => {
      void onStart(() => {
        done();
        return never();
      });
    });
    expect(existsSync(at('new.txt'))).toBe(false);
    expect(existsSync(at('b.txt'))).toBe(true);
  };
  const extra: string[][] = [];
  const recover = () => recoverHeld(linked, (names) => extra.push(names));

  work();
  await cutOff();
  expect(await heldRefs(main)).toHaveLength(1);
  // Not even a cleanup of the repository loses the work.
  await git(main, ['gc', '--prune=now', '--quiet']);
  expect(await recover()).toEqual({ restored: true, saved: undefined });
  back();
  expect(extra).toEqual([['x']]);
  expect(await heldRefs(main)).toEqual([]);
  expect(await recover()).toBeUndefined();

  // Someone edited the old file before the app was opened again.
  await cutOff();
  writeFileSync(at('a.txt'), 'by hand\n');
  const { saved } = (await recover()) ?? {};
  back();
  expect(await git(main, ['show', `${saved}:a.txt`])).toBe('by hand');

  // While the folder has the work itself, later edits stay.
  const onStart = await holdFiles(linked, await workspaceTree(linked), [], start);
  await expect(onStart(async () => Promise.reject(new Error('failed')))).rejects.toThrow('failed');
  back();
  writeFileSync(at('a.txt'), 'later\n');
  expect(await recover()).toEqual({ restored: false, saved: undefined });
  expect(readFileSync(at('a.txt'), 'utf8')).toBe('later\n');
}, 60000);
