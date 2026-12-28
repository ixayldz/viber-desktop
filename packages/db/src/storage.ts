import type {
  ApprovalDecision,
  ApprovalRequest,
  Artifact,
  Automation,
  Checkpoint,
  Comment,
  DomainEvent,
  Item,
  ItemBody,
  Project,
  Run,
  Thread,
  ThreadStatus,
  Turn,
  Usage,
  UserInput,
} from '@viber-desktop/contracts';
import { AutomationSchema } from '@viber-desktop/contracts';
import type {
  CoreStorage,
  CoreTx,
  NewOutboxEntry,
  OutboxEntry,
  ThreadQueryFilter,
} from '@viber-desktop/core';
import { applyEventProjection } from '@viber-desktop/core';
import type Database from 'better-sqlite3';
import { and, asc, desc, eq, gt, inArray, isNull, lte, or } from 'drizzle-orm';
import type { ViberDatabase } from './migrate.js';
import {
  approvalsTable,
  artifactsTable,
  automationsTable,
  checkpointsTable,
  commentsTable,
  eventsTable,
  itemsTable,
  outboxTable,
  projectsTable,
  runsTable,
  threadsTable,
  turnsTable,
} from './schema.js';

function rowToProject(row: typeof projectsTable.$inferSelect): Project {
  return {
    id: row.id as Project['id'],
    name: row.name,
    rootPath: row.rootPath,
    createdAt: row.createdAt,
    ...(row.archivedAt !== null ? { archivedAt: row.archivedAt } : {}),
  };
}

function rowToThread(row: typeof threadsTable.$inferSelect): Thread {
  return {
    id: row.id as Thread['id'],
    projectId: row.projectId as Thread['projectId'],
    ...(row.parentId ? { parentId: row.parentId as Thread['id'] } : {}),
    ...(row.runId ? { runId: row.runId as Thread['runId'] } : {}),
    role: row.role as Thread['role'],
    origin: row.origin as Thread['origin'],
    title: row.title,
    provider: row.provider as Thread['provider'],
    ...(row.acpAgent ? { acpAgent: row.acpAgent } : {}),
    ...(row.model ? { model: row.model } : {}),
    ...(row.reasoningEffort
      ? { reasoningEffort: row.reasoningEffort as Thread['reasoningEffort'] }
      : {}),
    workspace: {
      mode: row.workspaceMode as 'local' | 'worktree',
      path: row.workspacePath,
      ...(row.branch ? { branch: row.branch } : {}),
      ...(row.baseRef ? { baseRef: row.baseRef } : {}),
      ...(row.setupPending ? { setupPending: true } : {}),
      ...(row.includesLocal ? { includesLocal: true } : {}),
    },
    policy: row.policyMode as Thread['policy'],
    network: row.network as Thread['network'],
    status: row.status as Thread['status'],
    ...(row.providerSessionId ? { providerSessionId: row.providerSessionId } : {}),
    ...(row.team ? { team: JSON.parse(row.team) as Thread['team'] } : {}),
    ...(row.pull ? { pull: JSON.parse(row.pull) as Thread['pull'] } : {}),
    usage: JSON.parse(row.usage) as Usage,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    ...(row.archivedAt !== null ? { archivedAt: row.archivedAt } : {}),
  };
}

function rowToTurn(row: typeof turnsTable.$inferSelect): Turn {
  return {
    id: row.id as Turn['id'],
    threadId: row.threadId as Turn['threadId'],
    seq: row.seq,
    input: JSON.parse(row.input) as UserInput,
    status: row.status as Turn['status'],
    checkpointBefore: row.checkpointBefore ?? 'HEAD',
    ...(row.checkpointAfter ? { checkpointAfter: row.checkpointAfter } : {}),
    ...(row.usage ? { usage: JSON.parse(row.usage) as Usage } : {}),
    ...(row.error ? { error: row.error } : {}),
    ...(row.verification ? { verification: row.verification as Turn['verification'] } : {}),
    startedAt: row.startedAt,
    ...(row.endedAt !== null ? { endedAt: row.endedAt } : {}),
  };
}

