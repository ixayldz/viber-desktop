import { join } from 'node:path';
import {
  type Automation,
  type AutomationCreateParams,
  type DomainEventBody,
  type Thread,
  ViberError,
} from '@viber-desktop/contracts';
import { decideArchiveThread, decideStartThread, decideStartTurn } from '@viber-desktop/core';
import { git, workspaceTree } from '@viber-desktop/git';
import { Cron } from 'croner';
import type { RpcRouterDeps } from './rpc-router.js';
import { requireTrust } from './trust.js';

const NOOP = 'VIBER_DESKTOP_NOOP';
const HOUR = 3_600_000;
const busy = ['preparing', 'running', 'awaiting_approval'];

// Starts saved prompts on a schedule. Works only while the daemon runs, so a tick also catches up
// on what was missed while the computer slept or Viber Desktop was closed.
export class Automations {
  private timer?: NodeJS.Timeout;
  private work: Promise<unknown> = Promise.resolve();
  constructor(
    private readonly ctx: Omit<
      RpcRouterDeps,
      | 'apps'
      | 'automations'
      | 'pipelines'
      | 'team'
      | 'terminals'
      | 'sandboxes'
      | 'proofs'
      | 'memories'
      | 'drafts'
      | 'pulls'
    >,
  ) {}
  private get now() {
    return this.ctx.orchestratorDeps.now();
  }
  // One change at a time: a tick must not start what someone starts by hand at the same moment.
  private queue<T>(job: () => Promise<T>): Promise<T> {
    const run = this.work.then(job);
    this.work = run.catch(() => {});
    return run;
  }
  start() {
    void this.tick();
    this.timer = setInterval(() => void this.tick(), 15000);
    this.timer.unref();
  }
  async stop() {
    clearInterval(this.timer);
    await this.work;
  }
  list = () => this.ctx.storage.listAutomations();
  private get(id: string) {
    const found = this.list().find((a) => a.id === id);
    if (!found) throw new ViberError('NOT_FOUND', 'Automation not found');
    return found;
  }
  private next(a: Pick<Automation, 'schedule' | 'timezone'>) {
    return cron(a).nextRun(new Date(this.now))?.getTime();
  }
  private async save(automation: Automation, more: DomainEventBody[] = []) {
    const body = { type: 'automation.updated' as const, payload: automation };
    await this.ctx.eventStore.commit({
      events: [...more, body].map((b) => ({ streamId: automation.id, ts: this.now, body: b })),
      outbox: [],
    });
    return automation;
  }

