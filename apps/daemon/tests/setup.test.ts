import { spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ClaudeAdapter } from '@viber-desktop/adapter-claude';
import { killOrphans, killTree } from '@viber-desktop/adapter-sdk';
import type { Item, SetupStatus, Thread, TrustStatus } from '@viber-desktop/contracts';
import { collectWorktree, copyIgnoredFiles, git, localOnlyEnvFiles } from '@viber-desktop/git';
import { afterEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { type RunningDaemon, startDaemon } from '../src/index.js';
import {
  parseConfig,
  runSetupCommand,
  SETUP_FILE,
  saveSetup,
  setupEnv,
  setupStatus,
  suggestCommands,
} from '../src/project-setup.js';

const dirs: string[] = [];
const daemons = new Set<RunningDaemon>();
const sockets: WebSocket[] = [];
afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.close();
  for (const d of daemons) await d.stop();
  daemons.clear();
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 });
});
function temp() {
  const dir = mkdtempSync(join(tmpdir(), 'viber-desktop-setup-'));
  dirs.push(dir);
  return dir;
}
function put(root: string, files: Record<string, string>) {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(root, name, '..'), { recursive: true });
    writeFileSync(join(root, name), text);
  }
}
async function repo(files: Record<string, string>) {
  const root = temp();
  put(root, files);
  await git(root, ['init', '-b', 'dev']);
  await git(root, ['config', 'core.autocrlf', 'false']);
  await git(root, ['add', '-A']);
  const author = ['-c', 'user.name=Viber Desktop', '-c', 'user.email=test@example.invalid'];
  await git(root, [...author, 'commit', '--allow-empty', '-m', 'initial']);
  return root;
}
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const node = (code: string) => `node -e "${code}"`;

describe('project setup file', () => {
  it('reads comments and trailing commas without touching strings', () => {
    const config = parseConfig(`\uFEFF{
      // install
      "setup": ["curl http://localhost/a,]", /* two */ "echo \\"//x\\"",],
      "worktree": { "copy": [".env.local"], },
    }`);
    expect(config.setup).toEqual(['curl http://localhost/a,]', 'echo "//x"']);
    expect(config.worktree?.copy).toEqual(['.env.local']);
  });
  it.each([
    '{"setup":"pnpm i"}',
    '{"setup":["a\\nb"]}',
    '{"worktree":{"copy":["../secret"]}}',
    '{"worktree":{"copy":["C:/secret"]}}',
    '{"env":{"passthrough":["A B"]}}',
    '{',
  ])('rejects %s', (text) => {
    expect(() => parseConfig(text)).toThrow('Invalid project configuration');
  });
  it('saves without dropping other settings and refuses stale or commented files', async () => {
    const root = await repo({ 'pnpm-lock.yaml': '', '.gitignore': '.env.local\n' });
    put(root, { '.env.local': 'A=1' });
    const first = await setupStatus(root);
    expect(first).toMatchObject({
      configured: false,
      editable: true,
      suggested: { commands: ['pnpm install --frozen-lockfile'], copy: ['.env.local'] },
    });
    put(root, { [SETUP_FILE]: '{"check":["pnpm test"],"worktree":{"keep":1}}' });
    expect(() => saveSetup(root, first.revision, { commands: [], copy: [] })).toThrow('changed');
    const { revision } = await setupStatus(root);
    saveSetup(root, revision, { commands: ['npm ci'], copy: ['.env.local'] });
    expect(JSON.parse(readFileSync(join(root, SETUP_FILE), 'utf8'))).toEqual({
      check: ['pnpm test'],
      setup: ['npm ci'],
      worktree: { keep: 1, copy: ['.env.local'] },
    });
    put(root, { [SETUP_FILE]: '{ // mine\n"setup": [] }' });
    const commented = await setupStatus(root);
    expect(commented).toMatchObject({ configured: true, editable: false });
    expect(() => saveSetup(root, commented.revision, { commands: [], copy: [] })).toThrow('hand');
  });
  it('suggests nothing for a folder without lockfiles and keeps secrets out of the environment', () => {
    expect(suggestCommands(temp())).toEqual([]);
    const source = {
      PATH: 'p',
      NPM_TOKEN: 't',
      OPENAI_API_KEY: 'k',
      GIT_DIR: 'g',
      VIBER_DESKTOP_HOME: 'd',
      npm_config_x: 'n',
      CI: '1',
    };
    expect(setupEnv([], source)).toEqual({ PATH: 'p', CI: '1' });
    expect(setupEnv(['npm_token'], source)).toEqual({ PATH: 'p', CI: '1', NPM_TOKEN: 't' });
  });
});

