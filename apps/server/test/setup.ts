import type { AgentEvent, Provider, Settings } from '@adm/shared';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAgents } from '../src/agents/service.ts';
import type { AgentAdapter } from '../src/agents/types.ts';
import { keeper, openDatabase } from '../src/db.ts';
import { createProjects } from '../src/projects.ts';
import { createRuns, type Runs } from '../src/runs.ts';

const script = fileURLToPath(new URL('fixtures/fake-agent.mjs', import.meta.url));
export const fake = (provider: Provider): AgentAdapter => ({
  provider,
  find: async () => process.execPath,
  probe: async () => ({ version: '0', signedIn: true, plan: 'test', quota: null, problem: null, models: [{ provider, model: 'fake', label: 'Fake', efforts: ['low'], isDefault: true, source: 'config', note: null }] }),
  readCommand: (exe, { prompt }) => ({ exe, args: [script], stdin: prompt }),
  parse: (line) => [JSON.parse(line) as AgentEvent],
});
export function tempRepo() {
  const path = mkdtempSync(join(tmpdir(), 'adm-test-'));
  const git = (...args: string[]) => execFileSync('git', ['-C', path, '-c', 'user.name=t', '-c', 'user.email=t@localhost', ...args], { stdio: 'pipe' });
  git('init', '-q', '-b', 'main');
  writeFileSync(join(path, 'README.md'), '# Test\n');
  writeFileSync(join(path, 'package.json'), '{"dependencies":{"react":"1"}}');
  git('add', '-A');
  git('commit', '-qm', 'first');
  return { path, remove: () => rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) };
}
export async function world(settings: Settings = { maxConcurrent: 1, timeoutMinutes: 1 }) {
  const db = openDatabase(':memory:');
  const keep = keeper(db);
  const adapters = { claude: fake('claude'), codex: fake('codex') };
  const projects = createProjects(db);
  const agents = createAgents(keep, adapters, (provider) => runs.isBusy(provider));
  const runs: Runs = createRuns({ db, projects, agents, adapters, settings: () => settings });
  await Promise.all([agents.refresh('claude'), agents.refresh('codex')]);
  const repo = tempRepo();
  const project = await projects.add({ path: repo.path, description: '' });
  const start = (prompt: string, provider: Provider = 'claude') => runs.create({ projectId: project.id, provider, model: 'fake', effort: null, prompt });
  /** Waits for something to become true. */
  const until = async <T>(look: () => T | undefined | false | null | ''): Promise<T> => {
    for (let i = 0; i < 200; i++) {
      const found = look();
      if (found) return found;
      await new Promise((next) => setTimeout(next, 50));
    }
    throw new Error('Waited too long');
  };
  return { db, keep, agents, projects, runs, repo, project, start, until, ended: (id: string) => until(() => runs.get(id).endedAt && runs.get(id)), close: async () => (await runs.close(), repo.remove()) };
}
export const alive = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};
