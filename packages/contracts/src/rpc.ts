import { z } from 'zod';
import {
  ApprovalOptionSchema,
  NetworkModeSchema,
  PolicyModeSchema,
  ProviderIdSchema,
  ReasoningEffortSchema,
  ThreadStatusSchema,
  UserInputSchema,
} from './domain.js';
import type { RpcScope } from './entities.js';
import {
  ApprovalIdSchema,
  ArtifactIdSchema,
  AutomationIdSchema,
  CheckpointIdSchema,
  CommentIdSchema,
  ProjectIdSchema,
  RunIdSchema,
  TerminalIdSchema,
  ThreadIdSchema,
  TokenIdSchema,
  TurnIdSchema,
} from './ids.js';

export const RPC_METHOD_SCOPES = {
  hello: null,
  'events.subscribe': 'read',
  'events.unsubscribe': 'read',
  'project.list': 'read',
  'project.add': 'control',
  'project.update': 'control',
  'project.archive': 'control',
  'fs.listDirs': 'control',
  'file.search': 'read',
  'file.read': 'read',
  'provider.status': 'read',
  'provider.models': 'read',
  'thread.list': 'read',
  'thread.get': 'read',
  'thread.start': 'control',
  'thread.rename': 'control',
  'thread.archive': 'control',
  'thread.unarchive': 'control',
  'thread.fork': 'control',
  'thread.handoff': 'control',
  'thread.resume': 'control',
  'turn.start': 'control',
  'turn.steer': 'control',
  'turn.interrupt': 'control',
  'queue.update': 'control',
  'approval.respond': 'approve',
  'checkpoint.list': 'read',
  'checkpoint.create': 'control',
  'checkpoint.restore': 'control',
  'diff.get': 'read',
  'diff.revertHunk': 'control',
  'diff.revertFile': 'control',
  'comment.create': 'control',
  'comment.update': 'control',
  'comment.delete': 'control',
  'comment.list': 'read',
  'review.send': 'control',
  'review.cross': 'control',
  'git.status': 'read',
  'git.suggestCommitMessage': 'control',
  'git.commit': 'control',
  'git.push': 'control',
  'git.createPr': 'control',
  'git.mergeInto': 'control',
  'terminal.open': 'control',
  'terminal.input': 'control',
  'terminal.resize': 'control',
  'terminal.close': 'control',
  'artifact.list': 'read',
  'artifact.get': 'read',
  'memory.status': 'read',
  'memory.compile': 'control',
  'memory.import.preview': 'control',
  'memory.import.apply': 'control',
  'memory.proposals.list': 'read',
  'memory.proposals.accept': 'control',
  'memory.proposals.reject': 'control',
  'pipeline.start': 'control',
  'pipeline.control': 'control',
  'arena.start': 'control',
  'arena.pick': 'control',
  'automation.list': 'admin',
  'automation.create': 'admin',
  'automation.update': 'admin',
  'automation.delete': 'admin',
  'automation.runNow': 'admin',
  'policy.get': 'admin',
  'policy.set': 'admin',
  'policy.test': 'read',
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
  input: UserInputSchema,
});
export type ThreadStartParams = z.infer<typeof ThreadStartParamsSchema>;

export const TurnStartParamsSchema = z.object({
  threadId: ThreadIdSchema,
  input: UserInputSchema,
});

export const TurnSteerParamsSchema = z.object({
  threadId: ThreadIdSchema,
  input: UserInputSchema,
});

export const TurnInterruptParamsSchema = z.object({
  threadId: ThreadIdSchema,
});

export const QueueUpdateParamsSchema = z.object({
  threadId: ThreadIdSchema,
  queued: z.array(UserInputSchema),
});

export const ApprovalRespondParamsSchema = z.object({
  approvalId: ApprovalIdSchema,
  decision: ApprovalOptionSchema,
  feedback: z.string().optional(),
});

export const CheckpointCreateParamsSchema = z.object({
  threadId: ThreadIdSchema,
  label: z.string().optional(),
});

export const CheckpointRestoreParamsSchema = z.object({
  threadId: ThreadIdSchema,
  checkpointId: CheckpointIdSchema,
});

export const DiffGetParamsSchema = z.object({
  threadId: ThreadIdSchema,
  scope: z.enum(['turn', 'thread', 'uncommitted', 'range']),
  turnId: TurnIdSchema.optional(),
  from: z.string().optional(),
  to: z.string().optional(),
});

export const CommentCreateParamsSchema = z.object({
  threadId: ThreadIdSchema,
  targetType: z.enum(['diff', 'artifact']),
  targetRef: z.string().optional(),
  path: z.string().optional(),
  startLine: z.number().int().positive().optional(),
  endLine: z.number().int().positive().optional(),
  snippet: z.string().optional(),
  body: z.string().min(1),
});

export const CommentIdParamsSchema = z.object({
  commentId: CommentIdSchema,
});

export const TerminalOpenParamsSchema = z.object({
  threadId: ThreadIdSchema.optional(),
  cwd: z.string().optional(),
  cols: z.number().int().positive(),
  rows: z.number().int().positive(),
});

export const TerminalIdParamsSchema = z.object({
  terminalId: TerminalIdSchema,
});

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

export const TokenIdParamsSchema = z.object({
  tokenId: TokenIdSchema,
});
