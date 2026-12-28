import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { AdapterSink } from '@viber-desktop/adapter-sdk';
import type { ApprovalRequest, Item, Thread } from '@viber-desktop/contracts';
import { transcript } from '@viber-desktop/core';
import { expect, it, vi } from 'vitest';
import { shortPaths } from '../src/adapter-host.js';
import { placeFiles } from '../src/uploads.js';
import { open, repo, ScriptedAdapter, temp } from './helpers.js';

it('keeps answers and refusals in the conversation and warns about the sandbox once', async () => {
  const question = 'Which colour?';
  const run = async (_: unknown, opts: { cwd: string }, _text: string, sink: AdapterSink) => {
    const options: ApprovalRequest['options'] = ['allow_once', 'deny'];
    sink.emit({
      type: 'itemCompleted',
      itemId: 'itm_before' as never,
      body: { type: 'agent_message', text: 'One question first' },
    });
    await sink.requestApproval({
      kind: 'question',
      summary: question,
      input: { questions: [{ question, options: [{ label: 'Blue' }] }] },
      options,
      providerRef: 1,
    });
    await sink.requestApproval({
      kind: 'command',
      summary: 'Deploy',
      command: 'pnpm deploy',
      cwd: opts.cwd,
      options,
      providerRef: 2,
    });
    sink.emit({
      type: 'itemCompleted',
      itemId: 'itm_file' as never,
      body: {
        type: 'file_change',
        changes: [{ path: join(opts.cwd, 'src', 'a.ts'), kind: 'add' }],
      },
    });
  };
  const adapter = new ScriptedAdapter(run, run);
  const caps = adapter.capabilities();
  adapter.capabilities = () => ({ ...caps, enforcesSandbox: false });
  const { call, project, settled } = await open([adapter]);
  const projectId = await project(await repo());
  const { id: threadId } = await call('thread.start', {
    projectId,
    provider: 'codex',
    input: { text: 'go' },
  });
  const waiting = (kind: string) =>
    vi.waitFor(
      async () => {
        const { pendingApprovals } = await call('thread.get', { threadId });
        const found = pendingApprovals.find((a: ApprovalRequest) => a.kind === kind);
        if (!found) throw new Error('not asked yet');
        return found.id as string;
      },
      { timeout: 20000, interval: 50 },
    );
  const answer = async () => {
    await call('approval.respond', {
      approvalId: await waiting('question'),
      decision: 'allow_once',
      answers: { [question]: 'Blue' },
    });
    await call('approval.respond', {
      approvalId: await waiting('command'),
      decision: 'deny',
      feedback: 'Not today',
    });
    return settled(threadId);
  };
  const { items } = await answer();
  const outcomes = items.flatMap((i) => (i.type === 'approval' ? [i.outcome] : []));
  expect(outcomes).toEqual([
    { decision: 'allow_once', summary: question, answers: { [question]: 'Blue' } },
    { decision: 'deny', summary: 'pnpm deploy', feedback: 'Not today' },
  ]);
  // A step that ended before the question stays above it.
  expect(items.slice(2, 4).map((i) => i.type)).toEqual(['agent_message', 'approval']);
  expect(items.find((i) => i.type === 'file_change')).toMatchObject({
    changes: [{ path: 'src/a.ts' }],
  });
  const text = transcript(items);
  expect(text).toContain(`Assistant asked: ${question}\nUser: Blue`);
  expect(text).toContain('[The user refused: pnpm deploy. Reason: Not today]');

  await call('turn.start', { threadId, input: { text: 'again' } });
  const after = await answer();
  expect(after.items.filter((i: Item) => i.type === 'notice')).toHaveLength(1);
}, 60000);

it('shortens paths inside the task folder only', () => {
  const root = resolve('work');
  const change = (path: string) =>
    shortPaths({ type: 'file_change', changes: [{ path, kind: 'add' }] }, root);
  expect(change(join(root, 'a', 'b.ts'))).toMatchObject({ changes: [{ path: 'a/b.ts' }] });
  for (const path of [resolve('workshop', 'b.ts'), resolve('other.ts'), 'a/b.ts', root])
    expect(change(path)).toMatchObject({ changes: [{ path }] });
  const read = { type: 'tool_call' as const, tool: 'Read', input: { path: join(root, 'x') } };
  expect(shortPaths(read, root)).toMatchObject({ input: { path: 'x' } });
  expect(shortPaths({ ...read, server: 'files' }, root)).toMatchObject({ input: read.input });
});

