import { mkdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export interface ViberPaths {
  homeDir: string;
  dbPath: string;
  localTokenPath: string;
  configPath: string;
  policyPath: string;
  userMemoryPath: string;
  worktreesDir: string;
  uploadsDir: string;
  artifactsDir: string;
  logsDir: string;
  rawLogsDir: string;
  runDir: string;
  pidsPath: string;
  lockPath: string;
  vapidPath: string;
}

export function resolveViberPaths(homeOverride?: string): ViberPaths {
  const homeDir =
    homeOverride ?? process.env.VIBER_DESKTOP_HOME ?? join(homedir(), '.viber-desktop');
  return {
    homeDir,
    dbPath: join(homeDir, 'viber-desktop.db'),
    localTokenPath: join(homeDir, 'local-token'),
    configPath: join(homeDir, 'config.jsonc'),
    policyPath: join(homeDir, 'policy.jsonc'),
    userMemoryPath: join(homeDir, 'memory', 'user.md'),
    worktreesDir: join(homeDir, 'worktrees'),
    uploadsDir: join(homeDir, 'data', 'uploads'),
    artifactsDir: join(homeDir, 'data', 'artifacts'),
    logsDir: join(homeDir, 'logs'),
    rawLogsDir: join(homeDir, 'logs', 'raw'),
    runDir: join(homeDir, 'run'),
    pidsPath: join(homeDir, 'run', 'pids.json'),
    lockPath: join(homeDir, 'run', 'daemon.lock'),
    vapidPath: join(homeDir, 'vapid.json'),
  };
}

export function ensureViberDirectories(paths: ViberPaths): void {
  const dirs = [
    paths.homeDir,
    join(paths.homeDir, 'memory'),
    paths.worktreesDir,
    paths.uploadsDir,
    paths.artifactsDir,
    paths.logsDir,
    paths.rawLogsDir,
    paths.runDir,
  ];
  for (const dir of dirs) {
    mkdirSync(dir, { recursive: true });
  }
}

// Programs report the real path of the folder they run in. If the home is reached through a link or
// a short Windows name (RUNNER~1), the files of a task would seem to lie outside of the task.
export function openViberHome(homeOverride?: string): ViberPaths {
  const given = resolveViberPaths(homeOverride);
  ensureViberDirectories(given);
  const paths = resolveViberPaths(realpathSync.native(given.homeDir));
  // People move this folder to a larger drive and leave a link behind.
  return { ...paths, worktreesDir: realpathSync.native(paths.worktreesDir) };
}
