import type { DomainEvent } from '@viber-desktop/contracts';
import type { LiveBus } from './live-bus.js';
import type { DecisionOutput } from './orchestrator.js';
import { applyEventProjection } from './projector.js';
import type { CoreStorage, OutboxEntry } from './storage.js';

export interface CommitResult {
  events: DomainEvent[];
  outbox: OutboxEntry[];
}

export class EventStore {
  private readonly outboxListeners = new Set<() => void>();

  constructor(
    private readonly storage: CoreStorage,
    private readonly liveBus: LiveBus,
  ) {}

  onOutboxEnqueued(listener: () => void): () => void {
    this.outboxListeners.add(listener);
    return () => {
      this.outboxListeners.delete(listener);
    };
  }

  async commit(decision: DecisionOutput): Promise<CommitResult> {
    if (decision.events.length === 0 && decision.outbox.length === 0) {
      return Promise.resolve({ events: [], outbox: [] });
    }

    // No await between deciding and committing. SQLite writes run synchronously on the daemon thread.
    const committed = this.storage.runInTransaction((tx) => {
      let nextSeq = tx.getHeadSeq() + 1;
      const streamVersions = new Map<string, number>();
      const materialized: DomainEvent[] = [];

      for (const pending of decision.events) {
        const prevVersion =
          streamVersions.get(pending.streamId) ?? tx.getStreamVersion(pending.streamId);
        const nextVersion = prevVersion + 1;
        streamVersions.set(pending.streamId, nextVersion);

        const event = {
          seq: nextSeq,
          streamId: pending.streamId,
          streamVersion: nextVersion,
          ts: pending.ts,
          type: pending.body.type,
          payload: pending.body.payload,
        } as DomainEvent;

        nextSeq += 1;
        materialized.push(event);
        applyEventProjection(tx, event);
      }

      if (materialized.length > 0) {
        tx.appendEvents(materialized);
      }

      const lastSeq = materialized[materialized.length - 1]?.seq ?? tx.getHeadSeq();
      const outboxEntries =
        decision.outbox.length > 0
          ? tx.enqueueOutbox(
              decision.outbox.map((intent) => ({
                eventSeq: lastSeq,
                kind: intent.kind,
                payload: intent.payload,
                createdAt: decision.events[0]?.ts ?? Date.now(),
              })),
            )
          : [];

      return { events: materialized, outbox: outboxEntries };
    });

    for (const ev of committed.events) {
      this.liveBus.broadcast(ev);
    }

    if (committed.outbox.length > 0) {
      for (const listener of this.outboxListeners) {
        listener();
      }
    }

    return committed;
  }

  readSince(streams: string[] | '*', fromSeq?: number): DomainEvent[] {
    return this.storage.readEvents({ streams, fromSeq });
  }

  getHeadSeq(): number {
    return this.storage.getHeadSeq();
  }
}
