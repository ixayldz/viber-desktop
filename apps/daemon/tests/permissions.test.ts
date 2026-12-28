import { mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AdapterSink } from '@viber-desktop/adapter-sdk';
import type { ApprovalDecision, PolicyStatus, Thread } from '@viber-desktop/contracts';
import { expect, it, vi } from 'vitest';
import { open, repo, ScriptedAdapter, temp } from './helpers.js';

// Every word group of the prompt is a command the fake model wants to run.
async function start(home = temp()) {
  const answers: Array<[string, ApprovalDecision]> = [];
  const run = async (_: unknown, opts: { cwd: string }, text: string, sink: AdapterSink) => {
    for (const command of text.split('\n').at(-1)?.split(' / ') ?? []) {
      const decision = await sink.requestApproval({
        kind: 'command',
        summary: command,
        command,
        // A real CLI asks the system for its folder and gets the path without links.
        cwd: realpathSync.native(opts.cwd),
        options: ['allow_once', 'allow_session', 'deny'],
        providerRef: command,
      });
      answers.push([command, decision]);
    }
  };
  const daemon = await open([new ScriptedAdapter(run, run)], home);
  const { call, settled } = daemon;
  const task = (projectId: string, text: string) =>
    call('thread.start', { projectId, provider: 'codex', input: { text } }) as Promise<Thread>;
  const asked = (threadId: string) =>
    vi.waitFor(
      async () => {
        const [first] = (await call('thread.get', { threadId })).pendingApprovals;
        if (!first) throw new Error('not asked yet');
        return first;
      },
      { timeout: 20000, interval: 50 },
    );
  return { ...daemon, task, asked, settled, answers, home };
}

it('remembers a command for every later task of the project, and only there', async () => {
  const { call, project, task, asked, settled, answers, home } = await start();
  const root = await repo();
  const first = await project(root);
  const one = await task(first, 'pnpm test src/a.test.ts');
  const card = await asked(one.id);
  expect(card).toMatchObject({
    options: ['allow_once', 'allow_session', 'allow_project', 'deny'],
    rules: ['glob:pnpm test *'],
  });
  await call('approval.respond', { approvalId: card.id, decision: 'allow_project' });
  await settled(one.id);
  // The provider hears about one approval. Viber Desktop keeps the rule, outside of the project.
  expect(answers[0]?.[1].decision).toBe('allow_once');
  const file = JSON.parse(readFileSync(join(home, 'policy.jsonc'), 'utf8'));
  expect(file.rules).toMatchObject([{ match: 'glob:pnpm test *', decision: 'allow' }]);

  const two = await task(first, 'pnpm test --run / git status');
  await settled(two.id);
  expect(answers.slice(1).map(([, d]) => d.decidedBy)).toEqual([
    `rule:${file.rules[0].id}`,
    'rule:builtin-readonly-commands',
  ]);

  const other = await project(await repo());
  const three = await task(other, 'pnpm test');
  const again = await asked(three.id);
  await call('approval.respond', { approvalId: again.id, decision: 'deny' });
  await settled(three.id);

  // Removing the rule brings the question back.
  const status: PolicyStatus = await call('policy.get', { projectId: first });
  expect(status).toMatchObject({ editable: true, errors: [], repository: [] });
  const { revision } = status;
  await call('policy.set', { projectId: first, revision, rules: [] });
  await expect(call('policy.set', { projectId: first, revision, rules: [] })).rejects.toThrow();
  expect((await call('policy.test', { projectId: first, command: 'pnpm test' })).decision).toBe(
    'ask',
  );
}, 60000);

it('follows deny rules, trusted repository rules and stops trusting a broken file', async () => {
  const { call, project, task, asked, settled, answers, home } = await start();
  const root = await repo();
  mkdirSync(join(root, '.viber-desktop'));
  const rules = [{ id: 'team', kind: 'command', match: 'glob:make check', decision: 'allow' }];
  writeFileSync(
    join(root, '.viber-desktop/policy.jsonc'),
    `// shared\n${JSON.stringify({ rules })}`,
  );
  const mine = { id: 'no', kind: 'command', match: 'glob:*deploy*', decision: 'deny' };
  const personal = join(home, 'policy.jsonc');
  writeFileSync(personal, JSON.stringify({ rules: [{ ...mine, reason: 'Not from here.' }] }));
  const projectId = await project(root);
  expect(await call('project.trustStatus', { projectId })).toMatchObject({
    allows: ['glob:make check'],
  });
  const one = await task(projectId, 'make check / pnpm test && pnpm deploy');
  await settled(one.id);
  expect(answers.map(([, d]) => [d.decision, d.decidedBy, d.feedback])).toEqual([
    ['allow_once', 'rule:team', undefined],
    ['deny', 'rule:no', 'Not from here.'],
  ]);

  // Nobody knows what a broken file forbade, so nothing runs without asking.
  writeFileSync(personal, '{ "rules": [');
  const two = await task(projectId, 'make check');
  const card = await asked(two.id);
  expect(card.options).toEqual(['allow_once', 'deny']);
  const status: PolicyStatus = await call('policy.get', { projectId });
  expect(status.errors).toHaveLength(1);
  await call('approval.respond', { approvalId: card.id, decision: 'deny' });
  await settled(two.id);
}, 60000);

it('follows the same rules when the home folder is behind a link', async () => {
  const link = join(temp(), 'home');
  symlinkSync(temp(), link, 'junction');
  const { call, project, task, settled, answers } = await start(link);
  const root = await repo();
  mkdirSync(join(root, '.viber-desktop'));
  const rules = [{ id: 'team', kind: 'command', match: 'glob:make check', decision: 'allow' }];
  writeFileSync(join(root, '.viber-desktop/policy.jsonc'), JSON.stringify({ rules }));
  const projectId = await project(root);
  const { id, workspace } = await task(projectId, 'make check / git status');
  expect((await settled(id)).turns[0].error).toBeUndefined();
  expect(answers.map(([, d]) => d.decidedBy)).toEqual([
    'rule:team',
    'rule:builtin-readonly-commands',
  ]);
  expect(workspace.path).toBe(realpathSync.native(workspace.path));
  await call('thread.archive', { threadId: id });
}, 60000);
