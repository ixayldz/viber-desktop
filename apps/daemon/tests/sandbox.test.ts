import { execFile, execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { connect, gitBash, runner } from '@viber-desktop/adapter-codex';
import type { AdapterSink, CommandSandbox, SandboxProvider } from '@viber-desktop/adapter-sdk';
import type { ApprovalRequest } from '@viber-desktop/contracts';
import { describe, expect, it, vi } from 'vitest';
import { shellItem } from '../src/sandbox.js';
import { type Loose, open, repo, type Script, ScriptedAdapter, temp } from './helpers.js';

// The daemon of the test answers from this process, so waiting may not block it.
const shell = (script: string) =>
  new Promise<string>((done, fail) =>
    execFile(bash ?? 'bash', ['-c', script], { timeout: 20000 }, (error, stdout) =>
      error ? fail(error) : done(stdout),
    ),
  );
const bash = process.platform === 'win32' ? gitBash() : '/bin/bash';
// The runner without a sandbox around it. Its answers about the limits come from the test.
function start(cwd: string, privateFile = join(cwd, 'missing')) {
  return spawn(process.execPath, ['-e', runner], {
    cwd,
    windowsHide: true,
    env: { ...process.env, VIBER_DESKTOP_SHELL: bash, VIBER_DESKTOP_PRIVATE: privateFile },
    stdio: ['pipe', 'pipe', 'ignore'],
  });
}
const local = (cwd: string, owner = 'somebody-else') => {
  const child = start(cwd);
  // The parent folder is writable here, which a real sandbox forbids.
  const { stdout } = child;
  const original = stdout.on.bind(stdout);
  stdout.on = ((event: string, handler: (chunk: Buffer) => void) =>
    original(event, (chunk: Buffer) =>
      handler(
        event === 'data'
          ? Buffer.from(chunk.toString().replace('"writesOutside":true', '"writesOutside":false'))
          : chunk,
      ),
    )) as typeof stdout.on;
  return connect(child, owner);
};
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe('the process inside the sandbox', () => {
  it('runs commands one after another and at the same time', async () => {
    const cwd = temp();
    const sandbox = await local(cwd);
    let output = '';
    const run = (command: string) => sandbox.run(command, (text) => (output += text));
    expect(await run('printf "%s" "ğüş €" && exit 3')).toBe(3);
    expect(output).toBe('ğüş €');
    expect(await run(`node -e 'process.stdout.write("a\\"b $HOME")' > "a b.txt"`)).toBe(0);
    expect(existsSync(join(cwd, 'a b.txt'))).toBe(true);
    // Each of the two ends only while the other one runs.
    const meet = (mine: string, other: string) =>
      run(
        `touch ${mine}; for i in $(seq 200); do [ -e ${other} ] && exit 0; sleep 0.1; done; exit 9`,
      );
    expect(await Promise.all([meet('a', 'b'), meet('b', 'a'), run('false')])).toEqual([0, 0, 1]);
    expect(await sandbox.has(['node', 'ls'])).toBe(true);
    expect(await sandbox.has(['node', 'no-such-program'])).toBe(false);
    await sandbox.close();
    expect(await run('true')).toBeUndefined();
  }, 30000);

  it('ends everything a command has started', async () => {
    const cwd = temp();
    const pid = async (name: string) =>
      vi.waitFor(
        () => {
          const id = Number(readFileSync(join(cwd, name), 'utf8'));
          if (!id) throw new Error('not written yet');
          return id;
        },
        { timeout: 15000 },
      );
    const wait = (name: string) =>
      `node -e 'fs.writeFileSync("${name}",String(process.pid));setInterval(()=>{},1000)'`;
    const sandbox = await local(cwd);
    const abort = new AbortController();
    const stopped = sandbox.run(wait('one'), () => {}, abort.signal);
    const first = await pid('one');
    abort.abort();
    expect(await stopped).not.toBe(0);
    await vi.waitFor(() => expect(alive(first)).toBe(false), { timeout: 5000 });
    void sandbox.run(wait('two'), () => {});
    const second = await pid('two');
    await sandbox.close();
    await vi.waitFor(() => expect(alive(second)).toBe(false), { timeout: 5000 });
  }, 60000);

  it('stays closed when a limit does not hold', async () => {
    const cwd = temp();
    writeFileSync(join(cwd, 'token'), 'secret');
    await expect(connect(start(cwd), 'somebody-else')).rejects.toThrow('limits do not hold');
    await expect(connect(start(cwd, join(cwd, 'token')), 'somebody-else')).rejects.toThrow(
      'limits do not hold',
    );
    const me = execFileSync(process.execPath, ['-p', 'os.userInfo().username']).toString().trim();
    await expect(local(cwd, me)).rejects.toThrow('limits do not hold');
  }, 30000);
});

it('shows a command of the shell tool as a command', () => {
  const body = {
    type: 'tool_call' as const,
    server: 'viber_desktop_shell',
    tool: 'run_command',
    input: { command: 'pnpm test' },
    output: JSON.stringify({ output: 'ok', exitCode: 0 }),
    readOnly: false,
  };
  expect(shellItem(body, '/task')).toEqual({
    type: 'command',
    command: 'pnpm test',
    cwd: '/task',
    output: 'ok',
    exitCode: 0,
    sandboxed: true,
  });
  expect(shellItem({ ...body, server: 'other' }, '/task')).toMatchObject({ type: 'tool_call' });
});

class Shelled extends ScriptedAdapter {
  sandbox?: SandboxProvider;
  constructor(script: Script, sandbox: CommandSandbox | undefined, rewrites: boolean) {
    super(script, script, 'claude');
    const caps = this.capabilities;
    this.capabilities = () => ({ ...caps(), enforcesSandbox: false, rewritesCommands: rewrites });
    this.sandbox = {
      state: async () => (sandbox ? 'ready' : 'setup'),
      setUp: async () => {},
      open: async () => {
        if (!sandbox) throw new Error('none');
        return sandbox;
      },
    };
  }
}
const command = (sink: AdapterSink, cwd: string, text: string) =>
  sink.requestApproval({
    kind: 'command',
    summary: text,
    command: text,
    cwd,
    options: ['allow_once', 'deny'],
    providerRef: 1,
  });
const fake = () => {
  const ran: string[] = [];
  const sandbox: CommandSandbox = {
    has: async (programs) => !programs.includes('pnpm'),
    run: async (text, output) => {
      ran.push(text);
      output(`ran ${text}`);
      return 7;
    },
    close: async () => {
      ran.push('closed');
    },
  };
  return { ran, sandbox };
};

it('runs everyday commands without a question and asks about the risky ones', async () => {
  const { ran, sandbox } = fake();
  const seen: Loose = {};
  const adapter = new Shelled(
    async (_, { cwd }, _text, sink) => {
      seen.sandboxed = await command(sink, cwd, 'node build.mjs');
      seen.shell = await shell(`${seen.sandboxed.command}; echo "=$?"`);
      seen.again = await shell(`${seen.sandboxed.command} 2>&1; true`);
      seen.job = await command(sink, cwd, 'pnpm test');
      seen.marked = await command(sink, cwd, 'VIBER_DESKTOP_NO_SANDBOX=1 npx vitest run');
      seen.commit = await command(sink, cwd, 'git add . && git commit -m "Work"');
      seen.blocked = await command(sink, cwd, 'rm -rf ~');
      seen.push = await command(sink, cwd, 'git push');
      seen.unknown = await command(sink, cwd, 'VIBER_DESKTOP_NO_SANDBOX=1 node build.mjs');
    },
    sandbox,
    true,
  );
  const { call, project, settled } = await open([adapter]);
  const projectId = await project(await repo());
  const { id: threadId } = await call('thread.start', {
    projectId,
    provider: 'claude',
    policy: 'auto',
    input: { text: 'go' },
  });
  const next = (text: string) =>
    vi.waitFor(
      async () => {
        const { pendingApprovals } = await call('thread.get', { threadId });
        const found = pendingApprovals.find((a: ApprovalRequest) => a.command === text);
        if (!found) throw new Error('not asked yet');
        return found as ApprovalRequest;
      },
      { timeout: 20000, interval: 50 },
    );
  const push = await next('git push');
  expect(push.reason).toBe('publish');
  await call('approval.respond', { approvalId: push.id, decision: 'deny' });
  // The mark is not part of what the person approves.
  const unknown = await next('node build.mjs');
  expect(unknown.reason).toBe('unknown');
  await call('approval.respond', { approvalId: unknown.id, decision: 'allow_once' });
  const { items } = await settled(threadId);
  expect(items.filter((i) => i.type === 'approval')).toHaveLength(2);
  expect(seen.sandboxed).toMatchObject({ decision: 'allow_once', decidedBy: 'rule:sandbox' });
  expect(seen.shell).toBe('ran node build.mjs=7\n');
  expect(seen.again).toContain('Sandbox unavailable');
  // Not found inside the sandbox, but an everyday job all the same.
  expect(seen.job).toEqual({ decision: 'allow_once', decidedBy: 'rule:automatic' });
  expect(seen.marked).toMatchObject({ decision: 'allow_once', command: 'npx vitest run' });
  expect(seen.commit).toMatchObject({ decision: 'allow_once', decidedBy: 'rule:automatic' });
  expect(seen.blocked).toMatchObject({ decision: 'deny', decidedBy: 'rule:builtin-rm-root' });
  expect(seen.push.decision).toBe('deny');
  expect(seen.unknown).toMatchObject({ decision: 'allow_once', command: 'node build.mjs' });
  await vi.waitFor(() => expect(ran).toEqual(['node build.mjs', 'closed']));
}, 60000);

it('asks in the other modes and keeps what is allowed within limits', async () => {
  const { ran, sandbox } = fake();
  const seen: Loose = {};
  const ask = (sink: AdapterSink, cwd: string, text: string) =>
    sink.requestApproval({
      kind: 'command',
      summary: text,
      command: text,
      cwd,
      options: ['allow_once', 'allow_session', 'deny'],
      providerRef: 1,
    });
  const adapter = new Shelled(
    async (_, { cwd, systemPromptAppend }, _text, sink) => {
      seen.prompt = systemPromptAppend;
      seen.first = await ask(sink, cwd, 'node build.mjs');
      seen.output = await shell(`${seen.first.command}; echo "=$?"`);
      // Allowed for this session, but only within the limits.
      seen.again = await ask(sink, cwd, 'node build.mjs');
      seen.marked = await ask(sink, cwd, 'VIBER_DESKTOP_NO_SANDBOX=1 node build.mjs');
      seen.denied = await ask(sink, cwd, 'node other.mjs');
      seen.missing = await ask(sink, cwd, 'pnpm test');
    },
    sandbox,
    true,
  );
  const { call, project, settled } = await open([adapter]);
  const projectId = await project(await repo());
  const { id: threadId } = await call('thread.start', {
    projectId,
    provider: 'claude',
    policy: 'supervised',
    input: { text: 'go' },
  });
  const cards: Loose[] = [];
  const answer = async (decision: string) => {
    const card = await vi.waitFor(
      async () => {
        const { pendingApprovals } = await call('thread.get', { threadId });
        if (!pendingApprovals[0]) throw new Error('not asked yet');
        return pendingApprovals[0];
      },
      { timeout: 20000, interval: 50 },
    );
    cards.push([card.command, Boolean(card.sandboxed)]);
    await call('approval.respond', { approvalId: card.id, decision });
  };
  for (const decision of ['allow_session', 'deny', 'deny', 'allow_once']) await answer(decision);
  await settled(threadId);
  expect(cards).toEqual([
    ['node build.mjs', true],
    ['node build.mjs', false],
    ['node other.mjs', true],
    // The sandbox has no pnpm here, and the card does not promise it.
    ['pnpm test', false],
  ]);
  expect(seen.prompt).toContain('Commands that the user approves run in a sandbox');
  expect(seen.output).toBe('ran node build.mjs=7\n');
  expect(seen.again.command).toContain('/sandbox/run');
  expect(seen.marked.decision).toBe('deny');
  expect(seen.denied.command).toBeUndefined();
  expect(seen.missing).toMatchObject({ decision: 'allow_once' });
  expect(seen.missing.command).toBeUndefined();
  await vi.waitFor(() => expect(ran).toEqual(['node build.mjs', 'closed']));
}, 60000);

it('runs the tool for the sandbox only after a yes outside automatic mode', async () => {
  const { ran, sandbox } = fake();
  const seen: Loose[] = [];
  const adapter = new Shelled(
    async (_, opts, _text, sink) => {
      const server = opts.mcpServers.find((s) => s.name === 'viber_desktop_shell');
      if (!server || !('url' in server)) throw new Error('no shell tool');
      const args = { command: 'python main.py' };
      const run = async () => {
        const params = { name: 'run_command', arguments: args };
        const res = await fetch(server.url, {
          method: 'POST',
          headers: { ...server.headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params }),
        });
        seen.push(((await res.json()) as Loose).result);
      };
      await run();
      await sink.requestApproval({
        kind: 'mcp_tool',
        summary: 'run_command',
        tool: 'mcp__viber_desktop_shell__run_command',
        input: args,
        options: ['allow_once', 'deny'],
        providerRef: 1,
      });
      await run();
      await run();
    },
    sandbox,
    false,
  );
  const { call, project, settled } = await open([adapter]);
  const projectId = await project(await repo());
  const start = { projectId, provider: 'claude', policy: 'auto_edits', input: { text: 'go' } };
  const { id: threadId } = await call('thread.start', start);
  const card = await vi.waitFor(
    async () => {
      const { pendingApprovals } = await call('thread.get', { threadId });
      if (!pendingApprovals[0]) throw new Error('not asked yet');
      return pendingApprovals[0];
    },
    { timeout: 20000, interval: 50 },
  );
  expect(card).toMatchObject({ kind: 'command', command: 'python main.py', sandboxed: true });
  await call('approval.respond', { approvalId: card.id, decision: 'allow_once' });
  await settled(threadId);
  expect(seen.map((r) => Boolean(r.isError))).toEqual([true, false, true]);
  await vi.waitFor(() => expect(ran).toEqual(['python main.py', 'closed']));
}, 60000);

