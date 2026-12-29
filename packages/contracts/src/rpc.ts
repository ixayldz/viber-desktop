export const LOCAL_LAUNCH_PATH = '/api/local-launch';

import { z } from 'zod';
import {
  AnswersSchema,
  ApprovalOptionSchema,
  type FileChangeEntry,
  NetworkModeSchema,
  type NoteKind,
  PolicyModeSchema,
  ProofCheckSchema,
  ProviderIdSchema,
  ReasoningEffortSchema,
  TeamSchema,
  ThreadStatusSchema,
  UserInputSchema,
} from './domain.js';
import {
  AutomationSchema,
  CommentSeveritySchema,
  type PolicyRule,
  PolicyRuleSchema,
  type RpcScope,
} from './entities.js';
import {
  ApprovalIdSchema,
  ArtifactIdSchema,
  AutomationIdSchema,
  CheckpointIdSchema,
  CommentIdSchema,
  ItemIdSchema,
  ProjectIdSchema,
  RunIdSchema,
  TerminalIdSchema,
  ThreadIdSchema,
  TokenIdSchema,
  TurnIdSchema,
} from './ids.js';

export const RPC_METHOD_SCOPES = {
  hello: null,
  'state.snapshot': 'read',
  'events.subscribe': 'read',
  'events.unsubscribe': 'read',
  'project.list': 'read',
  'project.add': 'control',
  'project.update': 'control',
  'project.archive': 'control',
  'fs.listDirs': 'control',
  'file.search': 'read',
  'file.read': 'admin',
  'provider.status': 'read',
  'provider.models': 'read',
  'provider.commands': 'read',
  'provider.limits': 'read',
  'thread.list': 'read',
  'thread.get': 'read',
  'thread.start': 'control',
  'thread.rename': 'control',
  'thread.configure': 'control',
  'thread.archive': 'control',
  'thread.unarchive': 'control',
  'thread.fork': 'control',
  'thread.handoff': 'control',
  'thread.resume': 'control',
  'thread.resumeSetup': 'control',
  'turn.start': 'control',
  'turn.steer': 'control',
  'turn.interrupt': 'control',
  'queue.update': 'control',
  'approval.respond': 'approve',
  'checkpoint.list': 'read',
  'checkpoint.create': 'control',
  'checkpoint.restore': 'control',
  'diff.preview': 'read',
  'diff.get': 'read',
  'diff.revertHunk': 'control',
  'diff.revertFile': 'control',
  'comment.create': 'control',
  'comment.update': 'control',
  'comment.delete': 'control',
  'comment.list': 'read',
  'review.send': 'control',
  'review.cross': 'control',
  'proof.start': 'control',
  'proof.fix': 'control',
  'proof.decide': 'control',
  'proof.teardown': 'control',
  'proof.stopTeardown': 'control',
  'proof.keep': 'admin',
  'proof.kept': 'read',
  'proof.drop': 'admin',
  'mcp.list': 'read',
  'mcp.save': 'admin',
  'git.info': 'read',
  'git.init': 'control',
  'git.status': 'read',
  'git.suggestCommitMessage': 'control',
  'git.commit': 'admin',
  'git.apply': 'admin',
  'git.push': 'admin',
  'git.createPr': 'admin',
  // Automatic fixes push to the branch of the pull request.
  'pull.configure': 'admin',
  'pull.refresh': 'control',
  'git.mergeInto': 'control',
  // A terminal can do anything the person can do on this computer.
  'app.status': 'read',
  'app.start': 'admin',
  'app.stop': 'admin',
  'terminal.open': 'admin',
  'terminal.input': 'admin',
  'terminal.resize': 'admin',
  'terminal.close': 'admin',
  'artifact.list': 'read',
  'artifact.get': 'read',
  'memory.status': 'read',
  'memory.save': 'admin',
  'memory.connections': 'read',
  'memory.connect': 'admin',
  'memory.reviewNote': 'admin',
  'thread.warm': 'control',
  'thread.prepare': 'control',
  'memory.compile': 'control',
  'memory.import.preview': 'control',
  'memory.import.apply': 'control',
  'memory.proposals.list': 'read',
  'memory.proposals.accept': 'admin',
  'memory.proposals.reject': 'control',
  'pipeline.list': 'read',
  'pipeline.recommend': 'control',
  'setup.status': 'read',
  'setup.save': 'admin',
  'project.trustStatus': 'read',
  'project.trust': 'admin',
  'pipeline.start': 'control',
  'pipeline.handoff': 'control',
  'pipeline.control': 'control',
  'arena.start': 'control',
  'arena.plan': 'control',
  'arena.preview': 'admin',
  'system.health': 'read',
  'arena.diagnose': 'admin',
  'arena.integrate': 'admin',
  'arena.pick': 'control',
  'automation.list': 'admin',
  'automation.create': 'admin',
  'automation.update': 'admin',
  'automation.delete': 'admin',
  'automation.runNow': 'admin',
  'policy.get': 'admin',
  'policy.set': 'admin',
  'policy.test': 'read',
  'sandbox.status': 'read',
  'sandbox.setup': 'admin',
  'settings.get': 'admin',
  'settings.set': 'admin',
  'token.list': 'admin',
  'token.create': 'admin',
  'token.revoke': 'admin',
  'push.vapidPublicKey': 'read',
  'push.subscribe': 'read',
  'push.test': 'read',
  'worktree.usage': 'read',
  'worktree.gc': 'admin',
  'worktree.overlaps': 'read',
  'stats.query': 'read',
  'eval.start': 'admin',
  'eval.list': 'read',
  'eval.get': 'read',
} as const satisfies Record<string, RpcScope | null>;

