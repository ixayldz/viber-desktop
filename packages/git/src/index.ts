import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { appendFile, copyFile, lstat, mkdir, readFile, rename, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import {
  type Checkpoint,
  createPrefixedId,
  type GitInfo,
  type OverlapReport,
  type Thread,
  type Turn,
  ViberError,
} from '@viber-desktop/contracts';
import { spawn } from 'cross-spawn';

export * from './parts.js';
export * from './publish.js';

export function git(
  cwd: string,
  args: string[],
  env: NodeJS.ProcessEnv = {},
  // Some commands report a conflict with exit code 1 and still print a useful answer.
  io?: { input?: string; raw?: boolean; onConflict?: () => void },
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn('git', ['-c', 'core.hooksPath=', '-c', 'core.longpaths=true', ...args], {
      cwd,
      windowsHide: true,
      shell: false,
      env: {
        ...Object.fromEntries(
          Object.entries(process.env).filter(
            ([k]) => !/^(GIT_|.*TOKEN|.*SECRET|.*PASSWORD|.*_KEY)/i.test(k),
          ),
        ),
        GIT_TERMINAL_PROMPT: '0',
        ...env,
      },
    });
    child.stdin?.on('error', reject);
    child.stdin?.end(io?.input);
    let out = '',
      err = '';
    child.stdout?.setEncoding('utf8').on('data', (s) => {
      out += s;
    });
    child.stderr?.setEncoding('utf8').on('data', (s) => {
      err += s;
    });
    child.once('error', reject);
    child.once('close', (code) => {
      if (code === 1 && io?.onConflict) io.onConflict();
      else if (code !== 0)
        return reject(new ViberError('GIT_ERROR', err.slice(0, 500) || 'Git failed'));
      resolve(io?.raw ? out : out.trimEnd());
    });
  });
}

export const quiet = (cwd: string, args: string[]) => git(cwd, args).catch(() => '');
export async function gitInfo(cwd: string): Promise<GitInfo> {
  const repository = (await quiet(cwd, ['rev-parse', '--is-inside-work-tree'])) === 'true';
  if (!repository) return { repository, hasCommits: false };
  const [head, branch, remotes, changed] = await Promise.all([
    quiet(cwd, ['rev-parse', '--verify', '-q', 'HEAD']),
    quiet(cwd, ['symbolic-ref', '--short', 'HEAD']),
    quiet(cwd, ['remote']),
    quiet(cwd, ['--no-optional-locks', 'status', '--porcelain', '--', '.']),
  ]);
  const changes = changed.split('\n').filter(Boolean).length;
  const names = remotes.split('\n').filter(Boolean);
  const remote = names.includes('origin') ? 'origin' : names[0];
  return {
    repository,
    hasCommits: Boolean(head),
    ...(branch ? { branch } : {}),
    ...(remote ? { remote } : {}),
    ...(changes ? { changes } : {}),
  };
}
const neverCommitted = ['node_modules/', '.env', '.env.*', '!.env.example', '*.pem', '*.key'];
// Worktrees and checkpoints need a first commit. Dependencies and key files stay out of it even
// without a .gitignore. The person's own files are not changed.
export async function initRepository(root: string) {
  const info = await gitInfo(root);
  if (info.hasCommits) return info;
  if (resolve(root) === resolve(homedir()) || dirname(resolve(root)) === resolve(root))
    throw new ViberError('GIT_ERROR', 'Choose a project folder, not a whole drive or home folder');
  if (!info.repository) await git(root, ['init', '-b', 'main']);
  const exclude = resolve(root, await git(root, ['rev-parse', '--git-path', 'info/exclude']));
  await mkdir(dirname(exclude), { recursive: true });
  await appendFile(exclude, `\n${neverCommitted.join('\n')}\n`);
  await git(root, ['add', '-A']);
  const author = (await quiet(root, ['config', 'user.email']))
    ? []
    : ['-c', 'user.name=Viber Desktop', '-c', 'user.email=viber-desktop@localhost'];
  await git(root, [...author, 'commit', '--allow-empty', '-m', 'Initial commit']);
  return gitInfo(root);
}

