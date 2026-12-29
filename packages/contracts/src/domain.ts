import { z } from 'zod';
import {
  ApprovalIdSchema,
  ArtifactIdSchema,
  ItemIdSchema,
  ProjectIdSchema,
  RunIdSchema,
  ThreadIdSchema,
  TurnIdSchema,
  UploadIdSchema,
} from './ids.js';

export const SUBSCRIPTION_UNAVAILABLE = 'PROVIDER_SUBSCRIPTION_UNAVAILABLE' as const;
export const QUOTA_EXHAUSTED = 'PROVIDER_QUOTA_EXHAUSTED' as const;
export const ProviderIdSchema = z.enum(['codex', 'claude', 'acp', 'mock']);
export type ProviderId = z.infer<typeof ProviderIdSchema>;

export const PolicyModeSchema = z.enum(['read_only', 'supervised', 'auto_edits', 'auto', 'full']);
export type PolicyMode = z.infer<typeof PolicyModeSchema>;

export const NetworkModeSchema = z.enum(['off', 'on']);
export type NetworkMode = z.infer<typeof NetworkModeSchema>;

export const ThreadRoleSchema = z
  .enum(['planner', 'generator', 'evaluator', 'reviewer', 'contender', 'worker'])
  .nullable();
export type ThreadRole = z.infer<typeof ThreadRoleSchema>;

export const ThreadOriginSchema = z.enum([
  'user',
  'pipeline',
  'arena',
  'automation',
  'mcp',
  'handoff',
  'fork',
  'team',
  'verify',
  'proof',
]);
export type ThreadOrigin = z.infer<typeof ThreadOriginSchema>;

export const ThreadStatusSchema = z.enum([
  'preparing',
  'idle',
  'running',
  'awaiting_approval',
  'awaiting_review',
  'error',
  'interrupted',
  'archived',
]);
export type ThreadStatus = z.infer<typeof ThreadStatusSchema>;

export const ReasoningEffortSchema = z.enum(['low', 'medium', 'high', 'xhigh', 'max']);
export type ReasoningEffort = z.infer<typeof ReasoningEffortSchema>;

export const UsageSchema = z.object({
  inputTokens: z.number().int().nonnegative().optional(),
  outputTokens: z.number().int().nonnegative().optional(),
  cachedTokens: z.number().int().nonnegative().optional(),
  costUsd: z.number().nonnegative().optional(),
  contextPercent: z.number().min(0).max(100).optional(),
});
export type Usage = z.infer<typeof UsageSchema>;

export const ProjectSchema = z.object({
  id: ProjectIdSchema,
  name: z.string().min(1),
  rootPath: z.string().min(1),
  createdAt: z.number().int().nonnegative(),
  archivedAt: z.number().int().nonnegative().optional(),
});
export type Project = z.infer<typeof ProjectSchema>;

export const ThreadWorkspaceSchema = z.object({
  mode: z.enum(['local', 'worktree']),
  path: z.string().min(1),
  branch: z.string().min(1).optional(),
  baseRef: z.string().min(1).optional(),
  // The base also holds changes of the project folder that were not committed at the start.
  includesLocal: z.boolean().optional(),
  // The worktree exists or is planned, but its setup has not finished yet.
  setupPending: z.boolean().optional(),
});
export type ThreadWorkspace = z.infer<typeof ThreadWorkspaceSchema>;

// A model that the orchestrator of a task may start as a worker.
export const TeamMemberSchema = z.object({
  provider: ProviderIdSchema,
  model: z.string().min(1).max(150).optional(),
  reasoningEffort: ReasoningEffortSchema.optional(),
  // 'implement' writes the code while the lead plans. 'verify' only checks the work of others.
  role: z.enum(['implement', 'verify']).optional(),
  // What the person wants this model used for.
  note: z.string().trim().max(200).optional(),
});
export type TeamMember = z.infer<typeof TeamMemberSchema>;
export const TeamSchema = z.array(TeamMemberSchema).min(1).max(6);