function rowToItem(row: typeof itemsTable.$inferSelect): Item {
  const body = JSON.parse(row.body) as ItemBody;
  return {
    ...body,
    id: row.id as Item['id'],
    threadId: row.threadId as Item['threadId'],
    turnId: row.turnId as Item['turnId'],
    seq: row.seq,
    status: row.status as Item['status'],
    startedAt: row.startedAt,
    ...(row.completedAt !== null ? { completedAt: row.completedAt } : {}),
  };
}

function rowToEvent(row: typeof eventsTable.$inferSelect): DomainEvent {
  return {
    seq: row.seq,
    streamId: row.streamId,
    streamVersion: row.streamVersion,
    type: row.type,
    ts: row.ts,
    payload: JSON.parse(row.payload),
  } as DomainEvent;
}

function rowToOutbox(row: typeof outboxTable.$inferSelect): OutboxEntry {
  return {
    id: row.id,
    eventSeq: row.eventSeq,
    kind: row.kind,
    payload: JSON.parse(row.payload) as Record<string, unknown>,
    status: row.status as OutboxEntry['status'],
    attempts: row.attempts,
    ...(row.nextAttemptAt !== null ? { nextAttemptAt: row.nextAttemptAt } : {}),
    ...(row.lastError !== null ? { lastError: row.lastError } : {}),
    createdAt: row.createdAt,
  };
}

function stripItemMeta(item: Item): ItemBody {
  const {
    id: _id,
    threadId: _t,
    turnId: _tr,
    seq: _s,
    status: _st,
    startedAt: _sa,
    completedAt: _ca,
    ...body
  } = item;
  return body as ItemBody;
}

class SqliteCoreTx implements CoreTx {
  constructor(private readonly db: ViberDatabase) {}

  getHeadSeq(): number {
    const row = this.db
      .select({ seq: eventsTable.seq })
      .from(eventsTable)
      .orderBy(desc(eventsTable.seq))
      .limit(1)
      .get();
    return row?.seq ?? 0;
  }

  getStreamVersion(streamId: string): number {
    const row = this.db
      .select({ streamVersion: eventsTable.streamVersion })
      .from(eventsTable)
      .where(eq(eventsTable.streamId, streamId))
      .orderBy(desc(eventsTable.streamVersion))
      .limit(1)
      .get();
    return row?.streamVersion ?? 0;
  }

  appendEvents(events: DomainEvent[]): void {
    if (events.length === 0) return;
    this.db
      .insert(eventsTable)
      .values(
        events.map((ev) => ({
          seq: ev.seq,
          streamId: ev.streamId,
          streamVersion: ev.streamVersion,
          type: ev.type,
          payload: JSON.stringify(ev.payload),
          ts: ev.ts,
        })),
      )
      .run();
  }

  enqueueOutbox(entries: NewOutboxEntry[]): OutboxEntry[] {
    if (entries.length === 0) return [];
    const inserted: OutboxEntry[] = [];
    for (const entry of entries) {
      const row = this.db
        .insert(outboxTable)
        .values({
          eventSeq: entry.eventSeq,
          kind: entry.kind,
          payload: JSON.stringify(entry.payload),
          status: 'pending',
          attempts: 0,
          createdAt: entry.createdAt,
        })
        .returning()
        .get();
      if (row) {
        inserted.push(rowToOutbox(row));
      }
    }
    return inserted;
  }

  upsertProject(project: Project): void {
    this.db
      .insert(projectsTable)
      .values({
        id: project.id,
        name: project.name,
        rootPath: project.rootPath,
        createdAt: project.createdAt,
        archivedAt: project.archivedAt ?? null,
      })
      .onConflictDoUpdate({
        target: projectsTable.id,
        set: {
          name: project.name,
          rootPath: project.rootPath,
          archivedAt: project.archivedAt ?? null,
        },
      })
      .run();
  }

