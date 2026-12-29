import { type AgentView, PRIORITIES, type Priority, type Task, type TaskInput } from '@adm/shared';
import { type FormEvent, useEffect, useState } from 'react';
import { AgentPicker, type Choice, useChoice } from '../agent-picker.tsx';
import { api, messageOf } from '../api.ts';
import { go } from '../router.tsx';
import { Button, Label, Trouble } from '../ui.tsx';

interface Draft {
  title: string;
  description: string;
  acceptance: string;
  files: string;
  priority: Priority;
}
const EMPTY: Draft = { title: '', description: '', acceptance: '', files: '', priority: 'NORMAL' };
const PRIORITY: Record<Priority, string> = { HIGH: 'สูง', NORMAL: 'ปกติ', LOW: 'ต่ำ' };
const toInput = ({ files, ...draft }: Draft, choice: Choice): TaskInput => ({ ...draft, ...choice, files: files.split('\n').map((file) => file.trim()).filter(Boolean) });

function Fields({ draft, change }: { draft: Draft; change: (draft: Draft) => void }) {
  const field = (name: keyof Draft) => ({ value: draft[name], onChange: (event: { target: { value: string } }) => change({ ...draft, [name]: event.target.value }) });
  return (
    <>
      <Label text="ชื่องาน"><input required autoFocus maxLength={150} {...field('title')} /></Label>
      <Label text="รายละเอียด agent จะเห็นข้อความนี้ตามที่เขียน"><textarea rows={7} maxLength={20_000} className="resize-y" {...field('description')} /></Label>
      <Label text="ถือว่าเสร็จเมื่อ (ไม่บังคับ)"><textarea rows={3} maxLength={5000} className="resize-y" {...field('acceptance')} /></Label>
      <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_9rem]">
        <Label text="ไฟล์ที่คาดว่าจะแก้ บรรทัดละไฟล์หรือโฟลเดอร์ (ไม่บังคับ) แอปจะเตือนเมื่อมีการแก้ไฟล์อื่น"><textarea rows={3} spellCheck={false} className="resize-y font-mono text-[13px]" {...field('files')} /></Label>
        <Label text="ความสำคัญ"><select {...field('priority')}>{PRIORITIES.map((value) => <option key={value} value={value}>{PRIORITY[value]}</option>)}</select></Label>
      </div>
    </>
  );
}

export function NewTask({ projectId, agents }: { projectId: string; agents: AgentView[] }) {
  const store = `task:${projectId}`;
  const [draft, setDraft] = useState<Draft>(() => ({ ...EMPTY, ...JSON.parse(sessionStorage.getItem(store) ?? '{}') }));
  const picker = useChoice(agents);
  const [busy, setBusy] = useState(false);
  const [trouble, setTrouble] = useState('');
  useEffect(() => sessionStorage.setItem(store, JSON.stringify(draft)), [store, draft]);
  async function create(start: boolean) {
    if (busy || !picker.choice || !draft.title.trim()) return;
    setBusy(true);
    setTrouble('');
    try {
      const { id } = await api<Task>('/tasks', 'POST', { projectId, ...toInput(draft, picker.choice) });
      // When it cannot start, the page of the task says why as soon as it is tried again there.
      if (start) await api(`/tasks/${id}/start`, 'POST', picker.choice).catch(() => {});
      sessionStorage.removeItem(store);
      go(`/tasks/${id}`);
    } catch (error) {
      setTrouble(messageOf(error));
      setBusy(false);
    }
  }
  return (
    <form onSubmit={(event: FormEvent) => (event.preventDefault(), void create(true))} onKeyDown={(event) => event.key === 'Enter' && (event.ctrlKey || event.metaKey) && void create(true)} className="grid max-w-4xl gap-4 rounded-lg border border-line bg-panel p-5">
      <h2>สร้างงาน</h2>
      <Fields draft={draft} change={setDraft} />
      <AgentPicker {...picker} />
      {trouble && <Trouble>{trouble}</Trouble>}
      <div className="flex flex-wrap gap-2">
        <Button look="main" type="submit" disabled={busy || !picker.choice || !draft.title.trim()} title="Ctrl+Enter">สร้างและเริ่มเลย</Button>
        <Button disabled={busy || !picker.choice || !draft.title.trim()} onClick={() => void create(false)}>สร้างไว้ก่อน</Button>
      </div>
    </form>
  );
}
export function EditTask({ task, saved, close }: { task: Task; saved: () => void; close: () => void }) {
  const [draft, setDraft] = useState<Draft>({ title: task.title, description: task.description, acceptance: task.acceptance, priority: task.priority, files: task.files.join('\n') });
  const [trouble, setTrouble] = useState('');
  async function save(event: FormEvent) {
    event.preventDefault();
    const { provider, model, effort } = task;
    await api(`/tasks/${task.id}`, 'PUT', toInput(draft, { provider, model, effort })).then(saved, (error) => setTrouble(messageOf(error)));
  }
  return (
    <form onSubmit={save} className="grid gap-4 rounded-lg border border-line bg-panel p-5">
      <h2>แก้รายละเอียดงาน</h2>
      <Fields draft={draft} change={setDraft} />
      {trouble && <Trouble>{trouble}</Trouble>}
      <div className="flex gap-2"><Button look="main" type="submit" disabled={!draft.title.trim()}>บันทึก</Button><Button onClick={close}>ปิด</Button></div>
    </form>
  );
}
