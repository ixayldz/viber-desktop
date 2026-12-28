export interface PatchLine {
  kind: 'add' | 'del' | 'same';
  text: string;
  // The line in the new file. Removed lines point at the line that took their place.
  line: number;
}
export interface PatchFile {
  path: string;
  status: 'add' | 'modify' | 'delete' | 'rename';
  added: number;
  removed: number;
  binary: boolean;
  hunks: Array<{ header: string; lines: PatchLine[] }>;
}
// Git quotes names with special characters and writes other bytes as octal numbers.
function unquote(name: string) {
  if (!name.startsWith('"')) return name;
  const bytes = name
    .slice(1, -1)
    .replace(/\\([0-7]{3}|.)/g, (_, c: string) =>
      c.length === 3 ? `%${Number.parseInt(c, 8).toString(16).padStart(2, '0')}` : c,
    );
  try {
    return decodeURIComponent(bytes);
  } catch {
    return bytes;
  }
}
const side = (block: string, mark: string) => {
  const raw = new RegExp(`^${mark.replace(/\+/g, '\\+')} ("?)[ab]/(.*)$`, 'm').exec(block);
  return raw ? unquote(`${raw[1]}${raw[2]?.trimEnd()}`) : '';
};
export function parsePatch(patch: string): PatchFile[] {
  return patch
    .split(/^diff --git /m)
    .slice(1)
    .map((block) => {
      const [head = '', ...parts] = block.split(/(?=^@@ )/m);
      const names = /^a\/(.*) b\/(.*)$/.exec(head.split('\n')[0]?.trimEnd() ?? '');
      const path =
        side(head, '+++') ||
        side(head, '---') ||
        /^rename to (.*)$/m.exec(head)?.[1] ||
        names?.[2] ||
        '?';
      const file: PatchFile = {
        path,
        status: /^new file/m.test(head)
          ? 'add'
          : /^deleted file/m.test(head)
            ? 'delete'
            : /^rename /m.test(head)
              ? 'rename'
              : 'modify',
        added: 0,
        removed: 0,
        binary: /^Binary files/m.test(head),
        hunks: [],
      };
      for (const part of parts) {
        const [header = '', ...rows] = part.replace(/\n$/, '').split('\n');
        let line = Number(/\+(\d+)/.exec(header)?.[1] ?? 1);
        const lines: PatchLine[] = [];
        for (const row of rows) {
          if (row.startsWith('\\')) continue;
          const kind = row[0] === '+' ? 'add' : row[0] === '-' ? 'del' : 'same';
          if (kind === 'add') file.added++;
          if (kind === 'del') file.removed++;
          lines.push({ kind, text: row.slice(1), line });
          if (kind !== 'del') line++;
        }
        file.hunks.push({ header, lines });
      }
      return file;
    });
}
export const slug = (text: string) =>
  text
    .toLocaleLowerCase('tr')
    .replaceAll('ı', 'i')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
