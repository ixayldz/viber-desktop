import { z } from 'zod';
import {
  ApprovalDecisionSchema,
  ApprovalRequestSchema,
  ItemSchema,
  NoteKindSchema,
  ProjectSchema,
  ThreadSchema,
  ThreadStatusSchema,
  TurnSchema,
  UsageSchema,
  UserInputSchema,
} from './domain.js';
import {
  ArtifactSchema,
  AutomationSchema,
  CheckpointSchema,
  CommentSchema,
  RunSchema,
} from './entities.js';
import {
  ApprovalIdSchema,
  ItemIdSchema,
  ProjectIdSchema,
  TerminalIdSchema,
  ThreadIdSchema,
  TurnIdSchema,
} from './ids.js';

export const PERSISTENT_EVENT_TYPES = [
  'project.added',
  'project.updated',
  'project.trusted',
  'project.archived',
  'thread.created',
  'thread.updated',
  'thread.sessionBound',
  'thread.statusChanged',
  'turn.started',
  'turn.completed',
  'item.started',
  'item.completed',
  'approval.requested',
  'approval.resolved',
  'usage.updated',
  'checkpoint.created',
  'checkpoint.restored',
  'artifact.created',
  'comment.created',
  'comment.updated',
  'queue.updated',
  'run.updated',
  'automation.fired',
  'automation.updated',
  'automation.deleted',
  'memory.compiled',
  'memory.drift',
  'memory.proposalResolved',
  'memory.proposal',
  'system.notice',
] as const;

export const EPHEMERAL_EVENT_TYPES = [
  'item.delta',
  'item.snapshot',
  'diff.updated',
  'usage.updated',
  'terminal.data',
  'terminal.exit',
] as const;

const EventBaseSchema = z.object({
  seq: z.number().int().nonnegative(),
  streamId: z.string().min(1),
  streamVersion: z.number().int().nonnegative(),
  ts: z.number().int().nonnegative(),
});