export type RpcMethodName = keyof typeof RPC_METHOD_SCOPES;

export const JsonRpcIdSchema = z.union([z.string(), z.number().int()]);

export const JsonRpcRequestSchema = z.object({
  jsonrpc: z.literal('2.0'),
  id: JsonRpcIdSchema,
  method: z.string().min(1),
  params: z.unknown().optional(),
});
export type JsonRpcRequest = z.infer<typeof JsonRpcRequestSchema>;

export const HelloParamsSchema = z.object({
  clientName: z.string().min(1),
  protocolVersion: z.literal(1),
  token: z.string().min(1).optional(),
});
export type HelloParams = z.infer<typeof HelloParamsSchema>;

export const EventsSubscribeParamsSchema = z.object({
  streams: z.union([z.literal('*'), z.array(z.string().min(1))]),
  fromSeq: z.number().int().nonnegative().optional(),
});
export type EventsSubscribeParams = z.infer<typeof EventsSubscribeParamsSchema>;

export const ProjectAddParamsSchema = z.object({
  rootPath: z.string().min(1),
  name: z.string().min(1).optional(),
});
export type ProjectAddParams = z.infer<typeof ProjectAddParamsSchema>;

export const ProjectUpdateParamsSchema = z.object({
  projectId: ProjectIdSchema,
  name: z.string().min(1),
});

export const ProjectArchiveParamsSchema = z.object({
  projectId: ProjectIdSchema,
});

export const FsListDirsParamsSchema = z.object({
  path: z.string(),
});

export const ThreadListParamsSchema = z.object({
  projectId: ProjectIdSchema.optional(),
  status: ThreadStatusSchema.optional(),
  includeArchived: z.boolean().optional(),
});

export const ThreadGetParamsSchema = z.object({
  threadId: ThreadIdSchema,
});
// With a turn, the copy ends right before it, so that its message can be written anew.
export const ThreadForkParamsSchema = ThreadGetParamsSchema.extend({
  beforeTurnId: TurnIdSchema.optional(),
});

