import type { AgentEvent } from '@adm/shared';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { claude } from '../src/agents/claude.ts';
import { codex, quotaFrom } from '../src/agents/codex.ts';
import { limitedUntil } from '../src/agents/service.ts';
import { type AgentAdapter, reasonOf } from '../src/agents/types.ts';

// Output of the real tools (Claude Code 2.1.358, Codex 0.180.0-alpha.5.1). Ids, folders and quota numbers are replaced.
const events = (adapter: AgentAdapter, name: string) =>
  readFileSync(new URL(`fixtures/${name}.jsonl`, import.meta.url), 'utf8').split('\n').filter(Boolean).flatMap((line) => adapter.parse(line));
const of = <K extends AgentEvent['kind']>(all: AgentEvent[], kind: K) => all.filter((event): event is Extract<AgentEvent, { kind: K }> => event.kind === kind);

test('Claude: a run that reads files', () => {
  const all = events(claude, 'claude-read');
  assert.equal(of(all, 'session')[0]?.model, 'claude-haiku-5-5');
  assert.deepEqual(of(all, 'tool').filter(({ state }) => state === 'started').map(({ name }) => name), ['Read', 'Read', 'StructuredOutput']);
  assert.deepEqual(of(all, 'quota')[0]?.windows.map(({ name, usedPercent }) => [name, usedPercent]), [['five_hour', 25], ['seven_day', 50]]);
  assert.equal(of(all, 'quota')[0]?.limitReached, false);
  assert.deepEqual(of(all, 'usage')[0]?.usage, { input: 6402, cached: 6080, output: 463 });
  assert.deepEqual(all.at(-1), { kind: 'end', ok: true });
});
test('Claude: a refused write is a failed tool call', () => {
  const failed = of(events(claude, 'claude-write'), 'tool').filter(({ state }) => state === 'failed');
  assert.equal(failed.length, 1);
  assert.match(failed[0]!.output!, /outside/);
});
test('Claude: an unknown model fails although the subtype says success', () => {
  const all = events(claude, 'claude-bad-model');
  const end = of(all, 'end')[0]!;
  assert.deepEqual([end.ok, end.reason], [false, 'MODEL']);
  assert.equal(of(all, 'text').length, 0);
});
test('Codex: commands, file changes and use', () => {
  const read = events(codex, 'codex-read');
  assert.equal(of(read, 'tool').filter(({ name, state }) => name === 'Shell' && state === 'done').length, 2);
  assert.deepEqual(of(read, 'usage')[0]?.usage, { input: 80272 - 75458, cached: 75458, output: 303 });
  assert.equal(of(read, 'text').at(-1)?.final, true);
  assert.match(of(events(codex, 'codex-write'), 'tool')[0]!.detail, /^update .*math\.js$/);
});
test('Codex: ended normally without doing anything', () => {
  const all = events(codex, 'codex-did-nothing');
  assert.equal(of(all, 'tool').length, 0);
  assert.equal(of(all, 'end')[0]?.ok, true);
});
test('Codex: failures and quota', () => {
  const [end] = codex.parse('{"type":"turn.failed","error":{"message":"You\'ve hit your usage limit. Try again at 3 PM."}}');
  assert.deepEqual(end?.kind === 'end' && [end.ok, end.reason], [false, 'USAGE_LIMIT']);
  const quota = quotaFrom({ rateLimits: { primary: { usedPercent: 40, windowDurationMins: 300, resetsAt: 1800000000 }, secondary: null, rateLimitReachedType: null } });
  assert.deepEqual(quota, { limitReached: false, windows: [{ name: 'five_hour', minutes: 300, usedPercent: 40, resetsAt: new Date(1800000000_000).toISOString() }] });
  assert.equal(quotaFrom(null), null);
});
test('Lines that are not understood give nothing', () => {
  for (const adapter of [claude, codex]) for (const line of ['', 'WARNING: hello', 'null', '[]', '{"type":"new_thing"}']) assert.deepEqual(adapter.parse(line), []);
});
test('Commands never carry the prompt or wide permissions as arguments', () => {
  const task = { model: 'm', effort: 'low', prompt: '--dangerously-skip-permissions' };
  for (const adapter of [claude, codex]) {
    const [read, work] = [adapter.readCommand('x', task), adapter.workCommand('x', task)];
    for (const { args, stdin } of [read, work]) {
      assert.ok(!args.some((arg) => /dangerous|bypass|full-access/.test(arg)));
      assert.ok(stdin.startsWith(task.prompt));
    }
    assert.ok(!read.args.some((arg) => /workspace-write|acceptEdits|Edit,Write/.test(arg)));
  }
  assert.doesNotMatch(claude.readCommand('x', { ...task, prompt: '/init: what does it do?' }).stdin, /^\//);
});
test('Reasons of a failure', () => {
  assert.equal(reasonOf("You've hit your weekly limit"), 'USAGE_LIMIT');
  assert.equal(reasonOf('Not logged in · Please run /login'), 'AUTH');
  assert.equal(reasonOf('Overloaded', 529), 'TEMPORARY');
  assert.equal(reasonOf('something odd'), 'OTHER');
});
test('A limit holds until the full window resets', () => {
  const window = (usedPercent: number, resetsAt: string) => ({ name: 'other' as const, minutes: null, usedPercent, resetsAt });
  assert.equal(limitedUntil([window(40, '2026-01-01'), window(100, '2026-01-05')]), '2026-01-05');
  assert.equal(limitedUntil([]), null);
});
