import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { type AppStatus, type Thread, ViberError } from '@viber-desktop/contracts';
import type { SqliteCoreStorage } from '@viber-desktop/db';
import { readProjectFile } from '@viber-desktop/memory';
import type { Request } from '@viber-desktop/policy';
import { z } from 'zod';
import { runSetupCommand, setupEnv } from './project-setup.js';
import { describeTools, TaskKeys, type ToolServer } from './tool-server.js';

// The name is reserved, like the one of the team tools.
export const APP_SERVER = 'viber_desktop_app';
const MAX_APPS = 8;
const START_WAIT_MS = 20_000;
const TAIL = 4000;

const tools = {
  start_app: {
    description:
      'Runs the app of this task, such as a development server, and keeps it running after your ' +
      'turn, so that the user can use it. Returns its address once it prints one. Starting again ' +
      'replaces the running app.',
    input: z.object({
      command: z
        .string()
        .trim()
        .min(1)
        .max(2000)
        .describe('One command for the shell of the system, run in the task folder'),
    }),
  },
  app_output: {
    description: 'Returns the state, the address and the latest output of the app.',
    input: z.object({}),
  },
  stop_app: { description: 'Stops the app.', input: z.object({}) },
};
export const appPrompt = `To run the app or a development server, call \`start_app\` of the \`${APP_SERVER}\` tools (MCP). It keeps running after your turn and the user sees it in the preview panel. Processes you start in your own shell end with your turn.`;

// Starting the app is running a command: the same rules, blocks and questions apply.
export function appRequest(req: Request, root: string): Request | 'allow' {
  const prefix = `mcp__${APP_SERVER}__`;
  if (req.kind !== 'mcp_tool' || !req.tool?.startsWith(prefix)) return req;
  if (req.tool !== `${prefix}start_app`) return 'allow';
  const { command } = (req.input ?? {}) as { command?: unknown };
  if (typeof command !== 'string' || !command.trim()) return req;
  return { ...req, kind: 'command', summary: command, command: command.trim(), cwd: root };
}

const address = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])(?::\d+)[^\s"'`)<>\],]*/i;
export function addressIn(output: string) {
  const found = address.exec(output)?.[0];
  if (found) return found.replace(/\/\/(?:0\.0\.0\.0|\[::1?\])/, '//localhost');
  const port = /\bport\b[ :=]*(\d{4,5})\b/i.exec(output)?.[1];
  return port && Number(port) < 65536 ? `http://localhost:${port}` : undefined;
}
// The usual way to start a web project, as a suggestion the person can change.
export function suggestApp(root: string): string | undefined {
  let scripts: Record<string, unknown>;
  try {
    scripts = JSON.parse(readProjectFile(root, 'package.json') ?? '{}').scripts ?? {};
  } catch {
    return undefined;
  }
  const name = ['dev', 'start', 'serve'].find((script) => typeof scripts[script] === 'string');
  if (!name) return undefined;
  const has = (file: string) => existsSync(join(root, file));
  const manager = has('pnpm-lock.yaml')
    ? 'pnpm'
    : has('yarn.lock')
      ? 'yarn'
      : has('bun.lock') || has('bun.lockb')
        ? 'bun'
        : 'npm';
  return `${manager} run ${name}`;
}

interface App {
  command: string;
  output: string;
  url?: string;
  exitCode?: number;
  running: boolean;
  abort: AbortController;
  done: Promise<void>;
}
// One app per task, in the folder of that task. It ends with the daemon.
export class AppRunner implements ToolServer {
  readonly name = APP_SERVER;
  readonly path = '/mcp/app';
  readonly tools = describeTools(tools);
  // Set once the server listens.
  baseUrl = '';
  private readonly keys = new TaskKeys();
  private readonly apps = new Map<string, App>();
  constructor(private readonly storage: Pick<SqliteCoreStorage, 'getThread'>) {}

  server(thread: Thread) {
    return this.keys.config(this, this.baseUrl, thread.id, START_WAIT_MS + 30_000);
  }
  knows(key: string | undefined) {
    return !!this.keys.find(key);
  }
  caller(key: string | undefined) {
    const id = this.keys.find(key);
    const thread = id ? this.storage.getThread(id) : null;
    return thread && ['running', 'awaiting_approval'].includes(thread.status) ? thread : undefined;
  }
  async call(thread: Thread, name: string, args: unknown, signal: AbortSignal) {
    switch (name) {
      case 'start_app': {
        const input = tools.start_app.input.safeParse(args);
        if (!input.success) throw new ViberError('VALIDATION', 'command is required');
        await this.start(thread.id, input.data.command, signal);
        break;
      }
      case 'stop_app':
        await this.stop(thread.id);
        break;
      case 'app_output':
        break;
      default:
        throw new ViberError('NOT_FOUND', `Unknown tool: ${name}`);
    }
    const { suggested: _, ...status } = this.status(thread.id);
    return { ...status, output: status.output?.slice(-TAIL) };
  }
  private folder(threadId: string) {
    const root = this.storage.getThread(threadId as Thread['id'])?.workspace.path;
    if (!root || !existsSync(root)) throw new ViberError('NOT_FOUND', 'Workspace unavailable');
    return root;
  }
  status(threadId: string): AppStatus {
    const app = this.apps.get(threadId);
    if (!app) return { running: false, suggested: suggestApp(this.folder(threadId)) };
    const { running, command, output, url, exitCode } = app;
    return { running, command, output, url: running ? url : undefined, exitCode };
  }
  // Resolves when the app printed an address, ended, or simply kept running for a while.
  async start(threadId: string, command: string, signal?: AbortSignal): Promise<AppStatus> {
    const cwd = this.folder(threadId);
    await this.stop(threadId);
    if ([...this.apps.values()].filter((a) => a.running).length >= MAX_APPS)
      throw new ViberError('INVALID_STATE', 'Stop a running app before starting another one');
    const abort = new AbortController();
    const app: App = { command, output: '', running: true, abort, done: Promise.resolve() };
    this.apps.set(threadId, app);
    let ready = () => {};
    const printed = new Promise<void>((resolve) => {
      ready = resolve;
    });
    const receive = (text: string) => {
      app.output = (app.output + text).slice(-100_000);
      app.url ??= addressIn(app.output);
      if (app.url) ready();
    };
    // Many tools would open a window of their own.
    const env: NodeJS.ProcessEnv = { ...setupEnv([]), BROWSER: 'none' };
    delete env.NODE_ENV;
    app.done = runSetupCommand(command, cwd, env, abort.signal, receive, 0).then((result) => {
      app.running = false;
      app.exitCode = result.exitCode;
    });
    await Promise.race([
      printed,
      app.done,
      new Promise((resolve) => {
        setTimeout(resolve, START_WAIT_MS).unref();
        signal?.addEventListener('abort', resolve, { once: true });
      }),
    ]);
    return this.status(threadId);
  }
  async stop(threadId: string) {
    const app = this.apps.get(threadId);
    if (!app?.running) return;
    app.abort.abort();
    await app.done;
  }
  async stopAll() {
    await Promise.all([...this.apps.keys()].map((id) => this.stop(id)));
    this.apps.clear();
  }
}
