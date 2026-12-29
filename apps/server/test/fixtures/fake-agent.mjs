// TEST FIXTURE: stands in for a coding agent. The prompt says how it behaves; it prints events of `AgentEvent`.
import { spawn } from 'node:child_process';
let prompt = '';
for await (const chunk of process.stdin) prompt += chunk;
const say = (event) => console.log(JSON.stringify(event));
say({ kind: 'session', sessionId: 'fake-session' });
if (prompt.includes('hang')) {
  // A grandchild that outlives a careless kill.
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  say({ kind: 'text', text: `child ${child.pid}` });
  setInterval(() => {}, 1000);
} else if (prompt.includes('limit')) {
  say({ kind: 'quota', windows: [{ name: 'five_hour', minutes: 300, usedPercent: 100, resetsAt: new Date(Date.now() + 3_600_000).toISOString() }], limitReached: true });
  say({ kind: 'end', ok: false, reason: 'USAGE_LIMIT', message: "You've hit your session limit" });
  process.exitCode = 1;
} else if (prompt.includes('silent')) process.exitCode = 0;
else {
  if (!prompt.includes('lazy')) say({ kind: 'tool', id: 't1', name: 'Read', detail: 'README.md', state: 'done', output: 'DB_PASSWORD=hunter2hunter2' });
  say({ kind: 'text', text: `env: ${Object.keys(process.env).filter((name) => /ANTHROPIC|OPENAI|SECRET/i.test(name)).join() || 'clean'}`, final: true });
  say({ kind: 'usage', usage: { input: 10, cached: 5, output: 2 } });
  say({ kind: 'end', ok: true });
}
