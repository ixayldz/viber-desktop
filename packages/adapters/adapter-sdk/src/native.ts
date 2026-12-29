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
} from '@viber-desktop/contracts';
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

export { spawn };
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
// Registers an MCP server with a program that has the usual `mcp add` and `mcp remove`.
export async function registerTools(
  program: string,
  scope: string[],
  name: string,
  command?: string[],
) {
  const mcp = (args: string[]) => probe(program, ['mcp', ...args], process.env, 25_000);
  // An earlier entry would refuse the new one. Without one this fails, and that is fine.
  const removed = await mcp(['remove', ...scope, name]);
  if (!command) return removed !== null;
  return (await mcp(['add', ...scope, name, '--', ...command])) !== null;
}
// A window that has passed its reset is empty again.
export const openWindows = (windows: UsageWindow[], now = Date.now()) =>
  windows.filter((w) => !w.resetsAt || w.resetsAt > now);
export async function probe(
  command: string,
  args: string[],
  source = process.env,
  timeoutMs = 6500,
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
      }, timeoutMs);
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
  // A CLI that is stopped in the middle of its work may just be starting a command.
  close(working?: boolean): void;
  // Resolves when the process is gone and no longer holds its folder.
  readonly gone?: Promise<void>;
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
const system = (...path: string[]) =>
  join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', ...path);
