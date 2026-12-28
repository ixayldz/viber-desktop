import type {
  ApprovalDecision,
  ApprovalRequest,
  IdPrefix,
  Item,
  ItemBody,
  NetworkMode,
  PolicyMode,
  Project,
  ProviderId,
  ReasoningEffort,
  Thread,
  ThreadConfigureParams,
  ThreadOrigin,
  ThreadRole,
  Turn,
  Usage,
  UserInput,
} from '@viber-desktop/contracts';
import { ViberError } from '@viber-desktop/contracts';
import type { PendingDomainEvent } from './projector.js';

export interface OrchestratorDeps {
  now: () => number;
  createId: <P extends IdPrefix>(prefix: P) => `${P}_${string}`;
}

export interface OutboxIntent {
  kind: string;
  payload: Record<string, unknown>;
}

export interface DecisionOutput {
  events: PendingDomainEvent[];
  outbox: OutboxIntent[];
}

export interface OrchestratorStateView {
  nextItemSeq?: number;
  projects: Project[];
  threads: Thread[];
  turnsByThread: Record<string, Turn[]>;
  itemsByThread: Record<string, Item[]>;
  queuedByThread: Record<string, UserInput[]>;
}

function getNextTurnSeq(turns: Turn[] | undefined): number {
  if (!turns || turns.length === 0) return 1;
  return Math.max(...turns.map((t) => t.seq)) + 1;
}

function getNextItemSeq(items: Item[] | undefined): number {
  if (!items || items.length === 0) return 1;
  return Math.max(...items.map((i) => i.seq)) + 1;
}

function deriveThreadTitle(inputText: string, explicitTitle?: string): string {
  if (explicitTitle && explicitTitle.trim().length > 0) {
    return explicitTitle.trim().slice(0, 80);
  }
  const firstLine = inputText.trim().split(/\r?\n/)[0]?.trim() ?? '';
  if (firstLine.length > 0) {
    return firstLine.slice(0, 80);
  }
  return 'Yeni thread';
}

export function mergeUsage(prev: Usage, next?: Usage): Usage {
  if (!next) return prev;
  return {
    inputTokens:
      next.inputTokens !== undefined
        ? (prev.inputTokens ?? 0) + next.inputTokens
        : prev.inputTokens,
    outputTokens:
      next.outputTokens !== undefined
        ? (prev.outputTokens ?? 0) + next.outputTokens
        : prev.outputTokens,
    cachedTokens:
      next.cachedTokens !== undefined
        ? (prev.cachedTokens ?? 0) + next.cachedTokens
        : prev.cachedTokens,
    costUsd: next.costUsd !== undefined ? (prev.costUsd ?? 0) + next.costUsd : prev.costUsd,
    contextPercent: next.contextPercent ?? prev.contextPercent,
  };
}

const attachments = ({ images, files }: UserInput) => ({
  ...(images?.length ? { images: images.map((image) => image.uploadId) } : {}),
  ...(files?.length ? { files: files.map((file) => file.name) } : {}),
});

export function decideAddProject(
  state: OrchestratorStateView,
  cmd: { rootPath: string; name?: string },
  deps: OrchestratorDeps,
): DecisionOutput {
  const existing = state.projects.find((p) => p.rootPath === cmd.rootPath);
  if (existing && !existing.archivedAt) {
    throw new ViberError('INVALID_STATE', 'Project already exists for path', {
      rootPath: cmd.rootPath,
      projectId: existing.id,
    });
  }
  const ts = deps.now();
  const segments = cmd.rootPath.split(/[\\/]/).filter(Boolean);
  const inferredName = segments[segments.length - 1] ?? 'project';
  const project: Project = {
    id: existing ? existing.id : deps.createId('prj'),
    name: cmd.name?.trim() || inferredName,
    rootPath: cmd.rootPath,
    createdAt: existing ? existing.createdAt : ts,
  };
  return {
    events: [
      {
        streamId: project.id,
        ts,
        body: {
          type: existing ? 'project.updated' : 'project.added',
          payload: project,
        },
      },
    ],
    outbox: [],
  };
}

