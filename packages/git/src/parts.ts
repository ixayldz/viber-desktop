import { lstat, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { changedFiles, git, switchBack } from './index.js';

// A piece of a change that can be taken out on its own.
export interface ChangePart {
  path: string;
  // Lines in the new file. Where lines were only removed, both name the line before the gap.
  line: number;
  endLine: number;
  // With - and + like in a diff.
  code: string;
  // What stands in the new file from this index on, and what stood there before.
  start: number;
  count: number;
  removed: string[];
  // The whole file is this part, so that it goes away with it.
  whole: boolean;
}

// Taking these out tells nothing: no check is meant to notice them.
const besides = [
  /(?:^|\/)(?:tests?|__tests__|specs?|e2e|fixtures|__mocks__|__snapshots__|viber-proof|\.viber-desktop)\//i,
  /[._-](?:test|spec)s?\.[^/]+$|(?:^|\/)(?:test_[^/]+|conftest)\.py$|Tests?\.(?:java|kt|cs)$/,
  /\.(?:md|mdx|rst|adoc|snap|lock|lockb)$|(?:^|\/)(?:license[^/]*|package-lock\.json|pnpm-lock\.yaml|go\.sum)$/i,
];
const silent = /^\s*(?:$|\/\/|\/\*|\*(?:\s|\/|$)|<!--|#(?:\s|$))/;
const indent = (line: string) => /^\s*/.exec(line)?.[0].length ?? 0;

// New code often comes in one piece. Each function or paragraph at its outer level counts alone.
function blocks(lines: string[]) {
  const base = Math.min(...lines.filter((l) => l.trim()).map(indent));
  const found: Array<[number, number]> = [];
  let start = 0;
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i] ?? '';
    if (lines[i - 1]?.trim() || !line.trim() || indent(line) > base || /^\s*[)\]}]/.test(line))
      continue;
    found.push([start, i]);
    start = i;
  }
  return [...found, [start, lines.length] as [number, number]];
}
const split = (text: string) => {
  const lines = text.split('\n').map((l) => l.replace(/\r$/, ''));
  if (lines.at(-1) === '') lines.pop();
  return lines;
};

export async function changeParts(cwd: string, from: string, to: string): Promise<ChangePart[]> {
  const files = (await changedFiles(cwd, from, to)).filter(
    (f) => f.kind !== 'delete' && f.added + f.removed > 0 && !besides.some((b) => b.test(f.path)),
  );
  const partsOf = async ({ path, kind }: (typeof files)[number]) => {
    const parts: ChangePart[] = [];
    const args = ['diff', '--no-ext-diff', '--no-textconv', '--no-color', '--no-renames', '-U0'];
    const [diff, now, old] = await Promise.all([
      git(cwd, [...args, from, to, '--', `:(literal)${path}`]),
      git(cwd, ['show', `${to}:${path}`], {}, { raw: true }).then(split),
      kind === 'add' ? [] : git(cwd, ['show', `${from}:${path}`], {}, { raw: true }).then(split),
    ]);
    const add = (start: number, count: number, removed: string[]) => {
      const added = now.slice(start, start + count);
      if ([...added, ...removed].every((l) => silent.test(l))) return;
      while (added.length && !added.at(-1)?.trim()) added.pop();
      parts.push({
        path,
        line: count ? start + 1 : Math.max(start, 1),
        endLine: Math.max(count ? start + added.length : start, 1),
        code: [...removed.map((l) => `- ${l}`), ...added.map((l) => `+ ${l}`)].join('\n'),
        start,
        count: added.length,
        removed,
        whole: kind === 'add' && added.length === now.findLastIndex((l) => l.trim()) + 1,
      });
    };
    for (const hunk of diff.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)) {
      const [oldStart, newStart] = [Number(hunk[1]), Number(hunk[3])];
      const [oldCount, newCount] = [Number(hunk[2] ?? 1), Number(hunk[4] ?? 1)];
      const start = newCount ? newStart - 1 : newStart;
      if (oldCount) add(start, newCount, old.slice(oldStart - 1, oldStart - 1 + oldCount));
      else
        for (const [a, b] of blocks(now.slice(start, start + newCount))) add(start + a, b - a, []);
    }
    return parts;
  };
  // Several at once, because each file needs three calls of Git.
  const parts: ChangePart[] = [];
  for (let i = 0; i < files.length; i += 6)
    parts.push(...(await Promise.all(files.slice(i, i + 6).map(partsOf))).flat());
  return parts;
}

// Puts the file in the state without this part. False when it is not a plain text file.
export async function takeOut(cwd: string, part: ChangePart) {
  const file = join(cwd, part.path);
  if (!(await lstat(file).catch(() => undefined))?.isFile()) return false;
  if (part.whole) {
    await rm(file, { maxRetries: 5, retryDelay: 200 });
    return true;
  }
  const bytes = await readFile(file);
  const text = bytes.toString('utf8');
  if (!Buffer.from(text).equals(bytes)) return false;
  const end = text.includes('\r\n') ? '\r' : '';
  const lines = text.split('\n');
  lines.splice(part.start, part.count, ...part.removed.map((l) => l + end));
  await writeFile(file, lines.join('\n'));
  return true;
}
// Undoes every edit to the files of a snapshot. What does not belong to it stays.
export const resetFiles = (cwd: string, to: string) => switchBack(cwd, to, to);