export const OverlapReportSchema = z.object({
  checked: z.number().int().nonnegative(),
  skipped: z.array(ThreadIdSchema),
  conflicts: z.array(z.object({ path: z.string(), threads: z.array(ThreadIdSchema) })),
  truncated: z.boolean(),
});
export type OverlapReport = z.infer<typeof OverlapReportSchema>;
export const HandoffParamsSchema = z.object({
  threadId: ThreadIdSchema,
  toProvider: ProviderIdSchema,
  toModel: z
    .string()
    .trim()
    .max(150)
    .regex(/^[a-zA-Z0-9][a-zA-Z0-9_.:/-]*$/)
    .optional(),
  summary: z.string().trim().min(1).max(8000),
});
export const MemoryRevisionSchema = z.object({
  projectId: ProjectIdSchema,
  revision: z.string().length(64),
});
// 'project' and 'conventions' go to every task. 'knowledge' grows, and a task gets what fits it.
export const MemoryDocumentSchema = z.enum(['project', 'conventions', 'knowledge']);
export type MemoryDocument = z.infer<typeof MemoryDocumentSchema>;
export interface MemorySuggestion {
  id: string;
  // The task it comes from. Suggestions of other programs have a source instead.
  threadId?: string;
  source?: string;
  text: string;
  justification?: string;
  anchor?: string;
  kind?: NoteKind;
  // The text of the note that this one corrects.
  replaces?: string;
}
export const ProposalDecisionSchema = MemoryRevisionSchema.extend({
  id: z.string().length(64),
  document: MemoryDocumentSchema.optional(),
});
// Lets a program use the notes on its own, outside Viber Desktop.
export const MemoryConnectSchema = z.object({
  provider: ProviderIdSchema,
  connect: z.boolean(),
});
export const MemorySaveSchema = MemoryRevisionSchema.extend({
  document: MemoryDocumentSchema,
  text: z.string().max(256_000),
});
export const NoteReviewSchema = MemoryRevisionSchema.extend({
  document: MemoryDocumentSchema,
  line: z.string().min(1).max(2000),
  action: z.enum(['confirm', 'remove']),
});
export const MemoryStatusSchema = z.object({
  revision: z.string().length(64),
  project: z.string(),
  conventions: z.string(),
  knowledge: z.string(),
  bytes: z.number(),
  drift: z.array(z.string()),
  pending: z.array(z.string()),
  // Notes that name the code they are about, and whether that code is still the same.
  notes: z.array(
    z.object({
      document: MemoryDocumentSchema,
      line: z.string(),
      text: z.string(),
      path: z.string(),
      symbol: z.string().optional(),
      state: z.enum(['fresh', 'changed', 'missing']),
    }),
  ),
});
export type MemoryStatus = z.infer<typeof MemoryStatusSchema>;
export const ThreadStartParamsSchema = z.object({
  projectId: ProjectIdSchema,
  provider: ProviderIdSchema,
  acpAgent: z.string().min(1).optional(),
  model: z.string().min(1).optional(),
  reasoningEffort: ReasoningEffortSchema.optional(),
  workspaceMode: z.enum(['local', 'worktree']).optional(),
  baseRef: z.string().min(1).optional(),
  policy: PolicyModeSchema.optional(),
  network: NetworkModeSchema.optional(),
  title: z.string().min(1).optional(),
  team: TeamSchema.optional(),
  input: UserInputSchema,
});
export type ThreadStartParams = z.infer<typeof ThreadStartParamsSchema>;

// The person begins to write a new task, so what it needs can get ready.
export const ThreadPrepareParamsSchema = ThreadStartParamsSchema.omit({
  input: true,
  title: true,
  baseRef: true,
}).extend({ planOnly: z.boolean().optional() });

// Applies from the next message on. Null returns to the default.
export const ThreadConfigureParamsSchema = z.object({
  threadId: ThreadIdSchema,
  // Another provider continues the same conversation with a record of what happened so far.
  provider: ProviderIdSchema.optional(),
  model: z.string().min(1).max(150).nullable().optional(),
  reasoningEffort: ReasoningEffortSchema.nullable().optional(),
  policy: PolicyModeSchema.exclude(['full']).optional(),
  network: NetworkModeSchema.optional(),
  team: TeamSchema.nullable().optional(),
});
export type ThreadConfigureParams = z.infer<typeof ThreadConfigureParamsSchema>;

// Kept in ~/.viber-desktop/settings.json.
export const FallbackScopeSchema = z.object({ projectId: ProjectIdSchema.optional() });
export const FallbackSettingsSchema = FallbackScopeSchema.extend({
  fallback: z
    .array(z.enum(['codex', 'claude', 'acp']))
    .max(3)
    .refine((ids) => new Set(ids).size === ids.length),
});
export const AppSettingsSchema = z.object({
  projectFallback: z.record(ProjectIdSchema, FallbackSettingsSchema.shape.fallback).optional(),
  // The providers that go on when the quota of one is used up, in this order. Empty means ask.
  fallback: z.array(ProviderIdSchema).max(3).default([]),
});
export type AppSettings = z.infer<typeof AppSettingsSchema>;
// 'setup' means that the person has to allow it once, 'unavailable' that it cannot work here.
export const SandboxStatusSchema = z.object({ state: z.enum(['ready', 'setup', 'unavailable']) });
export type SandboxStatus = z.infer<typeof SandboxStatusSchema>;

