import { type Item, proofResult } from '@viber-desktop/contracts';
import { expect, it } from 'vitest';
import { transcript } from '../src/transcript.js';

const history = [
  { type: 'user_message', text: 'Keep the API' },
  { type: 'approval', outcome: { decision: 'deny', summary: 'publish' } },
  {
    type: 'approval',
    outcome: { decision: 'allow_once', summary: 'color', answers: { color: 'blue' } },
  },
  { type: 'agent_message', text: 'x'.repeat(50000) },
  { type: 'command', command: 'API_KEY=privateValue pnpm test', exitCode: 1 },
  { type: 'user_message', text: 'Only change CSS' },
] as Item[];
it('pins intent, decisions and denials across long handoffs', () => {
  const record = transcript(history);
  expect(record.length).toBeLessThanOrEqual(48000);
  for (const snippet of [
    'Keep the API',
    'refused: publish',
    'User: blue',
    'exit code 1',
    'Only change CSS',
  ])
    expect(record).toContain(snippet);
  expect(record).not.toContain('privateValue');
  expect(() => transcript(history, 20, 20)).toThrow(/Critical handoff/);
  expect(transcript([], 0)).toBe('');
});
it('carries a long pasted request whole instead of refusing the change of model', () => {
  const pasted = `Start ${'y'.repeat(60000)} end`;
  const record = transcript([{ type: 'user_message', text: pasted }, ...history] as Item[]);
  expect(record).toContain(pasted);
  expect(record).toContain('refused: publish');
  expect(record).toContain('Only change CSS');
  expect(record).not.toContain('xxx');
  const huge = [{ type: 'user_message', text: 'z'.repeat(200001) }] as Item[];
  expect(() => transcript(huge)).toThrow(/Critical handoff/);
});
it('does not claim proof without comparable results', () => {
  const ok = { output: '', exitCode: 0 };
  const missing = { output: '' };
  for (const run of [missing, { ...ok, timedOut: true }]) {
    expect(proofResult({ before: run, after: ok })).toBe('unknown');
    expect(proofResult({ before: ok, after: run })).toBe('unknown');
  }
  expect(proofResult({ before: { ...ok, exitCode: 1 }, after: ok })).toBe('proven');
  expect(proofResult({ before: ok, after: ok })).toBe('kept');
  expect(proofResult({ before: ok, after: { ...ok, exitCode: 1 } })).toBe('broken');
});
