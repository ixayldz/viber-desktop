import type { EventStore } from './event-store.js';
import type { CoreStorage, OutboxEntry } from './storage.js';

export type EffectHandler = (entry: OutboxEntry) => Promise<void>;

export interface EffectWorkerOptions {
  maxAttempts?: number;
  baseBackoffMs?: number;
  pollIntervalMs?: number;
  now?: () => number;
}

export class EffectWorker {
  private readonly handlers = new Map<string, EffectHandler>();
  private readonly maxAttempts: number;
  private readonly baseBackoffMs: number;
  private readonly pollIntervalMs: number;
  private readonly now: () => number;
  private running = false;
  private processing = false;
  private readonly jobs = new Set<Promise<void>>();
  private readonly lanes = new Map<string, Promise<void>>();
  private failure?: (entry: OutboxEntry, message: string) => Promise<void>;
  onFailure(fn: (entry: OutboxEntry, message: string) => Promise<void>) {
    this.failure = fn;
  }
  async join() {
    await Promise.allSettled([...this.jobs]);
  }
  private timer: ReturnType<typeof setInterval> | null = null;
  private unsubscribeOutbox: (() => void) | null = null;

  constructor(
    private readonly storage: CoreStorage,
    private readonly eventStore: EventStore,
    options: EffectWorkerOptions = {},
  ) {
    this.maxAttempts = options.maxAttempts ?? 5;
    this.baseBackoffMs = options.baseBackoffMs ?? 500;
    this.pollIntervalMs = options.pollIntervalMs ?? 250;
    this.now = options.now ?? (() => Date.now());
  }

  registerHandler(kind: string, handler: EffectHandler): void {
    this.handlers.set(kind, handler);
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.unsubscribeOutbox = this.eventStore.onOutboxEnqueued(() => {
      void this.drain();
    });
    this.timer = setInterval(() => {
      void this.drain();
    }, this.pollIntervalMs);
    void this.drain();
  }

  async stop(): Promise<void> {
    this.running = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.unsubscribeOutbox) {
      this.unsubscribeOutbox();
      this.unsubscribeOutbox = null;
    }
  }

  async drain(): Promise<void> {
    if (!this.running || this.processing) return;
    this.processing = true;
    try {
      while (this.running) {
        const entries = this.storage.listPendingOutbox(this.now(), 32);
        if (!entries.length) break;
        for (const entry of entries) {
          if (!this.storage.claimOutbox(entry.id)) continue;
          const control = entry.kind === 'adapter.interrupt' || entry.kind === 'adapter.steer';
          const key = String(entry.payload.threadId ?? 'system');
          const previous = control ? undefined : this.lanes.get(key);
          const task = (previous ?? Promise.resolve())
            .then(() => this.execute(entry))
            .finally(() => {
              this.jobs.delete(task);
              if (this.lanes.get(key) === task) this.lanes.delete(key);
            });
          if (!control) this.lanes.set(key, task);
          this.jobs.add(task);
        }
      }
    } finally {
      this.processing = false;
    }
  }

  private async execute(entry: OutboxEntry) {
    const handler = this.handlers.get(entry.kind);
    try {
      if (!handler) throw new Error('Unknown effect ' + entry.kind);
      await handler(entry);
      this.storage.markOutboxDone(entry.id);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const attempts = entry.attempts + 1;
      // A provider may already have accepted a prompt. Only retry safe effects.
      if (
        !handler ||
        entry.kind.startsWith('adapter.') ||
        entry.kind === 'workspace.prepareAndRun' ||
        attempts >= this.maxAttempts
      ) {
        this.storage.markOutboxFailed(entry.id, attempts, message);
        await this.failure?.(entry, message);
      } else {
        this.storage.markOutboxRetry(
          entry.id,
          attempts,
          this.now() + this.baseBackoffMs * 2 ** (attempts - 1),
          message,
        );
      }
    }
  }
}