export function decideUpdateProject(
  state: OrchestratorStateView,
  cmd: { projectId: string; name: string },
  deps: OrchestratorDeps,
): DecisionOutput {
  const project = state.projects.find((p) => p.id === cmd.projectId);
  if (!project) {
    throw new ViberError('NOT_FOUND', 'Project not found', {
      projectId: cmd.projectId,
    });
  }
  const ts = deps.now();
  const updated: Project = {
    ...project,
    name: cmd.name.trim(),
  };
  return {
    events: [
      {
        streamId: project.id,
        ts,
        body: { type: 'project.updated', payload: updated },
      },
    ],
    outbox: [],
  };
}

export function decideArchiveProject(
  state: OrchestratorStateView,
  cmd: { projectId: string },
  deps: OrchestratorDeps,
): DecisionOutput {
  const project = state.projects.find((p) => p.id === cmd.projectId);
  if (!project) {
    throw new ViberError('NOT_FOUND', 'Project not found', {
      projectId: cmd.projectId,
    });
  }
  const ts = deps.now();
  return {
    events: [
      {
        streamId: project.id,
        ts,
        body: {
          type: 'project.archived',
          payload: { projectId: project.id as Project['id'], archivedAt: ts },
        },
      },
    ],
    outbox: [],
  };
}

export interface StartThreadCommand {
  threadId?: Thread['id'];
  projectId: string;
  provider: ProviderId;
  acpAgent?: string;
  model?: string;
  reasoningEffort?: ReasoningEffort;
  workspaceMode?: 'local' | 'worktree';
  workspacePath: string;
  existingWorkspace?: boolean;
  branch?: string;
  baseRef?: string;
  policy?: PolicyMode;
  network?: NetworkMode;
  title?: string;
  role?: ThreadRole;
  origin?: ThreadOrigin;
  parentId?: Thread['id'];
  runId?: Thread['runId'];
  team?: Thread['team'];
  input: UserInput;
}

