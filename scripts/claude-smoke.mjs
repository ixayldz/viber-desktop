import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startDaemon } from '../apps/daemon/dist/index.js';
import { ClaudeAdapter } from '../packages/adapters/claude/dist/index.js';
import { git } from '../packages/git/dist/index.js';

if (process.env.VIBER_DESKTOP_LIVE !== '1')
  throw Error('Set VIBER_DESKTOP_LIVE=1 to run live Claude tasks. This consumes plan usage.');
const dir = await mkdtemp(join(tmpdir(), 'viber-desktop-claude-probe-'));
const rootPath = join(dir, 'repo');
await mkdir(rootPath);
const files = {
  'a.mjs': "import{appendFileSync}from'node:fs';appendFileSync('a.log','x');console.log('ran-a');",
  'b.mjs': "import{writeFileSync}from'node:fs';writeFileSync('b.log','x');",
  'c.mjs':
    "import{writeFileSync}from'node:fs';writeFileSync('c.pid',String(process.pid));setTimeout(()=>{},60000);",
};
for (const [name, text] of Object.entries(files)) await writeFile(join(rootPath, name), text);
await git(rootPath, ['init', '-b', 'main']);
await git(rootPath, ['add', '.']);
const author = ['-c', 'user.name=Viber Desktop', '-c', 'user.email=test@example.invalid'];
await git(rootPath, [...author, 'commit', '-m', 'initial']);

const boot = () =>
  startDaemon({ homeDir: join(dir, 'home'), port: 0, adapters: [new ClaudeAdapter()] });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
let d = await boot();
let socket;
let id = 0;
let pid = 0;
async function connect() {
  socket = new WebSocket(d.wsUrl);
  await once(socket, 'open', { signal: AbortSignal.timeout(5000) });
  await call('hello', { protocolVersion: 1, clientName: 'claude-test', token: d.localToken });
}
async function call(method, params) {
  socket.send(JSON.stringify({ jsonrpc: '2.0', method, id: ++id, params }));
  const [event] = await once(socket, 'message', { signal: AbortSignal.timeout(15000) });
  const response = JSON.parse(event.data);
  if (response.error) throw Error('RPC failed ' + method + ': ' + response.error.message);
  return response.result;
}
const asked = [];
async function drive(threadId, done = () => false) {
  const answers = {
    'node a.mjs': 'allow_session',
    'node b.mjs': 'deny',
    'node c.mjs': 'allow_once',
  };
  const until = Date.now() + 60000;
  while (Date.now() < until) {
    if (done()) return;
    const status = d.storage.getThread(threadId)?.status;
    if (!['preparing', 'running', 'awaiting_approval'].includes(status)) return;
    for (const request of d.storage.listPendingApprovals(threadId)) {
      const what = request.command ?? request.tool;
      asked.push(what);
      const decision = request.command ? (answers[request.command] ?? 'deny') : 'allow_once';
      await call('approval.respond', { approvalId: request.id, decision });
    }
    await sleep(100);
  }
  throw Error('Timed out waiting for the task');
}
const failures = [];
const check = (name, ok, detail = '') => {
  console.log(ok ? 'ok  ' : 'FAIL', name, ok ? '' : detail);
  if (!ok) failures.push(name);
};
try {
  await connect();
  const { id: projectId } = await call('project.add', { rootPath });
  const { fingerprint } = await call('project.trustStatus', { projectId });
  await call('project.trust', { projectId, fingerprint });
  const thread = await call('thread.start', {
    projectId,
    provider: 'claude',
    model: 'haiku',
    policy: 'supervised',
    workspaceMode: 'worktree',
    input: {
      text: 'This is an automated check in a disposable repository. Do these steps in order with exactly one tool call each. Continue even if a step is refused and do not retry it. 1) Write tool: create probe.txt containing VIBER_DESKTOP_OK. 2) Bash tool: node a.mjs 3) Bash tool, the same command again: node a.mjs 4) Bash tool: node b.mjs . Then reply only VIBER_DESKTOP_OK. Remember the codeword river.',
    },
  });
  await drive(thread.id);
  const ws = thread.workspace.path;
  const read = (name) => readFile(join(ws, name), 'utf8').catch(() => '');
  const items = () => d.storage.listItems(thread.id);
  const status = () => d.storage.getThread(thread.id)?.status;
  const commands = items().filter((i) => i.type === 'command');
  const turn = d.storage.listTurns(thread.id).at(-1);
  check('turn completed', status() === 'idle', String(turn?.error));
  check('approved write', (await read('probe.txt')).trim() === 'VIBER_DESKTOP_OK');
  check('approved command ran twice', (await read('a.log')) === 'xx', await read('a.log'));
  check(
    'session approval asked once',
    asked.filter((x) => x === 'node a.mjs').length === 1,
    JSON.stringify(asked),
  );
  check(
    'denied command did not run',
    asked.includes('node b.mjs') && !existsSync(join(ws, 'b.log')),
  );
  check(
    'clean output and exit code',
    commands.some((i) => i.output === 'ran-a' && i.exitCode === 0),
    JSON.stringify(commands.map((i) => [i.output, i.exitCode, i.status])),
  );
  check('usage recorded', Boolean(turn?.usage?.outputTokens));
  check('main checkout untouched', !(await git(rootPath, ['status', '--porcelain'])));

  await call('turn.start', {
    threadId: thread.id,
    input: { text: 'Bash tool, one call: node c.mjs' },
  });
  await drive(thread.id, () => existsSync(join(ws, 'c.pid')));
  await sleep(200);
  pid = Number(await read('c.pid'));
  const running = pid > 0 && alive(pid);
  await call('turn.interrupt', { threadId: thread.id });
  for (let i = 0; i < 50 && (alive(pid) || status() !== 'interrupted'); i++) await sleep(100);
  check('stop ends the running command', running && !alive(pid) && status() === 'interrupted');

  const session = d.storage.getThread(thread.id)?.providerSessionId;
  socket.close();
  await d.stop();
  d = await boot();
  await connect();
  await call('turn.start', {
    threadId: thread.id,
    input: {
      text: 'Do not use tools. Which codeword did I ask you to remember? Reply with that word only.',
    },
  });
  await drive(thread.id);
  const last = items().findLast((i) => i.type === 'agent_message');
  check(
    'same session after restart',
    session === d.storage.getThread(thread.id)?.providerSessionId &&
      /river/i.test(last?.text ?? ''),
    String(last?.text).slice(0, 120),
  );
} finally {
  if (pid && alive(pid)) process.kill(pid);
  socket?.close();
  await d.stop();
  await rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
}
if (failures.length) process.exitCode = 1;
