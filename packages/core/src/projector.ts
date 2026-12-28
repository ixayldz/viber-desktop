import type { DomainEvent, DomainEventBody, DomainEventType } from '@viber-desktop/contracts';
import type { CoreTx } from './storage.js';

export function applyEventProjection(tx: CoreTx, event: DomainEvent): void {
  switch (event.type) {
    case 'project.added':
    case 'project.updated':
      tx.upsertProject(event.payload);
      break;
    case 'project.archived':
      tx.archiveProject(event.payload.projectId, event.payload.archivedAt);
      break;
    case 'thread.created':
    case 'thread.updated':
      tx.upsertThread(event.payload);
      break;
    case 'thread.sessionBound':
      tx.updateThreadSession(event.payload.threadId, event.payload.providerSessionId, event.ts);
      break;
    case 'thread.statusChanged':
      tx.updateThreadStatus(event.payload.threadId, event.payload.status, event.ts);
      break;
    case 'turn.started':
    case 'turn.completed':
      tx.upsertTurn(event.payload);
      break;
    case 'item.started':
    case 'item.completed':
      tx.upsertItem(event.payload);
      break;
    case 'approval.requested':
      tx.insertApproval(event.payload, event.ts);
      break;
    case 'approval.resolved':
      tx.resolveApproval(event.payload.approvalId, event.payload.decision, event.ts);
      break;
    case 'usage.updated':
      tx.updateThreadUsage(event.payload.threadId, event.payload.cumulative, event.ts);
      break;
    case 'checkpoint.created':
      tx.insertCheckpoint(event.payload);
      break;
    case 'artifact.created':
      tx.insertArtifact(event.payload);
      break;
    case 'comment.created':
    case 'comment.updated':
      tx.upsertComment(event.payload);
      break;
    case 'queue.updated':
      tx.updateThreadQueued(event.payload.threadId, event.payload.queued, event.ts);
      break;
    case 'run.updated':
      tx.upsertRun(event.payload);
      break;
    case 'automation.updated':
      tx.upsertAutomation(event.payload);
      break;
    case 'automation.deleted':
      tx.deleteAutomation(event.payload.automationId);
      break;
    default:
      break;
  }
}

export interface PendingDomainEvent {
  streamId: string;
  body: DomainEventBody;
  ts: number;
}

export function isPersistentEventType(type: DomainEventType): boolean {
  return (
    type !== 'item.delta' &&
    type !== 'item.snapshot' &&
    type !== 'diff.updated' &&
    type !== 'terminal.data' &&
    type !== 'terminal.exit'
  );
}
