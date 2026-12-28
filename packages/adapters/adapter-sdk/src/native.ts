import type { ChildProcess } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { createInterface } from 'node:readline';
import {
  type AdapterCapabilities,
  createPrefixedId,
  type ModelInfo,
  type ProviderId,
  QUOTA_EXHAUSTED,
  type Usage,
  type UsageWindow,
} from '@dumen/contracts';
import { spawn } from 'cross-spawn';
import type {
  AdapterSink,
  EffectivePolicy,
  ProviderAdapter,
  ProviderDetectResult,
  ProviderSession,
  ResolvedInput,
  SessionOptions,
} from './index.js';

export type Obj = Record<string, unknown>;
export const obj = (v: unknown): Obj =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {};
export const str = (v: unknown) => (typeof v === 'string' ? v : '');
export const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
export function nativeEnv(source: NodeJS.ProcessEnv = process.env) {
  return Object.fromEntries(
    Object.entries(source).filter(
      ([k, v]) =>
        v !== undefined &&
        /^(path|pathext|systemroot|windir|comspec|home|userprofile|homedrive|homepath|appdata|localappdata|tmp|temp|tmpdir|lang|lc_all|term|username|user|xdg_config_home|xdg_data_home|codex_home|claude_config_dir|programfiles|programdata)$/i.test(
          k,
        ),
    ),
  );
}
// The pictures in the content of an MCP result.
export const toolImages = (content: unknown) =>
  list(content)
    .map(obj)
    .filter((c) => c.type === 'image' && str(c.data))
    .map((c) => ({ data: str(c.data), mimeType: str(c.mimeType) }));
export const imageTypes: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
};
// Official installers often leave their folder out of PATH. Adapters name the known places.
const places = new Map<string, string[]>();
export function locate(command: string, env: NodeJS.ProcessEnv = process.env): string {
  if (process.platform !== 'win32') return command;
  const file = command + '.exe';
  const path = Object.entries(env).find(([k]) => k.toLowerCase() === 'path')?.[1] ?? '';
  for (const dir of path.split(delimiter))
    if (dir && ['.exe', '.cmd'].some((ext) => existsSync(join(dir, command + ext)))) return command;
  for (const place of places.get(command) ?? []) {
    const dir = place.replace(/%([^%]+)%/g, (_, name) => env[name] ?? '');
    const open = dir.endsWith('/*');
    const base = open ? dir.slice(0, -2) : dir;
    if (!existsSync(base)) continue;
    const folders = open
      ? readdirSync(base)
          .map((name) => join(base, name))
          .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)
      : [base];
    const found = folders.map((folder) => join(folder, file)).find((p) => existsSync(p));
    if (found) return found;
  }
  return command;
}
// A window that has passed its reset is empty again.
export const openWindows = (windows: UsageWindow[], now = Date.now()) =>
  windows.filter((w) => !w.resetsAt || w.resetsAt > now);
