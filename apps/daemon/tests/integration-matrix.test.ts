import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { combineSnapshots, git } from '@viber-desktop/git';
import { expect, it } from 'vitest';
import { diagnoseSnapshots } from '../src/integration.js';
import { repo } from './helpers.js';

it('detects double conversion only in the combined tree and leaves local changes intact', async () => {
  const root = await repo();
  const save = async () => {
    await git(root, ['add', '.']);
    await git(root, [
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.invalid',
      'commit',
      '-m',
      'snapshot',
    ]);
    return git(root, ['rev-parse', 'HEAD']);
  };
  const write = (file: string, value: string) => writeFileSync(join(root, file), value);
  write('api.cjs', 'module.exports = 1');
  write('client.cjs', 'module.exports = 1');
  write(
    'unit.test.cjs',
    `require('node:test')('convert at most once',()=>require('node:assert')(require('./api.cjs')*require('./client.cjs')<=1000));`,
  );
  const base = await save();
  write('api.cjs', 'module.exports = 1000');
  const a = await save();
  await git(root, ['switch', '-c', 'second', base]);
  write('client.cjs', 'module.exports = 1000');
  const b = await save();
  const { tree } = await combineSnapshots(root, base, [a, b]);
  write('shared.txt', 'local changes');
  const status = await git(root, ['status', '--porcelain']);
  const report = await diagnoseSnapshots(root, [base, a, b, tree]);
  expect(report.results.map((r) => r.state)).toEqual(['passed', 'passed', 'passed', 'failed']);
  expect(report.combinedOnly).toBe(true);
  expect(await git(root, ['rev-parse', 'HEAD'])).toBe(b);
  expect(await git(root, ['status', '--porcelain'])).toBe(status);
}, 90000);