export const DomainEventBodySchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('project.added'), payload: ProjectSchema }),
  z.object({
    type: z.literal('project.trusted'),
    payload: z.object({ projectId: ProjectIdSchema, fingerprint: z.string().length(64) }),
  }),
  z.object({ type: z.literal('project.updated'), payload: ProjectSchema }),
  z.object({
    type: z.literal('project.archived'),
    payload: z.object({ projectId: ProjectIdSchema, archivedAt: z.number().int().nonnegative() }),
  }),
  z.object({ type: z.literal('thread.created'), payload: ThreadSchema }),
  z.object({
    type: z.literal('thread.sessionBound'),
    payload: z.object({ threadId: ThreadIdSchema, providerSessionId: z.string().min(1) }),
  }),
  z.object({ type: z.literal('thread.updated'), payload: ThreadSchema }),
  z.object({
    type: z.literal('thread.statusChanged'),
    payload: z.object({
      threadId: ThreadIdSchema,
      status: ThreadStatusSchema,
      reason: z.string().optional(),
    }),
  }),
  z.object({ type: z.literal('turn.started'), payload: TurnSchema }),
  z.object({ type: z.literal('turn.completed'), payload: TurnSchema }),
  z.object({ type: z.literal('item.started'), payload: ItemSchema }),
  z.object({ type: z.literal('item.completed'), payload: ItemSchema }),
  z.object({
    type: z.literal('item.delta'),
    payload: z.object({
      threadId: ThreadIdSchema,
      turnId: TurnIdSchema,
      itemId: ItemIdSchema,
      field: z.enum(['text', 'output']),
      append: z.string(),
    }),
  }),
  z.object({
    type: z.literal('item.snapshot'),
    payload: z.object({
      item: ItemSchema,
    }),
  }),
  z.object({
    type: z.literal('diff.updated'),
    payload: z.object({
      threadId: ThreadIdSchema,
      turnId: TurnIdSchema,
      stats: z.object({
        files: z.number().int().nonnegative(),
        additions: z.number().int().nonnegative(),
        deletions: z.number().int().nonnegative(),
      }),
    }),
  }),
  z.object({ type: z.literal('approval.requested'), payload: ApprovalRequestSchema }),
  z.object({
    type: z.literal('approval.resolved'),
    payload: z.object({
      approvalId: ApprovalIdSchema,
      threadId: ThreadIdSchema,
      turnId: TurnIdSchema,
      decision: ApprovalDecisionSchema,
    }),
  }),
  z.object({
    type: z.literal('usage.updated'),
    payload: z.object({
      threadId: ThreadIdSchema,
      turnId: TurnIdSchema.optional(),
      usage: UsageSchema,
      cumulative: UsageSchema,
    }),
  }),
  z.object({ type: z.literal('checkpoint.created'), payload: CheckpointSchema }),
  z.object({
    type: z.literal('checkpoint.restored'),
    payload: z.object({
      threadId: ThreadIdSchema,
      targetCheckpointId: z.string(),
      preRestoreCheckpointId: z.string(),
    }),
  }),
  z.object({ type: z.literal('artifact.created'), payload: ArtifactSchema }),
  z.object({ type: z.literal('comment.created'), payload: CommentSchema }),
  z.object({ type: z.literal('comment.updated'), payload: CommentSchema }),
  z.object({
    type: z.literal('queue.updated'),
    payload: z.object({
      threadId: ThreadIdSchema,
      queued: z.array(UserInputSchema),
    }),
  }),
  z.object({ type: z.literal('run.updated'), payload: RunSchema }),
  z.object({
    type: z.literal('automation.fired'),
    payload: z.object({
      automationId: AutomationIdPayloadSchema(),
      threadId: ThreadIdSchema.optional(),
      startedAt: z.number().int().nonnegative(),
    }),
  }),
  z.object({ type: z.literal('automation.updated'), payload: AutomationSchema }),
  z.object({
    type: z.literal('automation.deleted'),
    payload: z.object({ automationId: AutomationIdPayloadSchema() }),
  }),
  z.object({
    type: z.literal('memory.compiled'),
    payload: z.object({
      projectId: ProjectIdSchema,
      files: z.array(z.string()),
      warnings: z.array(z.string()),
    }),
  }),
  z.object({
    type: z.literal('memory.drift'),
    payload: z.object({
      projectId: ProjectIdSchema,
      files: z.array(z.string()),
    }),
  }),
  z.object({
    type: z.literal('memory.proposalResolved'),
    payload: z.object({
      projectId: ProjectIdSchema,
      id: z.string().length(64),
      decision: z.enum(['accepted', 'rejected']),
      document: z.enum(['project', 'conventions', 'knowledge']).optional(),
    }),
  }),
  z.object({
    type: z.literal('memory.proposal'),
    payload: z.object({
      projectId: ProjectIdSchema,
      threadId: ThreadIdSchema.optional(),
      // The program outside Viber Desktop that sent it.
      source: z.string().optional(),
      proposals: z.array(
        z.object({
          id: z.string().min(1),
          text: z.string().min(1),
          justification: z.string().optional(),
          kind: NoteKindSchema.optional(),
          replaces: z.string().optional(),
          // The code the note is about: "path" or "path#symbol".
          anchor: z.string().max(300).optional(),
        }),
      ),
    }),
  }),
  z.object({
    type: z.literal('terminal.data'),
    payload: z.object({
      terminalId: TerminalIdSchema,
      data: z.string(),
    }),
  }),
  z.object({
    type: z.literal('terminal.exit'),
    payload: z.object({
      terminalId: TerminalIdSchema,
      exitCode: z.number().int(),
    }),
  }),
  z.object({
    type: z.literal('system.notice'),
    payload: z.object({
      level: z.enum(['info', 'warn', 'error']),
      text: z.string(),
    }),
  }),
]);

function AutomationIdPayloadSchema() {
  return z.string().min(1);
}

export type DomainEventBody = z.infer<typeof DomainEventBodySchema>;
export type DomainEventType = DomainEventBody['type'];

export const DomainEventSchema = EventBaseSchema.and(DomainEventBodySchema);
export type DomainEvent = z.infer<typeof DomainEventSchema>;
