import assert from 'node:assert/strict';
import { test } from 'node:test';
import { agentEnv } from '../src/processes.ts';
import { redact, redactAll } from '../src/redact.ts';

test('Secrets are taken out', () => {
  // Made up for this test, in the shape of real ones.
  const secrets = ['sk-ant-abcdefghijklmnop1234', `ghp_${'a1'.repeat(15)}`, 'hunter2hunter2', 'pa55word!'];
  const text = `key ${secrets[0]} token ${secrets[1]}\nDB_PASSWORD=${secrets[2]}\npostgres://me:${secrets[3]}@db/x\n{"apiKey": "${secrets[2]}"}`;
  const clean = redact(text);
  for (const secret of secrets) assert.ok(!clean.includes(secret), clean);
  assert.match(clean, /DB_PASSWORD=\[secret\]/);
});
test('Ordinary text stays', () => {
  for (const text of ['const add = (a, b) => a + b;', 'input tokens: 1234567', 'D:\\work\\app\\src\\auth.ts', 'https://example.com/a?b=c']) assert.equal(redact(text), text);
  assert.deepEqual(redactAll({ a: ['x'], n: 1, z: null }), { a: ['x'], n: 1, z: null });
});
test('Agents get no API key', () => {
  assert.deepEqual(agentEnv({ Path: 'p', ANTHROPIC_API_KEY: 'x', OPENAI_API_KEY: 'x', CODEX_API_KEY: 'x', ANTHROPIC_BASE_URL: 'x', CLAUDECODE: '1' }), { Path: 'p' });
});
