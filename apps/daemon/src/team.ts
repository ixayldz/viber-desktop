import { join } from 'node:path';
import { type TeamMember, type Thread, ViberError } from '@viber-desktop/contracts';
import {
  decideInterruptTurn,
  decideStartThread,
  decideStartTurn,
  decideSteerOrQueue,
} from '@viber-desktop/core';
import { changedFiles, checkpoint, mergeSnapshot } from '@viber-desktop/git';
import { z } from 'zod';
import type { RpcRouterDeps } from './rpc-router.js';
import { statusText, taskReport } from './tasks.js';
import { describeTools, TaskKeys, type ToolServer } from './tool-server.js';

// The name is reserved: a configured MCP server cannot use it, and its tools need no approval.
export const TEAM_SERVER = 'viber_desktop';
const MAX_ACTIVE = 4;
const MAX_PER_TURN = 12;
const MAX_WAIT_SECONDS = 240;
const busy = ['preparing', 'running', 'awaiting_approval'];

type Deps = Omit<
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
>;
const memberName = (m: Pick<TeamMember, 'provider' | 'model' | 'reasoningEffort'>) =>
  [m.provider, m.model, m.reasoningEffort && `effort ${m.reasoningEffort}`]
    .filter(Boolean)
    .join(' ');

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
      'the conflicting files are listed. Run the project checks yourself after merging. ' +
      'If the team has a verifier, it checks the work first and only passed work is applied.',
    input: z.object({
      worker,
      unverified_reason: z
        .string()
        .trim()
        .min(1)
        .max(500)
        .optional()
        .describe(
          'Applies work that did not pass. Only when no verifier could run, or when you have made sure that its findings are wrong. The user sees this reason.',
        ),
    }),
  },
  stop_worker: { description: 'Stops a running worker.', input: z.object({ worker }) },
} as const;
type Tool = keyof typeof tools;
type Input<T extends Tool> = z.output<(typeof tools)[T]['input']>;

const roles = { implement: 'writes the code', verify: 'verifies, cannot be started' };
const roster = (team: TeamMember[]) =>
  team
    .map((m, i) => {
      const what = [m.role && roles[m.role], m.note].filter(Boolean).join('; ');
      return `${i + 1}. ${memberName(m)}${what ? ` (${what})` : ''}`;
    })
    .join('\n');
