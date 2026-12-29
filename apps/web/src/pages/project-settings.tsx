import type { ProjectDetail } from '@adm/shared';
import { type FormEvent, useState } from 'react';
import { api, messageOf } from '../api.ts';
import { go } from '../router.tsx';
import { Button, Label, Trouble } from '../ui.tsx';

export function ProjectSettings({ project, saved }: { project: ProjectDetail; saved: (project: ProjectDetail) => void }) {
  const [setup, setSetup] = useState(project.setupCommand);
  const [check, setCheck] = useState(project.checkCommand);
  const [said, setSaid] = useState<{ ok: boolean; text: string }>();
  const { suggested, branches, git } = project;
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      saved(await api<ProjectDetail>(`/projects/${project.id}`, 'PUT', { name: form.get('name'), description: form.get('description'), baseBranch: form.get('baseBranch') || null, setupCommand: setup, checkCommand: check, autoCheck: form.has('autoCheck') }));
      setSaid({ ok: true, text: 'บันทึกแล้ว' });
    } catch (error) {
      setSaid({ ok: false, text: messageOf(error) });
    }
  }
  async function remove() {
    if (!confirm(`นำ "${project.name}" ออกจากแอป พร้อมงานและประวัติการรันทั้งหมด?\n\nโฟลเดอร์ ไฟล์ และ branch ในเครื่องจะไม่ถูกแตะ`)) return;
    await api(`/projects/${project.id}`, 'DELETE').then(() => go('/'), (error) => setSaid({ ok: false, text: messageOf(error) }));
  }
  const suggest = (text: string, now: string, use: (text: string) => void) => text && text !== now && <button type="button" className="justify-self-start text-[13px] text-codex hover:underline" onClick={() => (use(text), setSaid(undefined))}>ใช้ค่าที่แนะนำ: <code className="font-mono">{text}</code></button>;
  return (
    <div className="grid max-w-2xl gap-6">
      <form onSubmit={save} onChange={() => setSaid(undefined)} className="grid gap-4 rounded-lg border border-line bg-panel p-5">
        <Label text="ชื่อ"><input name="name" required maxLength={80} defaultValue={project.name} /></Label>
        <Label text="คำอธิบาย"><input name="description" maxLength={500} defaultValue={project.description} /></Label>
        <Label text="Branch ที่งานใหม่เริ่มจาก">
          <select name="baseBranch" defaultValue={project.baseBranch ?? ''}>
            {!project.baseBranch && <option value="">branch ที่เปิดอยู่ตอนเริ่มงานแรก{git?.branch && ` (ตอนนี้ ${git.branch})`}</option>}
            {branches.map((branch) => <option key={branch}>{branch}</option>)}
          </select>
        </Label>
        <fieldset className="grid gap-3 border-t border-line pt-4">
          <legend className="float-left mb-1 font-semibold">การตรวจงาน</legend>
          <p className="clear-both text-[13px] text-soft">รันในโฟลเดอร์ของงานหลังจาก agent แก้โค้ด ถ้าจบด้วยรหัส 0 ถือว่าผ่าน</p>
          <div className="grid gap-1"><Label text="คำสั่งตรวจ เช่น typecheck, lint, test"><input value={check} onChange={(event) => setCheck(event.target.value)} maxLength={300} spellCheck={false} className="font-mono" /></Label>{suggest(suggested.check, check, setCheck)}</div>
          <div className="grid gap-1"><Label text="คำสั่งเตรียมโฟลเดอร์ รันก่อนตรวจครั้งแรก และเมื่อรายการแพ็กเกจเปลี่ยน"><input value={setup} onChange={(event) => setSetup(event.target.value)} maxLength={300} spellCheck={false} className="font-mono" /></Label>{suggest(suggested.setup, setup, setSetup)}</div>
          <label className="flex cursor-pointer items-center gap-2"><input type="checkbox" name="autoCheck" defaultChecked={project.autoCheck} />ตรวจให้เองทุกครั้งที่ agent ทำเสร็จ</label>
          <p className="text-[13px] text-warn">คำสั่งเหล่านี้รันโค้ดที่ agent เขียนด้วยสิทธิ์ของคุณ ไม่มี sandbox กั้น ถ้าไม่แน่ใจให้ดูการเปลี่ยนแปลงก่อนแล้วกดตรวจเอง</p>
        </fieldset>
        <div className="flex items-center gap-3"><Button look="main" type="submit">บันทึก</Button>{said?.ok && <span role="status" className="text-good">{said.text}</span>}</div>
        {said && !said.ok && <Trouble>{said.text}</Trouble>}
      </form>
      <div><Button look="danger" onClick={remove}>นำโปรเจกต์ออกจากแอป</Button></div>
    </div>
  );
}
