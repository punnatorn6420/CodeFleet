import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { processInfo } from '../src/processes.ts';
import { alive, world } from './setup.ts';

let w: Awaited<ReturnType<typeof world>>;
before(async () => (w = await world()));
after(() => w.close());
const childOf = (id: string) => w.until(() => w.runs.events(id).map(({ event }) => event.kind === 'text' && Number(/^child (\d+)/.exec(event.text)?.[1])).find(Boolean));

test('A run is kept with its result, use and events, without secrets', async () => {
  process.env.ANTHROPIC_API_KEY = 'made-up';
  const run = await w.ended(w.start('do it').id);
  delete process.env.ANTHROPIC_API_KEY;
  assert.deepEqual([run.status, run.result, run.toolCalls, run.sessionId, run.usage], ['FINISHED', 'env: clean', 1, 'fake-session', { input: 10, cached: 5, output: 2 }]);
  const text = JSON.stringify(w.runs.events(run.id));
  assert.ok(text.includes('[secret]') && !text.includes('hunter2'));
});
test('A run that used no tool carries a warning', async () => {
  const run = await w.ended(w.start('lazy').id);
  assert.equal(run.status, 'FINISHED');
  assert.ok(w.runs.events(run.id).some(({ event }) => event.kind === 'notice' && event.level === 'warn'));
});
test('Exit code 0 without a result is a failure', async () => {
  const run = await w.ended(w.start('silent').id);
  assert.deepEqual([run.status, run.reason], ['FAILED', 'NO_RESULT']);
});
test('Cancelling ends the agent and its children; the next run waits its turn', async () => {
  const first = w.start('hang');
  const second = w.start('do it');
  const child = await childOf(first.id);
  assert.equal(w.runs.get(second.id).status, 'QUEUED');
  assert.equal(w.agents.view('claude').availability, 'BUSY');
  assert.ok(alive(child));
  assert.equal((await w.runs.cancel(first.id)).status, 'CANCELLED');
  await w.until(() => !alive(child));
  assert.equal((await w.ended(second.id)).status, 'FINISHED');
  await assert.rejects(w.runs.cancel(first.id));
});
test('A waiting run can be cancelled', async () => {
  const first = w.start('hang');
  const second = w.start('do it');
  assert.equal((await w.runs.cancel(second.id)).status, 'CANCELLED');
  await w.runs.cancel(first.id);
  assert.equal(w.runs.get(second.id).startedAt, null);
});
test('Unknown model, effort or a paused agent is refused', () => {
  const input = { projectId: w.project.id, provider: 'claude' as const, model: 'fake', effort: null, prompt: 'x' };
  assert.throws(() => w.runs.create({ ...input, model: 'other' }));
  assert.throws(() => w.runs.create({ ...input, effort: 'max' }));
  w.agents.setPaused('claude', true);
  assert.throws(() => w.runs.create(input));
  w.agents.setPaused('claude', false);
});
test('Time runs out', async () => {
  const short = await world({ maxConcurrent: 1, timeoutMinutes: 0.02 });
  const run = await short.ended(short.start('hang').id);
  assert.equal(run.status, 'TIMED_OUT');
  await short.close();
});
test('A reached limit holds back that provider only', async () => {
  const run = await w.ended(w.start('limit', 'codex').id);
  assert.deepEqual([run.status, run.reason], ['FAILED', 'USAGE_LIMIT']);
  assert.equal(w.agents.view('codex').availability, 'QUOTA_EXHAUSTED');
  const waiting = w.start('do it', 'codex');
  assert.equal((await w.ended(w.start('do it', 'claude').id)).status, 'FINISHED');
  assert.equal(w.runs.get(waiting.id).status, 'QUEUED');
  w.agents.setQuota('codex', [], false);
  w.runs.pump();
  assert.equal((await w.ended(waiting.id)).status, 'FINISHED');
});
test('After a crash the agent left behind is ended and the run says so', { skip: process.platform !== 'win32' }, async () => {
  const lost = await world();
  const { id } = lost.start('hang');
  const { pid } = await lost.until(() => (lost.db.prepare('SELECT pid FROM runs WHERE id = ? AND pid IS NOT NULL').get(id) as { pid: number } | undefined));
  assert.ok(await processInfo(pid));
  assert.equal(await lost.runs.recover(), 1);
  await lost.until(() => !alive(pid));
  // A number that belongs to another program by now is left alone.
  lost.db.prepare("UPDATE runs SET status = 'RUNNING', pid = ?, startedAt = '2020-01-01T00:00:00.000Z' WHERE id = ?").run(process.pid, id);
  await lost.runs.recover();
  assert.equal(lost.runs.get(id).status, 'INTERRUPTED');
  await lost.close();
});
