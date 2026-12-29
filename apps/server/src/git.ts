// Reads repositories. Nothing here changes one.
import type { GitInfo } from '@adm/shared';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);
/** A repository can name programs in its own settings (`core.fsmonitor`): they are not started. */
export const git = async (cwd: string, ...args: string[]) =>
  (await exec('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', '-c', 'core.quotepath=false', '-C', cwd, ...args], { windowsHide: true, timeout: 20_000, maxBuffer: 20_000_000 })).stdout;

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
