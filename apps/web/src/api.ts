import type { AgentView, Run, RunEvent, TaskCard, TaskView } from '@adm/shared';
import { useCallback, useEffect, useRef, useState } from 'react';

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const answer = await fetch(`/api${path}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }) }).catch(() => {
    throw new ApiError(0, 'ติดต่อแอปไม่ได้ ตรวจว่า terminal ยังรันอยู่');
  });
  const data = answer.status === 204 ? null : await answer.json().catch(() => null);
  if (!answer.ok) throw new ApiError(answer.status, data?.message ?? `เกิดข้อผิดพลาด (${answer.status})`);
  return data as T;
}
export const messageOf = (error: unknown) => (error instanceof Error ? error.message : 'เกิดข้อผิดพลาด');

export function useApi<T>(path: string) {
  const [state, setState] = useState<{ path: string; data?: T; error?: ApiError }>({ path });
  const asked = useRef(0);
  const shown = useRef(0);
  const reload = useCallback(() => {
    const turn = ++asked.current;
    // Answers may overtake each other: an older one never takes the place of a newer one.
    const tell = (news: { data?: T; error?: ApiError }) => {
      if (turn < shown.current) return;
      shown.current = turn;
      setState((old) => ({ path, data: old.path === path ? old.data : undefined, ...news }));
    };
    return api<T>(path).then((data) => void tell({ data, error: undefined }), (error: ApiError) => void tell({ error }));
  }, [path]);
  useEffect(() => void reload(), [reload]);
  const change = useCallback((into: (old: T) => T) => setState((old) => (old.path === path && old.data !== undefined ? { ...old, data: into(old.data) } : old)), [path]);
  const set = useCallback((data: T) => setState({ path, data }), [path]);
  const fresh = state.path === path;
  return { data: fresh ? state.data : undefined, error: fresh ? state.error : undefined, reload, set, change };
}

// One connection tells the whole page about every run and every task.
interface News {
  run: Run;
  task: TaskCard;
}
const listeners: { [K in keyof News]: Set<(news: News[K]) => void> } = { run: new Set(), task: new Set() };
let source: EventSource | undefined;
/** Hears of every change of a run or a task. */
export function useNews<K extends keyof News>(kind: K, hear: (news: News[K]) => void) {
  const latest = useRef(hear);
  useEffect(() => void (latest.current = hear));
  useEffect(() => {
    const listen = (news: News[K]) => latest.current(news);
    listeners[kind].add(listen);
    if (!source) {
      source = new EventSource('/api/stream');
      source.addEventListener('run', (event) => listeners.run.forEach((tell) => tell(JSON.parse(event.data))));
      source.addEventListener('task', (event) => listeners.task.forEach((tell) => tell(JSON.parse(event.data))));
    }
    return () => {
      listeners[kind].delete(listen);
      if (!listeners.run.size && !listeners.task.size) (source?.close(), (source = undefined));
    };
  }, [kind]);
}
/** Calls something a little later, and once for many wishes. */
function useSoon(act: () => unknown) {
  const timer = useRef<number>(undefined);
  const latest = useRef(act);
  useEffect(() => void (latest.current = act));
  useEffect(() => () => clearTimeout(timer.current), []);
  return useCallback((ms: number) => {
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => latest.current(), ms);
  }, []);
}
const withOne = <T extends { id: string }>(all: T[], one: T) => (all.some(({ id }) => id === one.id) ? all.map((old) => (old.id === one.id ? one : old)) : [one, ...all]);

export function useRuns(projectId?: string) {
  const { data, error, change } = useApi<Run[]>(`/runs${projectId ? `?projectId=${projectId}` : ''}`);
  useNews('run', (run) => (!projectId || run.projectId === projectId) && change((old) => withOne(old, run)));
  return { runs: data, error };
}
export function useTasks(projectId: string) {
  const { data, error, change } = useApi<TaskCard[]>(`/projects/${projectId}/tasks`);
  useNews('task', (task) => task.projectId === projectId && change((old) => withOne(old, task)));
  useNews('run', (run) => run.taskId && change((old) => old.map((task) => (task.id === run.taskId && (!task.last || run.createdAt >= task.last.createdAt) ? { ...task, last: run } : task))));
  return { tasks: data, error };
}
/** Tasks of all projects that need the user. */
export function useWaiting() {
  const { data, reload } = useApi<TaskCard[]>('/tasks');
  const soon = useSoon(reload);
  useNews('task', () => soon(150));
  return data ?? [];
}
export function useTask(id: string) {
  const { data: task, error, reload, set } = useApi<TaskView>(`/tasks/${id}`);
  const soon = useSoon(reload);
  // Approving another task of the project can leave this one behind.
  useNews('task', (news) => (news.id === id || (news.projectId === task?.projectId && news.status === 'COMPLETED')) && soon(100));
  useNews('run', (run) => run.taskId === id && soon(run.endedAt ? 100 : 1200));
  useEffect(() => {
    // The files of a task may have been changed in an editor meanwhile.
    const back = () => soon(0);
    addEventListener('focus', back);
    return () => removeEventListener('focus', back);
  }, [soon]);
  return { task, error, reload, set };
}
export function useAgents() {
  const { data, error, reload } = useApi<AgentView[]>('/agents');
  const soon = useSoon(reload);
  useNews('run', () => soon(300));
  useEffect(() => {
    // The tools are asked when the server starts, and limits are reset as time passes.
    const early = setTimeout(reload, 4000);
    const often = setInterval(reload, 60_000);
    return () => (clearTimeout(early), clearInterval(often));
  }, [reload]);
  return { agents: data, error, reload };
}
interface Followed {
  id: string;
  run?: Run;
  items: RunEvent[];
  lost: boolean;
}
/** One run with everything it says, live. A page in the background lets go of the connection: a browser allows six in all. */
export function useRun(id: string) {
  const [state, setState] = useState<Followed>({ id, items: [], lost: false });
  useEffect(() => {
    let stream: EventSource | undefined;
    let seen = 0;
    let over = false;
    const change = (into: (old: Followed) => Partial<Followed>) =>
      setState((old) => {
        const base = old.id === id ? old : { id, items: [], lost: false };
        return { ...base, ...into(base) };
      });
    const open = () => {
      stream = new EventSource(`/api/runs/${id}/stream?after=${seen}`);
      stream.addEventListener('item', (event) => {
        const item = JSON.parse(event.data) as RunEvent;
        seen = Math.max(seen, item.seq);
        change(({ items }) => ({ items: (items.at(-1)?.seq ?? 0) >= item.seq ? items : [...items, item] }));
      });
      stream.addEventListener('run', (event) => {
        const run = JSON.parse(event.data) as Run;
        change((old) => ({ run: { ...old.run, ...run }, lost: false }));
        if (run.endedAt) ((over = true), stream?.close());
      });
      stream.onerror = () => change(() => ({ lost: true }));
    };
    const turn = () => {
      if (over) return;
      stream?.close();
      if (document.visibilityState === 'visible') open();
    };
    turn();
    document.addEventListener('visibilitychange', turn);
    return () => (document.removeEventListener('visibilitychange', turn), stream?.close());
  }, [id]);
  return state.id === id ? state : { id, run: undefined, items: [], lost: false };
}
