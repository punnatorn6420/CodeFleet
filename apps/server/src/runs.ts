// Starts, follows, stops and remembers runs: of agents, and of the tests of a project.
import { type AgentEvent, type FailReason, isActive, type Provider, type Run, type RunEvent, type RunKind, type RunStatus, type Settings } from '@adm/shared';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { sep } from 'node:path';
import type { Agents } from './agents/service.ts';
import { type AgentAdapter, reasonOf } from './agents/types.ts';
import type { Database } from './db.ts';
import { topLevel } from './git.ts';
import { messageOf, Problem } from './problem.ts';
import { type Command, killTree, processInfo, runLines } from './processes.ts';
import type { Projects } from './projects.ts';
import { redact, redactAll } from './redact.ts';

type Row = Omit<Run, 'usage'> & { usage: string | null; pid: number | null; pidAt: string | null };
const toRun = ({ usage, pid: _pid, pidAt: _pidAt, ...row }: Row): Run => ({ ...row, usage: usage ? JSON.parse(usage) : null });
/** Why we ended a run ourselves. */
type Stop = Extract<RunStatus, 'CANCELLED' | 'TIMED_OUT' | 'INTERRUPTED'>;

export interface Job {
  cwd: string;
  command: Command;
  parse: (line: string) => AgentEvent[];
}
export interface Plan {
  /** Makes everything ready when it is the turn of the run. A `Problem` ends it. */
  prepare: (run: Run) => Promise<Job>;
  /** Called once when it is over, also when it never began. The next run waits for it. */
  after?: (run: Run) => Promise<void>;
}
export interface NewRun {
  projectId: string;
  taskId: string | null;
  kind: RunKind;
  provider: Provider | null;
  model: string | null;
  effort: string | null;
  prompt: string;
  commit?: string;
}
interface Live {
  pid?: number;
  stop?: Stop;
  done: Promise<void>;
}

/** For lists: a prompt may hold whole files. */
const columns = (most: number) =>
  `id, projectId, taskId, kind, provider, model, effort, substr(prompt, 1, 300) AS prompt, "commit", status, reason, message, substr(result, 1, ${most}) AS result, sessionId, usage, estimatedApiUsd, toolCalls, createdAt, startedAt, endedAt`;

const FULL = 400_000;
const TAIL = 100_000;
/** Puts lines of output together, and leaves out the middle of what never ends. */
export function printer(write: (text: string) => void) {
  let lines: string[] = [];
  let size = 0;
  let timer: NodeJS.Timeout | undefined;
  const tail: string[] = [];
  let tailSize = 0;
  let cut = false;
  const flush = () => {
    clearTimeout(timer);
    timer = undefined;
    if (lines.length) write(lines.join('\n'));
    lines = [];
  };
  return {
    add(line: string) {
      if (size < FULL) {
        size += line.length + 1;
        lines.push(line);
        timer ??= setTimeout(flush, 200);
        return;
      }
      tail.push(line);
      tailSize += line.length + 1;
      while (tailSize > TAIL) {
        tailSize -= tail.shift()!.length + 1;
        cut = true;
      }
    },
    end() {
      flush();
      if (cut) write('… ตัดส่วนกลางออก …');
      if (tail.length) write(tail.join('\n'));
    },
  };
}

