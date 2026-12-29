import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Item, Thread } from '@viber-desktop/contracts';
import { git } from '@viber-desktop/git';
import { expect, it, vi } from 'vitest';
import { mcpServers, saveMcp } from '../src/mcp.js';
import { readVerdict, requiresVerification } from '../src/team.js';
import { type Loose, open, repo, type Script, ScriptedAdapter, temp } from './helpers.js';

const codex = { provider: 'codex' as const };

it('runs the demo team: two workers in own worktrees, both merged into the lead', async () => {
  const { call, project, settled } = await open();
  const projectId = await project(await repo());
  const lead = await call('thread.start', {
    projectId,
    provider: 'mock',
    team: [{ provider: 'mock' }, { provider: 'mock', model: 'mock-fast' }],
    input: { text: '#scenario:team' },
  });
  expect(lead.workspace.mode).toBe('worktree');
  const { thread, items, turns } = await settled(lead.id);
  expect(turns[0].error).toBeUndefined();
  expect(thread.status).toBe('idle');
  expect(existsSync(join(thread.workspace.path, 'hello.test.cjs'))).toBe(true);
  expect(readFileSync(join(thread.workspace.path, 'hello.txt'), 'utf8')).toContain('Merhaba');
  const workers = (await call<Thread[]>('thread.list', { projectId })).filter(
    (t) => t.parentId === lead.id,
  );
  expect(workers.map((w) => [w.role, w.origin, w.workspace.mode])).toEqual([
    ['worker', 'team', 'worktree'],
    ['worker', 'team', 'worktree'],
  ]);
  const cards = items.filter((i) => i.type === 'subagent');
  expect(cards.map((c) => c.type === 'subagent' && c.childThreadId).sort()).toEqual(
    workers.map((w) => w.id).sort(),
  );
  await call('thread.archive', { threadId: lead.id });
  const after = await call<Thread[]>('thread.list', { projectId, includeArchived: true });
  expect(after.every((t) => t.status === 'archived')).toBe(true);
}, 120000);

it('gives workers the current files, merges around edits and reports conflicts untouched', async () => {
  const seen: Record<string, Loose> = {};
  const adapter = new ScriptedAdapter(
    async (tools, { cwd }) => {
      const file = join(cwd, 'shared.txt');
      writeFileSync(file, 'ONE\ntwo\nthree\n');
      await tools('start_worker', { member: 1, title: 'Tail', task: 'tail' });
      await tools('start_worker', { member: 1, title: 'Head', task: 'head' });
      seen.wait = (await tools('wait_workers', { all: true, timeout_seconds: 20 })).value;
      seen.result = (await tools('worker_result', { worker: 'w1', patch: true })).value;
      writeFileSync(file, 'uno\ntwo\nthree\n');
      seen.clean = (await tools('merge_worker', { worker: 'w1' })).value;
      seen.afterClean = readFileSync(file, 'utf8');
      seen.conflict = (await tools('merge_worker', { worker: 'w2' })).value;
      seen.afterConflict = readFileSync(file, 'utf8');
      seen.again = (await tools('merge_worker', { worker: 'w1' })).value;
      await tools('message_worker', { worker: 'w1', message: 'more' });
      await tools('wait_workers', { timeout_seconds: 20 });
      seen.more = (await tools('merge_worker', { worker: 'w1' })).value;
      seen.afterMore = readFileSync(file, 'utf8');
      seen.bad = await tools('start_worker', { member: 9, title: 'x', task: 'y' });
      seen.unknown = await tools('worker_result', { worker: 'w7' });
    },
    async (_tools, { cwd }, text) => {
      const file = join(cwd, 'shared.txt');
      const now = readFileSync(file, 'utf8').replaceAll('\r\n', '\n');
      seen.start ??= now;
      if (text.includes('tail')) writeFileSync(file, `${now}four\n`);
      if (text.includes('head')) writeFileSync(file, now.replace('ONE', 'eins'));
      if (text.includes('more')) writeFileSync(join(cwd, 'more.txt'), 'more\n');
    },
  );
  const { call, project, settled } = await open([adapter]);
  const projectId = await project(await repo());
  const lead = await call('thread.start', {
    projectId,
    ...codex,
    policy: 'auto_edits',
    team: [{ ...codex, model: 'm', note: 'tests' }],
    input: { text: 'go' },
  });
  const { turns, items } = await settled(lead.id);
  expect(turns[0].error).toBeUndefined();
  const lf = (s: string) => s.replaceAll('\r\n', '\n');
  // The worker saw the uncommitted edit of the lead.
  // Only the lead gives up the agents of its own CLI.
  expect(adapter.sessions.map((s) => s.team)).toEqual([true, false, false]);
  expect(seen.start).toBe('ONE\ntwo\nthree\n');
  expect(seen.wait.workers.map((w: Loose) => w.status)).toEqual(['done', 'done']);
  expect(seen.result.files).toEqual([{ path: 'shared.txt', kind: 'modify', added: 1, removed: 0 }]);
  expect(seen.result.patch).toContain('+four');
  expect(seen.clean).toMatchObject({ merged: true, files: [{ path: 'shared.txt' }] });
  expect(lf(seen.afterClean)).toBe('uno\ntwo\nthree\nfour\n');
  expect(seen.conflict).toMatchObject({ merged: false, conflicts: ['shared.txt'] });
  expect(seen.afterConflict).toBe(seen.afterClean);
  expect(seen.again).toEqual({ merged: true, files: [] });
  expect(seen.more.files).toMatchObject([{ path: 'more.txt', kind: 'add' }]);
  expect(seen.afterMore).toBe(seen.afterClean);
  expect(seen.bad).toMatchObject({ isError: true });
  expect(seen.unknown.value).toContain('Unknown worker');
  expect(items.filter((i) => i.type === 'file_change')).toHaveLength(2);
  const [leadOpts, workerOpts] = adapter.sessions;
  expect(leadOpts?.systemPromptAppend).toContain('1. codex m (tests)');
  expect(workerOpts?.systemPromptAppend).toContain('You are a worker');
  expect(workerOpts?.mcpServers.map((s) => s.name)).toEqual([
    'viber_desktop_browser',
    'viber_desktop_app',
    'viber_desktop_memory',
  ]);
  expect(workerOpts?.policy.mode).toBe('auto_edits');
}, 120000);

