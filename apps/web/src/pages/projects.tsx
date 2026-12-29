import type { ProjectView } from '@adm/shared';
import { type FormEvent, useState } from 'react';
import { api, messageOf, useApi } from '../api.ts';
import { go, Link } from '../router.tsx';
import { Button, Label, Trouble } from '../ui.tsx';

export function Projects() {
  const { data, error } = useApi<ProjectView[]>('/projects');
  const [open, setOpen] = useState(false);
  const adding = open || data?.length === 0;
  return (
    <div className="grid gap-5">
      <header className="flex items-center justify-between gap-4">
        <h1>โปรเจกต์</h1>
        {!adding && data && <Button look="main" onClick={() => setOpen(true)}>เพิ่มโปรเจกต์</Button>}
      </header>
      {error && <Trouble>{error.message}</Trouble>}
      {adding && <Add first={data?.length === 0} close={() => setOpen(false)} />}
      {data && data.length > 0 && (
        <ul className="grid gap-3 xl:grid-cols-2">
          {data.map((project) => (
            <li key={project.id}>
              <Link to={`/projects/${project.id}`} className="grid h-full content-start gap-1 rounded-lg border border-line bg-panel px-5 py-4 hover:border-soft">
                <span className="flex items-baseline justify-between gap-3"><h2 className="truncate">{project.name}</h2>{project.git && <Changes count={project.git.changedFiles} />}</span>
                <span className="truncate font-mono text-[12.5px] text-soft">{project.path}</span>
                {project.git ? <span className="truncate text-[13px]"><b className="font-medium">{project.git.branch ?? 'detached'}</b> <span className="text-soft">{project.git.head} {project.git.headSubject}</span></span> : <span className="text-bad">{project.problem}</span>}
                {project.stack.length > 0 && <span className="text-[13px] text-soft">{project.stack.join(', ')}</span>}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
export const Changes = ({ count }: { count: number }) => <span className={`text-[13px] whitespace-nowrap ${count ? 'text-warn' : 'text-soft'}`}>{count ? `ยังไม่ commit ${count} ไฟล์` : 'ไม่มีไฟล์ค้าง'}</span>;

function Add({ first, close }: { first: boolean; close: () => void }) {
  const [trouble, setTrouble] = useState('');
  const [busy, setBusy] = useState(false);
  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setTrouble('');
    try {
      const project = await api<ProjectView>('/projects', 'POST', Object.fromEntries(new FormData(event.currentTarget)));
      go(`/projects/${project.id}`);
    } catch (error) {
      setTrouble(messageOf(error));
      setBusy(false);
    }
  }
  return (
    <form onSubmit={add} className="grid gap-4 rounded-lg border border-line bg-panel p-5">
      <div>
        <h2>{first ? 'เริ่มจากเพิ่ม repository แรก' : 'เพิ่มโปรเจกต์'}</h2>
        <p className="text-soft">การเพิ่มคือการอนุญาตให้ agent อ่าน repository นี้ แอปจะไม่แก้ไฟล์ในโฟลเดอร์</p>
      </div>
      <Label text="โฟลเดอร์ของ Git repository"><input name="path" required autoFocus spellCheck={false} placeholder="D:\work\my-app" className="font-mono" /></Label>
      <div className="grid gap-4 md:grid-cols-2">
        <Label text="ชื่อ (เว้นว่างเพื่อใช้ชื่อโฟลเดอร์)"><input name="name" maxLength={80} /></Label>
        <Label text="คำอธิบาย (ไม่บังคับ)"><input name="description" maxLength={500} /></Label>
      </div>
      {trouble && <Trouble>{trouble}</Trouble>}
      <div className="flex gap-2"><Button look="main" type="submit" disabled={busy}>{busy ? 'กำลังตรวจ repository' : 'เพิ่มโปรเจกต์'}</Button>{!first && <Button onClick={close}>ปิด</Button>}</div>
    </form>
  );
}
