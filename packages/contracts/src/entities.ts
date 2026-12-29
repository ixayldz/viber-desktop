import { z } from 'zod';
import {
  NetworkModeSchema,
  PolicyModeSchema,
  ProviderIdSchema,
  ReasoningEffortSchema,
} from './domain.js';
import {
  ArtifactIdSchema,
  AutomationIdSchema,
  CheckpointIdSchema,
  CommentIdSchema,
  ProjectIdSchema,
  RunIdSchema,
  ThreadIdSchema,
  TokenIdSchema,
  TurnIdSchema,
} from './ids.js';

export const CheckpointKindSchema = z.enum(['before', 'after', 'manual', 'pre_restore']);
export type CheckpointKind = z.infer<typeof CheckpointKindSchema>;

export const CheckpointSchema = z.object({
  id: CheckpointIdSchema,
  threadId: ThreadIdSchema,
  turnId: TurnIdSchema.optional(),
  kind: CheckpointKindSchema,
  ref: z.string().min(1),
  commitSha: z.string().min(7),
  createdAt: z.number().int().nonnegative(),
});
export type Checkpoint = z.infer<typeof CheckpointSchema>;

export const DiffHunkSchema = z.object({
  header: z.string(),
  oldStart: z.number().int().nonnegative(),
  oldLines: z.number().int().nonnegative(),
  newStart: z.number().int().nonnegative(),
  newLines: z.number().int().nonnegative(),
  lines: z.array(z.string()),
});
export type DiffHunk = z.infer<typeof DiffHunkSchema>;

export const DiffFileSchema = z.object({
  path: z.string().min(1),
  oldPath: z.string().min(1).optional(),
  status: z.enum(['added', 'modified', 'deleted', 'renamed']),
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  binary: z.boolean(),
  hunks: z.array(DiffHunkSchema),
});
export type DiffFile = z.infer<typeof DiffFileSchema>;

export const ArtifactKindSchema = z.enum([
  'plan',
  'spec',
  'features',
  'contract',
  'eval',
  'walkthrough',
  'screenshot',
  'report',
  'handoff',
  'other',
]);
export type ArtifactKind = z.infer<typeof ArtifactKindSchema>;

export const ArtifactSchema = z.object({
  id: ArtifactIdSchema,
  threadId: ThreadIdSchema.optional(),
  runId: RunIdSchema.optional(),
  turnId: TurnIdSchema.optional(),
  kind: ArtifactKindSchema,
  title: z.string().min(1),
  path: z.string().min(1),
  mime: z.string().min(1),
  size: z.number().int().nonnegative(),
  createdAt: z.number().int().nonnegative(),
});
export type Artifact = z.infer<typeof ArtifactSchema>;

export const CommentSeveritySchema = z.enum(['blocker', 'major', 'minor', 'nit']);
export type CommentSeverity = z.infer<typeof CommentSeveritySchema>;

export const CommentStatusSchema = z.enum(['draft', 'sent', 'resolved', 'dismissed']);
export type CommentStatus = z.infer<typeof CommentStatusSchema>;

export const CommentSchema = z.object({
  id: CommentIdSchema,
  threadId: ThreadIdSchema,
  targetType: z.enum(['diff', 'artifact']),
  targetRef: z.string().optional(),
  path: z.string().optional(),
  startLine: z.number().int().positive().optional(),
  endLine: z.number().int().positive().optional(),
  snippet: z.string().optional(),
  body: z.string().min(1),
  author: z.union([
    z.literal('user'),
    z.string().regex(/^reviewer:.+$/) as z.ZodType<`reviewer:${string}`>,
  ]),
  severity: CommentSeveritySchema.optional(),
  status: CommentStatusSchema,
  createdAt: z.number().int().nonnegative(),
});
export type Comment = z.infer<typeof CommentSchema>;

export const RunKindSchema = z.enum(['pipeline', 'arena', 'eval']);
export type RunKind = z.infer<typeof RunKindSchema>;

export const RunSchema = z.object({
  id: RunIdSchema,
  projectId: ProjectIdSchema,
  kind: RunKindSchema,
  state: z.string().min(1),
  config: z.record(z.string(), z.unknown()),
  data: z.record(z.string(), z.unknown()),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
});
export type Run = z.infer<typeof RunSchema>;

export const AutomationSchema = z.object({
  id: AutomationIdSchema,
  projectId: ProjectIdSchema,
  name: z.string().min(1),
  schedule: z.string().min(1),
  timezone: z.string().min(1),
  kind: z.enum(['new_thread', 'thread_wakeup']),
  threadId: ThreadIdSchema.optional(),
  provider: ProviderIdSchema,
  acpAgent: z.string().optional(),
  model: z.string().optional(),
  policyMode: PolicyModeSchema,
  prompt: z.string().min(1),
  catchUpHours: z.number().int().nonnegative().default(12),
  enabled: z.boolean().default(true),
  network: NetworkModeSchema.optional(),
  lastRunAt: z.number().int().nonnegative().optional(),
  nextRunAt: z.number().int().nonnegative().optional(),
  lastThreadId: ThreadIdSchema.optional(),
  lastError: z.string().optional(),
});
export type Automation = z.infer<typeof AutomationSchema>;

export const AdapterCapabilitiesSchema = z.object({
  steer: z.boolean(),
  interrupt: z.boolean(),
  resume: z.boolean(),
  images: z.boolean(),
  reasoningEffort: z.boolean(),
  planMode: z.boolean(),
  nativeSubagents: z.boolean(),
  enforcesNetworkOff: z.boolean(),
  enforcesSandbox: z.boolean(),
  canInterceptAllTools: z.boolean(),
  // The answer to a permission request may change the command, for example to run it in a sandbox.
  rewritesCommands: z.boolean().optional(),
});
export type AdapterCapabilities = z.infer<typeof AdapterCapabilitiesSchema>;

