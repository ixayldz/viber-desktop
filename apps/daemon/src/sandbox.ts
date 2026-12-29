import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import type { CommandSandbox, SandboxProvider } from '@viber-desktop/adapter-sdk';
import {
  type ItemBody,
  type SandboxStatus,
  type Thread,
  ViberError,
} from '@viber-desktop/contracts';
import type { SqliteCoreStorage } from '@viber-desktop/db';
import type { Request } from '@viber-desktop/policy';
import { z } from 'zod';
import { describeTools, TaskKeys, type ToolServer } from './tool-server.js';

// The name is reserved, like the one of the team tools.
export const SHELL_SERVER = 'viber_desktop_shell';
export const SANDBOX_PATH = '/sandbox/run';
const MAX_WAIT_SECONDS = 600;
const OUTPUT = 30_000;

const tools = {
  run_command: {
    description:
      'Runs a Bash command in the folder of this task and returns its output and exit code. ' +
      'It runs in a sandbox: no internet, and writes only inside the folder of the task.',
    input: z.object({
      command: z.string().trim().min(1).max(20_000),
      timeout_seconds: z.number().int().min(1).max(MAX_WAIT_SECONDS).default(120),
    }),
  },
};
const limits =
  'The sandbox has no internet, can write only in the folder of the task and cannot change the Git history. Each command starts in the folder of the task.';
export const sandboxPrompt = `Everyday commands run without a question in a sandbox. ${limits} If the sandbox itself makes a command fail, run it once more with \`VIBER_DESKTOP_NO_SANDBOX=1 \` in front of it. The user may then be asked. Do not use that for a command that failed for another reason.`;
export const askedSandboxPrompt = `Commands that the user approves run in a sandbox where possible. ${limits} If the sandbox itself makes a command fail, run it once more with \`VIBER_DESKTOP_NO_SANDBOX=1 \` in front of it. The user is then asked again. Do not use that for a command that failed for another reason.`;
export const askedShellPrompt = `Run commands with \`run_command\` of the \`${SHELL_SERVER}\` tools (MCP). The user approves each one. ${limits} Use your own terminal tool only for what the sandbox does not allow.`;
// Everyone but Codex works within our limits here, in the copies that belong to tasks.
export const usesSandbox = (thread: Thread) =>
  thread.workspace.mode === 'worktree' &&
  ['auto', 'auto_edits', 'supervised'].includes(thread.policy);
export const shellPrompt = `Run commands with \`run_command\` of the \`${SHELL_SERVER}\` tools (MCP). It never waits for the user. ${limits} Use your own terminal tool only for what the sandbox does not allow. The user may then be asked.`;

export function shellRequest(req: Request, root: string): { request: Request; own: boolean } {
  if (req.kind !== 'mcp_tool' || req.tool !== `mcp__${SHELL_SERVER}__run_command`)
    return { request: req, own: false };
  const { command } = (req.input ?? {}) as { command?: unknown };
  if (typeof command !== 'string' || !command.trim()) return { request: req, own: false };
  const text = command.trim();
  return {
    request: { ...req, kind: 'command', summary: text, command: text, cwd: root },
    own: true,
  };
}
// The person sees a command, not the tool that ran it.
export function shellItem(body: ItemBody, cwd: string): ItemBody {
  if (body.type !== 'tool_call' || body.server !== SHELL_SERVER) return body;
  const { command } = (body.input ?? {}) as { command?: unknown };
  let result: { output?: string; exitCode?: number } = {};
  try {
    result = JSON.parse(String(body.output ?? '{}'));
  } catch {
    result = { output: String(body.output) };
  }
  return {
    type: 'command',
    command: String(command ?? ''),
    cwd,
    output: result.output ?? '',
    ...(typeof result.exitCode === 'number' ? { exitCode: result.exitCode } : {}),
    sandboxed: true,
  };
}

// Started by the shell of a CLI in place of the command. It only passes the output on.
const client = `const [url, ticket] = process.argv.slice(2);
(async () => {
  const response = await fetch(url, { method: 'POST', headers: { authorization: 'Bearer ' + ticket } });
  if (!response.ok) throw new Error('Sandbox unavailable');
  const decoder = new TextDecoder();
  let rest = '';
  let code = 1;
  for await (const chunk of response.body) {
    rest += decoder.decode(chunk, { stream: true });
    for (let at = rest.indexOf('\\n'); at >= 0; at = rest.indexOf('\\n')) {
      const message = JSON.parse(rest.slice(0, at));
      rest = rest.slice(at + 1);
      if (message.output) process.stdout.write(message.output);
      if ('exit' in message) code = message.exit ?? 1;
    }
  }
  process.exitCode = code;
})().catch((error) => {
  process.stderr.write(error.message + '\\n');
  process.exitCode = 1;
});
`;
interface Ticket {
  threadId: string;
  command: string;
}
// One open sandbox per task that needs it. It lasts as long as the turn.
export class Sandboxes implements ToolServer {
  readonly name = SHELL_SERVER;
  readonly path = '/mcp/shell';
  readonly tools = describeTools(tools);
  // Set once the server listens.
  baseUrl = '';
  private readonly keys = new TaskKeys();
  private readonly open = new Map<string, Promise<CommandSandbox | undefined>>();
  // Closed ones whose processes still hold the folder of their task.
  private readonly ending = new Set<Promise<void>>();
  private readonly tickets = new Map<string, Ticket>();
  constructor(
    private readonly storage: Pick<SqliteCoreStorage, 'getThread'>,
    private readonly provider: () => SandboxProvider | undefined,
    private readonly privateFile: string,
    private readonly clientPath: string,
  ) {}

