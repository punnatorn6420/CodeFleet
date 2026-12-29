import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { claude } from './agents/claude.ts';
import { codex } from './agents/codex.ts';
import { createAgents } from './agents/service.ts';
import { keeper, openDatabase } from './db.ts';
import { createApp, readSettings } from './http.ts';
import { createProjects } from './projects.ts';
import { createRuns, type Runs } from './runs.ts';
import { createTasks } from './tasks.ts';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const data = process.env.ADM_DATA_DIR ?? join(root, '.data');
const port = Number(process.env.ADM_PORT ?? 4700);
/** Only while developing: the address of Vite, which passes requests on to here. */
const webPort = process.env.ADM_WEB_PORT;

mkdirSync(data, { recursive: true });
const keyFile = join(data, 'session-key');
if (!existsSync(keyFile)) writeFileSync(keyFile, randomBytes(32).toString('base64url'), { mode: 0o600 });
const key = readFileSync(keyFile, 'utf8').trim();

const db = openDatabase(join(data, 'manager.db'));
const keep = keeper(db);
const projects = createProjects(db);
const adapters = { claude, codex };
const agents = createAgents(keep, adapters, (provider) => runs.isBusy(provider));
const runs: Runs = createRuns({ db, projects, agents, adapters, settings: () => readSettings(keep) });
const tasks = createTasks({ db, projects, runs, agents, adapters });

const names = (of: string | number) => [`127.0.0.1:${of}`, `localhost:${of}`];
const app = await createApp({ projects, runs, tasks, agents, keep }, {
  key, hosts: names(port), origins: [...names(port), ...(webPort ? names(webPort) : [])].map((host) => `http://${host}`), webRoot: join(root, 'apps/web/dist'),
});
// Listening first makes sure that no other server uses this database while old runs are cleaned up.
await app.listen({ port, host: '127.0.0.1' }).catch((error: NodeJS.ErrnoException) => {
  console.error(error.code === 'EADDRINUSE' ? `Port ${port} is in use. Is the manager running already?` : error.message);
  process.exit(1);
});
const interrupted = await runs.recover();
await tasks.recover();
if (interrupted) console.log(`${interrupted} unfinished run(s) of last time are marked as interrupted.`);
console.log(`\n  AI Development Manager\n  http://127.0.0.1:${webPort ?? port}/auth?key=${key}\n`);
for (const agent of agents.list()) void agents.refresh(agent.provider);
// A limit may have been reset while runs were waiting.
setInterval(() => runs.pump(), 60_000).unref();

let leaving = false;
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK'] as const)
  process.on(signal, async () => {
    if (leaving) return;
    leaving = true;
    await runs.close();
    await app.close();
    db.close();
    process.exit(0);
  });
