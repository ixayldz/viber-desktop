import { type Thread, ViberError } from '@viber-desktop/contracts';
import { checkpoint, git, mergeSnapshot, quiet, workspaceTree } from './index.js';

const appliedRef = (thread: Thread) => `refs/viber-desktop/applied/${thread.id}`;
const commitRef = (thread: Thread) => `refs/viber-desktop/commits/${thread.id}`;
const ownAuthor = ['-c', 'user.name=Viber Desktop', '-c', 'user.email=viber-desktop@localhost'];

// Brings the files of a task into the project folder. They stay uncommitted there. Work the person
// did in the meantime is merged, and on a conflict the folder does not change.
export async function applyToProject(thread: Thread, root: string, now: number) {
  const { baseRef } = thread.workspace;
  const branch = await quiet(root, ['symbolic-ref', '--short', 'HEAD']);
  if (!baseRef || !branch) throw new ViberError('GIT_ERROR', 'The project is not on a branch');
  const target = { ...thread, workspace: { ...thread.workspace, path: root, branch } };
  const point = await checkpoint(thread, undefined, 'manual', now);
  const applied = await quiet(root, ['rev-parse', '--verify', '-q', appliedRef(thread)]);
  let result: Awaited<ReturnType<typeof mergeSnapshot>> = { conflicts: ['?'], files: [] };
  // The project may already hold an earlier version of this task. When the start of the task gives
  // a conflict, that version is the better point to compare with.
  for (const base of [baseRef, applied].filter(Boolean)) {
    const tree = `${point.commitSha}^{tree}`;
    const args = ['commit-tree', tree, '-p', base, '-m', 'Viber Desktop apply'];
    const other = await git(root, [...ownAuthor, ...args]);
    result = await mergeSnapshot(target, base, other, now);
    if (result.conflicts.length) continue;
    await git(root, ['update-ref', appliedRef(thread), point.commitSha]);
    break;
  }
  return result;
}

function checkName(branch: string) {
  if (/^(main|master)$/i.test(branch))
    throw new ViberError('POLICY_DENIED', 'Use a separate branch instead of main or master');
}
// Records the reviewed files on a branch of their own. Later commits of the same task extend it.
// A task in the project folder also moves that folder to the branch, like `git switch -c`.
export async function commitWork(
  thread: Thread,
  input: { head: string; tree: string; message: string; branch?: string },
) {
  const cwd = thread.workspace.path;
  const { head, tree, message } = input;
  const local = thread.workspace.mode === 'local';
  if (head !== (await git(cwd, ['rev-parse', 'HEAD'])) || tree !== (await workspaceTree(cwd)))
    throw new ViberError('INVALID_STATE', 'Files changed. Refresh the diff.');
  const branch = input.branch ?? `viber-desktop/review-${thread.id}-${tree.slice(0, 10)}`;
  checkName(branch);
  await git(cwd, ['check-ref-format', '--branch', branch]);
  const ref = `refs/heads/${branch}`;
  const tip = await quiet(cwd, ['rev-parse', '--verify', '-q', ref]);
  const current = local && (await quiet(cwd, ['symbolic-ref', '-q', 'HEAD'])) === ref;
  const own = tip && tip === (await quiet(cwd, ['rev-parse', '--verify', '-q', commitRef(thread)]));
  if (tip && !own && !current)
    throw new ViberError('INVALID_STATE', `The branch ${branch} already exists`);
  const used = await git(cwd, ['worktree', 'list', '--porcelain']);
  if (tip && !current && used.split('\n').includes(`branch ${ref}`))
    throw new ViberError('INVALID_STATE', `The branch ${branch} is open in another folder`);
  const parent = tip || head;
  if (tree === (await git(cwd, ['rev-parse', `${parent}^{tree}`])))
    throw new ViberError('INVALID_STATE', 'No changes');
  // Only leftover conflict markers matter here. Whitespace is up to the project.
  const whitespace = 'core.whitespace=-trailing-space,-space-before-tab,-blank-at-eof';
  const check = ['diff', '--no-ext-diff', '--no-textconv', '--check', parent, tree, '--'];
  await git(cwd, ['-c', whitespace, ...check]).catch(() => {
    throw new ViberError('GIT_ERROR', 'Conflict markers are left in the files');
  });
  const author = (await quiet(cwd, ['config', 'user.email'])) ? [] : ownAuthor;
  const sha = await git(cwd, [...author, 'commit-tree', tree, '-p', parent, '-m', message]);
  await git(cwd, ['update-ref', ref, sha, tip || '0'.repeat(head.length)]);
  await git(cwd, ['update-ref', commitRef(thread), sha]);
  if (local) {
    if (!current) await git(cwd, ['symbolic-ref', 'HEAD', ref]);
    await git(cwd, ['reset', '--mixed', '-q']);
  }
  return { branch, sha };
}

// The page of a repository on the web, without any credentials from the remote address.
export function webAddress(remote: string) {
  const short = /^(?:[^@/]+@)?([^:/]+):(?!\/\/)(.+)$/.exec(remote);
  let host = short?.[1];
  let path = short?.[2];
  if (!short) {
    try {
      const url = new URL(remote);
      if (!/^(https?|ssh|git):$/.test(url.protocol)) return undefined;
      host = url.hostname;
      path = url.pathname;
    } catch {
      return undefined;
    }
  }
  // A drive letter is a local path.
  if (!host || !path || host.length === 1) return undefined;
  return `https://${host}/${path.replace(/^\/|\/$/g, '').replace(/\.git$/, '')}`;
}
export function newPrAddress(web: string | undefined, base: string, branch: string) {
  if (!web) return undefined;
  if (web.startsWith('https://github.com/'))
    return `${web}/compare/${encodeURIComponent(base)}...${encodeURIComponent(branch)}?expand=1`;
  if (web.includes('gitlab'))
    return `${web}/-/merge_requests/new?merge_request%5Bsource_branch%5D=${encodeURIComponent(branch)}`;
  return web;
}
export async function pushBranch(cwd: string, remote: string, branch: string) {
  checkName(branch);
  const ref = `refs/heads/${branch}`;
  await git(cwd, ['rev-parse', '--verify', '-q', ref]);
  await git(cwd, ['push', '--set-upstream', '--', remote, `${ref}:${ref}`]);
  const web = webAddress(await quiet(cwd, ['remote', 'get-url', '--push', remote]));
  const head = await quiet(cwd, ['symbolic-ref', '--short', `refs/remotes/${remote}/HEAD`]);
  const base = head.startsWith(`${remote}/`) ? head.slice(remote.length + 1) : 'main';
  return { branch, remote, base, web, newPr: newPrAddress(web, base, branch) };
}
