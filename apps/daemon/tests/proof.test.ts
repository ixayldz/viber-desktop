import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { AdapterSink, ProviderAdapter, SandboxProvider } from '@viber-desktop/adapter-sdk';
import {
  type ApprovalRequest,
  type Proof,
  proofResult,
  type Thread,
} from '@viber-desktop/contracts';
import { git, heldRefs, workspaceTree } from '@viber-desktop/git';
import { expect, it, vi } from 'vitest';
import { keepProofs, keptStatus, measureKept } from '../src/kept-proofs.js';
import { type Loose, open, repo, type Script, ScriptedAdapter, temp } from './helpers.js';

it('requires a reviewed revision and explanation before replacing a protected behavior', async () => {
  const root = await repo();
  const check = {
    kind: 'promise' as const,
    text: 'Keep spaces',
    command: 'node check.cjs',
    before: { output: '', exitCode: 1 },
    after: { output: '', exitCode: 0 },
  };
  const first = keepProofs(root, root, { id: 'first', title: 'original' }, [check], {
    source: 'a',
    reason: 'customer request',
  });
  expect(first.checks[0]?.decision?.version).toBe(1);
  const replace = (revision: string, reason: string) =>
    keepProofs(
      root,
      root,
      { id: 'next', title: 'replacement' },
      [{ ...check, command: 'node other.cjs' }],
      { source: 'b', revision, reason },
    );
  expect(() => replace(first.revision, '')).toThrow('explain');
  const next = replace(first.revision, 'new rules');
  expect(next.checks).toMatchObject([
    {
      decision: { version: 2, reason: 'new rules' },
      previous: [{ version: 1, reason: 'customer request' }],
    },
  ]);
  expect(() => replace(first.revision, 'old view')).toThrow('changed');
  expect(keptStatus(root)).toEqual(next);
});
it('measures every check on the old and the new code itself', async () => {
  const seen: Record<string, Loose> = {};
  const script = async (
    tools: (name: string, args?: unknown) => Promise<Loose>,
    { cwd, mcpServers }: { cwd: string; mcpServers: Array<{ name: string }> },
    text: string,
  ) => {
    const file = join(cwd, 'shared.txt');
    if (!mcpServers.some((s) => s.name === 'viber_desktop_proof')) {
      seen.asked = text;
      return writeFileSync(file, 'one\nTWO\nthree\n');
    }
    const proof = (name: string, args: unknown) => tools(`viber_desktop_proof/${name}`, args);
    await mkdir(join(cwd, 'viber-proof'));
    const code =
      "process.exit(require('fs').readFileSync('shared.txt','utf8').includes(process.argv[2])?0:1)";
    writeFileSync(join(cwd, 'viber-proof/has.cjs'), code);
    // The tester may not repair the work: this edit is undone before the check.
    writeFileSync(file, 'four\n');
    const has = (kind: string, text: string, word: string) =>
      proof('check', { kind, text, command: `node viber-proof/has.cjs ${word}` });
    seen.proven = await has('promise', 'Says TWO', 'TWO');
    seen.kept = await has('promise', 'Still says one', 'one');
    seen.broken = await has('attack', 'Says four', 'four');
    seen.after = readFileSync(file, 'utf8').replaceAll('\r\n', '\n');
    await proof('leave_open', { text: 'Looks good', reason: 'Needs eyes' });
    seen.place = await proof('point_out', { path: 'shared.txt', start: 2, end: 2, why: 'Case' });
    seen.wrong = await proof('point_out', { path: 'shared.txt', start: 1, end: 1, why: 'No' });
  };
  const adapter = new ScriptedAdapter(script as never, script as never);
  const { call, project, settled } = await open([adapter]);
  const projectId = await project(await repo());
  const source = await call('thread.start', {
    projectId,
    provider: 'codex',
    workspaceMode: 'worktree',
    policy: 'auto_edits',
    input: { text: 'Write two in capitals' },
  });
  await settled(source.id);
  const tester = await call<Thread>('proof.start', { threadId: source.id, provider: 'codex' });
  const done = await settled(tester.id);
  expect(done.turns[0].error).toBeUndefined();
  const { items } = await settled(source.id);
  const cards = items.filter((i) => i.type === 'proof');
  expect(cards).toHaveLength(1);
  const card = cards[0] as Proof & { id: string };
  expect(card.checks.map((c) => [c.text, proofResult(c)])).toEqual([
    ['Says TWO', 'proven'],
    ['Still says one', 'kept'],
    ['Says four', 'broken'],
  ]);
  expect(card).toMatchObject({
    childThreadId: tester.id,
    lines: 1,
    open: [{ text: 'Looks good', reason: 'Needs eyes' }],
    look: [{ path: 'shared.txt', line: 2, endLine: 2, code: 'TWO', why: 'Case' }],
  });
  expect(seen.after).toBe('one\nTWO\nthree\n');
  expect(seen.wrong).toMatchObject({ isError: true });
  // The work itself stays untouched, and the failed check goes back to its author with its file.
  expect(existsSync(join(source.workspace.path, 'viber-proof'))).toBe(false);
  await call('proof.fix', { threadId: source.id, itemId: card.id });
  await vi.waitFor(() => expect(seen.asked).toContain('Says four'), { timeout: 30000 });
  expect(seen.asked).toContain('process.argv[2]');
  await settled(source.id);
  await call('thread.archive', { threadId: source.id });
  const all = await call<Thread[]>('thread.list', { projectId, includeArchived: true });
  expect(all.map((t) => t.status)).toEqual(['archived', 'archived']);
}, 120000);

