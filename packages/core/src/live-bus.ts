import type { DomainEvent, Item } from '@viber-desktop/contracts';

export type LiveSubscriber = (event: DomainEvent) => void;

interface SubscriptionEntry {
  id: string;
  streams: string[] | '*';
  send: LiveSubscriber;
}

export class LiveBus {
  private readonly subscriptions = new Map<string, SubscriptionEntry>();
  private readonly activeItems = new Map<string, Item>();
  private ephemeralSeq = 0;

  onItemStarted(item: Item): void {
    this.activeItems.set(item.id, structuredClone(item));
  }

  onItemCompleted(itemId: string): void {
    this.activeItems.delete(itemId);
  }

  applyItemDelta(
    threadId: string,
    turnId: string,
    itemId: string,
    field: 'text' | 'output',
    append: string,
    ts: number,
  ): void {
    const active = this.activeItems.get(itemId);
    if (active) {
      if (field === 'text' && 'text' in active && typeof active.text === 'string') {
        active.text += append;
      } else if (field === 'output' && active.type === 'command') {
        active.output += append;
      }
    }

    this.ephemeralSeq += 1;
    const event: DomainEvent = {
      seq: 0,
      streamId: threadId,
      streamVersion: this.ephemeralSeq,
      ts,
      type: 'item.delta',
      payload: {
        threadId: threadId as Item['threadId'],
        turnId: turnId as Item['turnId'],
        itemId: itemId as Item['id'],
        field,
        append,
      },
    };
    this.broadcast(event);
  }

  broadcast(event: DomainEvent): void {
    if (event.type === 'item.started') {
      this.onItemStarted(event.payload);
    } else if (event.type === 'item.completed') {
      this.onItemCompleted(event.payload.id);
    }

    for (const sub of this.subscriptions.values()) {
      if (sub.streams === '*' || sub.streams.includes(event.streamId)) {
        sub.send(event);
      }
    }
  }

  current(item: Item): Item {
    return this.activeItems.get(item.id) ?? item;
  }
  getActiveSnapshots(streams: string[] | '*', ts: number): DomainEvent[] {
    const snapshots: DomainEvent[] = [];
    for (const item of this.activeItems.values()) {
      if (streams === '*' || streams.includes(item.threadId)) {
        this.ephemeralSeq += 1;
        snapshots.push({
          seq: 0,
          streamId: item.threadId,
          streamVersion: this.ephemeralSeq,
          ts,
          type: 'item.snapshot',
          payload: { item: structuredClone(item) },
        });
      }
    }
    return snapshots;
  }

  subscribe(id: string, streams: string[] | '*', send: LiveSubscriber): void {
    this.subscriptions.set(id, { id, streams, send });
  }

  unsubscribe(id: string): void {
    this.subscriptions.delete(id);
  }

  clearActiveItems(): void {
    this.activeItems.clear();
  }
}
