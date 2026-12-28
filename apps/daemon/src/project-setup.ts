import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { killOrphans, killTree } from '@viber-desktop/adapter-sdk';
import {
  type ProjectConfig,
  ProjectConfigSchema,
  type ProjectSetup,
  type SetupStatus,
  ViberError,
} from '@viber-desktop/contracts';
import { localOnlyEnvFiles } from '@viber-desktop/git';
import { readProjectFile, writeProjectFile } from '@viber-desktop/memory';
import type { z } from 'zod';

export const SETUP_FILE = '.viber-desktop/config.jsonc';
const TIMEOUT_MS = 20 * 60_000;
const MAX_OUTPUT = 100_000;

// Strings are matched first, so comment markers inside them stay untouched.
const COMMENT = /"(?:\\.|[^"\\])*"|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g;
const TRAILING_COMMA = /"(?:\\.|[^"\\])*"|,(?=\s*[}\]])/g;
const keepStrings = (match: string) => (match.startsWith('"') ? match : ' ');
export function parseJsonc<T extends z.ZodType>(text: string, schema: T, name: string): z.infer<T> {
  const plain = text.replace(/^\uFEFF/, '').replace(COMMENT, keepStrings);
  let value: unknown;
  try {
    value = JSON.parse(plain.replace(TRAILING_COMMA, keepStrings));
  } catch {
    throw new ViberError('POLICY_DENIED', `Invalid project configuration: ${name}`);
  }
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  const field = parsed.error.issues[0]?.path.join('.');
  throw new ViberError('POLICY_DENIED', `Invalid project configuration: ${name} (${field})`);
}
export const parseConfig = (text: string): ProjectConfig =>
  parseJsonc(text, ProjectConfigSchema, SETUP_FILE);
export function setupFrom(config: ProjectConfig = {}) {
  return {
    configured: config.setup !== undefined,
    commands: config.setup ?? [],
    verify: config.verify ?? [],
    copy: config.worktree?.copy ?? [],
    passthrough: config.env?.passthrough ?? [],
  };
}

const lockfiles = [
  ['pnpm-lock.yaml', 'pnpm install --frozen-lockfile'],
  ['package-lock.json', 'npm ci'],
  ['yarn.lock', 'yarn install --frozen-lockfile'],
  ['bun.lock', 'bun install --frozen-lockfile'],
  ['bun.lockb', 'bun install --frozen-lockfile'],
  ['uv.lock', 'uv sync --frozen'],
  ['poetry.lock', 'poetry install'],
  ['composer.lock', 'composer install'],
  ['Gemfile.lock', 'bundle install'],
] as const;
export function suggestCommands(root: string) {
  const found = lockfiles.filter(([file]) => existsSync(join(root, file)));
  return [...new Set(found.map(([, command]) => command as string))];
}

// The checks a project already has. One command that runs them all is enough.
export function suggestChecks(root: string): string[] {
  const has = (file: string) => existsSync(join(root, file));
  let scripts: Record<string, unknown> = {};
  try {
    scripts = JSON.parse(readProjectFile(root, 'package.json') ?? '{}').scripts ?? {};
  } catch {
    // Not a readable package.json. The other files may still tell.
  }
  const manager = has('pnpm-lock.yaml')
    ? 'pnpm'
    : has('yarn.lock')
      ? 'yarn'
      : has('bun.lock') || has('bun.lockb')
        ? 'bun'
        : 'npm';
  // npm writes this script into every new project. It only fails.
  const real = (name: string) =>
    typeof scripts[name] === 'string' && !/no test specified/.test(String(scripts[name]));
  const whole = ['check', 'verify', 'validate', 'ci'].find(real);
  const found = (whole ? [whole] : ['typecheck', 'lint', 'test'].filter(real)).map(
    (name) => `${manager} run ${name}`,
  );
  if (has('Cargo.toml')) found.push('cargo test');
  if (has('go.mod')) found.push('go test ./...');
  if (has('pytest.ini') || has('conftest.py') || has('tests/conftest.py'))
    found.push('python -m pytest');
  return found.slice(0, 4);
}
const revisionOf = (raw: string | undefined) =>
  createHash('sha256')
    .update(raw === undefined ? 'missing' : `file:${raw}`)
    .digest('hex');
