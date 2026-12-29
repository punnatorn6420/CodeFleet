import { type Availability, type FailReason, PROVIDER_LABEL, type Provider, type QuotaWindow, type Run, type RunStatus, type TaskStatus } from '@adm/shared';
import { type ButtonHTMLAttributes, type ReactNode, useEffect, useState } from 'react';
import { Link } from './router.tsx';

export const STATUS: Record<RunStatus, { label: string; tone: string }> = {
  QUEUED: { label: 'รอคิว', tone: 'text-soft' },
  RUNNING: { label: 'กำลังรัน', tone: 'text-codex' },
  FINISHED: { label: 'จบแล้ว', tone: 'text-good' },
  FAILED: { label: 'ไม่สำเร็จ', tone: 'text-bad' },
  CANCELLED: { label: 'ยกเลิก', tone: 'text-soft' },
  TIMED_OUT: { label: 'หมดเวลา', tone: 'text-warn' },
  INTERRUPTED: { label: 'ถูกขัดจังหวะ', tone: 'text-warn' },
};
export const TASK: Record<TaskStatus, { label: string; tone: string }> = {
  BACKLOG: { label: 'รอทำ', tone: 'text-soft' },
  RUNNING: { label: 'กำลังทำ', tone: 'text-codex' },
  BLOCKED: { label: 'ติดอยู่', tone: 'text-bad' },
  REVIEW: { label: 'รอตรวจ', tone: 'text-warn' },
  COMPLETED: { label: 'เสร็จแล้ว', tone: 'text-good' },
  CANCELLED: { label: 'ยกเลิกแล้ว', tone: 'text-soft' },
};
export const AVAILABILITY: Record<Availability, { label: string; tone: string }> = {
  AVAILABLE: { label: 'พร้อมใช้', tone: 'text-good' },
  BUSY: { label: 'กำลังทำงาน', tone: 'text-codex' },
  QUOTA_EXHAUSTED: { label: 'โควตาหมด', tone: 'text-bad' },
  AUTH_REQUIRED: { label: 'ต้อง login', tone: 'text-warn' },
  NOT_INSTALLED: { label: 'ไม่พบโปรแกรม', tone: 'text-soft' },
  PAUSED: { label: 'พักไว้', tone: 'text-soft' },
  ERROR: { label: 'มีปัญหา', tone: 'text-bad' },
  UNKNOWN: { label: 'ไม่ทราบสถานะ', tone: 'text-soft' },
};
export const REASON: Record<FailReason, string> = {
  USAGE_LIMIT: 'ถึงขีดจำกัดของแพ็กเกจแล้ว งานใหม่ของ agent นี้จะรอจนโควตารีเซ็ต',
  AUTH: 'ยังไม่ได้ login หรือ login หมดอายุ ให้ login ในโปรแกรมของ agent แล้วกดตรวจใหม่ที่หน้า Agents',
  MODEL: 'ใช้โมเดลนี้ไม่ได้ เลือกโมเดลอื่นแล้วลองใหม่',
  TEMPORARY: 'ปัญหาชั่วคราวของเครือข่ายหรือผู้ให้บริการ ลองรันอีกครั้ง',
  NO_RESULT: 'โปรแกรมจบโดยไม่ส่งผลลัพธ์',
  NOT_INSTALLED: 'เปิดโปรแกรมของ agent ไม่ได้',
  NOT_READY: 'เตรียมงานก่อนรันไม่สำเร็จ',
  CHECK: 'โค้ดชุดนี้ไม่ผ่านการตรวจ',
  OTHER: 'เกิดข้อผิดพลาด',
};

