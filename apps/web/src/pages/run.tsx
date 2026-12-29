import { type AgentEvent, isActive, type ProjectView, PROVIDER_LABEL, type Run as RunType, type RunEvent } from '@adm/shared';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { api, messageOf, useApi, useRun } from '../api.ts';
import { go, Link } from '../router.tsx';
import { Button, count, Mark, Quota, REASON, Status, Took, Trouble, when } from '../ui.tsx';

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

export function Run({ id }: { id: string }) {
  const { run, items, lost } = useRun(id);
  const [trouble, setTrouble] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const lines = useMemo(() => inLines(items), [items]);
  if (!run) return lost ? <Trouble>เปิดการรันนี้ไม่ได้ อาจถูกลบไปแล้ว หรือแอปหยุดทำงาน</Trouble> : null;
  const active = isActive(run.status);
  async function cancel() {
    setCancelling(true);
    await api(`/runs/${id}/cancel`, 'POST').catch((error) => setTrouble(messageOf(error)));
    setCancelling(false);
  }
  function again() {
    sessionStorage.setItem(`prompt:${run!.projectId}`, run!.prompt);
    localStorage.setItem('provider', run!.provider);
    go(`/projects/${run!.projectId}`);
  }
  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_19rem]">
      <div className="grid min-w-0 content-start gap-5">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-4"><h1>การรัน</h1><Status status={run.status} /></div>
          {active ? <Button look="danger" onClick={cancel} disabled={cancelling}>{cancelling ? 'กำลังหยุด' : 'ยกเลิก'}</Button> : <Button onClick={again}>ใช้ prompt นี้อีกครั้ง</Button>}
        </header>
        {trouble && <Trouble>{trouble}</Trouble>}
        {lost && active && <Trouble>ขาดการเชื่อมต่อกับแอป กำลังลองใหม่</Trouble>}
        {run.reason ? <Trouble>{REASON[run.reason]}{run.message && <span className="mt-1 block font-mono text-[12.5px] break-words">{run.message}</span>}</Trouble> : run.message && <p className="text-warn">{run.message}</p>}
        <p className="max-h-48 overflow-auto rounded-lg border border-line bg-panel px-4 py-3 whitespace-pre-wrap">{run.prompt}</p>
        <Log lines={lines} run={run} />
        {run.result && !active && <Result text={run.result} />}
      </div>
      <Facts run={run} items={items} />
    </div>
  );
}

function Log({ lines, run }: { lines: RunEvent[]; run: RunType }) {
  const box = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  useEffect(() => {
    if (follow.current && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [lines]);
  return (
    <section className="grid gap-2">
      <h2>สิ่งที่ agent ทำ</h2>
      <div ref={box} tabIndex={0} role="log" aria-label="บันทึกการทำงาน" className="h-[46vh] min-h-64 resize-y overflow-auto rounded-lg border border-line bg-sunk px-4 py-3 font-mono text-[12.5px] leading-5"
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
    </section>
  );
}
/** Codex does not always say that a command ended: once the run is over, nothing is shown as going on. */
function Line({ event, over }: { event: AgentEvent; over: boolean }) {
  if (event.kind === 'text') return <p className="break-words whitespace-pre-wrap">{event.text}</p>;
  if (event.kind === 'notice') return <p className={`break-words ${event.level === 'error' ? 'text-bad' : event.level === 'warn' ? 'text-warn' : 'text-soft'}`}>{event.text}</p>;
  if (event.kind !== 'tool') return null;
  const head = (
    <><span className={event.state === 'failed' ? 'text-bad' : event.state === 'done' ? 'text-good' : over ? 'text-soft' : 'text-codex'}>{event.name}</span> <span className="break-all">{event.detail}</span>{event.state === 'failed' && <span className="text-bad"> ไม่สำเร็จ</span>}{event.state === 'started' && !over && <span className="live text-soft"> …</span>}</>
  );
  return event.output ? <details><summary className="marker:text-soft">{head}</summary><pre className="my-1 max-h-72 overflow-auto border-l-2 border-line pl-3 whitespace-pre-wrap text-soft">{event.output}</pre></details> : <p>{head}</p>;
}

function Result({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <section className="grid gap-2">
      <div className="flex items-center justify-between"><h2>คำตอบ</h2><Button onClick={() => void navigator.clipboard.writeText(text).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1500)))}>{copied ? 'คัดลอกแล้ว' : 'คัดลอก'}</Button></div>
      <div className="rounded-lg border border-line bg-panel px-5 py-4 break-words whitespace-pre-wrap">{text}</div>
    </section>
  );
}

const Fact = ({ name, children }: { name: string; children: ReactNode }) => <div className="grid gap-0.5"><dt className="text-[13px] text-soft">{name}</dt><dd className="min-w-0 break-words">{children}</dd></div>;
function Facts({ run, items }: { run: RunType; items: RunEvent[] }) {
  const { data: project } = useApi<ProjectView>(`/projects/${run.projectId}`);
  const session = items.find(({ event }) => event.kind === 'session')?.event;
  const quota = items.findLast(({ event }) => event.kind === 'quota')?.event;
  return (
    <dl className="grid content-start gap-3.5 rounded-lg border border-line bg-panel p-5 sm:grid-cols-2 xl:sticky xl:top-6 xl:grid-cols-1 xl:self-start">
      <Fact name="โปรเจกต์"><Link to={`/projects/${run.projectId}`} className="text-codex hover:underline">{project?.name ?? 'เปิดโปรเจกต์'}</Link></Fact>
      <Fact name="Agent"><span className="inline-flex items-center gap-2"><Mark provider={run.provider} />{PROVIDER_LABEL[run.provider]}</span></Fact>
      <Fact name="โมเดล">{session?.kind === 'session' && session.model ? session.model : run.model}{run.effort && ` · ${run.effort}`}</Fact>
      <Fact name="เวลาที่ใช้"><span className="tabular-nums"><Took run={run} /></span></Fact>
      <Fact name="เริ่ม">{run.startedAt ? when(run.startedAt) : 'ยังไม่เริ่ม'}</Fact>
      <Fact name="ใช้เครื่องมือ">{run.toolCalls} ครั้ง</Fact>
      <Fact name="Token">{run.usage ? <span className="tabular-nums">เข้าใหม่ {count(run.usage.input)}<br />จาก cache {count(run.usage.cached)}<br />ออก {count(run.usage.output)}</span> : 'ยังไม่ทราบ'}</Fact>
      {run.estimatedApiUsd !== null && <Fact name="เทียบเท่าราคา API">~${run.estimatedApiUsd.toFixed(4)} <span className="block text-[13px] text-soft">ค่าประมาณเท่านั้น ไม่ใช่ยอดที่เรียกเก็บจาก subscription</span></Fact>}
      {quota?.kind === 'quota' && <Fact name="โควตาที่ใช้ไป (ตอนรัน)"><Quota windows={quota.windows} tight /></Fact>}
    </dl>
  );
}
