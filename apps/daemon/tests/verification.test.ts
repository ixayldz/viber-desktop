import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AdapterSink } from '@viber-desktop/adapter-sdk';
import { type Item, QUOTA_EXHAUSTED } from '@viber-desktop/contracts';
import { git } from '@viber-desktop/git';
import { expect, it, vi } from 'vitest';
import { suggestChecks } from '../src/project-setup.js';
import { type Loose, open, repo, type Script, ScriptedAdapter, temp } from './helpers.js';

const say = (sink: AdapterSink, id: string, text: string) =>
  sink.emit({
    type: 'itemCompleted',
    itemId: `itm_${id}` as never,
    body: { type: 'agent_message', text },
  });
// The check passes once the file holds the right word.
const check = `node -e "process.exit(require('fs').readFileSync('answer.txt','utf8')==='right'?0:(console.log('expected right'),2))"`;
async function checked(commands = [check]) {
  const root = await repo();
  mkdirSync(join(root, '.viber-desktop'));
  writeFileSync(join(root, '.viber-desktop', 'config.jsonc'), JSON.stringify({ verify: commands }));
  await git(root, ['add', '.']);
  await git(root, ['-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-m', 'c']);
  return root;
}
const commands = (items: Item[]) =>
  items.flatMap((i) => (i.type === 'command' && i.check ? [i.exitCode] : []));

it('gives a failed check back to the model until it passes', async () => {
  const seen: string[] = [];
  const script: Script = async (_, { cwd }, text, sink) => {
    seen.push(text);
    writeFileSync(join(cwd, 'answer.txt'), seen.length < 3 ? `wrong ${seen.length}` : 'right');
    say(sink, String(seen.length), `Try ${seen.length}`);
  };
  const { call, project, settled } = await open([new ScriptedAdapter(script, script)]);
  const projectId = await project(await checked());
  const { id } = await call('thread.start', {
    projectId,
    provider: 'codex',
    input: { text: 'write it' },
  });
  const { items, turns } = await settled(id);
  expect(turns).toHaveLength(1);
  expect(turns[0]).toMatchObject({ status: 'completed', verification: 'passed' });
  expect(commands(items)).toEqual([2, 2, 0]);
  expect(seen).toHaveLength(3);
  expect(seen[1]).toContain('expected right');
  expect(seen[1]).toContain('Exit code: 2');
  expect(items.at(-1)).toMatchObject({ type: 'notice', level: 'info' });
}, 60000);

it('stops when the model changes nothing more or the tries run out', async () => {
  let runs = 0;
  let keepsTrying = false;
  const script: Script = async (_, { cwd }, text) => {
    runs++;
    if (text.includes('read only')) return;
    if (runs === 1 || keepsTrying) writeFileSync(join(cwd, 'answer.txt'), `wrong ${runs}`);
  };
  const { call, project, settled } = await open([new ScriptedAdapter(script, script)]);
  const projectId = await project(await checked());
  const start = (text: string) =>
    call('thread.start', { projectId, provider: 'codex', input: { text } });
  const first = await settled((await start('write')).id);
  expect(first.turns[0]).toMatchObject({ status: 'completed', verification: 'failed' });
  expect(runs).toBe(2);
  expect(commands(first.items)).toEqual([2]);
  runs = 0;
  keepsTrying = true;
  const second = await settled((await start('write')).id);
  expect(second.turns[0]).toMatchObject({ status: 'completed', verification: 'failed' });
  expect(runs).toBe(4);
  expect(second.items.at(-1)).toMatchObject({ type: 'notice', level: 'warn' });
  // Without a change there is nothing to check.
  const third = await settled((await start('read only')).id);
  expect(third.turns[0].verification).toBeUndefined();
  expect(commands(third.items)).toEqual([]);
}, 90000);

it('breaks a cycle when a previous failed snapshot returns', async () => {
  let runs = 0;
  const cycle: Script = async (_, { cwd }) => {
    writeFileSync(join(cwd, 'answer.txt'), ++runs % 2 ? 'A' : 'B');
  };
  const { call, project, settled } = await open([new ScriptedAdapter(cycle, cycle)]);
  const projectId = await project(await checked());
  const task = await call('thread.start', { projectId, provider: 'codex', input: { text: 'try' } });
  const result = await settled(task.id);
  expect(result.turns[0].verification).toBe('failed');
  expect(runs).toBe(3);
  expect(result.items.at(-1).text).toContain('döngüsü');
}, 60000);

it('stops a running check together with the turn', async () => {
  const script: Script = async (_, { cwd }) => writeFileSync(join(cwd, 'answer.txt'), 'x');
  const { call, project, settled } = await open([new ScriptedAdapter(script, script)]);
  const projectId = await project(await checked(['node -e "setInterval(()=>{},1000)"']));
  const { id: threadId } = await call('thread.start', {
    projectId,
    provider: 'codex',
    input: { text: 'write' },
  });
  await vi.waitFor(
    async () => {
      const { items } = await call('thread.get', { threadId });
      if (!items.some((i: Item) => i.type === 'command' && i.check)) throw new Error('not yet');
    },
    { timeout: 20000, interval: 50 },
  );
  await call('turn.interrupt', { threadId });
  const { turns } = await settled(threadId);
  expect(turns[0]).toMatchObject({ status: 'interrupted' });
  expect(turns[0].verification).toBeUndefined();
}, 60000);

