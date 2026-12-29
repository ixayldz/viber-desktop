import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import {
  type ArenaDiagnosis,
  type IntegrationPreview,
  type SnapshotTest,
  ViberError,
} from '@viber-desktop/contracts';
import { combineSnapshots, git, preview, verifyWorktree, workspaceTree } from '@viber-desktop/git';
import { spawn } from 'cross-spawn';
import type { RpcRouterDeps } from './rpc-router.js';

class FailedSuite extends Error {}
async function testSnapshot(root: string, tree: string) {
  const temp = await mkdtemp(join(tmpdir(), 'viber-desktop-check-'));
  const cwd = join(temp, 'source');
  try {
    await mkdir(cwd);
    const env = { GIT_INDEX_FILE: join(temp, 'index') };
    await git(root, ['read-tree', tree], env);
    await git(
      root,
      ['checkout-index', '--all', '--prefix=' + (cwd + sep).replaceAll('\\', '/')],
      env,
    );
    return await new Promise<number>((resolve, reject) => {
      const win = process.platform === 'win32';
      const child = spawn(process.execPath, ['--test', '--test-reporter=tap'], {
        cwd,
        shell: false,
        windowsHide: true,
        detached: !win,
        stdio: ['ignore', 'pipe', 'ignore'],
        env: Object.fromEntries(
          Object.entries(process.env).filter(([k]) =>
            /^(PATH|SYSTEMROOT|WINDIR|TEMP|TMP|TMPDIR)$/i.test(k),
          ),
        ),
      });
      let tail = '',
        expired = false;
      child.stdout?.setEncoding('utf8').on('data', (s) => {
        tail = (tail + s).slice(-4096);
      });
      const timer = setTimeout(() => {
        expired = true;
        if (!child.pid) return;
        if (win) {
          const kill = spawn(
            join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe'),
            ['/PID', String(child.pid), '/T', '/F'],
            { windowsHide: true, shell: false, stdio: 'ignore' },
          );
          kill.on('error', () => child.kill());
        } else {
          try {
            process.kill(-child.pid, 'SIGKILL');
          } catch {
            child.kill();
          }
        }
      }, 30000);
      child.once('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      child.once('close', (code) => {
        clearTimeout(timer);
        const count = Number(/^# pass (\d+)/m.exec(tail)?.[1]);
        if (!expired && code !== null && code !== 0 && Number(/^# fail (\d+)/m.exec(tail)?.[1]) > 0)
          reject(new FailedSuite('node --test failed'));
        else if (expired || code !== 0 || !count)
          reject(
            new ViberError(
              'INVALID_STATE',
              expired ? 'node --test timed out' : 'node --test failed or no tests passed',
            ),
          );
        else resolve(count);
      });
    });
  } finally {
    await rm(temp, { recursive: true, force: true, maxRetries: 3 });
  }
}
export async function diagnoseSnapshots(
  root: string,
  refs: [string, string, string, string],
): Promise<ArenaDiagnosis> {
  const results: SnapshotTest[] = [];
  for (const ref of refs) {
    try {
      results.push({ state: 'passed', count: await testSnapshot(root, ref) });
    } catch (error) {
      results.push({ state: error instanceof FailedSuite ? 'failed' : 'unknown' });
    }
  }
  const changed = await git(root, [
    'diff',
    '--name-only',
    '--no-renames',
    '-z',
    refs[0],
    refs[3],
    '--',
  ]);
  const suiteChanged = changed
    .split('\0')
    .some((path) => /(^|\/)(test|tests)(\/|\.)|[.-]test\.|\/test[-.]|^test[-.]/i.test(path));
  return {
    results,
    combinedOnly:
      !suiteChanged &&
      results.slice(0, 3).every((r) => r.state === 'passed' && r.count === results[0]?.count) &&
      results[3]?.state === 'failed',
  };
}
function collect(ctx: RpcRouterDeps, id: string) {
  const run = ctx.storage.listPipelines('arena').find((r) => r.id === id);
  if (
    run?.state !== 'parallel' ||
    !Array.isArray(run.data.ids) ||
    typeof run.data.baseRef !== 'string'
  )
    throw new ViberError('INVALID_STATE', 'No open parallel tasks');
  const project = ctx.storage.getProject(run.projectId);
  if (!project || project.archivedAt) throw new ViberError('NOT_FOUND', 'Project unavailable');
  const base = run.data.baseRef;
  const sources = run.data.ids.map((threadId) => {
    const thread = ctx.storage.getThread(threadId);
    const turn = ctx.storage.listTurns(threadId).at(-1);
    if (
      !thread ||
      thread.runId !== run.id ||
      thread.projectId !== run.projectId ||
      thread.role !== 'contender' ||
      thread.workspace.mode !== 'worktree' ||
      thread.workspace.baseRef !== base ||
      thread.archivedAt ||
      thread.status !== 'idle' ||
      turn?.status !== 'completed' ||
      !turn.checkpointAfter
    )
      throw new ViberError('INVALID_STATE', 'Finish all tasks successfully before integration');
    return { thread, sha: turn.checkpointAfter };
  });
  return { run, base, sources, root: project.rootPath };
}
const active = new Set<string>();
export async function integrate(
  ctx: RpcRouterDeps,
  p:
    | { runId: string }
    | { runId: string; tree: string; runTests: boolean }
    | { runId: string; tree: string; diagnose: true },
) {
  if (active.has(p.runId)) throw new ViberError('INVALID_STATE', 'Integration in progress');
  active.add(p.runId);
  try {
    const { run, base, sources, root } = collect(ctx, p.runId);
    const branch = 'viber-desktop/integration-' + run.id;
    const snapshots = sources.map((s) => s.sha);
    const { tree, commit } = await combineSnapshots(root, base, snapshots);
    const first = sources[0];
    if (!first) throw new ViberError('INVALID_STATE', 'No tasks');
    if (!('tree' in p))
      return {
        tree,
        branch,
        ...(await preview(first.thread, base, commit)),
      } satisfies IntegrationPreview;
    if (tree !== p.tree) throw new ViberError('INVALID_STATE', 'Preview changed');
    async function verify() {
      for (const { thread, sha } of sources) {
        await verifyWorktree(thread);
        if (
          (await git(thread.workspace.path, ['rev-parse', 'HEAD'])) !== base ||
          (await workspaceTree(thread.workspace.path)) !==
            (await git(root, ['rev-parse', sha + '^{tree}']))
        )
          throw new ViberError('INVALID_STATE', 'Worktree changed after snapshot');
      }
      const current = collect(ctx, p.runId);
      if (current.sources.some((s, i) => s.sha !== snapshots[i]))
        throw new ViberError('INVALID_STATE', 'Tasks changed');
    }
    await verify();
    if ('diagnose' in p) {
      const [a, b] = snapshots;
      if (!a || !b || snapshots.length !== 2)
        throw new ViberError('INVALID_STATE', 'Select exactly two tasks');
      const diagnosis = await diagnoseSnapshots(root, [base, a, b, tree]);
      await verify();
      return diagnosis;
    }
    const passed = p.runTests ? await testSnapshot(root, tree) : null;
    if (p.runTests) await verify();
    await git(root, ['update-ref', 'refs/heads/' + branch, commit, '0'.repeat(commit.length)]);
    const ts = ctx.orchestratorDeps.now();
    const result = {
      ...run,
      state: 'integrated',
      updatedAt: ts,
      data: { ...run.data, branch, commit, tree, snapshots, passed },
    };
    await ctx.eventStore.commit({
      events: [{ streamId: run.id, ts, body: { type: 'run.updated', payload: result } }],
      outbox: [],
    });
    return result;
  } finally {
    active.delete(p.runId);
  }
}