export const GitInitParamsSchema = z.object({ projectId: ProjectIdSchema });
export interface GitInfo {
  repository: boolean;
  hasCommits: boolean;
  branch?: string;
  remote?: string;
  // Files with changes that are not committed yet.
  changes?: number;
}

export const TurnStartParamsSchema = z.object({
  threadId: ThreadIdSchema,
  input: UserInputSchema,
});

export const TurnSteerParamsSchema = z.object({
  threadId: ThreadIdSchema,
  input: UserInputSchema,
});

export const ThreadWarmParamsSchema = z.object({
  threadId: ThreadIdSchema,
  planOnly: z.boolean().optional(),
});
export const TurnInterruptParamsSchema = z.object({
  threadId: ThreadIdSchema,
});

export const QueueUpdateParamsSchema = z.object({
  threadId: ThreadIdSchema,
  queued: z.array(UserInputSchema),
});

export const McpNameSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
export const McpServerEntrySchema = z
  .object({
    command: z.string().min(1).optional(),
    args: z.array(z.string()).optional(),
    env: z.record(z.string(), z.string()).optional(),
    url: z.url({ protocol: /^https?$/ }).optional(),
    headers: z.record(z.string(), z.string()).optional(),
    disabled: z.boolean().optional(),
  })
  .loose();
export type McpServerEntry = z.infer<typeof McpServerEntrySchema>;
// `servers` is the name used by Viber Desktop, `mcpServers` the one shared by other tools.
export const McpFileSchema = z
  .object({
    servers: z.record(McpNameSchema, McpServerEntrySchema).optional(),
    mcpServers: z.record(McpNameSchema, McpServerEntrySchema).optional(),
  })
  .loose();
export interface McpServerInfo {
  name: string;
  source: 'user' | 'project' | 'builtin';
  target: string;
  enabled: boolean;
  secrets: string[];
}
export const McpListParamsSchema = z.object({ projectId: ProjectIdSchema.optional() });
export const McpSaveParamsSchema = z.object({
  name: McpNameSchema,
  server: McpServerEntrySchema.refine(
    (s) => !(s.command && s.url),
    'Use either a command or an address',
  ).nullable(),
});
export const ApprovalRespondParamsSchema = z.object({
  approvalId: ApprovalIdSchema,
  decision: ApprovalOptionSchema,
  feedback: z.string().optional(),
  answers: AnswersSchema.optional(),
});

export const CheckpointCreateParamsSchema = z.object({
  threadId: ThreadIdSchema,
  label: z.string().optional(),
});

export const CheckpointRestoreParamsSchema = z.object({
  threadId: ThreadIdSchema,
  checkpointId: CheckpointIdSchema,
});

export const WorkspaceQuerySchema = z.object({
  projectId: ProjectIdSchema,
  threadId: ThreadIdSchema.optional(),
});
export const FileQuerySchema = WorkspaceQuerySchema.extend({ query: z.string().max(256) });
export const FileReadSchema = WorkspaceQuerySchema.extend({ path: z.string().min(1).max(1024) });
export const BranchNameSchema = z
  .string()
  .max(120)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._/-]*$/);
export const CommitSnapshotSchema = z.object({
  threadId: ThreadIdSchema,
  tree: z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/),
  head: z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/),
  message: z.string().trim().min(1).max(4000),
  branch: BranchNameSchema.optional(),
});
export const GitPushParamsSchema = z.object({
  threadId: ThreadIdSchema,
  branch: BranchNameSchema,
});
export const GitCreatePrParamsSchema = GitPushParamsSchema.extend({
  title: z.string().trim().min(1).max(250),
  body: z.string().max(20000).default(''),
});
export const PullConfigureParamsSchema = z.object({
  threadId: ThreadIdSchema,
  autoFix: z.boolean(),
});
export interface MergeResult {
  // Files that both sides changed. When there are any, nothing was changed.
  conflicts: string[];
  files: FileChangeEntry[];
}
export interface PushResult {
  branch: string;
  remote: string;
  base: string;
  web?: string;
  newPr?: string;
}
export interface PullRequestResult {
  url: string;
  // False when the GitHub CLI is missing. The address then opens the form in the browser.
  created: boolean;
}
export interface WorkspaceDiff {
  patch: string;
  truncated: boolean;
  tree?: string;
  head?: string;
}
export const DiffGetParamsSchema = z.object({
  threadId: ThreadIdSchema,
  scope: z.enum(['turn', 'thread', 'uncommitted', 'range']),
  turnId: TurnIdSchema.optional(),
  from: z.string().optional(),
  to: z.string().optional(),
});

