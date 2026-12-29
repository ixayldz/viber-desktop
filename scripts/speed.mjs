// How long a message takes, with and without Viber Desktop:
// VIBER_DESKTOP_LIVE=1 node scripts/speed.mjs <repository> [provider[:model]…]
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

if (process.env.VIBER_DESKTOP_LIVE !== '1')
  throw new Error('Set VIBER_DESKTOP_LIVE=1 to use real models');
const load = (path) => import(pathToFileURL(join(import.meta.dirname, '..', path)).href);
const { startDaemon } = await load('apps/daemon/dist/index.js');
const { locate } = await load('packages/adapters/adapter-sdk/dist/index.js');
const root = resolve(process.argv[2]);
const chosen = process.argv.slice(3).map((text) => text.split(':'));
const text = 'Reply with the single word ok. Do not use any tool.';
const bare = {
  codex: (model) => ['exec', '--json', '-s', 'read-only', ...(model ? ['-m', model] : []), text],
  claude: (model) => [
    '-p',
    '--output-format',
    'stream-json',
    '--verbose',
    ...(model ? ['--model', model] : []),
    text,
  ],
};
const answers = /"agent_message"|"type":"assistant"/;
function alone(provider, model) {
  const args = bare[provider]?.(model);
  if (!args) return undefined;
  return new Promise((done) => {
    const begin = Date.now();
    let first;
    const child = spawn(locate(provider), args, {
      cwd: root,
      shell: process.platform === 'win32' && !locate(provider).endsWith('.exe') && false,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    child.stdout.on('data', (chunk) => {
      if (!first && answers.test(chunk)) first = Date.now() - begin;
    });
    child.once('error', () => done(undefined));
    child.once('close', () => done({ first, end: Date.now() - begin }));
  });
}
const home = mkdtempSync(join(tmpdir(), 'viber-desktop-speed-'));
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
const listeners = new Set();
socket.addEventListener('message', ({ data }) => {
  const msg = JSON.parse(data);
  if (msg.id) pending.get(msg.id)?.(msg);
  else for (const listen of listeners) listen(JSON.stringify(msg));
});
const call = (method, params) =>
  new Promise((done, fail) => {
    const id = ++next;
    pending.set(id, (m) => (m.error ? fail(new Error(m.error.message)) : done(m.result)));
    socket.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
  });
async function timed(send) {
  const begin = Date.now();
  let first;
  let ended;
  const listen = (msg) => {
    if (process.env.VIBER_DESKTOP_TRACE) {
      const { type, payload } = JSON.parse(msg).params?.event ?? JSON.parse(msg).params ?? {};
      console.log(' ', Date.now() - begin, type, payload?.status ?? payload?.type ?? '');
    }
    if (!first && msg.includes('agent_message')) first = Date.now() - begin;
    if (msg.includes('turn.completed')) ended = Date.now() - begin;
  };
  listeners.add(listen);
  const result = await send();
  while (!ended && Date.now() - begin < 90_000) await new Promise((r) => setTimeout(r, 20));
  listeners.delete(listen);
  return { result, first, end: ended };
}
try {
  await call('hello', { clientName: 'live', protocolVersion: 1, token: daemon.localToken });
  await call('events.subscribe', { streams: '*' });
  const { id: projectId } = await call('project.add', { rootPath: root });
  const { fingerprint } = await call('project.trustStatus', { projectId });
  await call('project.trust', { projectId, fingerprint });
  for (const [provider, model] of chosen) {
    const show = (name, t) =>
      console.log(
        provider.padEnd(7),
        name.padEnd(22),
        'first',
        String(t?.first).padStart(6),
        'end',
        String(t?.end).padStart(6),
      );
    if (!process.env.VIBER_DESKTOP_SKIP_ALONE) show('alone', await alone(provider, model));
    const settings = {
      projectId,
      provider,
      ...(model ? { model } : {}),
      workspaceMode: 'worktree',
      policy: 'auto_edits',
    };
    // The person writes for a few seconds, and Viber Desktop uses that time.
    const typing = Number(process.env.VIBER_DESKTOP_TYPING ?? 5000);
    if (typing) {
      void call('thread.prepare', settings).catch((e) => console.log(e.message));
      await new Promise((r) => setTimeout(r, typing));
    }
    const one = await timed(() => call('thread.start', { ...settings, input: { text } }));
    show('Viber, new task', one);
    const threadId = one.result.id;
    show(
      'Viber, next message',
      await timed(() => call('turn.start', { threadId, input: { text } })),
    );
  }
} finally {
  socket.close();
  await daemon.stop();
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
