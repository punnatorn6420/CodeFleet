import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Brief, writeBrief } from '../src/brief.ts';

const plain: Brief = { task: { number: 3, title: 'Add a button', description: 'It exports.', acceptance: 'A click saves a file.', files: ['src/a.ts'] }, instructions: ['AGENTS.md'], hint: null, note: '', conflicts: [], earlier: [], changed: [], diff: null, check: null, contents: [] };
const headings = (text: string) => [...text.matchAll(/^##? (.+)$/gm)].map(([, title]) => title);

test('A fresh task says what to do and how, and nothing about a past', () => {
  const text = writeBrief(plain);
  assert.deepEqual(headings(text), ['Task #3: Add a button', 'Done when', 'Files that are expected to change', 'How to work', 'What to do now']);
  assert.match(text, /Follow the rules of the project in AGENTS\.md/);
  assert.match(text, /Do the task\.$/);
});
test('Whoever goes on learns what was done, how it ended and what the tests say', () => {
  const text = writeBrief({
    ...plain, note: 'Use the other icon.', diff: '+const a = 1;', changed: [{ path: 'src/a.ts', change: 'changed', added: 1, removed: 0 }],
    earlier: [{ provider: 'claude', model: 'sonnet', status: 'FAILED', message: 'limit reached', result: 'Half of it is done.', note: 'Hurry.' }],
    check: { command: 'npm test', passed: false, output: `${'x'.repeat(9000)}\n1 failing` }, contents: [{ path: 'src/a.ts', text: 'const a = 1;\n' }],
  });
  for (const part of ['Run 1, Claude Code (sonnet): failed: limit reached.', 'Half of it is done.', 'Hurry.', '- src/a.ts (changed, +1 -0)', '`npm test` fails in this state', '1 failing', '+const a = 1;', 'src/a.ts\n\n```\nconst a = 1;\n```', 'The user says:\n\nUse the other icon.']) assert.ok(text.includes(part), part);
  assert.ok(text.length < 12_000);
  assert.match(writeBrief({ ...plain, earlier: [{ provider: 'codex', model: 'm', status: 'FAILED', message: 'not signed in', result: null, note: null }] }), /No file is changed so far/);
});
test('Quoted text cannot end its own quote, and secrets stay out', () => {
  const text = writeBrief({ ...plain, contents: [{ path: 'README.md', text: '```js\ncode\n```\n# Not a heading of ours' }], note: 'API_KEY=abcdef123456 is wrong' });
  assert.ok(text.includes('````\n```js\ncode\n```\n# Not a heading of ours\n````'));
  assert.ok(text.includes('API_KEY=[secret]'));
});
test('Files in conflict are named', () => {
  assert.match(writeBrief({ ...plain, conflicts: ['src/a.ts'] }), /conflict marks[\s\S]*- src\/a\.ts[\s\S]*Settle them/);
});