// Ends a process with everything it started. The numbers it returns are those of the ended
// processes and of their parents, so the one that started the first process is among them.
// It also reports a failure when one of them was just ending by itself, so they are kept then too.
function taskkill(pid: number): Promise<{ done: boolean; ids: number[] }> {
  return new Promise((resolve) => {
    const killer = spawn(system('taskkill.exe'), ['/PID', String(pid), '/T', '/F'], {
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let text = '';
    for (const stream of [killer.stdout, killer.stderr])
      stream?.on('data', (chunk) => {
        text += chunk;
      });
    killer.once('error', () => resolve({ done: false, ids: [pid] }));
    // The sentences are in the language of Windows. Only the numbers count.
    killer.once('close', (code) =>
      resolve({ done: !code, ids: [pid, ...(text.match(/\d+/g) ?? []).map(Number)] }),
    );
  });
}
export interface Ended {
  ids: number[];
  since: number;
}
export async function killTree(p: ChildProcess): Promise<Ended> {
  const since = Date.now();
  if (!p.pid || p.exitCode !== null || p.signalCode !== null) return { ids: [], since };
  if (process.platform !== 'win32') {
    try {
      process.kill(-p.pid, 'SIGTERM');
    } catch {
      p.kill();
    }
    return { ids: [], since };
  }
  const { done, ids } = await taskkill(p.pid);
  if (!done) p.kill();
  return { ids, since };
}
function alive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}
// A process that was started while its tree was being ended has lost its parent and runs on.
// Windows still knows which process that was. It also gives old numbers to new processes, so an
// orphan has to be younger than the stop, and its parent has to be gone.
export async function killOrphans(ended: Ended, rounds = 3): Promise<void> {
  const ids = [...new Set(ended.ids)].filter((id) => id > 4 && !alive(id));
  if (process.platform !== 'win32' || !ids.length) return;
  const filter = ids.map((id) => `ParentProcessId=${id}`).join(' OR ');
  const started = '[Management.ManagementDateTimeConverter]::ToDateTime($_.CreationDate)';
  const line = `'{0} {1}' -f $_.ProcessId, ([DateTimeOffset]${started}).ToUnixTimeMilliseconds()`;
  // Get-CimInstance would make PowerShell look through all installed modules first, which can take
  // half a minute the first time.
  const search = `[wmisearcher]'SELECT ProcessId,CreationDate FROM Win32_Process WHERE ${filter}'`;
  const query = `$PSModuleAutoLoadingPreference='None'; (${search}).Get() | ForEach-Object { ${line} }`;
  const shell = system('WindowsPowerShell', 'v1.0', 'powershell.exe');
  // PowerShell itself takes long to start on a busy computer.
  const args = ['-NoProfile', '-NonInteractive', '-Command', query];
  const found = await probe(shell, args, process.env, 30_000);
  const more: number[] = [];
  for (const [, id, time] of found?.matchAll(/(\d+) (\d+)/g) ?? [])
    if (Number(time) >= ended.since) more.push(...(await taskkill(Number(id))).ids);
  // An orphan may have been starting a program of its own just then.
  if (more.length && rounds > 1) await killOrphans({ ids: more, since: ended.since }, rounds - 1);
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
  function end(err: Error, working = false) {
    if (closed) return;
    closed = true;
    for (const req of pending.values()) req.reject(err);
    pending.clear();
    fail(err);
    void killTree(p).then((ended) => {
      if (working) setTimeout(() => void killOrphans(ended), 500);
    });
    p.stdin?.destroy();
  }
  p.once('error', () => end(new Error(command + ' unavailable')));
  let errors = '';
  p.stderr?.on('data', (chunk) => {
    errors = (errors + chunk).slice(-4000);
  });
  const gone = new Promise<void>((resolve) => {
    p.once('error', () => resolve());
    p.once('exit', () => resolve());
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
    gone,
    call(method, params) {
      return new Promise((resolve, reject) => {
        pending.set(++id, { resolve, reject });
        write({ jsonrpc: '2.0', id, method, params });
      });
    },
    close(working) {
      end(new Error('Session closed'), working);
    },
  };
};

// Starting a CLI with its tools takes seconds. After an answer it waits for the next message.
const KEEP_MS = 5 * 60_000;
const KEEP_COUNT = 3;
const waiting = new Set<NativeSession>();

export abstract class NativeSession implements ProviderSession {
  protected policy: EffectivePolicy;
  protected wire?: Wire;
  // The policy the running CLI was started with.
  private startedWith?: string;
  private opening: Promise<void> = Promise.resolve();
  private leaving?: Promise<void>;
  private timer?: NodeJS.Timeout;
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
  // Starts the CLI and its conversation.
  protected abstract open(): Promise<void>;
  // Sends one message to the open conversation.
  protected abstract run(input: ResolvedInput): Promise<void>;
  protected abstract receive(msg: Obj): Promise<void>;
  protected closed() {}
  protected ready(): Promise<void> {
    const policy = JSON.stringify(this.policy);
    if (this.wire && this.startedWith === policy) return this.opening;
    this.close();
    this.startedWith = policy;
    this.opening = this.open();
    // A start that failed ahead of a message is tried again with the message.
    this.opening.catch(() => {
      this.startedWith = undefined;
    });
    return this.opening;
  }
  protected connect(command: string, args: string[], env?: Record<string, string>) {
    const wire: Wire = this.launcher(
      command,
      args,
      this.opts.cwd,
      async (msg) => {
        if (this.wire !== wire) return;
        if (this.finish) return this.receive(msg);
        // Nobody answers a question between two messages, so this CLI cannot be used again.
        if (msg.type === 'control_request' || (msg.method && msg.id !== undefined))
          this.startedWith = undefined;
      },
      (err) => {
        if (this.wire !== wire) return;
        this.close();
        this.finish?.('failed', err.message);
      },
      env,
    );
    this.wire = wire;
    return wire;
  }
  private use() {
    clearTimeout(this.timer);
    waiting.delete(this);
  }
  private keep() {
    this.use();
    // Reviewers and pipeline steps get one message only.
    if (!this.opts.interactive) return this.close();
    waiting.add(this);
    for (const session of waiting) {
      if (waiting.size <= KEEP_COUNT) break;
      session.close();
    }
    this.timer = setTimeout(() => this.close(), KEEP_MS);
    this.timer.unref();
  }
  private close(working = false) {
    this.use();
    const wire = this.wire;
    if (!wire) return;
    this.wire = undefined;
    this.leaving = wire.gone;
    wire.close(working);
    this.closed();
  }
  warm() {
    if (this.finish) return;
    void this.ready().catch(() => {});
    this.keep();
  }
  protected bind(id: string) {
    if (!id) throw new Error('Missing session ID');
    if (id === this.providerSessionId) return;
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
    this.use();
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
        if (status === 'completed') this.keep();
        else this.close(status === 'interrupted');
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
    this.close();
    // Windows cannot delete the folder of a process that still runs.
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, 5000);
    });
    await Promise.race([this.leaving, late]);
    clearTimeout(timer);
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
