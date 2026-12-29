import { existsSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import {
  ApprovalRespondParamsSchema,
  AppStartParamsSchema,
  ArenaDiagnoseSchema,
  ArenaIntegrateSchema,
  ArenaPickSchema,
  ArenaPlanSchema,
  ArenaPreviewSchema,
  ArenaStartSchema,
  AutomationCreateParamsSchema,
  AutomationIdParamsSchema,
  AutomationUpdateParamsSchema,
  CheckpointCreateParamsSchema,
  CheckpointRestoreParamsSchema,
  CommentCreateParamsSchema,
  CommitSnapshotSchema,
  createPrefixedId,
  DiffGetParamsSchema,
  EventsSubscribeParamsSchema,
  EventsUnsubscribeParamsSchema,
  FallbackScopeSchema,
  FallbackSettingsSchema,
  FileQuerySchema,
  FileReadSchema,
  FsListDirsParamsSchema,
  GitCreatePrParamsSchema,
  GitInitParamsSchema,
  GitPushParamsSchema,
  HandoffParamsSchema,
  McpListParamsSchema,
  McpSaveParamsSchema,
  MemoryConnectSchema,
  MemoryRevisionSchema,
  MemorySaveSchema,
  NoteReviewSchema,
  PipelineControlSchema,
  PipelineHandoffSchema,
  PipelineStartSchema,
  PolicySetSchema,
  PolicyTestSchema,
  ProjectAddParamsSchema,
  ProjectArchiveParamsSchema,
  ProjectUpdateParamsSchema,
  ProofDecideSchema,
  ProofDropSchema,
  ProofFixSchema,
  ProofKeepSchema,
  ProofStartSchema,
  ProposalDecisionSchema,
  ProviderCommandsParamsSchema,
  ProviderLimitsParamsSchema,
  ProviderModelsParamsSchema,
  PullConfigureParamsSchema,
  QueueUpdateParamsSchema,
  RestorePartSchema,
  ReviewDraftSchema,
  ReviewSendSchema,
  ReviewStartSchema,
  RPC_METHOD_SCOPES,
  type RpcMethodName,
  SetupResumeSchema,
  SetupSaveSchema,
  TerminalIdParamsSchema,
  TerminalInputParamsSchema,
  TerminalOpenParamsSchema,
  TerminalResizeParamsSchema,
  ThreadConfigureParamsSchema,
  ThreadForkParamsSchema,
  ThreadGetParamsSchema,
  ThreadListParamsSchema,
  ThreadPrepareParamsSchema,
  ThreadRenameParamsSchema,
  type ThreadStartParams,
  ThreadStartParamsSchema,
  ThreadWarmParamsSchema,
  TrustParamsSchema,
  TurnInterruptParamsSchema,
  TurnStartParamsSchema,
  TurnSteerParamsSchema,
  ViberError,
  WorkspaceQuerySchema,
} from '@viber-desktop/contracts';
import {
  decideAddProject,
  decideArchiveProject,
  decideArchiveThread,
  decideConfigureThread,
  decideInterruptTurn,
  decideRenameThread,
  decideResumeSetup,
  decideStartThread,
  decideStartTurn,
  decideSteerOrQueue,
  decideUpdateProject,
  decideUpdateQueue,
  type EventStore,
  type LiveBus,
  type OrchestratorDeps,
} from '@viber-desktop/core';
import type { SqliteCoreStorage, VerifiedToken } from '@viber-desktop/db';
import {
  applyToProject,
  checkpoint,
  collectWorktree,
  commitWork,
  gitInfo,
  initRepository,
  preview,
  pushBranch,
  restorePart,
  restoreWorkspace,
  scanOverlaps,
  verifyWorktree,
  git as workGit,
  workspaceTree,
} from '@viber-desktop/git';
import {
  addNote,
  compileMemory,
  memoryStatus,
  reviewNote,
  saveMemory,
} from '@viber-desktop/memory';
import type { AdapterHost } from './adapter-host.js';
import type { AppRunner } from './app-runner.js';
import { pickArena, planArena, startArena } from './arena.js';
import { assertScope } from './auth.js';
import type { Automations } from './automations.js';
import type { Drafts } from './drafts.js';
import { forkThread } from './fork.js';
import { integrate } from './integration.js';
import { dropProof, keptStatus } from './kept-proofs.js';
import { describeMcp, saveMcp } from './mcp.js';
import { connectMemory, memoryConnections } from './memory-connect.js';
import type { Memories } from './memory-tools.js';
import type { Pipelines } from './pipelines.js';
import { policyStatus, savePolicy, testCommand } from './policy-rules.js';
import { saveSetup, setupStatus } from './project-setup.js';
import type { Proofs } from './proof.js';
import { suggestions } from './proposals.js';
import { createPullRequest } from './pull-request.js';
import type { PullWatcher } from './pull-watch.js';
import { sendReview, startReview } from './review.js';
import type { Sandboxes } from './sandbox.js';
import { readSettings, saveSettings } from './settings.js';
import type { Team } from './team.js';
import type { Terminals } from './terminals.js';
import { fingerprint, requireTrust } from './trust.js';
import { findFiles, readSource } from './workspace-files.js';

export interface RpcClientContext {
  auth: VerifiedToken | null;
  subscriptions: Map<string, () => void>;
  sendNotification: (method: string, params: unknown) => void;
}

export interface RpcRouterDeps {
  automations: Automations;
  homeDir: string;
  pipelines: Pipelines;
  apps: AppRunner;
  terminals: Terminals;
  team: Team;
  sandboxes: Sandboxes;
  proofs: Proofs;
  memories: Memories;
  drafts: Drafts;
  pulls: PullWatcher;
  worktreesDir: string;
  storage: SqliteCoreStorage;
  eventStore: EventStore;
  liveBus: LiveBus;
  adapterHost: AdapterHost;
  orchestratorDeps: OrchestratorDeps;
}

const workspaceModeOf = ({ workspaceMode, provider, team }: ThreadStartParams) =>
  workspaceMode ?? (provider === 'mock' && !team ? 'local' : 'worktree');
export class RpcRouter {
  private readonly snapshotLocks = new Set<string>();
  constructor(private readonly ctx: RpcRouterDeps) {}

  // The checks and the decision for a new task. Nothing is stored yet.
  private newThread(params: ThreadStartParams, ready?: ReturnType<Drafts['ready']>) {
    const project = this.ctx.storage.getProject(params.projectId);
    if (!project) {
      throw new ViberError('NOT_FOUND', 'Project not found', {
        projectId: params.projectId,
      });
    }
    if (params.provider !== 'mock')
      requireTrust(project.rootPath, this.ctx.storage.trustedFingerprint(project.id));
    this.ctx.adapterHost.getAdapter(params.provider);
    if (params.provider !== 'mock' && params.policy === 'full')
      throw new ViberError('POLICY_DENIED', 'Unsupported policy');
    if (
      params.provider === 'acp' &&
      ((params.acpAgent && params.acpAgent !== 'agy') || params.policy === 'read_only')
    )
      throw new ViberError('POLICY_DENIED', 'Antigravity cannot work read-only');
    const workspaceMode = workspaceModeOf(params);
    if (params.team) {
      if (workspaceMode !== 'worktree')
        throw new ViberError('INVALID_STATE', 'A team needs a task with its own worktree');
      this.ctx.team.check(
        { provider: params.provider, policy: params.policy ?? 'supervised' },
        params.team,
      );
    }
    const threadId = ready ?? this.ctx.orchestratorDeps.createId('thr');
    const worktree = workspaceMode === 'worktree';
    const started = decideStartThread(
      this.ctx.adapterHost.buildStateView(),
      {
        projectId: params.projectId,
        provider: params.provider,
        acpAgent: params.acpAgent,
        model: params.model,
        reasoningEffort: params.reasoningEffort,
        workspaceMode,
        workspacePath: worktree
          ? join(this.ctx.worktreesDir, project.id, threadId)
          : project.rootPath,
        threadId,
        branch: worktree ? `viber-desktop/${threadId}` : undefined,
        baseRef: params.baseRef,
        policy: params.policy ?? 'supervised',
        network: params.network,
        title: params.title,
        team: params.team,
        input: params.input,
      },
      this.ctx.orchestratorDeps,
    );
    return { project, ...started };
  }

  async dispatch(client: RpcClientContext, method: string, rawParams: unknown): Promise<unknown> {
    if (!(method in RPC_METHOD_SCOPES)) {
      throw new ViberError('NOT_FOUND', `Unknown RPC method: ${method}`, { method });
    }
    const requiredScope = RPC_METHOD_SCOPES[method as RpcMethodName];
    assertScope(client.auth, requiredScope);

    const parse = <T>(schema: {
      safeParse(
        value: unknown,
      ): { success: true; data: T } | { success: false; error: { issues: unknown } };
    }): T => {
      const res = schema.safeParse(rawParams ?? {});
      if (!res.success) {
        throw new ViberError('VALIDATION', `Invalid params for ${method}`, {
          issues: res.error.issues,
        });
      }
      return res.data;
    };

    if (
      [
        'thread.handoff',
        'thread.resumeSetup',
        'review.cross',
        'review.send',
        'proof.start',
        'proof.fix',
        'proof.decide',
        'proof.teardown',
        'checkpoint.create',
        'checkpoint.restore',
        'git.commit',
        'diff.revertFile',
        'diff.revertHunk',
        'comment.create',
        'comment.delete',
        'comment.update',
        'turn.start',
        'turn.steer',
        'queue.update',
        'thread.archive',
        'thread.unarchive',
      ].includes(method)
    ) {
      const { threadId } = parse(ThreadGetParamsSchema);
      const thread = this.ctx.storage.getThread(threadId);
      if (thread?.role === 'reviewer' && !['thread.archive', 'thread.unarchive'].includes(method))
        throw new ViberError('INVALID_STATE', 'Review sessions are single use');
      if (this.ctx.proofs.isTornDown(threadId) && method !== 'thread.archive')
        throw new ViberError('INVALID_STATE', 'Wait until the teardown has finished');
      if (
        thread?.origin === 'arena' &&
        method === 'thread.archive' &&
        this.ctx.storage
          .listPipelines('arena')
          .some((r) => r.id === thread.runId && r.state === 'comparing')
      )
        throw new ViberError('INVALID_STATE', 'Select a winner first');
      if (thread && this.snapshotLocks.has(thread.workspace.path))
        throw new ViberError('INVALID_STATE', 'Snapshot operation in progress');
      if (
        thread?.runId &&
        this.ctx.storage
          .listPipelines()
          .some(
            (r) =>
              r.id === thread.runId &&
              !['needs_human', 'final_review', 'aborted'].includes(r.state),
          )
      )
        throw new ViberError('INVALID_STATE', 'Pipeline controls this workspace');
    }
    switch (method) {
      case 'review.cross':
        return startReview(this.ctx, parse(ReviewStartSchema));
      case 'review.send':
        return sendReview(this.ctx, parse(ReviewSendSchema));
      case 'proof.start':
        return this.ctx.proofs.start(parse(ProofStartSchema));
      case 'proof.fix':
        return this.ctx.proofs.fix(parse(ProofFixSchema));
      case 'proof.decide':
        return this.ctx.proofs.decide(parse(ProofDecideSchema));
      case 'proof.teardown':
        return this.ctx.proofs.teardown(parse(ProofFixSchema));
      case 'proof.stopTeardown':
        return this.ctx.proofs.stopTeardown(parse(ProofFixSchema).threadId);
      case 'proof.keep':
        return this.ctx.proofs.keep(parse(ProofKeepSchema));
      case 'proof.kept':
      case 'proof.drop': {
        const { projectId } = parse(ProjectArchiveParamsSchema);
        const project = this.ctx.storage.getProject(projectId);
        if (!project || project.archivedAt) throw new ViberError('NOT_FOUND', 'Unknown project');
        if (method === 'proof.kept') return keptStatus(project.rootPath);
        const { revision, text } = parse(ProofDropSchema);
        return dropProof(project.rootPath, revision, text);
      }
      case 'comment.create':
      case 'comment.update':
      case 'comment.delete': {
        const { threadId } = parse(ThreadGetParamsSchema);
        const source = this.ctx.storage.getThread(threadId);
        const targetRef = this.ctx.storage.listTurns(threadId).at(-1)?.id;
        if (source?.status !== 'idle' || !targetRef)
          throw new ViberError('INVALID_STATE', 'Wait until the task has finished');
        const ts = this.ctx.orchestratorDeps.now();
        let comment: import('@viber-desktop/contracts').Comment;
        if (method === 'comment.create') {
          const p = parse(CommentCreateParamsSchema);
          if (
            p.targetType !== 'diff' ||
            p.targetRef !== targetRef ||
            !p.path ||
            !p.startLine ||
            (p.endLine && p.endLine < p.startLine)
          )
            throw new ViberError('VALIDATION', 'Select a current file and line');
          comment = {
            ...p,
            id: this.ctx.orchestratorDeps.createId('cmt'),
            createdAt: ts,
            author: 'user',
            status: 'draft',
          };
        } else {
          const p = parse(ReviewDraftSchema);
          const old = this.ctx.storage
            .listComments(threadId)
            .find((c) => c.id === p.commentId && c.status === 'draft' && c.targetRef === targetRef);
          if (!old) throw new ViberError('INVALID_STATE', 'Draft unavailable');
          if (method === 'comment.update' && (!p.body || old.author !== 'user'))
            throw new ViberError('VALIDATION', 'Only personal draft comments are editable');
          comment =
            method === 'comment.delete'
              ? { ...old, status: 'dismissed' }
              : { ...old, body: p.body ?? old.body };
        }
        await this.ctx.eventStore.commit({
          events: [
            {
              streamId: threadId,
              ts,
              body: {
                type: method === 'comment.create' ? 'comment.created' : 'comment.updated',
                payload: comment,
              },
            },
          ],
          outbox: [],
        });
        return comment;
      }
      case 'comment.list':
        return this.ctx.storage.listComments(parse(ThreadGetParamsSchema).threadId);
      case 'arena.plan':
        return planArena(this.ctx, parse(ArenaPlanSchema));
      case 'arena.start':
        return startArena(this.ctx, parse(ArenaStartSchema));
      case 'arena.preview':
        return integrate(this.ctx, parse(ArenaPreviewSchema));
      case 'arena.integrate':
        return integrate(this.ctx, parse(ArenaIntegrateSchema));
      case 'arena.diagnose':
        return integrate(this.ctx, { ...parse(ArenaDiagnoseSchema), diagnose: true });
      case 'arena.pick': {
        const p = parse(ArenaPickSchema);
        return pickArena(this.ctx, p.runId, p.threadId);
      }
      case 'diff.revertFile':
      case 'diff.revertHunk':
      case 'checkpoint.create':
      case 'checkpoint.restore': {
        const part =
          method === 'diff.revertFile' || method === 'diff.revertHunk'
            ? parse(RestorePartSchema)
            : undefined;
        if (part && (part.hunk !== undefined) !== (method === 'diff.revertHunk'))
          throw new ViberError('VALIDATION', 'Invalid hunk');
        const params =
          method === 'checkpoint.restore'
            ? parse(CheckpointRestoreParamsSchema)
            : parse(CheckpointCreateParamsSchema);
        const thread = this.ctx.storage.getThread(params.threadId);
        if (thread?.workspace.mode !== 'worktree' || thread.status === 'archived')
          throw new ViberError('INVALID_STATE', 'Active worktree required');
        const path = thread.workspace.path;
        if (
          this.ctx.storage
            .listThreads({ includeArchived: true })
            .some(
              (t) =>
                t.workspace.path === path &&
                ['running', 'awaiting_approval', 'preparing'].includes(t.status),
            )
        )
          throw new ViberError('INVALID_STATE', 'Workspace is busy');
        const target =
          'checkpointId' in params
            ? this.ctx.storage.listCheckpoints(thread.id).find((p) => p.id === params.checkpointId)
            : undefined;
        if (method === 'checkpoint.restore' && !target)
          throw new ViberError('NOT_FOUND', 'Checkpoint unavailable');
        this.snapshotLocks.add(path);
        try {
          await verifyWorktree(thread);
          const point = await checkpoint(
            thread,
            undefined,
            target || part ? 'pre_restore' : 'manual',
            this.ctx.orchestratorDeps.now(),
          );
          await this.ctx.eventStore.commit({
            events: [
              {
                streamId: thread.id,
                ts: point.createdAt,
                body: { type: 'checkpoint.created', payload: point },
              },
            ],
            outbox: [],
          });
          if (part) {
            await restorePart(thread, point, part);
            return { preRestoreCheckpointId: point.id };
          }
          if (!target) return point;
          await restoreWorkspace(thread, point, target);
          const payload = {
            threadId: thread.id,
            targetCheckpointId: target.id,
            preRestoreCheckpointId: point.id,
          };
          await this.ctx.eventStore.commit({
            events: [
              {
                streamId: thread.id,
                ts: this.ctx.orchestratorDeps.now(),
                body: { type: 'checkpoint.restored', payload },
              },
            ],
            outbox: [],
          });
          return { preRestoreCheckpointId: point.id };
        } finally {
          this.snapshotLocks.delete(path);
        }
      }
      case 'checkpoint.list':
        return this.ctx.storage.listCheckpoints(parse(ThreadGetParamsSchema).threadId);
      case 'git.commit': {
        const input = parse(CommitSnapshotSchema);
        const thread = this.ctx.storage.getThread(input.threadId);
        if (
          !thread ||
          thread.role === 'reviewer' ||
          thread.archivedAt ||
          !['idle', 'error', 'interrupted'].includes(thread.status)
        )
          throw new ViberError('INVALID_STATE', 'Wait until the task has stopped');
        const path = thread.workspace.path;
        if (
          this.snapshotLocks.has(path) ||
          this.ctx.storage
            .listThreads()
            .some(
              (t) =>
                t.workspace.path === path &&
                ['running', 'preparing', 'awaiting_approval'].includes(t.status),
            )
        )
          throw new ViberError('INVALID_STATE', 'Workspace busy');
        this.snapshotLocks.add(path);
        try {
          if (thread.workspace.mode === 'worktree') await verifyWorktree(thread);
          return await commitWork(thread, input);
        } finally {
          this.snapshotLocks.delete(path);
        }
      }
      case 'git.apply': {
        const { threadId } = parse(ThreadGetParamsSchema);
        const thread = this.ctx.storage.getThread(threadId);
        const project = thread && this.ctx.storage.getProject(thread.projectId);
        if (!project || thread.workspace.mode !== 'worktree' || thread.role === 'reviewer')
          throw new ViberError('INVALID_STATE', 'Worktree required');
        const paths = [thread.workspace.path, project.rootPath];
        const busy = ['running', 'preparing', 'awaiting_approval'];
        if (
          paths.some((path) => this.snapshotLocks.has(path)) ||
          this.ctx.storage
            .listThreads()
            .some((x) => paths.includes(x.workspace.path) && busy.includes(x.status))
        )
          throw new ViberError('INVALID_STATE', 'Workspace busy');
        for (const path of paths) this.snapshotLocks.add(path);
        try {
          return await applyToProject(thread, project.rootPath, this.ctx.orchestratorDeps.now());
        } finally {
          for (const path of paths) this.snapshotLocks.delete(path);
        }
      }
      case 'git.push':
      case 'git.createPr': {
        const { threadId, branch } = parse(GitPushParamsSchema);
        const path = this.ctx.storage.getThread(threadId)?.workspace.path;
        const { remote } = path ? await gitInfo(path) : {};
        if (!path || !remote)
          throw new ViberError('GIT_ERROR', 'This project has no remote repository');
        const pushed = await pushBranch(path, remote, branch);
        if (method === 'git.push') {
          await this.ctx.pulls.pushed(threadId);
          return pushed;
        }
        const pull = await createPullRequest(path, pushed, parse(GitCreatePrParamsSchema));
        if (pull.created) await this.ctx.pulls.track(threadId, pull.url, branch);
        return pull;
      }
      case 'pull.configure': {
        const { threadId, autoFix } = parse(PullConfigureParamsSchema);
        return this.ctx.pulls.configure(threadId, autoFix);
      }
      case 'pull.refresh':
        return this.ctx.pulls.refresh(parse(ThreadGetParamsSchema).threadId);
      case 'settings.get':
      case 'settings.set': {
        const { projectId } = parse(FallbackScopeSchema);
        if (projectId && !this.ctx.storage.getProject(projectId))
          throw new ViberError('VALIDATION', 'Unknown project');
        const settings = readSettings(this.ctx.homeDir);
        if (method === 'settings.get')
          return {
            fallback: projectId ? (settings.projectFallback?.[projectId] ?? []) : settings.fallback,
          };
        const { fallback } = parse(FallbackSettingsSchema);
        // Retain legacy preferences for old clients. Only project grants authorize a transfer.
        if (projectId) {
          const grants = settings.projectFallback ?? {};
          if (fallback.length) grants[projectId] = fallback;
          else delete grants[projectId];
          settings.projectFallback = grants;
        } else settings.fallback = fallback;
        saveSettings(this.ctx.homeDir, settings);
        return { fallback };
      }
      case 'sandbox.status':
        return this.ctx.sandboxes.status();
      case 'sandbox.setup':
        return this.ctx.sandboxes.setUp();
      case 'app.status':
        return this.ctx.apps.status(parse(ThreadGetParamsSchema).threadId);
      case 'app.start': {
        const { threadId, command } = parse(AppStartParamsSchema);
        return this.ctx.apps.start(threadId, command);
      }
      case 'app.stop': {
        const { threadId } = parse(ThreadGetParamsSchema);
        await this.ctx.apps.stop(threadId);
        return this.ctx.apps.status(threadId);
      }
      case 'terminal.open': {
        const { threadId, cols, rows } = parse(TerminalOpenParamsSchema);
        const cwd = this.ctx.storage.getThread(threadId)?.workspace.path;
        if (!cwd || !existsSync(cwd)) throw new ViberError('NOT_FOUND', 'Workspace unavailable');
        return this.ctx.terminals.open(client, threadId, { cwd, cols, rows });
      }
      case 'terminal.input': {
        const { terminalId, data } = parse(TerminalInputParamsSchema);
        this.ctx.terminals.get(terminalId).write(data);
        return { ok: true };
      }
      case 'terminal.resize': {
        const { terminalId, cols, rows } = parse(TerminalResizeParamsSchema);
        this.ctx.terminals.get(terminalId).resize(cols, rows);
        return { ok: true };
      }
      case 'terminal.close':
        this.ctx.terminals.close(parse(TerminalIdParamsSchema).terminalId);
        return { ok: true };
      case 'diff.get':
      case 'diff.preview': {
        const p = parse(DiffGetParamsSchema);
        const thread = this.ctx.storage.getThread(p.threadId);
        if (!thread) throw new ViberError('NOT_FOUND', 'Thread not found');
        const root = thread.workspace.path;
        const local = thread.workspace.mode !== 'worktree';
        // The project folder has no snapshots of its own. Its last commit is the comparison.
        if (local && !(await gitInfo(root)).hasCommits) return { patch: '', truncated: false };
        if (!local && p.scope === 'range') {
          const points = this.ctx.storage.listCheckpoints(thread.id);
          const from = points.find((c) => c.id === p.from || c.commitSha === p.from);
          const to = points.find((c) => c.id === p.to || c.commitSha === p.to);
          if (!from || !to)
            throw new ViberError('NOT_FOUND', 'Select two checkpoints for this task');
          return preview(thread, from.commitSha, to.commitSha);
        }
        if (local || p.scope === 'uncommitted') {
          if (!local) await verifyWorktree(thread);
          const head = await workGit(root, ['rev-parse', 'HEAD']);
          const tree = await workspaceTree(root);
          return { ...(await preview(thread, head, tree)), head, tree };
        }
        const turns = this.ctx.storage.listTurns(thread.id);
        const turn = p.turnId
          ? turns.find((t) => t.id === p.turnId)
          : turns.filter((t) => t.checkpointAfter).at(-1);
        const from = p.scope === 'thread' ? thread.workspace.baseRef : turn?.checkpointBefore;
        if (!turn?.checkpointAfter || !from) return { patch: '', truncated: false };
        return preview(thread, from, turn.checkpointAfter);
      }
      case 'worktree.overlaps': {
        const { projectId } = parse(ProjectArchiveParamsSchema);
        if (!this.ctx.storage.getProject(projectId))
          throw new ViberError('NOT_FOUND', 'Unknown project');
        return scanOverlaps(this.ctx.storage.listThreads({ projectId }));
      }
      case 'worktree.gc': {
        const threads = this.ctx.storage.listThreads({ includeArchived: true });
        const removed: string[] = [];
        for (const thread of threads) {
          if (
            thread.workspace.mode !== 'worktree' ||
            thread.workspace.path !== join(this.ctx.worktreesDir, thread.projectId, thread.id) ||
            threads.some((t) => t.id !== thread.id && t.workspace.path === thread.workspace.path) ||
            !existsSync(thread.workspace.path)
          )
            continue;
          const project = this.ctx.storage.getProject(thread.projectId);
          if (
            project &&
            (await collectWorktree(thread, project.rootPath, this.ctx.orchestratorDeps.now()))
          )
            removed.push(thread.id);
        }
        return { removed };
      }
      case 'pipeline.recommend':
        return this.ctx.pipelines.recommend();
      case 'pipeline.handoff':
        return this.ctx.pipelines.handoff(parse(PipelineHandoffSchema));
      case 'pipeline.start':
        return this.ctx.pipelines.start(parse(PipelineStartSchema));
      case 'pipeline.control': {
        const p = parse(PipelineControlSchema);
        return this.ctx.pipelines.control(p.runId, p.action);
      }
      case 'pipeline.list':
        return this.ctx.storage.listPipelines();
      case 'memory.connections':
        return memoryConnections(this.ctx.homeDir);
      case 'memory.connect': {
        const { provider, connect } = parse(MemoryConnectSchema);
        const adapter = this.ctx.adapterHost.getAdapter(provider);
        return connectMemory(this.ctx.homeDir, adapter, connect);
      }
      case 'memory.proposals.list':
      case 'memory.proposals.accept':
      case 'memory.proposals.reject':
      case 'memory.status':
      case 'memory.reviewNote':
      case 'memory.compile':
      case 'memory.save': {
        const { projectId } = parse(ProjectArchiveParamsSchema);
        const project = this.ctx.storage.getProject(projectId);
        if (!project || project.archivedAt) throw new ViberError('NOT_FOUND', 'Unknown project');
        const root = project.rootPath;
        if (method === 'memory.proposals.list') return this.ctx.memories.pending(projectId, root);
        if (method === 'memory.status') return memoryStatus(root);
        if (
          this.snapshotLocks.has(root) ||
          this.ctx.storage
            .listThreads()
            .some(
              (t) =>
                t.workspace.path === root &&
                ['running', 'awaiting_approval', 'preparing'].includes(t.status),
            )
        )
          throw new ViberError('INVALID_STATE', 'Project workspace is busy');
        // The person sees every word that is saved here, so an approved project stays approved.
        const approved =
          this.ctx.storage.trustedFingerprint(projectId) === fingerprint(root).fingerprint;
        const stayTrusted = async () => {
          if (!approved) return;
          const payload = { projectId, fingerprint: fingerprint(root).fingerprint };
          await this.ctx.eventStore.commit({
            events: [
              {
                streamId: projectId,
                ts: this.ctx.orchestratorDeps.now(),
                body: { type: 'project.trusted', payload },
              },
            ],
            outbox: [],
          });
        };
        const params = method === 'memory.save' ? parse(MemorySaveSchema) : undefined;
        const revision = params?.revision ?? parse(MemoryRevisionSchema).revision;
        try {
          if (method === 'memory.proposals.accept' || method === 'memory.proposals.reject') {
            const { id, document } = parse(ProposalDecisionSchema);
            const note = suggestions(this.ctx.storage, projectId).pending.get(id);
            let status = memoryStatus(root);
            if (!note || status.revision !== revision)
              throw Error('Proposal or memory changed. Refresh.');
            const accept = method === 'memory.proposals.accept';
            if (accept) {
              if (!document) throw Error('Select a document');
              const { threadId, text, anchor, kind, replaces } = note;
              const from = threadId && this.ctx.storage.getThread(threadId)?.workspace.path;
              const next = { revision, document, text, anchor, kind, replaces };
              status = addNote(root, next, from || undefined);
              await stayTrusted();
            }
            await this.ctx.eventStore.commit({
              events: [
                {
                  streamId: projectId,
                  ts: this.ctx.orchestratorDeps.now(),
                  body: {
                    type: 'memory.proposalResolved',
                    payload: {
                      projectId,
                      id,
                      decision: accept ? 'accepted' : 'rejected',
                      document: accept ? document : undefined,
                    },
                  },
                },
              ],
              outbox: [],
            });
            return status;
          }
          if (method === 'memory.reviewNote' || params) {
            const status = params
              ? saveMemory(root, params)
              : reviewNote(root, parse(NoteReviewSchema));
            await stayTrusted();
            return status;
          }
          const { status, files } = compileMemory(root, revision);
          await this.ctx.eventStore.commit({
            events: [
              {
                streamId: projectId,
                ts: this.ctx.orchestratorDeps.now(),
                body: { type: 'memory.compiled', payload: { projectId, files, warnings: [] } },
              },
            ],
            outbox: [],
          });
          return status;
        } catch (err) {
          throw new ViberError(
            'INVALID_STATE',
            err instanceof Error ? err.message : 'Memory update failed',
          );
        }
      }
      case 'policy.get':
      case 'policy.set':
      case 'policy.test': {
        const { projectId } = parse(ProjectArchiveParamsSchema);
        const project = this.ctx.storage.getProject(projectId);
        if (!project || project.archivedAt) throw new ViberError('NOT_FOUND', 'Unknown project');
        const { homeDir } = this.ctx;
        if (method === 'policy.test')
          return testCommand(homeDir, project.rootPath, parse(PolicyTestSchema).command);
        if (method === 'policy.set') {
          const { revision, rules } = parse(PolicySetSchema);
          savePolicy(homeDir, project.rootPath, revision, rules);
        }
        return policyStatus(homeDir, project.rootPath);
      }
      case 'setup.status':
      case 'setup.save': {
        const { projectId } = parse(ProjectArchiveParamsSchema);
        const project = this.ctx.storage.getProject(projectId);
        if (!project || project.archivedAt) throw new ViberError('NOT_FOUND', 'Unknown project');
        if (method === 'setup.save') {
          const { revision, commands, verify, copy } = parse(SetupSaveSchema);
          saveSetup(project.rootPath, revision, { commands, verify, copy });
        }
        return setupStatus(project.rootPath);
      }
      case 'thread.resumeSetup': {
        const params = parse(SetupResumeSchema);
        const thread = this.ctx.storage.getThread(params.threadId);
        if (params.skip && thread && !existsSync(thread.workspace.path))
          throw new ViberError('INVALID_STATE', 'The task directory does not exist yet');
        const { decision, turn } = decideResumeSetup(
          this.ctx.adapterHost.buildStateView(params.threadId),
          params,
          this.ctx.orchestratorDeps,
        );
        await this.ctx.eventStore.commit(decision);
        return turn;
      }
      case 'project.trustStatus':
      case 'project.trust': {
        const { projectId } = parse(ProjectArchiveParamsSchema);
        const project = this.ctx.storage.getProject(projectId);
        if (!project) throw new ViberError('NOT_FOUND', 'Unknown project');
        const info = fingerprint(project.rootPath);
        if (method === 'project.trust') {
          const payload = parse(TrustParamsSchema);
          if (payload.fingerprint !== info.fingerprint)
            throw new ViberError('INVALID_STATE', 'Configuration changed');
          await this.ctx.eventStore.commit({
            events: [
              {
                streamId: project.id,
                ts: this.ctx.orchestratorDeps.now(),
                body: { type: 'project.trusted', payload },
              },
            ],
            outbox: [],
          });
        }
        return {
          ...info,
          trusted: this.ctx.storage.trustedFingerprint(project.id) === info.fingerprint,
        };
      }
      case 'state.snapshot':
        return {
          runs: [...this.ctx.storage.listPipelines(), ...this.ctx.storage.listPipelines('arena')],
          headSeq: this.ctx.eventStore.getHeadSeq(),
          projects: this.ctx.storage.listProjects(),
          threads: this.ctx.storage.listThreads({ includeArchived: true }),
          pending: this.ctx.storage.listPendingApprovals(),
        };
      case 'events.subscribe': {
        const params = parse(EventsSubscribeParamsSchema);
        const subId = createPrefixedId('sub', this.ctx.orchestratorDeps.now());
        const headSeq = this.ctx.eventStore.getHeadSeq();
        const missed = this.ctx.eventStore.readSince(params.streams, params.fromSeq);
        const snapshots = this.ctx.liveBus.getActiveSnapshots(
          params.streams,
          this.ctx.orchestratorDeps.now(),
        );

        const maxReplayedSeq = missed.reduce((max, ev) => Math.max(max, ev.seq), headSeq);
        this.ctx.liveBus.subscribe(subId, params.streams, (event) => {
          if (event.seq > 0 && event.seq <= maxReplayedSeq) {
            return;
          }
          client.sendNotification('event', { subscriptionId: subId, event });
        });
        client.subscriptions.set(subId, () => {
          this.ctx.liveBus.unsubscribe(subId);
        });

        queueMicrotask(() => {
          if (missed.length > 0) {
            client.sendNotification('events.batch', {
              subscriptionId: subId,
              events: missed,
            });
          }
          for (const snap of snapshots) {
            client.sendNotification('event', {
              subscriptionId: subId,
              event: snap,
            });
          }
        });

        return { subscriptionId: subId, headSeq };
      }

      case 'events.unsubscribe': {
        const params = parse(EventsUnsubscribeParamsSchema);
        const cleanup = client.subscriptions.get(params.subscriptionId);
        if (cleanup) {
          cleanup();
          client.subscriptions.delete(params.subscriptionId);
        }
        return {};
      }

      case 'project.list': {
        return this.ctx.storage.listProjects(false);
      }

      case 'project.add': {
        const params = parse(ProjectAddParamsSchema);
        const candidate = resolve(params.rootPath);
        const rootPath = existsSync(candidate) ? realpathSync.native(candidate) : candidate;
        if (!existsSync(rootPath) || !statSync(rootPath).isDirectory()) {
          throw new ViberError('VALIDATION', 'Project rootPath does not exist', {
            rootPath,
          });
        }
        const state = this.ctx.adapterHost.buildStateView();
        const decision = decideAddProject(
          state,
          { rootPath, name: params.name },
          this.ctx.orchestratorDeps,
        );
        const res = await this.ctx.eventStore.commit(decision);
        return res.events[0]?.payload;
      }

      case 'project.update': {
        const params = parse(ProjectUpdateParamsSchema);
        const state = this.ctx.adapterHost.buildStateView();
        const decision = decideUpdateProject(state, params, this.ctx.orchestratorDeps);
        const res = await this.ctx.eventStore.commit(decision);
        return res.events[0]?.payload;
      }

      case 'project.archive': {
        const params = parse(ProjectArchiveParamsSchema);
        const state = this.ctx.adapterHost.buildStateView();
        const decision = decideArchiveProject(state, params, this.ctx.orchestratorDeps);
        await this.ctx.eventStore.commit(decision);
        return { ok: true };
      }

      case 'fs.listDirs': {
        const params = parse(FsListDirsParamsSchema);
        const basePath = params.path.trim() ? resolve(params.path) : homedir();
        const target = existsSync(basePath) ? basePath : dirname(basePath);
        if (!existsSync(target)) {
          return { path: target, dirs: [] };
        }
        const entries = readdirSync(target, { withFileTypes: true });
        const dirs = entries
          .filter((e) => {
            if (e.isDirectory()) return true;
            if (e.isSymbolicLink()) {
              try {
                return statSync(join(target, e.name)).isDirectory();
              } catch {
                return false;
              }
            }
            return false;
          })
          .map((e) => ({
            name: e.name,
            path: join(target, e.name),
          }))
          .sort((a, b) => a.name.localeCompare(b.name));
        return { path: target, parent: dirname(target), dirs };
      }

      case 'file.search':
      case 'file.read':
      case 'git.status': {
        const { projectId, threadId } = parse(WorkspaceQuerySchema);
        const project = this.ctx.storage.getProject(projectId);
        const thread = threadId ? this.ctx.storage.getThread(threadId) : null;
        if (!project || project.archivedAt || (threadId && thread?.projectId !== projectId))
          throw new ViberError('NOT_FOUND', 'Workspace unavailable');
        const root = thread?.workspace.path ?? project.rootPath;
        if (method === 'file.search') return findFiles(root, parse(FileQuerySchema).query);
        if (method === 'file.read') return readSource(root, parse(FileReadSchema).path);
        return workGit(root, [
          '-c',
          'core.fsmonitor=false',
          '--no-optional-locks',
          'status',
          '--short',
          '--branch',
          '--untracked-files=normal',
        ]);
      }
      case 'system.health': {
        const version = await workGit(this.ctx.homeDir, ['--version']).catch(() => '');
        return {
          gitVersion: /^git version ([\w.-]+)/.exec(version)?.[1] ?? null,
          nodeVersion: process.versions.node,
        };
      }
      case 'provider.status': {
        const adapters = this.ctx.adapterHost.listAdapters();
        const entries = await Promise.all(
          adapters.map(async (adapter) => {
            const detected = await adapter.detect();
            return {
              provider: adapter.id,
              installed: detected.installed,
              ...(detected.version ? { version: detected.version } : {}),
              authenticated: detected.authenticated,
              ...(detected.hint ? { hint: detected.hint } : {}),
              capabilities: adapter.capabilities(),
            };
          }),
        );
        return entries;
      }

      case 'provider.limits': {
        const adapter = this.ctx.adapterHost.getAdapter(parse(ProviderLimitsParamsSchema).provider);
        return (await adapter.limits?.().catch(() => [])) ?? [];
      }
      case 'provider.models': {
        const params = parse(ProviderModelsParamsSchema);
        const adapter = this.ctx.adapterHost.getAdapter(params.provider);
        return await adapter.listModels({ acpAgent: params.acpAgent });
      }
      case 'provider.commands': {
        const { provider, projectId } = parse(ProviderCommandsParamsSchema);
        const project = this.ctx.storage.getProject(projectId);
        if (!project) throw new ViberError('NOT_FOUND', 'Project not found');
        try {
          // The provider reads the project's own files, so they need to be reviewed first.
          if (provider !== 'mock')
            requireTrust(project.rootPath, this.ctx.storage.trustedFingerprint(project.id));
          const adapter = this.ctx.adapterHost.getAdapter(provider);
          return (await adapter.listCommands?.(project.rootPath)) ?? [];
        } catch {
          return [];
        }
      }

      case 'thread.list': {
        const params = parse(ThreadListParamsSchema);
        return this.ctx.storage.listThreads(params);
      }

      case 'thread.get': {
        const params = parse(ThreadGetParamsSchema);
        const thread = this.ctx.storage.getThread(params.threadId);
        if (!thread) {
          throw new ViberError('NOT_FOUND', 'Thread not found', {
            threadId: params.threadId,
          });
        }
        return {
          thread,
          turns: this.ctx.storage.listTurns(thread.id),
          items: this.ctx.storage
            .listItems(thread.id)
            .map((item) => this.ctx.liveBus.current(item)),
          pendingApprovals: this.ctx.storage.listPendingApprovals(thread.id),
          queued: this.ctx.storage.getThreadQueued(thread.id),
        };
      }

      case 'thread.handoff': {
        const p = parse(HandoffParamsSchema);
        const source = this.ctx.storage.getThread(p.threadId);
        if (
          !source ||
          source.runId ||
          source.archivedAt ||
          !['idle', 'error', 'interrupted'].includes(source.status)
        )
          throw new ViberError('INVALID_STATE', 'Select an inactive standalone thread');
        const project = this.ctx.storage.getProject(source.projectId);
        if (!project || project.archivedAt) throw new ViberError('NOT_FOUND', 'Unknown project');
        if ((p.toProvider === 'mock') !== (source.provider === 'mock'))
          throw new ViberError('POLICY_DENIED', 'Keep demo and live work separate');
        this.ctx.adapterHost.getAdapter(p.toProvider);
        const policy = source.policy === 'read_only' ? 'read_only' : 'supervised';
        if (p.toProvider === 'acp' && policy === 'read_only')
          throw new ViberError('POLICY_DENIED', 'Read-only provider required');
        if (p.toProvider !== 'mock')
          requireTrust(
            source.workspace.path,
            this.ctx.storage.trustedFingerprint(project.id),
            project.rootPath,
          );
        const ws = source.workspace;
        const { decision, thread } = decideStartThread(
          this.ctx.adapterHost.buildStateView(),
          {
            projectId: source.projectId,
            parentId: source.id,
            origin: 'handoff',
            provider: p.toProvider,
            model: p.toModel,
            workspaceMode: ws.mode,
            workspacePath: ws.path,
            existingWorkspace: true,
            branch: ws.branch,
            baseRef: ws.baseRef,
            policy,
            network: source.network,
            title: '↪ ' + source.title.slice(0, 90),
            input: {
              text:
                'Continue the following handoff. Inspect existing changes first and preserve completed work.\n' +
                p.summary,
            },
          },
          this.ctx.orchestratorDeps,
        );
        await this.ctx.eventStore.commit(decision);
        return thread;
      }
      case 'thread.prepare': {
        const { planOnly = false, ...params } = parse(ThreadPrepareParamsSchema);
        if (params.provider === 'mock') return { ok: true };
        const { project, thread } = this.newThread({ ...params, input: { text: '…' } });
        await this.ctx.drafts.prepare(thread, project.rootPath, planOnly);
        return { ok: true };
      }
      case 'thread.start': {
        const params = parse(ThreadStartParamsSchema);
        const { drafts } = this.ctx;
        const mode = workspaceModeOf(params);
        const ready = params.baseRef ? undefined : drafts.ready(params.projectId, mode);
        const { decision, thread } = this.newThread(params, ready);
        if (ready) drafts.take();
        await this.ctx.eventStore.commit(decision);
        return thread;
      }

      case 'thread.configure': {
        const params = parse(ThreadConfigureParamsSchema);
        const thread = this.ctx.storage.getThread(params.threadId);
        const policy = params.policy ?? thread?.policy;
        const provider = params.provider ?? thread?.provider;
        if (params.provider) this.ctx.adapterHost.getAdapter(params.provider);
        if (provider === 'acp' && policy === 'read_only')
          throw new ViberError('POLICY_DENIED', 'Antigravity cannot work read-only');
        const team = params.team ?? (params.team === undefined ? thread?.team : undefined);
        if (thread && policy && team) this.ctx.team.check({ ...thread, policy }, team);
        const res = await this.ctx.eventStore.commit(
          decideConfigureThread(
            this.ctx.adapterHost.buildStateView(),
            params,
            this.ctx.orchestratorDeps,
          ),
        );
        return res.events[0]?.payload;
      }

      case 'thread.fork': {
        const { threadId, beforeTurnId } = parse(ThreadForkParamsSchema);
        const thread = this.ctx.storage.getThread(threadId);
        if (!thread) throw new ViberError('NOT_FOUND', 'Thread not found', { threadId });
        if (['preparing', 'running', 'awaiting_approval'].includes(thread.status))
          throw new ViberError('INVALID_STATE', 'Workspace busy');
        return forkThread(this.ctx, thread, beforeTurnId);
      }

      case 'thread.rename': {
        const params = parse(ThreadRenameParamsSchema);
        const state = this.ctx.adapterHost.buildStateView();
        const decision = decideRenameThread(state, params, this.ctx.orchestratorDeps);
        const res = await this.ctx.eventStore.commit(decision);
        return res.events[0]?.payload;
      }

      case 'thread.archive': {
        const params = parse(ThreadGetParamsSchema);
        // It works in a folder that may go away with the task.
        await this.ctx.proofs.stopTeardown(params.threadId);
        const state = this.ctx.adapterHost.buildStateView();
        const archive = (threadId: string) =>
          decideArchiveThread(state, { threadId, archived: true }, this.ctx.orchestratorDeps);
        const { events } = archive(params.threadId);
        await this.ctx.apps.stop(params.threadId);
        // Workers and those who test the work leave with the task they belong to.
        for (const thread of this.ctx.storage.listThreads()) {
          if (thread.parentId !== params.threadId || thread.role !== 'worker') continue;
          await this.ctx.apps.stop(thread.id);
          events.push(...archive(thread.id).events);
        }
        const res = await this.ctx.eventStore.commit({ events, outbox: [] });
        this.ctx.terminals.closeFor(params.threadId);
        return res.events[0]?.payload;
      }

      case 'thread.unarchive': {
        const params = parse(ThreadGetParamsSchema);
        const state = this.ctx.adapterHost.buildStateView();
        const decision = decideArchiveThread(
          state,
          { threadId: params.threadId, archived: false },
          this.ctx.orchestratorDeps,
        );
        const res = await this.ctx.eventStore.commit(decision);
        return res.events[0]?.payload;
      }

      case 'turn.start': {
        const params = parse(TurnStartParamsSchema);
        const state = this.ctx.adapterHost.buildStateView(params.threadId);
        const { decision, turn } = decideStartTurn(state, params, this.ctx.orchestratorDeps);
        await this.ctx.eventStore.commit(decision);
        return turn;
      }

      case 'turn.steer': {
        const params = parse(TurnSteerParamsSchema);
        const thread = this.ctx.storage.getThread(params.threadId);
        if (!thread) {
          throw new ViberError('NOT_FOUND', 'Thread not found', {
            threadId: params.threadId,
          });
        }
        const caps = this.ctx.adapterHost
          .getAdapter(thread.provider)
          .capabilities({ acpAgent: thread.acpAgent });
        const state = this.ctx.adapterHost.buildStateView(params.threadId);
        const { decision, steered } = decideSteerOrQueue(
          state,
          {
            threadId: params.threadId,
            input: params.input,
            supportsSteer: caps.steer && this.ctx.adapterHost.canSteer(thread.id),
          },
          this.ctx.orchestratorDeps,
        );
        await this.ctx.eventStore.commit(decision);
        return { steered };
      }

      case 'thread.warm': {
        const { threadId, planOnly } = parse(ThreadWarmParamsSchema);
        await this.ctx.adapterHost.warm(threadId, planOnly);
        return { ok: true };
      }

      case 'turn.interrupt': {
        const params = parse(TurnInterruptParamsSchema);
        const state = this.ctx.adapterHost.buildStateView(params.threadId);
        const decision = decideInterruptTurn(state, params, this.ctx.orchestratorDeps);
        await this.ctx.eventStore.commit(decision);
        await this.ctx.team.stopAll(params.threadId);
        return { ok: true };
      }

      case 'queue.update': {
        const params = parse(QueueUpdateParamsSchema);
        const state = this.ctx.adapterHost.buildStateView(params.threadId);
        const decision = decideUpdateQueue(state, params, this.ctx.orchestratorDeps);
        await this.ctx.eventStore.commit(decision);
        return { ok: true };
      }

      case 'git.info':
      case 'git.init': {
        const { projectId } = parse(GitInitParamsSchema);
        const project = this.ctx.storage.getProject(projectId);
        if (!project || project.archivedAt) throw new ViberError('NOT_FOUND', 'Project not found');
        return (method === 'git.info' ? gitInfo : initRepository)(project.rootPath);
      }

      case 'automation.list':
        return this.ctx.automations.list();
      case 'automation.create':
        return this.ctx.automations.create(parse(AutomationCreateParamsSchema));
      case 'automation.update': {
        const { automationId, enabled } = parse(AutomationUpdateParamsSchema);
        return this.ctx.automations.enable(automationId, enabled);
      }
      case 'automation.delete':
        await this.ctx.automations.remove(parse(AutomationIdParamsSchema).automationId);
        return { ok: true };
      case 'automation.runNow':
        return this.ctx.automations.runNow(parse(AutomationIdParamsSchema).automationId);

      case 'mcp.list': {
        const { projectId } = parse(McpListParamsSchema);
        const root = projectId && this.ctx.storage.getProject(projectId)?.rootPath;
        return describeMcp(this.ctx.homeDir, root || undefined);
      }
      case 'mcp.save': {
        const { name, server } = parse(McpSaveParamsSchema);
        saveMcp(this.ctx.homeDir, name, server);
        return describeMcp(this.ctx.homeDir);
      }

      case 'approval.respond': {
        const params = parse(ApprovalRespondParamsSchema);
        // This one changes the rules for every later task.
        if (params.decision === 'allow_project') assertScope(client.auth, 'admin');
        await this.ctx.adapterHost.resolveApproval(params.approvalId, {
          decision: params.decision,
          ...(params.feedback ? { feedback: params.feedback } : {}),
          ...(params.answers ? { answers: params.answers } : {}),
          decidedBy: 'user',
        });
        return { ok: true };
      }

      default:
        throw new ViberError('NOT_FOUND', `Method not yet implemented: ${method}`, {
          method,
        });
    }
  }
}
