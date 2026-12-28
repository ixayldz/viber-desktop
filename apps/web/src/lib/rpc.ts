import type { DomainEvent } from '@viber-desktop/contracts';

export type NotificationHandler = (method: string, params: unknown) => void;

export class DaemonRpcClient {
  onClosed?: () => void;
  private ws: WebSocket | null = null;
  private nextId = 1;
  private readonly pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (err: Error) => void }
  >();
  private readonly listeners = new Set<NotificationHandler>();

  onNotification(handler: NotificationHandler): () => void {
    this.listeners.add(handler);
    return () => {
      this.listeners.delete(handler);
    };
  }

  async connect(token: string): Promise<{ serverVersion: string; scopes: string[] }> {
    this.disconnect();
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/rpc`;

    const ws = new WebSocket(wsUrl);
    this.ws = ws;

    await new Promise<void>((resolve, reject) => {
      ws.addEventListener('open', () => resolve(), { once: true });
      ws.addEventListener('error', () => reject(new Error('WebSocket connection failed')), {
        once: true,
      });
    });

    ws.addEventListener('message', (event) => {
      const data = JSON.parse(String(event.data)) as {
        id?: number;
        result?: unknown;
        error?: { message: string; data?: { viberCode?: string } };
        method?: string;
        params?: unknown;
      };
      if (data.id !== undefined) {
        const pending = this.pending.get(data.id);
        if (pending) {
          this.pending.delete(data.id);
          if (data.error) {
            pending.reject(
              Object.assign(new Error(data.error.message), { code: data.error.data?.viberCode }),
            );
          } else {
            pending.resolve(data.result);
          }
        }
      } else if (data.method) {
        for (const listener of this.listeners) {
          listener(data.method, data.params);
        }
      }
    });

    ws.addEventListener('close', () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.onClosed?.();
      for (const pending of this.pending.values()) {
        pending.reject(new Error('WebSocket closed'));
      }
      this.pending.clear();
    });

    return await this.call<{ serverVersion: string; scopes: string[] }>('hello', {
      clientName: 'viber-desktop-web',
      protocolVersion: 1,
      token,
    });
  }

  call<T = unknown>(method: string, params?: unknown): Promise<T> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('Not connected to daemon'));
    }
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        resolve: (value) => resolve(value as T),
        reject,
      });
      this.ws?.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
    });
  }

  disconnect(): void {
    if (this.ws) {
      for (const req of this.pending.values()) req.reject(new Error('Disconnected'));
      this.pending.clear();
      this.ws.close();
      this.ws = null;
    }
  }
}

export interface EventNotificationPayload {
  subscriptionId: string;
  event: DomainEvent;
}

export interface EventsBatchPayload {
  subscriptionId: string;
  events: DomainEvent[];
}
