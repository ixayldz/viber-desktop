import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { SandboxProvider } from '@viber-desktop/adapter-sdk';
import type { Proof, Thread } from '@viber-desktop/contracts';
import { expect, it, vi } from 'vitest';
import { type Loose, open, repo, type Script, ScriptedAdapter, temp } from './helpers.js';

class Tester extends ScriptedAdapter {
  sandbox?: SandboxProvider;
}
const has =
  "process.exit(require('fs').readFileSync('shared.txt','utf8').includes(process.argv[2])?0:1)";
// The work changes two places. The checks of the tester look at one of them.
const script =
  (commands: string[], boxed = false): Script =>
  async (tools, { cwd, mcpServers }, _text, sink) => {
    if (!mcpServers.some((s) => s.name === 'viber_desktop_proof')) {
      writeFileSync(join(cwd, 'shared.txt'), 'ONE\ntwo\nTHREE\n');
      return;
    }
    await mkdir(join(cwd, 'viber-proof'));
    writeFileSync(join(cwd, 'viber-proof/has.cjs'), has);
    for (const command of commands) {
      const input = { kind: 'promise', text: command, command };
      if (boxed)
        await sink.requestApproval({
          kind: 'mcp_tool',
          summary: 'check',
          tool: 'mcp__viber_desktop_proof__check',
          input,
          options: ['allow_once', 'deny'],
          providerRef: 1,
        });
      await tools('viber_desktop_proof/check', input);
    }
  };
async function proven(adapter: ScriptedAdapter, policy = 'auto_edits', home = temp()) {
  const app = await open([adapter], home);
  const root = await repo();
  const projectId = await app.project(root);
  const source: Thread = await app.call('thread.start', {
    projectId,
    provider: 'codex',
    workspaceMode: 'worktree',
    policy,
    input: { text: 'go' },
  });
  await app.settled(source.id);
  const tester = await app.call<Thread>('proof.start', {
    threadId: source.id,
    provider: 'codex',
  });
  await app.settled(tester.id);
  const card = async (call = app.call) => {
    const { items } = await call('thread.get', { threadId: source.id });
    return items.findLast((i: Loose) => i.type === 'proof') as Proof & { id: string };
  };
  const ids = { threadId: source.id, itemId: (await card()).id };
  const file = join(tester.workspace.path, 'shared.txt');
  const ended = () =>
    vi.waitFor(
      async () => {
        const { teardown } = await card();
        if (!teardown || teardown.state === 'running') throw new Error('still running');
        return teardown;
      },
      { timeout: 60000, interval: 100 },
    );
  return { ...app, root, projectId, source, tester, card, ids, file, ended, home };
}
const text = (path: string) => readFileSync(path, 'utf8').replaceAll('\r\n', '\n');

it('shows the part of the work that no check notices', async () => {
  const one = 'node viber-proof/has.cjs ONE';
  const adapter = new Tester(script([one]), script([one]));
  const { call, card, ids, ended, file } = await proven(adapter);
  expect((await card()).checks).toHaveLength(1);
  await call('proof.teardown', ids);
  await expect(call('proof.teardown', ids)).rejects.toThrow('already being tested');
  expect(await ended()).toEqual({
    state: 'done',
    parts: 2,
    caught: 1,
    unclear: 0,
    commands: [one],
    unusable: [],
    unnoticed: [{ path: 'shared.txt', line: 3, endLine: 3, code: '- three\n+ THREE' }],
  });
  expect(text(file)).toBe('ONE\ntwo\nTHREE\n');
}, 120000);

it('also measures with the checks of the project, once the person trusts them', async () => {
  const one = 'node viber-proof/has.cjs ONE';
  const adapter = new Tester(script([one]), script([one]));
  const { call, projectId, ids, ended } = await proven(adapter);
  const three = 'node viber-proof/has.cjs THREE';
  const status = await call('setup.status', { projectId });
  await call('setup.save', {
    projectId,
    revision: status.revision,
    commands: [],
    copy: [],
    verify: [three, 'node -e "process.exit(4)"'],
  });
  await expect(call('proof.teardown', ids)).rejects.toThrow('Review project configuration');
  const { fingerprint } = await call('project.trustStatus', { projectId });
  await call('project.trust', { projectId, fingerprint });
  await call('proof.teardown', ids);
  const result = await ended();
  expect(result).toMatchObject({ state: 'done', caught: 2, unnoticed: [] });
  expect(result.unusable).toEqual(['node -e "process.exit(4)"']);
}, 120000);

