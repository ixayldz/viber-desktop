import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AdapterSink } from '@viber-desktop/adapter-sdk';
import type { Automation } from '@viber-desktop/contracts';
import { expect, it, vi } from 'vitest';
import { Automations } from '../src/automations.js';
import { type Loose, open, repo, ScriptedAdapter } from './helpers.js';

const DAY = 86_400_000;
const at = (iso: string) => Date.parse(iso);

// The daemon keeps its real clock. A second scheduler on the same data gets a clock we can move.
async function setup(script: (cwd: string, text: string, say: (text: string) => void) => unknown) {
  const run = async (_: unknown, opts: { cwd: string }, text: string, sink: AdapterSink) => {
    await script(opts.cwd, text, (reply) =>
      sink.emit({
        type: 'itemCompleted',
        itemId: `itm_${Math.random()}` as never,
        body: { type: 'agent_message', text: reply },
      }),
    );
  };
  const app = await open([new ScriptedAdapter(run, run)]);
  const { storage, eventStore, liveBus, adapterHost, paths } = app.daemon;
  const clock = { now: at('2030-01-07T05:00:00Z') };
  let n = 0;
  const automations = new Automations({
    storage,
    eventStore,
    liveBus,
    adapterHost,
    homeDir: paths.homeDir,
    worktreesDir: paths.worktreesDir,
    orchestratorDeps: {
      now: () => clock.now,
      createId: (prefix: string) => `${prefix}_${String(++n).padStart(26, '0')}`,
    } as Loose,
  });
  const projectId = await app.project(await repo());
  const create = (extra: object = {}) =>
    automations.create({
      projectId,
      name: 'Morning check',
      prompt: 'Check',
      schedule: '30 8 * * *',
      timezone: 'Europe/Istanbul',
      kind: 'new_thread',
      provider: 'codex',
      policyMode: 'auto_edits',
      catchUpHours: 12,
      enabled: true,
      ...extra,
    } as Loose);
  const now = () => automations.list()[0] as Automation;
  const threads = () => storage.listThreads().filter((t) => t.origin === 'automation');
  return { ...app, automations, clock, create, now, threads, projectId };
}

it('runs at the chosen local time, once, and catches up only while it is recent', async () => {
  const { automations, clock, create, now, threads, settled } = await setup((cwd) =>
    writeFileSync(join(cwd, 'new.txt'), 'x'),
  );
  // 08:30 in Istanbul is 05:30 UTC.
  expect((await create()).nextRunAt).toBe(at('2030-01-07T05:30:00Z'));
  await automations.tick();
  expect(threads()).toHaveLength(0);
  clock.now = at('2030-01-07T05:30:05Z');
  await automations.tick();
  await automations.tick();
  expect(threads()).toHaveLength(1);
  const id = now().lastThreadId as string;
  const { thread, items } = await settled(id);
  expect(thread).toMatchObject({ title: 'Morning check', policy: 'auto_edits', status: 'idle' });
  expect(thread.workspace.mode).toBe('worktree');
  expect(items[0]).toMatchObject({ text: expect.stringContaining('VIBER_DESKTOP_NOOP') });
  expect(now()).toMatchObject({ nextRunAt: at('2030-01-08T05:30:00Z'), lastRunAt: clock.now });

  // Closed for three days, back 4 hours after the newest missed time: one run, not three.
  clock.now = at('2030-01-10T09:30:00Z');
  await automations.tick();
  expect(threads()).toHaveLength(2);
  await settled(now().lastThreadId as string);
  // Back 14 hours late: too late, wait for the next one.
  clock.now += DAY + 10 * 3_600_000;
  await automations.tick();
  expect(threads()).toHaveLength(2);
  expect(now().nextRunAt).toBe(at('2030-01-12T05:30:00Z'));

  await automations.enable(now().id, false);
  expect(now().nextRunAt).toBeUndefined();
  clock.now += 5 * DAY;
  await automations.tick();
  expect(threads()).toHaveLength(2);
  await automations.remove(now().id);
  expect(automations.list()).toEqual([]);
}, 60000);

it('skips a run while the last one still works', async () => {
  let release = () => {};
  const gate = new Promise<void>((done) => {
    release = done;
  });
  const { automations, clock, create, now, threads, settled } = await setup(() => gate);
  await create({ schedule: '0 * * * *' });
  await automations.runNow(now().id);
  const id = now().lastThreadId as string;
  await expect(automations.runNow(now().id)).rejects.toThrow('not done yet');
  clock.now = at('2030-01-07T06:00:01Z');
  await automations.tick();
  expect(threads()).toHaveLength(1);
  expect(now().nextRunAt).toBe(at('2030-01-07T07:00:00Z'));
  release();
  await settled(id);
}, 60000);

it('archives a run without work, but not one that changed files', async () => {
  const { automations, create, now, daemon, settled } = await setup((cwd, text, say) => {
    if (text.includes('Write')) writeFileSync(join(cwd, 'new.txt'), 'x');
    say('All good. VIBER_DESKTOP_NOOP');
  });
  await create();
  await automations.runNow(now().id);
  const quiet = now().lastThreadId as string;
  await vi.waitFor(() => expect(daemon.storage.getThread(quiet)?.status).toBe('archived'), {
    timeout: 20000,
  });
  await automations.remove(now().id);
  await create({ prompt: 'Write' });
  await automations.runNow(now().id);
  const busy = now().lastThreadId as string;
  await settled(busy);
  await new Promise((done) => setTimeout(done, 500));
  expect(daemon.storage.getThread(busy)?.status).toBe('idle');
}, 60000);

it('continues an existing task and reports what went wrong', async () => {
  const texts: string[] = [];
  const { automations, create, now, call, settled, projectId, daemon } = await setup((_, text) => {
    texts.push(text);
  });
  const { id: threadId } = await call('thread.start', {
    projectId,
    provider: 'codex',
    input: { text: 'first' },
  });
  await settled(threadId);
  await create({ kind: 'thread_wakeup', threadId });
  await automations.runNow(now().id);
  expect(now().lastThreadId).toBe(threadId);
  const { turns } = await settled(threadId);
  expect(turns).toHaveLength(2);
  expect(texts[1]).toContain('Check');

  await call('thread.archive', { threadId });
  await automations.runNow(now().id);
  expect(now().lastError).toContain('archived');
  await expect(create({ schedule: 'nonsense' })).rejects.toThrow();
  await expect(create({ schedule: '0 0 30 2 *' })).rejects.toThrow('never runs');
  await expect(create({ kind: 'thread_wakeup' })).rejects.toThrow('Choose a task');
  // The same data over the wire, and again after the projections are rebuilt.
  const [saved] = await call('automation.list', {});
  expect(saved).toEqual(now());
  daemon.storage.rebuildProjections();
  expect(now()).toEqual(saved);
  await expect(
    call('automation.create', { ...saved, policyMode: 'full', id: undefined }),
  ).rejects.toThrow();
}, 60000);
