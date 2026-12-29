import { type TaskStatus, taskInput } from '@adm/shared';
import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { flagsOf, isExpected } from '../src/tasks.ts';
import { read, world } from './setup.ts';

let w: Awaited<ReturnType<typeof world>>;
before(async () => (w = await world({ maxConcurrent: 2, timeoutMinutes: 1 })));
after(() => w.close());

test('Work goes into a folder of its own, and to the collecting branch after approval only', async () => {
  // What the owner has not saved: changed, staged and new files.
  w.repo.write({ 'README.md': '# Mine\n', 'staged.txt': 'staged', 'new.txt': 'new' });
  w.repo.git('add', 'staged.txt');
  const mine = () => [w.repo.git('status', '--porcelain'), w.repo.git('rev-parse', 'HEAD', 'main'), w.repo.git('diff', '--cached'), read(w.repo.path, 'README.md')];
  const before = mine();

  const id = w.task('@write README.md # Task\n@write src/deep/a.txt hello');
  const task = await w.done(id);
  assert.deepEqual([task.status, task.problem, task.branch], ['REVIEW', null, 'agents/1-a-small-change']);
  assert.equal(read(task.worktree!, 'README.md'), '# Task\n');
  assert.ok(!existsSync(join(task.worktree!, 'new.txt')));
  assert.deepEqual(w.runs.events(w.runs.ofTask(id)[0]!.id).flatMap(({ event }) => (event.kind === 'tool' && event.name === 'Edit' ? event.detail : [])), ['README.md', join('src', 'deep', 'a.txt')]);
  const view = await w.tasks.view(id);
  assert.deepEqual(view.work!.files.map(({ path, change }) => [path, change]), [['README.md', 'changed'], ['src/deep/a.txt', 'added']]);
  assert.deepEqual([view.work!.unsaved, view.work!.behind, view.work!.conflicts], [[], 0, []]);
  assert.match((await w.tasks.diff(id))[0]!.patch!, /-# Test[\s\S]*\+# Task/);
  assert.deepEqual(mine(), before);

  await assert.rejects(w.tasks.approve(id, { head: w.repo.git('rev-parse', 'main'), unchecked: false }), /ตรวจอีกครั้ง/);
  await w.approve(id);
  const over = await w.tasks.view(id);
  assert.deepEqual([over.status, over.worktree, existsSync(task.worktree!)], ['COMPLETED', null, false]);
  assert.deepEqual(mine(), before);
  assert.equal(w.repo.git('show', 'agents/integration:README.md'), '# Task');
  assert.equal(w.repo.git('rev-parse', 'agents/integration^'), w.repo.git('rev-parse', 'main'));
  assert.ok(!w.repo.git('branch', '--list', 'agents/1-*'));
  assert.equal(over.work!.files.length, 2);
  assert.deepEqual((await w.projects.detail(w.projects.get(w.project.id))).waiting?.commits.map(({ subject }) => subject), ['A small change']);
  assert.deepEqual(over.log.map(({ deed }) => deed), ['created', 'started', 'ended', 'approved']);
});
test('A change of state that does not exist is refused, and changes nothing', async () => {
  const id = w.task('@write state.txt x');
  const is = (status: TaskStatus) => assert.equal(w.tasks.get(id).status, status);
  const head = w.repo.git('rev-parse', 'main');
  await assert.rejects(w.tasks.approve(id, { head, unchecked: true }));
  await assert.rejects(w.tasks.review(id));
  await assert.rejects(w.tasks.reopen(id));
  await assert.rejects(w.tasks.check(id));
  is('BACKLOG');
  await w.done(id);
  await assert.rejects(w.work(id), /บอก agent/);
  await assert.rejects(w.tasks.reopen(id));
  is('REVIEW');
  await w.approve(id);
  await assert.rejects(w.work(id, { note: 'more' }));
  await assert.rejects(w.tasks.abandon(id));
  await assert.rejects(w.tasks.reopen(id));
  assert.throws(() => w.tasks.edit(id, { ...w.tasks.get(id), title: 'Other' }));
  is('COMPLETED');
});
test('What is changed by hand is saved or thrown away first', async () => {
  const id = w.task('@write hand.txt agent');
  const { worktree } = await w.done(id);
  const { work } = await w.tasks.view(id);
  writeFileSync(join(worktree!, 'hand.txt'), 'by hand\n');
  assert.deepEqual((await w.tasks.view(id)).work!.unsaved, ['hand.txt']);
  await assert.rejects(w.approve(id), /ยังไม่บันทึก/);
  await assert.rejects(w.work(id, { note: 'x' }), /ยังไม่บันทึก/);
  assert.equal(w.tasks.get(id).status, 'REVIEW');
  await w.tasks.discard(id);
  assert.equal(read(worktree!, 'hand.txt'), 'agent\n');
  writeFileSync(join(worktree!, 'hand.txt'), 'by hand\n');
  await w.tasks.save(id);
  assert.notEqual((await w.tasks.view(id)).work!.head, work!.head);
  await w.approve(id);
  assert.equal(w.repo.git('show', 'agents/integration:hand.txt'), 'by hand');
});
test('New work of the owner is where the next task starts', async () => {
  w.repo.git('stash', '-u', '-q');
  w.repo.commit({ 'owner.txt': 'x', 'AGENTS.md': 'Be kind.\n', 'appsettings.json': 'hidden' });
  w.repo.git('stash', 'pop', '-q', '--index');
  const { worktree } = await w.done(w.task('@write next.txt x'));
  assert.ok(existsSync(join(worktree!, 'owner.txt')) && existsSync(join(worktree!, 'state.txt')));
});
test('An agent is told of the rules that it does not read by itself, and never what a secret file holds', async () => {
  const id = w.task('@write told.txt x', { files: ['appsettings.json', 'owner.txt'] });
  await w.done(id);
  const [claude, codex] = await Promise.all([w.tasks.brief(id, 'claude', ''), w.tasks.brief(id, 'codex', '')]);
  assert.match(claude, /Follow the rules of the project in AGENTS\.md/);
  assert.ok(!codex.includes('AGENTS.md') && codex.includes('owner.txt\n\n```') && !codex.includes('hidden'), codex);
});
test('A project with open folders is not removed; branches are checked', async () => {
  assert.throws(() => w.projects.remove(w.project.id), /โฟลเดอร์ค้างอยู่/);
  await assert.rejects(w.settings({ baseBranch: 'agents/integration' }));
  await assert.rejects(w.settings({ baseBranch: 'nothing' }));
  const detail = await w.projects.detail(w.projects.get(w.project.id));
  assert.deepEqual([detail.branches, detail.baseBranch], [['main'], 'main']);
  assert.deepEqual(detail.suggested, { setup: 'npm install', check: '' });
});
test('Names of files are inside the repository; flags point to what needs care', () => {
  const names = (files: string[]) => taskInput.safeParse({ title: 'x', files, provider: 'claude', model: 'fake' });
  assert.deepEqual(names(['src\\a.ts', './b.ts']).data?.files, ['src/a.ts', 'b.ts']);
  for (const file of ['../a', 'a/../../b', '/etc/x', 'C:\\x', '\\\\server\\x', '']) assert.equal(names([file]).success, false, file);
  assert.ok(isExpected('src/a/b.ts', ['src']) && isExpected('src/a/b.ts', ['src/**/*.ts']) && isExpected('src/b.ts', ['src/**/*.ts']) && isExpected('a.ts', ['*.ts']));
  assert.ok(!isExpected('src/a/b.ts', ['src/*.ts']) && !isExpected('srcx/a.ts', ['src']) && !isExpected('axts', ['a.ts']));
  assert.deepEqual(flagsOf('apps/web/package.json', ['src/**']), ['UNEXPECTED', 'DEPENDENCIES']);
  assert.deepEqual([flagsOf('db/migrations/001.sql', []), flagsOf('.github/workflows/ci.yml', []), flagsOf('src/a.ts', [])], [['MIGRATION'], ['AUTOMATION'], []]);
  assert.deepEqual([flagsOf('apps/api/.env.local', []), flagsOf('src/env.ts', [])], [['SECRET'], []]);
});
