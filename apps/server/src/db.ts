import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// Each entry brings a database one version further. Never change an entry that has been used: add one.
const MIGRATIONS = [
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
];

export function openDatabase(file: string) {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;');
  const { user_version: version } = db.prepare('PRAGMA user_version').get() as { user_version: number };
  for (let next = version; next < MIGRATIONS.length; next++) db.exec(`BEGIN; ${MIGRATIONS[next]} PRAGMA user_version = ${next + 1}; COMMIT;`);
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