export function decideStartThread(
  state: OrchestratorStateView,
  cmd: StartThreadCommand,
  deps: OrchestratorDeps,
): { decision: DecisionOutput; thread: Thread; turn: Turn } {
  const project = state.projects.find((p) => p.id === cmd.projectId && !p.archivedAt);
  if (!project) {
    throw new ViberError('NOT_FOUND', 'Project not found', {
      projectId: cmd.projectId,
    });
  }

  const workspaceMode = cmd.workspaceMode ?? 'worktree';
  if (workspaceMode === 'local' || cmd.existingWorkspace) {
    const busyThread = state.threads.find(
      (t) =>
        t.workspace.path === cmd.workspacePath &&
        (t.status === 'running' || t.status === 'awaiting_approval' || t.status === 'preparing'),
    );
    if (busyThread) {
      throw new ViberError(
        'INVALID_STATE',
        'Another thread is already running on this workspace path',
        { busyThreadId: busyThread.id, workspacePath: cmd.workspacePath },
      );
    }
  }

  // A thread that takes over a worktree also takes over its unfinished setup.
  const setupPending =
    workspaceMode === 'worktree' &&
    (!cmd.existingWorkspace ||
      state.threads.some(
        (t) => t.workspace.path === cmd.workspacePath && t.workspace.setupPending,
      ));
  const ts = deps.now();
  const threadId = cmd.threadId ?? deps.createId('thr');
  const turnId = deps.createId('trn');
  const userItemId = deps.createId('itm');

  const defaultPolicy: PolicyMode = cmd.policy ?? 'supervised';

  const thread: Thread = {
    id: threadId,
    projectId: project.id,
    ...(cmd.parentId ? { parentId: cmd.parentId } : {}),
    ...(cmd.runId ? { runId: cmd.runId } : {}),
    role: cmd.role ?? null,
    origin: cmd.origin ?? 'user',
    title: deriveThreadTitle(cmd.input.text, cmd.title),
    provider: cmd.provider,
    ...(cmd.acpAgent ? { acpAgent: cmd.acpAgent } : {}),
    ...(cmd.model ? { model: cmd.model } : {}),
    ...(cmd.reasoningEffort ? { reasoningEffort: cmd.reasoningEffort } : {}),
    workspace: {
      mode: workspaceMode,
      path: cmd.workspacePath,
      ...(cmd.branch ? { branch: cmd.branch } : {}),
      ...(cmd.baseRef ? { baseRef: cmd.baseRef } : {}),
      ...(setupPending ? { setupPending } : {}),
    },
    policy: defaultPolicy,
    network: cmd.network ?? 'off',
    status: setupPending ? 'preparing' : 'running',
    ...(cmd.team ? { team: cmd.team } : {}),
    usage: {},
    createdAt: ts,
    updatedAt: ts,
  };

  const turn: Turn = {
    id: turnId,
    threadId,
    seq: 1,
    input: cmd.input,
    status: 'running',
    checkpointBefore: cmd.baseRef ?? 'HEAD',
    startedAt: ts,
  };

  const userItem: Item = {
    id: userItemId,
    threadId,
    turnId,
    seq: 1,
    status: 'completed',
    startedAt: ts,
    completedAt: ts,
    type: 'user_message',
    text: cmd.input.text,
    ...attachments(cmd.input),
  };

  const events: PendingDomainEvent[] = [
    { streamId: threadId, ts, body: { type: 'thread.created', payload: thread } },
    { streamId: threadId, ts, body: { type: 'turn.started', payload: turn } },
    { streamId: threadId, ts, body: { type: 'item.started', payload: userItem } },
    { streamId: threadId, ts, body: { type: 'item.completed', payload: userItem } },
  ];

  const outbox: OutboxIntent[] = [
    {
      kind: setupPending ? 'workspace.prepareAndRun' : 'adapter.startAndRunTurn',
      payload: {
        threadId,
        turnId,
        input: cmd.input,
      },
    },
  ];

  return {
    decision: { events, outbox },
    thread,
    turn,
  };
}

export function decideStartTurn(
  state: OrchestratorStateView,
  cmd: { threadId: string; input: UserInput; checkpointBefore?: string },
  deps: OrchestratorDeps,
): { decision: DecisionOutput; turn: Turn } {
  const thread = state.threads.find((t) => t.id === cmd.threadId);
  if (!thread) {
    throw new ViberError('NOT_FOUND', 'Thread not found', {
      threadId: cmd.threadId,
    });
  }
  if (thread.status === 'archived') {
    throw new ViberError('INVALID_STATE', 'Cannot run turn on archived thread', {
      threadId: cmd.threadId,
    });
  }
  if (
    thread.status === 'running' ||
    thread.status === 'awaiting_approval' ||
    thread.status === 'preparing'
  ) {
    throw new ViberError('INVALID_STATE', 'Thread already has an active turn', {
      threadId: cmd.threadId,
      status: thread.status,
    });
  }

  const busyOnSamePath = state.threads.find(
    (t) =>
      t.id !== thread.id &&
      t.workspace.path === thread.workspace.path &&
      (t.status === 'running' || t.status === 'awaiting_approval' || t.status === 'preparing'),
  );
  if (busyOnSamePath) {
    throw new ViberError(
      'INVALID_STATE',
      'Another thread is currently running in this workspace path',
      { busyThreadId: busyOnSamePath.id, workspacePath: thread.workspace.path },
    );
  }

  const ts = deps.now();
  const turnSeq = getNextTurnSeq(state.turnsByThread[thread.id]);
  const itemSeq = getNextItemSeq(state.itemsByThread[thread.id]);
  const turnId = deps.createId('trn');
  const userItemId = deps.createId('itm');

  const turn: Turn = {
    id: turnId,
    threadId: thread.id,
    seq: turnSeq,
    input: cmd.input,
    status: 'running',
    checkpointBefore: cmd.checkpointBefore ?? 'HEAD',
    startedAt: ts,
  };

  const userItem: Item = {
    id: userItemId,
    threadId: thread.id,
    turnId,
    seq: itemSeq,
    status: 'completed',
    startedAt: ts,
    completedAt: ts,
    type: 'user_message',
    text: cmd.input.text,
    ...attachments(cmd.input),
  };

  return {
    decision: {
      events: [
        {
          streamId: thread.id,
          ts,
          body: {
            type: 'thread.statusChanged',
            payload: {
              threadId: thread.id,
              status: thread.workspace.setupPending ? 'preparing' : 'running',
            },
          },
        },
        { streamId: thread.id, ts, body: { type: 'turn.started', payload: turn } },
        { streamId: thread.id, ts, body: { type: 'item.started', payload: userItem } },
        { streamId: thread.id, ts, body: { type: 'item.completed', payload: userItem } },
      ],
      outbox: [
        {
          kind: thread.workspace.setupPending ? 'workspace.prepareAndRun' : 'adapter.runTurn',
          payload: {
            threadId: thread.id,
            turnId,
            input: cmd.input,
          },
        },
      ],
    },
    turn,
  };
}