export function isPlainJson(raw: string) {
  try {
    JSON.parse(raw);
    return true;
  } catch {
    return false;
  }
}
export async function setupStatus(root: string): Promise<SetupStatus> {
  const raw = readProjectFile(root, SETUP_FILE);
  const { configured, commands, verify, copy } = setupFrom(
    raw === undefined ? {} : parseConfig(raw),
  );
  return {
    revision: revisionOf(raw),
    configured,
    editable: raw === undefined || isPlainJson(raw),
    commands,
    verify,
    copy,
    suggested: {
      commands: suggestCommands(root),
      verify: suggestChecks(root),
      copy: await localOnlyEnvFiles(root).catch(() => []),
    },
  };
}
export function saveSetup(
  root: string,
  revision: string,
  next: Omit<ProjectSetup, 'verify'> & { verify?: string[] },
) {
  const raw = readProjectFile(root, SETUP_FILE);
  if (revisionOf(raw) !== revision)
    throw new ViberError('INVALID_STATE', 'Configuration changed. Reload before saving.');
  if (raw !== undefined && !isPlainJson(raw))
    throw new ViberError('INVALID_STATE', `${SETUP_FILE} contains comments. Edit it by hand.`);
  const config = raw === undefined ? {} : parseConfig(raw);
  const content = {
    ...config,
    setup: next.commands,
    // Older clients do not know the checks. Theirs stay as they are.
    ...(next.verify ? { verify: next.verify } : {}),
    worktree: { ...config.worktree, copy: next.copy },
  };
  writeProjectFile(root, SETUP_FILE, `${JSON.stringify(content, null, 2)}\n`, raw);
}

export function setupEnv(passthrough: string[], source: NodeJS.ProcessEnv = process.env) {
  const allowed = new Set(passthrough.map((name) => name.toUpperCase()));
  return Object.fromEntries(
    Object.entries(source).filter(
      ([name]) =>
        allowed.has(name.toUpperCase()) ||
        !/^(?:GIT_|VIBER_DESKTOP_|npm_|INIT_CWD$)|TOKEN|SECRET|PASSWORD|_KEY/i.test(name),
    ),
  );
}
export interface CommandResult {
  output: string;
  exitCode?: number;
  timedOut: boolean;
}
export function runSetupCommand(
  command: string,
  cwd: string,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
  onOutput: (text: string) => void,
  timeoutMs = TIMEOUT_MS,
): Promise<CommandResult> {
  return new Promise((resolve) => {
    const win = process.platform === 'win32';
    // The user's own command needs the platform shell. The inner cmd.exe starts after the switch
    // to UTF-8, so its messages stay readable. Delayed expansion hands the command over unparsed.
    const [file, args] = win
      ? [
          process.env.ComSpec ?? 'cmd.exe',
          ['/d', '/v:on', '/s', '/c', '"chcp 65001>nul & cmd /d /s /c "!VIBER_DESKTOP_COMMAND!""'],
        ]
      : ['/bin/sh', ['-c', command]];
    const child = spawn(file, args, {
      cwd,
      env: { ...env, NO_COLOR: '1', ...(win ? { VIBER_DESKTOP_COMMAND: command } : {}) },
      windowsVerbatimArguments: win,
      windowsHide: true,
      detached: !win,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    let timedOut = false;
    let settled = false;
    let grace: ReturnType<typeof setTimeout> | undefined;
    let orphans: ReturnType<typeof setTimeout> | undefined;
    const receive = (chunk: string) => {
      const text = stripVTControlCharacters(chunk);
      output = (output + text).slice(-MAX_OUTPUT);
      onOutput(text);
    };
    const finish = (code?: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(grace);
      clearTimeout(orphans);
      signal.removeEventListener('abort', end);
      const stopped = signal.aborted || timedOut;
      resolve({ output, timedOut, ...(stopped || code == null ? {} : { exitCode: code }) });
    };
    const end = () => {
      if (grace) return;
      // A detached descendant can keep the pipes open after the shell is gone.
      grace = setTimeout(finish, 10_000);
      void killTree(child).then((ended) => {
        orphans = setTimeout(() => void killOrphans(ended), 500);
      });
    };
    // Zero means no limit.
    const timer = timeoutMs
      ? setTimeout(() => {
          timedOut = true;
          end();
        }, timeoutMs)
      : undefined;
    child.stdout.setEncoding('utf8').on('data', receive);
    child.stderr.setEncoding('utf8').on('data', receive);
    child.once('error', (err) => {
      receive(err.message);
      finish();
    });
    child.once('close', finish);
    if (signal.aborted) end();
    else signal.addEventListener('abort', end, { once: true });
  });
}
