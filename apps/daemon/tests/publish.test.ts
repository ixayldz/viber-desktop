import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { MergeResult, PushResult, Thread, WorkspaceDiff } from '@viber-desktop/contracts';
import { git, initRepository, newPrAddress, webAddress } from '@viber-desktop/git';
import { expect, it, vi } from 'vitest';
import { createPullRequest } from '../src/pull-request.js';
import { open, repo, ScriptedAdapter, temp } from './helpers.js';

const noWorker = async () => {};
const show = (root: string, ref: string) => git(root, ['show', ref]);

it('turns a plain folder into a repository without dependencies or keys', async () => {
  const root = temp();
  mkdirSync(join(root, 'node_modules'));
  for (const name of ['app.js', '.env', 'server.pem', '.env.example', 'node_modules/x.js'])
    writeFileSync(join(root, name), 'x');
  const { call, project } = await open([new ScriptedAdapter(noWorker, noWorker)]);
  const projectId = await project(root);
  expect(await call('git.info', { projectId })).toEqual({ repository: false, hasCommits: false });
  expect(await call('git.init', { projectId })).toEqual({
    repository: true,
    hasCommits: true,
    branch: 'main',
  });
  expect(await git(root, ['ls-files'])).toBe('.env.example\napp.js');
  expect(existsSync(join(root, '.gitignore'))).toBe(false);
  const head = await git(root, ['rev-parse', 'HEAD']);
  await initRepository(root);
  expect(await git(root, ['rev-parse', 'HEAD'])).toBe(head);
});

it('applies a task to the project around other edits, again after more work, never on conflict', async () => {
  const root = await repo();
  const file = join(root, 'shared.txt');
  const contents = ['ONE\ntwo\nthree\n', 'FIRST\ntwo\nthree\n', 'FIRST\ntwo\nTHREE\n'];
  const adapter = new ScriptedAdapter(noWorker, async (_tools, { cwd }) => {
    writeFileSync(join(cwd, 'shared.txt'), contents.shift() ?? '');
    writeFileSync(join(cwd, 'new.txt'), `${contents.length}\n`);
  });
  const { call, project, settled } = await open([adapter]);
  const projectId = await project(root);
  const { id: threadId } = await call<Thread>('thread.start', {
    projectId,
    provider: 'codex',
    input: { text: 'first' },
  });
  await settled(threadId);
  const apply = () => call<MergeResult>('git.apply', { threadId });
  const again = async () => {
    await call('turn.start', { threadId, input: { text: 'more' } });
    await settled(threadId);
  };
  // The person edited another line and has a file of their own.
  writeFileSync(file, 'one\ntwo\nthree\nfour\n');
  writeFileSync(join(root, 'mine.txt'), 'mine');
  const head = await git(root, ['rev-parse', 'HEAD']);
  const first = await apply();
  expect(first.conflicts).toEqual([]);
  expect(first.files.map((f) => f.path).sort()).toEqual(['new.txt', 'shared.txt']);
  expect(readFileSync(file, 'utf8')).toBe('ONE\ntwo\nthree\nfour\n');
  expect(readFileSync(join(root, 'mine.txt'), 'utf8')).toBe('mine');
  expect(await git(root, ['rev-parse', 'HEAD'])).toBe(head);
  // The same line changed once more. Compared with the start of the task that is a conflict.
  await again();
  expect((await apply()).conflicts).toEqual([]);
  expect(readFileSync(file, 'utf8')).toBe('FIRST\ntwo\nthree\nfour\n');
  await again();
  writeFileSync(file, 'one\ntwo\nmy own line\n');
  const refused = await apply();
  expect(refused.conflicts).toContain('shared.txt');
  expect(readFileSync(file, 'utf8')).toBe('one\ntwo\nmy own line\n');
  expect(readFileSync(join(root, 'new.txt'), 'utf8')).toBe('1\n');
}, 60000);

