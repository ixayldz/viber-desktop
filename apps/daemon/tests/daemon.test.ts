import { once } from 'node:events';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ClaudeAdapter } from '@viber-desktop/adapter-claude';
import { CodexAdapter } from '@viber-desktop/adapter-codex';
import type { DomainEvent, Thread, Turn } from '@viber-desktop/contracts';
import { collectWorktree, git } from '@viber-desktop/git';
import { spawn } from 'cross-spawn';
import { afterEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { type RunningDaemon, startDaemon } from '../src/index.js';

const tempDirs: string[] = [];
const daemons: RunningDaemon[] = [];

const SCENARIOS_DIR = resolve(
  fileURLToPath(new URL('.', import.meta.url)),
  '..',
  '..',
  '..',
  'fixtures',
  'mock-scenarios',
);

afterEach(async () => {
  for (const d of daemons.splice(0)) {
    await d.stop();
  }
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function createTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

class RpcTestClient {
  private nextId = 1;
  private readonly pending = new Map<
    number,
    { resolve: (val: unknown) => void; reject: (err: Error) => void }
  >();
  readonly notifications: Array<{ method: string; params: unknown }> = [];
  private readonly waitListeners: Array<() => void> = [];

  constructor(private readonly ws: WebSocket) {
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString()) as {
        id?: number;
        result?: unknown;
        error?: { code: number; message: string; data?: { viberCode?: string } };
        method?: string;
        params?: unknown;
      };
      if (msg.id !== undefined) {
        const entry = this.pending.get(msg.id);
        if (entry) {
          this.pending.delete(msg.id);
          if (msg.error) {
            const err = new Error(
              `${msg.error.data?.viberCode ?? msg.error.code}: ${msg.error.message}`,
            );
            entry.reject(err);
          } else {
            entry.resolve(msg.result);
          }
        }
      } else if (msg.method) {
        this.notifications.push({ method: msg.method, params: msg.params });
        for (const listener of this.waitListeners.splice(0)) {
          listener();
        }
      }
    });
  }

  static async connect(wsUrl: string, headers?: Record<string, string>): Promise<RpcTestClient> {
    const ws = new WebSocket(wsUrl, headers ? { headers } : undefined);
    await new Promise<void>((resolveConn, rejectConn) => {
      ws.once('open', () => resolveConn());
      ws.once('error', (err) => rejectConn(err));
    });
    return new RpcTestClient(ws);
  }

  call<T = unknown>(method: string, params?: unknown): Promise<T> {
    const id = this.nextId++;
    return new Promise((resolveCall, rejectCall) => {
      this.pending.set(id, {
        resolve: (v) => resolveCall(v as T),
        reject: rejectCall,
      });
      this.ws.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
    });
  }

  async waitForNotification(
    predicate: (n: { method: string; params: unknown }) => boolean,
    timeoutMs = 5000,
  ): Promise<{ method: string; params: unknown }> {
    const existing = this.notifications.find(predicate);
    if (existing) return existing;

    return await new Promise((resolveWait, rejectWait) => {
      const timer = setTimeout(() => {
        rejectWait(new Error('Timed out waiting for WS notification'));
      }, timeoutMs);

      const check = () => {
        const found = this.notifications.find(predicate);
        if (found) {
          clearTimeout(timer);
          resolveWait(found);
        } else {
          this.waitListeners.push(check);
        }
      };
      this.waitListeners.push(check);
    });
  }

  close(): void {
    this.ws.close();
  }
}