export const ModelInfoSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  provider: ProviderIdSchema,
  acpAgent: z.string().optional(),
  supportsReasoningEffort: z.boolean().optional(),
  efforts: z.array(ReasoningEffortSchema).optional(),
  description: z.string().optional(),
});
export type ModelInfo = z.infer<typeof ModelInfoSchema>;

// A skill or a saved prompt of the provider. Written as `/name` at the start of a message.
export const ProviderCommandSchema = z.object({
  name: z.string().min(1),
  description: z.string().optional(),
  hint: z.string().optional(),
});
export type ProviderCommand = z.infer<typeof ProviderCommandSchema>;
export const COMMAND_TEXT = /^\/([\w:.-]+)(?=\s|$)/;

// Trusted build-time metadata, never supplied by RPC or project configuration.
export const DesktopProviderSchema = z.object({
  id: ProviderIdSchema.exclude(['mock']),
  label: z.string().min(1),
  login: z.array(z.string().regex(/^[a-z0-9-]+$/)).nonempty(),
  install: z.string().url().startsWith('https://'),
  directories: z.array(z.string()),
});
export const PilotLogSchema = z.object({
  since: z.number().int().nonnegative(),
  cursor: z.number().int().nonnegative(),
  samples: z
    .array(
      z.object({
        provider: z.enum(['acp', 'claude', 'codex', 'mock']),
        durationMs: z.number().nonnegative(),
        result: z.enum(['completed', 'failed', 'interrupted']),
        verified: z.boolean(),
      }),
    )
    .max(500),
});
export type PilotLog = z.infer<typeof PilotLogSchema>;
export const ProviderStatusEntrySchema = z.object({
  provider: ProviderIdSchema,
  installed: z.boolean(),
  version: z.string().optional(),
  authenticated: z.boolean().nullable(),
  hint: z.string().optional(),
  capabilities: AdapterCapabilitiesSchema,
});
export type ProviderStatusEntry = z.infer<typeof ProviderStatusEntrySchema>;

export const RpcScopeSchema = z.enum(['read', 'control', 'approve', 'admin']);
export type RpcScope = z.infer<typeof RpcScopeSchema>;

export const TokenRecordSchema = z.object({
  id: TokenIdSchema,
  label: z.string().min(1),
  scopes: z.array(RpcScopeSchema).min(1),
  createdAt: z.number().int().nonnegative(),
  lastUsedAt: z.number().int().nonnegative().optional(),
  revokedAt: z.number().int().nonnegative().optional(),
});
export type TokenRecord = z.infer<typeof TokenRecordSchema>;

const ruleKinds = ['command', 'file_read', 'file_write', 'network', 'mcp_tool'];
export const PolicyRuleSchema = z.object({
  id: z.string().min(1).max(80),
  // One kind, or several joined with |.
  kind: z.string().refine((s) => s.split('|').every((k) => ruleKinds.includes(k)), 'Unknown kind'),
  match: z
    .string()
    .max(4000)
    .regex(/^(?:glob|regex|exact):[\s\S]+$/),
  decision: z.enum(['allow', 'ask', 'deny']),
  reason: z.string().max(500).optional(),
  // Only in the person's own file: the project folder the rule is for. Without it, every project.
  project: z.string().optional(),
});
export const PolicyFileSchema = z.object({
  rules: z.array(PolicyRuleSchema).max(1000).default([]),
});
export type PolicyRule = z.infer<typeof PolicyRuleSchema>;

export const FeatureSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  description: z.string().min(1),
  acceptance: z.array(z.string().min(1)).min(1),
  sprint: z.number().int().positive(),
  status: z.enum(['todo', 'in_progress', 'done', 'failed']),
});
export type Feature = z.infer<typeof FeatureSchema>;

export const SprintEvalSchema = z.object({
  sprint: z.number().int().positive(),
  verdict: z.enum(['pass', 'fail']),
  criteria: z.array(
    z.object({
      featureId: z.string().min(1),
      text: z.string().min(1),
      result: z.enum(['pass', 'fail', 'not_tested']),
      evidence: z.string(),
      screenshots: z.array(z.string()).optional(),
    }),
  ),
  bugs: z.array(
    z.object({
      severity: z.enum(['blocker', 'major', 'minor']),
      description: z.string(),
      repro: z.string(),
      location: z.string().optional(),
    }),
  ),
  checks: z.array(
    z.object({
      command: z.string(),
      exitCode: z.number().int(),
    }),
  ),
  summary: z.string(),
});
export type SprintEval = z.infer<typeof SprintEvalSchema>;

export const ContractReviewSchema = z.object({
  approved: z.boolean(),
  changes: z.array(z.string()),
});
export type ContractReview = z.infer<typeof ContractReviewSchema>;

export const ReviewerFindingSchema = z.object({
  path: z.string().min(1),
  line: z.number().int().positive(),
  endLine: z.number().int().positive().optional(),
  severity: CommentSeveritySchema,
  title: z.string().min(1),
  body: z.string().min(1),
  suggestion: z.string().optional(),
});
export type ReviewerFinding = z.infer<typeof ReviewerFindingSchema>;

export const ReviewerFindingsOutputSchema = z.object({
  findings: z.array(ReviewerFindingSchema),
});
export type ReviewerFindingsOutput = z.infer<typeof ReviewerFindingsOutputSchema>;