describe('setup commands', () => {
  const run = (command: string, signal = new AbortController().signal, timeout?: number) =>
    runSetupCommand(command, temp(), process.env, signal, () => {}, timeout);
  it('uses the shell, keeps readable output and reports the exit code', async () => {
    expect(await run('echo çalıştı && exit 7')).toMatchObject({ exitCode: 7, timedOut: false });
    expect((await run('echo çalıştı')).output.trim()).toBe('çalıştı');
    const quoted = await run(`${node("console.log('a & b | c ^ !x! 100%')")} && echo "d"`);
    expect(quoted).toMatchObject({ exitCode: 0 });
    // The echo of cmd prints the quotes, a POSIX shell takes them off.
    const d = process.platform === 'win32' ? '"d"' : 'd';
    expect(quoted.output.replace(/\s+/g, ' ').trim()).toBe(`a & b | c ^ !x! 100% ${d}`);
    const missing = await run('viber-desktop-missing-command');
    expect(missing.exitCode).toBeGreaterThan(0);
    expect(missing.output).toContain('viber-desktop-missing-command');
    expect(missing.output).not.toContain('\uFFFD');
  });
  it('ends the whole process tree on timeout', async () => {
    const cwd = temp();
    const code = "require('fs').writeFileSync('pid',String(process.pid));setInterval(()=>{},999)";
    const signal = new AbortController().signal;
    const result = await runSetupCommand(node(code), cwd, process.env, signal, () => {}, 1500);
    expect(result).toMatchObject({ timedOut: true });
    expect(result.exitCode).toBeUndefined();
    const pid = Number(readFileSync(join(cwd, 'pid'), 'utf8'));
    await vi.waitFor(() => expect(alive(pid)).toBe(false), { timeout: 5000 });
  }, 20000);
});

describe('worktree files', () => {
  async function worktree(files: Record<string, string>) {
    const root = await repo(files);
    const path = join(temp(), 'wt');
    const id = `thr_${'0'.repeat(26)}`;
    await git(root, ['worktree', 'add', '-b', `viber-desktop/${id}`, '--', path]);
    const thread = {
      id,
      status: 'archived',
      archivedAt: 1,
      workspace: { mode: 'worktree', path, branch: `viber-desktop/${id}` },
    } as Thread;
    return { root, path, collect: () => collectWorktree(thread, root, Date.now()) };
  }
  it('copies only ignored regular files and never follows links', async () => {
    const { root, path } = await worktree({
      '.gitignore': '.env*\nlinked\napps/web/.env\n',
      'tracked.txt': 'old',
      'apps/web/index.ts': '',
    });
    const outside = temp();
    put(outside, { '.env': 'outside' });
    symlinkSync(outside, join(root, 'linked'), 'junction');
    put(root, { '.env.local': 'A=1', 'apps/web/.env': 'B=2', 'open.json': '{}' });
    const names = ['.env.local', 'apps/web/.env', '.env.none', 'open.json', 'tracked.txt'];
    const results = await copyIgnoredFiles(root, path, [...names, 'linked/.env', '.git/config']);
    expect(results.map((r) => r.result)).toEqual([
      'copied',
      'copied',
      'missing',
      'not_ignored',
      'not_ignored',
      'unsafe',
      'unsafe',
    ]);
    expect(readFileSync(join(path, 'apps/web/.env'), 'utf8')).toBe('B=2');
    expect(await git(path, ['status', '--porcelain'])).toBe('');
    // The destination side must not escape through a link either.
    put(root, { 'gone/.env': 'C=3' });
    symlinkSync(outside, join(path, 'gone'), 'junction');
    expect(await copyIgnoredFiles(root, path, ['gone/.env'])).toEqual([
      { path: 'gone/.env', result: 'unsafe' },
    ]);
    expect(readFileSync(join(outside, '.env'), 'utf8')).toBe('outside');
    expect(await localOnlyEnvFiles(root)).toEqual(
      expect.arrayContaining(['.env.local', 'apps/web/.env']),
    );
  });
  it('collects installed packages without touching what they link to', async () => {
    const { root, path, collect } = await worktree({ '.gitignore': 'node_modules/\n.env\nout/\n' });
    const outside = temp();
    put(outside, { 'keep.txt': 'keep' });
    put(root, { '.env': 'A=1' });
    put(path, { '.env': 'A=2', 'node_modules/a/index.js': '' });
    symlinkSync(outside, join(path, 'node_modules/linked'), 'junction');
    expect(await collect()).toBe(false);
    put(path, { '.env': 'A=1', 'out/report.txt': 'mine' });
    expect(await collect()).toBe(false);
    rmSync(join(path, 'out'), { recursive: true });
    expect(await collect()).toBe(true);
    expect(existsSync(path)).toBe(false);
    expect(readFileSync(join(outside, 'keep.txt'), 'utf8')).toBe('keep');
  });
});

