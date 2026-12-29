// Starts, follows, stops and remembers runs.
import { type AgentEvent, type FailReason, isActive, type Provider, type Run, type RunEvent, type RunStatus, type Settings } from '@adm/shared';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { Agents } from './agents/service.ts';
import { type AgentAdapter, reasonOf } from './agents/types.ts';
import type { Database } from './db.ts';
import { topLevel } from './git.ts';
import { Problem } from './problem.ts';
import { killTree, processInfo, runLines } from './processes.ts';
import type { Projects } from './projects.ts';
import { redact, redactAll } from './redact.ts';

type Row = Omit<Run, 'usage'> & { usage: string | null; pid: number | null };
const toRun = ({ usage, pid: _pid, ...row }: Row): Run => ({ ...row, usage: usage ? JSON.parse(usage) : null });
/** Why we ended a run ourselves. */
type Stop = Extract<RunStatus, 'CANCELLED' | 'TIMED_OUT' | 'INTERRUPTED'>;

export function createRuns(deps: { db: Database; projects: Projects; agents: Agents; adapters: Record<Provider, AgentAdapter>; settings: () => Settings }) {
  const { db, projects, agents, adapters, settings } = deps;
  const bus = new EventEmitter<{ run: [Run]; event: [string, RunEvent] }>().setMaxListeners(100);
  const live = new Map<string, { pid?: number; stop?: Stop; done: Promise<void> }>();
  let closing = false;

  const row = (id: string) => {
    const found = db.prepare('SELECT * FROM runs WHERE id = ?').get(id) as unknown as Row | undefined;
    if (!found) throw new Problem(404, 'ไม่พบการรันนี้');
    return found;
  };
  const get = (id: string) => toRun(row(id));
  function update(id: string, news: Partial<Row>) {
    const names = Object.keys(news) as (keyof Row)[];
    db.prepare(`UPDATE runs SET ${names.map((name) => `${name} = ?`).join(', ')} WHERE id = ?`).run(...names.map((name) => news[name] ?? null), id);
    bus.emit('run', get(id));
  }
  const nextSeq = db.prepare('SELECT coalesce(max(seq), 0) + 1 AS seq FROM runEvents WHERE runId = ?');
  const insert = db.prepare('INSERT INTO runEvents (runId, seq, at, event) VALUES (?, ?, ?, ?)');
  function record(id: string, event: AgentEvent) {
    const item: RunEvent = { seq: (nextSeq.get(id) as { seq: number }).seq, at: new Date().toISOString(), event: redactAll(event) };
    insert.run(id, item.seq, item.at, JSON.stringify(item.event));
    bus.emit('event', id, item);
  }

  /** Starts what waits, oldest first, as far as the settings allow. */
  function pump() {
    if (closing) return;
    const waiting = db.prepare("SELECT * FROM runs WHERE status = 'QUEUED' ORDER BY createdAt, rowid").all() as unknown as Row[];
    for (const next of waiting) {
      if (live.size >= settings().maxConcurrent) return;
      if (live.has(next.id) || !agents.accepts(next.provider)) continue;
      const entry: { pid?: number; stop?: Stop; done: Promise<void> } = { done: Promise.resolve() };
      live.set(next.id, entry);
      entry.done = execute(toRun(next), entry)
        .catch((error: Error) => update(next.id, { status: 'FAILED', reason: 'OTHER', message: redact(error.message), endedAt: new Date().toISOString(), pid: null }))
        .finally(() => (live.delete(next.id), pump()));
    }
  }

  async function execute(run: Run, entry: { pid?: number; stop?: Stop }) {
    update(run.id, { status: 'RUNNING', startedAt: new Date().toISOString() });
    const finish = (status: RunStatus, reason: FailReason | null = null, message: string | null = null) =>
      update(run.id, { status, reason, message: message && redact(message).slice(0, 2000), endedAt: new Date().toISOString(), pid: null });

    const adapter = adapters[run.provider];
    const project = projects.get(run.projectId);
    const [exe, top] = await Promise.all([adapter.find(), topLevel(project.path)]);
    if (entry.stop) return finish(entry.stop);
    if (!exe) return finish('FAILED', 'NOT_INSTALLED', 'ไม่พบโปรแกรมของ agent นี้ในเครื่อง');
    if (!top) return finish('FAILED', 'OTHER', 'เปิด repository ของโปรเจกต์นี้ไม่ได้');

    let end: Extract<AgentEvent, { kind: 'end' }> | undefined;
    let result: string | null = null;
    let lastError = '';
    const tools = new Set<string>();
    const { child, ended } = runLines(adapter.readCommand(exe, run), project.path, (line) => {
      for (const event of adapter.parse(line)) {
        if (event.kind === 'end') {
          end = event;
          continue; // Written down when the process is really over.
        }
        record(run.id, event);
        if (event.kind === 'text') result = event.text;
        if (event.kind === 'notice' && event.level === 'error') lastError = event.text;
        if (event.kind === 'session') update(run.id, { sessionId: event.sessionId });
        if (event.kind === 'usage') update(run.id, { usage: JSON.stringify(event.usage), estimatedApiUsd: event.estimatedApiUsd ?? null });
        if (event.kind === 'quota') agents.setQuota(run.provider, event.windows, event.limitReached);
        if (event.kind === 'tool' && !tools.has(event.id)) update(run.id, { toolCalls: tools.add(event.id).size });
      }
    });
    entry.pid = child.pid;
    if (child.pid) update(run.id, { pid: child.pid });
    if (entry.stop && child.pid) void killTree(child.pid);
    const { timeoutMinutes } = settings();
    const timer = setTimeout(() => stop(run.id, 'TIMED_OUT'), timeoutMinutes * 60_000);
    const { code, stderr, startError } = await ended;
    clearTimeout(timer);

    if (result) update(run.id, { result: redact(result) });
    if (entry.stop) return finish(entry.stop, null, entry.stop === 'TIMED_OUT' ? `เกินเวลาที่ตั้งไว้ ${timeoutMinutes} นาที` : null);
    if (startError) return finish('FAILED', 'NOT_INSTALLED', startError);
    if (end?.ok && code === 0) {
      if (!tools.size) record(run.id, { kind: 'notice', level: 'warn', text: 'Agent ตอบโดยไม่ได้เปิดไฟล์หรือใช้เครื่องมือใดเลย ตรวจคำตอบก่อนนำไปใช้' });
      return finish('FINISHED');
    }
    const said = end?.message || lastError || stderr.trim().slice(-1500);
    const reason = end?.reason ?? (said ? reasonOf(said) : 'NO_RESULT');
    if (reason === 'USAGE_LIMIT') agents.limitHit(run.provider);
    finish('FAILED', reason, said || `โปรแกรมจบด้วยรหัส ${code} โดยไม่มีผลลัพธ์`);
  }

  function stop(id: string, why: Stop) {
    const entry = live.get(id);
    if (!entry || entry.stop) return;
    entry.stop = why;
    if (entry.pid) void killTree(entry.pid);
  }

  return {
    bus,
    get,
    pump,
    isBusy: (provider: Provider) => [...live.keys()].some((id) => row(id).provider === provider),
    list: (projectId?: string, most = 100) =>
      (db.prepare(`SELECT * FROM runs ${projectId ? 'WHERE projectId = ?' : ''} ORDER BY createdAt DESC, rowid DESC LIMIT ?`).all(...(projectId ? [projectId] : []), most) as unknown as Row[]).map(toRun),
    events: (id: string, after = 0): RunEvent[] =>
      (db.prepare('SELECT seq, at, event FROM runEvents WHERE runId = ? AND seq > ? ORDER BY seq').all(id, after) as { seq: number; at: string; event: string }[]).map((item) => ({ ...item, event: JSON.parse(item.event) })),

    create(input: { projectId: string; provider: Provider; model: string; effort: string | null; prompt: string }) {
      projects.get(input.projectId);
      const agent = agents.view(input.provider);
      if (agent.paused) throw new Problem(409, 'Agent นี้ถูกพักไว้ เปิดใช้งานก่อนที่หน้า Agents');
      const model = agent.models.find((entry) => entry.model === input.model && entry.enabled);
      if (!model) throw new Problem(400, 'ไม่มีโมเดลนี้ หรือปิดไว้');
      if (input.effort && !model.efforts.includes(input.effort)) throw new Problem(400, 'โมเดลนี้ไม่รองรับระดับ effort ที่เลือก');
      const id = randomUUID();
      db.prepare('INSERT INTO runs (id, projectId, provider, model, effort, prompt, status, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
        id, input.projectId, input.provider, input.model, input.effort, redact(input.prompt), 'QUEUED', new Date().toISOString(),
      );
      bus.emit('run', get(id));
      pump();
      return get(id);
    },
    /** Resolves when the process and its children are gone. */
    async cancel(id: string) {
      if (!isActive(get(id).status)) throw new Problem(409, 'งานนี้จบไปแล้ว');
      const entry = live.get(id);
      if (!entry) update(id, { status: 'CANCELLED', endedAt: new Date().toISOString() });
      else {
        stop(id, 'CANCELLED');
        await entry.done;
      }
      return get(id);
    },
    /** After a crash: ends agents that are still running and says so. Call it once, when no other server uses this database. */
    async recover() {
      const left = db.prepare("SELECT * FROM runs WHERE status IN ('QUEUED', 'RUNNING')").all() as unknown as Row[];
      for (const { id, pid, startedAt } of left) {
        const info = pid ? await processInfo(pid) : null;
        if (pid && info && startedAt && Math.abs(info.startedAt - Date.parse(startedAt)) < 15_000) await killTree(pid);
        update(id, { status: 'INTERRUPTED', message: 'แอปปิดไประหว่างที่งานนี้ยังไม่จบ', endedAt: new Date().toISOString(), pid: null });
      }
      return left.length;
    },
    async close() {
      closing = true;
      const all = [...live.entries()];
      for (const [id] of all) stop(id, 'INTERRUPTED');
      await Promise.all(all.map(([, { done }]) => done));
    },
  };
}
export type Runs = ReturnType<typeof createRuns>;