  archiveProject(projectId: string, archivedAt: number): void {
    this.db.update(projectsTable).set({ archivedAt }).where(eq(projectsTable.id, projectId)).run();
  }

  upsertThread(thread: Thread): void {
    this.db
      .insert(threadsTable)
      .values({
        id: thread.id,
        projectId: thread.projectId,
        parentId: thread.parentId ?? null,
        runId: thread.runId ?? null,
        role: thread.role ?? null,
        origin: thread.origin,
        title: thread.title,
        provider: thread.provider,
        acpAgent: thread.acpAgent ?? null,
        model: thread.model ?? null,
        reasoningEffort: thread.reasoningEffort ?? null,
        workspaceMode: thread.workspace.mode,
        workspacePath: thread.workspace.path,
        branch: thread.workspace.branch ?? null,
        baseRef: thread.workspace.baseRef ?? null,
        setupPending: thread.workspace.setupPending ?? false,
        includesLocal: thread.workspace.includesLocal ?? false,
        policyMode: thread.policy,
        network: thread.network,
        status: thread.status,
        providerSessionId: thread.providerSessionId ?? null,
        team: thread.team ? JSON.stringify(thread.team) : null,
        pull: thread.pull ? JSON.stringify(thread.pull) : null,
        usage: JSON.stringify(thread.usage),
        queued: '[]',
        createdAt: thread.createdAt,
        updatedAt: thread.updatedAt,
        archivedAt: thread.archivedAt ?? null,
      })
      .onConflictDoUpdate({
        target: threadsTable.id,
        set: {
          provider: thread.provider,
          baseRef: thread.workspace.baseRef ?? null,
          setupPending: thread.workspace.setupPending ?? false,
          includesLocal: thread.workspace.includesLocal ?? false,
          title: thread.title,
          model: thread.model ?? null,
          reasoningEffort: thread.reasoningEffort ?? null,
          policyMode: thread.policy,
          network: thread.network,
          status: thread.status,
          providerSessionId: thread.providerSessionId ?? null,
          team: thread.team ? JSON.stringify(thread.team) : null,
          pull: thread.pull ? JSON.stringify(thread.pull) : null,
          usage: JSON.stringify(thread.usage),
          updatedAt: thread.updatedAt,
          archivedAt: thread.archivedAt ?? null,
        },
      })
      .run();
  }

  updateThreadStatus(threadId: string, status: ThreadStatus, updatedAt: number): void {
    this.db
      .update(threadsTable)
      .set({ status, updatedAt })
      .where(eq(threadsTable.id, threadId))
      .run();
  }

  updateThreadQueued(threadId: string, queued: UserInput[], updatedAt: number): void {
    this.db
      .update(threadsTable)
      .set({ queued: JSON.stringify(queued), updatedAt })
      .where(eq(threadsTable.id, threadId))
      .run();
  }

  updateThreadUsage(threadId: string, usage: Usage, updatedAt: number): void {
    this.db
      .update(threadsTable)
      .set({ usage: JSON.stringify(usage), updatedAt })
      .where(eq(threadsTable.id, threadId))
      .run();
  }

  updateThreadSession(threadId: string, providerSessionId: string, updatedAt: number): void {
    this.db
      .update(threadsTable)
      .set({ providerSessionId, updatedAt })
      .where(eq(threadsTable.id, threadId))
      .run();
  }

  upsertTurn(turn: Turn): void {
    this.db
      .insert(turnsTable)
      .values({
        id: turn.id,
        threadId: turn.threadId,
        seq: turn.seq,
        input: JSON.stringify(turn.input),
        status: turn.status,
        checkpointBefore: turn.checkpointBefore,
        checkpointAfter: turn.checkpointAfter ?? null,
        usage: turn.usage ? JSON.stringify(turn.usage) : null,
        error: turn.error ?? null,
        verification: turn.verification ?? null,
        startedAt: turn.startedAt,
        endedAt: turn.endedAt ?? null,
      })
      .onConflictDoUpdate({
        target: turnsTable.id,
        set: {
          status: turn.status,
          checkpointAfter: turn.checkpointAfter ?? null,
          usage: turn.usage ? JSON.stringify(turn.usage) : null,
          error: turn.error ?? null,
          verification: turn.verification ?? null,
          endedAt: turn.endedAt ?? null,
        },
      })
      .run();
  }