// What the person sees in the project folder right now, also when it is not committed yet. Their
// branch and index stay as they are.
export async function projectState(root: string) {
  const head = await git(root, ['rev-parse', '--verify', 'HEAD^{commit}']);
  const tree = await workspaceTree(root);
  if (tree === (await git(root, ['rev-parse', `${head}^{tree}`])))
    return { baseRef: head, includesLocal: false };
  const known = await quiet(root, ['config', 'user.email']);
  const author = known
    ? []
    : ['-c', 'user.name=Viber Desktop', '-c', 'user.email=viber-desktop@localhost'];
  const message = 'Uncommitted project changes';
  const commit = ['commit-tree', tree, '-p', head, '-m', message];
  return { baseRef: await git(root, [...author, ...commit]), includesLocal: true };
}
// To add or remove a worktree, Git reads the entries of all others. It fails on one that another
// process is still writing ("failed to read .git/worktrees/…/commondir"), so these take turns.
const turns = new Map<string, Promise<unknown>>();
function changeWorktrees(root: string, args: string[]): Promise<string> {
  const run = () => git(root, ['worktree', ...args]);
  const turn = (turns.get(root) ?? Promise.resolve()).then(run, run);
  turns.set(root, turn);
  return turn;
}
export async function createWorktree(root: string, thread: Thread) {
  const { path, branch, baseRef } = thread.workspace;
  // A follow-up thread may finish creating the worktree of the thread it continues.
  if (!branch || !/^viber-desktop\/thr_[0-9A-Z]{26}$/.test(branch))
    throw new ViberError('GIT_ERROR', 'Invalid branch');
  const named = ['rev-parse', '--verify', '--end-of-options', `${baseRef}^{commit}`];
  const base = baseRef ? { baseRef: await git(root, named) } : await projectState(root);
  if (!/^[0-9a-f]{40,64}$/.test(base.baseRef))
    throw new ViberError('GIT_ERROR', 'Invalid base commit');
  await mkdir(dirname(path), { recursive: true });
  await changeWorktrees(root, ['add', '-b', branch, '--', path, base.baseRef]);
  return base;
}
// Brings a copy that nobody has worked in yet to the state the project has now.
export async function refreshWorktree(root: string, thread: Thread, base: { baseRef: string }) {
  await verifyWorktree(thread);
  const now = await projectState(root);
  if (now.baseRef === base.baseRef) return base;
  await git(thread.workspace.path, ['reset', '--hard', now.baseRef]);
  return now;
}
// Takes away a copy that was made ahead of a task that never came. Nobody has worked in it.
export async function removeDraft(root: string, thread: Thread) {
  const { path, branch } = thread.workspace;
  if (branch !== `viber-desktop/${thread.id}` || basename(path) !== thread.id)
    throw new ViberError('GIT_ERROR', 'Not a draft');
  if (existsSync(path)) await changeWorktrees(root, ['remove', '--force', '--', path]);
  await quiet(root, ['branch', '-D', '--', branch]);
}
// Refuses to follow links so that neither side can leave its own directory.
async function plainFile(root: string, name: string) {
  let path = root;
  const parts = name.split('/');
  for (const [i, part] of parts.entries()) {
    path = join(path, part);
    const info = await lstat(path).catch(() => undefined);
    if (!info) return 'missing';
    if (i < parts.length - 1 ? !info.isDirectory() : !info.isFile()) return 'unsafe';
  }
  return 'file';
}
export type CopyResult = { path: string; result: 'copied' | 'missing' | 'unsafe' | 'not_ignored' };
// Copies local-only files such as .env.local. The worktree must ignore them, otherwise
// they would show up in snapshots and commits.
export async function copyIgnoredFiles(root: string, worktree: string, names: string[]) {
  const results: CopyResult[] = [];
  for (const path of names) {
    const source = await plainFile(root, path);
    // Asked before Git, which refuses to look behind a link and then seems to say "not ignored".
    const linked = (await plainFile(worktree, path)) === 'unsafe';
    const inGit = path.split('/').some((p) => /^\.git$/i.test(p.replace(/[. ]+$/, '')));
    const ignored =
      source === 'file' &&
      !linked &&
      !inGit &&
      (await git(worktree, ['check-ignore', '-q', '--', path]).then(
        () => true,
        () => false,
      ));
    if (source !== 'file' || linked || inGit) {
      results.push({ path, result: source === 'missing' ? 'missing' : 'unsafe' });
    } else if (!ignored) {
      results.push({ path, result: 'not_ignored' });
    } else {
      await mkdir(dirname(join(worktree, path)), { recursive: true });
      await copyFile(join(root, path), join(worktree, path));
      results.push({ path, result: 'copied' });
    }
  }
  return results;
}
export async function localOnlyEnvFiles(root: string) {
  const out = await git(root, [
    'ls-files',
    '--others',
    '--ignored',
    '--exclude-standard',
    '--directory',
    '-z',
  ]);
  return out
    .split('\0')
    .filter((p) => !p.endsWith('/') && /(?:^|\/)\.env(?:\.[^/]+)?$/.test(p))
    .filter((p) => !/\.(?:example|sample|template)$/.test(p))
    .slice(0, 20);
}
export async function verifyWorktree(thread: Thread) {
  const branch = await git(thread.workspace.path, ['symbolic-ref', '--short', 'HEAD']);
  if (branch !== thread.workspace.branch)
    throw new ViberError('GIT_ERROR', 'Worktree branch changed');
}

