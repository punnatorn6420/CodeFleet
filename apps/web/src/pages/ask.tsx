import type { AgentView, Run } from '@adm/shared';
import { type FormEvent, useEffect, useState } from 'react';
import { AgentPicker, useChoice } from '../agent-picker.tsx';
import { api, messageOf, useRuns } from '../api.ts';
import { go } from '../router.tsx';
import { Button, RunRows, Trouble } from '../ui.tsx';

const EXAMPLES = [
  ['สรุปโครงสร้าง', 'สรุปโครงสร้างของ repository นี้: แต่ละส่วนทำอะไร เชื่อมกันอย่างไร และรันกับทดสอบอย่างไร อ้างอิง path ของไฟล์จริงทุกข้อ'],
  ['ตรวจว่ามีฟีเจอร์หรือยัง', 'ตรวจว่า repository นี้มีความสามารถต่อไปนี้แล้วหรือยัง แยกเป็น มีแล้ว / มีบางส่วน / ยังไม่มี พร้อมไฟล์และบรรทัดที่เป็นหลักฐาน:\n\n- '],
  ['หาจุดเสี่ยง', 'หาบั๊กหรือจุดเสี่ยงที่สำคัญที่สุดไม่เกิน 5 ข้อใน repository นี้ บอกไฟล์ บรรทัด เหตุผล และวิธีแก้ ห้ามเดา ถ้าไม่แน่ใจให้บอกว่าไม่แน่ใจ'],
] as const;

/** Questions about a project. The agent only reads. */
export function Ask({ projectId, agents }: { projectId: string; agents: AgentView[] }) {
  const { runs } = useRuns(projectId);
  const [prompt, setPrompt] = useState(() => sessionStorage.getItem(`prompt:${projectId}`) ?? '');
  const picker = useChoice(agents);
  const [busy, setBusy] = useState(false);
  const [trouble, setTrouble] = useState('');
  useEffect(() => sessionStorage.setItem(`prompt:${projectId}`, prompt), [projectId, prompt]);
  const asked = runs?.filter(({ kind }) => kind === 'ask');

  async function start(event?: FormEvent) {
    event?.preventDefault();
    if (busy || !picker.choice || !prompt.trim()) return;
    setBusy(true);
    setTrouble('');
    try {
      const run = await api<Run>('/runs', 'POST', { projectId, ...picker.choice, prompt });
      sessionStorage.removeItem(`prompt:${projectId}`);
      go(`/runs/${run.id}`);
    } catch (error) {
      setTrouble(messageOf(error));
      setBusy(false);
    }
  }
  return (
    <>
      <form onSubmit={start} className="grid gap-4 rounded-lg border border-line bg-panel p-5">
        <div className="grid gap-2">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2><label htmlFor="prompt">ถามเกี่ยวกับโปรเจกต์นี้</label></h2>
            <span className="flex flex-wrap gap-x-3 text-[13px]">{EXAMPLES.map(([name, text]) => <button key={name} type="button" className="text-codex hover:underline" onClick={() => setPrompt(text)}>{name}</button>)}</span>
          </div>
          <textarea id="prompt" value={prompt} onChange={(event) => setPrompt(event.target.value)} rows={6} maxLength={50_000} className="resize-y"
            onKeyDown={(event) => event.key === 'Enter' && (event.ctrlKey || event.metaKey) && void start()} />
        </div>
        <AgentPicker {...picker} />
        {trouble && <Trouble>{trouble}</Trouble>}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button look="main" type="submit" disabled={busy || !picker.choice || !prompt.trim()} title="Ctrl+Enter">ถาม</Button>
          <p className="text-[13px] text-soft">อ่านอย่างเดียว agent แก้ไฟล์ไม่ได้{picker.agent.provider === 'codex' && ' แต่ sandbox ของ Codex ไม่ได้กันการอ่านไฟล์อื่นในเครื่อง รวมถึง .env'}</p>
        </div>
      </form>
      <section className="grid gap-2">
        <h2>คำถามที่ผ่านมา</h2>
        {asked?.length ? <RunRows runs={asked} /> : asked && <p className="text-soft">ยังไม่เคยถาม</p>}
      </section>
    </>
  );
}
