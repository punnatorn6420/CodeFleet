import { type AgentView, INTEGRATION_BRANCH, isActive, PROVIDER_LABEL, type Run, type TaskDeed, type TaskEntry, type TaskView } from '@adm/shared';
import { type ReactNode, type RefObject, useEffect, useRef, useState } from 'react';
import { AgentPicker, type Choice, useChoice } from '../agent-picker.tsx';
import { api, messageOf, useAgents, useApi, useRun, useTask } from '../api.ts';
import { DiffView, Flags, Name, Numbers } from '../diff-view.tsx';
import { Log } from '../log.tsx';
import { Prose } from '../prose.tsx';
import { Link } from '../router.tsx';
import { Button, count, Fact, Mark, Status, TaskState, Took, Trouble, when } from '../ui.tsx';
import type { FilePatch } from '@adm/shared';
import { EditTask } from './task-form.tsx';

type Act = (deed: string, body?: object) => Promise<boolean>;
interface Controls {
  task: TaskView;
  agents: AgentView[];
  busy: boolean;
  act: Act;
  note: string;
  setNote: (note: string) => void;
  noteBox: RefObject<HTMLTextAreaElement | null>;
}

export function Task({ id }: { id: string }) {
  const { task, error, reload, set } = useTask(id);
  const { agents } = useAgents();
  const [note, setNote] = useState(() => sessionStorage.getItem(`note:${id}`) ?? '');
  const [asking, setAsking] = useState(false);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [trouble, setTrouble] = useState('');
  const noteBox = useRef<HTMLTextAreaElement>(null);
  useEffect(() => sessionStorage.setItem(`note:${id}`, note), [id, note]);
  if (!task || !agents) return error ? <Trouble>{error.message}</Trouble> : null;

  const act: Act = async (deed, body) => {
    setBusy(true);
    setTrouble('');
    try {
      const answer = await api<TaskView | Run>(`/tasks/${id}/${deed}`, 'POST', body);
      if ('log' in answer) set(answer);
      else await reload();
      if (deed === 'start') (setNote(''), setAsking(false));
      return true;
    } catch (reason) {
      setTrouble(messageOf(reason));
      await reload();
      return false;
    } finally {
      setBusy(false);
    }
  };
  const { status, work } = task;
  const active = task.runs.find((run) => isActive(run.status));
  const spoken = task.runs.find(({ kind, result }) => kind === 'work' && result);
  const open = ['BACKLOG', 'BLOCKED', 'REVIEW'].includes(status) && !active;
  function refer(path: string, line: number) {
    setAsking(true);
    setNote(`${note.trimEnd()}${note.trim() ? '\n' : ''}- ${path}:${line} `);
    setTimeout(() => noteBox.current?.focus());
  }
  const controls: Controls = { task, agents, busy, act, note, setNote, noteBox };
  return (
    <div className="grid gap-5">
      <header className="grid gap-1">
        <Link to={`/projects/${task.projectId}`} className="justify-self-start text-[13px] text-codex hover:underline">{task.project.name}</Link>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1"><h1 className="min-w-0 break-words"><span className="font-normal text-soft">#{task.number}</span> {task.title}</h1><TaskState status={status} /></div>
      </header>
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_23rem]">
        <aside className="grid gap-4 xl:sticky xl:top-6 xl:order-last xl:max-h-[calc(100vh-3rem)] xl:overflow-y-auto">
          {trouble && <Trouble>{trouble}</Trouble>}
          <Next key={status} {...controls} active={active} asking={asking} setAsking={setAsking} />
          {work && work.overlaps.length > 0 && <Overlaps work={work} />}
          <div className="max-xl:hidden"><Facts task={task} /></div>
        </aside>
        <div className="grid min-w-0 content-start gap-6">
          {active && <Following run={active} />}
          {spoken && !(active?.kind === 'work') && <Section title={`คำตอบของ ${PROVIDER_LABEL[spoken.provider!]}`}><div className="rounded-lg border border-line bg-panel px-5 py-4"><Prose text={spoken.result!} /></div></Section>}
          {task.check?.reason === 'CHECK' && !active && <Following run={task.check} />}
          {task.workProblem && <Trouble>{task.workProblem}</Trouble>}
          {work && work.files.length > 0 && (status === 'RUNNING' ? <Touched work={work} /> : <Work id={id} at={`${work.head}.${work.behind}`} onPick={status === 'REVIEW' && !active ? refer : undefined} />)}
          {editing ? <EditTask task={task} saved={() => (setEditing(false), void reload())} close={() => setEditing(false)} /> : <Details task={task} edit={open ? () => setEditing(true) : undefined} />}
          <div className="xl:hidden"><Facts task={task} /></div>
          <History task={task} />
        </div>
      </div>
    </div>
  );
}
const Section = ({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) => <section className="grid min-w-0 gap-2"><div className="flex items-baseline justify-between gap-3"><h2>{title}</h2>{aside}</div>{children}</section>;
const Panel = ({ children, tone = 'border-line bg-panel' }: { children: ReactNode; tone?: string }) => <section className={`grid min-w-0 gap-3 rounded-lg border px-4 py-3.5 ${tone}`}>{children}</section>;

// What the user can do now.

function Next({ active, asking, setAsking, ...controls }: Controls & { active?: Run; asking: boolean; setAsking: (on: boolean) => void }) {
  const { task, busy, act } = controls;
  const { status, work } = task;
  const [trouble, setTrouble] = useState('');
  const giveUp = () => confirm(`ยกเลิกงานนี้?\n\n${work?.files.length ? `สิ่งที่ทำไว้จะอยู่บน branch ${task.branch} ส่วนโฟลเดอร์ของงานจะถูกลบ` : 'งานจะถูกย้ายไปที่รายการยกเลิก'}`) && void act('abandon');
  const drop = <button type="button" disabled={busy} onClick={giveUp} className="justify-self-start text-[13px] text-soft hover:text-bad">ยกเลิกงานนี้</button>;

  if (active)
    return (
      <Panel>
        <p className="flex items-center gap-2 font-medium">{active.provider && <Mark provider={active.provider} />}{active.provider ? PROVIDER_LABEL[active.provider] : 'การตรวจ'} {active.status === 'QUEUED' ? 'รอคิวอยู่' : <span>ทำมาแล้ว <span className="tabular-nums"><Took run={active} /></span></span>}</p>
        {active.status === 'QUEUED' && <p className="text-[13px] text-soft">{controls.agents.find(({ provider }) => provider === active.provider)?.availability === 'QUOTA_EXHAUSTED' ? 'จะเริ่มเองเมื่อโควตารีเซ็ต หรือเอาออกจากคิวแล้วให้ agent อื่นทำ' : 'จะเริ่มเองเมื่อการรันก่อนหน้าจบ เปลี่ยนจำนวนที่รันพร้อมกันได้ในหน้าตั้งค่า'}</p>}
        {trouble && <Trouble>{trouble}</Trouble>}
        <Button look="danger" disabled={busy} onClick={() => void api(`/runs/${active.id}/cancel`, 'POST').catch((error) => setTrouble(messageOf(error)))}>{active.status === 'QUEUED' ? 'เอาออกจากคิว' : 'หยุด'}</Button>
        {active.kind === 'work' && active.status === 'RUNNING' && <p className="text-[13px] text-soft">ถ้าหยุด สิ่งที่แก้ไปแล้วจะยังอยู่ และให้ agent ตัวไหนทำต่อก็ได้</p>}
      </Panel>
    );
  if (status === 'COMPLETED')
    return (
      <Panel tone="border-good/50 bg-good/8">
        <p>อนุมัติแล้ว อยู่บน <code className="font-mono text-[12.5px]">{INTEGRATION_BRANCH}</code> เป็น commit <code className="font-mono text-[12.5px]">{task.mergedCommit?.slice(0, 8)}</code></p>
        {task.worktree && <Leftover />}
      </Panel>
    );
  if (status === 'CANCELLED')
    return (
      <Panel>
        <p>{task.branch ? <>ยกเลิกแล้ว สิ่งที่ทำไว้อยู่บน branch <code className="font-mono text-[12.5px] wrap-anywhere">{task.branch}</code></> : 'ยกเลิกแล้ว'}</p>
        {task.worktree && <Leftover />}
        <Button disabled={busy} onClick={() => void act('reopen')}>เปิดงานอีกครั้ง</Button>
      </Panel>
    );
  if (status === 'BACKLOG') return <Panel><Order {...controls} label="เริ่มงาน" hint="บอกเพิ่ม (ไม่บังคับ)" />{drop}</Panel>;

  const why = status === 'BLOCKED' && <Panel tone="border-bad/50 bg-bad/8"><p>{task.problem ?? 'งานนี้ยังทำไม่เสร็จ'}</p></Panel>;
  if (task.workProblem) return <>{why}<Panel><p>อ่านงานจาก Git ไม่ได้ จึงตรวจหรืออนุมัติไม่ได้ ยกเลิกแล้วเปิดงานอีกครั้งเพื่อเริ่มใหม่</p>{drop}</Panel></>;
  const { unsaved = [], behind = 0, conflicts = [], files = [], head = '' } = work ?? {};
  if (unsaved.length)
    return (
      <>{why}<Panel tone="border-warn/60 bg-warn/8">
        <p className="font-medium">มีไฟล์ในโฟลเดอร์ของงานที่ยังไม่บันทึก {unsaved.length} ไฟล์</p>
        <ul className="max-h-40 overflow-auto font-mono text-[12.5px] wrap-anywhere">{unsaved.map((file) => <li key={file}>{file}</li>)}</ul>
        <p className="text-[13px] text-soft">อาจมาจากการแก้ด้วยมือหรือจากคำสั่งตรวจ ต้องเลือกก่อนจึงทำขั้นต่อไปได้</p>
        <div className="flex gap-2"><Button look="main" disabled={busy} onClick={() => void act('save')}>รวมเข้างาน</Button><Button look="danger" disabled={busy} onClick={() => confirm(`ทิ้งการเปลี่ยนแปลงใน ${unsaved.length} ไฟล์นี้? เอากลับคืนไม่ได้`) && void act('discard')}>ทิ้ง</Button></div>
      </Panel></>
    );
  const stale = behind > 0 && (
    <Panel tone="border-warn/60 bg-warn/8">
      <p><b className="font-medium">มีงานอื่นได้รับอนุมัติไปหลังจากงานนี้เริ่ม</b> {conflicts.length ? 'และแก้ไฟล์เดียวกัน' : 'รวมเข้ามาก่อนจึงอนุมัติได้ โดยไม่มีไฟล์ชนกัน'}</p>
      {conflicts.length > 0 ? <><ul className="font-mono text-[12.5px] wrap-anywhere">{conflicts.map((file) => <li key={file}>{file}</li>)}</ul><Resolve {...controls} /></> : <Button look="main" disabled={busy} onClick={() => void act('update')}>รวมงานที่อนุมัติแล้วเข้ามา</Button>}
    </Panel>
  );
  if (status === 'BLOCKED')
    return (
      <>
        {why}
        {stale}
        <Panel>
          <Order {...controls} label="ให้ทำต่อ" hint="บอกว่าให้ทำอะไรต่อ (ไม่บังคับ)" />
          {files.length > 0 && <Button disabled={busy} onClick={() => void act('review')}>ใช้เท่าที่ทำได้ ไปขั้นตรวจงาน</Button>}
          {drop}
        </Panel>
      </>
    );
  const passed = task.check?.status === 'FINISHED';
  const free = passed || !task.project.checkCommand;
  return (
    <>
      {stale}
      <Panel>
        <Checked {...controls} fix={() => (setAsking(true), controls.setNote(controls.note || 'การตรวจไม่ผ่าน แก้ให้ผ่านโดยไม่ลดการทดสอบ'), setTimeout(() => controls.noteBox.current?.focus()))} />
        <Button look={free ? 'main' : 'danger'} disabled={busy || behind > 0} onClick={() => (free || confirm('อนุมัติทั้งที่โค้ดชุดนี้ยังไม่ผ่านการตรวจ?')) && void act('approve', { head, unchecked: !free })}>{free ? 'อนุมัติ' : 'อนุมัติโดยไม่ผ่านการตรวจ'}</Button>
        <p className="text-[13px] text-soft">รวมเป็นหนึ่ง commit บน {INTEGRATION_BRANCH} ส่วน {task.project.baseBranch ?? 'branch หลัก'} ไม่เปลี่ยน</p>
      </Panel>
      <Panel>
        {asking ? <Order {...controls} label="ส่งให้แก้" hint="ต้องแก้อะไร" required /> : <Button onClick={() => (setAsking(true), setTimeout(() => controls.noteBox.current?.focus()))}>ขอให้แก้</Button>}
        {drop}
      </Panel>
    </>
  );
}
const Leftover = () => <p className="text-[13px] text-warn">ลบโฟลเดอร์ของงานยังไม่ได้ อาจมีโปรแกรมเปิดอยู่ แอปจะลองอีกครั้งเมื่อเปิดครั้งหน้า</p>;

/** Who shall go on: another agent when the limit of the one before is reached. */
function firstChoice({ provider, model, effort }: TaskView, agents: AgentView[]): Choice {
  const other = agents.find((agent) => agent.provider !== provider && ['AVAILABLE', 'BUSY'].includes(agent.availability));
  return other && agents.some((agent) => agent.provider === provider && agent.availability === 'QUOTA_EXHAUSTED') ? { provider: other.provider, model: '', effort: null } : { provider, model, effort };
}
/** Picks an agent, tells it something and sends it off. */
function Order({ task, agents, busy, act, note, setNote, noteBox, label, hint, required = false }: Controls & { label: string; hint: string; required?: boolean }) {
  const picker = useChoice(agents, firstChoice(task, agents));
  const ready = Boolean(!busy && picker.choice && (!required || note.trim()));
  const send = () => ready && void act('start', { ...picker.choice, note });
  return (
    <form className="grid min-w-0 gap-3" onSubmit={(event) => (event.preventDefault(), send())}>
      <label className="grid gap-1"><span className="text-[13px] text-soft">{hint}</span>
        <textarea ref={noteBox} rows={4} maxLength={20_000} value={note} onChange={(event) => setNote(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && (event.ctrlKey || event.metaKey) && send()} className="resize-y" />
      </label>
      <AgentPicker {...picker} narrow />
      <Button look="main" type="submit" disabled={!ready} title="Ctrl+Enter">{label}</Button>
      {picker.choice && <Preview id={task.id} choice={picker.choice} note={note} />}
    </form>
  );
}
function Resolve({ task, agents, busy, act }: Controls) {
  const picker = useChoice(agents, firstChoice(task, agents));
  return (
    <>
      <AgentPicker {...picker} narrow />
      <Button look="main" disabled={busy || !picker.choice} onClick={() => void act('start', { ...picker.choice, resolve: true })}>ให้ agent รวมและแก้ไฟล์ที่ชนกัน</Button>
      <p className="text-[13px] text-soft">ถ้าแก้ไม่ครบ งานจะกลับมาเป็นเหมือนตอนนี้</p>
    </>
  );
}
function Preview({ id, choice, note }: { id: string; choice: Choice; note: string }) {
  const [text, setText] = useState('');
  const box = useRef<HTMLDialogElement>(null);
  async function show() {
    setText('');
    box.current?.showModal();
    setText(await api<{ text: string }>(`/tasks/${id}/brief`, 'POST', { provider: choice.provider, note }).then((answer) => answer.text, messageOf));
  }
  return (
    <>
      <button type="button" className="justify-self-start text-[13px] text-codex hover:underline" onClick={() => void show()}>ดูข้อความที่จะส่งให้ agent</button>
      <dialog ref={box} className="m-auto max-h-[86vh] w-[min(56rem,94vw)] rounded-lg border border-line bg-panel p-0 text-ink backdrop:bg-black/50">
        <div className="sticky top-0 flex items-center justify-between gap-3 border-b border-line bg-panel px-5 py-3"><h2>ข้อความที่จะส่งให้ {PROVIDER_LABEL[choice.provider]} {text && <span className="font-normal text-soft">{count(text.length)} ตัวอักษร</span>}</h2><Button onClick={() => box.current?.close()}>ปิด</Button></div>
        <pre className="px-5 py-4 font-mono text-[12.5px] leading-5 break-words whitespace-pre-wrap">{text || 'กำลังรวบรวม'}</pre>
      </dialog>
    </>
  );
}
function Checked({ task, busy, act, fix }: Controls & { fix: () => void }) {
  const { check, project } = task;
  if (!project.checkCommand) return <p className="text-[13px] text-soft">โปรเจกต์นี้ยังไม่มีคำสั่งตรวจ <Link to={`/projects/${project.id}/settings`} className="text-codex hover:underline">ตั้งคำสั่งตรวจ</Link></p>;
  const again = <Button disabled={busy} onClick={() => void act('check')}>{check ? 'ตรวจอีกครั้ง' : 'รันการตรวจ'}</Button>;
  const ok = check?.status === 'FINISHED';
  if (!check || !(ok || check.reason === 'CHECK'))
    return (
      <div className="grid gap-1">
        <div className="flex flex-wrap items-center justify-between gap-2"><span>{check ? 'ครั้งล่าสุดตรวจไม่จบ' : 'ยังไม่ได้ตรวจโค้ดชุดนี้'}</span>{again}</div>
        {check?.message && <p className="text-[13px] text-soft">{check.message}</p>}
      </div>
    );
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2"><span className={`font-medium ${ok ? 'text-good' : 'text-bad'}`}>{ok ? 'ผ่านการตรวจ' : 'ไม่ผ่านการตรวจ'} <Link to={`/runs/${check.id}`} className="font-normal text-codex hover:underline">ดูผล</Link></span>{again}</div>
      {!ok && <button type="button" className="justify-self-start text-[13px] text-codex hover:underline" onClick={fix}>ให้ agent แก้ตามผลการตรวจ</button>}
    </div>
  );
}

// What there is to see.

function Following({ run }: { run: Run }) {
  const live = useRun(run.id);
  return (
    <Section title={run.kind === 'check' ? 'ผลการตรวจ' : `${PROVIDER_LABEL[run.provider!]} กำลังทำ`} aside={<Link to={`/runs/${run.id}`} className="text-[13px] text-codex hover:underline">เปิดเต็มหน้า</Link>}>
      {live.lost && isActive(run.status) && <Trouble>ขาดการเชื่อมต่อกับแอป กำลังลองใหม่</Trouble>}
      <Log items={live.items} run={live.run ?? run} tall={run.kind === 'work'} />
    </Section>
  );
}
/** Whoever of them is approved later has to bring both together. */
const Overlaps = ({ work }: { work: NonNullable<TaskView['work']> }) => (
  <Panel tone="border-warn/60 bg-warn/8">
    {work.overlaps.map(({ id, number, title, files }) => <p key={id} className="break-words"><Link to={`/tasks/${id}`} className="underline">งาน #{number} {title}</Link> แก้ไฟล์เดียวกัน: <span className="font-mono text-[12.5px] wrap-anywhere">{files.slice(0, 5).join(', ')}{files.length > 5 && ` และอีก ${files.length - 5}`}</span></p>)}
  </Panel>
);
const Touched = ({ work }: { work: NonNullable<TaskView['work']> }) => (
  <Section title={`ไฟล์ที่แก้แล้ว ${work.files.length} ไฟล์`}>
    <ul className="divide-y divide-line rounded-lg border border-line bg-panel">{work.files.map((file) => <li key={file.path} className="flex flex-wrap items-center gap-x-3 px-4 py-1.5"><Name path={file.path} /><Flags flags={file.flags} /><span className="ml-auto"><Numbers added={file.added} removed={file.removed} /></span></li>)}</ul>
  </Section>
);
function Work({ id, at, onPick }: { id: string; at: string; onPick?: (path: string, line: number) => void }) {
  const { data: files, error } = useApi<FilePatch[]>(`/tasks/${id}/diff?at=${at}`);
  return <Section title="การเปลี่ยนแปลง">{error ? <Trouble>{error.message}</Trouble> : files && <DiffView files={files} onPick={onPick} />}</Section>;
}
function Details({ task, edit }: { task: TaskView; edit?: () => void }) {
  return (
    <Section title="รายละเอียดงาน" aside={edit && <button type="button" className="text-[13px] text-codex hover:underline" onClick={edit}>แก้</button>}>
      <div className="grid gap-3 rounded-lg border border-line bg-panel px-5 py-4">
        <p className="break-words whitespace-pre-wrap">{task.description || <span className="text-soft">ไม่มีรายละเอียด</span>}</p>
        {task.acceptance && <div><h3 className="text-[13px] text-soft">ถือว่าเสร็จเมื่อ</h3><p className="break-words whitespace-pre-wrap">{task.acceptance}</p></div>}
        {task.files.length > 0 && <div><h3 className="text-[13px] text-soft">ไฟล์ที่คาดว่าจะแก้</h3><p className="font-mono text-[12.5px] wrap-anywhere whitespace-pre-wrap">{task.files.join('\n')}</p></div>}
      </div>
    </Section>
  );
}
function Facts({ task }: { task: TaskView }) {
  const told = task.runs.flatMap(({ usage }) => usage ?? []);
  const sum = (name: 'input' | 'cached' | 'output') => count(told.reduce((all, usage) => all + usage[name], 0));
  return (
    <dl className="grid gap-3 rounded-lg border border-line bg-panel px-4 py-3.5 text-[13px] sm:grid-cols-2 xl:grid-cols-1">
      <Fact name="Agent ล่าสุด"><span className="inline-flex items-center gap-2"><Mark provider={task.provider} />{PROVIDER_LABEL[task.provider]} · {task.model}{task.effort && ` · ${task.effort}`}</span></Fact>
      {task.branch && !task.mergedCommit && <Fact name="Branch"><span className="font-mono text-[12.5px] wrap-anywhere">{task.branch}</span></Fact>}
      {task.worktree && <Fact name="โฟลเดอร์ของงาน"><span className="font-mono text-[12.5px] wrap-anywhere">{task.worktree}</span><a href={`vscode://file/${encodeURI(task.worktree.replaceAll('\\', '/'))}?windowId=_blank`} className="block text-codex hover:underline">เปิดใน VS Code</a></Fact>}
      <Fact name="Token รวมทุกการรัน">{told.length ? <span className="tabular-nums">เข้าใหม่ {sum('input')} · จาก cache {sum('cached')} · ออก {sum('output')}</span> : 'ยังไม่ทราบ'}</Fact>
    </dl>
  );
}

const DEED: Record<TaskDeed, string> = {
  created: 'สร้างงาน', edited: 'แก้รายละเอียด', started: 'ให้ทำ', resolving: 'ให้รวมงานที่อนุมัติแล้ว และแก้ไฟล์ที่ชนกัน', cleaned: 'ลบลิงก์หรือ repository ซ้อน ที่พาออกนอกโฟลเดอร์ของงาน', ended: '', checked: 'ตรวจ', saved: 'รวมไฟล์ที่แก้ด้วยมือเข้างาน', discarded: 'ทิ้งไฟล์ที่ยังไม่บันทึก',
  updated: 'รวมงานที่อนุมัติแล้วเข้ามา', review: 'ส่งไปขั้นตรวจงาน', approved: 'อนุมัติ', abandoned: 'ยกเลิกงาน', reopened: 'เปิดงานอีกครั้ง',
};
function History({ task }: { task: TaskView }) {
  const runs = new Map(task.runs.map((run) => [run.id, run]));
  return (
    <Section title="ประวัติ">
      <ol className="divide-y divide-line rounded-lg border border-line bg-panel">
        {task.log.toReversed().map((entry) => <Entry key={entry.seq} entry={entry} run={entry.runId ? runs.get(entry.runId) : undefined} />)}
      </ol>
    </Section>
  );
}
function Entry({ entry: { at, deed, text }, run }: { entry: TaskEntry; run?: Run }) {
  const who = run?.provider && <span className="inline-flex items-center gap-1.5"><Mark provider={run.provider} />{PROVIDER_LABEL[run.provider]} <span className="text-soft">{run.model}{run.effort && ` · ${run.effort}`}</span></span>;
  return (
    <li className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-x-3 px-4 py-2">
      <time dateTime={at} className="text-[13px] text-soft tabular-nums">{when(at)}</time>
      <div className="grid min-w-0 gap-0.5">
        <p className="flex flex-wrap items-center gap-x-3">
          {deed === 'ended' && run ? <><Status status={run.status} />{who}<span className="text-[13px] text-soft tabular-nums"><Took run={run} /></span></> : <>{DEED[deed]} {who}</>}
          {deed === 'checked' && text && <span className={text === 'ผ่าน' ? 'text-good' : 'text-bad'}>{text}</span>}
          {(deed === 'ended' || deed === 'checked') && run && <Link to={`/runs/${run.id}`} className="text-[13px] text-codex hover:underline">ดูการรัน</Link>}
        </p>
        {text && deed !== 'checked' && <p className="text-[13px] break-words whitespace-pre-wrap text-soft">{text}</p>}
      </div>
    </li>
  );
}