export function teamPrompt(team: TeamMember[]) {
  return `You lead a team of coding agents through the \`${TEAM_SERVER}\` tools (MCP). The user chose this team:
${roster(team)}
- Delegate only through these tools. Do not start agents of your own.
- Do small or tightly connected work yourself. Give workers parts that are independent and touch different files.
- A worker starts from your files as they are at that moment and works in its own directory. It cannot see this conversation or start workers.
- After starting workers, use wait_workers, then worker_result, then merge_worker. Review what you merge. You are responsible for the result.
- After merging, run the project's checks in your own workspace. Parts that pass alone can break together.
${team.some((m) => m.role === 'implement') ? '- You plan and review, the members that write the code implement. Analyse the task, decide the approach, hand over precise tasks and check the results. Edit files yourself only for small corrections after merging.\n' : ''}${team.some((m) => m.role === 'verify') ? '- merge_worker has another model verify the work first. When it reports problems, check them and send the real ones to the worker with message_worker, then merge again.\n' : ''}- The user answers the permission requests of workers. If a worker fails because of a quota or sign-in problem, use another member.`;
}
export const workerPrompt = `You are a worker in a team led by another agent. Do only the given task.
Finish with a short message: what you changed, which checks you ran with their results, and what is still open.`;
export const verifierPrompt = `You verify the work of another coding agent. You did not write it, and its own report may be wrong.
Read the changed code, run the project's checks and try the cases that are most likely to break. You work in a throwaway copy: you may add tests there, but do not repair the work.
Report only problems that you have confirmed and that matter for the task. Finish with a line that says exactly VERDICT: PASS or VERDICT: FAIL. After FAIL list every problem with its file, line and how to reproduce it.`;
// The last line that names a verdict counts. An answer without one is not a pass.
export function readVerdict(answer: string) {
  const last = answer.trim().split(/\r?\n/).at(-1) ?? '';
  return /^[ \t*_`#]*VERDICT:[ \t*_`]*PASS[ \t*_`]*$/i.test(last)
    ? ('passed' as const)
    : ('failed' as const);
}
export function requiresVerification(path: string) {
  return /(^|[\\/])(?:\.viber-desktop|\.github|\.gitlab|\.env|auth|security|permissions?|policy|sandbox|trust|credentials?|secrets?|migrations?)(?:[.\\/_-]|$)/i.test(
    path,
  );
}

export class Team implements ToolServer {
  readonly name = TEAM_SERVER;
  readonly path = '/mcp/team';
  readonly tools = describeTools(tools);
  // Set once the server listens.
  baseUrl = '';
  private readonly keys = new TaskKeys();
  private readonly locks = new Map<string, Promise<unknown>>();
  // Verifications whose result is already in the conversation.
  private readonly told = new Set<string>();
  constructor(private readonly ctx: Deps) {}

  // Rejects teams that could never run before a task is created.
  check(lead: Pick<Thread, 'provider' | 'policy'>, team: TeamMember[]) {
    for (const member of team) {
      this.ctx.adapterHost.getAdapter(member.provider);
      if ((member.provider === 'mock') !== (lead.provider === 'mock'))
        throw new ViberError('POLICY_DENIED', 'Keep demo and live work separate');
      if (member.provider === 'acp' && lead.policy === 'read_only')
        throw new ViberError('POLICY_DENIED', 'Antigravity cannot work read-only');
    }
    if (team.length && team.every((m) => m.role === 'verify'))
      throw new ViberError('VALIDATION', 'A team needs at least one member that does the work');
  }
  server(thread: Thread) {
    return this.keys.config(this, this.baseUrl, thread.id, (MAX_WAIT_SECONDS + 60) * 1000);
  }
  // A key works only while its task runs, so a leftover process cannot start anything later.
  knows(key: string | undefined) {
    return !!this.keys.find(key);
  }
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
      .filter((t) => t.parentId === leadId && t.role === 'worker' && t.origin === 'team')
      .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
      .map((thread, i) => ({ id: `w${i + 1}`, thread }));
  }
  private find(leadId: string, id: string) {
    const found = this.workers(leadId).find((w) => w.id === id.trim().toLowerCase());
    if (!found) throw new ViberError('NOT_FOUND', `Unknown worker: ${id}`);
    return found.thread;
  }
  private describe(leadId: string) {
    return this.workers(leadId).map(({ id, thread }) => ({
      worker: id,
      title: thread.title,
      model: memberName(thread),
      status: statusText[thread.status],
    }));
  }
  private exclusive<T>(id: string, work: () => Promise<T>): Promise<T> {
    const next = (this.locks.get(id) ?? Promise.resolve()).then(work, work);
    this.locks.set(id, next);
    return next;
  }

  async call(lead: Thread, name: string, args: unknown, signal: AbortSignal): Promise<unknown> {
    if (!Object.hasOwn(tools, name)) throw new ViberError('NOT_FOUND', `Unknown tool: ${name}`);
    const parsed = tools[name as Tool].input.safeParse(args ?? {});
    if (!parsed.success)
      throw new ViberError('VALIDATION', z.prettifyError(parsed.error).slice(0, 800));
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
        return this.merge(lead, input as Input<'merge_worker'>, signal);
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
    if (!member) throw new ViberError('VALIDATION', `Team members: 1 to ${lead.team?.length}`);
    if (member.role === 'verify')
      throw new ViberError('VALIDATION', 'This member only verifies. merge_worker starts it.');
    const turn = storage.listTurns(lead.id).at(-1);
    const mine = this.workers(lead.id).map((w) => w.thread);
    if (mine.filter((t) => busy.includes(t.status)).length >= MAX_ACTIVE)
      throw new ViberError('INVALID_STATE', `${MAX_ACTIVE} workers are running. Wait for one.`);
    if (mine.filter((t) => t.createdAt >= (turn?.startedAt ?? 0)).length >= MAX_PER_TURN)
      throw new ViberError('INVALID_STATE', `At most ${MAX_PER_TURN} workers per request.`);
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
        branch: `viber-desktop/${threadId}`,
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
    const thread = this.find(lead.id, input.worker);
    return {
      worker: input.worker,
      ...(await taskReport(this.ctx.storage, thread, input.patch)),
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
  private verifications(leadId: string, baseRef: string) {
    return this.ctx.storage
      .listThreads({ includeArchived: true })
      .filter(
        (t) => t.parentId === leadId && t.origin === 'verify' && t.workspace.baseRef === baseRef,
      )
      .sort((a, b) => a.createdAt - b.createdAt);
  }
  // Has another model check the finished work. The same state of the files is never checked twice
  // by the same member, and a verifier that could not run is replaced by the next one.
  private async verify(lead: Thread, worker: Thread, after: string, signal: AbortSignal) {
    const { storage } = this.ctx;
    const verifiers = (lead.team ?? []).filter((m) => m.role === 'verify');
    const same = (m: TeamMember, t: Thread) => m.provider === t.provider && m.model === t.model;
    const open = await this.exclusive(lead.id, async () => {
      const known = this.verifications(lead.id, after);
      const useful = known.find((t) => busy.includes(t.status) || t.status === 'idle');
      if (useful) return useful.id;
      const next = verifiers
        .filter((m) => !known.some((t) => same(m, t)))
        // A model of another company is less likely to share the mistakes of the worker.
        .sort(
          (a, b) => Number(a.provider === worker.provider) - Number(b.provider === worker.provider),
        )[0];
      return next && (await this.startVerifier(lead, worker, after, next)).id;
    });
    if (!open) return { state: 'unavailable' as const };
    const end = Date.now() + MAX_WAIT_SECONDS * 1000;
    let thread = storage.getThread(open);
    while (thread && busy.includes(thread.status) && !signal.aborted && Date.now() < end) {
      await new Promise((resolve) => setTimeout(resolve, 300));
      thread = storage.getThread(open);
    }
    if (!thread || busy.includes(thread.status)) return { state: 'running' as const };
    const by = memberName(thread);
    const { answer, error } = await taskReport(storage, thread, false);
    if (thread.status !== 'idle') return { state: 'broken' as const, id: open, by, error };
    return { state: readVerdict(answer), id: open, by, answer };
  }
  private async startVerifier(lead: Thread, worker: Thread, after: string, member: TeamMember) {
    const { storage, adapterHost, orchestratorDeps, eventStore, worktreesDir } = this.ctx;
    const { files, patch } = await taskReport(storage, worker, true);
    const asked = storage.listTurns(worker.id).map((t) => t.input.text);
    const threadId = orchestratorDeps.createId('thr');
    const title = `Kontrol: ${worker.title}`.slice(0, 80);
    const { decision, thread } = decideStartThread(
      adapterHost.buildStateView(),
      {
        threadId,
        projectId: lead.projectId,
        parentId: lead.id,
        role: 'worker',
        origin: 'verify',
        provider: member.provider,
        model: member.model,
        reasoningEffort: member.reasoningEffort,
        workspaceMode: 'worktree',
        workspacePath: join(worktreesDir, lead.projectId, threadId),
        branch: `viber-desktop/${threadId}`,
        baseRef: after,
        policy: lead.policy,
        network: lead.network,
        title,
        input: {
          text: [
            `The task was:\n${asked.join('\n\nThen:\n')}`,
            `Changed files: ${files.map((f) => f.path).join(', ')}`,
            `The changes, already present in your files:\n${patch ?? ''}`,
            ...(member.note ? [`The user wants you to: ${member.note}`] : []),
            'Verify this work. End with VERDICT: PASS or VERDICT: FAIL.',
          ].join('\n\n'),
        },
      },
      orchestratorDeps,
    );
    await eventStore.commit(decision);
    await adapterHost.addItem(lead.id, {
      type: 'subagent',
      description: title,
      childThreadId: thread.id,
    });
    return thread;
  }
  private async merge(lead: Thread, input: Input<'merge_worker'>, signal: AbortSignal) {
    const { storage, adapterHost } = this.ctx;
    if (lead.policy === 'read_only')
      throw new ViberError('POLICY_DENIED', 'This task may not change files');
    const thread = this.find(lead.id, input.worker);
    const turn = storage.listTurns(thread.id).at(-1);
    const { baseRef } = thread.workspace;
    if (thread.status !== 'idle' || turn?.status !== 'completed' || !turn.checkpointAfter)
      throw new ViberError('INVALID_STATE', `The worker is not done: ${statusText[thread.status]}`);
    if (!baseRef) throw new ViberError('INVALID_STATE', 'The worker has no base snapshot');
    const after = turn.checkpointAfter;
    const changed = await changedFiles(thread.workspace.path, baseRef, after);
    if (changed.length && lead.team?.some((m) => m.role === 'verify')) {
      const seen = this.verifications(lead.id, after).some((t) => !busy.includes(t.status));
      const check = await this.verify(lead, thread, after, signal);
      if (check.state === 'running')
        return {
          merged: false,
          verifying: true,
          hint: 'Call merge_worker again to go on waiting.',
        };
      if (check.state !== 'unavailable' && !this.told.has(check.id)) {
        this.told.add(check.id);
        await this.tell(lead.id, thread.title, check.state, check.by);
      }
      // The reason only counts once a verifier has had its turn.
      const protectedChange = changed.some((file) => requiresVerification(file.path));
      const forced =
        !protectedChange &&
        input.unverified_reason?.trim() &&
        (seen || check.state === 'unavailable');
      if (check.state !== 'passed' && !forced)
        return {
          merged: false,
          verification: {
            result: check.state,
            ...('by' in check ? { by: check.by } : {}),
            ...('answer' in check ? { findings: check.answer } : {}),
            ...('error' in check ? { error: check.error } : {}),
          },
          hint: protectedChange
            ? 'Protected changes require a passing independent review. No override is available to the agent.'
            : check.state === 'failed'
              ? 'Nothing was applied. Check the findings and send the real ones to the worker with message_worker.'
              : check.state === 'broken'
                ? 'The verifier could not finish. Call merge_worker again to try the next one.'
                : 'No verifier could run. Check the work yourself, then merge with unverified_reason.',
        };
      if (check.state !== 'passed') {
        const result = await this.exclusive(lead.id, () => this.apply(lead, baseRef, after));
        if (result.merged)
          await adapterHost.addItem(lead.id, {
            type: 'notice',
            level: 'warn',
            text: `Doğrulanmadan birleştirildi: ${thread.title}. Orkestratörün gerekçesi: ${input.unverified_reason}`,
          });
        return result;
      }
    }
    return this.exclusive(lead.id, () => this.apply(lead, baseRef, after));
  }
  private tell(leadId: string, title: string, state: string, by: string) {
    const passed = state === 'passed';
    const result = passed ? 'geçti' : state === 'failed' ? 'kaldı' : 'tamamlanamadı';
    return this.ctx.adapterHost.addItem(leadId, {
      type: 'notice',
      level: passed ? 'info' : 'warn',
      text: `Doğrulama ${result}: ${title} (${by})`,
    });
  }
  private async apply(lead: Thread, baseRef: string, after: string) {
    const { adapterHost, orchestratorDeps } = this.ctx;
    const merged = await mergeSnapshot(lead, baseRef, after, orchestratorDeps.now());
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
    this.keys.revoke(leadId);
    for (const thread of this.ctx.storage.listThreads())
      if (thread.parentId === leadId && thread.role === 'worker') await this.stop(thread);
  }
}