describe('task setup', () => {
  async function boot(homeDir = temp()) {
    const scenariosDir = fileURLToPath(
      new URL('../../../fixtures/mock-scenarios', import.meta.url),
    );
    const d = await startDaemon({ homeDir, port: 0, scenariosDir });
    daemons.add(d);
    const ws = new WebSocket(d.wsUrl);
    sockets.push(ws);
    await once(ws, 'open');
    let id = 0;
    function call<T>(method: string, params: unknown): Promise<T> {
      const mine = ++id;
      return new Promise((resolve, reject) => {
        ws.on('message', function receive(raw) {
          const msg = JSON.parse(raw.toString());
          if (msg.id !== mine) return;
          ws.off('message', receive);
          if (msg.error) reject(new Error(msg.error.message));
          else resolve(msg.result as T);
        });
        ws.send(JSON.stringify({ jsonrpc: '2.0', id: mine, method, params }));
      });
    }
    await call('hello', { clientName: 'tests', protocolVersion: 1, token: d.localToken });
    async function trust(projectId: string) {
      const info = await call<TrustStatus>('project.trustStatus', { projectId });
      await call('project.trust', { projectId, fingerprint: info.fingerprint });
      return info;
    }
    const start = (projectId: string, text = 'hello', provider = 'mock') =>
      call<Thread>('thread.start', {
        projectId,
        provider,
        workspaceMode: 'worktree',
        input: { text },
      });
    const status = (threadId: string, wanted: Thread['status']) =>
      vi.waitFor(() => expect(d.storage.getThread(threadId)?.status).toBe(wanted), {
        timeout: 15000,
      });
    const items = <K extends Item['type']>(threadId: string, type: K) =>
      d.storage.listItems(threadId).filter((i) => i.type === type) as Extract<Item, { type: K }>[];
    return { d, homeDir, call, trust, start, status, items };
  }
  const config = (value: unknown) => ({ [SETUP_FILE]: JSON.stringify(value) });

  it.runIf(process.platform === 'win32')(
    'ends only what the stopped command left',
    async () => {
      const wait = 'setInterval(() => {}, 1000)';
      const run = (code: string) =>
        spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'pipe', 'ignore'] });
      // Another program of Viber Desktop, such as the model of a second task.
      const other = run(wait);
      const command = run(wait);
      // One whose parent is gone, as after a stop.
      const parent = run(
        `const p=require('child_process').spawn(process.execPath,['-e','${wait}'],{detached:true,stdio:'ignore'});p.unref();console.log(p.pid)`,
      );
      const lost = Number(String((await once(parent.stdout, 'data'))[0]));
      if (parent.exitCode === null) await once(parent, 'exit');
      const settle = () => new Promise((done) => setTimeout(done, 500));
      try {
        await killOrphans(await killTree(command));
        await settle();
        expect(alive(command.pid as number)).toBe(false);
        expect(alive(other.pid as number)).toBe(true);
        // Older than the stop: only its parent has the number of an ended process.
        const ids = [parent.pid as number];
        await killOrphans({ ids, since: Date.now() });
        await settle();
        expect(alive(lost)).toBe(true);
        await killOrphans({ ids, since: Date.now() - 60_000 });
        await settle();
        expect(alive(lost)).toBe(false);
      } finally {
        other.kill();
        if (alive(lost)) process.kill(lost);
      }
    },
    // Three questions to PowerShell, and each may take 30 seconds on a busy computer.
    120_000,
  );
  it('leaves nothing running when it is stopped while the command still starts', async () => {
    const root = temp();
    const stop = async (delay: number) => {
      // Renamed when complete: a program ended while it writes would leave an empty file.
      const code = `const f=require('fs');f.writeFileSync('${delay}.new',''+process.pid);f.renameSync('${delay}.new','${delay}.pid');setInterval(()=>{},1000)`;
      await runSetupCommand(node(code), root, process.env, AbortSignal.timeout(delay), () => {});
      return join(root, `${delay}.pid`);
    };
    // Stopped at different moments between the start of the shell and that of the program.
    const files = await Promise.all([20, 60, 100, 150, 220, 300, 450, 700].map(stop));
    const left = () => files.filter((f) => existsSync(f) && alive(Number(readFileSync(f, 'utf8'))));
    await new Promise((done) => setTimeout(done, 1000));
    await vi.waitFor(() => expect(left()).toEqual([]), { timeout: 30_000, interval: 500 });
  }, 60_000);
  it('needs approval, then installs and copies before the agent starts', async () => {
    const root = await repo({ '.gitignore': '.env.local\n', 'package-lock.json': '{}' });
    const { d, call, trust, start, status, items } = await boot();
    const { id: projectId } = await call<{ id: string }>('project.add', { rootPath: root });

    const plain = await start(projectId);
    await status(plain.id, 'idle');
    expect(items(plain.id, 'notice').some((n) => n.text.includes('npm ci'))).toBe(true);

    put(root, { '.env.local': 'A=1' });
    const before = await call<SetupStatus>('setup.status', { projectId });
    const code = "require('fs').writeFileSync('ready.txt',process.cwd());console.log('kuruldu')";
    await call('setup.save', {
      projectId,
      revision: before.revision,
      commands: [node(code)],
      copy: ['.env.local', 'missing.env'],
    });
    const blocked = await start(projectId);
    await status(blocked.id, 'error');
    expect(existsSync(join(blocked.workspace.path, 'ready.txt'))).toBe(false);
    expect(items(blocked.id, 'command')).toHaveLength(0);

    const info = await trust(projectId);
    expect(info.setup).toEqual({
      commands: [node(code)],
      copy: ['.env.local', 'missing.env'],
      passthrough: [],
      verify: [],
    });
    const thread = await start(projectId);
    expect(thread).toMatchObject({ status: 'preparing', workspace: { setupPending: true } });
    await status(thread.id, 'idle');
    const { path } = thread.workspace;
    expect(readFileSync(join(path, 'ready.txt'), 'utf8').toLowerCase()).toBe(path.toLowerCase());
    expect(readFileSync(join(path, '.env.local'), 'utf8')).toBe('A=1');
    expect(existsSync(join(root, 'ready.txt'))).toBe(false);
    expect(items(thread.id, 'command')).toMatchObject([
      { status: 'completed', exitCode: 0, output: expect.stringContaining('kuruldu') },
    ]);
    expect(items(thread.id, 'notice').map((n) => n.level)).toEqual(
      expect.arrayContaining(['info', 'warn']),
    );
    const order = d.storage.listItems(thread.id).map((i) => i.type);
    expect(order.indexOf('command')).toBeLessThan(order.indexOf('agent_message'));
    expect(d.storage.getThread(thread.id)?.workspace.setupPending).toBeUndefined();
    // A follow-up turn uses the ready directory as it is.
    await call('turn.start', { threadId: thread.id, input: { text: 'again' } });
    await status(thread.id, 'idle');
    expect(items(thread.id, 'command')).toHaveLength(1);
  }, 40000);

  it('stops before the agent on failure and can retry or continue without setup', async () => {
    const root = await repo({});
    put(root, config({ setup: [node('process.exit(4)'), 'echo never'] }));
    const { d, call, trust, start, status, items } = await boot();
    const { id: projectId } = await call<{ id: string }>('project.add', { rootPath: root });
    await trust(projectId);
    const thread = await start(projectId, 'first request');
    const failed = async () => {
      await status(thread.id, 'error');
      expect(d.storage.getThread(thread.id)?.workspace.setupPending).toBe(true);
      expect(items(thread.id, 'agent_message')).toHaveLength(0);
    };
    await failed();
    expect(items(thread.id, 'command')).toMatchObject([{ status: 'failed', exitCode: 4 }]);
    expect(items(thread.id, 'error')[0]?.message).toContain('çıkış kodu 4');

    await call('thread.resumeSetup', { threadId: thread.id });
    await failed();
    expect(items(thread.id, 'command')).toHaveLength(2);

    await call('thread.resumeSetup', { threadId: thread.id, skip: true });
    await status(thread.id, 'idle');
    expect(items(thread.id, 'command')).toHaveLength(2);
    expect(items(thread.id, 'agent_message')[0]?.text).toContain('first request');
    await expect(call('thread.resumeSetup', { threadId: thread.id })).rejects.toThrow();
  }, 40000);

  it('stops a running setup, keeps queued messages out and recovers after a restart', async () => {
    const wait = "require('fs').writeFileSync('pid',String(process.pid));setTimeout(()=>{},60000)";
    const root = await repo({});
    put(root, config({ setup: [node(wait)] }));
    const first = await boot();
    const { id: projectId } = await first.call<{ id: string }>('project.add', { rootPath: root });
    await first.trust(projectId);
    const thread = await first.start(projectId);
    const pidFile = join(thread.workspace.path, 'pid');
    async function running() {
      await vi.waitFor(
        () => expect(existsSync(pidFile) && readFileSync(pidFile, 'utf8')).toBeTruthy(),
        {
          timeout: 40000,
        },
      );
      return Number(readFileSync(pidFile, 'utf8'));
    }
    let pid = await running();
    const queued = await first.call<{ steered: boolean }>('turn.steer', {
      threadId: thread.id,
      input: { text: 'later' },
    });
    expect(queued.steered).toBe(false);
    await first.call('turn.interrupt', { threadId: thread.id });
    await first.status(thread.id, 'interrupted');
    expect(alive(pid)).toBe(false);
    expect(first.items(thread.id, 'agent_message')).toHaveLength(0);
    expect(first.d.storage.getThread(thread.id)?.workspace.setupPending).toBe(true);

    rmSync(pidFile);
    await first.call('thread.resumeSetup', { threadId: thread.id });
    pid = await running();
    const began = Date.now();
    await first.d.stop();
    daemons.delete(first.d);
    expect(Date.now() - began).toBeLessThan(8000);
    expect(alive(pid)).toBe(false);

    put(root, config({ setup: [node("console.log('ok')")] }));
    const second = await boot(first.homeDir);
    await second.status(thread.id, 'interrupted');
    await second.trust(projectId);
    // Any new message finishes the setup first.
    await second.call('turn.start', { threadId: thread.id, input: { text: 'continue' } });
    await second.status(thread.id, 'idle');
    expect(second.items(thread.id, 'command').at(-1)).toMatchObject({ exitCode: 0 });
    expect(second.items(thread.id, 'agent_message')[0]?.text).toContain('continue');
  }, 60000);

  it('accepts an uncommitted setup file for live providers and hands over unfinished setup', async () => {
    const root = await repo({});
    put(root, config({ setup: [node('process.exit(1)')] }));
    const { d, call, trust, start, status, items } = await boot();
    const received: string[] = [];
    d.adapterHost.registerAdapter(
      new ClaudeAdapter((_bin, _args, _cwd, emit) => ({
        close() {},
        async call() {
          return {};
        },
        write(msg) {
          received.push(JSON.stringify(msg));
          void emit({ type: 'result', subtype: 'success' });
        },
      })),
    );
    const { id: projectId } = await call<{ id: string }>('project.add', { rootPath: root });
    await expect(start(projectId, 'live', 'claude')).rejects.toThrow('Review project');
    await trust(projectId);
    const broken = await start(projectId, 'live', 'claude');
    await status(broken.id, 'error');
    expect(received).toHaveLength(0);

    put(root, config({ setup: ['echo ready'] }));
    await trust(projectId);
    const next = await call<Thread>('thread.handoff', {
      threadId: broken.id,
      toProvider: 'claude',
      summary: 'take over',
    });
    expect(next).toMatchObject({ status: 'preparing', workspace: { path: broken.workspace.path } });
    await status(next.id, 'idle');
    expect(items(next.id, 'command')).toMatchObject([{ exitCode: 0 }]);
    expect(received).toHaveLength(1);
    expect(d.storage.getThread(broken.id)?.workspace.setupPending).toBeUndefined();
  }, 40000);
});
