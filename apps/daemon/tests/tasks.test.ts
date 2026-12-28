import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Item, Thread } from '@viber-desktop/contracts';
import { git } from '@viber-desktop/git';
import { expect, it, vi } from 'vitest';
import { type Loose, open, repo, type Script, ScriptedAdapter } from './helpers.js';

const task = (name: string) => `viber_desktop_tasks/${name}`;
// Viber Desktop may add a hint before the words of the person.
const own = (sent: string) => sent.replace(/^Optional: .*\n/, '');
const ask = (tool: string) => ({
  kind: 'mcp_tool' as const,
  tool: `mcp__viber_desktop_tasks__${tool}`,
  summary: tool,
  input: {},
  options: ['allow_once' as const, 'allow_session' as const, 'deny' as const],
});

it('lets a task read, wait for and message another one of its project', async () => {
  const seen: string[] = [];
  const got: Record<string, Loose> = {};
  let release = () => {};
  const script: Script = async (tools, { cwd }, sent, sink) => {
    const text = own(sent);
    seen.push(text);
    if (text === 'write') writeFileSync(join(cwd, 'made.txt'), 'by the first task');
    if (text === 'slow') await new Promise<void>((done) => (release = done));
    if (text !== 'ask around') return;
    got.free = await sink.requestApproval(ask('read_task'));
    got.list = (await tools(task('list_tasks'))).value;
    const { tasks } = got.list;
    const id = tasks.find((t: Loose) => t.title === 'First').task;
    got.read = (await tools(task('read_task'), { task: id, patch: true })).value;
    got.wrong = await tools(task('read_task'), { task: 'thr_unknown' });
    const running = tasks.find((t: Loose) => t.title === 'Slow').task;
    const waiting = tools(task('wait_task'), { task: running, timeout_seconds: 20 });
    release();
    got.waited = (await waiting).value;
    got.message = (await tools(task('message_task'), { task: id, message: 'and now this' })).value;
  };
  const { call, project, settled } = await open([new ScriptedAdapter(script, script)]);
  const projectId = await project(await repo());
  const start = (title: string, text: string, projectOf = projectId) =>
    call<Thread>('thread.start', {
      projectId: projectOf,
      provider: 'codex',
      title,
      input: { text },
    });
  const first = await start('First', 'write');
  await settled(first.id);
  await start('Slow', 'slow');
  // Another project stays out of sight.
  const foreign = await start('Foreign', 'x', await project(await repo()));
  await settled(foreign.id);
  await vi.waitFor(() => expect(seen).toContain('slow'), { timeout: 20000 });
  const { thread } = await settled((await start('Asking', 'ask around')).id);
  expect(thread.status).toBe('idle');
  expect(got.free).toMatchObject({ decision: 'allow_once', decidedBy: 'rule:tasks' });
  expect(got.list.tasks.map((t: Loose) => t.title).sort()).toEqual(['First', 'Slow']);
  expect(got.read).toMatchObject({ status: 'done', requests: ['write'] });
  expect(got.read.files.map((f: Loose) => f.path)).toEqual(['made.txt']);
  expect(got.read.patch).toContain('by the first task');
  expect(got.wrong.isError).toBe(true);
  expect(got.waited.status).toBe('done');
  expect(got.message).toEqual({ task: first.id, status: 'running' });
  await vi.waitFor(() => expect(seen.at(-1)).toContain('and now this'), { timeout: 20000 });
  expect(seen.at(-1)).toContain('Asking');
  await settled(first.id);
}, 90000);

it('asks the person before a task starts another one', async () => {
  const seen: string[] = [];
  let made: Loose;
  const script: Script = async (tools, { cwd }, sent, sink) => {
    const text = own(sent);
    seen.push(text);
    if (text !== 'split') return;
    writeFileSync(join(cwd, 'shared.txt'), 'changed here');
    const answer = await sink.requestApproval(ask('start_task'));
    if (answer.decision === 'deny') throw new Error('denied');
    const input = { title: 'Second', message: 'other work', from_my_files: true };
    made = (await tools(task('start_task'), input)).value;
  };
  const { call, project, settled } = await open([new ScriptedAdapter(script, script)]);
  const { id: threadId } = await call('thread.start', {
    projectId: await project(await repo()),
    provider: 'codex',
    policy: 'auto',
    input: { text: 'split' },
  });
  const approval = await vi.waitFor(
    async () => {
      const [found] = (await call('thread.get', { threadId })).items.filter(
        (i: Item) => i.type === 'approval',
      );
      if (!found) throw new Error('not asked yet');
      return found;
    },
    { timeout: 20000, interval: 50 },
  );
  expect(seen).toEqual(['split']);
  await call('approval.respond', { approvalId: approval.approvalId, decision: 'allow_once' });
  const { items } = await settled(threadId);
  expect(items.find((i: Item) => i.type === 'subagent')).toMatchObject({
    description: 'Second',
    childThreadId: made.task,
  });
  const second = await settled(made.task);
  expect(second.thread).toMatchObject({ title: 'Second', policy: 'auto', origin: 'mcp' });
  expect(await git(second.thread.workspace.path, ['show', 'HEAD:shared.txt'])).toBe('changed here');
}, 60000);