class Tester extends ScriptedAdapter {
  sandbox?: SandboxProvider;
}
const viaTool = (sink: AdapterSink, tool: string, input: object) =>
  sink.requestApproval({
    kind: 'mcp_tool',
    summary: tool,
    tool: `mcp__viber_desktop_proof__${tool}`,
    input,
    options: ['allow_once', 'deny'],
    providerRef: 1,
  });
async function tested(
  adapter: ProviderAdapter,
  policy: string,
  then: (id: string, call: Loose) => Promise<void>,
) {
  const { call, project, settled } = await open([adapter]);
  const projectId = await project(await repo());
  const source = await call('thread.start', {
    projectId,
    provider: 'codex',
    workspaceMode: 'worktree',
    policy,
    input: { text: 'go' },
  });
  await settled(source.id);
  const tester = await call<Thread>('proof.start', { threadId: source.id, provider: 'codex' });
  await then(tester.id, call);
  const end = await settled(tester.id);
  const { items } = await settled(source.id);
  const card = items.findLast((i) => i.type === 'proof') as Proof;
  return { card, end, source, call };
}
const works: Script = async (_, { cwd }) => writeFileSync(join(cwd, 'shared.txt'), 'new\n');
const either =
  (test: Script): Script =>
  (tools, opts, text, sink) =>
    (opts.mcpServers.some((s) => s.name === 'viber_desktop_proof') ? test : works)(
      tools,
      opts,
      text,
      sink,
    );

it('asks about the command of a check, and about nothing it only writes down', async () => {
  const seen: Loose = {};
  const script = either(async (tools, _opts, _text, sink) => {
    const input = { kind: 'promise', text: 'Runs', command: 'node -p 40+2' };
    seen.free = await viaTool(sink, 'leave_open', { text: 'a', reason: 'b' });
    seen.check = await viaTool(sink, 'check', input);
    seen.result = (await tools('viber_desktop_proof/check', input)).value;
  });
  const { card } = await tested(
    new Tester(script, script),
    'auto_edits',
    async (threadId, call) => {
      const asked = await vi.waitFor(
        async () => {
          const { pendingApprovals } = await call('thread.get', { threadId });
          if (!pendingApprovals[0]) throw new Error('not asked yet');
          return pendingApprovals[0] as ApprovalRequest;
        },
        { timeout: 30000, interval: 50 },
      );
      expect(asked).toMatchObject({ kind: 'command', command: 'node -p 40+2' });
      await call('approval.respond', { approvalId: asked.id, decision: 'allow_once' });
    },
  );
  expect(seen.free).toMatchObject({ decision: 'allow_once', decidedBy: 'rule:proof' });
  expect(seen.check.decision).toBe('allow_once');
  expect(seen.result.newCode).toMatchObject({ exitCode: 0, output: expect.stringContaining('42') });
  expect(card.checks.map(proofResult)).toEqual(['kept']);
}, 120000);

