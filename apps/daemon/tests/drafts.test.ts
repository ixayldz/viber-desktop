import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { git } from '@viber-desktop/git';
import { expect, it, vi } from 'vitest';
import { type Loose, open, repo, type Script, ScriptedAdapter, temp } from './helpers.js';

const asked = async (server: Loose, method: string, params = {}) => {
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method, params });
  const headers = { ...server.headers, 'Content-Type': 'application/json' };
  const res = await fetch(server.url, { method: 'POST', headers, body });
  return { status: res.status, ...((await res.json()) as Loose) };
};

it('gets the copy and the model ready while the person writes', async () => {
  const seen: Loose = {};
  const work: Script = async (_, { cwd }) => {
    seen.files = [readFileSync(join(cwd, 'shared.txt'), 'utf8'), existsSync(join(cwd, 'new.txt'))];
  };
  const adapter = new ScriptedAdapter(work, work);
  const { call, project, settled } = await open([adapter]);
  expect(await call('system.health')).toMatchObject({
    gitVersion: expect.stringMatching(/^\d+\./),
    nodeVersion: process.versions.node,
  });
  const root = await repo();
  const projectId = await project(root);
  const settings = {
    projectId,
    provider: 'codex',
    workspaceMode: 'worktree',
    policy: 'auto_edits',
  };
  await call('thread.prepare', settings);
  await vi.waitFor(() => expect(adapter.sessions).toHaveLength(1), { timeout: 20000 });
  const [session] = adapter.sessions as Loose[];
  // Nobody sees a draft, and its model learns which tools there are but cannot use them yet.
  expect(await call('thread.list', { projectId, includeArchived: true })).toEqual([]);
  const memory = session.mcpServers.find((s: Loose) => s.name === 'viber_desktop_memory');
  expect((await asked(memory, 'tools/list')).result.tools).toHaveLength(2);
  const used = await asked(memory, 'tools/call', { name: 'search_memory', arguments: {} });
  expect(used).toMatchObject({ status: 401, error: 'Unauthorized' });
  expect(used.result).toBeUndefined();
  const stranger = { ...memory, headers: { Authorization: 'Bearer x' } };
  expect((await asked(stranger, 'tools/list')).status).toBe(401);

  // Another letter changes nothing, and what the person saves meanwhile still counts.
  await call('thread.prepare', settings);
  writeFileSync(join(root, 'shared.txt'), 'one\nlater\n');
  writeFileSync(join(root, 'new.txt'), 'x');
  const thread = await call('thread.start', { ...settings, input: { text: 'go' } });
  const { turns, thread: done } = await settled(thread.id);
  expect(turns[0].error).toBeUndefined();
  expect(adapter.sessions).toHaveLength(1);
  expect(thread.workspace.path).toBe(session.cwd);
  expect(done.providerSessionId).toBe('scripted');
  expect(seen.files).toEqual(['one\nlater\n', true]);
  // The next task does not get the same copy.
  const second = await call('thread.start', { ...settings, input: { text: 'go' } });
  expect(second.id).not.toBe(thread.id);
  await settled(second.id);
}, 90000);

it('leaves nothing behind when the message never comes', async () => {
  const none: Script = async () => {};
  const adapter = new ScriptedAdapter(none, none);
  const home = temp();
  const { daemon, call, project } = await open([adapter], home);
  const root = await repo();
  const projectId = await project(root);
  const settings = { projectId, provider: 'codex', workspaceMode: 'worktree' };
  await call('thread.prepare', settings);
  const record = join(home, 'run', 'draft.json');
  const left = readFileSync(record, 'utf8');
  const path = JSON.parse(left).thread.workspace.path;
  expect(existsSync(path)).toBe(true);
  // The settings of another kind of task make the first draft useless.
  await call('thread.prepare', { ...settings, workspaceMode: 'local' });
  await vi.waitFor(() => expect(existsSync(path)).toBe(false), { timeout: 20000 });
  await call('thread.prepare', settings);
  await daemon.stop();
  const branches = () => git(root, ['branch', '--list', 'viber-desktop/*']);
  expect(await branches()).toBe('');
  expect(existsSync(record)).toBe(false);
  expect(readdirSync(join(home, 'worktrees', projectId))).toEqual([]);

  // After a crash the next start clears it away.
  await git(root, ['worktree', 'add', '-b', JSON.parse(left).thread.workspace.branch, path]);
  writeFileSync(record, left);
  await open([adapter], home);
  await vi.waitFor(async () => expect(await branches()).toBe(''), { timeout: 20000 });
  expect(existsSync(path)).toBe(false);
}, 90000);
