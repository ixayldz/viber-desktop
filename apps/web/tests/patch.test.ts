import { expect, it } from 'vitest';
import en from '../src/i18n/en.json' with { type: 'json' };
import tr from '../src/i18n/tr.json' with { type: 'json' };
import { parsePatch, slug } from '../src/lib/patch.js';

it('reads files, line numbers and quoted names from a patch', () => {
  const patch = `diff --git a/src/a.ts b/src/a.ts
index 1..2 100644
--- a/src/a.ts
+++ b/src/a.ts
@@ -10,3 +10,3 @@ function x() {
 keep
-old
+new
 end
@@ -40 +40,2 @@
 tail
+more
\\ No newline at end of file
diff --git "a/\\303\\274r\\303\\274n.txt" "b/\\303\\274r\\303\\274n.txt"
new file mode 100644
--- /dev/null
+++ "b/\\303\\274r\\303\\274n.txt"
@@ -0,0 +1 @@
+++ not a header
diff --git a/gone.txt b/gone.txt
deleted file mode 100644
--- a/gone.txt
+++ /dev/null
@@ -1 +0,0 @@
-bye
diff --git a/logo.png b/logo.png
index 1..2 100644
Binary files a/logo.png and b/logo.png differ
diff --git a/old name.txt b/new name.txt
similarity index 100%
rename from old name.txt
rename to new name.txt
`;
  const files = parsePatch(patch);
  expect(files.map((f) => [f.path, f.status, f.added, f.removed, f.binary])).toEqual([
    ['src/a.ts', 'modify', 2, 1, false],
    ['ürün.txt', 'add', 1, 0, false],
    ['gone.txt', 'delete', 0, 1, false],
    ['logo.png', 'modify', 0, 0, true],
    ['new name.txt', 'rename', 0, 0, false],
  ]);
  expect(files[0]?.hunks[0]?.lines.map((l) => [l.kind, l.line])).toEqual([
    ['same', 10],
    ['del', 11],
    ['add', 11],
    ['same', 12],
  ]);
  expect(files[0]?.hunks[1]?.lines.map((l) => l.line)).toEqual([40, 41]);
  expect(files[1]?.hunks[0]?.lines[0]?.text).toBe('++ not a header');
  expect(parsePatch('')).toEqual([]);
});

it('makes branch names from Turkish titles', () => {
  expect(slug('Şu İşi Çöz: ağ & ışık!')).toBe('su-isi-coz-ag-isik');
  expect(slug('???')).toBe('');
});

it('has the same strings in both languages', () => {
  const keys = (value: object, path = ''): string[] =>
    Object.entries(value).flatMap(([k, v]) =>
      typeof v === 'object' ? keys(v, `${path}${k}.`) : [`${path}${k}`],
    );
  expect(keys(en).sort()).toEqual(keys(tr).sort());
});
