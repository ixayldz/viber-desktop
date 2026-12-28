import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

export const eventsTable = sqliteTable(
  'events',
  {
    seq: integer('seq').primaryKey({ autoIncrement: true }),
    streamId: text('stream_id').notNull(),
    streamVersion: integer('stream_version').notNull(),
    type: text('type').notNull(),
    payload: text('payload').notNull(),
    ts: integer('ts').notNull(),
  },
  (table) => [uniqueIndex('events_stream_version_uq').on(table.streamId, table.streamVersion)],
);

export const outboxTable = sqliteTable('outbox', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  eventSeq: integer('event_seq').notNull(),
  kind: text('kind').notNull(),
  payload: text('payload').notNull(),
  status: text('status').notNull().default('pending'),
  attempts: integer('attempts').notNull().default(0),
  nextAttemptAt: integer('next_attempt_at'),
  lastError: text('last_error'),
  createdAt: integer('created_at').notNull(),
});

export const projectsTable = sqliteTable('projects', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  rootPath: text('root_path').notNull().unique(),
  createdAt: integer('created_at').notNull(),
  archivedAt: integer('archived_at'),
});

export const threadsTable = sqliteTable('threads', {
  id: text('id').primaryKey(),
  projectId: text('project_id').notNull(),
  parentId: text('parent_id'),
  runId: text('run_id'),
  role: text('role'),
  origin: text('origin').notNull(),
  title: text('title').notNull(),
  provider: text('provider').notNull(),
  acpAgent: text('acp_agent'),
  model: text('model'),
  reasoningEffort: text('reasoning_effort'),
  workspaceMode: text('workspace_mode').notNull(),
  workspacePath: text('workspace_path').notNull(),
  branch: text('branch'),
  baseRef: text('base_ref'),
  setupPending: integer('setup_pending', { mode: 'boolean' }).notNull().default(false),
  includesLocal: integer('includes_local', { mode: 'boolean' }).notNull().default(false),
  policyMode: text('policy_mode').notNull(),
  network: text('network').notNull(),
  status: text('status').notNull(),
  providerSessionId: text('provider_session_id'),
  team: text('team'),
  pull: text('pull'),
  usage: text('usage').notNull().default('{}'),
  queued: text('queued').notNull().default('[]'),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
  archivedAt: integer('archived_at'),
});

export const turnsTable = sqliteTable(
  'turns',
  {
    id: text('id').primaryKey(),
    threadId: text('thread_id').notNull(),
    seq: integer('seq').notNull(),
    input: text('input').notNull(),
    status: text('status').notNull(),
    checkpointBefore: text('checkpoint_before'),
    checkpointAfter: text('checkpoint_after'),
    usage: text('usage'),
    error: text('error'),
    verification: text('verification'),
    startedAt: integer('started_at').notNull(),
    endedAt: integer('ended_at'),
  },
  (table) => [uniqueIndex('turns_thread_seq_uq').on(table.threadId, table.seq)],
);

export const itemsTable = sqliteTable(
  'items',
  {
    id: text('id').primaryKey(),
    threadId: text('thread_id').notNull(),
    turnId: text('turn_id').notNull(),
    seq: integer('seq').notNull(),
    type: text('type').notNull(),
    status: text('status').notNull(),
    body: text('body').notNull(),
    startedAt: integer('started_at').notNull(),
    completedAt: integer('completed_at'),
  },
  (table) => [index('items_thread').on(table.threadId, table.seq)],
);

export const approvalsTable = sqliteTable('approvals', {
  id: text('id').primaryKey(),
  threadId: text('thread_id').notNull(),
  turnId: text('turn_id').notNull(),
  kind: text('kind').notNull(),
  request: text('request').notNull(),
  decision: text('decision'),
  decidedBy: text('decided_by'),
  createdAt: integer('created_at').notNull(),
  decidedAt: integer('decided_at'),
});