// The pull request of a task, as GitHub last reported it.
export const PullWatchSchema = z.object({
  url: z.url(),
  number: z.number().int().positive(),
  branch: z.string().min(1),
  state: z.enum(['open', 'merged', 'closed']),
  checks: z.enum(['none', 'pending', 'passed', 'failed']),
  failing: z.array(z.string()).default([]),
  conflict: z.boolean().default(false),
  // Sends failures and review comments to the model and pushes what it changes.
  autoFix: z.boolean().default(false),
  // Fixes in a row without a green result.
  attempts: z.number().int().nonnegative().default(0),
  // The failures and comments that were already passed on.
  handled: z.array(z.string()).default([]),
  // Why the automatic fixing stopped, or what the last look at GitHub ran into.
  problem: z.string().optional(),
  // The turn that works on a fix right now.
  fixing: TurnIdSchema.optional(),
});
export type PullWatch = z.infer<typeof PullWatchSchema>;
export const ThreadSchema = z.object({
  id: ThreadIdSchema,
  projectId: ProjectIdSchema,
  parentId: ThreadIdSchema.optional(),
  runId: RunIdSchema.optional(),
  role: ThreadRoleSchema,
  origin: ThreadOriginSchema,
  title: z.string().min(1),
  provider: ProviderIdSchema,
  acpAgent: z.string().min(1).optional(),
  model: z.string().min(1).optional(),
  reasoningEffort: ReasoningEffortSchema.optional(),
  workspace: ThreadWorkspaceSchema,
  policy: PolicyModeSchema,
  network: NetworkModeSchema,
  status: ThreadStatusSchema,
  providerSessionId: z.string().min(1).optional(),
  team: TeamSchema.optional(),
  pull: PullWatchSchema.optional(),
  usage: UsageSchema,
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
  archivedAt: z.number().int().nonnegative().optional(),
});
export type Thread = z.infer<typeof ThreadSchema>;

export const AttachedFileSchema = z.object({ uploadId: UploadIdSchema, name: z.string().min(1) });
export const UserInputSchema = z.object({
  text: z.string(),
  images: z
    .array(
      z.object({
        uploadId: UploadIdSchema,
      }),
    )
    .optional(),
  // Any other file. It is copied into the task folder, where every model can open it.
  files: z.array(AttachedFileSchema).max(20).optional(),
  mentions: z
    .array(
      z.object({
        path: z.string().min(1),
      }),
    )
    .optional(),
  planOnly: z.boolean().optional(),
});
export type UserInput = z.infer<typeof UserInputSchema>;

export const TurnStatusSchema = z.enum(['running', 'completed', 'interrupted', 'failed']);
export type TurnStatus = z.infer<typeof TurnStatusSchema>;

export const TurnSchema = z.object({
  id: TurnIdSchema,
  threadId: ThreadIdSchema,
  seq: z.number().int().nonnegative(),
  input: UserInputSchema,
  status: TurnStatusSchema,
  checkpointBefore: z.string().min(1),
  checkpointAfter: z.string().min(1).optional(),
  usage: UsageSchema.optional(),
  error: z.string().optional(),
  // The result of the project's own checks, which ran before the turn ended.
  verification: z.enum(['passed', 'failed']).optional(),
  startedAt: z.number().int().nonnegative(),
  endedAt: z.number().int().nonnegative().optional(),
});
export type Turn = z.infer<typeof TurnSchema>;

export const FileChangeEntrySchema = z.object({
  path: z.string().min(1),
  kind: z.enum(['add', 'modify', 'delete', 'rename']),
  from: z.string().min(1).optional(),
});
export type FileChangeEntry = z.infer<typeof FileChangeEntrySchema>;

export const PlanStepSchema = z.object({
  text: z.string(),
  status: z.enum(['pending', 'in_progress', 'done']),
});
export type PlanStep = z.infer<typeof PlanStepSchema>;

export const ApprovalOptionSchema = z.enum([
  'allow_once',
  'allow_session',
  'allow_project',
  'deny',
]);
export type ApprovalOption = z.infer<typeof ApprovalOptionSchema>;
// What a note of the project's knowledge is about.
export const noteKinds = ['fact', 'decision', 'convention', 'pitfall', 'bug', 'command'] as const;
export const NoteKindSchema = z.enum(noteKinds);
export type NoteKind = z.infer<typeof NoteKindSchema>;
export const AnswersSchema = z.record(z.string(), z.string().max(8000));