// The folder Git keeps for this checkout. A linked worktree only has a file that names it.
async function gitFolder(cwd: string) {
  const entry = join(cwd, '.git');
  const text = await readFile(entry, 'utf8').catch(() => undefined);
  const linked = text === undefined ? entry : /^gitdir: (.+)$/m.exec(text)?.[1]?.trim();
  if (!linked) return undefined;
  const folder = resolve(cwd, linked);
  return existsSync(join(folder, 'HEAD')) ? folder : undefined;
}
export async function workspaceTree(cwd: string) {
  const folder = await gitFolder(cwd);
  const index = join(folder ?? tmpdir(), 'viber-desktop-index-' + randomUUID());
  const kept = folder && join(folder, 'viber-desktop-index');
  // With the times of the last snapshot Git reads only the files that changed. Moving the list
  // keeps its own time, which Git needs, and a second snapshot at the same moment starts without.
  const reused =
    kept &&
    (await rename(kept, index).then(
      () => true,
      () => false,
    ));
  if (reused) {
    const tree = await treeWith(cwd, index).catch(() => undefined);
    if (tree) {
      await rename(index, kept).catch(() => rm(index, { force: true }));
      return tree;
    }
    await rm(index, { force: true });
  }
  try {
    const tree = await treeWith(cwd, index);
    if (kept) await rename(index, kept).catch(() => {});
    return tree;
  } finally {
    await rm(index, { force: true });
  }
}
async function treeWith(cwd: string, index: string) {
  const env = { GIT_INDEX_FILE: index };
  await git(cwd, ['read-tree', '--reset', 'HEAD'], env);
  await git(
    cwd,
    [
      'add',
      '-A',
      '--',
      '.',
      ':(exclude,glob)**/.env*',
      ':(exclude,glob)**/id_rsa*',
      ':(exclude,glob)**/*.pem',
      ':(exclude,glob)**/.viber-desktop-artifacts/**',
    ],
    env,
  );
  return git(cwd, ['write-tree'], env);
}
export async function checkpoint(
  thread: Thread,
  turn: Turn | undefined,
  kind: Checkpoint['kind'],
  createdAt: number,
): Promise<Checkpoint> {
  const id = createPrefixedId('cpt', createdAt);
  const cwd = thread.workspace.path;
  const ref = 'refs/viber-desktop/checkpoints/' + thread.id + '/' + id + '-' + kind;
  const tree = await workspaceTree(cwd);
  const commitSha = await git(cwd, [
    '-c',
    'user.name=Viber Desktop',
    '-c',
    'user.email=viber-desktop@localhost',
    'commit-tree',
    tree,
    '-p',
    'HEAD',
    '-m',
    'Viber Desktop ' + kind + ' ' + (turn?.id ?? thread.id),
  ]);
  await git(cwd, ['update-ref', ref, commitSha]);
  return { id, threadId: thread.id, turnId: turn?.id, kind, ref, commitSha, createdAt };
}
// Use a disposable index so a new untracked file captured in pre can be removed
// safely by Git and the user's staged changes are never rewritten.
export async function restoreWorkspace(
  thread: Thread,
  pre: Checkpoint,
  target: Checkpoint,
  // Bringing work in leaves staged files staged as they were. Going back in time asks first.
  keepStaged = false,
) {
  const cwd = thread.workspace.path;
  await verifyWorktree(thread);
  const head = await git(cwd, ['rev-parse', 'HEAD']);
  for (const point of [pre, target]) {
    if (
      point.threadId !== thread.id ||
      !/^[a-f0-9]{40,64}$/.test(point.commitSha) ||
      (await git(cwd, ['rev-parse', point.commitSha + '^'])) !== head
    )
      throw new ViberError('GIT_ERROR', 'Restore requires the same thread and HEAD');
  }
  if (!keepStaged && (await git(cwd, ['diff', '--cached', '--name-only', 'HEAD', '--'])))
    throw new ViberError('GIT_ERROR', 'Unstage changes before restoring');
  const index = join(tmpdir(), 'viber-desktop-restore-' + randomUUID());
  const env = { GIT_INDEX_FILE: index };
  try {
    await git(cwd, ['read-tree', pre.commitSha], env);
    await git(cwd, ['update-index', '--refresh'], env);
    await git(cwd, ['read-tree', '-m', '-u', pre.commitSha, target.commitSha], env);
    if (
      (await workspaceTree(cwd)) !== (await git(cwd, ['rev-parse', target.commitSha + '^{tree}']))
    )
      throw new ViberError(
        'GIT_ERROR',
        'Restored tree differs from checkpoint. Pre-restore snapshot retained.',
      );
  } finally {
    await rm(index, { force: true });
  }
}
export async function preview(thread: Thread, from: string, to: string) {
  if (![from, to].every((s) => /^[a-f0-9]{40,64}$/.test(s)))
    throw new ViberError('GIT_ERROR', 'Expected snapshot IDs');
  const value = await git(thread.workspace.path, [
    'diff',
    '--no-ext-diff',
    '--no-textconv',
    '--no-color',
    from,
    to,
    '--',
  ]);
  return { patch: value.slice(0, 250000), truncated: value.length > 250000 };
}
export async function scanOverlaps(threads: Thread[]): Promise<OverlapReport> {
  const byPath = new Map<string, Thread>();
  for (const t of threads) {
    if (t.archivedAt || t.workspace.mode !== 'worktree') continue;
    const old = byPath.get(t.workspace.path);
    if (!old || old.updatedAt < t.updatedAt) byPath.set(t.workspace.path, t);
  }
  const owners = new Map<string, OverlapReport['conflicts'][number]>();
  const skipped: Thread['id'][] = [];
  for (const thread of byPath.values()) {
    const { path, baseRef } = thread.workspace;
    try {
      if (!baseRef || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(baseRef))
        throw Error('No pinned base');
      await verifyWorktree(thread);
      const tracked = await git(path, [
        'diff',
        '--no-ext-diff',
        '--no-textconv',
        '--no-renames',
        '--name-only',
        '-z',
        baseRef,
        '--',
      ]);
      const added = await git(path, ['ls-files', '--others', '--exclude-standard', '-z', '--']);
      const seen = new Set<string>();
      for (const name of (tracked + added).split('\0')) {
        if (!name) continue;
        const key = process.platform === 'win32' ? name.toLowerCase() : name;
        if (seen.has(key)) continue;
        seen.add(key);
        const owner = owners.get(key) ?? { path: name, threads: [] };
        owner.threads.push(thread.id);
        owners.set(key, owner);
      }
    } catch {
      skipped.push(thread.id);
    }
  }
  const shared = [...owners.values()].filter((o) => o.threads.length > 1);
  return {
    checked: byPath.size - skipped.length,
    skipped,
    conflicts: shared.slice(0, 100),
    truncated: shared.length > 100,
  };
}
export async function collectWorktree(
  thread: Thread,
  projectRoot: string,
  now: number,
  retention = 7,
) {
  if (
    !thread.archivedAt ||
    thread.status !== 'archived' ||
    thread.workspace.mode !== 'worktree' ||
    thread.workspace.branch !== 'viber-desktop/' + thread.id ||
    now - thread.archivedAt < retention * 86400000
  )
    return false;
  await verifyWorktree(thread);
  const changes = await git(thread.workspace.path, [
    'status',
    '--porcelain',
    '-z',
    '--untracked-files=normal',
    '--ignored',
  ]);
  const installed: string[] = [];
  for (const entry of changes.split('\0').filter(Boolean)) {
    const path = entry.slice(3);
    if (!entry.startsWith('!! ')) return false;
    if (path.endsWith('/')) {
      // Setup can recreate these. Any other ignored directory may hold the user's work.
      if (!['node_modules', '.venv'].includes(basename(path))) return false;
      installed.push(path);
    } else {
      const [copy, source] = await Promise.all(
        [thread.workspace.path, projectRoot].map((dir) =>
          readFile(join(dir, path)).catch(() => undefined),
        ),
      );
      if (!copy || !source || !copy.equals(source)) return false;
    }
  }
  // Git for Windows follows directory junctions while deleting and would empty a linked package
  // outside the worktree. Node removes only the link itself.
  for (const path of installed)
    await rm(join(thread.workspace.path, path), { recursive: true, force: true, maxRetries: 3 });
  await changeWorktrees(projectRoot, ['remove', '--', thread.workspace.path]);
  return true;
}

