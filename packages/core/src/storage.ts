import type {
  ApprovalDecision,
  ApprovalRequest,
  Artifact,
  Automation,
  Checkpoint,
  Comment,
  DomainEvent,
  Item,
  Project,
  Run,
  Thread,
  ThreadStatus,
  Turn,
  Usage,
  UserInput,
} from '@viber-desktop/contracts';

export interface OutboxEntry {
  id: number;
  eventSeq: number;
  kind: string;
  payload: Record<string, unknown>;
  status: 'pending' | 'dispatched' | 'done' | 'failed';
  attempts: number;
  nextAttemptAt?: number;
  lastError?: string;
  createdAt: number;
}

export interface NewOutboxEntry {
  eventSeq: number;
  kind: string;
  payload: Record<string, unknown>;
  createdAt: number;
}

export interface CoreTx {
  getHeadSeq(): number;
  getStreamVersion(streamId: string): number;
  appendEvents(events: DomainEvent[]): void;
  enqueueOutbox(entries: NewOutboxEntry[]): OutboxEntry[];

  // Projections
  upsertProject(project: Project): void;
  archiveProject(projectId: string, archivedAt: number): void;

  upsertThread(thread: Thread): void;
  updateThreadStatus(threadId: string, status: ThreadStatus, updatedAt: number): void;
  updateThreadQueued(threadId: string, queued: UserInput[], updatedAt: number): void;
  updateThreadUsage(threadId: string, usage: Usage, updatedAt: number): void;
  updateThreadSession(threadId: string, providerSessionId: string, updatedAt: number): void;

  upsertTurn(turn: Turn): void;
  upsertItem(item: Item): void;

  insertApproval(req: ApprovalRequest, createdAt: number): void;
  resolveApproval(approvalId: string, decision: ApprovalDecision, decidedAt: number): void;

  insertCheckpoint(checkpoint: Checkpoint): void;
  insertArtifact(artifact: Artifact): void;
  upsertComment(comment: Comment): void;
  upsertRun(run: Run): void;
  upsertAutomation(automation: Automation): void;
  deleteAutomation(automationId: string): void;
}

export interface ThreadQueryFilter {
  projectId?: string;
  status?: ThreadStatus;
  includeArchived?: boolean;
}

export interface CoreStorage {
  runInTransaction<T>(fn: (tx: CoreTx) => T): T;
  getHeadSeq(): number;
  readEvents(opts: { streams?: string[] | '*'; fromSeq?: number; limit?: number }): DomainEvent[];

  getProject(projectId: string): Project | null;
  getProjectByRootPath(rootPath: string): Project | null;
  listProjects(includeArchived?: boolean): Project[];

  getThread(threadId: string): Thread | null;
  listThreads(filter?: ThreadQueryFilter): Thread[];
  getThreadQueued(threadId: string): UserInput[];
  findRunningThreadByWorkspace(workspacePath: string): Thread | null;

  getTurn(turnId: string): Turn | null;
  listTurns(threadId: string): Turn[];
  getNextTurnSeq(threadId: string): number;

  getItem(itemId: string): Item | null;
  listItems(threadId: string): Item[];
  getNextItemSeq(threadId: string): number;

  getApproval(approvalId: string): { request: ApprovalRequest; decision?: ApprovalDecision } | null;
  listPendingApprovals(threadId?: string): ApprovalRequest[];

  listPendingOutbox(nowMs: number, limit?: number): OutboxEntry[];
  claimOutbox(id: number): boolean;
  markOutboxDone(id: number): void;
  markOutboxRetry(id: number, attempts: number, nextAttemptAt: number, error: string): void;
  markOutboxFailed(id: number, attempts: number, error: string): void;
}