// Repeats the last request after an unfinished setup, or runs it without the setup.
export function decideResumeSetup(
  state: OrchestratorStateView,
  cmd: { threadId: string; skip: boolean },
  deps: OrchestratorDeps,
): { decision: DecisionOutput; turn: Turn } {
  const thread = state.threads.find((t) => t.id === cmd.threadId);
  const input = state.turnsByThread[cmd.threadId]?.at(-1)?.input;
  if (!thread?.workspace.setupPending || !input)
    throw new ViberError('INVALID_STATE', 'No unfinished setup', { threadId: cmd.threadId });
  if (!cmd.skip) return decideStartTurn(state, { threadId: thread.id, input }, deps);
  const ready: Thread = {
    ...thread,
    updatedAt: deps.now(),
    workspace: { ...thread.workspace, setupPending: undefined },
  };
  const { decision, turn } = decideStartTurn(
    { ...state, threads: state.threads.map((t) => (t.id === ready.id ? ready : t)) },
    { threadId: ready.id, input },
    deps,
  );
  decision.events.unshift({
    streamId: ready.id,
    ts: ready.updatedAt,
    body: { type: 'thread.updated', payload: ready },
  });
  return { decision, turn };
}

export function decideSteerOrQueue(
  state: OrchestratorStateView,
  cmd: { threadId: string; input: UserInput; supportsSteer: boolean },
  deps: OrchestratorDeps,
): { decision: DecisionOutput; steered: boolean } {
  const thread = state.threads.find((t) => t.id === cmd.threadId);
  if (!thread) {
    throw new ViberError('NOT_FOUND', 'Thread not found', { threadId: cmd.threadId });
  }
  if (!['running', 'awaiting_approval', 'preparing'].includes(thread.status)) {
    throw new ViberError('INVALID_STATE', 'Thread is not currently running', {
      threadId: cmd.threadId,
      status: thread.status,
    });
  }

  const ts = deps.now();
  if (
    cmd.supportsSteer &&
    !cmd.input.planOnly &&
    thread.status === 'running' &&
    !state.turnsByThread[thread.id]?.some((t) => t.status === 'running' && t.input.planOnly)
  ) {
    const activeTurns = state.turnsByThread[thread.id] ?? [];
    const activeTurn = [...activeTurns].reverse().find((t) => t.status === 'running');
    const itemSeq = getNextItemSeq(state.itemsByThread[thread.id]);
    const userItem: Item = {
      id: deps.createId('itm'),
      threadId: thread.id,
      turnId: activeTurn?.id ?? deps.createId('trn'),
      seq: itemSeq,
      status: 'completed',
      startedAt: ts,
      completedAt: ts,
      type: 'user_message',
      text: cmd.input.text,
      ...attachments(cmd.input),
    };

    return {
      steered: true,
      decision: {
        events: [
          { streamId: thread.id, ts, body: { type: 'item.started', payload: userItem } },
          { streamId: thread.id, ts, body: { type: 'item.completed', payload: userItem } },
        ],
        outbox: [
          {
            kind: 'adapter.steer',
            payload: { threadId: thread.id, turnId: activeTurn?.id, input: cmd.input },
          },
        ],
      },
    };
  }

  const currentQueue = state.queuedByThread[thread.id] ?? [];
  const nextQueue = [...currentQueue, cmd.input];
  return {
    steered: false,
    decision: {
      events: [
        {
          streamId: thread.id,
          ts,
          body: {
            type: 'queue.updated',
            payload: { threadId: thread.id, queued: nextQueue },
          },
        },
      ],
      outbox: [],
    },
  };
}