it('commits, extends and pushes a branch, but never main', async () => {
  const root = await repo();
  const remote = temp();
  await git(remote, ['init', '--bare', '-b', 'main']);
  await git(root, ['remote', 'add', 'origin', remote]);
  await git(root, ['push', 'origin', 'main']);
  await git(root, ['config', 'user.name', 'Person']);
  await git(root, ['config', 'user.email', 'person@example.com']);
  let round = 0;
  const adapter = new ScriptedAdapter(noWorker, async (_tools, { cwd }) => {
    // Trailing spaces must not stop a commit.
    writeFileSync(join(cwd, 'work.txt'), `round ${++round}  \n`);
  });
  const { call, project, settled } = await open([adapter]);
  const projectId = await project(root);
  const start = { projectId, provider: 'codex', input: { text: 'work' } };
  const { id: threadId } = await call<Thread>('thread.start', start);
  await settled(threadId);
  const commit = async (branch: string, id = threadId) => {
    const { head, tree } = await call<WorkspaceDiff>('diff.get', {
      threadId: id,
      scope: 'uncommitted',
    });
    return call('git.commit', { threadId: id, head, tree, branch, message: 'Add work' });
  };
  await expect(commit('main')).rejects.toThrow('separate branch');
  await commit('feature/work');
  await expect(commit('feature/work')).rejects.toThrow('No changes');
  await call('turn.start', { threadId, input: { text: 'again' } });
  await settled(threadId);
  await commit('feature/work');
  expect(await git(root, ['log', '--format=%an %s', 'feature/work'])).toBe(
    'Person Add work\nPerson Add work\nT init',
  );
  await git(root, ['branch', 'taken']);
  await expect(commit('taken')).rejects.toThrow('already exists');

  const pushed = await call<PushResult>('git.push', { threadId, branch: 'feature/work' });
  expect(pushed).toMatchObject({ branch: 'feature/work', remote: 'origin', base: 'main' });
  expect(await show(remote, 'feature/work:work.txt')).toBe('round 2');
  await expect(call('git.push', { threadId, branch: 'main' })).rejects.toThrow('separate branch');

  // A task in the project folder moves that folder to its new branch.
  const local = await call<Thread>('thread.start', { ...start, workspaceMode: 'local' });
  await settled(local.id);
  await commit('feature/local', local.id);
  expect(await git(root, ['symbolic-ref', '--short', 'HEAD'])).toBe('feature/local');
  expect(await git(root, ['status', '--porcelain'])).toBe('');
  expect(await show(root, 'feature/local:work.txt')).toBe('round 3');
}, 60000);

it('opens a pull request with the GitHub CLI and falls back to the page', async () => {
  const web = webAddress('https://person:secret@github.com/o/r.git');
  expect(web).toBe('https://github.com/o/r');
  expect(webAddress('git@github.com:o/r.git')).toBe(web);
  expect(webAddress('ssh://git@gitlab.com/o/r')).toBe('https://gitlab.com/o/r');
  expect(webAddress('D:/repos/r')).toBeUndefined();
  expect(webAddress('/repos/r')).toBeUndefined();
  const newPr = newPrAddress(web, 'main', 'a/b');
  expect(newPr).toBe('https://github.com/o/r/compare/main...a%2Fb?expand=1');
  const pushed = { branch: 'a/b', remote: 'origin', base: 'main', web, newPr };
  const calls: string[][] = [];
  const created = await createPullRequest('.', pushed, { title: 'T', body: 'B' }, async (args) => {
    calls.push(args);
    return 'https://github.com/o/r/pull/7\n';
  });
  expect(created).toEqual({ url: 'https://github.com/o/r/pull/7', created: true });
  const target = ['--head', 'a/b', '--base', 'main', '--title', 'T', '--body', 'B'];
  expect(calls[1]).toEqual(['pr', 'create', ...target]);
  const page = await createPullRequest('.', pushed, { title: 'T', body: '' }, async () => {
    throw new Error('not signed in');
  });
  expect(page).toEqual({ url: newPr, created: false });
});