it('limits running workers, stops the team with its lead and rejects a stale key', async () => {
  let refused: Loose;
  let server: Loose;
  const hang = () => new Promise<void>(() => {});
  const adapter = new ScriptedAdapter(async (tools, opts) => {
    server = opts.mcpServers.find((s) => s.name === 'viber_desktop');
    for (let i = 0; i < 4; i++) await tools('start_worker', { member: 1, title: 'w', task: 't' });
    refused = await tools('start_worker', { member: 1, title: 'w', task: 't' });
    await tools('wait_workers', {});
  }, hang);
  const { call, project, settled } = await open([adapter]);
  const projectId = await project(await repo());
  const lead = await call('thread.start', {
    projectId,
    ...codex,
    team: [codex],
    input: { text: 'go' },
  });
  const running = async () =>
    (await call<Thread[]>('thread.list', { projectId })).filter(
      (t) => t.parentId === lead.id && t.status === 'running',
    ).length;
  await vi.waitFor(async () => expect([await running(), !!refused]).toEqual([4, true]), {
    timeout: 60000,
    interval: 50,
  });
  expect(refused.value).toContain('4 workers are running');
  const post = () =>
    fetch(server.url, {
      method: 'POST',
      headers: { ...server.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
  const listed = await (await post()).json();
  expect(listed.result.tools.map((t: Loose) => t.name)).toContain('merge_worker');
  await call('turn.interrupt', { threadId: lead.id });
  expect((await settled(lead.id)).thread.status).toBe('interrupted');
  await vi.waitFor(async () => expect(await running()).toBe(0), { timeout: 15000 });
  expect((await post()).status).toBe(401);
  expect((await fetch(server.url, { method: 'POST' })).status).toBe(401);
  expect((await fetch(server.url)).status).toBe(405);
}, 120000);

it('stops at once while a tool call is still waiting for its answer', async () => {
  let answered = false;
  const hang = () => new Promise<void>(() => {});
  const adapter = new ScriptedAdapter(async (tools) => {
    await tools('start_worker', { member: 1, title: 'w', task: 't' });
    // Like a CLI that keeps its connection open after its task was stopped.
    await tools('wait_workers', {}).finally(() => {
      answered = true;
    });
  }, hang);
  const { daemon, call, project } = await open([adapter]);
  const projectId = await project(await repo());
  await call('thread.start', { projectId, ...codex, team: [codex], input: { text: 'go' } });
  await vi.waitFor(() => expect(adapter.sessions).toHaveLength(2), { timeout: 60000 });
  await new Promise((done) => setTimeout(done, 400));
  expect(answered).toBe(false);
  const began = Date.now();
  await daemon.stop();
  expect(Date.now() - began).toBeLessThan(8000);
}, 90000);

it('continues the same conversation with another provider', async () => {
  const texts: string[] = [];
  const script: Script = async (_tools, _opts, text) => {
    texts.push(text);
  };
  const first = new ScriptedAdapter(script, script);
  const second = new ScriptedAdapter(script, script, 'claude');
  const { call, project, settled } = await open([first, second]);
  const projectId = await project(await repo());
  const { id: threadId } = await call('thread.start', {
    projectId,
    ...codex,
    model: 'm',
    input: { text: 'Remember the word quokka' },
  });
  await settled(threadId);
  await call('turn.start', { threadId, input: { text: 'again' } });
  await settled(threadId);
  expect(texts[1]).not.toContain('Record of this conversation');
  const moved = await call('thread.configure', { threadId, provider: 'claude' });
  expect(moved).toMatchObject({ provider: 'claude' });
  expect(moved.model).toBeUndefined();
  expect(moved.providerSessionId).toBeUndefined();
  await call('turn.start', { threadId, input: { text: 'Which word?' } });
  await settled(threadId);
  expect(second.sessions).toHaveLength(1);
  expect(texts[2]).toContain('User: Remember the word quokka');
  expect(texts[2]?.endsWith('Which word?')).toBe(true);
  await call('turn.start', { threadId, input: { text: 'thanks' } });
  await settled(threadId);
  expect(texts[3]).not.toContain('quokka');
  await expect(call('thread.configure', { threadId, provider: 'mock' })).rejects.toThrow();
}, 120000);

it('keeps team tools out of plans and checks the team and other settings up front', async () => {
  const adapter = new ScriptedAdapter(
    async () => {},
    async () => {},
  );
  const home = temp();
  const { call, project, settled } = await open([adapter], home);
  const projectId = await project(await repo());
  const start = (extra: object) =>
    call('thread.start', { projectId, ...codex, input: { text: 'go' }, ...extra });
  await expect(start({ team: [{ provider: 'mock' }] })).rejects.toThrow();
  await expect(start({ team: [codex], workspaceMode: 'local' })).rejects.toThrow('worktree');
  const lead = await start({ team: [codex], input: { text: 'go', planOnly: true } });
  await settled(lead.id);
  expect(adapter.sessions.at(-1)?.mcpServers).toEqual([]);

  await call('thread.configure', {
    threadId: lead.id,
    model: 'other',
    reasoningEffort: 'high',
    policy: 'auto_edits',
  });
  await call('turn.start', { threadId: lead.id, input: { text: 'now' } });
  const { thread } = await settled(lead.id);
  expect(thread).toMatchObject({ model: 'other', policy: 'auto_edits', team: [codex] });
  expect(adapter.sessions.at(-1)).toMatchObject({ model: 'other', reasoningEffort: 'high' });
  expect(adapter.sessions.at(-1)?.mcpServers.map((s) => s.name)).toEqual([
    'viber_desktop_browser',
    'viber_desktop_app',
    'viber_desktop_tasks',
    'viber_desktop',
    'viber_desktop_memory',
  ]);
  const plain = await call('thread.configure', { threadId: lead.id, model: null, team: null });
  expect(plain.model).toBeUndefined();
  expect(plain.team).toBeUndefined();
  await expect(call('thread.configure', { threadId: lead.id, policy: 'full' })).rejects.toThrow();

  expect(() => saveMcp(home, 'viber_desktop', { command: 'node' })).toThrow('reserved');
  writeFileSync(join(home, 'mcp.json'), '{"mcpServers":{"Viber_Desktop":{"command":"node"}}}');
  expect(mcpServers(home, home)).toEqual([]);
}, 120000);

it('merges only what another model has verified, unless the lead gives a reason', async () => {
  const got: Record<string, Loose> = {};
  const verified: string[] = [];
  const say = (sink: Parameters<Script>[3], text: string) =>
    sink.emit({
      type: 'itemCompleted',
      itemId: `itm_${Math.random().toString(36).slice(2)}` as never,
      body: { type: 'agent_message', text },
    });
  const lead: Script = async (tools, { cwd }) => {
    const file = join(cwd, 'made.txt');
    const refused = await tools('start_worker', { member: 2, title: 'No', task: 'x' });
    got.refused = refused.isError;
    await tools('start_worker', { member: 1, title: 'Make', task: 'make it' });
    await tools('wait_workers', { all: true, timeout_seconds: 20 });
    // A reason does not replace the verification.
    got.first = (await tools('merge_worker', { worker: 'w1', unverified_reason: 'hurry' })).value;
    got.before = existsSync(file);
    await tools('message_worker', { worker: 'w1', message: 'fix it' });
    await tools('wait_workers', { all: true, timeout_seconds: 20 });
    got.second = (await tools('merge_worker', { worker: 'w1' })).value;
    got.after = readFileSync(file, 'utf8');
    await tools('message_worker', { worker: 'w1', message: 'break it' });
    await tools('wait_workers', { all: true, timeout_seconds: 20 });
    got.third = (await tools('merge_worker', { worker: 'w1' })).value;
    // Without the earlier version in the way the merge has no conflict.
    rmSync(file);
    const reason = { worker: 'w1', unverified_reason: 'the finding is wrong' };
    got.forced = (await tools('merge_worker', reason)).value;
    got.workers = (await tools('list_team')).value.workers.length;
  };
  const worker: Script = async (_, { cwd }, text) =>
    writeFileSync(join(cwd, 'made.txt'), text.includes('fix it') ? 'good' : 'bad');
  const verifier: Script = async (_, { cwd }, text, sink) => {
    verified.push(text);
    // Whatever a verifier leaves in its copy is never merged.
    writeFileSync(join(cwd, 'probe.txt'), 'x');
    const good = readFileSync(join(cwd, 'made.txt'), 'utf8') === 'good';
    say(sink, good ? 'Fine.\n\n**VERDICT: PASS**' : 'VERDICT: FAIL\nmade.txt:1 is bad');
  };
  const { call, project, settled } = await open([
    new ScriptedAdapter(lead, worker),
    new ScriptedAdapter(verifier, verifier, 'claude'),
  ]);
  const projectId = await project(await repo());
  const base = { projectId, provider: 'codex', input: { text: 'go' } };
  const verify = { provider: 'claude' as const, role: 'verify' as const };
  await expect(call('thread.start', { ...base, team: [verify] })).rejects.toThrow('at least one');
  const { id } = await call('thread.start', { ...base, team: [codex, verify] });
  const { items, turns, thread } = await settled(id, 60000);
  expect(turns[0].error).toBeUndefined();
  expect(got.refused).toBe(true);
  expect(got.first).toMatchObject({ merged: false, verification: { result: 'failed' } });
  expect(got.first.verification.findings).toContain('made.txt:1 is bad');
  expect(got.before).toBe(false);
  expect(got.second.merged).toBe(true);
  expect(got.after).toBe('good');
  expect(got.third.merged).toBe(false);
  expect(got.forced.merged).toBe(true);
  expect(existsSync(join(thread.workspace.path, 'probe.txt'))).toBe(false);
  // The same files are not checked twice, and verifiers do not count as workers.
  expect(verified).toHaveLength(3);
  expect(verified[0]).toContain('make it');
  expect(verified[0]).not.toContain('The report of the other agent');
  expect(got.workers).toBe(1);
  const notices = items.flatMap((i) => (i.type === 'notice' ? [i.text] : []));
  expect(notices.some((n) => n.includes('the finding is wrong'))).toBe(true);
}, 150000);

it('takes only a clear verdict as a pass', () => {
  expect(readVerdict('VERDICT: PASS if tests pass')).toBe('failed');
  expect(readVerdict('> VERDICT: PASS')).toBe('failed');
  expect(readVerdict('VERDICT: PASS\nBut the checks failed')).toBe('failed');
  for (const path of [
    '.viber-desktop/config.jsonc',
    'src/Auth.ts',
    'src\\policy-rules.ts',
    '.github/workflows/a.yml',
  ])
    expect(requiresVerification(path)).toBe(true);
  expect(requiresVerification('made.txt')).toBe(false);
  expect(readVerdict('all good\nVERDICT: PASS')).toBe('passed');
  expect(readVerdict('VERDICT: PASS\n…\nVERDICT: FAIL\n- a.ts:3')).toBe('failed');
  expect(readVerdict('It would be VERDICT: PASS if …')).toBe('failed');
  expect(readVerdict('looks fine')).toBe('failed');
});