export function decideUpdateQueue(
  state: OrchestratorStateView,
  cmd: { threadId: string; queued: UserInput[] },
  deps: OrchestratorDeps,
): DecisionOutput {
  const thread = state.threads.find((t) => t.id === cmd.threadId);
  if (!thread) {
    throw new ViberError('NOT_FOUND', 'Thread not found', { threadId: cmd.threadId });
  }
  const ts = deps.now();
  return {
    events: [
      {
        streamId: thread.id,
        ts,
        body: {
          type: 'queue.updated',
          payload: { threadId: thread.id, queued: cmd.queued },
        },
      },
    ],
    outbox: [],
  };
}

export function decideInterruptTurn(
  state: OrchestratorStateView,
  cmd: { threadId: string },
  deps: OrchestratorDeps,
): DecisionOutput {
  const thread = state.threads.find((t) => t.id === cmd.threadId);
  if (!thread) {
    throw new ViberError('NOT_FOUND', 'Thread not found', { threadId: cmd.threadId });
  }
  if (!['running', 'awaiting_approval', 'preparing'].includes(thread.status)) {
    throw new ViberError('INVALID_STATE', 'Thread is not running', {
      threadId: cmd.threadId,
      status: thread.status,
    });
  }
  return {
    events: [],
    outbox: [
      {
        kind: 'adapter.interrupt',
        payload: {
          threadId: thread.id,
          turnId: state.turnsByThread[thread.id]?.find((t) => t.status === 'running')?.id,
          requestedAt: deps.now(),
        },
      },
    ],
  };
}