export async function probe(
  command: string,
  args: string[],
  source = process.env,
): Promise<string | null> {
  try {
    return await new Promise((resolve) => {
      const p = spawn(locate(command, source), args, {
        shell: false,
        windowsHide: true,
        env: nativeEnv(source),
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      let out = '';
      const timer = setTimeout(() => {
        p.kill();
        resolve(null);
      }, 6500);
      p.stdout?.on('data', (chunk) => {
        if (out.length < 8192) out += chunk.toString();
      });
      p.once('error', () => {
        clearTimeout(timer);
        resolve(null);
      });
      p.once('close', (code) => {
        clearTimeout(timer);
        resolve(code === 0 ? out.trim() : null);
      });
    });
  } catch {
    return null;
  }
}

export interface Wire {
  call(method: string, params: Obj): Promise<Obj>;
  write(message: Obj): void;
  close(): void;
}
export type Launcher = (
  command: string,
  args: string[],
  cwd: string,
  receive: (msg: Obj) => Promise<void>,
  fail: (err: Error) => void,
  env?: Record<string, string>,
) => Wire;

// Ending only the CLI leaves approved commands running, on Windows in particular.
export function killTree(p: ChildProcess) {
  if (!p.pid || p.exitCode !== null || p.signalCode !== null) return;
  if (process.platform !== 'win32') {
    try {
      process.kill(-p.pid, 'SIGTERM');
    } catch {
      p.kill();
    }
    return;
  }
  const killer = spawn(
    join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe'),
    ['/PID', String(p.pid), '/T', '/F'],
    { shell: false, windowsHide: true, stdio: 'ignore' },
  );
  killer.once('error', () => p.kill());
  killer.once('close', (code) => {
    if (code) p.kill();
  });
}

// The text of an RPC error can hold anything, so only its meaning is passed on.
export function rpcError(command: string, { code, message }: Obj) {
  return /quota|resource.?exhausted|usage limit/i.test(str(message))
    ? QUOTA_EXHAUSTED
    : `${command} RPC ${String(code ?? 'error')}`;
}
export const launch: Launcher = (command, args, cwd, receive, fail, env) => {
  const p = spawn(locate(command), args, {
    cwd,
    shell: false,
    windowsHide: true,
    // A separate POSIX process group lets killTree reach every descendant.
    detached: process.platform !== 'win32',
    env: { ...nativeEnv(), ...env },
    stdio: 'pipe',
  });
  let id = 0,
    closed = false;
  const pending = new Map<number, { resolve: (value: Obj) => void; reject: (e: Error) => void }>();
  function end(err: Error) {
    if (closed) return;
    closed = true;
    for (const req of pending.values()) req.reject(err);
    pending.clear();
    fail(err);
    killTree(p);
    p.stdin?.destroy();
  }
  p.once('error', () => end(new Error(command + ' unavailable')));
  let errors = '';
  p.stderr?.on('data', (chunk) => {
    errors = (errors + chunk).slice(-4000);
  });
  p.once('close', () => {
    const reason = errors.trim().split(/\r?\n/).at(-1)?.trim().slice(0, 300);
    end(new Error(command + ' closed before completing the turn' + (reason ? ': ' + reason : '')));
  });
  p.stdin?.on('error', () => end(new Error(command + ' input closed')));
  if (!p.stdout) throw new Error('No stdout');
  createInterface({ input: p.stdout }).on('line', (line) => {
    if (closed || !line.trim()) return;
    try {
      const msg = obj(JSON.parse(line));
      const req = typeof msg.id === 'number' && !msg.method ? pending.get(msg.id) : undefined;
      if (req) {
        pending.delete(Number(msg.id));
        if (msg.error) req.reject(new Error(rpcError(command, obj(msg.error))));
        else req.resolve(obj(msg.result));
      } else void receive(msg).catch(end);
    } catch {
      end(new Error(command + ' invalid JSON'));
    }
  });
  function write(message: Obj) {
    if (closed) throw new Error('Closed transport');
    p.stdin?.write(JSON.stringify(message) + '\n');
  }
  return {
    write,
    call(method, params) {
      return new Promise((resolve, reject) => {
        pending.set(++id, { resolve, reject });
        write({ jsonrpc: '2.0', id, method, params });
      });
    },
    close() {
      end(new Error('Session closed'));
    },
  };
};

export abstract class NativeSession implements ProviderSession {
  protected policy: EffectivePolicy;
  protected wire?: Wire;
  protected usage?: Usage;
  private finish?: (status: 'completed' | 'failed' | 'interrupted', error?: string) => void;
  private text = '';
  private itemId = '';
  private thought?: { id: string; text: string };
  constructor(
    protected opts: SessionOptions,
    protected sink: AdapterSink,
    public providerSessionId: string,
    protected launcher: Launcher = launch,
  ) {
    this.policy = opts.policy;
  }
  async updatePolicy(policy: EffectivePolicy) {
    this.policy = policy;
  }
  protected abstract run(input: ResolvedInput): Promise<void>;
  protected connect(
    command: string,
    args: string[],
    receive: (msg: Obj) => Promise<void>,
    env?: Record<string, string>,
  ) {
    const finish = this.finish;
    const wire = this.launcher(
      command,
      args,
      this.opts.cwd,
      async (m) => {
        if (finish === this.finish) await receive(m);
      },
      (err) => finish?.('failed', err.message),
      env,
    );
    this.wire = wire;
    return wire;
  }
  protected bind(id: string) {
    if (!id) throw new Error('Missing session ID');
    this.providerSessionId = id;
    this.sink.emit({ type: 'providerSession', providerSessionId: id });
  }
  protected think(chunk: string) {
    if (!chunk) return;
    if (!this.thought) {
      this.thought = { id: createPrefixedId('itm'), text: '' };
      const body = { type: 'reasoning' as const, text: '' };
      this.sink.emit({ type: 'itemStarted', itemId: this.thought.id, body });
    }
    this.thought.text += chunk;
    this.sink.emit({
      type: 'itemDelta',
      itemId: this.thought.id,
      field: 'text',
      append: chunk,
    });
  }
  protected flushThought(final?: string) {
    if (!this.thought && final) this.think(final);
    if (this.thought)
      this.sink.emit({
        type: 'itemCompleted',
        itemId: this.thought.id,
        body: { type: 'reasoning', text: final || this.thought.text },
      });
    this.thought = undefined;
  }
  protected append(chunk: string) {
    if (!chunk) return;
    this.flushThought();
    if (!this.itemId) {
      this.itemId = createPrefixedId('itm');
      this.sink.emit({
        type: 'itemStarted',
        itemId: this.itemId,
        body: { type: 'agent_message', text: '' },
      });
    }
    this.text += chunk;
    this.sink.emit({ type: 'itemDelta', itemId: this.itemId, field: 'text', append: chunk });
  }
  protected flush(final?: string) {
    if (!this.itemId && final) this.append(final);
    if (this.itemId)
      this.sink.emit({
        type: 'itemCompleted',
        itemId: this.itemId,
        body: { type: 'agent_message', text: final || this.text },
      });
    this.text = '';
    this.itemId = '';
  }
  protected complete(error?: string) {
    this.finish?.(error ? 'failed' : 'completed', error);
  }
  async sendTurn(input: ResolvedInput) {
    if (this.finish) throw new Error('Session busy');
    this.usage = undefined;
    await new Promise<void>((resolve) => {
      const timeout = setTimeout(() => finish('failed', 'Provider timeout'), 60 * 60 * 1000);
      const finish = (status: 'failed' | 'completed' | 'interrupted', error?: string) => {
        if (this.finish !== finish) return;
        this.finish = undefined;
        clearTimeout(timeout);
        this.flushThought();
        if (status === 'completed') this.flush();
        this.text = '';
        this.itemId = '';
        this.wire?.close();
        this.wire = undefined;
        if (status === 'failed')
          this.sink.emit({ type: 'error', message: error || 'Provider failed', retryable: false });
        this.sink.emit({ type: 'turnCompleted', status, usage: this.usage, error });
        resolve();
      };
      this.finish = finish;
      void this.run(input).catch((e) =>
        finish('failed', e instanceof Error ? e.message : 'Provider failed'),
      );
    });
  }
  async interrupt() {
    this.finish?.('interrupted');
  }
  async dispose() {
    await this.interrupt();
  }
}
export abstract class NativeAdapter implements ProviderAdapter {
  abstract readonly id: ProviderId;
  abstract readonly login: string[];
  readonly desktop?: { directories: string[] };
  abstract detect(): Promise<ProviderDetectResult>;
  abstract resume(id: string, opts: SessionOptions, sink: AdapterSink): Promise<ProviderSession>;
  constructor(protected launcher: Launcher = launch) {}
  // Field initializers of the subclass have run by the time the host registers an adapter.
  register() {
    if (this.login[0] && this.desktop) places.set(this.login[0], this.desktop.directories);
  }
  start(opts: SessionOptions, sink: AdapterSink) {
    return this.resume('', opts, sink);
  }
  async listModels(): Promise<ModelInfo[]> {
    return [];
  }
  capabilities(): AdapterCapabilities {
    return {
      steer: false,
      interrupt: true,
      resume: true,
      images: false,
      reasoningEffort: false,
      planMode: false,
      nativeSubagents: false,
      enforcesNetworkOff: false,
      enforcesSandbox: false,
      canInterceptAllTools: false,
    };
  }
}