it('keeps a check that ran in the sandbox inside it', async () => {
  const ran: string[] = [];
  let file = '';
  let ready = true;
  const adapter = new Tester(script(['node x.cjs'], true), script(['node x.cjs'], true));
  adapter.sandbox = {
    state: async () => 'ready',
    setUp: async () => {},
    open: async (cwd) => {
      if (!ready) throw new Error('Sandbox limits do not hold');
      file = join(cwd, 'shared.txt');
      return {
        has: async () => true,
        run: async () => {
          ran.push(text(file));
          return text(file).startsWith('ONE') ? 0 : 1;
        },
        close: async () => {},
      };
    },
  };
  const { call, card, ids, ended } = await proven(adapter, 'auto');
  expect((await card()).checks).toMatchObject([{ sandboxed: true }]);
  ran.length = 0;
  await call('proof.teardown', ids);
  expect(await ended()).toMatchObject({ state: 'done', caught: 1, unnoticed: [{ line: 3 }] });
  expect(ran).toEqual(['ONE\ntwo\nTHREE\n', 'one\ntwo\nTHREE\n', 'ONE\ntwo\nthree\n']);
  // Without a sandbox it does not run at all.
  ready = false;
  await call('proof.teardown', ids);
  expect(await ended()).toMatchObject({ commands: [], unusable: ['node x.cjs'], caught: 0 });
  expect(ran).toHaveLength(3);
}, 120000);

it('can be stopped, blocks the tester meanwhile and ends with the task', async () => {
  // Fails on the old code, passes on the work and never ends once only the first part is gone.
  const slow = [
    "const t = require('fs').readFileSync('shared.txt', 'utf8');",
    "if (t.startsWith('ONE')) process.exit(0);",
    "if (!t.includes('THREE')) process.exit(1);",
    "require('fs').writeFileSync('begun', '');",
    'setTimeout(() => {}, 60000);',
  ].join('\n');
  const command = 'node viber-proof/slow.cjs';
  const both: Script = async (tools, { cwd, mcpServers }) => {
    if (!mcpServers.some((s) => s.name === 'viber_desktop_proof'))
      return writeFileSync(join(cwd, 'shared.txt'), 'ONE\ntwo\nTHREE\n');
    await mkdir(join(cwd, 'viber-proof'));
    writeFileSync(join(cwd, 'viber-proof/slow.cjs'), slow);
    await tools('viber_desktop_proof/check', { kind: 'promise', text: 'a', command });
  };
  const { call, card, ids, file, tester, source } = await proven(new Tester(both, both));
  const begun = join(file, '../begun');
  const begin = async () => {
    rmSync(begun, { force: true });
    await call('proof.teardown', ids);
    await vi.waitFor(() => expect(existsSync(begun)).toBe(true), { timeout: 30000, interval: 50 });
    expect(text(file)).toBe('one\ntwo\nTHREE\n');
  };
  await begin();
  const message = { threadId: tester.id, input: { text: 'more' } };
  await expect(call('turn.start', message)).rejects.toThrow('teardown');
  await call('proof.stopTeardown', ids);
  expect((await card()).teardown).toMatchObject({ state: 'stopped', parts: 2, caught: 0 });
  expect(text(file)).toBe('ONE\ntwo\nTHREE\n');
  await begin();
  await call('thread.archive', { threadId: source.id });
  expect((await card()).teardown?.state).toBe('stopped');
}, 120000);

it('does not stay running after the app was closed in the middle', async () => {
  const one = 'node viber-proof/has.cjs ONE';
  const adapter = () => new Tester(script([one]), script([one]));
  const first = await proven(adapter());
  await first.call('proof.teardown', first.ids);
  const teardown = await first.ended();
  // A crash leaves the card as it was last stored, and the folder without a part.
  const { turnId, type: _type, ...stored } = (await first.card()) as Loose;
  const { adapterHost } = first.daemon;
  const body = { ...stored, type: 'proof', teardown: { ...teardown, state: 'running' } };
  await adapterHost.recordItem(first.source, turnId, 'completed', body, stored.id);
  await first.daemon.stop();
  writeFileSync(first.file, 'one\ntwo\nTHREE\n');
  const second = await open([adapter()], first.home);
  expect((await first.card(second.call)).teardown).toEqual({ ...teardown, state: 'stopped' });
  expect(text(first.file)).toBe('ONE\ntwo\nTHREE\n');
}, 120000);