it('runs checks in the sandbox without a question, and still asks about risky ones', async () => {
  const ran: string[] = [];
  const seen: Loose = {};
  const script = either(async (tools, { cwd }, _text, sink) => {
    const check = async (command: string) => {
      const input = { kind: 'promise', text: command, command };
      const { decision, decidedBy } = await viaTool(sink, 'check', input);
      return { decision, decidedBy, ...(await tools('viber_desktop_proof/check', input)) };
    };
    seen.file = join(cwd, 'shared.txt');
    seen.boxed = await check('node x.cjs');
    seen.risky = await viaTool(sink, 'check', { kind: 'attack', text: 'x', command: 'git push' });
  });
  const adapter = new Tester(script, script);
  adapter.sandbox = {
    state: async () => 'ready',
    setUp: async () => {},
    open: async () => ({
      has: async () => true,
      run: async (command, output) => {
        const now = readFileSync(seen.file, 'utf8').trim().split(/\s+/)[0];
        ran.push(`${command}: ${now}`);
        output('\u001b[31mred\u001b[0m');
        return now === 'new' ? 0 : 3;
      },
      close: async () => {},
    }),
  };
  const { card, end } = await tested(adapter, 'auto', async (threadId, call) => {
    const id = await vi.waitFor(
      async () => {
        const { pendingApprovals } = await call('thread.get', { threadId });
        if (!pendingApprovals[0]) throw new Error('not asked yet');
        return pendingApprovals[0].id;
      },
      { timeout: 30000, interval: 50 },
    );
    await call('approval.respond', { approvalId: id, decision: 'deny' });
  });
  expect(end.turns[0].error).toBeUndefined();
  expect(seen.boxed).toMatchObject({
    decision: 'allow_once',
    decidedBy: 'rule:sandbox',
    isError: false,
  });
  expect(seen.risky.decision).toBe('deny');
  expect(ran).toEqual(['node x.cjs: one', 'node x.cjs: new']);
  expect(card.checks).toMatchObject([
    { before: { exitCode: 3, output: 'red' }, after: { exitCode: 0, output: 'red' } },
  ]);
}, 120000);

it('ends a running check with the turn and records nothing of it', async () => {
  let started = '';
  const script = either(async (tools, { cwd }) => {
    started = join(cwd, 'started');
    writeFileSync(
      join(cwd, 'wait.cjs'),
      "require('fs').writeFileSync('started','');setTimeout(()=>{},60000)",
    );
    await tools('viber_desktop_proof/check', {
      kind: 'promise',
      text: 'a',
      command: 'node wait.cjs',
    });
  });
  const begin = Date.now();
  const { card, end, source, call } = await tested(
    new Tester(script, script),
    'auto_edits',
    async (threadId, call) => {
      await vi.waitFor(() => expect(existsSync(started)).toBe(true), {
        timeout: 30000,
        interval: 50,
      });
      await call('turn.interrupt', { threadId });
    },
  );
  expect(end.thread.status).toBe('interrupted');
  expect(card.checks).toEqual([]);
  expect(Date.now() - begin).toBeLessThan(55000);
  // The files of the work come back, so another try can begin.
  await vi.waitFor(
    () => expect(readFileSync(join(started, '../shared.txt'), 'utf8')).toMatch(/^new/),
    { timeout: 20000 },
  );
  await call('proof.start', { threadId: source.id, provider: 'codex' });
}, 120000);

