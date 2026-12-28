import { join } from 'node:path';
import { DumenError, type TeamMember, type Thread } from '@dumen/contracts';
import {
  decideInterruptTurn,
  decideStartThread,
  decideStartTurn,
  decideSteerOrQueue,
} from '@dumen/core';
import { changedFiles, checkpoint, mergeSnapshot, preview } from '@dumen/git';
import { z } from 'zod';
import type { RpcRouterDeps } from './rpc-router.js';
import { describeTools, TaskKeys, type ToolServer } from './tool-server.js';

// The name is reserved: a configured MCP server cannot use it, and its tools need no approval.
export const TEAM_SERVER = 'dumen';
const MAX_ACTIVE = 4;
const MAX_PER_TURN = 12;
const MAX_WAIT_SECONDS = 240;
const busy = ['preparing', 'running', 'awaiting_approval'];

type Deps = Omit<RpcRouterDeps, 'apps' | 'automations' | 'pipelines' | 'team' | 'terminals'>;
const cut = (text: string, size: number) =>
  text.length > size ? `${text.slice(0, size)}\n… (${text.length - size} more characters)` : text;
const memberName = (m: TeamMember) =>
  [m.provider, m.model, m.reasoningEffort && `effort ${m.reasoningEffort}`]
    .filter(Boolean)
    .join(' ');
const status: Record<Thread['status'], string> = {
  preparing: 'running',
  running: 'running',
  awaiting_approval: 'waiting for the user',
  awaiting_review: 'done',
  idle: 'done',
  error: 'failed',
  interrupted: 'stopped',
  archived: 'archived',
};

const worker = z.string().describe('Worker ID such as w1');
const tools = {
  list_team: {
    description: 'Lists the models of the team and the state of every worker started so far.',
    input: z.object({}),
  },
  start_worker: {
    description:
      'Starts a worker on one task in its own copy of your current files. Returns at once. ' +
      'The worker does not see this conversation, so the task must be complete on its own.',
    input: z.object({
      member: z.number().int().positive().describe('Number of the team member'),
      title: z.string().trim().min(1).max(80).describe('A few words for the user'),
      task: z
        .string()
        .trim()
        .min(1)
        .max(24000)
        .describe('Goal, relevant files, limits, and how to check the result'),
    }),
  },
  wait_workers: {
    description:
      'Waits until a running worker finishes, or all of them, and returns their states. ' +
      'Returns early when the time is up. Call it again if workers are still running.',
    input: z.object({
      workers: z.array(worker).optional().describe('Default: every running worker'),
      all: z.boolean().default(false),
      timeout_seconds: z.number().int().min(1).max(MAX_WAIT_SECONDS).default(MAX_WAIT_SECONDS),
    }),
  },
  worker_result: {
    description: "Returns a worker's final message, changed files and executed commands.",
    input: z.object({
      worker,
      patch: z.boolean().default(false).describe('Include the changes as a patch'),
    }),
  },
  message_worker: {
    description: 'Sends a correction or a follow-up task to a worker. It keeps its context.',
    input: z.object({ worker, message: z.string().trim().min(1).max(24000) }),
  },
  merge_worker: {
    description:
      "Applies a finished worker's changes to your files. On a conflict nothing is applied and " +
      'the conflicting files are listed. Run the project checks yourself after merging.',
    input: z.object({ worker }),
  },
  stop_worker: { description: 'Stops a running worker.', input: z.object({ worker }) },
} as const;
type Tool = keyof typeof tools;
type Input<T extends Tool> = z.output<(typeof tools)[T]['input']>;

const roster = (team: TeamMember[]) =>
  team.map((m, i) => `${i + 1}. ${memberName(m)}${m.note ? ` (${m.note})` : ''}`).join('\n');
export function teamPrompt(team: TeamMember[]) {
  return `You lead a team of coding agents through the \`${TEAM_SERVER}\` tools (MCP). The user chose this team:
${roster(team)}
- Delegate only through these tools. Do not start agents of your own.
- Do small or tightly connected work yourself. Give workers parts that are independent and touch different files.
- A worker starts from your files as they are at that moment and works in its own directory. It cannot see this conversation or start workers.
- After starting workers, use wait_workers, then worker_result, then merge_worker. Review what you merge. You are responsible for the result.
- After merging, run the project's checks in your own workspace. Parts that pass alone can break together.
- The user answers the permission requests of workers. If a worker fails because of a quota or sign-in problem, use another member.`;
}
export const workerPrompt = `You are a worker in a team led by another agent. Do only the given task.
Finish with a short message: what you changed, which checks you ran with their results, and what is still open.`;

export class Team implements ToolServer {
  readonly name = TEAM_SERVER;
  readonly path = '/mcp/team';
  readonly tools = describeTools(tools);
  // Set once the server listens.
  baseUrl = '';
  private readonly keys = new TaskKeys();
  private readonly locks = new Map<string, Promise<unknown>>();
  constructor(private readonly ctx: Deps) {}

