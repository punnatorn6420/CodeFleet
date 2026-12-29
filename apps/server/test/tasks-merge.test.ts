import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { read, world } from './setup.ts';

let w: Awaited<ReturnType<typeof world>>;
before(async () => (w = await world({ maxConcurrent: 2, timeoutMinutes: 1 })));
after(() => w.close());

test('Work that was overtaken is brought up to date before it can be approved', async () => {
  const [one, other, third] = [w.task('@write shared.txt from one'), w.task('@write shared.txt from other'), w.task('@write third.txt x')];
  await Promise.all([w.done(one), w.done(other), w.done(third)]);
  assert.deepEqual((await w.tasks.view(one)).work!.overlaps.map(({ id, files }) => [id, files]), [[other, ['shared.txt']]]);
  await w.approve(one);

  assert.equal((await w.tasks.view(third)).work!.behind, 1);
  await assert.rejects(w.approve(third), /อัปเดตงานนี้ก่อน/);
  await w.tasks.update(third);
  assert.deepEqual([(await w.tasks.view(third)).work!.behind, (await w.tasks.view(third)).work!.files.length], [0, 1]);
  await w.approve(third);

  const behind = (await w.tasks.view(other)).work!;
  assert.deepEqual([behind.behind, behind.conflicts], [2, ['shared.txt']]);
  await assert.rejects(w.tasks.update(other), /แก้ไฟล์เดียวกัน/);
  // An agent that leaves the marks: the task is as it was.
  const left = await w.done(other, { resolve: true, note: '@lazy' });
  assert.equal(left.status, 'BLOCKED');
  assert.match(left.problem!, /ไม่ครบ \(shared\.txt\)/);
  assert.equal(read(left.worktree!, 'shared.txt'), 'from other\n');
  assert.equal((await w.tasks.view(other)).work!.head, behind.head);
  // One that settles them. Codex gets the files with their marks.
  const settled = await w.done(other, { provider: 'codex', resolve: true, note: '@write shared.txt from both' });
  assert.equal(settled.status, 'REVIEW');
  assert.match(w.runs.get((await w.tasks.view(other)).runs[0]!.id).prompt, /<{7}[\s\S]*from other[\s\S]*from one[\s\S]*>{7}/);
  assert.equal((await w.tasks.view(other)).work!.behind, 0);
  await w.approve(other);
  assert.equal(w.repo.git('show', 'agents/integration:shared.txt'), 'from both');
  assert.equal(w.repo.git('show', 'agents/integration:third.txt'), 'x');
});
test('Hooks of the repository are not run', async () => {
  const marker = join(w.repo.path, '.git', 'hook-ran');
  for (const hook of ['post-checkout', 'pre-commit', 'commit-msg', 'post-commit', 'pre-merge-commit', 'post-merge', 'reference-transaction'])
    writeFileSync(join(w.repo.path, '.git', 'hooks', hook), `#!/bin/sh\necho ${hook} >> '${marker.replaceAll('\\', '/')}'\n`, { mode: 0o755 });
  const [one, other] = [w.task('@write hook.txt x'), w.task('@write hook2.txt x')];
  await Promise.all([w.done(one), w.done(other)]);
  await w.approve(one);
  await w.tasks.update(other);
  await w.approve(other);
  assert.ok(!existsSync(marker), existsSync(marker) ? readFileSync(marker, 'utf8') : '');
  w.repo.git('commit', '-q', '--allow-empty', '-m', 'by hand');
  assert.ok(existsSync(marker), 'the hooks of this test do not work');
});