it('asks about unknown commands without a sandbox and in the folder of the person', async () => {
  const seen: Loose[] = [];
  const script: Script = async (_, { cwd }, _text, sink) => {
    seen.push(await command(sink, cwd, 'pnpm test'));
    seen.push(await command(sink, cwd, 'node build.mjs'));
  };
  const { call, project, settled } = await open([new Shelled(script, undefined, true)]);
  const projectId = await project(await repo());
  const answer = async (threadId: string, count: number) => {
    for (let i = 0; i < count; i++) {
      const id = await vi.waitFor(
        async () => {
          const { pendingApprovals } = await call('thread.get', { threadId });
          if (!pendingApprovals[0]) throw new Error('not asked yet');
          return pendingApprovals[0].id;
        },
        { timeout: 20000, interval: 50 },
      );
      await call('approval.respond', { approvalId: id, decision: 'deny' });
    }
    await settled(threadId);
    return seen.splice(0).map((d) => d.decidedBy);
  };
  const start = { projectId, provider: 'claude', policy: 'auto', input: { text: 'go' } };
  const copy = await call('thread.start', start);
  expect(await answer(copy.id, 1)).toEqual(['rule:automatic', 'user']);
  const own = await call('thread.start', { ...start, workspaceMode: 'local' });
  expect(await answer(own.id, 2)).toEqual(['user', 'user']);
}, 60000);