  // Outside automatic mode the tool runs only what the person has just allowed.
  private readonly permits = new Map<string, string[]>();
  permit(threadId: string, command: string) {
    this.permits.set(threadId, [...(this.permits.get(threadId) ?? []), command]);
  }
  private spend(threadId: string, command: string) {
    const left = this.permits.get(threadId) ?? [];
    const at = left.indexOf(command);
    if (at >= 0) left.splice(at, 1);
    return at >= 0;
  }

  private checked?: { ready: boolean; at: number };
  async isReady() {
    if (!this.checked || Date.now() - this.checked.at > (this.checked.ready ? 600_000 : 60_000))
      this.checked = { ready: (await this.status()).state === 'ready', at: Date.now() };
    return this.checked.ready;
  }
  async status(): Promise<SandboxStatus> {
    return { state: (await this.provider()?.state()) ?? 'unavailable' };
  }
  async setUp(): Promise<SandboxStatus> {
    if ((await this.status()).state === 'unavailable')
      throw new ViberError('INVALID_STATE', 'The sandbox needs Codex and Git for Windows');
    await this.provider()?.setUp();
    this.checked = undefined;
    return this.status();
  }
  server(thread: Thread) {
    return this.keys.config(this, this.baseUrl, thread.id, (MAX_WAIT_SECONDS + 60) * 1000);
  }
  knows(key: string | undefined) {
    return !!this.keys.find(key);
  }
  caller(key: string | undefined) {
    const id = this.keys.find(key);
    const thread = id ? this.storage.getThread(id) : null;
    return thread && usesSandbox(thread) && ['running', 'awaiting_approval'].includes(thread.status)
      ? thread
      : undefined;
  }
  // Resolves to nothing when this computer has no working sandbox. Then commands ask as usual.
  start(thread: Thread): Promise<CommandSandbox | undefined> {
    const known = this.open.get(thread.id);
    if (known) return known;
    const opening = (async () => {
      const provider = this.provider();
      if (!provider || !(await this.isReady())) return undefined;
      return provider.open(thread.workspace.path, this.privateFile).catch(() => undefined);
    })();
    this.open.set(thread.id, opening);
    return opening;
  }
  // False also when it did not open or lacks a program. Then the command asks as usual.
  async holds(thread: Thread, programs: string[]) {
    const sandbox = await this.start(thread);
    return !!sandbox && (await sandbox.has(programs));
  }
  // A command for the shell of the CLI that has the given one executed in the sandbox.
  async wrap(thread: Thread, command: string, programs: string[]) {
    if (!(await this.holds(thread, programs))) return undefined;
    writeFileSync(this.clientPath, client, 'utf8');
    const ticket = randomBytes(24).toString('hex');
    this.tickets.set(ticket, { threadId: thread.id, command });
    const quoted = [process.execPath, this.clientPath].map((p) => `"${p.replaceAll('\\', '/')}"`);
    return `${quoted.join(' ')} ${this.baseUrl}${SANDBOX_PATH} ${ticket}`;
  }
  // A ticket stands for one approved command and works once.
  async redeem(ticket: string | undefined) {
    const job = ticket ? this.tickets.get(ticket) : undefined;
    if (!ticket || !job) return undefined;
    this.tickets.delete(ticket);
    const sandbox = await this.open.get(job.threadId);
    return sandbox && { sandbox, command: job.command };
  }
  async call(thread: Thread, name: string, args: unknown, signal: AbortSignal) {
    if (name !== 'run_command') throw new ViberError('NOT_FOUND', `Unknown tool: ${name}`);
    const parsed = tools.run_command.input.safeParse(args);
    if (!parsed.success) throw new ViberError('VALIDATION', 'command is required');
    if (thread.policy !== 'auto' && !this.spend(thread.id, parsed.data.command))
      throw new ViberError('POLICY_DENIED', 'The user has not approved this command');
    const sandbox = await this.start(thread);
    if (!sandbox)
      throw new ViberError('INVALID_STATE', 'No sandbox here. Use your own terminal tool.');
    const { command, timeout_seconds } = parsed.data;
    const time = AbortSignal.timeout(timeout_seconds * 1000);
    let output = '';
    const exitCode = await sandbox.run(
      command,
      (text) => {
        output += text;
        // The beginning names the problem and the end the result.
        if (output.length > OUTPUT * 2)
          output = `${output.slice(0, OUTPUT / 2)}\n…\n${output.slice(-OUTPUT / 2)}`;
      },
      AbortSignal.any([signal, time]),
    );
    return { output, exitCode: exitCode ?? null, ...(time.aborted ? { timedOut: true } : {}) };
  }
  async close(threadId: string) {
    const sandbox = this.open.get(threadId);
    this.open.delete(threadId);
    this.permits.delete(threadId);
    for (const [ticket, job] of this.tickets)
      if (job.threadId === threadId) this.tickets.delete(ticket);
    if (!sandbox) return;
    const ending = sandbox.then((s) => s?.close()).catch(() => {});
    this.ending.add(ending);
    await ending;
    this.ending.delete(ending);
  }
  // One that still opens may take long. It ends by itself once Viber Desktop is gone.
  async closeAll() {
    for (const id of [...this.open.keys()]) void this.close(id);
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<void>((done) => {
      timer = setTimeout(done, 8000);
    });
    await Promise.race([Promise.all(this.ending), late]);
    clearTimeout(timer);
  }
}