it('asks when the sandbox does not open or lacks the program', async () => {
  const seen: Loose = {};
  const script = either(async (tools, _opts, _text, sink) => {
    const input = { kind: 'promise', text: 'Runs', command: 'node -p 40+2' };
    seen.asked = await viaTool(sink, 'check', input);
    seen.result = await tools('viber_desktop_proof/check', input);
  });
  const adapter = new Tester(script, script);
  let broken = true;
  adapter.sandbox = {
    state: async () => 'ready',
    setUp: async () => {},
    open: async () => {
      if (broken) throw new Error('Sandbox limits do not hold');
      return { has: async () => false, run: async () => 127, close: async () => {} };
    },
  };
  for (broken of [true, false]) {
    const { card } = await tested(adapter, 'auto', async (threadId, call) => {
      const asked = await vi.waitFor(
        async () => {
          const { pendingApprovals } = await call('thread.get', { threadId });
          if (!pendingApprovals[0]) throw new Error('not asked yet');
          return pendingApprovals[0] as ApprovalRequest;
        },
        { timeout: 30000, interval: 50 },
      );
      expect(asked).toMatchObject({ kind: 'command', command: 'node -p 40+2' });
      await call('approval.respond', { approvalId: asked.id, decision: 'allow_once' });
    });
    expect(seen.asked).toMatchObject({ decision: 'allow_once', decidedBy: 'user' });
    expect(seen.result.isError).toBe(false);
    expect(card.checks).toMatchObject([{ after: { exitCode: 0 } }]);
  }
}, 120000);

it('measures later tasks against the proofs that were kept', async () => {
  const seen: string[] = [];
  const has =
    "process.exit(require('fs').readFileSync('shared.txt','utf8').includes(require('./word.cjs'))?0:1)";
  const script: Script = async (tools, { cwd, mcpServers }, text) => {
    const file = join(cwd, 'shared.txt');
    if (mcpServers.some((s) => s.name === 'viber_desktop_proof')) {
      await mkdir(join(cwd, 'viber-proof'));
      writeFileSync(join(cwd, 'viber-proof/has.cjs'), has);
      writeFileSync(join(cwd, 'viber-proof/word.cjs'), "module.exports='TWO'");
      const check = (kind: string, text: string, command: string) =>
        tools('viber_desktop_proof/check', { kind, text, command });
      await check('promise', 'Says TWO', 'node viber-proof/has.cjs');
      await check('attack', 'Fails', 'node -e "process.exit(3)"');
      return;
    }
    seen.push(text);
    if (text.includes('capitals') || text.includes('Says TWO'))
      return writeFileSync(file, `one\nTWO\nthree ${seen.length}\n`);
    writeFileSync(file, `one\ntwo\n${text}\n`);
  };
  const { call, project, settled } = await open([new ScriptedAdapter(script, script)]);
  const root = await repo();
  const projectId = await project(root);
  const start = (text: string) =>
    call('thread.start', {
      projectId,
      provider: 'codex',
      workspaceMode: 'worktree',
      policy: 'auto_edits',
      input: { text },
    });
  const source = await start('capitals');
  await settled(source.id);
  const tester = await call<Thread>('proof.start', { threadId: source.id, provider: 'codex' });
  await settled(tester.id);
  const { items } = await settled(source.id);
  const card = items.findLast((i) => i.type === 'proof') as Proof & { id: string };
  const keep = (texts: string[]) =>
    call('proof.keep', { threadId: source.id, itemId: card.id, texts });
  await expect(keep(['Fails'])).rejects.toThrow('Only checks that passed');
  await keep(['Says TWO']);
  const kept = await keep(['Says TWO']);
  expect(kept.checks).toMatchObject([{ text: 'Says TWO', command: 'node viber-proof/has.cjs' }]);

  // They run by themselves, so the person has to agree to them like to any other command.
  await expect(start('x')).rejects.toThrow('Review project configuration');
  const trust = async () => {
    const status = await call('project.trustStatus', { projectId });
    await call('project.trust', { projectId, fingerprint: status.fingerprint });
    return status;
  };
  expect((await trust()).proofs).toEqual(['Says TWO: node viber-proof/has.cjs']);

  // The project does not have the behaviour yet, so a task cannot have lost it.
  const early = await settled((await start('early')).id);
  expect(early.turns[0].verification).toBeUndefined();
  expect(early.items.at(-1)).toMatchObject({
    type: 'notice',
    level: 'warn',
    text: expect.stringContaining('Says TWO'),
  });

  writeFileSync(join(root, 'shared.txt'), 'one\nTWO\nthree\n');
  const id = ['-c', 'user.name=T', '-c', 'user.email=t@example.com'];
  await git(root, [...id, 'commit', '-qam', 'two']);
  const before = seen.length;
  const later = await start('later');
  const end = await settled(later.id);
  expect(seen).toHaveLength(before + 2);
  expect(seen.at(-1)).toContain('viber-proof/has.cjs');
  expect(end.turns[0]).toMatchObject({ status: 'completed', verification: 'passed' });
  expect(end.items.at(-1)).toMatchObject({ level: 'info', text: 'Doğrulandı: 1 kalıcı kanıt' });
  for (const dir of [root, later.workspace.path])
    expect(existsSync(join(dir, 'viber-proof'))).toBe(false);

  const { revision } = await call('proof.kept', { projectId });
  const left = await call('proof.drop', { projectId, revision, text: 'Says TWO' });
  expect(left.checks).toEqual([]);
}, 120000);

