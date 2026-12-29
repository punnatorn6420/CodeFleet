import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { world } from './setup.ts';

let w: Awaited<ReturnType<typeof world>>;
before(async () => (w = await world({ maxConcurrent: 2, timeoutMinutes: 1 })));
after(() => w.close());

test('Only a check of exactly this state counts, and packages are installed once', async () => {
  await w.settings({ setupCommand: 'echo setup-ran', checkCommand: 'node -e "process.exit(require(\'fs\').existsSync(\'good.txt\') ? 0 : 3)"' });
  const id = w.task('@write bad.txt x');
  await w.done(id);
  await assert.rejects(w.approve(id), /ยังไม่ผ่านการตรวจ/);
  const check = async () => w.ended((await w.tasks.check(id)).id);
  const printed = (of: string) => w.runs.events(of).map(({ event }) => (event.kind === 'output' ? event.text : '')).join('\n');
  const failed = await check();
  assert.deepEqual([failed.status, failed.reason, failed.provider, failed.commit], ['FAILED', 'CHECK', null, (await w.tasks.view(id)).work!.head]);
  assert.match(printed(failed.id), /setup-ran/);
  await w.rested(id);
  await assert.rejects(w.approve(id), /ยังไม่ผ่านการตรวจ/);

  await w.done(id, { note: '@write good.txt x' });
  const view = await w.tasks.view(id);
  assert.equal(view.check, null);
  assert.match(w.runs.get(view.runs[0]!.id).prompt, /The user says:\n\n@write good\.txt x/);
  await assert.rejects(w.approve(id), /ยังไม่ผ่านการตรวจ/);
  const passed = await check();
  await w.rested(id);
  assert.equal(passed.status, 'FINISHED');
  assert.doesNotMatch(printed(passed.id), /setup-ran/);
  const onBoard = () => w.tasks.list(w.project.id).find((task) => task.id === id)!.last;
  assert.equal(onBoard()?.id, passed.id);
  writeFileSync(join(w.tasks.get(id).worktree!, 'by-hand.txt'), 'x');
  await w.tasks.save(id);
  assert.equal(onBoard(), null);
  await assert.rejects(w.approve(id), /ยังไม่ผ่านการตรวจ/);
  assert.equal((await check()).status, 'FINISHED');
  await w.rested(id);
  await w.approve(id);

  // Files that change while it waits for its turn: it says nothing about them.
  const late = w.task('@write late.txt x');
  const { worktree } = await w.done(late);
  const holding = [w.start('hang'), w.start('hang')].map(({ id: run }) => run);
  await w.until(() => holding.every((run) => w.runs.get(run).status === 'RUNNING'));
  const waiting = await w.tasks.check(late);
  writeFileSync(join(worktree!, 'late.txt'), 'other');
  for (const run of holding) await w.runs.cancel(run);
  const told = await w.ended(waiting.id);
  assert.deepEqual([told.status, told.reason], ['FAILED', 'NOT_READY']);
  await w.rested(late);
  await w.tasks.discard(late);
  await assert.rejects(w.approve(late), /ยังไม่ผ่านการตรวจ/);
  assert.equal((await w.tasks.view(late)).log.at(-1)!.deed, 'discarded');
  assert.equal((await w.tasks.view(late)).log.at(-2)!.text, 'ไม่จบ');

  // By itself after the agent, and approved in spite of it when the owner says so.
  await w.settings({ autoCheck: true, setupCommand: '', checkCommand: 'exit 1' });
  const own = w.task('@write unchecked.txt x');
  await w.work(own);
  await w.until(() => w.runs.ofTask(own).some(({ kind, endedAt }) => kind === 'check' && endedAt));
  await w.rested(own);
  assert.equal((await w.tasks.view(own)).check?.status, 'FAILED');
  await assert.rejects(w.approve(own));
  await w.approve(own, true);
  await w.settings({ autoCheck: false, checkCommand: '' });
});
