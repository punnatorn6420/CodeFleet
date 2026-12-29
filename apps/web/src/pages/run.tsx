import { isActive, type ProjectView, PROVIDER_LABEL, type Run as RunType, type RunEvent, type RunKind } from '@adm/shared';
import { useState } from 'react';
import { api, messageOf, useApi, useRun } from '../api.ts';
import { Log } from '../log.tsx';
import { Prose } from '../prose.tsx';
import { go, Link } from '../router.tsx';
import { Button, Copy, count, Fact, Mark, Quota, REASON, Status, Took, Trouble, when } from '../ui.tsx';

const KIND: Record<RunKind, string> = { ask: 'คำถาม', work: 'การทำงาน', check: 'การตรวจ' };

export function Run({ id }: { id: string }) {
  const { run, items, lost } = useRun(id);
  const [trouble, setTrouble] = useState('');
  const [cancelling, setCancelling] = useState(false);
  if (!run) return lost ? <Trouble>เปิดการรันนี้ไม่ได้ อาจถูกลบไปแล้ว หรือแอปหยุดทำงาน</Trouble> : null;
  const active = isActive(run.status);
  async function cancel() {
    setCancelling(true);
    await api(`/runs/${id}/cancel`, 'POST').catch((error) => setTrouble(messageOf(error)));
    setCancelling(false);
  }
  function again() {
    sessionStorage.setItem(`prompt:${run!.projectId}`, run!.prompt);
    localStorage.setItem('provider', run!.provider!);
    go(`/projects/${run!.projectId}/ask`);
  }
  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_19rem]">
      <div className="grid min-w-0 content-start gap-5">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-4"><h1>{KIND[run.kind]}</h1><Status status={run.status} /></div>
          {active ? <Button look="danger" onClick={cancel} disabled={cancelling}>{cancelling ? 'กำลังหยุด' : 'ยกเลิก'}</Button> : run.kind === 'ask' && <Button onClick={again}>ถามแบบนี้อีกครั้ง</Button>}
        </header>
        {trouble && <Trouble>{trouble}</Trouble>}
        {lost && active && <Trouble>ขาดการเชื่อมต่อกับแอป กำลังลองใหม่</Trouble>}
        {run.reason ? <Trouble>{REASON[run.reason]}{run.message && <span className="mt-1 block font-mono text-[12.5px] break-words">{run.message}</span>}</Trouble> : run.message && <p className="text-warn">{run.message}</p>}
        <p className={`max-h-48 overflow-auto rounded-lg border border-line bg-panel px-4 py-3 break-words whitespace-pre-wrap ${run.kind === 'check' ? 'font-mono text-[12.5px]' : ''}`}>{run.prompt}</p>
        <section className="grid gap-2"><h2>{run.kind === 'check' ? 'สิ่งที่คำสั่งพิมพ์ออกมา' : 'สิ่งที่ agent ทำ'}</h2><Log items={items} run={run} /></section>
        {run.result && !active && <Result text={run.result} />}
      </div>
      <Facts run={run} items={items} />
    </div>
  );
}

const Result = ({ text }: { text: string }) => (
  <section className="grid gap-2">
    <div className="flex items-center justify-between"><h2>คำตอบ</h2><Copy text={text} /></div>
    <div className="rounded-lg border border-line bg-panel px-5 py-4"><Prose text={text} /></div>
  </section>
);

function Facts({ run, items }: { run: RunType; items: RunEvent[] }) {
  const { data: project } = useApi<ProjectView>(`/projects/${run.projectId}`);
  const session = items.find(({ event }) => event.kind === 'session')?.event;
  const quota = items.findLast(({ event }) => event.kind === 'quota')?.event;
  return (
    <dl className="grid content-start gap-3.5 rounded-lg border border-line bg-panel p-5 sm:grid-cols-2 xl:sticky xl:top-6 xl:grid-cols-1 xl:self-start">
      <Fact name="โปรเจกต์"><Link to={`/projects/${run.projectId}`} className="text-codex hover:underline">{project?.name ?? 'เปิดโปรเจกต์'}</Link></Fact>
      {run.taskId && <Fact name="งาน"><Link to={`/tasks/${run.taskId}`} className="text-codex hover:underline">เปิดงาน</Link></Fact>}
      {run.provider && <Fact name="Agent"><span className="inline-flex items-center gap-2"><Mark provider={run.provider} />{PROVIDER_LABEL[run.provider]}</span></Fact>}
      {run.provider && <Fact name="โมเดล">{session?.kind === 'session' && session.model ? session.model : run.model}{run.effort && ` · ${run.effort}`}</Fact>}
      <Fact name="เวลาที่ใช้"><span className="tabular-nums"><Took run={run} /></span></Fact>
      <Fact name="เริ่ม">{run.startedAt ? when(run.startedAt) : 'ยังไม่เริ่ม'}</Fact>
      {run.provider && <Fact name="ใช้เครื่องมือ">{run.toolCalls} ครั้ง</Fact>}
      {run.provider && <Fact name="Token">{run.usage ? <span className="tabular-nums">เข้าใหม่ {count(run.usage.input)}<br />จาก cache {count(run.usage.cached)}<br />ออก {count(run.usage.output)}</span> : 'ยังไม่ทราบ'}</Fact>}
      {run.estimatedApiUsd !== null && <Fact name="เทียบเท่าราคา API">~${run.estimatedApiUsd.toFixed(4)} <span className="block text-[13px] text-soft">ค่าประมาณเท่านั้น ไม่ใช่ยอดที่เรียกเก็บจาก subscription</span></Fact>}
      {quota?.kind === 'quota' && <Fact name="โควตาที่ใช้ไป (ตอนรัน)"><Quota windows={quota.windows} tight /></Fact>}
    </dl>
  );
}