// One run of a check on one state of the files. Viber Desktop measures it, not the model.
export const ProofRunSchema = z.object({
  exitCode: z.number().int().optional(),
  output: z.string(),
  timedOut: z.boolean().optional(),
});
export type ProofRun = z.infer<typeof ProofRunSchema>;
export const ProofCheckSchema = z.object({
  // What the work should do, or a way in which it could break.
  kind: z.enum(['promise', 'attack']),
  text: z.string().min(1),
  command: z.string().min(1),
  // Without the work and with it.
  before: ProofRunSchema,
  after: ProofRunSchema,
  // It ran in the sandbox, without a question. Then it may only run there again.
  sandboxed: z.boolean().optional(),
});
export type ProofCheck = z.infer<typeof ProofCheckSchema>;
// 'proven' fails without the work and passes with it. 'kept' passed before as well.
export const proofResult = ({ before, after }: Pick<ProofCheck, 'before' | 'after'>) =>
  after.timedOut || after.exitCode == null
    ? 'unknown'
    : after.exitCode !== 0
      ? 'broken'
      : before.timedOut || before.exitCode == null
        ? 'unknown'
        : before.exitCode === 0
          ? 'kept'
          : 'proven';

// A result as the old and the new code print it for one situation. Only the person knows which of
// two different results is right.
export const ProofValueSchema = z.object({
  text: z.string().min(1),
  command: z.string().min(1),
  before: z.string().min(1),
  after: z.string().min(1),
  sandboxed: z.boolean().optional(),
  // The result that the person called right: the old one, the new one or one they wrote.
  right: z.string().min(1).optional(),
});
export type ProofValue = z.infer<typeof ProofValueSchema>;
export const isRefused = ({ right, after }: Pick<ProofValue, 'right' | 'after'>) =>
  right !== undefined && right !== after;

// Takes the change apart: a part that can go without any check failing is not proven.
export const TeardownSchema = z.object({
  state: z.enum(['running', 'done', 'stopped']),
  parts: z.number().int().nonnegative(),
  caught: z.number().int().nonnegative(),
  // Nobody can say, because a check ran out of time or the file could not be changed.
  unclear: z.number().int().nonnegative(),
  // What was run on every part, and what could not be used because it fails on the whole work.
  commands: z.array(z.string()),
  unusable: z.array(z.string()),
  unnoticed: z.array(
    z.object({
      path: z.string().min(1),
      line: z.number().int().positive(),
      endLine: z.number().int().positive(),
      code: z.string(),
    }),
  ),
});
export type Teardown = z.infer<typeof TeardownSchema>;

export const ProofSchema = z.object({
  type: z.literal('proof'),
  // The task of the model that tests the work.
  childThreadId: ThreadIdSchema,
  // The two snapshots that are compared.
  base: z.string().min(1),
  head: z.string().min(1),
  // Lines that the work added or changed.
  lines: z.number().int().nonnegative(),
  checks: z.array(ProofCheckSchema),
  values: z.array(ProofValueSchema).optional(),
  // Promises that could not be tested.
  open: z.array(z.object({ text: z.string().min(1), reason: z.string().min(1) })),
  // The few lines a person should read.
  look: z.array(
    z.object({
      path: z.string().min(1),
      line: z.number().int().positive(),
      endLine: z.number().int().positive(),
      code: z.string(),
      why: z.string().min(1),
    }),
  ),
  teardown: TeardownSchema.optional(),
});
export type Proof = z.infer<typeof ProofSchema>;

