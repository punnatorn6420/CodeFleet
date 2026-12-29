import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readPatch, sideBySide } from '../src/diff.ts';

const PATCH = `diff --git a/a.js b/a.js
index 1..2 100644
--- a/a.js
+++ b/a.js
@@ -3,5 +3,6 @@ function add() {
 const x = 1;
-const name = 'old';
+const name = 'new';
+const more = true;

--- not a heading
 }
@@ -40 +41,0 @@
-gone\r
\\ No newline at end of file
`.replace('\n\n', '\n \n');

test('Line numbers, kinds and hunks', () => {
  const [first, second] = readPatch(PATCH);
  assert.deepEqual([first!.within, first!.from, second!.from], ['function add() {', 3, 41]);
  assert.deepEqual(first!.rows.map(({ kind, old, now }) => [kind, old, now]), [[' ', 3, 3], ['-', 4, null], ['+', null, 4], ['+', null, 5], [' ', 5, 6], ['-', 6, null], [' ', 7, 7]]);
  assert.deepEqual(second!.rows, [{ kind: '-', old: 40, now: null, text: 'gone␍' }]);
});
test('Lines that were replaced stand next to each other, with the part that differs', () => {
  const [{ rows } = { rows: [] }] = readPatch(PATCH);
  const pairs = sideBySide(rows);
  assert.deepEqual(pairs.map(({ left, right }) => [left?.old ?? null, right?.now ?? null]), [[3, 3], [4, 4], [null, 5], [5, 6], [6, null], [7, 7]]);
  assert.deepEqual([pairs[1]!.left!, pairs[1]!.right!].map(({ text, mark }) => text.slice(...mark!)), ['old', 'new']);
});
test('A word that was put in is marked from its first letter', () => {
  const [{ rows } = { rows: [] }] = readPatch('@@ -1 +1 @@\n-import { slugify, trim } from "x";\n+import { slugify, titleCase, trim } from "x";');
  assert.deepEqual(rows.map(({ text, mark }) => text.slice(...mark!)), ['', 'titleCase, ']);
});
test('Lines with little in common are not marked', () => {
  const [{ rows } = { rows: [] }] = readPatch('@@ -1 +1 @@\n-import a from "a";\n+export const other = 5;');
  assert.ok(rows.every(({ mark }) => !mark));
});
