import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export interface DumenPaths {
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

export function resolveDumenPaths(homeOverride?: string): DumenPaths {
  const homeDir = homeOverride ?? process.env.DUMEN_HOME ?? join(homedir(), '.dumen');
  return {
    homeDir,
    dbPath: join(homeDir, 'dumen.db'),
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

export function ensureDumenDirectories(paths: DumenPaths): void {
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