  upsertItem(item: Item): void {
    const body = stripItemMeta(item);
    this.db
      .insert(itemsTable)
      .values({
        id: item.id,
        threadId: item.threadId,
        turnId: item.turnId,
        seq: item.seq,
        type: item.type,
        status: item.status,
        body: JSON.stringify(body),
        startedAt: item.startedAt,
        completedAt: item.completedAt ?? null,
      })
      .onConflictDoUpdate({
        target: itemsTable.id,
        set: {
          status: item.status,
          body: JSON.stringify(body),
          completedAt: item.completedAt ?? null,
        },
      })
      .run();
  }

  insertApproval(req: ApprovalRequest, createdAt: number): void {
    this.db
      .insert(approvalsTable)
      .values({
        id: req.id,
        threadId: req.threadId,
        turnId: req.turnId,
        kind: req.kind,
        request: JSON.stringify(req),
        createdAt,
      })
      .onConflictDoNothing()
      .run();
  }

  resolveApproval(approvalId: string, decision: ApprovalDecision, decidedAt: number): void {
    this.db
      .update(approvalsTable)
      .set({
        decision: JSON.stringify(decision),
        decidedBy: decision.decidedBy,
        decidedAt,
      })
      .where(eq(approvalsTable.id, approvalId))
      .run();
  }

  insertCheckpoint(checkpoint: Checkpoint): void {
    if (checkpoint.turnId && checkpoint.kind === 'before')
      this.db
        .update(turnsTable)
        .set({ checkpointBefore: checkpoint.commitSha })
        .where(eq(turnsTable.id, checkpoint.turnId))
        .run();
    this.db
      .insert(checkpointsTable)
      .values({
        id: checkpoint.id,
        threadId: checkpoint.threadId,
        turnId: checkpoint.turnId ?? null,
        kind: checkpoint.kind,
        ref: checkpoint.ref,
        commitSha: checkpoint.commitSha,
        createdAt: checkpoint.createdAt,
      })
      .onConflictDoNothing()
      .run();
  }

  insertArtifact(artifact: Artifact): void {
    this.db
      .insert(artifactsTable)
      .values({
        id: artifact.id,
        threadId: artifact.threadId ?? null,
        runId: artifact.runId ?? null,
        turnId: artifact.turnId ?? null,
        kind: artifact.kind,
        title: artifact.title,
        path: artifact.path,
        mime: artifact.mime,
        size: artifact.size,
        createdAt: artifact.createdAt,
      })
      .onConflictDoNothing()
      .run();
  }

  upsertComment(comment: Comment): void {
    this.db
      .insert(commentsTable)
      .values({
        id: comment.id,
        threadId: comment.threadId,
        targetType: comment.targetType,
        targetRef: comment.targetRef ?? null,
        path: comment.path ?? null,
        startLine: comment.startLine ?? null,
        endLine: comment.endLine ?? null,
        snippet: comment.snippet ?? null,
        body: comment.body,
        author: comment.author,
        severity: comment.severity ?? null,
        status: comment.status,
        createdAt: comment.createdAt,
      })
      .onConflictDoUpdate({
        target: commentsTable.id,
        set: {
          body: comment.body,
          status: comment.status,
          severity: comment.severity ?? null,
        },
      })
      .run();
  }

  upsertAutomation(a: Automation): void {
    const row = {
      ...a,
      threadId: a.threadId ?? null,
      acpAgent: a.acpAgent ?? null,
      model: a.model ?? null,
      network: a.network ?? null,
      enabled: a.enabled ? 1 : 0,
      lastRunAt: a.lastRunAt ?? null,
      nextRunAt: a.nextRunAt ?? null,
      lastThreadId: a.lastThreadId ?? null,
      lastError: a.lastError ?? null,
    };
    this.db
      .insert(automationsTable)
      .values(row)
      .onConflictDoUpdate({ target: automationsTable.id, set: row })
      .run();
  }
  deleteAutomation(id: string): void {
    this.db.delete(automationsTable).where(eq(automationsTable.id, id)).run();
  }