export function decideCompleteTurn(
  state: OrchestratorStateView,
  cmd: {
    threadId: string;
    turnId: string;
    status: 'completed' | 'interrupted' | 'failed';
    usage?: Usage;
    error?: string;
    checkpointAfter?: string;
    reason?: string;
    verification?: Turn['verification'];
  },
  deps: OrchestratorDeps,
): DecisionOutput {
  const thread = state.threads.find((t) => t.id === cmd.threadId);
  if (!thread) {
    throw new ViberError('NOT_FOUND', 'Thread not found', { threadId: cmd.threadId });
  }
  const turns = state.turnsByThread[thread.id] ?? [];
  const turn = turns.find((t) => t.id === cmd.turnId);
  if (!turn) {
    throw new ViberError('NOT_FOUND', 'Turn not found', { turnId: cmd.turnId });
  }
  if (turn.status !== 'running') {
    return { events: [], outbox: [] };
  }

  const ts = deps.now();
  const completedTurn: Turn = {
    ...turn,
    status: cmd.status,
    ...(cmd.checkpointAfter ? { checkpointAfter: cmd.checkpointAfter } : {}),
    ...(cmd.usage ? { usage: cmd.usage } : {}),
    ...(cmd.error ? { error: cmd.error } : {}),
    ...(cmd.verification ? { verification: cmd.verification } : {}),
    endedAt: ts,
  };

  const events: PendingDomainEvent[] = [
    {
      streamId: thread.id,
      ts,
      body: { type: 'turn.completed', payload: completedTurn },
    },
  ];

  if (cmd.usage) {
    const cumulative = mergeUsage(thread.usage, cmd.usage);
    events.push({
      streamId: thread.id,
      ts,
      body: {
        type: 'usage.updated',
        payload: {
          threadId: thread.id,
          turnId: turn.id,
          usage: cmd.usage,
          cumulative,
        },
      },
    });
  }

  const queue = state.queuedByThread[thread.id] ?? [];
  const outbox: OutboxIntent[] = [];

  if (cmd.status === 'completed' && queue.length > 0) {
    const [nextInput, ...restQueue] = queue;
    events.push({
      streamId: thread.id,
      ts,
      body: {
        type: 'queue.updated',
        payload: { threadId: thread.id, queued: restQueue },
      },
    });
    if (nextInput) {
      const nextTurnId = deps.createId('trn');
      const nextTurnSeq = getNextTurnSeq([...turns, completedTurn]);
      const nextItemSeq = getNextItemSeq(state.itemsByThread[thread.id]);
      const nextTurn: Turn = {
        id: nextTurnId,
        threadId: thread.id,
        seq: nextTurnSeq,
        input: nextInput,
        status: 'running',
        checkpointBefore: cmd.checkpointAfter ?? 'HEAD',
        startedAt: ts,
      };
      const userItem: Item = {
        id: deps.createId('itm'),
        threadId: thread.id,
        turnId: nextTurnId,
        seq: nextItemSeq,
        status: 'completed',
        startedAt: ts,
        completedAt: ts,
        type: 'user_message',
        text: nextInput.text,
        ...attachments(nextInput),
      };
      events.push(
        { streamId: thread.id, ts, body: { type: 'turn.started', payload: nextTurn } },
        { streamId: thread.id, ts, body: { type: 'item.started', payload: userItem } },
        { streamId: thread.id, ts, body: { type: 'item.completed', payload: userItem } },
      );
      outbox.push({
        kind: 'adapter.runTurn',
        payload: { threadId: thread.id, turnId: nextTurnId, input: nextInput },
      });
      return { events, outbox };
    }
  }

  const nextThreadStatus =
    cmd.status === 'failed' ? 'error' : cmd.status === 'interrupted' ? 'interrupted' : 'idle';

  events.push({
    streamId: thread.id,
    ts,
    body: {
      type: 'thread.statusChanged',
      payload: {
        threadId: thread.id,
        status: nextThreadStatus,
        ...(cmd.reason ? { reason: cmd.reason } : {}),
      },
    },
  });

  return { events, outbox };
}

export function decideRecordItem(
  state: OrchestratorStateView,
  cmd: {
    threadId: Thread['id'];
    turnId: Turn['id'];
    itemId?: Item['id'];
    phase: 'started' | 'completed' | 'failed';
    body: ItemBody;
  },
  deps: OrchestratorDeps,
): { decision: DecisionOutput; item: Item } {
  const ts = deps.now();
  const items = state.itemsByThread[cmd.threadId] ?? [];
  const existing = cmd.itemId ? items.find((i) => i.id === cmd.itemId) : undefined;

  if (cmd.phase === 'started') {
    const itemId = cmd.itemId ?? deps.createId('itm');
    const item: Item = {
      ...cmd.body,
      id: itemId,
      threadId: cmd.threadId,
      turnId: cmd.turnId,
      seq: existing ? existing.seq : (state.nextItemSeq ?? getNextItemSeq(items)),
      status: 'started',
      startedAt: existing ? existing.startedAt : ts,
    };
    return {
      item,
      decision: {
        events: [{ streamId: cmd.threadId, ts, body: { type: 'item.started', payload: item } }],
        outbox: [],
      },
    };
  }

  const itemId = cmd.itemId ?? deps.createId('itm');
  const item: Item = {
    ...cmd.body,
    id: itemId,
    threadId: cmd.threadId,
    turnId: cmd.turnId,
    seq: existing ? existing.seq : (state.nextItemSeq ?? getNextItemSeq(items)),
    status: cmd.phase,
    startedAt: existing ? existing.startedAt : ts,
    completedAt: ts,
  };
  return {
    item,
    decision: {
      events: [{ streamId: cmd.threadId, ts, body: { type: 'item.completed', payload: item } }],
      outbox: [],
    },
  };
}

