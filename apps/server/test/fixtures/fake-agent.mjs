// TEST FIXTURE: stands in for a coding agent. The prompt says how it behaves; it prints events of `AgentEvent`.
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
let prompt = '';
for await (const chunk of process.stdin) prompt += chunk;
const say = (event) => console.log(JSON.stringify(event));
say({ kind: 'session', sessionId: 'fake-session' });

// For a task: orders such as `@write a.txt some text` or `@link folder C:\\other`, from the last section, or else from the description. Otherwise words in the prompt.
const works = process.argv[2] === 'work';
const ordersIn = (text) => [...text.matchAll(/^@(\w+) ?(\S*) ?(.*)$/gm)].map(([, name, path, rest]) => ({ name, path, text: rest.replaceAll('\\n', '\n') }));
const [before = '', now = ''] = prompt.split('## What to do now');
const orders = !works ? [] : ordersIn(now).length ? ordersIn(now) : ordersIn(before.split('## How to work')[0]);
const told = (word) => (works ? orders.some(({ name }) => name === word) : prompt.includes(word));

for (const { name, path, text } of orders) {
  if (name === 'write') (mkdirSync(dirname(path), { recursive: true }), writeFileSync(path, `${text}\n`));
  if (name === 'delete') rmSync(path, { recursive: true });
  if (name === 'link') symlinkSync(text, path, 'junction');
  if (name === 'write' || name === 'delete') say({ kind: 'tool', id: path, name: 'Edit', detail: resolve(path), state: 'done' });
}
if (told('hang')) {
  // A grandchild that outlives a careless kill.
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  say({ kind: 'text', text: `child ${child.pid}` });
  setInterval(() => {}, 1000);
} else if (told('limit')) {
  say({ kind: 'quota', windows: [{ name: 'five_hour', minutes: 300, usedPercent: 100, resetsAt: new Date(Date.now() + 3_600_000).toISOString() }], limitReached: true });
  say({ kind: 'end', ok: false, reason: 'USAGE_LIMIT', message: "You've hit your session limit" });
  process.exitCode = 1;
} else if (told('silent')) process.exitCode = 0;
else {
  if (!told('lazy')) say({ kind: 'tool', id: 't1', name: 'Read', detail: 'README.md', state: 'done', output: 'DB_PASSWORD=hunter2hunter2' });
  say({ kind: 'text', text: works ? `Done: ${orders.map(({ name, path }) => `${name} ${path}`.trim()).join(', ') || 'nothing'}` : `env: ${Object.keys(process.env).filter((name) => /ANTHROPIC|OPENAI|SECRET/i.test(name)).join() || 'clean'}${told('links') ? '\n\nSee [src/[id]/tax.js](/C:/shop/src/[id]/tax.js:4), **[the manual](https://example.com/a_(b))** and [this](javascript:alert(1)).' : ''}`, final: true });
  say({ kind: 'usage', usage: { input: 10, cached: 5, output: 2 } });
  say({ kind: 'end', ok: true });
}
