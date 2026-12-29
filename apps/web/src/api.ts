import type { AgentView, Run, RunEvent } from '@adm/shared';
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
  const reload = useCallback(
    () => api<T>(path).then((data) => setState({ path, data }), (error: ApiError) => setState((old) => ({ path, data: old.path === path ? old.data : undefined, error }))),
    [path],
  );
  useEffect(() => void reload(), [reload]);
  const fresh = state.path === path;
  return { data: fresh ? state.data : undefined, error: fresh ? state.error : undefined, reload, set: useCallback((data: T) => setState({ path, data }), [path]) };
}

// One connection tells the whole page about every run.
const listeners = new Set<(run: Run) => void>();
let source: EventSource | undefined;
function useRunNews(onRun: (run: Run) => void) {
  const latest = useRef(onRun);
  useEffect(() => void (latest.current = onRun));
  useEffect(() => {
    const listen = (run: Run) => latest.current(run);
    listeners.add(listen);
    if (!source) {
      source = new EventSource('/api/stream');
      source.addEventListener('run', (event) => listeners.forEach((tell) => tell(JSON.parse(event.data))));
    }
    return () => {
      listeners.delete(listen);
      if (!listeners.size) (source?.close(), (source = undefined));
    };
  }, []);
}
export function useRuns(projectId?: string) {
  const { data, error, set } = useApi<Run[]>(`/runs${projectId ? `?projectId=${projectId}` : ''}`);
  useRunNews((run) => {
    if (!data || (projectId && run.projectId !== projectId)) return;
    set(data.some(({ id }) => id === run.id) ? data.map((old) => (old.id === run.id ? run : old)) : [run, ...data]);
  });
  return { runs: data, error };
}
export function useAgents() {
  const { data, error, reload } = useApi<AgentView[]>('/agents');
  const timer = useRef<number>(undefined);
  useRunNews(() => {
    clearTimeout(timer.current);
    timer.current = window.setTimeout(reload, 300);
  });
  useEffect(() => {
    // The tools are asked when the server starts, and limits are reset as time passes.
    const early = setTimeout(reload, 4000);
    const often = setInterval(reload, 60_000);
    return () => (clearTimeout(early), clearInterval(often));
  }, [reload]);
  return { agents: data, error, reload };
}
/** One run with everything it says, live. */
export function useRun(id: string) {
  const [state, setState] = useState<{ id: string; run?: Run; items: RunEvent[]; lost: boolean }>({ id, items: [], lost: false });
  useEffect(() => {
    const stream = new EventSource(`/api/runs/${id}/stream`);
    const change = (into: (old: { id: string; run?: Run; items: RunEvent[]; lost: boolean }) => Partial<typeof old>) =>
      setState((old) => {
        const base = old.id === id ? old : { id, items: [], lost: false };
        return { ...base, ...into(base) };
      });
    stream.addEventListener('item', (event) => {
      const item = JSON.parse(event.data) as RunEvent;
      change(({ items }) => ({ items: (items.at(-1)?.seq ?? 0) >= item.seq ? items : [...items, item] }));
    });
    stream.addEventListener('run', (event) => {
      const run = JSON.parse(event.data) as Run;
      change(() => ({ run, lost: false }));
      if (run.endedAt) stream.close();
    });
    stream.onerror = () => change(() => ({ lost: true }));
    return () => stream.close();
  }, [id]);
  return state.id === id ? state : { id, run: undefined, items: [], lost: false };
}
