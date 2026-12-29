import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { createInterface } from 'node:readline';
import type { Thread } from '@viber-desktop/contracts';
import { callMemory, inboxPath, leaveNote, MEMORY_SERVER, memoryTools } from './memory-tools.js';
import { answerMcp } from './tool-server.js';

// The notes of a project as an MCP server for Claude Code, Codex and Antigravity on their own.
// They start it in the folder they work in.
const home = process.env.VIBER_DESKTOP_HOME ?? join(homedir(), '.viber-desktop');
const flag = (name: string) => {
  const at = process.argv.indexOf(name);
  return at > 0 ? process.argv[at + 1] : undefined;
};
// The main folder of a repository also holds the notes of its linked worktrees.
function mainFolder(folder: string) {
  const entry = join(folder, '.git');
  try {
    const linked = /^gitdir: (.+)$/m.exec(readFileSync(entry, 'utf8'))?.[1]?.trim();
    const git = linked && dirname(dirname(resolve(folder, linked)));
    return git && basename(git) === '.git' ? dirname(git) : folder;
  } catch {
    // An ordinary checkout has a folder of that name.
    return folder;
  }
}
// Where the notes are, and the files they are compared with.
function findProject(start: string) {
  for (let dir = start; ; dir = dirname(dir)) {
    const notes = existsSync(join(dir, '.viber-desktop', 'memory'));
    if (existsSync(join(dir, '.git'))) return { root: notes ? dir : mainFolder(dir), files: dir };
    if (notes) return { root: dir, files: dir };
    if (dir === dirname(dir)) return { root: start, files: start };
  }
}
const cwd = resolve(flag('--project') ?? process.cwd());
const { root, files } = findProject(cwd);
const source = flag('--from') ?? 'MCP';
// A task of Viber Desktop already has these tools, with the files of its own copy.
// The home folder may be reached through a link, so both sides are compared by their real place.
const real = (path: string) => {
  try {
    return realpathSync.native(path);
  } catch {
    return resolve(path);
  }
};
const inTask = `${real(cwd)}${sep}`.startsWith(`${real(join(home, 'worktrees'))}${sep}`);
const server = {
  name: MEMORY_SERVER,
  path: '',
  tools: inTask ? [] : memoryTools,
  caller: () => undefined,
  knows: () => true,
  call: async (_: Thread, name: string, args: unknown) =>
    callMemory(root, files, name, args, (note) => leaveNote(inboxPath(home), root, source, note)),
};
createInterface({ input: process.stdin }).on('line', async (line) => {
  let message: unknown;
  try {
    message = JSON.parse(line);
  } catch {
    return;
  }
  const answer = await answerMcp(server, {} as Thread, message, new AbortController().signal);
  if (answer) process.stdout.write(`${JSON.stringify(answer)}\n`);
});
