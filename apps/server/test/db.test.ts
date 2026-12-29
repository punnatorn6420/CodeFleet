import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { MIGRATIONS, openDatabase } from '../src/db.ts';

test('A database of the first version keeps its projects, runs and events', () => {
  const folder = mkdtempSync(join(tmpdir(), 'adm-db-'));
  const file = join(folder, 'manager.db');
  const old = new DatabaseSync(file);
  old.exec(`${MIGRATIONS[0]} PRAGMA user_version = 1;
    INSERT INTO projects VALUES ('p', 'Name', '', 'C:/x', '2026-01-01');
    INSERT INTO runs (id, projectId, provider, model, prompt, status, toolCalls, createdAt, startedAt) VALUES ('r', 'p', 'claude', 'sonnet', 'Hello', 'FINISHED', 3, '2026-01-02', '2026-01-03');
    INSERT INTO runEvents VALUES ('r', 1, '2026-01-03', '{}'), ('r', 2, '2026-01-04', '{}');`);
  old.close();
  for (let time = 0; time < 2; time++) {
    const db = openDatabase(file);
    const one = (sql: string) => ({ ...(db.prepare(sql).get() as object) });
    assert.deepEqual(one('SELECT kind, taskId, provider, prompt, toolCalls, pidAt FROM runs'), { kind: 'ask', taskId: null, provider: 'claude', prompt: 'Hello', toolCalls: 3, pidAt: '2026-01-03' });
    assert.deepEqual(one('SELECT count(*) AS n FROM runEvents'), { n: 2 });
    assert.deepEqual(one('SELECT baseBranch, autoCheck FROM projects'), { baseBranch: null, autoCheck: 0 });
    db.close();
  }
  const before = new DatabaseSync(`${file}.v1`, { readOnly: true });
  assert.equal((before.prepare('SELECT prompt FROM runs').get() as { prompt: string }).prompt, 'Hello');
  before.close();
  // Rows still leave together with what they belong to.
  const db = openDatabase(file);
  db.exec("DELETE FROM projects WHERE id = 'p'");
  assert.equal((db.prepare('SELECT count(*) AS n FROM runEvents').get() as { n: number }).n, 0);
  db.close();
  rmSync(folder, { recursive: true, force: true });
});
