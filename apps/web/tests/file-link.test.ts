import { expect, it } from 'vitest';
import { filePath } from '../src/lib/file-link';

it.each([
  ['file:///C:/work/task/src/a%20b.ts', 'src/a b.ts'],
  ['file:///c:/Work/task/a.ts#L12', 'a.ts'],
  ['C:\\work\\task\\src\\a.ts:12', 'src/a.ts'],
  ['src/a.ts:12:3', 'src/a.ts'],
  ['./README.md', 'README.md'],
  ['file:///C:/work/other/a.ts', ''],
  ['https://example.com/a.ts', undefined],
  ['mailto:a@b.c', undefined],
  ['#title', undefined],
])('reads the file behind %s', (href, path) => {
  expect(filePath(href, 'C:\\work\\task')).toBe(path);
});
it('reads paths of other systems', () => {
  expect(filePath('file:///home/me/task/a.ts', '/home/me/task')).toBe('a.ts');
  expect(filePath('/etc/passwd', '/home/me/task')).toBe('');
});