it('runs a shell in the folder of the task and keeps it when the page comes back', async () => {
  const { call, project, settled, listen } = await open();
  const root = await repo();
  const projectId = await project(root);
  const { id: threadId } = await call('thread.start', {
    projectId,
    provider: 'mock',
    input: { text: 'x' },
  });
  await settled(threadId);
  let seen = '';
  let ended = false;
  listen((method, params) => {
    if (method === 'terminal.data') seen += params.data;
    if (method === 'terminal.exit') ended = true;
  });
  const size = { threadId, cols: 200, rows: 30 };
  const { terminalId } = await call('terminal.open', size);
  const run = process.platform === 'win32' ? '(Get-Location).Path; "a" + "b"' : 'pwd; echo a""b';
  await call('terminal.input', { terminalId, data: `${run}\r` });
  await vi.waitFor(() => expect(seen).toMatch(/\bab\b/), { timeout: 25000, interval: 100 });
  expect(seen.toLowerCase()).toContain(realpathSync.native(root).toLowerCase());
  const again = await call('terminal.open', { ...size, cols: 100 });
  expect(again.terminalId).toBe(terminalId);
  expect(again.output).toContain('ab');
  await call('thread.archive', { threadId });
  await vi.waitFor(() => expect(ended).toBe(true), { timeout: 10000 });
  await expect(call('terminal.input', { terminalId, data: 'x' })).rejects.toThrow('ended');
}, 60000);

it('starts from the files in the project folder, also when they are not committed', async () => {
  const root = await repo();
  const seen: string[] = [];
  const adapter = new ScriptedAdapter(noWorker, async (_tools, { cwd }) => {
    seen.push(readFileSync(join(cwd, 'shared.txt'), 'utf8'));
    seen.push(String(existsSync(join(cwd, 'draft.txt'))), String(existsSync(join(cwd, '.env'))));
    writeFileSync(join(cwd, 'draft.txt'), 'draft and more\n');
  });
  const { call, project, settled } = await open([adapter]);
  const projectId = await project(root);
  writeFileSync(join(root, 'shared.txt'), 'one\ntwo\nthree\nlocal\n');
  writeFileSync(join(root, 'draft.txt'), 'draft\n');
  writeFileSync(join(root, '.env'), 'SECRET=1');
  await git(root, ['add', 'draft.txt']);
  const before = await git(root, ['status', '--porcelain']);
  expect(await call('git.info', { projectId })).toMatchObject({ changes: 3 });
  const start = async (extra: object = {}) => {
    const { id } = await call<Thread>('thread.start', {
      projectId,
      provider: 'codex',
      input: { text: 'go' },
      ...extra,
    });
    return (await settled(id)).thread;
  };
  const thread = await start();
  expect(seen.splice(0)).toEqual(['one\ntwo\nthree\nlocal\n', 'true', 'false']);
  expect(thread.workspace.includesLocal).toBe(true);
  expect(await git(root, ['status', '--porcelain'])).toBe(before);

  // Only the work of the task shows up and comes back.
  const diff = await call<WorkspaceDiff>('diff.get', { threadId: thread.id, scope: 'thread' });
  expect(diff.patch).toContain('+draft and more');
  expect(diff.patch).not.toContain('local');
  const applied = await call<MergeResult>('git.apply', { threadId: thread.id });
  expect(applied).toMatchObject({ conflicts: [], files: [{ path: 'draft.txt' }] });
  expect(readFileSync(join(root, 'shared.txt'), 'utf8')).toBe('one\ntwo\nthree\nlocal\n');
  // What the person staged stays staged as it was.
  expect(await git(root, ['show', ':draft.txt'])).toBe('draft');
  expect(readFileSync(join(root, 'draft.txt'), 'utf8')).toBe('draft and more\n');

  // The local changes stay a commit of their own.
  const { head, tree } = await call<WorkspaceDiff>('diff.get', {
    threadId: thread.id,
    scope: 'uncommitted',
  });
  await call('git.commit', { threadId: thread.id, message: 'Work', branch: 'feat/x', head, tree });
  const log = await git(root, ['log', '--format=%s', 'feat/x']);
  expect(log.split('\n')).toEqual(['Work', 'Uncommitted project changes', 'init']);

  // Someone who names a base gets exactly that.
  const named = await start({ baseRef: 'HEAD' });
  expect(seen.splice(0)).toEqual(['one\ntwo\nthree\n', 'false', 'false']);
  expect(named.workspace.includesLocal).toBeUndefined();
}, 60000);