export function createRuns(deps: { db: Database; projects: Projects; agents: Agents; adapters: Record<Provider, AgentAdapter>; settings: () => Settings }) {
  const { db, projects, agents, adapters, settings } = deps;
  const bus = new EventEmitter<{ run: [Run]; event: [string, RunEvent] }>().setMaxListeners(100);
  const live = new Map<string, Live>();
  const plans = new Map<string, Plan>();
  let closing = false;

  const row = (id: string) => {
    const found = db.prepare('SELECT * FROM runs WHERE id = ?').get(id) as unknown as Row | undefined;
    if (!found) throw new Problem(404, 'ไม่พบการรันนี้');
    return found;
  };
  const get = (id: string) => toRun(row(id));
  function update(id: string, news: Partial<Row>) {
    const names = Object.keys(news) as (keyof Row)[];
    db.prepare(`UPDATE runs SET ${names.map((name) => `"${name}" = ?`).join(', ')} WHERE id = ?`).run(...names.map((name) => news[name] ?? null), id);
    bus.emit('run', get(id));
  }
  const nextSeq = db.prepare('SELECT coalesce(max(seq), 0) + 1 AS seq FROM runEvents WHERE runId = ?');
  const insert = db.prepare('INSERT INTO runEvents (runId, seq, at, event) VALUES (?, ?, ?, ?)');
  function record(id: string, event: AgentEvent) {
    const item: RunEvent = { seq: (nextSeq.get(id) as { seq: number }).seq, at: new Date().toISOString(), event: redactAll(event) };
    insert.run(id, item.seq, item.at, JSON.stringify(item.event));
    bus.emit('event', id, item);
  }
  const finish = (id: string, status: RunStatus, reason: FailReason | null = null, message: string | null = null) =>
    update(id, { status, reason, message: message && redact(message).slice(0, 2000), endedAt: new Date().toISOString(), pid: null, pidAt: null });
  const afterwards = (id: string, plan: Plan) => Promise.resolve(plan.after?.(get(id))).catch((error) => console.error(messageOf(error)));

  /** Starts what waits, oldest first, as far as the settings allow. */
  function pump() {
    if (closing) return;
    const waiting = db.prepare("SELECT * FROM runs WHERE status = 'QUEUED' ORDER BY createdAt, rowid").all() as unknown as Row[];
    for (const next of waiting) {
      if (live.size >= settings().maxConcurrent) return;
      const plan = plans.get(next.id);
      if (!plan || live.has(next.id) || (next.provider && !agents.accepts(next.provider))) continue;
      const entry: Live = { done: Promise.resolve() };
      live.set(next.id, entry);
      entry.done = execute(toRun(next), entry, plan)
        .catch((error: unknown) => (entry.stop ? finish(next.id, entry.stop) : finish(next.id, 'FAILED', error instanceof Problem ? error.reason : 'OTHER', messageOf(error))))
        .then(() => afterwards(next.id, plan))
        .finally(() => (live.delete(next.id), plans.delete(next.id), pump()));
    }
  }

  async function execute(run: Run, entry: Live, plan: Plan) {
    update(run.id, { status: 'RUNNING', startedAt: new Date().toISOString() });
    const job = await plan.prepare(run).catch((error: unknown) => {
      throw error instanceof Problem ? error : new Problem(500, messageOf(error));
    });
    if (entry.stop) return finish(run.id, entry.stop);

    let end: Extract<AgentEvent, { kind: 'end' }> | undefined;
    let result: string | null = null;
    let lastError = '';
    const tools = new Set<string>();
    const output = printer((text) => record(run.id, { kind: 'output', text }));
    const { child, ended } = runLines(job.command, job.cwd, (line) => {
      for (const event of job.parse(line)) {
        if (event.kind === 'end') {
          end = event;
          continue; // Written down when the process is really over.
        }
        if (event.kind === 'output') {
          output.add(event.text);
          continue;
        }
        // Every path of a task begins with its folder: that says nothing.
        record(run.id, event.kind === 'tool' ? { ...event, detail: event.detail.replaceAll(job.cwd + sep, '') } : event);
        if (event.kind === 'text') result = event.text;
        if (event.kind === 'notice' && event.level === 'error') lastError = event.text;
        if (event.kind === 'session') update(run.id, { sessionId: event.sessionId });
        if (event.kind === 'usage') update(run.id, { usage: JSON.stringify(event.usage), estimatedApiUsd: event.estimatedApiUsd ?? null });
        if (event.kind === 'quota' && run.provider) agents.setQuota(run.provider, event.windows, event.limitReached);
        if (event.kind === 'tool' && !tools.has(event.id)) update(run.id, { toolCalls: tools.add(event.id).size });
      }
    });
    entry.pid = child.pid;
    if (child.pid) update(run.id, { pid: child.pid, pidAt: new Date().toISOString() });
    if (entry.stop && child.pid) void killTree(child.pid);
    const { timeoutMinutes } = settings();
    const timer = setTimeout(() => stop(run.id, 'TIMED_OUT'), timeoutMinutes * 60_000);
    const { code, stderr, startError } = await ended;
    clearTimeout(timer);
    output.end();

    if (result) update(run.id, { result: redact(result) });
    if (entry.stop) return finish(run.id, entry.stop, null, entry.stop === 'TIMED_OUT' ? `เกินเวลาที่ตั้งไว้ ${timeoutMinutes} นาที` : null);
    if (startError) return finish(run.id, 'FAILED', 'NOT_INSTALLED', startError);
    // Tests have no last word of their own.
    if (run.kind === 'check') return code === 0 ? finish(run.id, 'FINISHED') : finish(run.id, 'FAILED', 'CHECK', `คำสั่งจบด้วยรหัส ${code}`);
    if (end?.ok && code === 0) {
      if (!tools.size) record(run.id, { kind: 'notice', level: 'warn', text: 'Agent ตอบโดยไม่ได้เปิดไฟล์หรือใช้เครื่องมือใดเลย ตรวจคำตอบก่อนนำไปใช้' });
      return finish(run.id, 'FINISHED');
    }
    const said = end?.message || lastError || stderr.trim().slice(-1500);
    const reason = end?.reason ?? (said ? reasonOf(said) : 'NO_RESULT');
    if (reason === 'USAGE_LIMIT' && run.provider) agents.limitHit(run.provider);
    finish(run.id, 'FAILED', reason, said || `โปรแกรมจบด้วยรหัส ${code} โดยไม่มีผลลัพธ์`);
  }

  function stop(id: string, why: Stop) {
    const entry = live.get(id);
    if (!entry || entry.stop) return;
    entry.stop = why;
    if (entry.pid) void killTree(entry.pid);
  }

  /** Puts a run in the queue. What it does is in `plan`, which does not outlive the app: see `recover`. */
  function create(input: NewRun, plan: Plan) {
    const id = randomUUID();
    db.prepare('INSERT INTO runs (id, projectId, taskId, kind, provider, model, effort, prompt, "commit", status, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
      id, input.projectId, input.taskId, input.kind, input.provider, input.model, input.effort, redact(input.prompt), input.commit ?? null, 'QUEUED', new Date().toISOString(),
    );
    plans.set(id, plan);
    bus.emit('run', get(id));
    // Whoever asked first hears that it is waiting, then that it starts.
    queueMicrotask(pump);
    return get(id);
  }

  return {
    bus,
    get,
    pump,
    create,
    isBusy: (provider: Provider) => [...live.keys()].some((id) => row(id).provider === provider),
    list: (projectId?: string, most = 100) =>
      (db.prepare(`SELECT ${columns(300)} FROM runs ${projectId ? 'WHERE projectId = ?' : ''} ORDER BY createdAt DESC, rowid DESC LIMIT ?`).all(...(projectId ? [projectId] : []), most) as unknown as Row[]).map(toRun),
    /** Newest first. */
    ofTask: (taskId: string, most = 1000, words = 100_000) => (db.prepare(`SELECT ${columns(words)} FROM runs WHERE taskId = ? ORDER BY createdAt DESC, rowid DESC LIMIT ?`).all(taskId, most) as unknown as Row[]).map(toRun),
    /** Whether something still works on a task, or is just putting things in order after it. */
    isAtWork: (taskId: string) => [...plans.keys()].some((id) => row(id).taskId === taskId),
    events: (id: string, after = 0): RunEvent[] =>
      (db.prepare('SELECT seq, at, event FROM runEvents WHERE runId = ? AND seq > ? ORDER BY seq').all(id, after) as { seq: number; at: string; event: string }[]).map((item) => ({ ...item, event: JSON.parse(item.event) })),
    setPrompt: (id: string, prompt: string) => update(id, { prompt }),
    setCommit: (id: string, commit: string) => update(id, { commit }),

    /** A question about a project: the agent reads and changes nothing. */
    ask(input: { projectId: string; provider: Provider; model: string; effort: string | null; prompt: string }) {
      const project = projects.get(input.projectId);
      agents.choose(input);
      return create({ ...input, taskId: null, kind: 'ask' }, {
        async prepare({ prompt }) {
          const [exe, top] = await Promise.all([agents.program(input.provider), topLevel(project.path)]);
          if (!top) throw new Problem(409, 'เปิด repository ของโปรเจกต์นี้ไม่ได้');
          const adapter = adapters[input.provider];
          return { cwd: project.path, command: adapter.readCommand(exe, { ...input, prompt }), parse: adapter.parse };
        },
      });
    },
    /** Resolves when the process and its children are gone. */
    async cancel(id: string) {
      if (!isActive(get(id).status)) throw new Problem(409, 'งานนี้จบไปแล้ว');
      const entry = live.get(id);
      if (entry) {
        stop(id, 'CANCELLED');
        await entry.done;
      } else {
        const plan = plans.get(id);
        plans.delete(id);
        finish(id, 'CANCELLED');
        if (plan) await afterwards(id, plan);
      }
      return get(id);
    },
    /** After a crash: ends agents that are still running and says so. Call it once, when no other server uses this database. */
    async recover() {
      const left = db.prepare("SELECT * FROM runs WHERE status IN ('QUEUED', 'RUNNING')").all() as unknown as Row[];
      for (const { id, pid, pidAt } of left) {
        const info = pid ? await processInfo(pid) : null;
        if (pid && info && pidAt && Math.abs(info.startedAt - Date.parse(pidAt)) < 15_000) await killTree(pid);
        finish(id, 'INTERRUPTED', null, 'แอปปิดไประหว่างที่งานนี้ยังไม่จบ');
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