it('gives other providers a tool for the sandbox', async () => {
  const { ran, sandbox } = fake();
  const seen: Loose = {};
  const adapter = new Shelled(
    async (_, opts, _text, sink) => {
      const server = opts.mcpServers.find((s) => s.name === 'viber_desktop_shell');
      if (!server || !('url' in server)) throw new Error('no shell tool');
      const ask = (input: object) =>
        sink.requestApproval({
          kind: 'mcp_tool',
          summary: 'run_command',
          tool: 'mcp__viber_desktop_shell__run_command',
          input,
          options: ['allow_once', 'deny'],
          providerRef: 1,
        });
      seen.allowed = await ask({ command: 'python main.py' });
      seen.blocked = await ask({ command: 'cat ~/.ssh/id_rsa' });
      const res = await fetch(server.url, {
        method: 'POST',
        headers: { ...server.headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'run_command', arguments: { command: 'python main.py' } },
        }),
      });
      seen.result = JSON.parse(((await res.json()) as Loose).result.content[0].text);
      seen.prompt = opts.systemPromptAppend;
    },
    sandbox,
    false,
  );
  const { call, project, settled } = await open([adapter]);
  const projectId = await project(await repo());
  const { id } = await call('thread.start', {
    projectId,
    provider: 'claude',
    policy: 'auto',
    input: { text: 'go' },
  });
  const { turns } = await settled(id);
  expect(turns.at(-1).status).toBe('completed');
  expect(seen.allowed).toMatchObject({ decision: 'allow_once', decidedBy: 'rule:sandbox' });
  expect(seen.blocked).toMatchObject({ decision: 'deny' });
  expect(seen.result).toEqual({ output: 'ran python main.py', exitCode: 7 });
  expect(seen.prompt).toContain('run_command');
  expect(ran[0]).toBe('python main.py');
}, 60000);

