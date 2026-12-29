// Opt-in smoke test. Uses two short turns on each selected subscription.
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { startDaemon } from '../apps/daemon/dist/index.js';
import { git } from '../packages/git/dist/index.js';

if (process.env.VIBER_DESKTOP_LIVE !== '1' || !process.argv[2])
  throw Error(
    'Opt in with VIBER_DESKTOP_LIVE=1 node scripts/live-conversation.mjs provider[:model] ...',
  );
const home = await mkdtemp(join(tmpdir(), 'viber-conversation-'));
const rootPath = join(home, 'repo');
await mkdir(rootPath);
await git(rootPath, ['init', '-b', 'main']);
await git(rootPath, [
  '-c',
  'user.name=Test',
  '-c',
  'user.email=test@localhost',
  'commit',
  '--allow-empty',
  '-m',
  'init',
]);
const daemon = await startDaemon({
  homeDir: join(home, 'profile'),
  port: 0,
  webDistDir: false,
  nativeProviders: true,
});
const socket = new WebSocket(daemon.wsUrl);
let seq = 0;
async function call(method, params = {}) {
  const id = ++seq;
  const response = once(socket, 'message', { signal: AbortSignal.timeout(45000) });
  socket.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
  const msg = JSON.parse((await response)[0].data);
  if (msg.id !== id || msg.error) throw Error(method + ' failed ' + (msg.error?.code ?? ''));
  return msg.result;
}
async function verify(threadId, n, word) {
  const until = Date.now() + 90000;
  while (Date.now() < until) {
    const { thread, items, pendingApprovals, turns } = await call('thread.get', { threadId });
    if (pendingApprovals.length || ['error', 'interrupted'].includes(thread.status))
      throw Error(
        pendingApprovals.length
          ? 'Unexpected approval: ' + pendingApprovals[0].kind
          : 'Turn ' +
              n +
              ' ' +
              thread.status +
              ' ' +
              (/^PROVIDER_[A-Z_]+$/.test(turns.at(-1)?.error ?? '') ? turns.at(-1).error : ''),
      );
    if (thread.status === 'idle' && turns.length === n) {
      const answer = items
        .filter((i) => i.type === 'agent_message' && i.turnId === turns[n - 1].id)
        .at(-1);
      if (!answer?.text.includes(word)) throw Error('Missing expected reply for turn ' + n);
      return;
    }
    await delay(500);
  }
  await call('turn.interrupt', { threadId });
  throw Error('Timeout');
}
try {
  await once(socket, 'open', { signal: AbortSignal.timeout(6000) });
  await call('hello', {
    clientName: 'conversation-test',
    protocolVersion: 1,
    token: daemon.localToken,
  });
  const { id: projectId } = await call('project.add', { rootPath });
  const { fingerprint } = await call('project.trustStatus', { projectId });
  await call('project.trust', { projectId, fingerprint });
  for (const choice of process.argv.slice(2)) {
    const [provider, model] = choice.split(':');
    try {
      const word = 'OK' + randomUUID().slice(0, 6);
      const { id: threadId } = await call('thread.start', {
        projectId,
        provider,
        model,
        policy: 'supervised',
        network: 'off',
        workspaceMode: 'worktree',
        input: { text: 'No tools. Reply only with ' + word },
      });
      await verify(threadId, 1, word);
      await call('turn.start', {
        threadId,
        input: { text: 'No tools. Repeat your last reply exactly.' },
      });
      await verify(threadId, 2, word);
      console.log(choice, 'PASS two turns');
    } catch (e) {
      console.error(choice, e.message);
      process.exitCode = 1;
    }
  }
} finally {
  socket.close();
  await daemon.stop();
  await rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}