export const checkpointsTable = sqliteTable('checkpoints', {
  id: text('id').primaryKey(),
  threadId: text('thread_id').notNull(),
  turnId: text('turn_id'),
  kind: text('kind').notNull(),
  ref: text('ref').notNull(),
  commitSha: text('commit_sha').notNull(),
  createdAt: integer('created_at').notNull(),
});

export const artifactsTable = sqliteTable('artifacts', {
  id: text('id').primaryKey(),
  threadId: text('thread_id'),
  runId: text('run_id'),
  turnId: text('turn_id'),
  kind: text('kind').notNull(),
  title: text('title').notNull(),
  path: text('path').notNull(),
  mime: text('mime').notNull(),
  size: integer('size').notNull(),
  createdAt: integer('created_at').notNull(),
});

export const commentsTable = sqliteTable('comments', {
  id: text('id').primaryKey(),
  threadId: text('thread_id').notNull(),
  targetType: text('target_type').notNull(),
  targetRef: text('target_ref'),
  path: text('path'),
  startLine: integer('start_line'),
  endLine: integer('end_line'),
  snippet: text('snippet'),
  body: text('body').notNull(),
  author: text('author').notNull(),
  severity: text('severity'),
  status: text('status').notNull(),
  createdAt: integer('created_at').notNull(),
});

export const runsTable = sqliteTable('runs', {
  id: text('id').primaryKey(),
  projectId: text('project_id').notNull(),
  kind: text('kind').notNull(),
  state: text('state').notNull(),
  config: text('config').notNull(),
  data: text('data').notNull(),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

export const automationsTable = sqliteTable('automations', {
  id: text('id').primaryKey(),
  projectId: text('project_id').notNull(),
  name: text('name').notNull(),
  schedule: text('schedule').notNull(),
  timezone: text('timezone').notNull(),
  kind: text('kind').notNull(),
  threadId: text('thread_id'),
  provider: text('provider').notNull(),
  acpAgent: text('acp_agent'),
  model: text('model'),
  policyMode: text('policy_mode').notNull(),
  prompt: text('prompt').notNull(),
  catchUpHours: integer('catch_up_hours').notNull().default(12),
  enabled: integer('enabled').notNull().default(1),
  network: text('network'),
  lastRunAt: integer('last_run_at'),
  nextRunAt: integer('next_run_at'),
  lastThreadId: text('last_thread_id'),
  lastError: text('last_error'),
});

export const automationRunsTable = sqliteTable('automation_runs', {
  id: text('id').primaryKey(),
  automationId: text('automation_id').notNull(),
  threadId: text('thread_id'),
  status: text('status').notNull(),
  startedAt: integer('started_at').notNull(),
  endedAt: integer('ended_at'),
  noop: integer('noop'),
});

export const tokensTable = sqliteTable('tokens', {
  id: text('id').primaryKey(),
  hash: text('hash').notNull(),
  label: text('label').notNull(),
  scopes: text('scopes').notNull(),
  createdAt: integer('created_at').notNull(),
  lastUsedAt: integer('last_used_at'),
  revokedAt: integer('revoked_at'),
});

export const pushSubscriptionsTable = sqliteTable('push_subscriptions', {
  id: text('id').primaryKey(),
  tokenId: text('token_id').notNull(),
  endpoint: text('endpoint').notNull().unique(),
  keys: text('keys').notNull(),
  createdAt: integer('created_at').notNull(),
});

export const evalResultsTable = sqliteTable('eval_results', {
  id: text('id').primaryKey(),
  runId: text('run_id').notNull(),
  taskId: text('task_id').notNull(),
  provider: text('provider').notNull(),
  model: text('model'),
  attempt: integer('attempt').notNull(),
  success: integer('success').notNull(),
  durationMs: integer('duration_ms'),
  usage: text('usage'),
  threadId: text('thread_id'),
  createdAt: integer('created_at').notNull(),
});