it('copies a conversation with its files and lets another provider go on', async () => {
  const seen: { cwd: string; text: string }[] = [];
  const work = async (_: unknown, { cwd }: { cwd: string }, text: string, sink: AdapterSink) => {
    seen.push({ cwd, text });
    writeFileSync(join(cwd, `${seen.length}.txt`), text.slice(-6));
    const body = { type: 'agent_message' as const, text: `Answer ${seen.length}` };
    sink.emit({ type: 'itemCompleted', itemId: `itm_${seen.length}` as never, body });
  };
  const { call, project, settled } = await open([
    new ScriptedAdapter(work, work, 'codex'),
    new ScriptedAdapter(work, work, 'claude'),
  ]);
  const root = await repo();
  const projectId = await project(root);
  const { id } = await call('thread.start', {
    projectId,
    provider: 'codex',
    input: { text: 'first step' },
  });
  await settled(id);
  const copy = await call<Thread>('thread.fork', { threadId: id });
  expect(copy).toMatchObject({ origin: 'fork', status: 'idle', provider: 'codex' });
  expect(copy.workspace.path).not.toBe(seen[0]?.cwd);
  expect(readFileSync(join(copy.workspace.path, '1.txt'), 'utf8')).toBe('t step');
  const before = await settled(copy.id);
  expect(before.items.map((i) => i.type)).toEqual(['user_message', 'agent_message']);

  await call('thread.configure', { threadId: copy.id, provider: 'claude' });
  await call('turn.start', { threadId: copy.id, input: { text: 'other way' } });
  const after = await settled(copy.id);
  expect(after.thread.workspace.setupPending).toBeUndefined();
  expect(after.items).toHaveLength(4);
  expect(seen[1]?.text).toContain('User: first step');
  expect(seen[1]?.text).toContain('Assistant: Answer 1');
  expect(existsSync(join(copy.workspace.path, '2.txt'))).toBe(true);
  // The original stays as it was.
  expect(existsSync(join(seen[0]?.cwd ?? '', '2.txt'))).toBe(false);
  expect((await settled(id)).items).toHaveLength(2);
  const diff = await call('diff.get', { threadId: copy.id, scope: 'thread' });
  expect(diff.patch).toContain('1.txt');
  expect(diff.patch).toContain('2.txt');

  // Going back to a message leaves out that message, everything after it and its files.
  await call('turn.start', { threadId: id, input: { text: 'wrong step' } });
  const { turns } = await settled(id);
  const back = await call<Thread>('thread.fork', { threadId: id, beforeTurnId: turns[1].id });
  expect((await settled(back.id)).items.map((i) => i.type)).toEqual([
    'user_message',
    'agent_message',
  ]);
  expect(existsSync(join(back.workspace.path, '1.txt'))).toBe(true);
  expect(existsSync(join(back.workspace.path, '3.txt'))).toBe(false);
  const start = await call<Thread>('thread.fork', { threadId: id, beforeTurnId: turns[0].id });
  expect((await settled(start.id)).items).toEqual([]);
  expect(existsSync(join(start.workspace.path, '1.txt'))).toBe(false);
  await call('turn.start', { threadId: start.id, input: { text: 'better step' } });
  await settled(start.id);
  expect(seen.at(-1)?.text).not.toContain('Record of this conversation');
  expect(existsSync(join(seen[0]?.cwd ?? '', '3.txt'))).toBe(true);
}, 60000);

it('sends a command as written and lists commands only for a reviewed project', async () => {
  const seen: string[] = [];
  const run = async (_: unknown, _opts: unknown, text: string) => void seen.push(text);
  const asked: string[] = [];
  const adapter = Object.assign(new ScriptedAdapter(run, run), {
    listCommands: async (cwd: string) => {
      asked.push(cwd);
      return [{ name: 'greet', description: 'Greets' }];
    },
  });
  const { call, project, settled } = await open([adapter]);
  const root = await repo();
  const projectId = await project(root);
  const commands = () => call('provider.commands', { projectId, provider: 'codex' });
  expect(await commands()).toEqual([{ name: 'greet', description: 'Greets' }]);
  const thread = await call('thread.start', {
    projectId,
    provider: 'codex',
    input: { text: '/greet Ada' },
  });
  await settled(thread.id);
  await call('turn.start', { threadId: thread.id, input: { text: 'src/a.ts nedir?' } });
  await settled(thread.id);
  expect(seen[0]).toBe('/greet Ada');
  expect(seen[1]).toMatch(/^Optional: .*src\/a\.ts nedir\?$/s);

  writeFileSync(join(root, '.mcp.json'), '{"mcpServers":{}}');
  expect(await commands()).toEqual([]);
  expect(asked).toHaveLength(1);
});