const kinds: Record<string, 'add' | 'delete'> = { A: 'add', D: 'delete' };
export async function changedFiles(cwd: string, from: string, to: string) {
  const diff = (format: string) =>
    git(cwd, ['diff', '--no-ext-diff', '--no-renames', format, '-z', from, to, '--']);
  const [names, counts] = await Promise.all([diff('--name-status'), diff('--numstat')]);
  const lines = new Map(
    counts
      .split('\0')
      .filter(Boolean)
      .map((row) => {
        const [added, removed, ...path] = row.split('\t');
        return [path.join('\t'), { added: Number(added) || 0, removed: Number(removed) || 0 }];
      }),
  );
  const parts = names.split('\0').filter(Boolean);
  return Array.from({ length: parts.length / 2 }, (_, i) => {
    const path = parts[i * 2 + 1] ?? '';
    return {
      path,
      kind: kinds[parts[i * 2] ?? ''] ?? ('modify' as const),
      added: 0,
      removed: 0,
      ...lines.get(path),
    };
  });
}
// Puts the files of one snapshot in the place of another's. What belongs to neither stays, such as
// installed dependencies and new files. Edits to files of the snapshots are lost.
export async function switchFiles(cwd: string, from: string, to: string) {
  const index = join(tmpdir(), 'viber-desktop-switch-' + randomUUID());
  const env = { GIT_INDEX_FILE: index };
  try {
    await git(cwd, ['read-tree', from], env);
    // Finds the files that already are as they should be. Only the others are written.
    await git(cwd, ['update-index', '-q', '--refresh'], env);
    await git(cwd, ['read-tree', '--reset', '-u', to], env);
  } finally {
    await rm(index, { force: true });
  }
}
// While older files are in a task folder, a ref keeps the work itself. It outlives a crash, and Git
// does not throw away what it names. A parent is the older snapshot that is in the folder.
const HELD = 'refs/viber-desktop/held/';
const identity = ['-c', 'user.name=Viber Desktop', '-c', 'user.email=viber-desktop@localhost'];
export function heldRef(cwd: string) {
  const path = process.platform === 'win32' ? resolve(cwd).toLowerCase() : resolve(cwd);
  return HELD + createHash('sha256').update(path).digest('hex').slice(0, 40);
}
export const heldRefs = async (root: string) =>
  (await quiet(root, ['for-each-ref', '--format=%(refname)', HELD])).split('\n').filter(Boolean);
