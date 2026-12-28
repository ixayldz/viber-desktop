import { mkdtempSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MockAdapter } from '@viber-desktop/adapter-mock';
import type { AdapterSink, ProviderAdapter, SessionOptions } from '@viber-desktop/adapter-sdk';
import type { Item, Thread } from '@viber-desktop/contracts';
import { git } from '@viber-desktop/git';
import { afterEach, vi } from 'vitest';
import WebSocket from 'ws';
import { type RunningDaemon, startDaemon } from '../src/index.js';

const dirs: string[] = [];
const daemons: RunningDaemon[] = [];
afterEach(async () => {
  for (const d of daemons.splice(0)) await d.stop();
  // Windows lets go of a folder a moment after the last file. Only this version waits for it.
  for (const dir of dirs.splice(0))
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});
export function temp() {
  const dir = mkdtempSync(join(tmpdir(), 'viber-desktop-team-'));
  dirs.push(dir);
  return dir;
}
export async function repo() {
  const root = temp();
  await git(root, ['init', '-b', 'main']);
  await git(root, ['config', 'core.autocrlf', 'false']);
  writeFileSync(join(root, 'shared.txt'), 'one\ntwo\nthree\n');
  await git(root, ['add', '.']);
  const id = ['-c', 'user.name=T', '-c', 'user.email=t@example.com'];
  await git(root, [...id, 'commit', '-m', 'init']);
  return root;
}

export type Tools = (name: string, args?: unknown) => Promise<{ value: Loose; isError: boolean }>;
// biome-ignore lint/suspicious/noExplicitAny: replies are checked by the assertions.
export type Loose = any;
export type Script = (
  tools: Tools,
  opts: SessionOptions,
  text: string,
  sink: AdapterSink,
) => Promise<void>;
// A provider whose "model" is a function. The lead gets the real HTTP tools, workers get files.
export class ScriptedAdapter implements ProviderAdapter {
  readonly sessions: SessionOptions[] = [];
  constructor(
    private readonly lead: Script,
    private readonly worker: Script,
    readonly id: 'codex' | 'claude' = 'codex',
  ) {}
  private readonly mock = new MockAdapter();
  detect = () => this.mock.detect();
  listModels = async () => [];
  capabilities = () => ({ ...this.mock.capabilities(), steer: false });
  oneShot = async () => '';
  resume = (_id: string, opts: SessionOptions, sink: AdapterSink) => this.start(opts, sink);
  async start(opts: SessionOptions, sink: AdapterSink) {
    this.sessions.push(opts);
    sink.emit({ type: 'providerSession', providerSessionId: 'scripted' });
    let stop: (() => void) | undefined;
    return {
      providerSessionId: 'scripted',
      updatePolicy: async () => {},
      dispose: async () => stop?.(),
      interrupt: async () => stop?.(),
      sendTurn: async (input: { text: string }) => {
        const lead = opts.mcpServers.some((s) => s.name === 'viber_desktop');
        // The team tools by default, or those of another server as "server/tool".
        const call: Tools = async (path, args) => {
          const [name, owner = 'viber_desktop'] = path.split('/').reverse();
          const server = opts.mcpServers.find((s) => s.name === owner);
          if (!server || !('url' in server)) throw new Error(`no tools of ${owner}`);
          const res = await fetch(server.url, {
            method: 'POST',
            headers: {
              ...server.headers,
              'Content-Type': 'application/json',
              Accept: 'application/json, text/event-stream',
            },
            body: JSON.stringify({
              jsonrpc: '2.0',
              id: 1,
              method: 'tools/call',
              params: { name, arguments: args },
            }),
          });
          const data = /^data: (.*)$/m.exec(await res.text())?.[1] ?? '{}';
          const { result } = JSON.parse(data);
          const text = result.content[0].text;
          return { value: result.isError ? text : JSON.parse(text), isError: result.isError };
        };
        const stopped = new Promise<'stopped'>((done) => {
          stop = () => done('stopped');
        });
        const script = lead ? this.lead : this.worker;
        const outcome = await Promise.race([
          script(call, opts, input.text, sink).then(
            () => 'done',
            (err) => (typeof err === 'string' ? err : String(err)),
          ),
          stopped,
        ]);
        const status =
          outcome === 'done' ? 'completed' : outcome === 'stopped' ? 'interrupted' : 'failed';
        sink.emit({
          type: 'turnCompleted',
          status,
          ...(status === 'failed' && { error: outcome }),
        });
      },
    } as Awaited<ReturnType<ProviderAdapter['start']>>;
  }
}

export async function open(adapters?: ProviderAdapter[], homeDir = temp()) {
  const daemon = await startDaemon({
    homeDir,
    port: 0,
    webDistDir: false,
    ...(adapters
      ? { adapters }
      : {
          scenariosDir: resolve(
            fileURLToPath(import.meta.url),
            '../../../../fixtures/mock-scenarios',
          ),
        }),
  });
  daemons.push(daemon);
  const ws = new WebSocket(daemon.wsUrl, {
    headers: { authorization: `Bearer ${daemon.localToken}` },
  });
  await new Promise((done, fail) => ws.once('open', done).once('error', fail));
  let next = 0;
  const pending = new Map<number, (msg: Loose) => void>();
  ws.on('message', (raw) => {
    const msg = JSON.parse(raw.toString());
    pending.get(msg.id)?.(msg);
  });
  const call = <T = Loose>(method: string, params?: unknown) =>
    new Promise<T>((done, fail) => {
      const id = ++next;
      pending.set(id, (msg) => (msg.error ? fail(new Error(msg.error.message)) : done(msg.result)));
      ws.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
    });
  const project = async (rootPath: string) => {
    const { id } = await call('project.add', { rootPath });
    const { fingerprint } = await call('project.trustStatus', { projectId: id });
    await call('project.trust', { projectId: id, fingerprint });
    return id as string;
  };
  // A turn starts Git dozens of times, which takes long on a busy Windows computer.
  const settled = (threadId: string, timeout = 60000) =>
    vi.waitFor(
      async () => {
        const data = await call<{ thread: Thread; items: Item[]; turns: Loose[] }>('thread.get', {
          threadId,
        });
        if (['preparing', 'running', 'awaiting_approval'].includes(data.thread.status))
          throw new Error('busy');
        return data;
      },
      { timeout, interval: 50 },
    );
  // Notifications such as terminal output. The caller filters by method.
  const listen = (handler: (method: string, params: Loose) => void) =>
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.method) handler(msg.method, msg.params);
    });
  return { daemon, call, project, settled, listen };
}
