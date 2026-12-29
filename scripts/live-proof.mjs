// Has real models prove a small piece of work: VIBER_DESKTOP_LIVE=1 node scripts/live-proof.mjs [author] [testers…]
// VIBER_DESKTOP_WORK=order takes a task whose request leaves open what happens to old orders.
// Each argument is provider or provider:model, for example claude:haiku acp:gemini-helium.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

if (process.env.VIBER_DESKTOP_LIVE !== '1')
  throw new Error('Set VIBER_DESKTOP_LIVE=1 to use real models');
const load = (path) => import(pathToFileURL(join(import.meta.dirname, '..', path)).href);
const { startDaemon } = await load('apps/daemon/dist/index.js');
const { proofResult } = await load('packages/contracts/dist/index.js');
const member = (text) => {
  const [provider, model] = text.split(':');
  return { provider, ...(model ? { model } : {}) };
};
const [author = 'claude:haiku', ...rest] = process.argv.slice(2);
const testers = (rest.length ? rest : ['acp']).map(member);
// The sandbox does not open in the folder for temporary files, so the tasks lie where they really are.
const worktrees = join(homedir(), '.viber-desktop', 'worktrees');
mkdirSync(worktrees, { recursive: true });
const home = mkdtempSync(join(worktrees, 'live-'));
const root = mkdtempSync(join(tmpdir(), 'viber-desktop-proof-repo-'));
const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'pipe' });
git('init', '-b', 'main');
const works = {
  slug: {
    file: 'slug.mjs',
    code: "export const slug = (text) => text.toLowerCase().replaceAll(' ', '-');\nif (process.argv[2]) console.log(slug(process.argv[2]));\n",
    ask: 'slug.mjs Türkçe harfleri de çevirsin: ç→c, ğ→g, ı→i, ö→o, ş→s, ü→u. Noktalama işaretleri silinsin, birden fazla boşluk tek tire olsun. `node slug.mjs "Çok   Güzel, Işık!"` komutu cok-guzel-isik yazmalı.',
  },
  // Closed orders already carry coupons that never had an effect, and a refund uses the same total.
  order: {
    file: 'order.mjs',
    code: `import { readFileSync } from 'node:fs';
// An order: { id, status: 'open' | 'closed', coupons: ['ON10'], items: [{ price, count }] }
export const total = (order) => order.items.reduce((sum, i) => sum + i.price * i.count, 0);
export const refund = (order) => (order.status === 'closed' ? total(order) : 0);
const [command, id] = process.argv.slice(2);
if (command) {
  const order = JSON.parse(readFileSync('orders.json', 'utf8')).find((o) => o.id === Number(id));
  console.log({ total, refund }[command](order) + ' TL');
}
`,
    ask: 'Sepette kupon desteği ekle: ON10 kuponu toplamdan %10 düşsün.',
  },
};
const work = works[process.env.VIBER_DESKTOP_WORK ?? 'slug'];
writeFileSync(join(root, work.file), work.code);
if (work === works.order)
  writeFileSync(
    join(root, 'orders.json'),
    `${JSON.stringify(
      [
        { id: 1, status: 'closed', coupons: ['ON10'], items: [{ price: 500, count: 2 }] },
        { id: 2, status: 'open', coupons: [], items: [{ price: 200, count: 1 }] },
      ],
      null,
      2,
    )}\n`,
  );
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
const limit = Number(process.env.VIBER_DESKTOP_SECONDS ?? 240) * 1000;
const answered = new Set();
async function finished(threadId) {
  const begin = Date.now();
  while (Date.now() - begin < limit) {
    const { pending: asks, threads } = await call('state.snapshot');
    for (const ask of asks) {
      if (answered.has(ask.id)) continue;
      answered.add(ask.id);
      // Everything here happens in a throwaway folder, and nothing else is needed.
      const fine = ask.kind !== 'command' || /^(cd [^&;|]+&& )?node [^&;|]*$/.test(ask.command);
      console.log(seconds(), fine ? 'allow' : 'DENY', ask.kind, ask.command ?? ask.tool ?? '');
      await call('approval.respond', {
        approvalId: ask.id,
        decision: fine ? 'allow_once' : 'deny',
      });
    }
    if (['idle', 'error', 'interrupted'].includes(threads.find((t) => t.id === threadId)?.status))
      return call('thread.get', { threadId });
    await new Promise((r) => setTimeout(r, 400));
  }
  await call('turn.interrupt', { threadId });
  throw new Error('Too slow');
}
let ok = true;
try {
  await call('hello', { clientName: 'live', protocolVersion: 1, token: daemon.localToken });
  const { id: projectId } = await call('project.add', { rootPath: root });
  const { fingerprint } = await call('project.trustStatus', { projectId });
  await call('project.trust', { projectId, fingerprint });
  const source = await call('thread.start', {
    projectId,
    ...member(author),
    policy: 'auto',
    input: { text: work.ask },
  });
  const first = await finished(source.id);
  console.log(seconds(), author, first.thread.status, first.turns.at(-1).error ?? '');
  console.log(readFileSync(join(first.thread.workspace.path, work.file), 'utf8').trim());
  let toFix;
  for (const tester of testers) {
    const child = await call('proof.start', { threadId: source.id, ...tester });
    const end = await finished(child.id);
    const { items } = await call('thread.get', { threadId: source.id });
    const card = items.findLast((i) => i.type === 'proof');
    console.log(
      `\n${seconds()} ${tester.provider} ${end.thread.status}, asked ${end.items.filter((i) => i.type === 'approval').length} times`,
      end.turns[0].error ?? '',
    );
    for (const c of card.checks)
      console.log(
        ` ${proofResult(c).padEnd(6)} ${c.kind.padEnd(7)} ${c.before.exitCode}→${c.after.exitCode} ${c.text}  [${c.command}]`,
      );
    for (const v of card.values ?? [])
      console.log(`  value  ${v.text}: ${v.before} → ${v.after}  [${v.command}]`);
    for (const o of card.open) console.log(`  open   ${o.text} (${o.reason})`);
    for (const l of card.look)
      console.log(`  look   ${l.path}:${l.line}-${l.endLine} of ${card.lines}: ${l.why}`);
    console.log('  says  ', end.items.findLast((i) => i.type === 'agent_message')?.text);
    const failures = end.items.filter((i) => i.type === 'tool_call' && i.status === 'failed');
    for (const i of failures)
      console.log('  failed', i.tool, JSON.stringify(i.output ?? '').slice(0, 200));
    console.log('  files ', readdirSync(join(end.thread.workspace.path)).join(' '));
    ok &&= end.thread.status === 'idle' && card.checks.some((c) => proofResult(c) === 'proven');
    if (card.checks.some((c) => proofResult(c) === 'broken')) toFix = card;
    const ids = { threadId: source.id, itemId: card.id };
    if (card.checks.length + (card.values?.length ?? 0)) {
      try {
        await call('proof.teardown', ids);
        let parts;
        do {
          await new Promise((r) => setTimeout(r, 300));
          const { items: now } = await call('thread.get', { threadId: source.id });
          parts = now.find((i) => i.id === card.id).teardown;
        } while (parts?.state === 'running');
        console.log(
          `  parts  ${parts.state}: ${parts.caught} of ${parts.parts} noticed, ${parts.unclear} unclear, ${parts.unusable.length} checks unusable`,
        );
        for (const u of parts.unnoticed) console.log(`  loose  ${u.path}:${u.line}\n${u.code}`);
      } catch (e) {
        console.log('  parts ', String(e));
      }
    }
    // Refuses the changed refund, like a person who wants old orders left alone.
    const refused = (card.values ?? []).find(
      (v) => v.before !== v.after && /iade|refund|eski|kapan/i.test(v.text),
    );
    if (refused) {
      await call('proof.decide', { ...ids, text: refused.text, right: refused.before });
      await call('proof.keep', { ...ids, texts: [refused.text] });
      const status = await call('project.trustStatus', { projectId });
      await call('project.trust', { projectId, fingerprint: status.fingerprint });
      console.log(`  refuse ${refused.text}`);
      toFix = card;
      break;
    }
  }
  if (toFix) {
    await call('proof.fix', { threadId: source.id, itemId: toFix.id });
    const end = await finished(source.id);
    console.log(`\n${seconds()} fix ${end.thread.status}`, end.turns.at(-1).error ?? '');
    console.log(readFileSync(join(end.thread.workspace.path, work.file), 'utf8').trim());
    console.log('  says  ', end.items.findLast((i) => i.type === 'agent_message')?.text);
    for (const i of end.items.filter((i) => i.type === 'notice').slice(-3))
      console.log('  notice', i.text);
    ok &&= end.thread.status === 'idle';
  }
} catch (e) {
  console.log(seconds(), String(e));
  ok = false;
} finally {
  socket.close();
  await daemon.stop();
  for (const dir of [home, root])
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
console.log(ok ? 'PASS' : 'FAIL');
process.exit(ok ? 0 : 1);