  upsertRun(run: Run): void {
    this.db
      .insert(runsTable)
      .values({
        id: run.id,
        projectId: run.projectId,
        kind: run.kind,
        state: run.state,
        config: JSON.stringify(run.config),
        data: JSON.stringify(run.data),
        createdAt: run.createdAt,
        updatedAt: run.updatedAt,
      })
      .onConflictDoUpdate({
        target: runsTable.id,
        set: {
          state: run.state,
          config: JSON.stringify(run.config),
          data: JSON.stringify(run.data),
          updatedAt: run.updatedAt,
        },
      })
      .run();
  }
}

export class SqliteCoreStorage implements CoreStorage {
  constructor(
    private readonly sqlite: Database.Database,
    private readonly db: ViberDatabase,
  ) {}

  listCheckpoints(threadId: string): Checkpoint[] {
    return this.db
      .select()
      .from(checkpointsTable)
      .where(eq(checkpointsTable.threadId, threadId))
      .orderBy(asc(checkpointsTable.createdAt))
      .all()
      .map((c) => ({
        ...c,
        id: c.id as Checkpoint['id'],
        threadId: c.threadId as Checkpoint['threadId'],
        turnId: (c.turnId ?? undefined) as Checkpoint['turnId'],
        kind: c.kind as Checkpoint['kind'],
      }));
  }
  listComments(threadId: string): Comment[] {
    return this.db
      .select()
      .from(commentsTable)
      .where(eq(commentsTable.threadId, threadId))
      .orderBy(desc(commentsTable.createdAt))
      .all()
      .map(
        (row) =>
          ({
            ...row,
            targetRef: row.targetRef ?? undefined,
            path: row.path ?? undefined,
            startLine: row.startLine ?? undefined,
            endLine: row.endLine ?? undefined,
            snippet: row.snippet ?? undefined,
            severity: row.severity ?? undefined,
          }) as Comment,
      );
  }
  listAutomations(): Automation[] {
    return this.db
      .select()
      .from(automationsTable)
      .all()
      .map((row) =>
        AutomationSchema.parse({
          ...Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null)),
          enabled: row.enabled === 1,
        }),
      );
  }
  listPipelines(kind: Run['kind'] = 'pipeline'): Run[] {
    return this.db
      .select()
      .from(runsTable)
      .where(eq(runsTable.kind, kind))
      .orderBy(desc(runsTable.updatedAt))
      .all()
      .map((r) => ({
        ...r,
        id: r.id as Run['id'],
        projectId: r.projectId as Run['projectId'],
        kind,
        data: JSON.parse(r.data),
        config: JSON.parse(r.config),
      }));
  }
  trustedFingerprint(id: string) {
    const row = this.sqlite
      .prepare(
        "SELECT payload FROM events WHERE stream_id=? AND type='project.trusted' ORDER BY seq DESC LIMIT 1",
      )
      .get(id) as { payload: string } | undefined;
    return row ? (JSON.parse(row.payload).fingerprint as string) : undefined;
  }
  rebuildProjections() {
    this.runInTransaction((tx) => {
      // Rebuild only projections covered by the current domain events. Never replay effects.
      this.sqlite.exec(
        'DELETE FROM approvals;DELETE FROM items;DELETE FROM turns;DELETE FROM threads;DELETE FROM projects;DELETE FROM runs;DELETE FROM checkpoints;DELETE FROM artifacts;DELETE FROM comments;DELETE FROM automations;',
      );
      let cursor = 0;
      while (true) {
        const batch = this.readEvents({ fromSeq: cursor, limit: 500 });
        if (!batch.length) break;
        for (const event of batch) {
          applyEventProjection(tx, event);
          cursor = event.seq;
        }
      }
    });
  }
  runInTransaction<T>(fn: (tx: CoreTx) => T): T {
    const runner = this.sqlite.transaction(() => {
      const tx = new SqliteCoreTx(this.db);
      return fn(tx);
    });
    return runner();
  }

  getHeadSeq(): number {
    const row = this.db
      .select({ seq: eventsTable.seq })
      .from(eventsTable)
      .orderBy(desc(eventsTable.seq))
      .limit(1)
      .get();
    return row?.seq ?? 0;
  }

  readEvents(opts: { streams?: string[] | '*'; fromSeq?: number; limit?: number }): DomainEvent[] {
    const conditions = [];
    if (opts.fromSeq !== undefined && opts.fromSeq > 0) {
      conditions.push(gt(eventsTable.seq, opts.fromSeq));
    }
    if (opts.streams && opts.streams !== '*') {
      if (opts.streams.length === 0) return [];
      conditions.push(inArray(eventsTable.streamId, opts.streams));
    }

    const base = this.db.select().from(eventsTable);
    const filtered = conditions.length > 0 ? base.where(and(...conditions)) : base;
    const ordered = filtered.orderBy(asc(eventsTable.seq));
    const rows = opts.limit ? ordered.limit(opts.limit).all() : ordered.all();
    return rows.map(rowToEvent);
  }

  getProject(projectId: string): Project | null {
    const row = this.db.select().from(projectsTable).where(eq(projectsTable.id, projectId)).get();
    return row ? rowToProject(row) : null;
  }

  getProjectByRootPath(rootPath: string): Project | null {
    const row = this.db
      .select()
      .from(projectsTable)
      .where(eq(projectsTable.rootPath, rootPath))
      .get();
    return row ? rowToProject(row) : null;
  }

  listProjects(includeArchived = false): Project[] {
    const query = includeArchived
      ? this.db.select().from(projectsTable)
      : this.db.select().from(projectsTable).where(isNull(projectsTable.archivedAt));
    return query.orderBy(asc(projectsTable.createdAt)).all().map(rowToProject);
  }

  getThread(threadId: string): Thread | null {
    const row = this.db.select().from(threadsTable).where(eq(threadsTable.id, threadId)).get();
    return row ? rowToThread(row) : null;
  }

  listThreads(filter: ThreadQueryFilter = {}): Thread[] {
    const conditions = [];
    if (filter.projectId) {
      conditions.push(eq(threadsTable.projectId, filter.projectId));
    }
    if (filter.status) {
      conditions.push(eq(threadsTable.status, filter.status));
    }
    if (!filter.includeArchived) {
      conditions.push(isNull(threadsTable.archivedAt));
    }
    const base = this.db.select().from(threadsTable);
    const filtered = conditions.length > 0 ? base.where(and(...conditions)) : base;
    return filtered.orderBy(desc(threadsTable.updatedAt)).all().map(rowToThread);
  }

  getThreadQueued(threadId: string): UserInput[] {
    const row = this.db
      .select({ queued: threadsTable.queued })
      .from(threadsTable)
      .where(eq(threadsTable.id, threadId))
      .get();
    return row ? (JSON.parse(row.queued) as UserInput[]) : [];
  }

  findRunningThreadByWorkspace(workspacePath: string): Thread | null {
    const row = this.db
      .select()
      .from(threadsTable)
      .where(
        and(
          eq(threadsTable.workspacePath, workspacePath),
          inArray(threadsTable.status, ['running', 'awaiting_approval', 'preparing']),
        ),
      )
      .get();
    return row ? rowToThread(row) : null;
  }

  getTurn(turnId: string): Turn | null {
    const row = this.db.select().from(turnsTable).where(eq(turnsTable.id, turnId)).get();
    return row ? rowToTurn(row) : null;
  }

  listTurns(threadId: string): Turn[] {
    return this.db
      .select()
      .from(turnsTable)
      .where(eq(turnsTable.threadId, threadId))
      .orderBy(asc(turnsTable.seq))
      .all()
      .map(rowToTurn);
  }

  getNextTurnSeq(threadId: string): number {
    const row = this.db
      .select({ seq: turnsTable.seq })
      .from(turnsTable)
      .where(eq(turnsTable.threadId, threadId))
      .orderBy(desc(turnsTable.seq))
      .limit(1)
      .get();
    return (row?.seq ?? 0) + 1;
  }

  getItem(itemId: string): Item | null {
    const row = this.db.select().from(itemsTable).where(eq(itemsTable.id, itemId)).get();
    return row ? rowToItem(row) : null;
  }

  listItems(threadId: string): Item[] {
    return this.db
      .select()
      .from(itemsTable)
      .where(eq(itemsTable.threadId, threadId))
      .orderBy(asc(itemsTable.seq))
      .all()
      .map(rowToItem);
  }

  getNextItemSeq(threadId: string): number {
    const row = this.db
      .select({ seq: itemsTable.seq })
      .from(itemsTable)
      .where(eq(itemsTable.threadId, threadId))
      .orderBy(desc(itemsTable.seq))
      .limit(1)
      .get();
    return (row?.seq ?? 0) + 1;
  }

  getApproval(
    approvalId: string,
  ): { request: ApprovalRequest; decision?: ApprovalDecision } | null {
    const row = this.db
      .select()
      .from(approvalsTable)
      .where(eq(approvalsTable.id, approvalId))
      .get();
    if (!row) return null;
    return {
      request: JSON.parse(row.request) as ApprovalRequest,
      ...(row.decision ? { decision: JSON.parse(row.decision) as ApprovalDecision } : {}),
    };
  }

  listPendingApprovals(threadId?: string): ApprovalRequest[] {
    const conditions = [isNull(approvalsTable.decidedAt)];
    if (threadId) {
      conditions.push(eq(approvalsTable.threadId, threadId));
    }
    return this.db
      .select()
      .from(approvalsTable)
      .where(and(...conditions))
      .orderBy(asc(approvalsTable.createdAt))
      .all()
      .map((row) => JSON.parse(row.request) as ApprovalRequest);
  }

  listPendingOutbox(nowMs: number, limit = 20): OutboxEntry[] {
    return this.db
      .select()
      .from(outboxTable)
      .where(
        and(
          eq(outboxTable.status, 'pending'),
          or(isNull(outboxTable.nextAttemptAt), lte(outboxTable.nextAttemptAt, nowMs)),
        ),
      )
      .orderBy(asc(outboxTable.id))
      .limit(limit)
      .all()
      .map(rowToOutbox);
  }

  claimOutbox(id: number): boolean {
    return (
      this.sqlite
        .prepare("UPDATE outbox SET status='dispatched' WHERE id=? AND status='pending'")
        .run(id).changes === 1
    );
  }
  expireAdapterJobs() {
    this.sqlite
      .prepare(
        "UPDATE outbox SET status='failed',last_error='interrupted on restart' WHERE status IN ('pending','dispatched') AND (kind LIKE 'adapter.%' OR kind='workspace.prepareAndRun')",
      )
      .run();
    this.sqlite.prepare("UPDATE outbox SET status='pending' WHERE status='dispatched'").run();
  }
  markOutboxDone(id: number): void {
    this.db
      .update(outboxTable)
      .set({ status: 'done', lastError: null })
      .where(eq(outboxTable.id, id))
      .run();
  }

  markOutboxRetry(id: number, attempts: number, nextAttemptAt: number, error: string): void {
    this.db
      .update(outboxTable)
      .set({ status: 'pending', attempts, nextAttemptAt, lastError: error })
      .where(eq(outboxTable.id, id))
      .run();
  }

  markOutboxFailed(id: number, attempts: number, error: string): void {
    this.db
      .update(outboxTable)
      .set({ status: 'failed', attempts, lastError: error })
      .where(eq(outboxTable.id, id))
      .run();
  }
}
