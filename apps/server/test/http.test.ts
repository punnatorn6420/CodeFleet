import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { createApp } from '../src/http.ts';
import { world } from './setup.ts';

let w: Awaited<ReturnType<typeof world>>;
let app: Awaited<ReturnType<typeof createApp>>;
const good = { host: '127.0.0.1:4700', origin: 'http://127.0.0.1:4700', cookie: 'adm_session=test-key' };
before(async () => {
  w = await world();
  app = await createApp(w, { key: 'test-key', hosts: ['127.0.0.1:4700'], origins: ['http://127.0.0.1:4700'] });
});
after(async () => (await app.close(), await w.close()));
const call = (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: object, headers: Record<string, string> = good) => app.inject({ method, url, headers, ...(payload ? { payload } : {}) });

test('Only the signed-in page of this app gets in', async () => {
  assert.equal((await call('GET', '/api/projects')).statusCode, 200);
  assert.equal((await call('GET', '/api/projects', undefined, { host: good.host })).statusCode, 401);
  assert.equal((await call('GET', '/api/projects', undefined, { ...good, cookie: 'adm_session=wrong' })).statusCode, 401);
  assert.equal((await call('GET', '/api/projects', undefined, { ...good, host: 'evil.example:4700' })).statusCode, 403);
  assert.equal((await call('GET', '/api/projects', undefined, { ...good, origin: 'http://evil.example' })).statusCode, 403);
  assert.equal((await call('POST', '/api/projects', {}, { host: good.host, cookie: good.cookie })).statusCode, 403);
});
test('The link of the terminal gives the cookie', async () => {
  const answer = await call('GET', '/auth?key=test-key', undefined, { host: good.host });
  assert.equal(answer.statusCode, 302);
  assert.match(String(answer.headers['set-cookie']), /HttpOnly; SameSite=Strict/);
  assert.equal((await call('GET', '/auth?key=no', undefined, { host: good.host })).statusCode, 401);
});
test('Projects: only the root of a local repository, once', async () => {
  const [project] = (await call('GET', '/api/projects')).json();
  assert.deepEqual([project.git.branch, project.git.changedFiles, project.stack, project.instructions], ['main', 0, ['React'], ['README.md']]);
  const inside = join(w.repo.path, 'inside');
  mkdirSync(inside);
  for (const [path, status] of [[w.repo.path, 409], [inside, 400], [tmpdir(), 400], ['relative/path', 400], ['\\\\server\\share', 400], ['D:\\no\\such\\folder', 400]] as const)
    assert.equal((await call('POST', '/api/projects', { path })).statusCode, status, path);
});
test('Runs: checked input, then a result', async () => {
  const input = { projectId: w.project.id, provider: 'claude', model: 'fake', prompt: 'do it' };
  assert.equal((await call('POST', '/api/runs', { ...input, model: '--dangerously-skip-permissions' })).statusCode, 400);
  assert.equal((await call('POST', '/api/runs', { ...input, provider: 'other' })).statusCode, 400);
  const made = await call('POST', '/api/runs', input);
  assert.equal(made.statusCode, 201);
  await w.ended(made.json().id);
  assert.equal((await call('GET', `/api/runs/${made.json().id}`)).json().status, 'FINISHED');
  assert.equal((await call('GET', '/api/runs/none')).statusCode, 404);
});
test('Settings and models are kept', async () => {
  assert.equal((await call('PUT', '/api/settings', { maxConcurrent: 99, timeoutMinutes: 5 })).statusCode, 400);
  assert.deepEqual((await call('PUT', '/api/settings', { maxConcurrent: 2, timeoutMinutes: 5 })).json(), { maxConcurrent: 2, timeoutMinutes: 5 });
  assert.equal((await call('PUT', '/api/models', { provider: 'claude', model: 'fake', enabled: false })).json().models[0].enabled, false);
  assert.equal((await call('POST', '/api/runs', { projectId: w.project.id, provider: 'claude', model: 'fake', prompt: 'x' })).statusCode, 400);
});