export const RepoPathSchema = z
  .string()
  .min(1)
  .max(1024)
  .refine(
    (s) =>
      !s.includes('\\') &&
      !s.includes(':') &&
      !s.includes('\0') &&
      s.split('/').every((p) => p && p !== '.' && p !== '..'),
  );
const CommandListSchema = z
  .array(
    z
      .string()
      .trim()
      .min(1)
      .max(1000)
      .refine((s) => !/[\r\n\0]/.test(s)),
  )
  .max(10);
export const ProjectSetupSchema = z.object({
  commands: CommandListSchema,
  // Run after the model has changed files. The turn ends when they pass.
  verify: CommandListSchema,
  copy: z.array(RepoPathSchema).max(20),
});
export type ProjectSetup = z.infer<typeof ProjectSetupSchema>;
// The part of <repo>/.viber-desktop/config.jsonc that Viber Desktop applies. Other keys are kept as they are.
export const ProjectConfigSchema = z.looseObject({
  setup: CommandListSchema.optional(),
  verify: CommandListSchema.optional(),
  worktree: z.looseObject({ copy: ProjectSetupSchema.shape.copy.optional() }).optional(),
  env: z
    .looseObject({
      passthrough: z
        .array(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/))
        .max(20)
        .optional(),
    })
    .optional(),
});
export type ProjectConfig = z.infer<typeof ProjectConfigSchema>;
export const SetupSaveSchema = ProjectSetupSchema.extend({
  verify: CommandListSchema.optional(),
  projectId: ProjectIdSchema,
  revision: z.string().length(64),
});
export interface SetupStatus extends ProjectSetup {
  revision: string;
  configured: boolean;
  // Files with comments are edited by hand so that saving never drops them.
  editable: boolean;
  suggested: ProjectSetup;
}
export const SetupResumeSchema = z.object({
  threadId: ThreadIdSchema,
  skip: z.boolean().default(false),
});
// The rules of the person and of the repository that apply to one project.
export interface PolicyStatus {
  revision: string;
  // Files with comments are edited by hand so that saving never drops them.
  editable: boolean;
  personal: PolicyRule[];
  repository: PolicyRule[];
  errors: string[];
}
export const PolicySetSchema = z.object({
  projectId: ProjectIdSchema,
  revision: z.string().length(64),
  rules: z.array(PolicyRuleSchema).max(500),
});
export const PolicyTestSchema = z.object({
  projectId: ProjectIdSchema,
  command: z.string().trim().min(1).max(8000),
});
export interface PolicyTestResult {
  decision: PolicyRule['decision'];
  matches: Array<{
    id: string;
    decision: PolicyRule['decision'];
    subject: string;
    reason?: string;
  }>;
}
export interface TrustStatus {
  trusted: boolean;
  fingerprint: string;
  files: string[];
  setup: ProjectSetup & { passthrough: string[] };
  // Kept proofs run on their own after every task.
  proofs: string[];
  // Commands the repository's own rules allow without asking.
  allows: string[];
}
export const RestorePartSchema = CommitSnapshotSchema.omit({ message: true, branch: true }).extend({
  path: RepoPathSchema,
  hunk: z.number().int().nonnegative().optional(),
});
export const ReviewDraftSchema = z.object({
  threadId: ThreadIdSchema,
  commentId: CommentIdSchema,
  body: z.string().trim().min(1).max(4000).optional(),
});
export const CommentCreateParamsSchema = z.object({
  threadId: ThreadIdSchema,
  targetType: z.enum(['diff', 'artifact']),
  targetRef: z.string().optional(),
  path: z.string().optional(),
  startLine: z.number().int().positive().optional(),
  endLine: z.number().int().positive().optional(),
  snippet: z.string().max(8000).optional(),
  body: z.string().trim().min(1).max(4000),
});

export const CommentIdParamsSchema = z.object({
  commentId: CommentIdSchema,
});

