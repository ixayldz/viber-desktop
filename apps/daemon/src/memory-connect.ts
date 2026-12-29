import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { ProviderAdapter } from '@viber-desktop/adapter-sdk';
import { type ProviderId, ProviderIdSchema, ViberError } from '@viber-desktop/contracts';
import { z } from 'zod';

// The name other programs list the notes under.
const NAME = 'viber-memory';
const win = process.platform === 'win32';
const launcherPath = (home: string) => join(home, 'bin', win ? `${NAME}.cmd` : NAME);
const recordPath = (home: string) => join(home, 'memory', 'connections.json');

// The other programs keep this path. The folder of Viber Desktop itself changes with a new version,
// so the file is written again at every start.
function writeLauncher(home: string) {
  const here = import.meta.dirname;
  const bundled = import.meta.filename.endsWith('windows.mjs');
  const script = join(here, bundled ? 'memory-mcp.mjs' : 'memory-stdio.js');
  const path = launcherPath(home);
  mkdirSync(dirname(path), { recursive: true });
  // cmd.exe reads the file with its own code page, which breaks names with other letters.
  const text = win
    ? `@echo off\r\n@chcp 65001>nul\r\n"${process.execPath.replaceAll('%', '%%')}" "${script.replaceAll('%', '%%')}" %*\r\n`
    : `#!/bin/sh\nexec '${process.execPath.replaceAll("'", "'\\''")}' '${script.replaceAll("'", "'\\''")}' "$@"\n`;
  writeFileSync(path, text, 'utf8');
  if (!win) chmodSync(path, 0o755);
  return path;
}
export function memoryConnections(home: string): ProviderId[] {
  try {
    return z.array(ProviderIdSchema).parse(JSON.parse(readFileSync(recordPath(home), 'utf8')));
  } catch {
    return [];
  }
}
export function refreshLauncher(home: string) {
  if (memoryConnections(home).length || existsSync(launcherPath(home))) writeLauncher(home);
}
// Tells a program of the person, by its own command, where it finds the notes of a project.
export async function connectMemory(home: string, adapter: ProviderAdapter, connect: boolean) {
  const path = writeLauncher(home);
  const command = [...(win ? ['cmd', '/c'] : []), path, '--from', adapter.id];
  if (!(await adapter.connectTools?.(NAME, connect ? command : undefined)))
    throw new ViberError('INVALID_STATE', 'The program did not accept the connection');
  const others = memoryConnections(home).filter((id) => id !== adapter.id);
  const next = connect ? [...others, adapter.id] : others;
  mkdirSync(dirname(recordPath(home)), { recursive: true });
  writeFileSync(recordPath(home), JSON.stringify(next), 'utf8');
  return next;
}
