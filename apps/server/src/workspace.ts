// Where agents write: a branch and a folder per task, next to the repository, and one branch that collects approved work.
// The user's own working copy is never touched. Nothing here pushes.
// Starting Git takes more than a tenth of a second on Windows: one command answers as much as it can, and what is true about commits is remembered.
import { type ChangedFile, INTEGRATION_BRANCH as INTEGRATION } from '@adm/shared';
import { existsSync } from 'node:fs';
import { lstat, readdir, readFile, realpath, rm, rmdir, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join, posix, relative, resolve, sep } from 'node:path';
import { ask, attempt, change, git, listOf, type Where } from './git.ts';
import { Problem } from './problem.ts';

export const PREFIX = 'agents/';
const ref = (branch: string) => `refs/heads/${branch}`;
/** Installed packages are never part of the work, also where nobody told Git to ignore them. */
const OURS = ['--', '.', ':(exclude,glob)**/node_modules/**', ':(exclude,glob)**/node_modules'];

const known = new Map<string, Promise<unknown>>();
/** For what is the same for ever, such as the difference of two commits. */
function remember<T>(key: string[], find: () => Promise<T>): Promise<T> {
  const name = key.join('\n');
  const found = known.get(name) as Promise<T> | undefined;
  if (found) return found;
  if (known.size >= 500) known.clear();
  const fresh = find();
  known.set(name, fresh);
  fresh.catch(() => known.delete(name));
  return fresh;
}