it('gives a task its files back after the app was closed during a kept proof', async () => {
  const script: Script = async (_tools, { cwd }) => {
    writeFileSync(join(cwd, 'shared.txt'), 'work\n');
    writeFileSync(join(cwd, 'added.txt'), 'added\n');
  };
  const home = temp();
  const root = await repo();
  const first = await open([new ScriptedAdapter(script, script)], home);
  const projectId = await first.project(root);
  const { id } = await first.call('thread.start', {
    projectId,
    provider: 'codex',
    workspaceMode: 'worktree',
    policy: 'auto_edits',
    input: { text: 'go' },
  });
  const { thread } = await first.settled(id);
  await first.daemon.stop();

  const { path: cwd, baseRef: start } = thread.workspace;
  // Fails on the work. On the old code it says that it runs and then never ends by itself: the first
  // app must not go on, as a closed one would not.
  const command = 'node viber-proof/wait.cjs';
  const files = {
    'viber-proof/wait.cjs':
      "const fs=require('fs');if(fs.existsSync('added.txt'))process.exit(1);fs.writeFileSync('viber-proof/old','');setInterval(()=>{},1000)",
  };
  const sets = [{ id: 's', title: 't', files, checks: [{ kind: 'promise', text: 'x', command }] }];
  const now = await workspaceTree(cwd);
  const abort = new AbortController();
  const cutOff = measureKept(cwd, sets as never, abort.signal, { now, start }).catch(() => {});
  try {
    await vi.waitFor(() => expect(existsSync(join(cwd, 'viber-proof/old'))).toBe(true), 30000);
    expect(existsSync(join(cwd, 'added.txt'))).toBe(false);

    const second = await open([new ScriptedAdapter(script, script)], home);
    expect(readFileSync(join(cwd, 'shared.txt'), 'utf8')).toBe('work\n');
    expect(readFileSync(join(cwd, 'added.txt'), 'utf8')).toBe('added\n');
    expect(existsSync(join(cwd, 'viber-proof'))).toBe(false);
    expect(await heldRefs(root)).toEqual([]);
    const { items } = await second.settled(id);
    expect(items.at(-1)).toMatchObject({
      type: 'notice',
      text: expect.stringContaining('dosyaları geri getirildi'),
    });
  } finally {
    abort.abort();
    await cutOff;
  }
}, 120000);