export function decideApprovalRequested(
  cmd: {
    approvalId?: ApprovalRequest['id'];
    threadId: Thread['id'];
    turnId: Turn['id'];
    request: Omit<ApprovalRequest, 'id' | 'threadId' | 'turnId'>;
  },
  deps: OrchestratorDeps,
): { decision: DecisionOutput; approval: ApprovalRequest } {
  const ts = deps.now();
  const approvalId = cmd.approvalId ?? deps.createId('apr');
  const approval: ApprovalRequest = {
    ...cmd.request,
    id: approvalId,
    threadId: cmd.threadId,
    turnId: cmd.turnId,
  };

  return {
    approval,
    decision: {
      events: [
        { streamId: cmd.threadId, ts, body: { type: 'approval.requested', payload: approval } },
        {
          streamId: cmd.threadId,
          ts,
          body: {
            type: 'thread.statusChanged',
            payload: { threadId: cmd.threadId, status: 'awaiting_approval' },
          },
        },
      ],
      outbox: [],
    },
  };
}

export function decideApprovalResolved(
  cmd: {
    approvalId: ApprovalRequest['id'];
    threadId: Thread['id'];
    turnId: Turn['id'];
    decision: ApprovalDecision;
  },
  deps: OrchestratorDeps,
): DecisionOutput {
  const ts = deps.now();
  return {
    events: [
      {
        streamId: cmd.threadId,
        ts,
        body: {
          type: 'approval.resolved',
          payload: {
            approvalId: cmd.approvalId,
            threadId: cmd.threadId,
            turnId: cmd.turnId,
            decision: cmd.decision,
          },
        },
      },
      {
        streamId: cmd.threadId,
        ts,
        body: {
          type: 'thread.statusChanged',
          payload: { threadId: cmd.threadId, status: 'running' },
        },
      },
    ],
    outbox: [],
  };
}

export function decideRecoverOnStartup(
  state: OrchestratorStateView,
  deps: OrchestratorDeps,
): DecisionOutput {
  const ts = deps.now();
  const events: PendingDomainEvent[] = [];

  for (const thread of state.threads) {
    if (
      thread.status === 'running' ||
      thread.status === 'awaiting_approval' ||
      thread.status === 'preparing'
    ) {
      for (const item of state.itemsByThread[thread.id] ?? []) {
        if (item.status === 'started')
          events.push({
            streamId: thread.id,
            ts,
            body: {
              type: 'item.completed',
              payload: { ...item, status: 'failed', completedAt: ts },
            },
          });
      }
      const turns = state.turnsByThread[thread.id] ?? [];
      for (const turn of turns) {
        if (turn.status === 'running') {
          events.push({
            streamId: thread.id,
            ts,
            body: {
              type: 'turn.completed',
              payload: {
                ...turn,
                status: 'interrupted',
                error: 'Daemon restarted during active turn',
                endedAt: ts,
              },
            },
          });
        }
      }
      events.push({
        streamId: thread.id,
        ts,
        body: {
          type: 'thread.statusChanged',
          payload: {
            threadId: thread.id,
            status: 'interrupted',
            reason: 'daemon_restarted',
          },
        },
      });
    }
  }

  return { events, outbox: [] };
}