// The app of a task, such as a development server. Models start it with the same tool.
export const AppStartParamsSchema = z.object({
  threadId: ThreadIdSchema,
  command: z.string().trim().min(1).max(2000),
});
export interface AppStatus {
  running: boolean;
  command?: string;
  output?: string;
  url?: string;
  exitCode?: number;
  suggested?: string;
}

export const TerminalOpenParamsSchema = z.object({
  threadId: ThreadIdSchema,
  cols: z.number().int().min(2).max(1000),
  rows: z.number().int().min(2).max(1000),
});

export const TerminalIdParamsSchema = z.object({
  terminalId: TerminalIdSchema,
});
export const TerminalInputParamsSchema = TerminalIdParamsSchema.extend({
  data: z.string().max(200000),
});
export const TerminalResizeParamsSchema = TerminalOpenParamsSchema.omit({ threadId: true }).extend({
  terminalId: TerminalIdSchema,
});
// Output goes only to the client that opened the terminal, never to the shared event stream.
export interface TerminalView {
  terminalId: z.infer<typeof TerminalIdSchema>;
  output: string;
}

export const ArtifactListParamsSchema = z.object({
  threadId: ThreadIdSchema.optional(),
  runId: RunIdSchema.optional(),
});

export const ArtifactGetParamsSchema = z.object({
  artifactId: ArtifactIdSchema,
});

export const AutomationIdParamsSchema = z.object({
  automationId: AutomationIdSchema,
});
export const AutomationCreateParamsSchema = AutomationSchema.omit({
  id: true,
  lastRunAt: true,
  nextRunAt: true,
  lastThreadId: true,
  lastError: true,
}).extend({
  name: z.string().trim().min(1).max(120),
  prompt: z.string().trim().min(1).max(20000),
  schedule: z.string().trim().min(1).max(120),
  policyMode: PolicyModeSchema.exclude(['auto', 'full']),
});
export type AutomationCreateParams = z.infer<typeof AutomationCreateParamsSchema>;
export const AutomationUpdateParamsSchema = AutomationIdParamsSchema.extend({
  enabled: z.boolean(),
});

export const TokenIdParamsSchema = z.object({
  tokenId: TokenIdSchema,
});
export const ThreadRenameParamsSchema = z.object({
  threadId: ThreadIdSchema,
  title: z.string().trim().min(1),
});
// One usage window of a subscription, such as the last 5 hours or the week.
export const UsageWindowSchema = z.object({
  minutes: z.number().positive().optional(),
  usedPercent: z.number().min(0).max(100),
  resetsAt: z.number().int().positive().optional(),
});
export type UsageWindow = z.infer<typeof UsageWindowSchema>;
export const ProviderLimitsParamsSchema = z.object({ provider: ProviderIdSchema });
export const ProviderModelsParamsSchema = z.object({
  provider: ProviderIdSchema,
  acpAgent: z.string().optional(),
});
export const ProviderCommandsParamsSchema = z.object({
  provider: ProviderIdSchema,
  projectId: ProjectIdSchema,
});
export const EventsUnsubscribeParamsSchema = z.object({ subscriptionId: z.string().min(1) });

export const TrustParamsSchema = z.object({
  projectId: ProjectIdSchema,
  fingerprint: z.string().length(64),
});
export const ProviderCapacitySchema = z.object({
  provider: ProviderIdSchema,
  installed: z.boolean(),
  authenticated: z.boolean().nullable(),
  remainingPercent: z.number().min(0).max(100).nullable(),
  active: z.number().int().nonnegative(),
});
export type ProviderCapacity = z.infer<typeof ProviderCapacitySchema>;
export const PipelineRecommendationSchema = z.object({
  providers: z.array(ProviderCapacitySchema),
  roles: z
    .object({ planner: ProviderIdSchema, generator: ProviderIdSchema, evaluator: ProviderIdSchema })
    .nullable(),
});
export type PipelineRecommendation = z.infer<typeof PipelineRecommendationSchema>;
const RoleModelSchema = z
  .string()
  .trim()
  .min(1)
  .max(150)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9_.:/-]*$/);