  // Rejects teams that could never run before a task is created.
  check(lead: Pick<Thread, 'provider' | 'policy'>, team: TeamMember[]) {
    for (const member of team) {
      this.ctx.adapterHost.getAdapter(member.provider);
      if ((member.provider === 'mock') !== (lead.provider === 'mock'))
        throw new DumenError('POLICY_DENIED', 'Keep demo and live work separate');
      if (member.provider === 'acp' && lead.policy === 'read_only')
        throw new DumenError('POLICY_DENIED', 'Antigravity cannot work read-only');
    }
  }
  server(thread: Thread) {
    return this.keys.config(this, this.baseUrl, thread.id, (MAX_WAIT_SECONDS + 60) * 1000);
  }
  // A key works only while its task runs, so a leftover process cannot start anything later.
  caller(key: string | undefined): Thread | undefined {
    const id = this.keys.find(key);
    const thread = id ? this.ctx.storage.getThread(id) : null;
    return thread?.team && ['running', 'awaiting_approval'].includes(thread.status)
      ? thread
      : undefined;
  }
  workers(leadId: string) {
    return this.ctx.storage
      .listThreads({ includeArchived: true })
      .filter((t) => t.parentId === leadId && t.role === 'worker')
      .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
      .map((thread, i) => ({ id: `w${i + 1}`, thread }));
  }
  private find(leadId: string, id: string) {
    const found = this.workers(leadId).find((w) => w.id === id.trim().toLowerCase());
    if (!found) throw new DumenError('NOT_FOUND', `Unknown worker: ${id}`);
    return found.thread;
  }
  private describe(leadId: string) {
    return this.workers(leadId).map(({ id, thread }) => ({
      worker: id,
      title: thread.title,
      model: memberName(thread),
      status: status[thread.status],
    }));
  }
  private exclusive<T>(id: string, work: () => Promise<T>): Promise<T> {
    const next = (this.locks.get(id) ?? Promise.resolve()).then(work, work);
    this.locks.set(id, next);
    return next;
  }

