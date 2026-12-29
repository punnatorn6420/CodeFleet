// The way to Git. Repositories and what agents write in them are not trusted: nothing they name is started.
import type { GitInfo } from '@adm/shared';
import { execFile } from 'node:child_process';

export interface Answer {
  code: number;
  out: string;
  err: string;
}
/** A folder to work in, and where Git keeps what belongs to it when the folder itself is not to be asked. */
export type Where = string | { folder: string; gitDir: string };

// Started from a hook, these would lead every command to the repository of that hook.
for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY', 'GIT_PREFIX']) delete process.env[name];
const SAFE = ['--no-optional-locks', '-c', 'core.fsmonitor=false', '-c', 'core.quotepath=false', '-c', 'core.longpaths=true'];
/** Hooks may be files of the repository that an agent has just changed. Signing would ask for a password. */
const QUIET = ['-c', 'core.hooksPath=/dev/null', '-c', 'user.useConfigOnly=true', '-c', 'commit.gpgSign=false', '-c', 'gc.auto=0', '-c', 'maintenance.auto=false', '-c', 'merge.conflictStyle=diff3'];

/** Runs Git and gives its exit code: for some commands 1 is an answer. */
export function ask(where: Where, args: string[], { input = '', env = {}, most = 20_000_000 }: { input?: string; env?: Record<string, string>; most?: number } = {}) {
  const at = typeof where === 'string' ? ['-C', where] : ['-C', where.folder, `--git-dir=${where.gitDir}`, `--work-tree=${where.folder}`];
  return new Promise<Answer>((done, fail) => {
    const child = execFile('git', [...SAFE, ...at, ...args], { windowsHide: true, timeout: 120_000, maxBuffer: most, env: { ...process.env, ...env, GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true', LC_ALL: 'C' } }, (error, out, err) => {
      if (error && typeof error.code !== 'number') fail(new Error(`git ${args[0]}: ${error.message.slice(0, 500)}`));
      else done({ code: Number(error?.code ?? 0), out, err });
    });
    child.stdin?.on('error', () => {});
    child.stdin?.end(input);
  });
}
/** Reads: gives what Git prints, or fails. */
export async function git(where: Where, ...args: string[]) {
  const { code, out, err } = await ask(where, args);
  if (code) throw new Error(`git ${args[0]}: ${err.trim().slice(-500) || `exit code ${code}`}`);
  return out;
}
/** Changes something, and gives the exit code. Commits carry the identity of the repository; without one, a neutral one instead of the name of the computer. */
export async function attempt(where: Where, args: string[], input = '') {
  const answer = await ask(where, [...QUIET, ...args], { input });
  if (answer.code !== 128 || !/tell me who you are|ident/i.test(answer.err)) return answer;
  const name = 'Coding agent';
  const email = 'agent@localhost';
  return ask(where, [...QUIET, ...args], { input, env: { GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email } });
}
/** Changes something, or fails. */
export async function change(where: Where, args: string[], input?: string) {
  const { code, out, err } = await attempt(where, args, input);
  if (code) throw new Error(`git ${args[0]}: ${(err.trim() || out.trim()).slice(-500) || `exit code ${code}`}`);
  return out;
}
export const listOf = (out: string) => out.split('\0').filter(Boolean);
export const topLevel = (path: string) => git(path, 'rev-parse', '--show-toplevel').then((out) => out.trim(), () => null);

export async function gitInfo(path: string): Promise<GitInfo> {
  const [status, last] = await Promise.all([
    git(path, 'status', '--porcelain=v2', '--branch'),
    git(path, 'log', '-1', '--format=%h%x00%s').catch(() => ''), // no commit yet
  ]);
  const lines = status.split('\n').filter(Boolean);
  const branch = lines.find((line) => line.startsWith('# branch.head '))?.slice(14) ?? null;
  const [head, headSubject] = last.trim().split('\0');
  return { branch: branch === '(detached)' ? null : branch, head: head || null, headSubject: headSubject || null, changedFiles: lines.filter((line) => !line.startsWith('#')).length };
}