export const when = (iso: string) => new Date(iso).toLocaleString('th-TH', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
export const count = (value: number) => value.toLocaleString('en-US');
export function duration(ms: number) {
  const seconds = Math.max(0, Math.round(ms / 1000));
  return seconds < 60 ? `${seconds} วิ` : `${Math.floor(seconds / 60)} นาที ${seconds % 60} วิ`;
}
/** Counts on while a run is going. */
export function Took({ run }: { run: Run }) {
  const [now, setNow] = useState(() => Date.now());
  const going = Boolean(run.startedAt && !run.endedAt);
  useEffect(() => {
    if (!going) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [going]);
  return <>{run.startedAt ? duration((run.endedAt ? Date.parse(run.endedAt) : now) - Date.parse(run.startedAt)) : '–'}</>;
}

export function Button({ look = 'plain', className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { look?: 'main' | 'plain' | 'danger' }) {
  const looks = { main: 'bg-ink text-ground border-ink hover:opacity-85', plain: 'border-line bg-panel hover:border-soft', danger: 'border-bad text-bad hover:bg-bad hover:text-ground' };
  return <button type="button" className={`rounded-md border px-3.5 py-1.5 font-medium whitespace-nowrap transition-colors ${looks[look]} ${className}`} {...rest} />;
}
export const Mark = ({ provider }: { provider: Provider }) => <span aria-hidden className={`inline-block size-2.5 shrink-0 rounded-[3px] ${provider === 'claude' ? 'bg-claude' : 'bg-codex'}`} />;
const State = ({ label, tone, live }: { label: string; tone: string; live: boolean }) => (
  <span className={`inline-flex items-center gap-1.5 font-medium whitespace-nowrap ${tone}`}>
    <span aria-hidden className={`size-2 rounded-full bg-current ${live ? 'live' : ''}`} />
    {label}
  </span>
);
export const Status = ({ status }: { status: RunStatus }) => <State {...STATUS[status]} live={status === 'RUNNING'} />;
export const TaskState = ({ status }: { status: TaskStatus }) => <State {...TASK[status]} live={status === 'RUNNING'} />;
/** Copies a text, and says so for a moment. */
export function Copy({ text, children = 'คัดลอก' }: { text: string; children?: ReactNode }) {
  const [copied, setCopied] = useState(false);
  return <Button onClick={() => void navigator.clipboard.writeText(text).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1500)))}>{copied ? 'คัดลอกแล้ว' : children}</Button>;
}
export const Trouble = ({ children }: { children: ReactNode }) => <p role="alert" className="rounded-md border border-bad/50 bg-bad/8 px-3 py-2 text-bad">{children}</p>;
export const Fact = ({ name, children }: { name: string; children: ReactNode }) => <div className="grid gap-0.5"><dt className="text-[13px] text-soft">{name}</dt><dd className="min-w-0 break-words">{children}</dd></div>;
export const Label = ({ text, children }: { text: string; children: ReactNode }) => (
  <label className="grid content-start gap-1"><span className="text-[13px] text-soft">{text}</span>{children}</label>
);

const WINDOW = { five_hour: '5 ชม.', seven_day: 'สัปดาห์', other: 'อื่นๆ' };
export function Quota({ windows, tight }: { windows: QuotaWindow[]; tight?: boolean }) {
  return (
    <div className="grid gap-1.5">
      {windows.map((window) => (
        <div key={`${window.name}${window.minutes}`} className="grid grid-cols-[3.6rem_1fr_2.6rem] items-center gap-2 text-[12px] leading-4" title={window.resetsAt ? `รีเซ็ต ${when(window.resetsAt)}` : undefined}>
          <span className="text-soft">{WINDOW[window.name]}</span>
          <span className="h-1.5 overflow-hidden rounded-full bg-line"><span className={`block h-full rounded-full ${window.usedPercent >= 90 ? 'bg-bad' : window.usedPercent >= 70 ? 'bg-warn' : 'bg-soft'}`} style={{ width: `${Math.min(100, window.usedPercent)}%` }} /></span>
          <span className="text-right tabular-nums">{window.usedPercent}%</span>
          {!tight && window.resetsAt && <span className="col-span-2 col-start-2 text-soft">รีเซ็ต {when(window.resetsAt)}</span>}
        </div>
      ))}
    </div>
  );
}

/** What a run is about, in one line. */
export const titleOf = ({ kind, prompt }: Run) => (kind === 'work' ? (/^# Task (#\d+: .*)/.exec(prompt)?.[1] ?? prompt) : kind === 'check' ? `ตรวจ: ${prompt}` : prompt);
export function RunRows({ runs, names }: { runs: Run[]; names?: Map<string, string> }) {
  return (
    <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-panel">
      {runs.map((run) => (
        <li key={run.id}>
          <Link to={`/runs/${run.id}`} className="grid grid-cols-[7.5rem_minmax(0,1fr)] items-center gap-x-4 px-4 py-2.5 hover:bg-sunk md:grid-cols-[7.5rem_minmax(0,1fr)_auto]">
            <Status status={run.status} />
            <span className="truncate">{titleOf(run)}</span>
            <span className="col-start-2 flex items-center gap-2 text-[13px] text-soft md:col-start-3">
              {names && <span className="max-w-40 truncate">{names.get(run.projectId)}</span>}
              {run.provider && <><Mark provider={run.provider} /><span title={PROVIDER_LABEL[run.provider]}>{run.model}</span></>}
              <span className="tabular-nums"><Took run={run} /></span>
              <time dateTime={run.createdAt} className="tabular-nums">{when(run.createdAt)}</time>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