// Windows may still hold a file of a program that has just ended.
export async function switchBack(cwd: string, from: string, to: string) {
  for (let left = 4; ; left--) {
    try {
      return await switchFiles(cwd, from, to);
    } catch (error) {
      if (!left) throw error;
      await new Promise((done) => setTimeout(done, 500));
    }
  }
}
export async function holdFiles(cwd: string, now: string, extra: string[], start?: string) {
  const note = JSON.stringify(extra);
  const mark = async (parent: string[]) => {
    const args = [...identity, 'commit-tree', now, ...parent, '-m', note];
    await git(cwd, ['update-ref', heldRef(cwd), await git(cwd, args)]);
  };
  await mark([]);
  // Runs something on the older files and brings the work back.
  return async <T>(run: () => Promise<T>): Promise<T | undefined> => {
    if (!start) return undefined;
    await mark(['-p', start]);
    try {
      await switchFiles(cwd, now, start);
      return await run();
    } finally {
      await switchBack(cwd, start, now);
      await mark([]);
    }
  };
}
export const dropHeld = (cwd: string) => git(cwd, ['update-ref', '-d', heldRef(cwd)]);
// Finishes what a crash cut off. Files that match neither snapshot may be someone's later edits, so
// the folder is saved under a ref before they are replaced.
export async function recoverHeld(cwd: string, discard: (extra: string[]) => void) {
  const found = await quiet(cwd, ['log', '-1', '--format=%H %P', heldRef(cwd), '--']);
  const [now, start] = found.split(' ');
  if (!now) return undefined;
  discard(JSON.parse(await git(cwd, ['log', '-1', '--format=%B', now])));
  let saved: string | undefined;
  if (start) {
    const tree = await workspaceTree(cwd);
    const known = await git(cwd, ['rev-parse', now + '^{tree}', start + '^{tree}']);
    if (!known.split('\n').includes(tree)) {
      const message = 'Viber Desktop before recovery';
      const commit = await git(cwd, [...identity, 'commit-tree', tree, '-p', start, '-m', message]);
      saved = 'refs/viber-desktop/recovered/' + commit;
      await git(cwd, ['update-ref', saved, commit]);
    }
    await switchFiles(cwd, start, now);
  }
  await dropHeld(cwd);
  return { restored: Boolean(start), saved };
}
// The first and last new line of every change in one file.
export async function changedRanges(cwd: string, from: string, to: string, path: string) {
  const args = ['diff', '--no-ext-diff', '--no-textconv', '--no-color', '--no-renames', '-U0'];
  const diff = await git(cwd, [...args, from, to, '--', `:(literal)${path}`]);
  return [...diff.matchAll(/^@@ -\S+ \+(\d+)(?:,(\d+))? @@/gm)]
    .map(([, start, count = '1']) => [Number(start), Number(start) + Number(count) - 1] as const)
    .filter(([start, end]) => end >= start);
}
// Three-way merge of another worktree's snapshot into the files of this one, including changes
// that are not committed yet. On a conflict nothing changes.
export async function mergeSnapshot(thread: Thread, base: string, other: string, now: number) {
  const cwd = thread.workspace.path;
  if (![base, other].every((s) => /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(s)))
    throw new ViberError('GIT_ERROR', 'Expected snapshot IDs');
  const commit = (tree: string, parent: string) =>
    git(cwd, [
      '-c',
      'user.name=Viber Desktop',
      '-c',
      'user.email=viber-desktop@localhost',
      'commit-tree',
      tree,
      '-p',
      parent,
      '-m',
      'Viber Desktop merge',
    ]);
  const pre = await checkpoint(thread, undefined, 'manual', now);
  const current = await git(cwd, ['rev-parse', pre.commitSha + '^{tree}']);
  // With the shared base as parent, Git compares both sides with the point where they split.
  const ours = await commit(current, base);
  let conflict = false;
  const out = await git(
    cwd,
    ['merge-tree', '--write-tree', '--no-messages', '--name-only', '-z', ours, other],
    {},
    {
      raw: true,
      onConflict: () => {
        conflict = true;
      },
    },
  );
  const [tree = '', ...names] = out.split('\0').filter(Boolean);
  if (conflict) return { conflicts: names.length ? names : ['?'], files: [] };
  if (tree === current) return { conflicts: [], files: [] };
  const target = await commit(tree, 'HEAD');
  await restoreWorkspace(thread, pre, { ...pre, commitSha: target }, true);
  return { conflicts: [], files: await changedFiles(cwd, pre.commitSha, target) };
}