it('suggests the checks a project already has', () => {
  const root = temp();
  expect(suggestChecks(root)).toEqual([]);
  const write = (scripts: Loose) =>
    writeFileSync(join(root, 'package.json'), JSON.stringify({ scripts }));
  write({ test: 'echo "Error: no test specified" && exit 1', lint: 'eslint .' });
  expect(suggestChecks(root)).toEqual(['npm run lint']);
  writeFileSync(join(root, 'pnpm-lock.yaml'), '');
  write({ typecheck: 'tsc', test: 'vitest run' });
  expect(suggestChecks(root)).toEqual(['pnpm run typecheck', 'pnpm run test']);
  write({ typecheck: 'tsc', test: 'vitest run', check: 'all' });
  expect(suggestChecks(root)).toEqual(['pnpm run check']);
  writeFileSync(join(root, 'Cargo.toml'), '');
  expect(suggestChecks(root)).toEqual(['pnpm run check', 'cargo test']);
});

it('holds an arena batch when one provider cannot preserve the reserve', async () => {
  const noop: Script = async () => {};
  let remainingPercent: number | null = 10;
  const adapter = Object.assign(new ScriptedAdapter(noop, noop), {
    capacity: async () => ({ authenticated: true, remainingPercent }),
  });
  const { call, project } = await open([adapter]);
  const projectId = await project(await repo());
  const start = () =>
    call('arena.start', {
      projectId,
      goal: 'compare',
      reservePercent: 10,
      contenders: [{ provider: 'codex' }, { provider: 'codex' }],
    });
  await expect(start()).rejects.toThrow('kota');
  remainingPercent = null;
  await expect(start()).rejects.toThrow('kota');
  expect(adapter.sessions).toHaveLength(0);
});

it('does not replay a command after a quota error', async () => {
  const work: Script = async (_, opts, _text, sink) => {
    sink.emit({
      type: 'itemCompleted',
      itemId: 'itm_once' as never,
      body: { type: 'command', command: 'publish', cwd: opts.cwd, output: 'done', exitCode: 0 },
    });
    throw QUOTA_EXHAUSTED;
  };
  const backup = new ScriptedAdapter(work, work, 'claude');
  const { call, project, settled } = await open([new ScriptedAdapter(work, work), backup]);
  const projectId = await project(await repo());
  await call('settings.set', { projectId, fallback: ['claude'] });
  const { id } = await call('thread.start', {
    projectId,
    provider: 'codex',
    input: { text: 'run' },
  });
  const result = await settled(id);
  expect(result.thread.status).toBe('error');
  expect(result.items.some((i: Item) => i.type === 'command')).toBe(true);
  expect(backup.sessions).toHaveLength(0);
  await call('settings.set', { projectId, fallback: [] });
  expect(await call('settings.get', { projectId })).toEqual({ fallback: [] });
}, 60000);

it('goes on with the next model of the list when a quota is used up', async () => {
  const seen: string[] = [];
  const empty =
    (name: string): Script =>
    async () => {
      seen.push(name);
      throw QUOTA_EXHAUSTED;
    };
  const codex = new ScriptedAdapter(empty('codex'), empty('codex'), 'codex');
  let full = false;
  const claude: Script = async (_, _opts, text, sink) => {
    seen.push('claude');
    if (!full) throw QUOTA_EXHAUSTED;
    say(sink, 'done', text.slice(-7));
  };
  const { call, project, settled } = await open([
    codex,
    new ScriptedAdapter(claude, claude, 'claude'),
  ]);
  const projectId = await project(await repo());
  const start = () =>
    call('thread.start', { projectId, provider: 'codex', input: { text: 'do this' } });
  // Without a list the person decides.
  expect((await settled((await start()).id)).thread.status).toBe('error');
  expect(seen.splice(0)).toEqual(['codex']);

  await call('settings.set', { fallback: ['codex', 'claude'] });
  expect(await call('settings.get')).toEqual({ fallback: ['codex', 'claude'] });
  expect(await call('settings.get', { projectId })).toEqual({ fallback: [] });
  expect((await settled((await start()).id)).thread.status).toBe('error');
  expect(seen.splice(0)).toEqual(['codex']);
  await call('settings.set', { projectId, fallback: ['codex', 'claude'] });
  const other = await project(await repo());
  expect(await call('settings.get', { projectId: other })).toEqual({ fallback: [] });
  expect(await call('settings.get', { projectId })).toEqual({ fallback: ['codex', 'claude'] });
  const { id: threadId } = await start();
  const ended = (count: number) =>
    vi.waitFor(
      async () => {
        const data = await call('thread.get', { threadId });
        if (data.turns.length < count || data.thread.status === 'running') throw new Error('busy');
        return data;
      },
      { timeout: 20000, interval: 50 },
    );
  // Each provider gets one try, so two empty accounts do not call each other forever.
  const both = await ended(2);
  expect(both.thread).toMatchObject({ provider: 'claude', status: 'error' });
  expect(seen.splice(0)).toEqual(['codex', 'claude']);
  expect(both.items.some((i: Item) => i.type === 'notice' && /Claude/.test(i.text))).toBe(true);
  full = true;
  await call('turn.start', { threadId, input: { text: 'again' } });
  expect((await ended(3)).thread.status).toBe('idle');
}, 60000);
