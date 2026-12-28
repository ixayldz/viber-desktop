import { existsSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import {
  type CommandSandbox,
  locate,
  nativeEnv,
  type Obj,
  probe,
  type SandboxProvider,
  spawn,
  str,
} from '@viber-desktop/adapter-sdk';
import { runner } from './sandbox-runner.js';

const START_MS = 45_000;
// Codex sets its sandbox up again for every command, which takes seconds. One process that stays
// open inside starts the next commands at once, within the same limits.
const options = ['-c', 'windows.sandbox="elevated"', '-c', 'features.prefer_mxc=false'];

// The shell that Claude Code uses on Windows as well.
export function gitBash(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const path = Object.entries(env).find(([k]) => k.toLowerCase() === 'path')?.[1] ?? '';
  const fromPath = path
    .split(delimiter)
    .filter((dir) => /[\\/]git[\\/](?:cmd|bin)[\\/]?$/i.test(dir))
    .map((dir) => join(dirname(resolve(dir)), 'bin', 'bash.exe'));
  const programs = [env.ProgramFiles, env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Programs')];
  return [
    env.CLAUDE_CODE_GIT_BASH_PATH,
    ...fromPath,
    ...programs.map((dir) => dir && join(dir, 'Git', 'bin', 'bash.exe')),
  ].find((file) => file && existsSync(file));
}
const setupMarker = () =>
  join(process.env.CODEX_HOME ?? join(homedir(), '.codex'), '.sandbox', 'setup_marker.json');

export class CodexSandbox implements SandboxProvider {
  async state() {
    if (process.platform !== 'win32' || !gitBash()) return 'unavailable';
    if ((await probe('codex', ['--version'])) === null) return 'unavailable';
    return existsSync(setupMarker()) ? 'ready' : 'setup';
  }
  async setUp() {
    const child = spawn(locate('codex'), ['sandbox', 'setup', '--elevated', '--current-user'], {
      shell: false,
      windowsHide: true,
      env: nativeEnv(),
      stdio: 'ignore',
    });
    const code = await new Promise((done) => {
      child.once('error', () => done(-1));
      child.once('close', done);
    });
    if (code !== 0 || !existsSync(setupMarker())) throw new Error('Sandbox setup did not finish');
  }
  async open(cwd: string, privateFile: string): Promise<CommandSandbox> {
    const shell = gitBash();
    if (!shell) throw new Error('Git Bash is missing');
    const code = Buffer.from(runner).toString('base64');
    const child = spawn(
      locate('codex'),
      [
        ...options,
        'sandbox',
        '-P',
        ':workspace',
        '-C',
        cwd,
        '--',
        process.execPath,
        '-e',
        `eval(Buffer.from('${code}','base64').toString())`,
      ],
      {
        shell: false,
        windowsHide: true,
        cwd,
        env: { ...nativeEnv(), VIBER_DESKTOP_SHELL: shell, VIBER_DESKTOP_PRIVATE: privateFile },
        stdio: ['pipe', 'pipe', 'ignore'],
      },
    );
    return connect(child, userInfo().username);
  }
}

interface Job {
  output: (text: string) => void;
  done: (code: number | undefined) => void;
}
export async function connect(
  child: ReturnType<typeof spawn>,
  owner: string,
  startMs = START_MS,
): Promise<CommandSandbox> {
  const jobs = new Map<number, Job>();
  let next = 0;
  const closed = new Promise<void>((done) => {
    const end = () => {
      for (const job of jobs.values()) job.done(undefined);
      jobs.clear();
      done();
    };
    child.once('error', end);
    child.once('close', end);
  });
  child.stdin?.on('error', () => {});
  const write = (message: Obj) => child.stdin?.write(`${JSON.stringify(message)}\n`);
  const close = async () => {
    // The process inside ends its commands first. Nobody outside may stop them.
    child.stdin?.end();
    const late = setTimeout(() => child.kill(), 5000);
    await closed;
    clearTimeout(late);
  };
  const ready = new Promise<Obj>((done, fail) => {
    const timer = setTimeout(() => fail(new Error('Sandbox start timed out')), startMs);
    void closed.then(() => {
      clearTimeout(timer);
      fail(new Error('Sandbox did not start'));
    });
    if (!child.stdout) return fail(new Error('No stdout'));
    createInterface({ input: child.stdout }).on('line', (line) => {
      let message: Obj;
      try {
        message = JSON.parse(line);
      } catch {
        return;
      }
      if (message.ready) {
        clearTimeout(timer);
        return done(message);
      }
      const job = jobs.get(Number(message.id));
      if (message.output) job?.output(str(message.output));
      if ('exit' in message) {
        jobs.delete(Number(message.id));
        job?.done(typeof message.exit === 'number' ? message.exit : undefined);
      }
    });
  });
  try {
    const { user, readsPrivate, writesOutside } = await ready;
    // Limits that cannot be shown to hold are treated as absent.
    if (!str(user) || str(user).toLowerCase() === owner.toLowerCase() || readsPrivate !== false)
      throw new Error('Sandbox limits do not hold');
    if (writesOutside !== false) throw new Error('Sandbox limits do not hold');
  } catch (error) {
    await close();
    throw error;
  }
  const run = (message: Obj, output: Job['output'], signal?: AbortSignal) =>
    new Promise<number | undefined>((resolve) => {
      if (signal?.aborted || child.exitCode !== null) return resolve(undefined);
      const id = ++next;
      const stop = () => write({ id, stop: true });
      const done = (code: number | undefined) => {
        signal?.removeEventListener('abort', stop);
        resolve(code);
      };
      signal?.addEventListener('abort', stop, { once: true });
      jobs.set(id, { output, done });
      write({ id, ...message });
    });
  return {
    has: async (programs) => (await run({ has: programs }, () => {})) === 0,
    run: (command, output, signal) => run({ command }, output, signal),
    close,
  };
}
