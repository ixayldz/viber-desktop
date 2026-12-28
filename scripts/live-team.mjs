// Runs one small team task with real models: VIBER_DESKTOP_LIVE=1 node scripts/live-team.mjs [lead] [workers…]
// Each argument is provider or provider:model, for example claude:haiku acp:gemini-helium.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

if (process.env.VIBER_DESKTOP_LIVE !== '1')
  throw new Error('Set VIBER_DESKTOP_LIVE=1 to use real models');
const { startDaemon } = await import(
  pathToFileURL(join(import.meta.dirname, '../apps/daemon/dist/index.js')).href
);
const member = (text) => {
  const [provider, model] = text.split(':');
  return { provider, ...(model ? { model } : {}) };
};
const [lead = 'claude:haiku', ...rest] = process.argv.slice(2);
const team = (rest.length ? rest : ['acp', 'claude:haiku']).map(member);
const home = mkdtempSync(join(tmpdir(), 'viber-desktop-live-'));
const root = mkdtempSync(join(tmpdir(), 'viber-desktop-team-repo-'));
const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'pipe' });
git('init', '-b', 'main');
writeFileSync(join(root, 'README.md'), '# Math helpers\n');
git('add', '.');
git('-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-m', 'init');
const daemon = await startDaemon({
  homeDir: home,
  port: 0,
  webDistDir: false,
  nativeProviders: true,
});
const socket = new WebSocket(daemon.wsUrl);
await new Promise((done) => socket.addEventListener('open', done, { once: true }));
let next = 0;
const pending = new Map();
socket.addEventListener('message', ({ data }) => {
  const msg = JSON.parse(data);
  pending.get(msg.id)?.(msg);
});
const call = (method, params) =>
  new Promise((done, fail) => {
    const id = ++next;
    pending.set(id, (m) => (m.error ? fail(new Error(m.error.message)) : done(m.result)));
    socket.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
  });
const started = Date.now();
const seconds = () => `${((Date.now() - started) / 1000).toFixed(0)}s`;
const limit = Number(process.env.VIBER_DESKTOP_SECONDS ?? 170) * 1000;
let ok = false;
try {
  await call('hello', { clientName: 'live', protocolVersion: 1, token: daemon.localToken });
  const { id: projectId } = await call('project.add', { rootPath: root });
  const { fingerprint } = await call('project.trustStatus', { projectId });
  await call('project.trust', { projectId, fingerprint });
  const thread = await call('thread.start', {
    projectId,
    ...member(lead),
    policy: 'auto_edits',
    team,
    input: {
      text: `Use your team for this small test. Start one worker per team member at the same time:
member 1 creates add.mjs exporting add(a, b), member 2 creates mul.mjs exporting mul(a, b).
Workers must not run commands. Wait for them, merge both, then create index.mjs yourself that re-exports both.
Then run: node -e "import('./index.mjs').then(m=>console.log(m.add(2,3)*m.mul(2,2)))" and reply with only the printed number.`,
    },
  });
  const answered = new Set();
  const states = new Map();
  while (Date.now() - started < limit) {
    const { pending: asks, threads } = await call('state.snapshot');
    for (const t of threads)
      if (states.get(t.id) !== t.status) {
        states.set(t.id, t.status);
        console.log(seconds(), t.role ?? 'lead', t.provider, t.model ?? '', t.status);
      }
    for (const ask of asks) {
      if (answered.has(ask.id)) continue;
      answered.add(ask.id);
      console.log(seconds(), 'ask', ask.kind, ask.command ?? ask.paths?.join() ?? ask.tool);
      await call('approval.respond', { approvalId: ask.id, decision: 'allow_once' });
    }
    if (['idle', 'error', 'interrupted'].includes(states.get(thread.id))) break;
    await new Promise((r) => setTimeout(r, 400));
  }
  const { thread: end, items, turns } = await call('thread.get', { threadId: thread.id });
  for (const i of items)
    if (i.type === 'tool_call')
      console.log(' tool', i.tool, i.status, JSON.stringify(i.output ?? '').slice(0, 160));
  const answer = items.findLast((i) => i.type === 'agent_message')?.text ?? '';
  const files = readdirSync(end.workspace.path);
  console.log(
    seconds(),
    end.status,
    turns.at(-1).error ?? '',
    JSON.stringify(answer.slice(0, 200)),
  );
  console.log('files', files.join(' '), 'usage', JSON.stringify(end.usage));
  const wanted = ['add.mjs', 'mul.mjs', 'index.mjs'];
  if (existsSync(join(end.workspace.path, 'index.mjs')))
    console.log(readFileSync(join(end.workspace.path, 'index.mjs'), 'utf8').trim());
  const workers = (await call('thread.list', { projectId })).filter((t) => t.role === 'worker');
  ok =
    end.status === 'idle' &&
    wanted.every((f) => files.includes(f)) &&
    // One member may get several jobs. Every member works, and nobody else does.
    workers.every((w) => team.some((m) => m.provider === w.provider)) &&
    team.every((m) => workers.some((w) => m.provider === w.provider)) &&
    answer.includes('20');
} finally {
  socket.close();
  await daemon.stop();
  for (const dir of [home, root]) rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
console.log(ok ? 'PASS' : 'FAIL');
process.exit(ok ? 0 : 1);