export const ReviewStartSchema = z.object({
  threadId: ThreadIdSchema,
  provider: ProviderIdSchema.exclude(['acp']).optional(),
  model: RoleModelSchema.optional(),
});
export type ReviewStart = z.infer<typeof ReviewStartSchema>;
export const ProofStartSchema = z.object({
  threadId: ThreadIdSchema,
  provider: ProviderIdSchema.optional(),
  model: RoleModelSchema.optional(),
});
export type ProofStart = z.infer<typeof ProofStartSchema>;
export const ProofFixSchema = z.object({ threadId: ThreadIdSchema, itemId: ItemIdSchema });
export type ProofFix = z.infer<typeof ProofFixSchema>;
export const ProofDecideSchema = ProofFixSchema.extend({
  text: z.string().min(1),
  // Null takes the decision back.
  right: z.string().trim().min(1).max(300).nullable(),
});
export type ProofDecide = z.infer<typeof ProofDecideSchema>;
// <repo>/.viber-desktop/proofs.json: behaviours that every later task is measured against.
const ProofDecisionSchema = z.object({
  version: z.number().int().positive(),
  source: z.string().min(1).max(128),
  reason: z.string().trim().max(400),
  savedAt: z.number().int().nonnegative(),
  owner: z.literal('user'),
  digest: z.string().length(64),
});
const KeptCheckSchema = ProofCheckSchema.pick({ kind: true, text: true, command: true }).extend({
  // What the command has to print. Without it the exit code alone counts.
  expect: z.string().min(1).max(1000).optional(),
  decision: ProofDecisionSchema.optional(),
  previous: z.array(ProofDecisionSchema).max(10).optional(),
});
export const KeptProofsSchema = z.object({
  version: z.literal(1),
  // One set per card, with the files its commands need.
  sets: z
    .array(
      z.object({
        id: z.string().min(1).max(100),
        title: z.string().max(200),
        files: z.record(
          z
            .string()
            .max(300)
            .regex(/^viber-proof\/(?!.*(?:^|\/)\.\.?(?:\/|$))[^\\:\0]+$/),
          z.string().max(65536),
        ),
        checks: z.array(KeptCheckSchema).min(1).max(40),
      }),
    )
    .max(200),
});
export type KeptProofs = z.infer<typeof KeptProofsSchema>;
export interface KeptStatus {
  revision: string;
  checks: Array<z.infer<typeof KeptCheckSchema> & { set: string; title: string }>;
}
export const ProofKeepSchema = ProofFixSchema.extend({
  revision: z.string().length(64).optional(),
  reason: z.string().trim().max(400).optional(),
  // The texts of the checks to keep.
  texts: z.array(z.string().min(1)).min(1).max(40),
});
export type ProofKeep = z.infer<typeof ProofKeepSchema>;
export const ProofDropSchema = z.object({
  projectId: ProjectIdSchema,
  revision: z.string().length(64),
  text: z.string().min(1),
});
export const ReviewSendSchema = z.object({
  threadId: ThreadIdSchema,
  commentIds: z
    .array(CommentIdSchema)
    .min(1)
    .max(24)
    .refine((ids) => new Set(ids).size === ids.length),
  extraText: z.string().trim().max(2000).optional(),
});
export type ReviewSend = z.infer<typeof ReviewSendSchema>;
export const ReviewOutputSchema = z.object({
  findings: z
    .array(
      z.object({
        path: z
          .string()
          .trim()
          .min(1)
          .max(300)
          .refine(
            (p) =>
              !p.startsWith('/') &&
              !p.includes(':') &&
              !p.includes('\\') &&
              !p.split('/').some((s) => !s || s === '.' || s === '..') &&
              [...p].every((c) => c.charCodeAt(0) >= 32),
          ),
        line: z.number().int().positive().max(10000000),
        severity: CommentSeveritySchema,
        body: z.string().trim().min(1).max(1800),
      }),
    )
    .max(24),
});
export const TaskSplitSchema = z.object({
  tasks: z
    .array(z.string().trim().min(1).max(2400))
    .min(2)
    .max(4)
    .refine((tasks) => new Set(tasks).size === tasks.length),
});
export const ArenaPlanSchema = z.object({
  projectId: ProjectIdSchema,
  goal: z.string().trim().min(1).max(12000),
  provider: ProviderIdSchema.exclude(['acp']),
});
export type ArenaPlan = z.infer<typeof ArenaPlanSchema>;
export const ArenaStartSchema = z
  .object({
    reservePercent: z.number().int().min(0).max(99).optional(),
    projectId: ProjectIdSchema,
    goal: z.string().trim().min(1).max(12000),
    contenders: z
      .array(z.object({ provider: ProviderIdSchema, model: RoleModelSchema.optional() }))
      .min(2)
      .max(4),
    tasks: TaskSplitSchema.shape.tasks.optional(),
  })
  .refine((p) => !p.tasks || p.tasks.length === p.contenders.length);
