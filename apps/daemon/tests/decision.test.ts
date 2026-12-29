import { readFileSync, writeFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Proof, Thread } from '@viber-desktop/contracts';
import { expect, it } from 'vitest';
import { type Loose, open, repo, type Script, ScriptedAdapter } from './helpers.js';

const line =
  "console.log(require('fs').readFileSync('shared.txt','utf8').split(/\\r?\\n/)[process.argv[2]])";
type Compare = (text: string, command: string) => Promise<Loose>;
async function start(
  work: (asked: string, file: string) => void,
  test: (c: Compare) => Promise<void>,
) {
  const asked: string[] = [];
  const script: Script = async (tools, { cwd, mcpServers }, text) => {
    if (!mcpServers.some((s) => s.name === 'viber_desktop_proof')) {
      asked.push(text);
      return work(text, join(cwd, 'shared.txt'));
    }
    await mkdir(join(cwd, 'viber-proof'));
    writeFileSync(join(cwd, 'viber-proof/line.cjs'), line);
    await test((t, command) => tools('viber_desktop_proof/compare', { text: t, command }));
  };
  const app = await open([new ScriptedAdapter(script, script)]);
  const projectId = await app.project(await repo());
  const source: Thread = await app.call('thread.start', {
    projectId,
    provider: 'codex',
    workspaceMode: 'worktree',
    policy: 'auto_edits',
    input: { text: 'go' },
  });
  await app.settled(source.id);
  const tester = await app.call<Thread>('proof.start', { threadId: source.id, provider: 'codex' });
  const end = await app.settled(tester.id);
  expect(end.turns[0].error).toBeUndefined();
  const card = async () =>
    (await app.call('thread.get', { threadId: source.id })).items.findLast(
      (i: Loose) => i.type === 'proof',
    ) as Proof & { id: string };
  const ids = { threadId: source.id, itemId: (await card()).id };
  const trust = async () => {
    const { fingerprint, proofs } = await app.call('project.trustStatus', { projectId });
    await app.call('project.trust', { projectId, fingerprint });
    return proofs;
  };
  return { ...app, asked, source, card, ids, trust, projectId };
}

it('lets the person refuse a result, and holds the fix and later work to the old one', async () => {
  const seen: Loose = {};
  let tries = 0;
  const app = await start(
    (asked, file) => {
      // The first fix does not bring the old result back. The rule notices that by itself.
      if (asked === 'go' || (asked.includes('"decided":') && !tries++))
        return writeFileSync(file, `ONE\ntwo\nTHREE ${tries}\n`);
      writeFileSync(file, 'one\ntwo\nTHREE\n');
    },
    async (compare) => {
      seen.first = await compare('First', 'node viber-proof/line.cjs 0');
      seen.same = await compare('Second', 'node viber-proof/line.cjs 1');
      seen.fails = await compare('Fails', 'node viber-proof/none.cjs');
      seen.random = await compare('Random', 'node -p "Math.random()"');
      seen.empty = await compare('Empty', 'node -e "0"');
    },
  );
  const { call, ids, card, settled, source, asked } = app;
  expect(seen.first.value).toMatchObject({ oldCode: 'one', newCode: 'ONE' });
  expect(seen.same.value.result).toBe('the same');
  expect(seen.fails.value).toContain('exit code 0');
  expect(seen.random.value).toContain('two different results');
  expect(seen.empty.value).toContain('Print the result');
  expect((await card()).values).toMatchObject([
    { text: 'First', before: 'one', after: 'ONE' },
    { text: 'Second', before: 'two', after: 'two' },
  ]);
  const keep = (texts: string[]) => call('proof.keep', { ...ids, texts });
  await expect(keep(['First'])).rejects.toThrow('Only checks that passed');
  await expect(call('proof.fix', ids)).rejects.toThrow('No failed check');
  const decide = (text: string, right: string | null) =>
    call('proof.decide', { ...ids, text, right });
  await expect(decide('Second', 'two')).rejects.toThrow('Unknown result');
  await decide('First', 'ONE');
  await decide('First', null);
  expect((await card()).values?.[0]).not.toHaveProperty('right');
  await decide('First', 'one');
  const kept = await keep(['First', 'Second']);
  expect(kept.checks.map((c: Loose) => c.expect)).toEqual(['one', 'two']);
  expect(await app.trust()).toEqual([
    'First: node viber-proof/line.cjs 0 → one',
    'Second: node viber-proof/line.cjs 1 → two',
  ]);
  await call('proof.fix', ids);
  const { turns, items } = await settled(source.id);
  expect(asked).toHaveLength(3);
  expect(asked[1]).toContain('Şu sonuçlar böyle olmalı:\n- First: one (şimdi ONE)');
  expect(asked[2]).toContain('"mustPrint":"one"');
  expect(turns.at(-1)).toMatchObject({ status: 'completed', verification: 'passed' });
  expect(items.at(-1)).toMatchObject({ text: 'Doğrulandı: 2 kalıcı kanıt' });
  expect(readFileSync(join(source.workspace.path, 'shared.txt'), 'utf8')).toBe('one\ntwo\nTHREE\n');
}, 120000);

it('takes the work apart with an accepted result, and not with a refused one', async () => {
  const { call, ids, card } = await start(
    (_, file) => writeFileSync(file, 'ONE\ntwo\nTHREE\n'),
    async (compare) => {
      await compare('First', 'node viber-proof/line.cjs 0');
    },
  );
  const teardown = async () => {
    await call('proof.teardown', ids);
    for (;;) {
      const { teardown: t } = await card();
      if (t && t.state !== 'running') return t;
      await new Promise((r) => setTimeout(r, 100));
    }
  };
  expect(await teardown()).toMatchObject({ caught: 1, unnoticed: [{ line: 3 }] });
  await call('proof.decide', { ...ids, text: 'First', right: 'one' });
  await expect(call('proof.teardown', ids)).rejects.toThrow('No check has passed');
}, 120000);

it('takes a result that neither code had, and does not let go of it', async () => {
  let tries = 0;
  const { call, ids, trust, settled, source, asked } = await start(
    // Writes the wrong result once more before the right one. The old code never had it either.
    (_, file) => writeFileSync(file, `${['ONE', 'WRONG', 'right'][tries++]}\ntwo\nthree\n`),
    async (compare) => {
      await compare('First', 'node viber-proof/line.cjs 0');
    },
  );
  await call('proof.decide', { ...ids, text: 'First', right: ' right ' });
  await call('proof.keep', { ...ids, texts: ['First'] });
  expect(await trust()).toEqual(['First: node viber-proof/line.cjs 0 → right']);
  await call('proof.fix', ids);
  const { turns } = await settled(source.id);
  expect(asked).toHaveLength(3);
  expect(asked[1]).toContain('- First: right (şimdi ONE)');
  expect(asked[2]).toContain('"mustPrint":"right"');
  expect(turns.at(-1)).toMatchObject({ status: 'completed', verification: 'passed' });
}, 120000);