// Needs a computer on which the Codex sandbox is set up.
describe.runIf(process.env.VIBER_DESKTOP_LIVE === '1' && process.platform === 'win32')(
  'live',
  () => {
    it('keeps the limits of the real sandbox', async () => {
      const { CodexSandbox } = await import('@viber-desktop/adapter-codex');
      const { onlyForMe } = await import('../src/auth.js');
      // The folder for temporary files is writable inside, so the task lies where tasks really are.
      const worktrees = join(homedir(), '.viber-desktop', 'worktrees');
      mkdirSync(worktrees, { recursive: true });
      const home = mkdtempSync(join(worktrees, 'live-'));
      const cwd = join(home, 'task');
      mkdirSync(cwd);
      const token = join(home, 'token');
      writeFileSync(token, 'secret');
      onlyForMe(token);
      const sandbox = await new CodexSandbox().open(cwd, token);
      try {
        let output = '';
        const run = (text: string) => sandbox.run(text, (chunk) => (output += chunk));
        expect(await run('echo in > in.txt && echo out > ../out.txt')).not.toBe(0);
        expect(existsSync(join(cwd, 'in.txt'))).toBe(true);
        expect(existsSync(join(home, 'out.txt'))).toBe(false);
        expect(await run('cat ../token')).not.toBe(0);
        expect(output).not.toContain('secret');
        expect(await run('curl -s -m 5 https://example.com')).not.toBe(0);
        const from = Date.now();
        for (let i = 0; i < 5; i++) expect(await run('true')).toBe(0);
        expect(Date.now() - from).toBeLessThan(3000);
      } finally {
        await sandbox.close();
        rmSync(home, { recursive: true, force: true });
      }
    }, 60000);
  },
);
