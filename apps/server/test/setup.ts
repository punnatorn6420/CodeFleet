import type { AgentEvent, NewTaskInput, Project, Provider, Settings, StartInput } from '@adm/shared';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAgents } from '../src/agents/service.ts';
import type { AgentAdapter } from '../src/agents/types.ts';
import { keeper, openDatabase } from '../src/db.ts';
import { createProjects } from '../src/projects.ts';
import { createRuns, type Runs } from '../src/runs.ts';
import { createTasks } from '../src/tasks.ts';

const script = fileURLToPath(new URL('fixtures/fake-agent.mjs', import.meta.url));
export const fake = (provider: Provider): AgentAdapter => ({
  provider,
  find: async () => process.execPath,
  probe: async () => ({ version: '0', signedIn: true, plan: 'test', quota: null, problem: null, models: [{ provider, model: 'fake', label: 'Fake', efforts: ['low'], isDefault: true, source: 'config', note: null }] }),
  readCommand: (exe, { prompt }) => ({ exe, args: [script], stdin: prompt }),
  workCommand: (exe, { prompt }) => ({ exe, args: [script, 'work'], stdin: prompt }),
  hint: null,
  wantsContents: provider === 'codex',
  ownRules: provider === 'codex' ? 'AGENTS.md' : null,
  parse: (line) => [JSON.parse(line) as AgentEvent],
});
export function tempRepo() {
  const path = mkdtempSync(join(tmpdir(), 'adm-test-'));
  const git = (...args: string[]) => execFileSync('git', ['-C', path, ...args], { stdio: 'pipe', encoding: 'utf8' }).trim();
  const write = (files: Record<string, string>) => Object.entries(files).forEach(([name, text]) => (mkdirSync(dirname(join(path, name)), { recursive: true }), writeFileSync(join(path, name), text)));
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Owner');
  git('config', 'user.email', 'owner@localhost');
  write({ 'README.md': '# Test\n', 'package.json': '{"dependencies":{"react":"1"}}', 'shared.txt': 'one\ntwo\nthree\n' });
  git('add', '-A');
  git('commit', '-qm', 'first');
  const remove = () => [path, `${path}.worktrees`].forEach((folder) => rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  /** A commit of the owner on the branch that is open. */
  const commit = (files: Record<string, string>, message = 'by hand') => (write(files), git('add', '-A'), git('commit', '-qm', message), git('rev-parse', 'HEAD'));
  return { path, git, write, commit, remove };
}
export async function world(settings: Settings = { maxConcurrent: 1, timeoutMinutes: 1 }) {
  const db = openDatabase(':memory:');
  const keep = keeper(db);
  const adapters = { claude: fake('claude'), codex: fake('codex') };
  const projects = createProjects(db);
  const agents = createAgents(keep, adapters, (provider) => runs.isBusy(provider));
  const runs: Runs = createRuns({ db, projects, agents, adapters, settings: () => settings });
  const tasks = createTasks({ db, projects, runs, agents, adapters });
  await Promise.all([agents.refresh('claude'), agents.refresh('codex')]);
  const repo = tempRepo();
  const project = await projects.add({ path: repo.path, description: '' });
  const start = (prompt: string, provider: Provider = 'claude') => runs.ask({ projectId: project.id, provider, model: 'fake', effort: null, prompt });
  /** Waits for something to become true. */
  const until = async <T>(look: () => T | undefined | false | null | ''): Promise<T> => {
    for (let i = 0; i < 400; i++) {
      const found = look();
      if (found) return found;
      await new Promise((next) => setTimeout(next, 25));
    }
    throw new Error('Waited too long');
  };
  const task = (description: string, more: Partial<NewTaskInput> = {}) =>
    tasks.create({ projectId: project.id, title: 'A small change', description, acceptance: '', files: [], priority: 'NORMAL', provider: 'claude', model: 'fake', effort: null, ...more }).id;
  const work = (id: string, more: Partial<StartInput> = {}) => tasks.start(id, { provider: 'claude', model: 'fake', effort: null, note: '', resolve: false, ...more });
  /** The task, once nobody works on it any more. */
  const rested = (id: string) => until(() => !runs.isAtWork(id) && tasks.get(id).status !== 'RUNNING' && tasks.get(id));
  return {
    db, keep, agents, projects, runs, tasks, repo, project, start, until, task, work, rested,
    ended: (id: string) => until(() => runs.get(id).endedAt && runs.get(id)),
    /** Gives a task to an agent and waits for the end. */
    done: async (id: string, more: Partial<StartInput> = {}) => (await work(id, more), rested(id)),
    /** Approves what is there now, as a reviewer who has just looked at it. */
    approve: async (id: string, unchecked = false) => tasks.approve(id, { head: (await tasks.view(id)).work!.head, unchecked }),
    settings: (more: Partial<Project>) => projects.edit(project.id, { ...projects.get(project.id), ...more }),
    close: async () => (await runs.close(), repo.remove()),
  };
}
/** A text file, whatever Git makes of the ends of its lines. */
export const read = (folder: string, name: string) => readFileSync(join(folder, name), 'utf8').replaceAll('\r\n', '\n');
export const alive = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};
