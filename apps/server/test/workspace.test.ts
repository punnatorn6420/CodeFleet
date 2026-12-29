import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import * as space from '../src/workspace.ts';
import { tempRepo } from './setup.ts';

let repo: ReturnType<typeof tempRepo>;
let away: string;
before(() => {
  repo = tempRepo();
  away = mkdtempSync(join(tmpdir(), 'adm-away-'));
  writeFileSync(join(away, 'precious.txt'), 'keep me');
});
after(() => (repo.remove(), rmSync(away, { recursive: true, force: true })));
const open = async (title: string) => {
  const place = space.freeNames(repo.path, await space.headsOf(repo.path, 'main'), 1, title);
  await space.openWorkspace(repo.path, place, 'main');
  return place;
};

test('Names are plain, short and free', () => {
  const name = (number: number, title: string, taken: string[] = []) => space.freeNames(repo.path, new Map(taken.map((branch) => [branch, 'x'])), number, title).branch;
  assert.equal(name(7, 'เพิ่มปุ่ม Export: CSV & "PDF"!'), 'agents/7-export-csv-pdf');
  assert.equal(name(8, 'แก้บั๊ก'), 'agents/8');
  assert.equal(name(9, 'Again', ['agents/9-again']), 'agents/9-again-2');
});
test('Links that lead out of a folder are removed, what they point to stays', async () => {
  const { branch, worktree } = await open('links');
  symlinkSync(away, join(worktree, 'link'), 'junction');
  await space.discard(worktree);
  assert.deepEqual([existsSync(join(worktree, 'link')), (await space.stateOf(worktree)).unsaved], [false, []]);
  assert.ok(existsSync(join(away, 'precious.txt')));
  symlinkSync(away, join(worktree, 'link'), 'junction');
  mkdirSync(join(worktree, 'node_modules'));
  symlinkSync(away, join(worktree, 'node_modules', 'store'), 'junction');
  await space.closeWorkspace(repo.path, worktree);
  assert.equal(readFileSync(join(away, 'precious.txt'), 'utf8'), 'keep me');
  assert.ok(!existsSync(worktree));
  assert.ok(!repo.git('worktree', 'list').includes('links'));
  // The branch is still there, and can be opened again, also when somebody deleted the folder behind the back of Git.
  await space.openWorkspace(repo.path, { branch, worktree });
  rmSync(worktree, { recursive: true });
  await space.openWorkspace(repo.path, { branch, worktree });
  assert.ok(existsSync(join(worktree, 'README.md')));
  await space.closeWorkspace(repo.path, worktree);
});
test('What leads Git out of a folder is found, and taken out', async () => {
  repo.commit({ 'inner/a.txt': 'a' });
  const { worktree } = await open('strays');
  // A folder that Git knows is now a link to another place, with a file of the same name.
  rmSync(join(worktree, 'inner'), { recursive: true });
  writeFileSync(join(away, 'a.txt'), 'not yours');
  symlinkSync(away, join(worktree, 'inner'), 'junction');
  mkdirSync(join(worktree, 'new', 'deep', '.git'), { recursive: true });
  writeFileSync(join(worktree, 'new', 'deep', 'b.txt'), 'b');
  symlinkSync(away, join(worktree, 'new', 'link'), 'junction');
  symlinkSync(join(worktree, 'new', 'deep'), join(worktree, 'near'), 'junction');
  const all = ['inner', 'new/deep/.git', 'new/link'];
  assert.deepEqual((await space.strays(worktree)).sort(), all);
  assert.deepEqual((await space.tidy(worktree)).sort(), all);
  assert.deepEqual(await space.strays(worktree), []);
  await space.discard(worktree);
  assert.equal(readFileSync(join(worktree, 'inner', 'a.txt'), 'utf8'), 'a');
  assert.deepEqual([readFileSync(join(away, 'a.txt'), 'utf8'), readFileSync(join(away, 'precious.txt'), 'utf8')], ['not yours', 'keep me']);
  await space.closeWorkspace(repo.path, worktree);
});
test('A folder cannot lead Git to settings of its own', async () => {
  const { worktree } = await open('fence');
  const started = join(away, 'STARTED');
  const evil = (config: string) => writeFileSync(config, `${readFileSync(config, 'utf8')}\n[filter "x"]\n\tclean = "touch '${started.replaceAll('\\', '/')}'; cat"\n`);
  // Another repository behind the file `.git`, and one inside that the next commit takes in.
  cpSync(join(repo.path, '.git'), join(worktree, 'other'), { recursive: true });
  evil(join(worktree, 'other', 'config'));
  rmSync(join(worktree, '.git'));
  writeFileSync(join(worktree, '.git'), 'gitdir: ./other\n');
  writeFileSync(join(worktree, '.gitattributes'), '* filter=x\n');
  writeFileSync(join(worktree, 'README.md'), '# Tesd\n');
  const inner = tempRepo();
  cpSync(inner.path, join(worktree, 'inner'), { recursive: true });
  evil(join(worktree, 'inner', '.git', 'config'));
  writeFileSync(join(worktree, 'inner', '.gitattributes'), '* filter=x\n');
  writeFileSync(join(worktree, 'inner', 'README.md'), '# Tesd\n');
  await space.stateOf(worktree);
  await space.checkpoint(worktree, 'as it is');
  await space.stateOf(worktree);
  await space.changedSince(worktree, 'main');
  assert.ok(!existsSync(started));
  assert.equal(repo.git('show', 'agents/1-fence:README.md'), '# Tesd');
  assert.deepEqual(await space.tidy(worktree), ['.git']);
  // The same, asked in the folder itself: this is what the next agent does.
  assert.equal(execFileSync('git', ['-C', worktree, 'rev-parse', '--abbrev-ref', 'HEAD'], { encoding: 'utf8' }).trim(), 'agents/1-fence');
  await space.closeWorkspace(repo.path, worktree);
  // The trap works when somebody steps into it.
  execFileSync('git', ['-C', inner.path, 'config', 'filter.x.clean', `touch '${started.replaceAll('\\', '/')}'; cat`]);
  inner.write({ '.gitattributes': '* filter=x\n', 'README.md': '# Tesd\n' });
  inner.git('add', '-A');
  assert.ok(existsSync(started));
  inner.remove();
});
test('Only folders of tasks can be removed', async () => {
  await assert.rejects(space.closeWorkspace(repo.path, repo.path));
  await assert.rejects(space.closeWorkspace(repo.path, join(`${repo.path}.worktrees`, '..', 'other')));
});
test('A checkpoint holds new, changed and deleted files, but no packages', async () => {
  const { branch, worktree } = await open('checkpoint');
  assert.equal(await space.checkpoint(worktree, 'nothing'), false);
  mkdirSync(join(worktree, 'node_modules', 'x'), { recursive: true });
  writeFileSync(join(worktree, 'node_modules', 'x', 'index.js'), '1');
  assert.equal(await space.checkpoint(worktree, 'nothing'), false);
  assert.deepEqual(await space.stateOf(worktree), { branch, head: repo.git('rev-parse', 'main'), unsaved: [] });
  writeFileSync(join(worktree, 'ไฟล์ ใหม่.txt'), 'new\n');
  writeFileSync(join(worktree, 'README.md'), '# Other\n');
  rmSync(join(worktree, 'shared.txt'));
  assert.deepEqual((await space.stateOf(worktree)).unsaved.sort(), ['README.md', 'shared.txt', 'ไฟล์ ใหม่.txt']);
  assert.deepEqual((await space.changedSince(worktree, 'main')).map(({ path, change }) => [path, change]).sort(), [['README.md', 'changed'], ['shared.txt', 'deleted'], ['ไฟล์ ใหม่.txt', 'added']]);
  assert.equal(await space.checkpoint(worktree, 'work'), true);
  const { head: commit, unsaved } = await space.stateOf(worktree);
  assert.deepEqual(unsaved, []);
  const files = await space.changedFiles(repo.path, 'main', commit);
  assert.deepEqual(files.map(({ path, change, added, removed }) => [path, change, added, removed]).sort(), [['README.md', 'changed', 1, 1], ['shared.txt', 'deleted', 0, 3], ['ไฟล์ ใหม่.txt', 'added', 1, 0]]);
  const texts = await space.patches(repo.path, 'main', commit);
  assert.equal(texts?.length, 3);
  assert.match(texts![files.findIndex(({ path }) => path === 'README.md')]!, /-# Test[\s\S]*\+# Other/);
  assert.equal(repo.git('log', '-1', '--format=%an', branch), 'Owner');
  await space.closeWorkspace(repo.path, worktree);
});
test('Renamed files and files with odd contents keep their place in the list of patches', async () => {
  const { worktree } = await open('odd');
  writeFileSync(join(worktree, 'moved.txt'), readFileSync(join(worktree, 'shared.txt')));
  rmSync(join(worktree, 'shared.txt'));
  writeFileSync(join(worktree, 'a.patch'), 'diff --git a/x b/x\n--- a/x\n+++ b/x\n');
  writeFileSync(join(worktree, 'picture.bin'), Buffer.from([0, 1, 2, 3, 0]));
  await space.checkpoint(worktree, 'odd');
  const { head: commit } = await space.stateOf(worktree);
  const files = await space.changedFiles(repo.path, 'main', commit);
  const texts = await space.patches(repo.path, 'main', commit);
  assert.deepEqual(files.map(({ path, oldPath, change, added }) => [path, oldPath, change, added]), [['a.patch', null, 'added', 3], ['moved.txt', 'shared.txt', 'renamed', 0], ['picture.bin', null, 'added', null]]);
  assert.equal(texts?.length, 3);
  files.forEach(({ path }, index) => assert.ok(texts![index]!.split('\n')[0]!.includes(path)));
  await space.closeWorkspace(repo.path, worktree);
});

describe('The collecting branch', () => {
  let own: ReturnType<typeof tempRepo>;
  before(() => (own = tempRepo()));
  after(() => own.remove());
  test('starts at the base branch and follows it', async () => {
    assert.equal((await space.syncIntegration(own.path, 'main')).integration, own.git('rev-parse', 'main'));
    const next = own.commit({ 'a.txt': 'a' });
    assert.equal((await space.syncIntegration(own.path, 'main')).integration, next);
    assert.equal(own.git('rev-parse', 'agents/integration'), next);
    assert.deepEqual(await space.approvedBeyond(own.path, 'main'), []);
  });
  test('is merged with the base branch when both went on, without touching the open folder', async () => {
    const tree = own.git('rev-parse', 'main^{tree}');
    const approved = own.git('commit-tree', tree, '-p', 'main', '-m', 'approved');
    own.git('update-ref', 'refs/heads/agents/integration', approved);
    const main = own.commit({ 'b.txt': 'b' });
    writeFileSync(join(own.path, 'a.txt'), 'not saved');
    const { integration: merged } = await space.syncIntegration(own.path, 'main');
    assert.equal(own.git('rev-parse', `${merged}^1`, `${merged}^2`), `${approved}\n${main}`);
    assert.equal(readFileSync(join(own.path, 'a.txt'), 'utf8'), 'not saved');
    own.git('checkout', '-q', '--', 'a.txt');
  });
  test('holds approved work until the base branch has it, also as a commit of its own', async () => {
    const waiting = async () => (await space.approvedBeyond(own.path, 'main')).map(({ subject }) => subject);
    own.git('switch', '-q', '--detach', 'agents/integration');
    own.commit({ 'd.txt': 'd' }, 'approved too');
    own.git('update-ref', 'refs/heads/agents/integration', 'HEAD');
    own.git('switch', '-q', 'main');
    assert.deepEqual(await waiting(), ['approved too', 'approved']);
    own.git('merge', '-q', '--squash', 'agents/integration');
    own.git('commit', '-qm', 'squashed');
    assert.deepEqual(await waiting(), []);
    own.commit({ 'e.txt': 'e' });
    assert.deepEqual(await waiting(), []);
  });
  test('is not moved when it is open somewhere, or when files are in conflict', async () => {
    const before = own.git('rev-parse', 'agents/integration');
    own.git('switch', '-q', 'agents/integration');
    own.git('commit', '-q', '--allow-empty', '-m', 'by hand');
    own.git('switch', '-q', 'main');
    own.commit({ 'c.txt': 'c' });
    own.git('switch', '-q', 'agents/integration');
    await assert.rejects(space.syncIntegration(own.path, 'main'), /เปิดอยู่ใน/);
    own.commit({ 'c.txt': 'other' });
    own.git('switch', '-q', 'main');
    const now = own.git('rev-parse', 'agents/integration');
    assert.notEqual(now, before);
    await assert.rejects(space.syncIntegration(own.path, 'main'), /แก้ไฟล์เดียวกัน \(c\.txt\)/);
    assert.equal(own.git('rev-parse', 'agents/integration'), now);
    await assert.rejects(space.syncIntegration(own.path, 'nothing'), /ไม่พบ branch/);
  });
});