export async function combineSnapshots(root: string, base: string, snapshots: string[]) {
  if (
    snapshots.length < 2 ||
    ![base, ...snapshots].every((s) => /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(s))
  )
    throw new ViberError('GIT_ERROR', 'Invalid snapshots');
  let combined = base;
  let tree = '';
  for (const sha of snapshots) {
    if ((await git(root, ['rev-parse', sha + '^'])) !== base)
      throw new ViberError('GIT_ERROR', 'Snapshot is not based on the shared commit');
    try {
      tree = await git(root, ['merge-tree', '--write-tree', combined, sha]);
    } catch {
      throw new ViberError(
        'GIT_ERROR',
        'Cannot merge snapshots. Check conflicts and Git merge-tree support.',
      );
    }
    combined = await git(root, [
      '-c',
      'user.name=Viber Desktop',
      '-c',
      'user.email=viber-desktop@localhost',
      'commit-tree',
      tree,
      '-p',
      base,
      '-m',
      'Viber Desktop parallel tasks',
    ]);
  }
  if (tree === (await git(root, ['rev-parse', base + '^{tree}'])))
    throw new ViberError('GIT_ERROR', 'No changes to integrate');
  try {
    await git(root, ['diff', '--no-ext-diff', '--no-textconv', '--check', base, combined, '--']);
  } catch {
    throw new ViberError('GIT_ERROR', 'Check whitespace and conflict markers before integration');
  }
  return { tree, commit: combined };
}