  create(p: AutomationCreateParams) {
    return this.queue(async () => {
      const project = this.ctx.storage.getProject(p.projectId);
      if (!project || project.archivedAt) throw new ViberError('NOT_FOUND', 'Project unavailable');
      this.ctx.adapterHost.getAdapter(p.provider);
      if (p.provider === 'acp' && p.policyMode === 'read_only')
        throw new ViberError('POLICY_DENIED', 'Antigravity cannot work read-only');
      const thread = p.threadId ? this.ctx.storage.getThread(p.threadId) : undefined;
      if (
        (p.kind === 'thread_wakeup') !== Boolean(thread) ||
        (thread && thread.projectId !== p.projectId)
      )
        throw new ViberError('VALIDATION', 'Choose a task of this project');
      const nextRunAt = this.next(p);
      if (!nextRunAt) throw new ViberError('VALIDATION', 'This schedule never runs');
      return this.save({ ...p, id: this.ctx.orchestratorDeps.createId('aut'), nextRunAt });
    });
  }
  enable(id: string, enabled: boolean) {
    return this.queue(async () => {
      const found = this.get(id);
      return this.save({ ...found, enabled, nextRunAt: enabled ? this.next(found) : undefined });
    });
  }
  remove(id: string) {
    return this.queue(async () => {
      const body = {
        type: 'automation.deleted' as const,
        payload: { automationId: this.get(id).id },
      };
      await this.ctx.eventStore.commit({
        events: [{ streamId: id, ts: this.now, body }],
        outbox: [],
      });
    });
  }
  runNow(id: string) {
    return this.queue(async () => {
      const found = this.get(id);
      if (this.running(found))
        throw new ViberError('INVALID_STATE', 'The last run is not done yet');
      return this.fire(found);
    });
  }
  tick() {
    return this.queue(async () => {
      for (const a of this.list()) {
        if (!a.enabled || !a.nextRunAt || a.nextRunAt > this.now) continue;
        // Only the newest missed time counts, and only while it still makes sense.
        const due = cron(a).previousRuns(1, new Date(this.now))[0]?.getTime() ?? a.nextRunAt;
        const late = this.now - due > Math.max(a.catchUpHours * HOUR, 60_000);
        if (late || this.running(a)) await this.save({ ...a, nextRunAt: this.next(a) });
        else await this.fire(a);
      }
    }).catch(() => {});
  }
  private running(a: Automation) {
    const last = a.lastThreadId && this.ctx.storage.getThread(a.lastThreadId);
    return Boolean(last && busy.includes(last.status));
  }
  private async fire(a: Automation) {
    const ran = { ...a, lastRunAt: this.now, nextRunAt: a.enabled ? this.next(a) : undefined };
    try {
      const { events, outbox, threadId } = this.begin(a);
      const payload = { automationId: a.id, threadId, startedAt: this.now };
      const saved = { ...ran, lastThreadId: threadId, lastError: undefined };
      const own = [
        { type: 'automation.fired' as const, payload },
        { type: 'automation.updated' as const, payload: saved },
      ];
      events.push(...own.map((body) => ({ streamId: a.id, ts: this.now, body })));
      await this.ctx.eventStore.commit({ events, outbox });
      return saved;
    } catch (error) {
      return this.save({
        ...ran,
        lastError: error instanceof Error ? error.message : String(error),
      });
    }
  }
  private begin(a: Automation) {
    const { storage, adapterHost, orchestratorDeps: deps, worktreesDir } = this.ctx;
    const project = storage.getProject(a.projectId);
    if (!project || project.archivedAt) throw new ViberError('NOT_FOUND', 'Project unavailable');
    if (a.provider !== 'mock')
      requireTrust(project.rootPath, storage.trustedFingerprint(project.id));
    adapterHost.getAdapter(a.provider);
    const input = {
      text: `${a.prompt}\n\nIf there is nothing to do, make no changes and end your reply with ${NOOP}.`,
    };
    if (a.kind === 'thread_wakeup' && a.threadId) {
      const state = adapterHost.buildStateView(a.threadId);
      const { decision } = decideStartTurn(state, { threadId: a.threadId, input }, deps);
      return { ...decision, threadId: a.threadId };
    }
    const threadId = deps.createId('thr');
    const { decision } = decideStartThread(
      adapterHost.buildStateView(),
      {
        projectId: a.projectId,
        threadId,
        provider: a.provider,
        acpAgent: a.acpAgent,
        model: a.model,
        origin: 'automation',
        workspaceMode: 'worktree',
        workspacePath: join(worktreesDir, project.id, threadId),
        branch: `viber-desktop/${threadId}`,
        policy: a.policyMode,
        network: a.network,
        title: a.name,
        input,
      },
      deps,
    );
    return { ...decision, threadId };
  }
  // A run that found nothing to do should not leave another conversation in the list.
  async finished(thread: Thread) {
    if (thread.origin !== 'automation' || thread.status !== 'idle' || thread.archivedAt) return;
    const last = this.ctx.storage.listItems(thread.id).findLast((i) => i.type === 'agent_message');
    if (last?.type !== 'agent_message' || !last.text.includes(NOOP)) return;
    const root = thread.workspace.path;
    const first = this.ctx.storage
      .listCheckpoints(thread.id)
      .filter((c) => c.kind === 'before')
      .sort((a, b) => a.createdAt - b.createdAt)[0];
    if (!first) return;
    const [tree, base] = await Promise.all([
      workspaceTree(root),
      git(root, ['rev-parse', `${first.commitSha}^{tree}`]),
    ]);
    if (tree !== base) return;
    const { adapterHost, eventStore, orchestratorDeps } = this.ctx;
    await eventStore.commit(
      decideArchiveThread(
        adapterHost.buildStateView(),
        { threadId: thread.id, archived: true },
        orchestratorDeps,
      ),
    );
  }
}
function cron({ schedule, timezone }: Pick<Automation, 'schedule' | 'timezone'>) {
  try {
    return new Cron(schedule, { timezone, paused: true });
  } catch (error) {
    throw new ViberError('VALIDATION', error instanceof Error ? error.message : 'Bad schedule');
  }
}