  async call(lead: Thread, name: string, args: unknown, signal: AbortSignal): Promise<unknown> {
    if (!Object.hasOwn(tools, name)) throw new DumenError('NOT_FOUND', `Unknown tool: ${name}`);
    const parsed = tools[name as Tool].input.safeParse(args ?? {});
    if (!parsed.success)
      throw new DumenError('VALIDATION', z.prettifyError(parsed.error).slice(0, 800));
    const input = parsed.data;
    switch (name as Tool) {
      case 'list_team':
        return { team: roster(lead.team ?? []), workers: this.describe(lead.id) };
      case 'start_worker':
        return this.exclusive(lead.id, () => this.start(lead, input as Input<'start_worker'>));
      case 'wait_workers':
        return this.wait(lead, input as Input<'wait_workers'>, signal);
      case 'worker_result':
        return this.result(lead, input as Input<'worker_result'>);
      case 'message_worker':
        return this.message(lead, input as Input<'message_worker'>);
      case 'merge_worker':
        return this.exclusive(lead.id, () => this.merge(lead, input as Input<'merge_worker'>));
      case 'stop_worker': {
        const thread = this.find(lead.id, (input as Input<'stop_worker'>).worker);
        await this.stop(thread);
        return { workers: this.describe(lead.id) };
      }
    }
  }
  private async start(lead: Thread, input: Input<'start_worker'>) {
    const { storage, adapterHost, orchestratorDeps, eventStore, worktreesDir } = this.ctx;
    const member = lead.team?.[input.member - 1];
    if (!member) throw new DumenError('VALIDATION', `Team members: 1 to ${lead.team?.length}`);
    const turn = storage.listTurns(lead.id).at(-1);
    const mine = this.workers(lead.id).map((w) => w.thread);
    if (mine.filter((t) => busy.includes(t.status)).length >= MAX_ACTIVE)
      throw new DumenError('INVALID_STATE', `${MAX_ACTIVE} workers are running. Wait for one.`);
    if (mine.filter((t) => t.createdAt >= (turn?.startedAt ?? 0)).length >= MAX_PER_TURN)
      throw new DumenError('INVALID_STATE', `At most ${MAX_PER_TURN} workers per request.`);
    const base = await checkpoint(lead, turn, 'manual', orchestratorDeps.now());
    const threadId = orchestratorDeps.createId('thr');
    const { decision, thread } = decideStartThread(
      adapterHost.buildStateView(),
      {
        threadId,
        projectId: lead.projectId,
        parentId: lead.id,
        role: 'worker',
        origin: 'team',
        provider: member.provider,
        model: member.model,
        reasoningEffort: member.reasoningEffort,
        workspaceMode: 'worktree',
        workspacePath: join(worktreesDir, lead.projectId, threadId),
        branch: `dumen/${threadId}`,
        baseRef: base.commitSha,
        policy: lead.policy,
        network: lead.network,
        title: input.title,
        input: { text: input.task },
      },
      orchestratorDeps,
    );
    await eventStore.commit(decision);
    await adapterHost.addItem(lead.id, {
      type: 'subagent',
      description: input.title,
      childThreadId: thread.id,
    });
    const id = this.workers(lead.id).find((w) => w.thread.id === thread.id)?.id;
    return { worker: id, model: memberName(member), status: 'running' };
  }
  private async wait(lead: Thread, input: Input<'wait_workers'>, signal: AbortSignal) {
    const running = () =>
      this.workers(lead.id).filter(
        (w) => busy.includes(w.thread.status) && (!input.workers || input.workers.includes(w.id)),
      );
    const before = running().length;
    const end = Date.now() + input.timeout_seconds * 1000;
    while (!signal.aborted && Date.now() < end) {
      const now = running().length;
      if (now === 0 || (!input.all && now < before)) break;
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    return { workers: this.describe(lead.id) };
  }
  private async result(lead: Thread, input: Input<'worker_result'>) {
    const { storage } = this.ctx;
    const thread = this.find(lead.id, input.worker);
    const turn = storage.listTurns(thread.id).at(-1);
    const items = storage.listItems(thread.id).filter((i) => i.turnId === turn?.id);
    const answer = items.findLast((i) => i.type === 'agent_message');
    const { baseRef } = thread.workspace;
    const after = turn?.checkpointAfter;
    const files = baseRef && after ? await changedFiles(thread.workspace.path, baseRef, after) : [];
    return {
      worker: input.worker,
      status: status[thread.status],
      ...(turn?.error ? { error: cut(turn.error, 1000) } : {}),
      answer: answer?.type === 'agent_message' ? cut(answer.text, 6000) : '',
      files: files.slice(0, 80),
      commands: items
        .flatMap((i) =>
          i.type === 'command' ? [{ command: cut(i.command, 200), exitCode: i.exitCode }] : [],
        )
        .slice(-12),
      ...(input.patch && baseRef && after
        ? { patch: cut((await preview(thread, baseRef, after)).patch, 24000) }
        : {}),
    };
  }
  private async message(lead: Thread, input: Input<'message_worker'>) {
    const { adapterHost, orchestratorDeps, eventStore } = this.ctx;
    const thread = this.find(lead.id, input.worker);
    const cmd = { threadId: thread.id, input: { text: input.message } };
    const state = adapterHost.buildStateView(thread.id);
    const { steer } = adapterHost.getAdapter(thread.provider).capabilities();
    const decision = busy.includes(thread.status)
      ? decideSteerOrQueue(
          state,
          { ...cmd, supportsSteer: steer && adapterHost.canSteer(thread.id) },
          orchestratorDeps,
        ).decision
      : decideStartTurn(state, cmd, orchestratorDeps).decision;
    await eventStore.commit(decision);
    return { worker: input.worker, status: 'running' };
  }
  private async merge(lead: Thread, input: Input<'merge_worker'>) {
    const { storage, adapterHost, orchestratorDeps } = this.ctx;
    if (lead.policy === 'read_only')
      throw new DumenError('POLICY_DENIED', 'This task may not change files');
    const thread = this.find(lead.id, input.worker);
    const turn = storage.listTurns(thread.id).at(-1);
    const { baseRef } = thread.workspace;
    if (thread.status !== 'idle' || turn?.status !== 'completed' || !turn.checkpointAfter)
      throw new DumenError('INVALID_STATE', `The worker is not done: ${status[thread.status]}`);
    if (!baseRef) throw new DumenError('INVALID_STATE', 'The worker has no base snapshot');
    const merged = await mergeSnapshot(lead, baseRef, turn.checkpointAfter, orchestratorDeps.now());
    if (merged.conflicts.length)
      return {
        merged: false,
        conflicts: merged.conflicts,
        hint: 'Nothing was applied. Read the patch with worker_result and apply it yourself, or start the task again from your current files.',
      };
    if (merged.files.length)
      await adapterHost.addItem(lead.id, {
        type: 'file_change',
        changes: merged.files.map(({ path, kind }) => ({ path, kind })),
      });
    return { merged: true, files: merged.files };
  }
  private async stop(thread: Thread) {
    if (!busy.includes(thread.status)) return;
    const { adapterHost, orchestratorDeps, eventStore } = this.ctx;
    await eventStore.commit(
      decideInterruptTurn(
        adapterHost.buildStateView(thread.id),
        { threadId: thread.id },
        orchestratorDeps,
      ),
    );
  }
  // The stop button of the lead stops the whole team.
  async stopAll(leadId: string) {
    for (const { thread } of this.workers(leadId)) await this.stop(thread);
  }
}