export const ItemBodySchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('user_message'),
    text: z.string(),
    images: z.array(z.string()).optional(),
    files: z.array(z.string()).optional(),
  }),
  z.object({
    type: z.literal('agent_message'),
    text: z.string(),
  }),
  z.object({
    type: z.literal('reasoning'),
    text: z.string(),
  }),
  z.object({
    type: z.literal('command'),
    command: z.string(),
    cwd: z.string(),
    output: z.string(),
    exitCode: z.number().int().optional(),
    // It ran without internet and could write in the folder of the task only.
    sandboxed: z.boolean().optional(),
    // Viber Desktop ran it to verify the work of the model.
    check: z.boolean().optional(),
  }),
  z.object({
    type: z.literal('file_change'),
    changes: z.array(FileChangeEntrySchema),
  }),
  z.object({
    type: z.literal('tool_call'),
    server: z.string().optional(),
    tool: z.string().min(1),
    input: z.unknown(),
    output: z.unknown().optional(),
    // Pictures the tool returned, such as a screenshot. Stored like uploads.
    images: z.array(UploadIdSchema).optional(),
    readOnly: z.boolean(),
  }),
  z.object({
    type: z.literal('web_search'),
    query: z.string(),
  }),
  z.object({
    type: z.literal('plan'),
    steps: z.array(PlanStepSchema),
  }),
  z.object({
    type: z.literal('subagent'),
    description: z.string(),
    childThreadId: ThreadIdSchema.optional(),
  }),
  ProofSchema,
  z.object({
    type: z.literal('approval'),
    approvalId: ApprovalIdSchema,
    // Filled in once the person has answered.
    outcome: z
      .object({
        decision: ApprovalOptionSchema,
        summary: z.string(),
        feedback: z.string().optional(),
        answers: AnswersSchema.optional(),
      })
      .optional(),
  }),
  z.object({
    type: z.literal('artifact'),
    artifactId: ArtifactIdSchema,
  }),
  z.object({
    type: z.literal('notice'),
    level: z.enum(['info', 'warn']),
    text: z.string(),
  }),
  z.object({
    type: z.literal('error'),
    message: z.string(),
    retryable: z.boolean(),
  }),
]);
export type ItemBody = z.infer<typeof ItemBodySchema>;

export const ItemStatusSchema = z.enum(['started', 'completed', 'failed']);
export type ItemStatus = z.infer<typeof ItemStatusSchema>;

export const ItemMetaSchema = z.object({
  id: ItemIdSchema,
  threadId: ThreadIdSchema,
  turnId: TurnIdSchema,
  seq: z.number().int().nonnegative(),
  status: ItemStatusSchema,
  startedAt: z.number().int().nonnegative(),
  completedAt: z.number().int().nonnegative().optional(),
});

export const ItemSchema = ItemBodySchema.and(ItemMetaSchema);
export type Item = z.infer<typeof ItemSchema>;

export const ApprovalKindSchema = z.enum([
  'command',
  'file_write',
  'file_read',
  'network',
  'mcp_tool',
  // The agent asks the person to choose. The decision carries the answers.
  'question',
  'other',
]);
export const AgentQuestionSchema = z.object({
  question: z.string().min(1),
  header: z.string().default(''),
  multiSelect: z.boolean().default(false),
  optional: z.boolean().default(false),
  options: z.array(z.object({ label: z.string().min(1), description: z.string().default('') })),
});
export type AgentQuestion = z.infer<typeof AgentQuestionSchema>;
export type ApprovalKind = z.infer<typeof ApprovalKindSchema>;

// Why automatic mode leaves a command to the person.
export const AskReasonSchema = z.enum([
  'delete',
  'publish',
  'network',
  'system',
  'secrets',
  'unknown',
]);
export type AskReason = z.infer<typeof AskReasonSchema>;
export const ApprovalRequestSchema = z.object({
  id: ApprovalIdSchema,
  threadId: ThreadIdSchema,
  turnId: TurnIdSchema,
  kind: ApprovalKindSchema,
  summary: z.string().min(1),
  command: z.string().optional(),
  cwd: z.string().optional(),
  paths: z.array(z.string()).optional(),
  tool: z.string().optional(),
  input: z.unknown().optional(),
  options: z.array(ApprovalOptionSchema).min(1),
  // What 'allow_project' would allow from now on.
  rules: z.array(z.string()).optional(),
  reason: AskReasonSchema.optional(),
  // Once allowed, the command runs in the sandbox.
  sandboxed: z.boolean().optional(),
  providerRef: z.unknown(),
});
export type ApprovalRequest = z.infer<typeof ApprovalRequestSchema>;

export const ApprovalDecidedBySchema = z.union([
  z.literal('user'),
  z.literal('guardian'),
  z.literal('mode'),
  z.string().regex(/^rule:.+$/) as z.ZodType<`rule:${string}`>,
]);
export type ApprovalDecidedBy = z.infer<typeof ApprovalDecidedBySchema>;

export const ApprovalDecisionSchema = z.object({
  decision: ApprovalOptionSchema,
  feedback: z.string().optional(),
  answers: AnswersSchema.optional(),
  decidedBy: ApprovalDecidedBySchema,
});
export type ApprovalDecision = z.infer<typeof ApprovalDecisionSchema>;
