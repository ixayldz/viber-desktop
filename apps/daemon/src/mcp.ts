import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { McpServerConfig } from '@viber-desktop/adapter-sdk';
import {
  McpFileSchema,
  type McpServerEntry,
  McpServerEntrySchema,
  type McpServerInfo,
  type NetworkMode,
  ViberError,
} from '@viber-desktop/contracts';
import { BROWSER_SERVER } from '@viber-desktop/policy';
import { APP_SERVER } from './app-runner.js';
import { SHELL_SERVER } from './sandbox.js';
import { TASKS_SERVER } from './tasks.js';
import { TEAM_SERVER } from './team.js';

// One list for every provider. Servers configured inside a provider's own CLI stay there and
// keep working for that provider alone.
const projectFiles = ['.mcp.json', '.viber-desktop/mcp.json'];
const userFile = (home: string) => join(home, 'mcp.json');

// Runs from Viber Desktop's own files with a fresh profile, so no download and no signed-in account.
function browserServer(env: NodeJS.ProcessEnv, network: NetworkMode): McpServerConfig | undefined {
  let folder: string;
  try {
    folder = dirname(createRequire(import.meta.url).resolve('playwright/package.json'));
  } catch {
    return undefined;
  }
  const options = {
    browser: env.VIBER_DESKTOP_BROWSER || (process.platform === 'win32' ? 'msedge' : 'chrome'),
    'snapshot-mode': 'none',
    codegen: 'none',
    'output-dir': join(tmpdir(), 'viber-desktop-browser'),
    'output-max-size': '100000000',
    // Without network access only pages of this computer load. Everything else meets a dead proxy.
    ...(network === 'off'
      ? { 'proxy-server': 'http://127.0.0.1:9', 'proxy-bypass': 'localhost,127.0.0.1,[::1]' }
      : {}),
  };
  return {
    name: BROWSER_SERVER,
    command: process.execPath,
    args: [
      join(folder, 'cli.js'),
      'mcp',
      '--headless',
      '--isolated',
      ...Object.entries(options).flatMap(([name, value]) => [`--${name}`, value]),
    ],
  };
}
const reserved = (name: string) =>
  [TEAM_SERVER, APP_SERVER, TASKS_SERVER, SHELL_SERVER, BROWSER_SERVER].includes(
    name.toLowerCase(),
  );
const browserOff = (home: string) => read(userFile(home))[BROWSER_SERVER]?.disabled === true;

function read(path: string): Record<string, McpServerEntry> {
  if (!existsSync(path)) return {};
  try {
    const file = McpFileSchema.parse(JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, '')));
    return { ...file.mcpServers, ...file.servers };
  } catch {
    throw new ViberError('VALIDATION', `Invalid MCP configuration: ${path}`);
  }
}
// ${NAME} and ${NAME:-default} keep tokens out of files that are shared through Git.
function expand(text: string, env: NodeJS.ProcessEnv) {
  return text.replace(
    /\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g,
    (_, name, fallback) => env[name] ?? fallback ?? '',
  );
}
const expandAll = (values: Record<string, string> | undefined, env: NodeJS.ProcessEnv) =>
  Object.fromEntries(Object.entries(values ?? {}).map(([k, v]) => [k, expand(v, env)]));

function collect(home: string, projectRoot?: string) {
  const all = new Map<string, { source: 'user' | 'project'; entry: McpServerEntry }>();
  for (const [name, entry] of Object.entries(read(userFile(home))))
    all.set(name, { source: 'user', entry });
  if (projectRoot)
    for (const file of projectFiles)
      for (const [name, entry] of Object.entries(read(join(projectRoot, file))))
        all.set(name, { source: 'project', entry });
  return all;
}
// The caller has already checked that the person trusts the project's files.
export function mcpServers(
  home: string,
  projectRoot: string,
  env: NodeJS.ProcessEnv = process.env,
  browserNetwork?: NetworkMode,
): McpServerConfig[] {
  const browser =
    browserNetwork && !browserOff(home) ? browserServer(env, browserNetwork) : undefined;
  const added = [...collect(home, projectRoot)].flatMap(([name, { entry }]): McpServerConfig[] => {
    // Built-in tools partly run without approval, so nothing else may use their names.
    if (entry.disabled || reserved(name)) return [];
    if (entry.url)
      return [{ name, url: expand(entry.url, env), headers: expandAll(entry.headers, env) }];
    if (!entry.command) return [];
    const args = (entry.args ?? []).map((a) => expand(a, env));
    return [{ name, command: expand(entry.command, env), args, env: expandAll(entry.env, env) }];
  });
  return browser ? [browser, ...added] : added;
}
// Values of environment variables and headers never leave the engine.
export function describeMcp(home: string, projectRoot?: string): McpServerInfo[] {
  const builtin: McpServerInfo = {
    name: BROWSER_SERVER,
    source: 'builtin',
    target: '',
    enabled: !browserOff(home),
    secrets: [],
  };
  const added = [...collect(home, projectRoot)]
    .filter(([name]) => !reserved(name))
    .map(([name, { source, entry }]) => ({
      name,
      source,
      target: entry.url ?? [entry.command, ...(entry.args ?? [])].join(' '),
      enabled: !entry.disabled,
      secrets: [...Object.keys(entry.env ?? {}), ...Object.keys(entry.headers ?? {})],
    }));
  return [builtin, ...added];
}
export function saveMcp(home: string, name: string, server: McpServerEntry | null) {
  // The built-in browser can be turned off, not replaced.
  const isSwitch = name === BROWSER_SERVER && !server?.command && !server?.url;
  if (server && reserved(name) && !isSwitch)
    throw new ViberError('VALIDATION', `The name ${name} is reserved`);
  const path = userFile(home);
  const { [name]: current, ...rest } = read(path);
  const servers = server
    ? { ...rest, [name]: McpServerEntrySchema.parse({ ...current, ...server }) }
    : rest;
  writeFileSync(path, `${JSON.stringify({ mcpServers: servers }, null, 2)}\n`, { mode: 0o600 });
}
