import { expect, it } from 'vitest';
import { highlight, languageOf, languages } from '../src/lib/highlight';

it('finds the language of a code block or a file', () => {
  expect(languageOf('ts')).toBe('typescript');
  expect(languageOf('src\\app.test.tsx')).toBe('tsx');
  expect(languageOf('deploy/Dockerfile')).toBe('docker');
  expect(languageOf('.env')).toBe('ini');
  expect(languageOf('notes.txt')).toBeUndefined();
  expect(languageOf('constructor')).toBeUndefined();
});

it('colours both themes and keeps every character', async () => {
  const code = 'const answer = "42"; // yes\n\nreturn answer;';
  const lines = await highlight(code, 'typescript');
  expect(lines.map((line) => line.text).join('\n')).toBe(code);
  const colours = new Set(lines[0]?.spans.map((span) => span.style['--shiki-dark']));
  expect(colours.size).toBeGreaterThan(2);
  expect(lines[0]?.spans[0]?.style['--shiki-light']).toMatch(/^#/);
});

it('can read every listed language without WebAssembly', async () => {
  const code = '# a\n<a b="c">1</a>\nfunction x(a) { return "b" }\n';
  for (const name of Object.keys(languages) as Array<keyof typeof languages>) {
    const lines = await highlight(code, name);
    expect(lines.map((line) => line.text).join('\n'), name).toBe(code);
  }
});
