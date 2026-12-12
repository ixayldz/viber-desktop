import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'cross-spawn';

export type DoctorToolKind = 'runtime' | 'vcs' | 'provider' | 'acp' | 'network';

export interface DoctorCheckResult {
  id: string;
  label: string;
  kind: DoctorToolKind;
  required: boolean;
  installed: boolean;
  version?: string;
  meetsMinVersion: boolean;
  minVersion?: string;
  authenticated: boolean | null;
  hint?: string;
}

export interface DoctorReport {
  ok: boolean;
  platform: NodeJS.Platform;
  checks: DoctorCheckResult[];
}

interface ToolSpec {
  id: string;
  label: string;
  kind: DoctorToolKind;
  required: boolean;
  command: string;
  args: string[];
  minVersion?: string;
  authCheck?: (
    env: NodeJS.ProcessEnv,
    home: string,
  ) => Promise<{ authenticated: boolean | null; hint?: string }>;
}

export function parseSemverTuple(raw: string): [number, number, number] | null {
  const match = raw.match(/(\d+)\.(\d+)(?:\.(\d+))?/);
  if (!match?.[1] || !match[2]) {
    return null;
  }
  return [
    Number.parseInt(match[1], 10),
    Number.parseInt(match[2], 10),
    match[3] ? Number.parseInt(match[3], 10) : 0,
  ];
}

export function compareSemver(
  actual: [number, number, number],
  minimum: [number, number, number],
): number {
  for (let i = 0; i < 3; i += 1) {
    const a = actual[i] ?? 0;
    const b = minimum[i] ?? 0;
    if (a !== b) {
      return a > b ? 1 : -1;
    }
  }
  return 0;
}

export function normalizePathEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const copy: NodeJS.ProcessEnv = { ...env };
  if (process.platform === 'win32') {
    const pathVal = env.PATH ?? env.Path;
    if (pathVal !== undefined) {
      copy.PATH = pathVal;
      copy.Path = pathVal;
    }
  }
  return copy;
}

export function runToolCommand(
  command: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  timeoutMs = 5000,
): Promise<{
  ok: boolean;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  errorCode?: string;
}> {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      shell: false,
      env: normalizePathEnv(env),
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });

    let stdout = '';
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        child.kill();
        resolve({ ok: false, stdout, stderr, exitCode: null, errorCode: 'ETIMEDOUT' });
      }
    }, timeoutMs);

    child.stdout?.on('data', (chunk: Buffer | string) => {
      stdout += chunk.toString();
    });
    child.stderr?.on('data', (chunk: Buffer | string) => {
      stderr += chunk.toString();
    });

    child.on('error', (err: NodeJS.ErrnoException) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve({
          ok: false,
          stdout,
          stderr: stderr || err.message,
          exitCode: null,
          errorCode: err.code,
        });
      }
    });

    child.on('close', (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve({
          ok: code === 0,
          stdout,
          stderr,
          exitCode: code,
        });
      }
    });
  });
}

function getToolSpecs(): ToolSpec[] {
  return [
    {
      id: 'node',
      label: 'Node.js',
      kind: 'runtime',
      required: true,
      command: 'node',
      args: ['-v'],
      minVersion: '24.0.0',
    },
    {
      id: 'git',
      label: 'Git',
      kind: 'vcs',
      required: true,
      command: 'git',
      args: ['--version'],
      minVersion: '2.40.0',
    },
    {
      id: 'codex',
      label: 'Codex CLI',
      kind: 'provider',
      required: false,
      command: 'codex',
      args: ['--version'],
      authCheck: async (env, home) => {
        if (env.OPENAI_API_KEY) {
          return { authenticated: true, hint: 'OPENAI_API_KEY' };
        }
        if (existsSync(join(home, '.codex', 'auth.json'))) {
          return { authenticated: true, hint: '~/.codex/auth.json' };
        }
        return { authenticated: false, hint: 'codex login veya OPENAI_API_KEY gerekli' };
      },
    },
    {
      id: 'claude',
      label: 'Claude Code',
      kind: 'provider',
      required: false,
      command: 'claude',
      args: ['--version'],
      authCheck: async (env, home) => {
        if (env.ANTHROPIC_API_KEY) {
          return { authenticated: true, hint: 'ANTHROPIC_API_KEY' };
        }
        if (
          existsSync(join(home, '.claude', '.credentials.json')) ||
          existsSync(join(home, '.claude.json'))
        ) {
          return { authenticated: true, hint: 'Yerel Claude oturumu' };
        }
        return { authenticated: false, hint: 'claude auth / ANTHROPIC_API_KEY gerekli' };
      },
    },
    {
      id: 'gh',
      label: 'GitHub CLI',
      kind: 'vcs',
      required: false,
      command: 'gh',
      args: ['--version'],
      authCheck: async (env) => {
        if (env.GH_TOKEN || env.GITHUB_TOKEN) {
          return { authenticated: true, hint: 'GH_TOKEN' };
        }
        const status = await runToolCommand('gh', ['auth', 'status'], env, 2500);
        return status.ok
          ? { authenticated: true, hint: 'gh auth' }
          : { authenticated: false, hint: 'gh auth login gerekli' };
      },
    },
    {
      id: 'tailscale',
      label: 'Tailscale',
      kind: 'network',
      required: false,
      command: 'tailscale',
      args: ['version'],
    },
    {
      id: 'opencode',
      label: 'OpenCode (ACP)',
      kind: 'acp',
      required: false,
      command: 'opencode',
      args: ['--version'],
    },
    {
      id: 'grok',
      label: 'Grok Build (ACP)',
      kind: 'acp',
      required: false,
      command: 'grok',
      args: ['--version'],
    },
    {
      id: 'gemini',
      label: 'Gemini CLI (ACP)',
      kind: 'acp',
      required: false,
      command: 'gemini',
      args: ['--version'],
    },
    {
      id: 'agy',
      label: 'Antigravity CLI (ACP)',
      kind: 'acp',
      required: false,
      command: 'agy',
      args: ['--version'],
    },
  ];
}