it('copies attached files into the task, tells the model and keeps them out of the result', async () => {
  const seen: string[] = [];
  const run = async (_: unknown, opts: { cwd: string }, text: string) => {
    seen.push(
      text,
      readFileSync(join(opts.cwd, '.viber-desktop-artifacts/files/rapor.csv'), 'utf8'),
    );
    writeFileSync(join(opts.cwd, 'new.txt'), 'x');
  };
  const { call, daemon, project, settled } = await open([new ScriptedAdapter(run, run)]);
  const upload = (content: string | Uint8Array<ArrayBuffer>) => {
    const body = new FormData();
    body.append('file', new Blob([content]), 'rapor.csv');
    const headers = { authorization: `Bearer ${daemon.localToken}` };
    return fetch(`${daemon.httpUrl}/api/uploads`, { method: 'POST', headers, body });
  };
  const { uploadId } = (await (await upload('a;b')).json()) as { uploadId: string };
  const { id } = await call('thread.start', {
    projectId: await project(await repo()),
    provider: 'codex',
    policy: 'auto_edits',
    workspaceMode: 'worktree',
    input: { text: 'Read it', files: [{ uploadId, name: 'rapor.csv' }] },
  });
  const { items, thread } = await settled(id);
  expect(seen[0]).toContain('- .viber-desktop-artifacts/files/rapor.csv');
  expect(seen[0]?.endsWith('Read it')).toBe(true);
  expect(seen[1]).toBe('a;b');
  expect(items[0]).toMatchObject({ type: 'user_message', files: ['rapor.csv'] });
  const { files } = await call('git.apply', { threadId: thread.id });
  expect(files.map((f: { path: string }) => f.path)).toEqual(['new.txt']);
  // A copy keeps the attached files and says where they are.
  const copy = await call<Thread>('thread.fork', { threadId: id });
  await call('turn.start', { threadId: copy.id, input: { text: 'Again' } });
  await settled(copy.id);
  expect(seen[2]).toContain(
    'User: Read it [Attached in .viber-desktop-artifacts/files: rapor.csv]',
  );
  expect(seen[3]).toBe('a;b');
  // A file over the limit is refused instead of being cut.
  expect((await upload(new Uint8Array(21 * 1024 * 1024))).status).toBe(413);
}, 60000);

it('gives attached files safe names and never overwrites a different one', () => {
  const uploads = temp();
  const root = temp();
  const add = (uploadId: string, text: string) => {
    writeFileSync(join(uploads, uploadId), text);
    writeFileSync(join(uploads, `${uploadId}.json`), JSON.stringify({ storedName: uploadId }));
    return uploadId as never;
  };
  const place = (uploadId: string, name: string, text: string) =>
    placeFiles(uploads, root, [{ uploadId: add(uploadId, text), name }]);
  mkdirSync(join(root, 'src'));
  expect(placeFiles(uploads, root)).toBe('');
  expect(existsSync(join(root, '.viber-desktop-artifacts'))).toBe(false);
  expect(place('a', '..\\..\\x?.txt', '1')).toContain('- .viber-desktop-artifacts/files/x_.txt\n');
  expect(place('b', 'x_.txt', '2')).toContain('- .viber-desktop-artifacts/files/x_-2.txt\n');
  expect(place('c', 'x_.txt', '1')).toContain('- .viber-desktop-artifacts/files/x_.txt\n');
  expect(readFileSync(join(root, '.viber-desktop-artifacts/files/x_.txt'), 'utf8')).toBe('1');
  expect(readFileSync(join(root, '.viber-desktop-artifacts/.gitignore'), 'utf8')).toBe('*\n');
});
