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

export const ProviderIdSchema = z.enum(['codex', 'claude', 'acp', 'mock']);
export type ProviderId = z.infer<typeof ProviderIdSchema>;

export const PolicyModeSchema = z.enum(['read_only', 'supervised', 'auto_edits', 'auto', 'full']);
export type PolicyMode = z.infer<typeof PolicyModeSchema>;

export const NetworkModeSchema = z.enum(['off', 'on']);
export type NetworkMode = z.infer<typeof NetworkModeSchema>;

export const ThreadRoleSchema = z
  .enum(['planner', 'generator', 'evaluator', 'reviewer', 'contender'])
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

export const ReasoningEffortSchema = z.enum(['low', 'medium', 'high', 'xhigh']);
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
});
export type ThreadWorkspace = z.infer<typeof ThreadWorkspaceSchema>;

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
  usage: UsageSchema,
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
  archivedAt: z.number().int().nonnegative().optional(),
});
export type Thread = z.infer<typeof ThreadSchema>;

export const UserInputSchema = z.object({
  text: z.string(),
  images: z
    .array(
      z.object({
        uploadId: UploadIdSchema,
      }),
    )
    .optional(),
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

export const ItemBodySchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('user_message'),
    text: z.string(),
    images: z.array(z.string()).optional(),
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
  z.object({
    type: z.literal('approval'),
    approvalId: ApprovalIdSchema,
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
  'other',
]);
export type ApprovalKind = z.infer<typeof ApprovalKindSchema>;

export const ApprovalOptionSchema = z.enum(['allow_once', 'allow_session', 'deny']);
export type ApprovalOption = z.infer<typeof ApprovalOptionSchema>;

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
  decidedBy: ApprovalDecidedBySchema,
});
export type ApprovalDecision = z.infer<typeof ApprovalDecisionSchema>;