export interface RunDoctorOptions {
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
  timeoutMs?: number;
}

export async function runDoctor(options: RunDoctorOptions = {}): Promise<DoctorReport> {
  const env = options.env ?? process.env;
  const home = options.homeDir ?? homedir();
  const timeoutMs = options.timeoutMs ?? 8000;
  const specs = getToolSpecs();

  const checks = await Promise.all(
    specs.map(async (spec): Promise<DoctorCheckResult> => {
      const res = await runToolCommand(spec.command, spec.args, env, timeoutMs);
      if (!res.ok) {
        return {
          id: spec.id,
          label: spec.label,
          kind: spec.kind,
          required: spec.required,
          installed: false,
          meetsMinVersion: false,
          ...(spec.minVersion ? { minVersion: spec.minVersion } : {}),
          authenticated: null,
          hint: `${spec.command} bulunamadı`,
        };
      }

      const rawOutput = `${res.stdout}\n${res.stderr}`.trim();
      const firstLine = rawOutput.split(/\r?\n/)[0]?.trim() ?? '';
      const parsed = parseSemverTuple(rawOutput);
      const versionStr = parsed ? `${parsed[0]}.${parsed[1]}.${parsed[2]}` : firstLine || undefined;

      let meetsMinVersion = true;
      if (spec.minVersion) {
        const minTuple = parseSemverTuple(spec.minVersion);
        if (minTuple && parsed) {
          meetsMinVersion = compareSemver(parsed, minTuple) >= 0;
        } else {
          meetsMinVersion = false;
        }
      }

      let authenticated: boolean | null = null;
      let hint: string | undefined;
      if (!meetsMinVersion && spec.minVersion) {
        hint = `En az ${spec.minVersion} gerekli`;
      } else if (spec.authCheck) {
        const auth = await spec.authCheck(env, home);
        authenticated = auth.authenticated;
        hint = auth.hint;
      }

      return {
        id: spec.id,
        label: spec.label,
        kind: spec.kind,
        required: spec.required,
        installed: true,
        ...(versionStr ? { version: versionStr } : {}),
        meetsMinVersion,
        ...(spec.minVersion ? { minVersion: spec.minVersion } : {}),
        authenticated,
        ...(hint ? { hint } : {}),
      };
    }),
  );

  const ok = checks.filter((c) => c.required).every((c) => c.installed && c.meetsMinVersion);

  return {
    ok,
    platform: process.platform,
    checks,
  };
}

export function formatDoctorTable(report: DoctorReport): string {
  const headers = ['Araç', 'Durum', 'Sürüm', 'Kimlik', 'Not'];
  const rows = report.checks.map((c) => {
    const status = !c.installed
      ? c.required
        ? 'EKSIK (zorunlu)'
        : 'eksik'
      : c.meetsMinVersion
        ? 'tamam'
        : 'eski';
    const version = c.version ?? '-';
    const auth = c.authenticated === null ? '-' : c.authenticated ? 'hazır' : 'oturum yok';
    const note = c.hint ?? '';
    return [c.label, status, version, auth, note];
  });

  const widths = headers.map((h, col) =>
    Math.max(h.length, ...rows.map((row) => (row[col] ?? '').length)),
  );

  const padRow = (cols: string[]) =>
    cols.map((val, idx) => val.padEnd(widths[idx] ?? 0)).join('  ');

  const lines = [padRow(headers), widths.map((w) => '-'.repeat(w)).join('  '), ...rows.map(padRow)];

  return lines.join('\n');
}
