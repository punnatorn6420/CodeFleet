import { existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// Each entry brings a database one version further. Never change an entry that has been used: add one.
export const MIGRATIONS = [
  `CREATE TABLE projects (
     id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL, path TEXT NOT NULL UNIQUE COLLATE NOCASE, createdAt TEXT NOT NULL
   ) STRICT;
   CREATE TABLE runs (
     id TEXT PRIMARY KEY, projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
     provider TEXT NOT NULL, model TEXT NOT NULL, effort TEXT, prompt TEXT NOT NULL,
     status TEXT NOT NULL, reason TEXT, message TEXT, result TEXT, sessionId TEXT, usage TEXT, estimatedApiUsd REAL,
     toolCalls INTEGER NOT NULL DEFAULT 0, pid INTEGER, createdAt TEXT NOT NULL, startedAt TEXT, endedAt TEXT
   ) STRICT;
   CREATE INDEX runsByProject ON runs (projectId, createdAt);
   CREATE INDEX runsByStatus ON runs (status);
   CREATE TABLE runEvents (
     runId TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE, seq INTEGER NOT NULL, at TEXT NOT NULL, event TEXT NOT NULL,
     PRIMARY KEY (runId, seq)
   ) STRICT, WITHOUT ROWID;
   CREATE TABLE keep (name TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;`,
  `ALTER TABLE projects ADD COLUMN baseBranch TEXT;
   ALTER TABLE projects ADD COLUMN setupCommand TEXT NOT NULL DEFAULT '';
   ALTER TABLE projects ADD COLUMN checkCommand TEXT NOT NULL DEFAULT '';
   ALTER TABLE projects ADD COLUMN autoCheck INTEGER NOT NULL DEFAULT 0;
   CREATE TABLE tasks (
     id TEXT PRIMARY KEY, projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, number INTEGER NOT NULL,
     title TEXT NOT NULL, description TEXT NOT NULL, acceptance TEXT NOT NULL, files TEXT NOT NULL, priority TEXT NOT NULL,
     provider TEXT NOT NULL, model TEXT NOT NULL, effort TEXT, status TEXT NOT NULL, problem TEXT,
     branch TEXT, worktree TEXT, mergedCommit TEXT, setupKey TEXT, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL,
     UNIQUE (projectId, number)
   ) STRICT;
   CREATE TABLE taskLog (
     taskId TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE, seq INTEGER NOT NULL, at TEXT NOT NULL, deed TEXT NOT NULL,
     text TEXT, runId TEXT, "commit" TEXT, PRIMARY KEY (taskId, seq)
   ) STRICT, WITHOUT ROWID;
   CREATE TABLE newRuns (
     id TEXT PRIMARY KEY, projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, taskId TEXT REFERENCES tasks(id) ON DELETE CASCADE,
     kind TEXT NOT NULL, provider TEXT, model TEXT, effort TEXT, prompt TEXT NOT NULL, "commit" TEXT,
     status TEXT NOT NULL, reason TEXT, message TEXT, result TEXT, sessionId TEXT, usage TEXT, estimatedApiUsd REAL,
     toolCalls INTEGER NOT NULL DEFAULT 0, pid INTEGER, pidAt TEXT, createdAt TEXT NOT NULL, startedAt TEXT, endedAt TEXT
   ) STRICT;
   INSERT INTO newRuns (id, projectId, kind, provider, model, effort, prompt, status, reason, message, result, sessionId, usage, estimatedApiUsd, toolCalls, pid, pidAt, createdAt, startedAt, endedAt)
     SELECT id, projectId, 'ask', provider, model, effort, prompt, status, reason, message, result, sessionId, usage, estimatedApiUsd, toolCalls, pid, startedAt, createdAt, startedAt, endedAt FROM runs;
   DROP TABLE runs;
   ALTER TABLE newRuns RENAME TO runs;
   CREATE INDEX runsByProject ON runs (projectId, createdAt);
   CREATE INDEX runsByStatus ON runs (status);
   CREATE INDEX runsByTask ON runs (taskId, createdAt);`,
];

export function openDatabase(file: string) {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  // Off while tables are replaced: dropping the old one would take the rows that point to it along.
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = OFF; PRAGMA busy_timeout = 3000;');
  const { user_version: version } = db.prepare('PRAGMA user_version').get() as { user_version: number };
  // A step cannot be taken back: the database is kept as it was, next to the new one.
  if (version && version < MIGRATIONS.length && !existsSync(`${file}.v${version}`)) db.prepare('VACUUM INTO ?').run(`${file}.v${version}`);
  for (let next = version; next < MIGRATIONS.length; next++) db.exec(`BEGIN; ${MIGRATIONS[next]} PRAGMA user_version = ${next + 1}; COMMIT;`);
  if (db.prepare('PRAGMA foreign_key_check').all().length) throw new Error('The database has rows that point to nothing.');
  db.exec('PRAGMA foreign_keys = ON');
  return db;
}
export type Database = DatabaseSync;

/** Small values that belong to no table: settings and what is known about the agents. */
export const keeper = (db: Database) => ({
  get<T>(name: string, otherwise: T): T {
    const row = db.prepare('SELECT value FROM keep WHERE name = ?').get(name) as { value: string } | undefined;
    return row ? (JSON.parse(row.value) as T) : otherwise;
  },
  set(name: string, value: unknown) {
    db.prepare('INSERT INTO keep (name, value) VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value').run(name, JSON.stringify(value));
  },
});
export type Keeper = ReturnType<typeof keeper>;