export type ArenaStart = z.infer<typeof ArenaStartSchema>;
export type IntegrationPreview = {
  tree: string;
  patch: string;
  truncated: boolean;
  branch: string;
};
export const ArenaPreviewSchema = z.object({ runId: RunIdSchema });
export interface SystemHealth {
  gitVersion: string | null;
  nodeVersion: string;
}
export const ArenaIntegrateSchema = ArenaPreviewSchema.extend({
  tree: z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/),
  runTests: z.boolean(),
});
export const ArenaPickSchema = z.object({ runId: RunIdSchema, threadId: ThreadIdSchema });
export const ArenaDiagnoseSchema = ArenaIntegrateSchema.pick({ runId: true, tree: true });
export type SnapshotTest = { state: 'passed' | 'failed' | 'unknown'; count?: number };
export type ArenaDiagnosis = { results: SnapshotTest[]; combinedOnly: boolean };
export const PipelineHandoffSchema = z.object({
  runId: RunIdSchema,
  threadId: ThreadIdSchema,
  provider: ProviderIdSchema.exclude(['mock']),
  model: RoleModelSchema.optional(),
});
export type PipelineHandoff = z.infer<typeof PipelineHandoffSchema>;
const BrowserStepSchema = z.object({
  button: z.string().trim().min(1).max(120).optional(),
  visibleText: z.string().trim().min(1).max(300),
});
export type BrowserStep = z.infer<typeof BrowserStepSchema>;
export const BrowserResultSchema = z.object({
  passed: z.boolean(),
  reason: z.enum([
    'passed',
    'missing',
    'button',
    'text',
    'page_error',
    'blocked',
    'asset',
    'unavailable',
  ]),
  step: z.number().int().positive().optional(),
  assets: z.number().int().nonnegative().optional(),
});
export type BrowserResult = z.infer<typeof BrowserResultSchema>;
export const BrowserCheckSchema = BrowserStepSchema.extend({
  mode: z.enum(['inline', 'static']).optional(),
  next: z.array(BrowserStepSchema).max(4).optional(),
  file: z
    .string()
    .max(180)
    .regex(/^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.html$/i),
}).refine((check) => check.mode !== 'static' || check.file.includes('/'), {
  message: 'Select an HTML entry in a dedicated output folder',
  path: ['file'],
});
export type BrowserCheck = z.infer<typeof BrowserCheckSchema>;
export const PipelineStartSchema = z.object({
  projectId: ProjectIdSchema,
  goal: z.string().trim().min(1).max(16000),
  browserCheck: BrowserCheckSchema.optional(),
  planner: ProviderIdSchema.default('claude'),
  generator: ProviderIdSchema.default('codex'),
  evaluator: ProviderIdSchema.default('claude'),
  models: z
    .object({
      planner: RoleModelSchema.optional(),
      generator: RoleModelSchema.optional(),
      evaluator: RoleModelSchema.optional(),
    })
    .optional(),
  maxIterations: z.number().int().min(1).max(3).default(3),
});
export type PipelineStart = z.infer<typeof PipelineStartSchema>;
export const PipelineControlSchema = z.object({
  runId: RunIdSchema,
  action: z.enum(['approve_spec', 'abort', 'resume']),
});
export const ApprovedSpecSchema = z
  .object({
    plan: z.string().trim().min(1).max(30000),
    criteria: z.array(z.string().trim().min(1).max(2000)).min(1).max(24),
  })
  .refine((s) => new Set(s.criteria).size === s.criteria.length);
export type ApprovedSpec = z.infer<typeof ApprovedSpecSchema>;
export const EvaluationSchema = z.object({
  criteria: z
    .array(
      z.object({
        id: z.number().int().positive(),
        result: z.enum(['pass', 'fail', 'not_tested']),
        evidence: z.string().max(4000),
      }),
    )
    .max(24),
  summary: z.string().max(8000),
});
export type Evaluation = z.infer<typeof EvaluationSchema>;
