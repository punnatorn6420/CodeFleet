import { type AgentEvent, isActive, type Run, type RunEvent } from '@adm/shared';
import { useEffect, useMemo, useRef } from 'react';

type Tool = Extract<AgentEvent, { kind: 'tool' }>;
/** A tool call says that it starts and that it ends: one line for both. */
function inLines(items: RunEvent[]) {
  const lines: RunEvent[] = [];
  const places = new Map<string, number>();
  for (const item of items) {
    const { event } = item;
    if (event.kind !== 'tool') {
      if (event.kind !== 'session' && event.kind !== 'usage' && event.kind !== 'quota') lines.push(item);
      continue;
    }
    const place = places.get(event.id);
    if (place === undefined) places.set(event.id, lines.push(item) - 1);
    else {
      const old = lines[place]!.event as Tool;
      lines[place] = { ...lines[place]!, event: { ...event, name: event.name || old.name, detail: event.detail || old.detail } };
    }
  }
  return lines;
}

/** What a run says and does, as it happens. */
export function Log({ items, run, tall = true }: { items: RunEvent[]; run: Run; tall?: boolean }) {
  const lines = useMemo(() => inLines(items), [items]);
  const box = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  useEffect(() => {
    if (follow.current && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [lines]);
  return (
    <div ref={box} tabIndex={0} role="log" aria-label="บันทึกการทำงาน" className={`${!tall ? 'max-h-80' : isActive(run.status) ? 'h-[46vh] min-h-64 resize-y' : 'max-h-[60vh]'} overflow-auto rounded-lg border border-line bg-sunk px-4 py-3 font-mono text-[12.5px] leading-5`}
      onScroll={({ currentTarget: at }) => void (follow.current = at.scrollHeight - at.scrollTop - at.clientHeight < 40)}>
      {lines.map(({ seq, at, event }) => (
        <div key={seq} className="grid grid-cols-[4.6rem_minmax(0,1fr)] py-0.5">
          <time dateTime={at} className="text-soft tabular-nums">{new Date(at).toLocaleTimeString('en-GB')}</time>
          <Line event={event} over={!isActive(run.status)} />
        </div>
      ))}
      {isActive(run.status) && <p className="live py-0.5 pl-[4.6rem] text-soft">{run.status === 'QUEUED' ? 'รอคิว' : 'กำลังทำงาน'}</p>}
      {!lines.length && !isActive(run.status) && <p className="text-soft">ไม่มีบันทึก</p>}
    </div>
  );
}
/** Codex does not always say that a command ended: once the run is over, nothing is shown as going on. */
function Line({ event, over }: { event: AgentEvent; over: boolean }) {
  if (event.kind === 'text') return <p className="break-words whitespace-pre-wrap">{event.text}</p>;
  if (event.kind === 'output') return <pre className="break-words whitespace-pre-wrap">{event.text}</pre>;
  if (event.kind === 'notice') return <p className={`break-words ${event.level === 'error' ? 'text-bad' : event.level === 'warn' ? 'text-warn' : 'text-soft'}`}>{event.text}</p>;
  if (event.kind !== 'tool') return null;
  const head = (
    <><span className={event.state === 'failed' ? 'text-bad' : event.state === 'done' ? 'text-good' : over ? 'text-soft' : 'text-codex'}>{event.name}</span> <span className="wrap-anywhere">{event.detail}</span>{event.state === 'failed' && <span className="text-bad"> ไม่สำเร็จ</span>}{event.state === 'started' && !over && <span className="live text-soft"> …</span>}</>
  );
  return event.output ? <details><summary className="marker:text-soft">{head}</summary><pre className="my-1 max-h-72 overflow-auto border-l-2 border-line pl-3 whitespace-pre-wrap text-soft">{event.output}</pre></details> : <p>{head}</p>;
}
