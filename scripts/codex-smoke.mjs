import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startDaemon } from '../apps/daemon/dist/index.js';
import { CodexAdapter } from '../packages/adapters/codex/dist/index.js';
import { git } from '../packages/git/dist/index.js';

if (process.env.VIBER_DESKTOP_LIVE !== '1')
  throw Error('Set VIBER_DESKTOP_LIVE=1 to run a live Codex task. This consumes plan usage.');
const dir = await mkdtemp(join(tmpdir(), 'viber-desktop-probe-'));
const rootPath = join(dir, 'empty');
await mkdir(rootPath);
const edit = process.argv.includes('--worktree');
if (edit) {
  await git(rootPath, ['init', '-b', 'main']);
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
}
const boot = () =>
  startDaemon({
    homeDir: join(dir, 'home'),
    port: 0,
    adapters: [new CodexAdapter()],
  });
let d = await boot();
let socket = new WebSocket(d.wsUrl);
let id = 0;
async function call(method, params) {
  socket.send(JSON.stringify({ jsonrpc: '2.0', method, id: ++id, params }));
  const [event] = await once(socket, 'message', { signal: AbortSignal.timeout(15000) });
  const response = JSON.parse(event.data);
  if (response.error) throw Error('RPC failed ' + method);
  return response.result;
}
try {
  await once(socket, 'open', { signal: AbortSignal.timeout(5000) });
  await call('hello', { protocolVersion: 1, clientName: 'codex-test', token: d.localToken });
  const { id: projectId } = await call('project.add', { rootPath });
  const { fingerprint, files } = await call('project.trustStatus', { projectId });
  if (files.length) throw Error('Unexpected configuration');
  await call('project.trust', { projectId, fingerprint });
  const thread = await call('thread.start', {
    projectId,
    provider: 'codex',
    policy: edit ? 'auto_edits' : 'read_only',
    network: 'off',
    workspaceMode: edit ? 'worktree' : 'local',
    input: {
      text: edit
        ? 'In this empty test worktree use apply_patch to add probe.txt containing only VIBER_DESKTOP_OK. Do nothing else. Reply only VIBER_DESKTOP_OK. Remember codeword river.'
        : 'Do not call tools. Reply with exactly VIBER_DESKTOP_OK.',
    },
  });
  async function wait() {
    const until = Date.now() + 90000;
    while (
      ['preparing', 'running'].includes(d.storage.getThread(thread.id)?.status) &&
      Date.now() < until
    )
      await new Promise((resolve) => setTimeout(resolve, 350));
  }
  await wait();
  const status = d.storage.getThread(thread.id)?.status;
  const ok = d.storage
    .listItems(thread.id)
    .some((i) => i.type === 'agent_message' && i.text.trim() === 'VIBER_DESKTOP_OK');
  console.log({ status, ok, session: Boolean(d.storage.getThread(thread.id)?.providerSessionId) });
  if (status !== 'idle' || !ok) {
    const turn = d.storage.listTurns(thread.id).at(-1);
    console.log(
      'failure',
      String(turn?.error)
        .replace(/https?:\/\/\S+|[a-zA-Z0-9_.-]{32,}/g, '[redacted]')
        .slice(0, 280),
      d.storage.listItems(thread.id).map((i) => i.type),
    );
    process.exitCode = 1;
  } else if (edit) {
    const session = d.storage.getThread(thread.id).providerSessionId;
    const written =
      (await readFile(join(thread.workspace.path, 'probe.txt'), 'utf8')).trim() ===
      'VIBER_DESKTOP_OK';
    const changes = d.storage.listItems(thread.id).some((i) => i.type === 'file_change');
    const untouched = !(await git(rootPath, ['status', '--porcelain']));
    const usage = Boolean(d.storage.listTurns(thread.id).at(-1)?.usage?.inputTokens);
    console.log({ written, changes, untouched, usage });
    if (!written || !changes || !untouched) throw Error('worktree check failed');
    socket.close();
    await d.stop();
    d = await boot();
    socket = new WebSocket(d.wsUrl);
    await once(socket, 'open', { signal: AbortSignal.timeout(5000) });
    await call('hello', { protocolVersion: 1, clientName: 'codex-test', token: d.localToken });
    await call('turn.start', {
      threadId: thread.id,
      input: {
        text: 'Do not use tools. What codeword did I tell you to remember? Reply only with that word.',
      },
    });
    await wait();
    const same = !!session && session === d.storage.getThread(thread.id)?.providerSessionId;
    const recalled = d.storage
      .listItems(thread.id)
      .some((i) => i.type === 'agent_message' && i.text.trim().toLowerCase() === 'river');
    console.log({ same, recalled, status: d.storage.getThread(thread.id)?.status });
    if (!same || !recalled || d.storage.getThread(thread.id)?.status !== 'idle')
      process.exitCode = 1;
  }
} finally {
  socket.close();
  await d.stop();
  await rm(dir, { recursive: true, force: true, maxRetries: 4 });
}