export async function commitOf(cwd: string, name: string): Promise<string | null> {
  const { code, out } = await ask(cwd, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${name}^{commit}`]);
  return code ? null : out.trim();
}
/** The commits of the base branch and of all branches of the app, by name. */
export type Heads = Map<string, string>;
export async function headsOf(repo: string, base: string): Promise<Heads> {
  const lines = (await git(repo, 'for-each-ref', '--format=%(refname:lstrip=2)%09%(objectname)', ref(PREFIX), ref(base))).split('\n').filter(Boolean);
  const heads = new Map(lines.map((line) => line.split('\t') as [string, string]));
  // Before the first task no base is chosen: then it is what is checked out.
  const open = base === 'HEAD' ? await commitOf(repo, 'HEAD') : null;
  return open ? heads.set('HEAD', open) : heads;
}
/** How many commits each of two has that the other lacks. */
const apart = async (repo: string, one: string, other: string): Promise<[number, number]> =>
  one === other ? [0, 0] : remember([repo, 'apart', one, other], async () => (await git(repo, 'rev-list', '--left-right', '--count', `${one}...${other}`)).trim().split('\t').map(Number) as [number, number]);

/** What a merge would give, worked out without any folder. */
const mergeTrees = (repo: string, ours: string, theirs: string) =>
  remember([repo, 'merge', ours, theirs], async () => {
    const { code, out, err } = await ask(repo, ['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', ours, theirs]);
    if (code > 1) throw new Error(`git merge-tree: ${err.trim().slice(-300)} (Git 2.38 or newer is needed)`);
    const [tree = '', ...conflicts] = listOf(out);
    return { tree, conflicts };
  });
const commitTree = async (repo: string, tree: string, parents: string[], message: string) => (await change(repo, ['commit-tree', tree, ...parents.flatMap((parent) => ['-p', parent]), '-F', '-'], message)).trim();

/** Moves the collecting branch, if it still is where we think. */
async function moveIntegration(repo: string, to: string, from: string | undefined, why: string) {
  if (from)
    for (const entry of (await git(repo, 'worktree', 'list', '--porcelain', '-z')).split('\0\0')) {
      const lines = entry.split('\0');
      // Moving a branch under an open working copy would make every file there look changed.
      if (lines.includes(`branch ${ref(INTEGRATION)}`)) throw new Problem(409, `branch ${INTEGRATION} เปิดอยู่ใน ${lines.find((line) => line.startsWith('worktree '))?.slice(9)} สลับไป branch อื่นก่อน`);
    }
  await change(repo, ['update-ref', '-m', why, ref(INTEGRATION), to, from ?? '']);
  return to;
}
/** Brings the newest work of the base branch into the collecting branch, and gives its commit. */
export async function syncIntegration(repo: string, base: string): Promise<{ integration: string; heads: Heads }> {
  const heads = await headsOf(repo, base);
  const theirs = heads.get(base);
  const ours = heads.get(INTEGRATION);
  if (!theirs) throw new Problem(409, `ไม่พบ branch ${base} หรือยังไม่มี commit`);
  const at = (integration: string) => ({ integration, heads: new Map(heads).set(INTEGRATION, integration) });
  if (!ours) return at(await moveIntegration(repo, theirs, undefined, `start from ${base}`));
  const [own, missing] = await apart(repo, ours, theirs);
  if (!missing) return at(ours);
  if (!own) return at(await moveIntegration(repo, theirs, ours, `follow ${base}`));
  const { tree, conflicts } = await mergeTrees(repo, ours, theirs);
  if (conflicts.length) throw new Problem(409, `${base} กับ ${INTEGRATION} แก้ไฟล์เดียวกัน (${conflicts.join(', ')}) ให้ merge ${INTEGRATION} เข้า ${base} ใน repository ของคุณก่อน`);
  return at(await moveIntegration(repo, await commitTree(repo, tree, [ours, theirs], `Merge ${base} into ${INTEGRATION}`), ours, `merge ${base}`));
}
/** Approved commits that the base branch does not have. */
export async function approvedBeyond(repo: string, base: string) {
  const { code, out } = await ask(repo, ['log', '--no-merges', '--format=%h%x09%s', '-z', '--max-count=50', `${ref(base)}..${ref(INTEGRATION)}`, '--']);
  if (code || !out) return []; // One of the branches is not there, or nothing waits.
  // The work may have been brought over as other commits, such as a squash: then a merge would change nothing.
  const heads = await headsOf(repo, base);
  const [theirs, ours] = [heads.get(base)!, heads.get(INTEGRATION)!];
  const [merged, tree] = await Promise.all([mergeTrees(repo, theirs, ours), git(repo, 'rev-parse', `${theirs}^{tree}`)]);
  if (!merged.conflicts.length && merged.tree === tree.trim()) return [];
  return listOf(out).map((line) => {
    const [commit = '', ...subject] = line.trim().split('\t');
    return { commit, subject: subject.join('\t') };
  });
}

/** The folder of a task and its branch. */
export interface Workspace {
  branch: string;
  worktree: string;
}
const HOME = '.worktrees';
const homeOf = (repo: string) => repo + HOME;
export const folderOf = (repo: string, branch: string) => join(homeOf(repo), branch.slice(PREFIX.length));
/** Names that are free: a project may have been registered before, with branches left from then. */
export function freeNames(repo: string, heads: Heads, number: number, title: string): Workspace {
  const words = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
  for (let extra = 1; ; extra++) {
    const branch = PREFIX + [number, words, extra > 1 ? extra : ''].filter(Boolean).join('-');
    const worktree = folderOf(repo, branch);
    if (!heads.has(branch) && !existsSync(worktree)) return { branch, worktree };
  }
}
/** Whether two paths mean the same place: Windows has short and long names for one folder. */
async function isSame(one: string, other: string) {
  const [a = '', b = ''] = await Promise.all([one, other].map((path) => realpath(path).catch(() => path)));
  return !relative(a, b);
}
/**
 * For Git in the folder of a task. A file there says to which repository it belongs, and agents write in that folder:
 * a repository of their making could name programs, and Git would start them. So the real repository is asked instead.
 */
async function inside(worktree: string): Promise<Exclude<Where, string>> {
  const repo = dirname(worktree).slice(0, -HOME.length);
  const all = await remember([repo, 'folders'], async () => join(resolve(repo, (await git(repo, 'rev-parse', '--git-common-dir')).trim()), 'worktrees'));
  for (const name of new Set([basename(worktree), ...(await readdir(all).catch(() => []))])) {
    const says = await readFile(join(all, name, 'gitdir'), 'utf8').catch(() => '');
    if (says && (await isSame(dirname(resolve(all, name, says.trim())), worktree))) return { folder: worktree, gitDir: join(all, name) };
  }
  throw new Problem(409, `repository ไม่รู้จักโฟลเดอร์นี้ ย้ายหรือลบโฟลเดอร์แล้วลองใหม่: ${worktree}`);
}
/** Puts that file right for everybody else: the next agent, the tests and the editor of the user. */
async function leadBack(worktree: string) {
  const { gitDir } = await inside(worktree);
  const file = join(worktree, '.git');
  const says = (await lstat(file).then((it) => it.isFile(), () => false)) ? /^gitdir: (.+)\n?$/.exec(await readFile(file, 'utf8'))?.[1] : null;
  if (says && (await isSame(resolve(worktree, says), gitDir))) return true;
  await rm(file, { recursive: true, force: true });
  await writeFile(file, `gitdir: ${gitDir.replaceAll('\\', '/')}\n`);
  return false;
}
/** Makes the folder of a task, or finds it as it was left. `start` is where a new branch begins; without it the branch is there already. */
export async function openWorkspace(repo: string, { branch, worktree }: Workspace, start?: string) {
  if (existsSync(worktree) && (await readdir(worktree)).length) {
    await leadBack(worktree);
    if ((await stateOf(worktree)).branch !== branch) throw new Problem(409, `โฟลเดอร์ของงานนี้ไม่ได้อยู่บน branch ${branch} สลับกลับก่อน: ${worktree}`);
    return;
  }
  const add = (fresh?: string) => change(repo, ['worktree', 'add', '-q', ...(fresh ? ['--no-track', '-b', branch, worktree, fresh] : [worktree, branch])]);
  await add(start).catch(async () => {
    // Git may still remember a folder that somebody deleted. It finds that out after it has made the branch.
    await ask(repo, ['worktree', 'remove', '--force', worktree]);
    await add(start && !(await commitOf(repo, ref(branch))) ? start : undefined);
  });
}
/** Removes the folder of a task. Node deletes it: Git for Windows follows links out of the folder and empties what they point to. */
export async function closeWorkspace(repo: string, worktree: string) {
  if (dirname(worktree) !== homeOf(repo)) throw new Error(`Not a folder of a task: ${worktree}`);
  await rm(worktree, { recursive: true, force: true, maxRetries: 4, retryDelay: 250 });
  await ask(repo, ['worktree', 'remove', '--force', worktree]); // Only what Git remembers of it is left.
  await rmdir(homeOf(repo)).catch(() => {}); // Other tasks may be there.
}
export const deleteBranch = (repo: string, branch: string, head: string) => change(repo, ['update-ref', '-d', ref(branch), head]);

/** The branch and the commit that a folder is on, and changes that no commit holds. */
export async function stateOf(worktree: string) {
  const parts = listOf(await git(await inside(worktree), 'status', '--porcelain=v2', '--branch', '--ignore-submodules=dirty', '-z', ...OURS));
  const header = (name: string) => parts.find((line) => line.startsWith(`# branch.${name} `))?.slice(name.length + 10) ?? '';
  const unsaved: string[] = [];
  // How many words stand before the path, by the kind of the line.
  const words: Record<string, number> = { '1': 8, '2': 9, u: 10, '?': 1 };
  for (let i = 0; i < parts.length; i++) {
    const before = words[parts[i]![0]!];
    if (before) unsaved.push(parts[i]!.split(' ').slice(before).join(' '));
    if (parts[i]![0] === '2') i++; // A renamed file is followed by its old name.
  }
  return { branch: header('head'), head: header('oid'), unsaved };
}
/**
 * What somebody can leave in the folder of a task that leads out of it: links to other places, which Git for Windows
 * follows when it reads and when it writes, and repositories inside, whose settings name programs for Git to start.
 */
export async function strays(worktree: string): Promise<string[]> {
  const root = await realpath(worktree);
  const found: string[] = [];
  const isLink = (path: string) => lstat(join(root, path)).then((it) => it.isSymbolicLink(), () => false);
  const isOutside = async (path: string) => {
    const to = await realpath(join(root, path)).catch(() => '');
    return to !== root && !to.startsWith(root + sep);
  };
  const folders = new Set<string>();
  const listed = listOf(await git(await inside(worktree), 'ls-files', '--cached', '--others', '--exclude-standard', '--directory', '-z', ...OURS));
  for (const path of listed) for (let at = posix.dirname(path); at !== '.' && !folders.has(at); at = posix.dirname(at)) folders.add(at);
  await Promise.all([...folders].map(async (path) => (await isLink(path)) && (await isOutside(path)) && found.push(path)));
  // Git names a folder that is new, but not what is in it.
  async function look(path: string) {
    if (await isLink(path)) return void ((await isOutside(path)) && found.push(path));
    for (const entry of await readdir(join(root, path), { withFileTypes: true })) {
      if (entry.name === '.git') found.push(`${path}/.git`);
      else if (entry.isSymbolicLink() || (entry.isDirectory() && entry.name !== 'node_modules')) await look(`${path}/${entry.name}`);
    }
  }
  for (const path of listed) if (path.endsWith('/')) await look(path.slice(0, -1));
  return found;
}
/** Takes that out, and gives the names. What a link points to stays as it is. */
export async function tidy(worktree: string): Promise<string[]> {
  const found = await strays(worktree);
  for (const path of found) {
    const at = join(worktree, path);
    await ((await lstat(at)).isSymbolicLink() ? unlink(at) : rm(at, { recursive: true, force: true }));
  }
  if (!(await leadBack(worktree))) found.push('.git');
  return found;
}
/** Keeps everything that is in the folder as a commit. False when there is nothing new. */
export async function checkpoint(worktree: string, message: string): Promise<boolean> {
  const here = await inside(worktree);
  await change(here, ['add', '-A', ...OURS]);
  const { code, err } = await attempt(here, ['commit', '-q', '--no-verify', '-F', '-'], message);
  // Without anything to commit it says so among its results, not as an error.
  if (code === 1 && !err.trim()) return false;
  if (code) throw new Error(`git commit: ${err.trim().slice(-500)}`);
  return true;
}
/** Takes back what no commit holds. Ignored files stay. */
export async function discard(worktree: string) {
  await tidy(worktree); // First: Git would write through a link, and so out of the folder.
  const here = await inside(worktree);
  await change(here, ['reset', '-q', '--hard', 'HEAD']);
  for (const file of listOf(await git(here, 'ls-files', '--others', '--exclude-standard', '-z', ...OURS))) await rm(join(worktree, file), { force: true }).catch(() => {});
}

export interface Place {
  head: string;
  /** Where the task left the approved work. */
  base: string;
  behind: number;
  conflicts: string[];
}
/** Where a task stands towards the approved work. */
export async function placeOf(repo: string, heads: Heads, branch: string, base: string): Promise<Place | null> {
  const head = heads.get(branch);
  const target = heads.get(INTEGRATION) ?? heads.get(base);
  if (!head || !target) return null;
  const [ahead, behind] = await apart(repo, head, target);
  if (!behind) return { head, base: target, behind, conflicts: [] };
  if (!ahead) return { head, base: head, behind, conflicts: [] };
  const [from, { conflicts }] = await Promise.all([remember([repo, 'base', head, target], () => git(repo, 'merge-base', head, target)), mergeTrees(repo, head, target)]);
  return { head, base: from.trim(), behind, conflicts };
}

type Change = Omit<ChangedFile, 'flags'>;
async function readChanges(where: Where, range: string[]): Promise<Change[]> {
  const parts = (await git(where, 'diff', '--raw', '--numstat', '-M', '-z', '--no-ext-diff', '--ignore-submodules=dirty', ...range, '--')).split('\0');
  const files = new Map<string, Change>();
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!;
    if (part.startsWith(':')) {
      const kind = part.split(' ').at(-1)![0];
      const oldPath = kind === 'R' || kind === 'C' ? parts[++i]! : null;
      const path = parts[++i]!;
      files.set(path, { path, oldPath, change: kind === 'A' || kind === 'C' ? 'added' : kind === 'D' ? 'deleted' : kind === 'R' ? 'renamed' : 'changed', added: null, removed: null });
      continue;
    }
    const [added, removed, ...name] = part.split('\t');
    if (added === undefined || removed === undefined) continue;
    // A renamed file leaves its place empty and names the old and the new file after it. Binary files have no numbers.
    const file = files.get(name.join('\t') || parts[(i += 2)]!);
    if (file && added !== '-') Object.assign(file, { added: Number(added), removed: Number(removed) });
  }
  return [...files.values()];
}
/** Files that differ between two commits. */
export const changedFiles = (repo: string, from: string, to: string) => (from === to ? Promise.resolve([]) : remember([repo, 'files', from, to], () => readChanges(repo, [from, to])));
/** Files that differ between a commit and the folder as it is now. */
export async function changedSince(worktree: string, from: string): Promise<Change[]> {
  const here = await inside(worktree);
  const [files, fresh] = await Promise.all([readChanges(here, [from]), git(here, 'ls-files', '--others', '--exclude-standard', '-z', ...OURS)]);
  return [...files, ...listOf(fresh).map((path) => ({ path, oldPath: null, change: 'added' as const, added: null, removed: null }))];
}
const LARGE = 300_000;
const LARGE_ALL = 4_000_000;
/** The whole difference as text. Null when it is longer than that. */
export const textBetween = (repo: string, from: string, to: string, most: number) =>
  ask(repo, ['diff', '--no-color', '--no-ext-diff', '--no-textconv', '-M', from, to, '--'], { most: most * 4 }).then(({ code, out }) => (code || out.length > most ? null : out), () => null);