export function decideRenameThread(
  state: OrchestratorStateView,
  cmd: { threadId: string; title: string },
  deps: OrchestratorDeps,
): DecisionOutput {
  const thread = state.threads.find((t) => t.id === cmd.threadId);
  if (!thread) {
    throw new ViberError('NOT_FOUND', 'Thread not found', { threadId: cmd.threadId });
  }
  const ts = deps.now();
  const updated: Thread = {
    ...thread,
    title: cmd.title.trim() || thread.title,
    updatedAt: ts,
  };
  return {
    events: [{ streamId: thread.id, ts, body: { type: 'thread.updated', payload: updated } }],
    outbox: [],
  };
}

export function decideConfigureThread(
  state: OrchestratorStateView,
  cmd: ThreadConfigureParams,
  deps: OrchestratorDeps,
): DecisionOutput {
  const thread = state.threads.find((t) => t.id === cmd.threadId);
  if (!thread) throw new ViberError('NOT_FOUND', 'Thread not found', { threadId: cmd.threadId });
  if (thread.archivedAt || thread.runId || (thread.role && thread.role !== 'worker'))
    throw new ViberError('INVALID_STATE', 'This task has fixed settings');
  if (cmd.team && (thread.role || thread.workspace.mode !== 'worktree'))
    throw new ViberError('INVALID_STATE', 'A team needs a task with its own worktree');
  const moved = cmd.provider !== undefined && cmd.provider !== thread.provider;
  if (moved && ['running', 'awaiting_approval', 'preparing'].includes(thread.status))
    throw new ViberError('INVALID_STATE', 'Stop the task before changing the provider');
  if (moved && (cmd.provider === 'mock' || thread.provider === 'mock'))
    throw new ViberError('POLICY_DENIED', 'Keep demo and live work separate');
  const pick = <T>(next: T | null | undefined, current: T | undefined) =>
    next === undefined ? current : (next ?? undefined);
  const ts = deps.now();
  const payload: Thread = {
    ...thread,
    ...(moved ? { provider: cmd.provider, providerSessionId: undefined } : {}),
    // Models and effort levels belong to one provider.
    model: pick(cmd.model, moved ? undefined : thread.model),
    reasoningEffort: pick(cmd.reasoningEffort, moved ? undefined : thread.reasoningEffort),
    team: pick(cmd.team, thread.team),
    policy: cmd.policy ?? thread.policy,
    network: cmd.network ?? thread.network,
    updatedAt: ts,
  };
  return {
    events: [{ streamId: thread.id, ts, body: { type: 'thread.updated', payload } }],
    outbox: [],
  };
}

export function decideSetPull(
  state: OrchestratorStateView,
  cmd: { threadId: string; pull: NonNullable<Thread['pull']> },
  deps: OrchestratorDeps,
): DecisionOutput {
  const thread = state.threads.find((t) => t.id === cmd.threadId);
  if (!thread) throw new ViberError('NOT_FOUND', 'Thread not found', { threadId: cmd.threadId });
  const ts = deps.now();
  const payload: Thread = { ...thread, pull: cmd.pull, updatedAt: ts };
  return {
    events: [{ streamId: thread.id, ts, body: { type: 'thread.updated', payload } }],
    outbox: [],
  };
}

export function decideArchiveThread(
  state: OrchestratorStateView,
  cmd: { threadId: string; archived: boolean },
  deps: OrchestratorDeps,
): DecisionOutput {
  const thread = state.threads.find((t) => t.id === cmd.threadId);
  if (!thread) {
    throw new ViberError('NOT_FOUND', 'Thread not found', { threadId: cmd.threadId });
  }
  if (
    thread.status === 'running' ||
    thread.status === 'awaiting_approval' ||
    thread.status === 'preparing'
  ) {
    throw new ViberError('INVALID_STATE', 'Cannot archive running thread', {
      threadId: thread.id,
    });
  }
  const ts = deps.now();
  const updated: Thread = {
    ...thread,
    status: cmd.archived ? 'archived' : 'idle',
    archivedAt: cmd.archived ? ts : undefined,
    updatedAt: ts,
  };
  return {
    events: [{ streamId: thread.id, ts, body: { type: 'thread.updated', payload: updated } }],
    outbox: [],
  };
}
