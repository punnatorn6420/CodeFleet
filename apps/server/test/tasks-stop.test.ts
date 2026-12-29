import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { world } from './setup.ts';

let w: Awaited<ReturnType<typeof world>>;
before(async () => (w = await world({ maxConcurrent: 2, timeoutMinutes: 1 })));
after(() => w.close());

test('Another agent goes on from the real files when the first one is stopped by its limit', async () => {
  const id = w.task('@write half.txt first half\n@write only.txt from the first\n@limit', { acceptance: 'Both halves are there', files: ['half.txt', 'README.md'] });
  const stopped = await w.done(id);
  assert.equal(stopped.status, 'BLOCKED');
  assert.match(stopped.problem!, /โควตาของ Claude Code หมด.*ถูกเก็บแล้ว/);
  const after = await w.done(id, { provider: 'codex', note: '@write rest.txt second half' });
  assert.deepEqual([after.status, after.provider], ['REVIEW', 'codex']);
  const view = await w.tasks.view(id);
  assert.deepEqual(view.work!.files.map(({ path, flags }) => [path, flags]), [['half.txt', []], ['only.txt', ['UNEXPECTED']], ['rest.txt', ['UNEXPECTED']]]);
  const { prompt } = w.runs.get(view.runs[0]!.id);
  for (const part of ['Both halves are there', "You've hit your session limit", '+first half', 'half.txt\n\n```\nfirst half\n```', 'README.md\n\n```\n# Test\n```', '@write rest.txt second half']) assert.ok(prompt.includes(part), part);
  assert.ok(view.runs[0]!.prompt.length <= 300);
  w.agents.setQuota('claude', [], false);
  await w.approve(id);
});
test('A stopped agent leaves its work, a waiting one leaves everything as it was', async () => {
  const id = w.task('@write partly.txt x\n@hang');
  const run = await w.work(id);
  await w.until(() => w.runs.events(run.id).some(({ event }) => event.kind === 'text'));
  assert.deepEqual((await w.tasks.view(id)).work!.files.map(({ path }) => path), ['partly.txt']);
  await assert.rejects(w.tasks.abandon(id));
  await w.runs.cancel(run.id);
  assert.match(w.tasks.get(id).problem!, /คุณหยุดงานไว้.*ถูกเก็บแล้ว/);
  await w.tasks.review(id);
  assert.equal(w.tasks.get(id).status, 'REVIEW');

  w.agents.limitHit('codex');
  const waiting = w.task('@write never.txt x', { provider: 'codex' });
  const queued = await w.work(waiting, { provider: 'codex' });
  assert.equal(w.tasks.get(waiting).status, 'RUNNING');
  await w.runs.cancel(queued.id);
  assert.deepEqual([w.tasks.get(waiting).status, w.tasks.get(waiting).branch], ['BACKLOG', null]);
  const again = await w.work(id, { provider: 'codex', note: 'x' });
  await w.runs.cancel(again.id);
  assert.equal(w.tasks.get(id).status, 'REVIEW');
  w.agents.setQuota('codex', [], false);
});
test('A run that finds the folder in use by the owner leaves everything there alone', async () => {
  const id = w.task('@write mine.txt agent');
  const { worktree, branch } = await w.done(id);
  const inFolder = (...args: string[]) => execFileSync('git', ['-C', worktree!, ...args], { encoding: 'utf8', stdio: 'pipe' }).trim();
  const head = inFolder('rev-parse', 'HEAD');
  w.repo.git('branch', 'side', 'main');
  // The owner begins a merge by hand while the agent waits for its turn.
  w.agents.limitHit('codex');
  const run = await w.work(id, { provider: 'codex', note: '@write more.txt x' });
  writeFileSync(join(worktree!, 'by-hand.txt'), 'by hand');
  inFolder('update-ref', 'MERGE_HEAD', 'side');
  w.agents.setQuota('codex', [], false);
  w.runs.pump();
  const after = await w.rested(id);
  assert.deepEqual([after.status, w.runs.get(run.id).reason, w.runs.get(run.id).commit], ['BLOCKED', 'NOT_READY', null]);
  assert.match(after.problem!, /ยังไม่บันทึก/);
  assert.deepEqual([inFolder('rev-parse', 'HEAD'), inFolder('status', '--porcelain'), inFolder('rev-parse', 'MERGE_HEAD')], [head, '?? by-hand.txt', w.repo.git('rev-parse', 'side')]);
  assert.ok(!existsSync(join(worktree!, 'more.txt')));
  inFolder('update-ref', '-d', 'MERGE_HEAD');
  await w.tasks.save(id);
  assert.equal((await w.done(id, { note: '@write more.txt x' })).branch, branch);
  assert.doesNotMatch(w.runs.get(w.runs.ofTask(id)[0]!.id).prompt, /ยังไม่บันทึก/);
  await w.tasks.abandon(id);
});
test('What an agent leaves to lead others out of its folder is taken away', async () => {
  const away = mkdtempSync(join(tmpdir(), 'adm-away-'));
  writeFileSync(join(away, 'private.txt'), 'private');
  const id = w.task(`@write kept.txt x\n@link out ${away}\n@write new/.git/config x\n@write new/file.txt x`);
  const { worktree, status } = await w.done(id);
  const view = await w.tasks.view(id);
  assert.deepEqual([status, view.work!.unsaved, view.work!.files.map(({ path }) => path)], ['REVIEW', [], ['kept.txt', 'new/file.txt']]);
  assert.deepEqual(view.log.find(({ deed }) => deed === 'cleaned')?.text?.split('\n').sort(), ['new/.git', 'out']);
  // By hand it is the owner who decides.
  symlinkSync(away, join(worktree!, 'link'), 'junction');
  await assert.rejects(w.tasks.save(id), /ชี้ออกนอกโฟลเดอร์.*link/);
  assert.ok(existsSync(join(worktree!, 'link', 'private.txt')));
  await w.tasks.discard(id);
  assert.deepEqual((await w.tasks.view(id)).work!.unsaved, []);
  await w.tasks.abandon(id);
  assert.equal(readFileSync(join(away, 'private.txt'), 'utf8'), 'private');
  rmSync(away, { recursive: true });
});
test('Work that is given up stays on its branch, and can be taken up again', async () => {
  const id = w.task('@write later.txt x');
  const { worktree, branch } = await w.done(id);
  writeFileSync(join(worktree!, 'extra.txt'), 'by hand');
  await w.tasks.abandon(id);
  assert.deepEqual([w.tasks.get(id).status, w.tasks.get(id).worktree, existsSync(worktree!)], ['CANCELLED', null, false]);
  assert.equal(w.repo.git('show', `${branch}:extra.txt`), 'by hand');
  await w.tasks.reopen(id);
  const again = await w.done(id, { note: '@write more.txt x' });
  assert.deepEqual([again.status, again.branch], ['REVIEW', branch]);
  assert.equal((await w.tasks.view(id)).work!.files.length, 3);
  await w.tasks.abandon(id);

  const nothing = w.task('@lazy');
  const idle = await w.done(nothing);
  assert.match(idle.problem!, /ไม่ได้แก้ไฟล์/);
  await assert.rejects(w.tasks.review(nothing));
  await w.tasks.abandon(nothing);
  assert.equal(w.tasks.get(nothing).branch, null);
  assert.ok(!w.repo.git('branch', '--list', idle.branch!));
});
test('After a crash nothing is lost and nothing looks as if it still ran', async () => {
  const id = w.task('@write before.txt x');
  const { worktree } = await w.done(id);
  const [last] = w.runs.ofTask(id);
  writeFileSync(join(worktree!, 'unfinished.txt'), 'x');
  w.db.prepare("UPDATE tasks SET status = 'RUNNING' WHERE id = ?").run(id);
  w.db.prepare("UPDATE runs SET status = 'RUNNING', endedAt = NULL WHERE id = ?").run(last!.id);
  await w.runs.recover();
  await w.tasks.recover();
  assert.equal(w.tasks.get(id).status, 'BLOCKED');
  assert.match(w.tasks.get(id).problem!, /แอปปิดไป.*ถูกเก็บแล้ว/);
  assert.deepEqual((await w.tasks.view(id)).work!.files.map(({ path }) => path), ['before.txt', 'unfinished.txt']);
  // A folder that could not be removed last time.
  w.db.prepare("UPDATE tasks SET status = 'CANCELLED' WHERE id = ?").run(id);
  await w.tasks.recover();
  assert.equal(existsSync(worktree!), false);
});