/** The same in a part per file, in the order of `changedFiles`. Null where it is too much to show. */
export async function patches(repo: string, from: string, to: string): Promise<(string | null)[] | null> {
  let total = 0;
  // Lines of a file always begin with a sign, so this can only be a heading.
  return (await textBetween(repo, from, to, 15_000_000))?.split(/^(?=diff --git )/m).filter(Boolean).map((part) => (part.length > LARGE || (total += part.length) > LARGE_ALL ? null : part)) ?? null;
}

/** Whether a merge is going on: Git keeps a file about it. */
const isMerging = async (worktree: string) => existsSync(join((await inside(worktree)).gitDir, 'MERGE_HEAD'));
const inConflict = async (worktree: string) => listOf(await git(await inside(worktree), 'diff', '--name-only', '--diff-filter=U', '-z'));
/** Brings approved work into a task when no file is in the way. */
export async function takeIn(worktree: string) {
  await change(await inside(worktree), ['merge', '-q', '--no-edit', '--no-verify', ref(INTEGRATION)]);
}
/** The same, but leaves the marks of a conflict in the files for an agent to settle. Gives those files. */
export async function takeInWithMarks(worktree: string): Promise<string[]> {
  await change(await inside(worktree), ['merge', '-q', '--no-commit', '--no-ff', '--no-verify', ref(INTEGRATION)]).catch(async (error: unknown) => {
    if (!(await isMerging(worktree))) throw error;
  });
  return inConflict(worktree);
}
/** Whether a merge that was begun can be finished. When marks are left, it is taken back as if it had never begun. */
export async function settleMerge(worktree: string, finished: boolean): Promise<{ left: string[] } | null> {
  if (!(await isMerging(worktree))) return null;
  const open = await inConflict(worktree);
  const left: string[] = [];
  for (const file of open) if (/^(<{7}|\|{7}|>{7})( |\r?$)/m.test(await readFile(join(worktree, file), 'utf8').catch(() => ''))) left.push(file);
  if (finished && !left.length) return { left };
  await discard(worktree);
  return { left: left.length ? left : open };
}
/** Puts reviewed work on the collecting branch as one commit. The work holds everything approved before, so its files are taken as they are. */
export async function approve(repo: string, base: string, branch: string, head: string, message: string): Promise<string> {
  const heads = await headsOf(repo, base);
  const target = heads.get(INTEGRATION);
  if (heads.get(branch) !== head) throw new Problem(409, 'งานเปลี่ยนไปหลังจากที่คุณเปิดดู ตรวจอีกครั้งก่อนอนุมัติ');
  if (!target || (await apart(repo, head, target))[1]) throw new Problem(409, 'มีงานอื่นถูกรวมไปก่อนแล้ว อัปเดตงานนี้ก่อนอนุมัติ');
  if (!(await changedFiles(repo, target, head)).length) throw new Problem(409, 'งานนี้ไม่มีการเปลี่ยนแปลงให้รวม');
  return moveIntegration(repo, await commitTree(repo, `${head}^{tree}`, [target], message), target, 'approved work');
}