describe('daemon integration (M1)', () => {
  it('exchanges a local launch ticket once and rejects foreign origins', async () => {
    const d = await startDaemon({ homeDir: createTempDir('viber-desktop-open-'), port: 0 });
    daemons.push(d);
    const ticket = d.launchUrl().split('=')[1] ?? '';
    const redeem = (origin: string) =>
      fetch(d.httpUrl + '/api/local-launch', { method: 'POST', headers: { origin }, body: ticket });
    expect((await redeem('https://example.invalid')).status).toBe(403);
    const res = await redeem(d.httpUrl);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect((await res.json()).token === d.localToken).toBe(true);
    expect((await redeem(d.httpUrl)).status).toBe(403);
  });
  it('AC-4: rejects connections without a valid token', async () => {
    const homeDir = createTempDir('viber-desktop-home-auth-');
    const daemon = await startDaemon({
      homeDir,
      port: 0,
      scenariosDir: SCENARIOS_DIR,
    });
    daemons.push(daemon);

    // Header with bad token closes socket with 4401
    const badWs = new WebSocket(daemon.wsUrl, {
      headers: { Authorization: 'Bearer wrong-token' },
    });
    const closeCode = await new Promise<number>((resolveClose) => {
      badWs.once('close', (code) => resolveClose(code));
    });
    expect(closeCode).toBe(4401);

    // Connecting without header and calling project.list without hello returns UNAUTHORIZED
    const client = await RpcTestClient.connect(daemon.wsUrl);
    await expect(client.call('project.list')).rejects.toThrow(/UNAUTHORIZED/);
    await expect(
      client.call('hello', {
        clientName: 'test',
        protocolVersion: 1,
        token: 'invalid-token',
      }),
    ).rejects.toThrow(/UNAUTHORIZED/);
    client.close();
  });

  it('AC-1: runs mock echo scenario and emits events in expected order', async () => {
    const homeDir = createTempDir('viber-desktop-home-echo-');
    const repoDir = createTempDir('viber-desktop-repo-echo-');
    const daemon = await startDaemon({
      homeDir,
      port: 0,
      scenariosDir: SCENARIOS_DIR,
    });
    daemons.push(daemon);

    const client = await RpcTestClient.connect(daemon.wsUrl);
    const hello = await client.call<{ serverVersion: string; scopes: string[] }>('hello', {
      clientName: 'test-suite',
      protocolVersion: 1,
      token: daemon.localToken,
    });
    expect(hello.scopes).toContain('admin');

    await client.call('events.subscribe', { streams: '*', fromSeq: 0 });
    const project = await client.call<{ id: string }>('project.add', {
      rootPath: repoDir,
      name: 'demo',
    });

    const thread = await client.call<Thread>('thread.start', {
      projectId: project.id,
      provider: 'mock',
      workspaceMode: 'local',
      input: { text: 'Selam Viber Desktop' },
    });

    await client.waitForNotification(
      (n) =>
        n.method === 'event' &&
        (n.params as { event: DomainEvent }).event.type === 'thread.statusChanged' &&
        ((n.params as { event: DomainEvent }).event.payload as { status: string }).status ===
          'idle',
    );

    const events = client.notifications
      .filter((n) => n.method === 'event')
      .map((n) => (n.params as { event: DomainEvent }).event);

    const threadEvents = events.filter((e) => e.streamId === thread.id);
    const types = threadEvents.map((e) => e.type);

    expect(types[0]).toBe('thread.created');
    expect(types[1]).toBe('turn.started');
    expect(types).toContain('item.delta');
    expect(types).toContain('turn.completed');
    expect(types[types.length - 1]).toBe('thread.statusChanged');

    const detail = await client.call<{
      thread: Thread;
      turns: Turn[];
      items: Array<{ type: string; text?: string; status: string }>;
    }>('thread.get', { threadId: thread.id });

    expect(detail.thread.status).toBe('idle');
    expect(detail.turns[0]?.status).toBe('completed');
    const agentMsg = detail.items.find((i) => i.type === 'agent_message');
    expect(agentMsg?.status).toBe('completed');
    expect(agentMsg?.text).toContain('Mock yanıt: Selam Viber Desktop');

    client.close();
  });

  it('AC-3: reconnecting with fromSeq receives only missed events plus active item snapshot', async () => {
    const homeDir = createTempDir('viber-desktop-home-replay-');
    const repoDir = createTempDir('viber-desktop-repo-replay-');
    const daemon = await startDaemon({
      homeDir,
      port: 0,
      scenariosDir: SCENARIOS_DIR,
    });
    daemons.push(daemon);

    const client1 = await RpcTestClient.connect(daemon.wsUrl);
    await client1.call('hello', {
      clientName: 'c1',
      protocolVersion: 1,
      token: daemon.localToken,
    });
    await client1.call('events.subscribe', { streams: '*', fromSeq: 0 });
    const project = await client1.call<{ id: string }>('project.add', {
      rootPath: repoDir,
    });

    const seqBeforeThread = daemon.eventStore.getHeadSeq();

    const thread = await client1.call<Thread>('thread.start', {
      projectId: project.id,
      provider: 'mock',
      workspaceMode: 'local',
      input: { text: '#scenario:slow Yavaş test' },
    });

    // Wait until streaming has started and at least 2 deltas have arrived
    await client1.waitForNotification(
      (n) =>
        n.method === 'event' && (n.params as { event: DomainEvent }).event.type === 'item.delta',
    );
    await new Promise((r) => setTimeout(r, 280));

    // Reconnect with client2 starting from seqBeforeThread
    const client2 = await RpcTestClient.connect(daemon.wsUrl);
    await client2.call('hello', {
      clientName: 'c2',
      protocolVersion: 1,
      token: daemon.localToken,
    });
    await client2.call('events.subscribe', {
      streams: [thread.id],
      fromSeq: seqBeforeThread,
    });

    const batchNotif = await client2.waitForNotification((n) => n.method === 'events.batch');
    const batchEvents = (batchNotif.params as { events: DomainEvent[] }).events;
    expect(batchEvents.every((e) => e.seq > seqBeforeThread)).toBe(true);
    expect(batchEvents.some((e) => e.type === 'thread.created')).toBe(true);
    expect(batchEvents.some((e) => e.type === 'project.added')).toBe(false);

    const snapNotif = await client2.waitForNotification(
      (n) =>
        n.method === 'event' && (n.params as { event: DomainEvent }).event.type === 'item.snapshot',
    );
    const snapEvent = (snapNotif.params as { event: DomainEvent }).event;
    expect(snapEvent.type).toBe('item.snapshot');
    if (snapEvent.type === 'item.snapshot') {
      expect(snapEvent.payload.item.type).toBe('agent_message');
      if (snapEvent.payload.item.type === 'agent_message') {
        expect(snapEvent.payload.item.text.length).toBeGreaterThan(0);
      }
    }

    // Wait for completion
    await client2.waitForNotification(
      (n) =>
        n.method === 'event' &&
        (n.params as { event: DomainEvent }).event.type === 'turn.completed',
      10_000,
    );

    client1.close();
    client2.close();
  });

  async function setup() {
    const homeDir = createTempDir('viber-desktop-home-');
    const d = await startDaemon({ homeDir, port: 0, scenariosDir: SCENARIOS_DIR });
    daemons.push(d);
    const c = await RpcTestClient.connect(d.wsUrl);
    await c.call('hello', { clientName: 'tests', protocolVersion: 1, token: d.localToken });
    async function start(text: string, planOnly = false) {
      const rootPath = createTempDir('viber-desktop-repo-');
      const project = await c.call<{ id: string }>('project.add', { rootPath });
      return c.call<Thread>('thread.start', {
        projectId: project.id,
        provider: 'mock',
        input: { text, planOnly },
      });
    }
    return { homeDir, d, c, start };
  }
  it('runs a headless task, waits for its response and syncs memory via the CLI', async () => {
    const { homeDir, c, d } = await setup();
    const root = createTempDir('viber-desktop-cli-repo-');
    const { local } = await import('../../cli/src/local.js');
    vi.stubEnv('VIBER_DESKTOP_HOME', homeDir);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      const project = ['--project', root];
      expect(
        await local('run', ['headless', '--provider', 'mock', '--local', '--wait', ...project]),
      ).toBe(0);
      expect(log).toHaveBeenCalledWith(expect.stringContaining('headless'));
      expect(await local('memory', ['status', ...project])).toBe(0);
      expect(await local('memory', ['sync', ...project])).toBe(0);
      expect(await local('gc', [])).toBe(0);
      expect(d.storage.listThreads()).toHaveLength(1);
      await expect(local('run', ['live', ...project])).rejects.toThrow('--trust');
    } finally {
      vi.unstubAllEnvs();
      log.mockRestore();
      c.close();
    }
  }, 30000);
  it('limits file search and source previews to visible text files in the selected project', async () => {
    const { c } = await setup();
    try {
      const root = createTempDir('viber-desktop-source-');
      await git(root, ['init', '-b', 'dev']);
      writeFileSync(join(root, 'main.ts'), 'export const n=1');
      writeFileSync(join(root, '.env'), 'ignored');
      writeFileSync(join(root, 'large.ts'), 'x'.repeat(140000));
      const { id: projectId } = await c.call<{ id: string }>('project.add', { rootPath: root });
      expect(await c.call('file.search', { projectId, query: 'main' })).toEqual(['main.ts']);
      expect(await c.call('file.read', { projectId, path: 'main.ts' })).toContain('const n');
      for (const path of ['../file', '.env', '.git/config', 'large.ts', 'C:/file'])
        await expect(c.call('file.read', { projectId, path })).rejects.toThrow();
      expect(await c.call('git.status', { projectId })).toContain('main.ts');
    } finally {
      c.close();
    }
  });
  it('reviews unique safe suggestions once against the current revision', async () => {
    const { start, c, d } = await setup();
    try {
      const t = await start('#scenario:memory');
      await vi.waitFor(() => expect(d.storage.getThread(t.id)?.status).toBe('idle'), {
        timeout: 10000,
      });
      const p = { projectId: t.projectId };
      const list = () => c.call<{ id: string; text: string }[]>('memory.proposals.list', p);
      const notes = await list();
      expect(notes.map((n) => n.text)).toEqual(['Local fixtures', 'Review docs']);
      const before = await c.call<{ revision: string; project: string }>('memory.status', p);
      expect(before.project).toBe('');
      const accept = { ...p, id: notes[0]?.id, revision: before.revision, document: 'conventions' };
      const after = await c.call<{ revision: string; conventions: string }>(
        'memory.proposals.accept',
        accept,
      );
      expect(after.conventions).toBe('- Local fixtures\n');
      await expect(
        c.call('memory.proposals.accept', { ...accept, revision: after.revision }),
      ).rejects.toThrow();
      await expect(
        c.call('memory.proposals.reject', { ...accept, id: notes[1]?.id }),
      ).rejects.toThrow();
      await c.call('memory.proposals.reject', { ...p, id: notes[1]?.id, revision: after.revision });
      expect(await list()).toEqual([]);
    } finally {
      c.close();
    }
  });
  it('publishes only reviewed parallel snapshots, gates tests and refuses conflicts', async () => {
    const { c, d } = await setup();
    try {
      const root = createTempDir('viber-desktop-integrate-');
      await git(root, ['init', '-b', 'dev']);
      await git(root, [
        '-c',
        'user.name=Viber Desktop',
        '-c',
        'user.email=test@example.invalid',
        'commit',
        '--allow-empty',
        '-m',
        'base',
      ]);
      const head = await git(root, ['rev-parse', 'HEAD']);
      const { id: projectId } = await c.call<{ id: string }>('project.add', { rootPath: root });
      async function split(scenario: string) {
        const run = await c.call<{ id: string; data: { ids: string[] } }>('arena.start', {
          projectId,
          goal: 'Combine changes',
          tasks: ['#scenario:edit-and-command', '#scenario:' + scenario],
          contenders: [{ provider: 'mock' }, { provider: 'mock' }],
        });
        await vi.waitFor(
          () =>
            expect(run.data.ids.map((id) => d.storage.getThread(id)?.status)).toEqual([
              'idle',
              'idle',
            ]),
          { timeout: 40000 },
        );
        return { runId: run.id };
      }
      const p = await split('add-test');
      const { tree, patch, branch } = await c.call<{ tree: string; patch: string; branch: string }>(
        'arena.preview',
        p,
      );
      expect(patch).toContain('hello.test.cjs');
      expect(patch).toContain('hello.txt');
      await expect(
        c.call('arena.integrate', { ...p, tree: head, runTests: false }),
      ).rejects.toThrow();
      const submit = () =>
        c.call<{ data: { passed: number } }>('arena.integrate', { ...p, tree, runTests: true });
      expect((await submit()).data.passed).toBe(1);
      expect(await git(root, ['ls-tree', '--name-only', branch])).toContain('hello.txt');
      expect(await git(root, ['rev-parse', 'HEAD'])).toBe(head);
      expect(await git(root, ['status', '--porcelain'])).toBe('');
      await expect(submit()).rejects.toThrow();
      const conflict = await split('conflict');
      await expect(c.call('arena.preview', conflict)).rejects.toThrow();
      const empty = await split('echo');
      const preview = await c.call<{ tree: string; branch: string }>('arena.preview', empty);
      await expect(
        c.call('arena.integrate', { ...empty, tree: preview.tree, runTests: true }),
      ).rejects.toThrow();
      expect(await git(root, ['branch', '--list', preview.branch])).toBe('');
    } finally {
      c.close();
    }
  }, 150000);
  it('compares the same revision, commits a review once and rebuilds the result', async () => {
    const { homeDir, d, c } = await setup();
    try {
      const rootPath = createTempDir('viber-desktop-arena-');
      await git(rootPath, ['init', '-b', 'dev']);
      await git(rootPath, [
        '-c',
        'user.name=Viber Desktop',
        '-c',
        'user.email=test@example.invalid',
        'commit',
        '--allow-empty',
        '-m',
        'initial',
      ]);
      const { id: projectId } = await c.call<{ id: string }>('project.add', { rootPath });
      const params = {
        projectId,
        goal: '#scenario:edit-and-command compare',
        contenders: [{ provider: 'mock' }, { provider: 'mock' }],
      };
      await expect(
        c.call('arena.start', {
          ...params,
          contenders: [{ provider: 'mock' }, { provider: 'codex' }],
        }),
      ).rejects.toThrow();
      await expect(
        c.call('arena.start', { ...params, tasks: ['duplicate', 'duplicate'] }),
      ).rejects.toThrow();
      const run = await c.call<{ id: string; data: { ids: string[]; baseRef: string } }>(
        'arena.start',
        params,
      );
      const [threadId, other] = run.data.ids;
      if (!threadId || !other) throw Error('missing contenders');
      const pick = { runId: run.id, threadId };
      await expect(c.call('arena.pick', pick)).rejects.toThrow();
      await vi.waitFor(
        () => expect(d.storage.listThreads().filter((t) => t.status === 'idle')).toHaveLength(2),
        { timeout: 40000 },
      );
      const winner = d.storage.getThread(threadId);
      expect(winner?.workspace.baseRef).toBe(run.data.baseRef);
      expect(d.storage.getThread(other)?.workspace.baseRef).toBe(run.data.baseRef);
      expect(winner?.workspace.path).not.toBe(d.storage.getThread(other)?.workspace.path);
      await c.call('arena.pick', pick);
      await expect(c.call('arena.pick', pick)).rejects.toThrow();
      expect(d.storage.getThread(other)?.status).toBe('archived');
      const review = await c.call<Thread>('review.cross', { threadId, provider: 'mock' });
      expect(review.policy).toBe('read_only');
      expect(review.workspace.path).toBe(winner?.workspace.path);
      await expect(c.call('turn.start', { threadId, input: { text: 'race' } })).rejects.toThrow();
      await vi.waitFor(() => expect(d.storage.getThread(review.id)?.status).toBe('idle'), {
        timeout: 30000,
      });
      const comments = d.storage.listComments(threadId);
      expect(comments).toMatchObject([
        { author: 'reviewer:mock', path: 'hello.txt', status: 'draft' },
      ]);
      const send = { threadId, commentIds: comments.map((x) => x.id) };
      await expect(c.call('review.send', { ...send, threadId: other })).rejects.toThrow();
      await c.call('review.send', send);
      await vi.waitFor(() => expect(d.storage.getThread(threadId)?.status).toBe('idle'), {
        timeout: 30000,
      });
      await expect(c.call('review.send', send)).rejects.toThrow();
      expect(d.storage.listTurns(threadId)).toHaveLength(2);
      c.close();
      await d.stop();
      const restored = await startDaemon({
        homeDir,
        rebuild: true,
        port: 0,
        scenariosDir: SCENARIOS_DIR,
      });
      daemons.push(restored);
      expect(restored.storage.listPipelines('arena')[0]?.data.winner).toBe(threadId);
      expect(restored.storage.listComments(threadId)).toMatchObject([{ status: 'sent' }]);
      expect(restored.storage.listThreads().some((t) => t.id === other)).toBe(false);
    } finally {
      c.close();
    }
  }, 150000);
  it('interrupts a streaming turn, rejects a second daemon and closes live buffers', async () => {
    const { d, c, start, homeDir } = await setup();
    try {
      const t = await start('#scenario:slow');
      await vi.waitFor(() => expect(d.liveBus.getActiveSnapshots('*', 0)).toHaveLength(1));
      await expect(startDaemon({ homeDir, port: 0 })).rejects.toThrow('already running');
      expect(d.storage.getThread(t.id)?.status).toBe('running');
      await c.call('turn.interrupt', { threadId: t.id });
      await vi.waitFor(() => expect(d.storage.getThread(t.id)?.status).toBe('interrupted'));
      expect(d.liveBus.getActiveSnapshots('*', 0)).toHaveLength(0);
      expect(d.storage.listItems(t.id).at(-1)?.status).toBe('failed');
    } finally {
      c.close();
    }
  });
  it('runs a different workspace during approval and interrupts the pending approval', async () => {
    const { d, c, start } = await setup();
    try {
      const a = await start('#scenario:approval-branch');
      await vi.waitFor(() => expect(d.storage.listPendingApprovals(a.id)).toHaveLength(1));
      const approvalId = d.storage.listPendingApprovals(a.id)[0]?.id;
      expect(d.storage.listItems(a.id).at(-1)?.type).toBe('approval');
      const b = await start('echo');
      await vi.waitFor(() => expect(d.storage.getThread(b.id)?.status).toBe('idle'));
      expect(d.storage.getThread(a.id)?.status).toBe('awaiting_approval');
      await c.call('turn.interrupt', { threadId: a.id });
      await vi.waitFor(() => expect(d.storage.getThread(a.id)?.status).toBe('interrupted'));
      expect(d.storage.listPendingApprovals()).toHaveLength(0);
      await expect(
        c.call('approval.respond', { approvalId, decision: 'allow_once' }),
      ).rejects.toThrow();
      expect(d.storage.getThread(a.id)?.status).toBe('interrupted');
    } finally {
      c.close();
    }
  });
  it('remembers one exact Claude command per task and blocks destructive ones without asking', async () => {
    const { d, c } = await setup();
    try {
      const commands = [
        'pnpm test',
        'pnpm test',
        'pnpm test && pnpm lint',
        'pnpm test --all',
        'rm -rf /',
      ];
      const replies: Array<{ behavior: string; message?: string }> = [];
      d.adapterHost.registerAdapter(
        new ClaudeAdapter((_bin, _args, _cwd, emit) => ({
          close() {},
          async call() {
            return {};
          },
          write(msg) {
            if (msg.type === 'control_response')
              replies.push((msg.response as { response: { behavior: string } }).response);
            if (msg.type !== 'user') return;
            void (async () => {
              for (const command of commands)
                await emit({
                  type: 'control_request',
                  request_id: command,
                  request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command } },
                });
              await emit({ type: 'result', subtype: 'success' });
            })();
          },
        })),
      );
      const rootPath = createTempDir('viber-desktop-claude-');
      const { id: projectId } = await c.call<{ id: string }>('project.add', { rootPath });
      const { fingerprint } = await c.call<{ fingerprint: string }>('project.trustStatus', {
        projectId,
      });
      await c.call('project.trust', { projectId, fingerprint });
      const run = () =>
        c.call<Thread>('thread.start', {
          projectId,
          provider: 'claude',
          workspaceMode: 'local',
          input: { text: 'test' },
        });
      const t = await run();
      async function answer(id: string, command: string, decision: string) {
        await vi.waitFor(() =>
          expect(d.storage.listPendingApprovals(id)[0]?.command).toBe(command),
        );
        const approval = d.storage.listPendingApprovals(id)[0];
        await c.call('approval.respond', { approvalId: approval?.id, decision });
        return approval?.options;
      }
      expect(await answer(t.id, 'pnpm test', 'allow_session')).toContain('allow_session');
      // The repeat is approved silently. A compound command is not remembered for the task, only
      // as one rule for each of its parts.
      expect(await answer(t.id, 'pnpm test && pnpm lint', 'deny')).toEqual([
        'allow_once',
        'allow_project',
        'deny',
      ]);
      await answer(t.id, 'pnpm test --all', 'allow_once');
      await vi.waitFor(() => expect(d.storage.getThread(t.id)?.status).toBe('idle'));
      expect(replies.map((r) => r.behavior)).toEqual(['allow', 'allow', 'deny', 'allow', 'deny']);
      expect(replies.at(-1)?.message).toContain('home directory');
      expect(d.storage.listItems(t.id).filter((i) => i.type === 'approval')).toHaveLength(3);
      const other = await run();
      await answer(other.id, 'pnpm test', 'deny');
      await c.call('turn.interrupt', { threadId: other.id });
      await vi.waitFor(() => expect(d.storage.getThread(other.id)?.status).toBe('interrupted'));
    } finally {
      c.close();
    }
  });
  it('limits plan mode to one turn and restores normal editing', async () => {
    const { d, c, start } = await setup();
    try {
      const a = await start('first', true);
      await vi.waitFor(() => expect(d.storage.getThread(a.id)?.status).toBe('idle'));
      expect(d.storage.getThread(a.id)?.policy).toBe('supervised');
      for (const planOnly of [true, false]) {
        const t = await c.call<Turn>('turn.start', {
          threadId: a.id,
          input: { text: '#scenario:edit-and-command', planOnly },
        });
        await vi.waitFor(() =>
          expect(d.storage.getTurn(t.id)?.status).toBe(planOnly ? 'failed' : 'completed'),
        );
        expect(existsSync(join(a.workspace.path, 'hello.txt'))).toBe(!planOnly);
      }
    } finally {
      c.close();
    }
  });
  it('isolates concurrent turns from one repository in separate worktrees', async () => {
    const { d, c } = await setup();
    try {
      const rootPath = createTempDir('viber-desktop-git-');
      await git(rootPath, ['init', '-b', 'dev']);
      const lines = Array.from({ length: 24 }, (_, n) => String(n)).join('\n') + '\n';
      writeFileSync(join(rootPath, 'two.txt'), lines);
      await git(rootPath, ['add', 'two.txt']);
      await git(rootPath, [
        '-c',
        'user.name=Viber Desktop',
        '-c',
        'user.email=test@example.invalid',
        'commit',
        '--allow-empty',
        '-m',
        'initial',
      ]);
      const project = await c.call<{ id: string }>('project.add', { rootPath });
      const [a, b] = await Promise.all(
        ['approval-branch', 'edit-and-command'].map((name) =>
          c.call<Thread>('thread.start', {
            projectId: project.id,
            workspaceMode: 'worktree',
            provider: 'mock',
            input: { text: '#scenario:' + name },
          }),
        ),
      );
      if (!a || !b) throw Error('missing threads');
      expect(a.workspace.path).not.toBe(b.workspace.path);
      await vi.waitFor(() => expect(d.storage.getThread(a.id)?.status).toBe('awaiting_approval'), {
        timeout: 30000,
      });
      await vi.waitFor(() => expect(d.storage.getThread(b.id)?.status).toBe('idle'), {
        timeout: 30000,
      });
      expect(existsSync(join(rootPath, 'hello.txt'))).toBe(false);
      expect(existsSync(join(a.workspace.path, 'hello.txt'))).toBe(false);
      writeFileSync(join(a.workspace.path, 'hello.txt'), 'other');
      const overlaps = await c.call<{
        checked: number;
        conflicts: { path: string; threads: string[] }[];
      }>('worktree.overlaps', { projectId: project.id });
      expect(overlaps.checked).toBe(2);
      expect(overlaps.conflicts).toEqual([
        { path: 'hello.txt', threads: expect.arrayContaining([a.id, b.id]) },
      ]);
      expect(existsSync(join(b.workspace.path, 'hello.txt'))).toBe(true);
      expect(d.storage.listCheckpoints(b.id).map((c) => c.kind)).toEqual(['before', 'after']);
      expect(await git(b.workspace.path, ['diff', '--cached'])).toBe('');
      expect(await git(b.workspace.path, ['rev-parse', 'HEAD'])).toBe(
        await git(rootPath, ['rev-parse', 'HEAD']),
      );
      const diff = await c.call<{ patch: string }>('diff.preview', {
        threadId: b.id,
        scope: 'turn',
      });
      expect(diff.patch).toContain('hello.txt');
      const [from, to] = d.storage.listCheckpoints(b.id);
      const range = { threadId: b.id, scope: 'range', from: from?.id, to: to?.id };
      expect(await c.call('diff.get', range)).toEqual(diff);
      await expect(c.call('diff.get', { ...range, to: 'HEAD' })).rejects.toThrow();
      const current = await c.call<{ head: string; tree: string; patch: string }>('diff.get', {
        threadId: b.id,
        scope: 'uncommitted',
      });
      expect(current.patch).toBe(diff.patch);
      const save = { ...current, threadId: b.id, message: 'Save work' };
      await expect(c.call('git.commit', { ...save, tree: current.head })).rejects.toThrow();
      const { branch } = await c.call<{ branch: string }>('git.commit', save);
      expect(await git(rootPath, ['ls-tree', '--name-only', branch])).toContain('hello.txt');
      expect(await git(b.workspace.path, ['rev-parse', 'HEAD'])).toBe(current.head);
      await expect(c.call('git.commit', save)).rejects.toThrow();
      expect(
        await collectWorktree({ ...b, status: 'archived', archivedAt: 1 }, rootPath, Date.now()),
      ).toBe(false);
      expect(existsSync(join(b.workspace.path, 'hello.txt'))).toBe(true);
      const checkpointId = d.storage.listCheckpoints(b.id)[0]?.id;
      await expect(c.call('checkpoint.create', { threadId: a.id })).rejects.toThrow();
      const manual = await c.call<{ id: string }>('checkpoint.create', { threadId: b.id });
      expect(manual.id).toBeTruthy();
      const undo = await c.call<{ preRestoreCheckpointId: string }>('checkpoint.restore', {
        threadId: b.id,
        checkpointId,
      });
      expect(existsSync(join(b.workspace.path, 'hello.txt'))).toBe(false);
      await c.call('checkpoint.restore', {
        threadId: b.id,
        checkpointId: undo.preRestoreCheckpointId,
      });
      expect(existsSync(join(b.workspace.path, 'hello.txt'))).toBe(true);
      expect(await git(b.workspace.path, ['diff', '--cached'])).toBe('');
      const draft = await c.call<{ id: string }>('comment.create', {
        threadId: b.id,
        targetType: 'diff',
        targetRef: d.storage.listTurns(b.id).at(-1)?.id,
        path: 'hello.txt',
        startLine: 1,
        body: 'change',
      });
      const params = { threadId: b.id, commentId: draft.id };
      await c.call('comment.update', { ...params, body: 'changed' });
      expect(d.storage.listComments(b.id)[0]?.body).toBe('changed');
      await c.call('comment.delete', params);
      await expect(c.call('comment.update', { ...params, body: 'again' })).rejects.toThrow();
      const rollback = await c.call<{ preRestoreCheckpointId: string }>('diff.revertFile', {
        ...save,
        path: 'hello.txt',
      });
      expect(existsSync(join(b.workspace.path, 'hello.txt'))).toBe(false);
      await c.call('checkpoint.restore', {
        threadId: b.id,
        checkpointId: rollback.preRestoreCheckpointId,
      });
      writeFileSync(
        join(b.workspace.path, 'two.txt'),
        'changed\n' + lines.slice(2).replace('23\n', 'last\n'),
      );
      const pending = await c.call<{ tree: string; head: string }>('diff.get', {
        threadId: b.id,
        scope: 'uncommitted',
      });
      const hunk = {
        threadId: b.id,
        path: 'two.txt',
        hunk: 0,
        tree: pending.tree,
        head: pending.head,
      };
      await c.call('diff.revertHunk', hunk);
      await expect(c.call('diff.revertHunk', hunk)).rejects.toThrow();
      expect(await git(b.workspace.path, ['diff', '--', 'two.txt'])).toContain('+last');
      expect(await git(b.workspace.path, ['diff', '--', 'two.txt'])).not.toContain('+changed');
      expect(existsSync(join(b.workspace.path, 'hello.txt'))).toBe(true);
      await c.call('turn.interrupt', { threadId: a.id });
    } finally {
      c.close();
    }
  }, 90000);

  it('blocks simultaneous turns across a transferred worktree', async () => {
    const { d, c } = await setup();
    try {
      const rootPath = createTempDir('viber-desktop-handoff-');
      await git(rootPath, ['init', '-b', 'dev']);
      await git(rootPath, [
        '-c',
        'user.name=Viber Desktop',
        '-c',
        'user.email=test@example.invalid',
        'commit',
        '--allow-empty',
        '-m',
        'initial',
      ]);
      const { id: projectId } = await c.call<{ id: string }>('project.add', { rootPath });
      const source = await c.call<Thread>('thread.start', {
        projectId,
        provider: 'mock',
        workspaceMode: 'worktree',
        input: { text: 'start' },
      });
      await vi.waitFor(() => expect(d.storage.getThread(source.id)?.status).toBe('idle'), {
        timeout: 30000,
      });
      const params = {
        threadId: source.id,
        toProvider: 'mock',
        summary: '#scenario:approval-branch transfer',
      };
      const next = await c.call<Thread>('thread.handoff', params);
      expect(next.parentId).toBe(source.id);
      expect(next.workspace.path).toBe(source.workspace.path);
      await expect(c.call('thread.handoff', params)).rejects.toThrow();
      await expect(
        c.call('turn.start', { threadId: source.id, input: { text: 'concurrent' } }),
      ).rejects.toThrow();
      await vi.waitFor(
        () => expect(d.storage.getThread(next.id)?.status).toBe('awaiting_approval'),
        { timeout: 30000 },
      );
      await c.call('turn.interrupt', { threadId: next.id });
    } finally {
      c.close();
    }
  }, 90000);
  it('requires renewed trust when project config changes', async () => {
    const { c } = await setup();
    try {
      const rootPath = createTempDir('viber-desktop-trust-');
      const project = await c.call<{ id: string }>('project.add', { rootPath });
      const params = { projectId: project.id };
      const info = await c.call<{ fingerprint: string; trusted: boolean }>(
        'project.trustStatus',
        params,
      );
      expect(info.trusted).toBe(false);
      await c.call('project.trust', { ...params, fingerprint: info.fingerprint });
      expect(await c.call('project.trustStatus', params)).toMatchObject({ trusted: true });
      const { writeFileSync } = await import('node:fs');
      writeFileSync(join(rootPath, '.mcp.json'), '{}');
      expect(await c.call('project.trustStatus', params)).toMatchObject({ trusted: false });
      await expect(
        c.call('project.trust', { ...params, fingerprint: info.fingerprint }),
      ).rejects.toThrow('Configuration changed');
    } finally {
      c.close();
    }
  });
  it('hands off a quota-limited generator once with its worktree and approved criteria', async () => {
    const { d, c } = await setup();
    try {
      const rootPath = createTempDir('viber-desktop-transfer-');
      await git(rootPath, ['init', '-b', 'dev']);
      await git(rootPath, [
        '-c',
        'user.name=Viber Desktop',
        '-c',
        'user.email=test@example.invalid',
        'commit',
        '--allow-empty',
        '-m',
        'initial',
      ]);
      const { id: projectId } = await c.call<{ id: string }>('project.add', { rootPath });
      const { fingerprint } = await c.call<{ fingerprint: string }>('project.trustStatus', {
        projectId,
      });
      await c.call('project.trust', { projectId, fingerprint });
      const memory = await c.call<{ revision: string }>('memory.status', { projectId });
      await c.call('memory.save', {
        projectId,
        revision: memory.revision,
        document: 'project',
        text: 'Use test fixtures',
      });
      const status = await c.call<{ trusted: boolean; fingerprint: string }>(
        'project.trustStatus',
        { projectId },
      );
      expect(status.trusted).toBe(false);
      await c.call('project.trust', { projectId, fingerprint: status.fingerprint });
      let calls = 0;
      d.adapterHost.registerAdapter(
        new CodexAdapter((_bin, _args, cwd, emit) => ({
          close() {},
          write() {},
          async call(method) {
            if (method === 'turn/start') {
              calls++;
              if (calls === 2) {
                writeFileSync(join(cwd, 'partial.txt'), 'partial');
                await emit({
                  method: 'turn/completed',
                  params: {
                    turn: { status: 'failed', error: { codexErrorInfo: 'usageLimitExceeded' } },
                  },
                });
              } else {
                const text = JSON.stringify(
                  calls === 1
                    ? { plan: 'keep partial', criteria: ['preserve file'] }
                    : {
                        criteria: [{ id: 1, result: 'pass', evidence: 'partial.txt' }],
                        summary: 'verified',
                      },
                );
                await emit({
                  method: 'item/completed',
                  params: { item: { type: 'agentMessage', id: 'a', text } },
                });
                await emit({ method: 'turn/completed', params: { turn: { status: 'completed' } } });
              }
            }
            return { thread: { id: 't' }, account: { type: 'chatgpt' } };
          },
        })),
      );
      let received = '',
        continued = false;
      const dest = new ClaudeAdapter((_bin, _args, cwd, emit) => ({
        close() {},
        async call() {
          return {};
        },
        write(msg) {
          received = JSON.stringify(msg);
          continued = existsSync(join(cwd, 'partial.txt'));
          void emit({ type: 'result', subtype: 'success' });
        },
      }));
      dest.detect = async () => ({
        installed: true,
        authenticated: true,
        version: 'test',
        hint: '',
      });
      d.adapterHost.registerAdapter(dest);
      const { id: runId } = await c.call<{ id: string }>('pipeline.start', {
        projectId,
        goal: 'test transfer',
        planner: 'codex',
        generator: 'codex',
        evaluator: 'codex',
        models: { generator: 'old-model' },
      });
      const run = () => d.storage.listPipelines()[0];
      await vi.waitFor(() => expect(run()?.state).toBe('awaiting_spec_approval'), {
        timeout: 30000,
      });
      await c.call('pipeline.control', { runId, action: 'approve_spec' });
      await vi.waitFor(() => expect(run()?.state).toBe('awaiting_handoff'), { timeout: 30000 });
      const params = { runId, threadId: run()?.data.threadId, provider: 'claude' };
      await expect(c.call('pipeline.handoff', { ...params, provider: 'codex' })).rejects.toThrow();
      await c.call('pipeline.handoff', params);
      await expect(c.call('pipeline.handoff', params)).rejects.toThrow();
      await vi.waitFor(() => expect(run()?.state).toBe('final_review'), { timeout: 30000 });
      expect(received).toContain('preserve file');
      expect(received).toContain('Use test fixtures');
      expect(continued).toBe(true);
      expect(run()?.data.attempt).toBe(1);
      expect(d.storage.listThreads().find((t) => t.provider === 'claude')?.model).toBeUndefined();
      expect(run()?.data.handoffs).toHaveLength(1);
    } finally {
      c.close();
    }
  }, 120000);
  it('does not accept an evaluator pass when the browser target is missing', async () => {
    const { d, c } = await setup();
    try {
      const rootPath = createTempDir('viber-desktop-missing-page-');
      await git(rootPath, ['init', '-b', 'dev']);
      await git(rootPath, [
        '-c',
        'user.name=Viber Desktop',
        '-c',
        'user.email=test@example.invalid',
        'commit',
        '--allow-empty',
        '-m',
        'initial',
      ]);
      const { id: projectId } = await c.call<{ id: string }>('project.add', { rootPath });
      const params = {
        projectId,
        goal: 'verify page',
        planner: 'mock',
        generator: 'mock',
        evaluator: 'mock',
        maxIterations: 2,
      };
      await expect(
        c.call('pipeline.start', {
          ...params,
          browserCheck: { file: '../index.html', visibleText: 'ok' },
        }),
      ).rejects.toThrow();
      const { id: runId } = await c.call<{ id: string }>('pipeline.start', {
        ...params,
        browserCheck: { file: 'index.html', visibleText: 'ok' },
      });
      const run = () => d.storage.listPipelines()[0];
      await vi.waitFor(() => expect(run()?.state).toBe('awaiting_spec_approval'), {
        timeout: 30000,
      });
      await c.call('pipeline.control', { runId, action: 'approve_spec' });
      await vi.waitFor(() => expect(run()?.state).toBe('needs_human'), { timeout: 60000 });
      expect(run()?.data).toMatchObject({
        attempt: 2,
        browser: { passed: false, reason: 'missing' },
      });
      expect(d.storage.listThreads().some((t) => t.role === 'evaluator')).toBe(false);
    } finally {
      c.close();
    }
  }, 120000);
  it('runs the approved mock pipeline in a shared isolated worktree', async () => {
    const { c, d } = await setup();
    try {
      const rootPath = createTempDir('viber-desktop-pipeline-');
      await git(rootPath, ['init', '-b', 'dev']);
      await git(rootPath, [
        '-c',
        'user.name=Viber Desktop',
        '-c',
        'user.email=test@example.invalid',
        'commit',
        '--allow-empty',
        '-m',
        'initial',
      ]);
      const project = await c.call<{ id: string }>('project.add', { rootPath });
      const run = await c.call<{ id: string }>('pipeline.start', {
        projectId: project.id,
        goal: 'demo',
        models: { planner: 'first', generator: 'second', evaluator: 'third' },
        planner: 'mock',
        generator: 'mock',
        evaluator: 'mock',
      });
      await vi.waitFor(
        () => expect(d.storage.listPipelines()[0]?.state).toBe('awaiting_spec_approval'),
        { timeout: 30000 },
      );
      await c.call('pipeline.control', { runId: run.id, action: 'approve_spec' });
      await vi.waitFor(() => expect(d.storage.listPipelines()[0]?.state).toBe('final_review'), {
        timeout: 30000,
      });
      const roles = d.storage.listThreads();
      expect(new Set(roles.map((t) => t.workspace.path)).size).toBe(1);
      expect(roles).toHaveLength(3);
      const final = d.storage.listPipelines()[0];
      if (!final) throw Error('No pipeline');
      await d.eventStore.commit({
        events: [
          {
            streamId: final.id,
            ts: Date.now(),
            body: {
              type: 'run.updated',
              payload: {
                ...final,
                state: 'needs_human',
                data: { ...final.data, interruptedStage: 'evaluating', error: 'Daemon restarted' },
              },
            },
          },
        ],
        outbox: [],
      });
      const resume = { runId: run.id, action: 'resume' };
      await c.call('pipeline.control', resume);
      expect(d.storage.listPipelines()[0]?.state).toBe('final_review');
      await expect(c.call('pipeline.control', resume)).rejects.toThrow();
      expect(d.storage.listThreads()).toHaveLength(3);
      expect(Object.fromEntries(roles.map((t) => [t.role, t.model]))).toEqual({
        planner: 'first',
        generator: 'second',
        evaluator: 'third',
      });
      expect(existsSync(join(rootPath, 'hello.txt'))).toBe(false);
    } finally {
      c.close();
    }
  }, 90000);

  it('AC-2: abruptly exits a separate daemon during approval and releases its lease without replaying work', async () => {
    const homeDir = createTempDir('viber-desktop-hard-crash-');
    const rootPath = createTempDir('viber-desktop-crash-repo-');
    const script = fileURLToPath(new URL('../dist/daemon.js', import.meta.url));
    const child = spawn(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `
import {pathToFileURL} from 'node:url';
const {startDaemon}=await import(pathToFileURL(process.argv[1]).href);
const daemon=await startDaemon({homeDir:process.argv[2],port:0,scenariosDir:process.argv[3]});
daemon.liveBus.subscribe('test','*',event=>{
if(event.type==='approval.requested')process.exit(73);
});
const ws=new WebSocket(daemon.wsUrl);
ws.onopen=()=>ws.send(JSON.stringify({id:1,jsonrpc:'2.0',method:'hello',params:{clientName:'test',protocolVersion:1,token:daemon.localToken}}));
ws.onmessage=({data})=>{
const {id,result,error}=JSON.parse(data);
if(error)process.exit(1);
if(id===1)ws.send(JSON.stringify({id:2,jsonrpc:'2.0',method:'project.add',params:{rootPath:process.argv[4]}}));
if(id===2)ws.send(JSON.stringify({id:3,jsonrpc:'2.0',method:'thread.start',params:{projectId:result.id,provider:'mock',input:{text:'#scenario:approval-branch'}}}));
};
setTimeout(()=>process.exit(2),30000);
`,
        script,
        homeDir,
        SCENARIOS_DIR,
        rootPath,
      ],
      { shell: false, windowsHide: true, stdio: 'ignore' },
    );
    expect((await once(child, 'close'))[0]).toBe(73);
    const d = await startDaemon({ homeDir, port: 0, scenariosDir: SCENARIOS_DIR, rebuild: true });
    daemons.push(d);
    const thread = d.storage.listThreads()[0];
    if (!thread) throw Error('No recovered thread');
    expect(d.storage.getThread(thread.id)?.status).toBe('interrupted');
    expect(d.storage.listPendingApprovals()).toEqual([]);
    expect(d.storage.listItems(thread.id).map((i) => i.type)).toEqual(['user_message', 'approval']);
    expect(
      d.storage.readEvents({ streams: [thread.id] }).filter((e) => e.type === 'approval.requested'),
    ).toHaveLength(1);
  }, 90000);
  it('AC-2: recovers an interrupted turn and never dispatches a stale job', async () => {
    const { d, c, start, homeDir } = await setup();
    const t = await start('test');
    await vi.waitFor(() => expect(d.storage.getThread(t.id)?.status).toBe('idle'));
    c.close();
    await d.stop();
    const { openDatabase, SqliteCoreStorage } = await import('@viber-desktop/db');
    const db = openDatabase(d.paths.dbPath);
    const storage = new SqliteCoreStorage(db.sqlite, db.db);
    const turn = storage.listTurns(t.id)[0];
    if (!turn) throw Error('missing turn');
    const count = storage.listItems(t.id).length;
    storage.runInTransaction((tx) => {
      tx.upsertTurn({ ...turn, status: 'running', endedAt: undefined });
      tx.updateThreadStatus(t.id, 'running', Date.now());
      tx.enqueueOutbox([
        {
          eventSeq: tx.getHeadSeq(),
          createdAt: Date.now(),
          kind: 'adapter.runTurn',
          payload: {
            threadId: t.id,
            turnId: turn.id,
            input: { text: '#scenario:edit-and-command' },
          },
        },
      ]);
    });
    db.close();
    const next = await startDaemon({ homeDir, port: 0, scenariosDir: SCENARIOS_DIR });
    daemons.push(next);
    expect(next.storage.getThread(t.id)?.status).toBe('interrupted');
    expect(next.storage.getTurn(turn.id)?.status).toBe('interrupted');
    expect(next.storage.listItems(t.id)).toHaveLength(count);
    expect(next.storage.listPendingOutbox(Date.now())).toEqual([]);
    expect(existsSync(join(t.workspace.path, 'hello.txt'))).toBe(false);
  });
});