export async function restorePart(
  thread: Thread,
  pre: Checkpoint,
  part: { path: string; head: string; tree: string; hunk?: number },
) {
  const cwd = thread.workspace.path;
  const { path, head, tree, hunk } = part;
  if (
    (await git(cwd, ['rev-parse', pre.commitSha + '^{tree}'])) !== tree ||
    (await git(cwd, ['rev-parse', 'HEAD'])) !== head
  )
    throw new ViberError('INVALID_STATE', 'Refresh before reverting');
  const changed = await git(cwd, [
    '--literal-pathspecs',
    'diff',
    '--name-only',
    '--no-renames',
    '-z',
    head,
    tree,
    '--',
    path,
  ]);
  if (changed !== path + '\0') throw new ViberError('INVALID_STATE', 'Select one changed file');
  const index = join(tmpdir(), 'viber-desktop-part-' + randomUUID());
  const env = { GIT_INDEX_FILE: index };
  try {
    await git(cwd, ['read-tree', tree], env);
    if (hunk === undefined)
      await git(
        cwd,
        ['--literal-pathspecs', 'restore', '--source=' + head, '--staged', '--', path],
        env,
      );
    else {
      const patch = await git(
        cwd,
        [
          '--literal-pathspecs',
          'diff',
          '--no-ext-diff',
          '--no-textconv',
          '--no-color',
          '--no-renames',
          '--src-prefix=a/',
          '--dst-prefix=b/',
          head,
          tree,
          '--',
          path,
        ],
        env,
        { raw: true },
      );
      const [header, ...hunks] = patch.split(/(?=^@@ )/m);
      const body = hunks[hunk];
      if (
        !body ||
        !header ||
        /^(new file mode|deleted file mode|old mode|new mode)/m.test(header) ||
        patch.includes('\uFFFD')
      )
        throw new ViberError('INVALID_STATE', 'Revert the entire file instead');
      await git(cwd, ['apply', '--cached', '--reverse', '--whitespace=nowarn', '-'], env, {
        input: header + body,
      });
    }
    const next = await git(cwd, ['write-tree'], env);
    const commitSha = await git(cwd, [
      '-c',
      'user.name=Viber Desktop',
      '-c',
      'user.email=viber-desktop@localhost',
      'commit-tree',
      next,
      '-p',
      head,
      '-m',
      'Restore selection',
    ]);
    await restoreWorkspace(thread, pre, { ...pre, commitSha });
  } finally {
    await rm(index, { force: true });
  }
}
