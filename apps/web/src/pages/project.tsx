import { type AgentView, type ProjectView, PROVIDER_LABEL, type Provider, type Run } from '@adm/shared';
import { type FormEvent, useEffect, useState } from 'react';
import { api, messageOf, useAgents, useApi, useRuns } from '../api.ts';
import { go } from '../router.tsx';
import { AVAILABILITY, Button, Label, Mark, RunRows, Trouble } from '../ui.tsx';
import { Changes } from './projects.tsx';

const EXAMPLES = [
  ['สรุปโครงสร้าง', 'สรุปโครงสร้างของ repository นี้: แต่ละส่วนทำอะไร เชื่อมกันอย่างไร และรันกับทดสอบอย่างไร อ้างอิง path ของไฟล์จริงทุกข้อ'],
  ['ตรวจว่ามีฟีเจอร์หรือยัง', 'ตรวจว่า repository นี้มีความสามารถต่อไปนี้แล้วหรือยัง แยกเป็น มีแล้ว / มีบางส่วน / ยังไม่มี พร้อมไฟล์และบรรทัดที่เป็นหลักฐาน:\n\n- '],
  ['หาจุดเสี่ยง', 'หาบั๊กหรือจุดเสี่ยงที่สำคัญที่สุดไม่เกิน 5 ข้อใน repository นี้ บอกไฟล์ บรรทัด เหตุผล และวิธีแก้ ห้ามเดา ถ้าไม่แน่ใจให้บอกว่าไม่แน่ใจ'],
] as const;

export function Project({ id }: { id: string }) {
  const { data: project, error, reload } = useApi<ProjectView>(`/projects/${id}`);
  const { runs } = useRuns(id);
  const { agents } = useAgents();
  const [trouble, setTrouble] = useState('');
  if (error && !project) return <Trouble>{error.message}</Trouble>;
  if (!project) return null;
  async function remove() {
    if (!confirm(`นำ "${project!.name}" ออกจากแอป พร้อมประวัติการรันทั้งหมด?\n\nโฟลเดอร์และไฟล์ในเครื่องจะไม่ถูกแตะ`)) return;
    await api(`/projects/${id}`, 'DELETE').then(() => go('/'), (reason) => setTrouble(messageOf(reason)));
  }
  return (
    <div className="grid gap-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="grid min-w-0 gap-0.5">
          <h1 className="truncate">{project.name}</h1>
          {project.description && <p>{project.description}</p>}
          <p className="truncate font-mono text-[12.5px] text-soft">{project.path}</p>
          {project.git ? <p className="flex flex-wrap gap-x-3 text-[13px]"><span><b className="font-medium">{project.git.branch ?? 'detached'}</b> <span className="text-soft">{project.git.head} {project.git.headSubject}</span></span><Changes count={project.git.changedFiles} /></p> : <p className="text-bad">{project.problem}</p>}
          <p className="text-[13px] text-soft">{[project.stack.join(', '), project.instructions.length ? `คำสั่งสำหรับ agent: ${project.instructions.join(', ')}` : ''].filter(Boolean).join(' · ')}</p>
        </div>
        <div className="flex gap-2"><Button onClick={reload}>อ่าน Git ใหม่</Button><Button onClick={remove}>นำออก</Button></div>
      </header>
      {trouble && <Trouble>{trouble}</Trouble>}
      {project.git && agents && <Composer projectId={id} agents={agents} runs={runs} />}
      <section className="grid gap-2">
        <h2>ประวัติการรัน</h2>
        {runs?.length ? <RunRows runs={runs} /> : runs && <p className="text-soft">ยังไม่มีการรันในโปรเจกต์นี้</p>}
      </section>
    </div>
  );
}

function Composer({ projectId, agents, runs }: { projectId: string; agents: AgentView[]; runs?: Run[] }) {
  const [prompt, setPrompt] = useState(() => sessionStorage.getItem(`prompt:${projectId}`) ?? '');
  const [provider, setProvider] = useState<Provider>(() => (localStorage.getItem('provider') === 'codex' ? 'codex' : 'claude'));
  const [choice, setChoice] = useState<Partial<Record<Provider, { model: string; effort: string }>>>({});
  const [busy, setBusy] = useState(false);
  const [trouble, setTrouble] = useState('');
  useEffect(() => sessionStorage.setItem(`prompt:${projectId}`, prompt), [projectId, prompt]);

  const agent = agents.find((entry) => entry.provider === provider)!;
  const models = agent.models.filter(({ enabled }) => enabled);
  const model = models.find((entry) => entry.model === choice[provider]?.model) ?? models.find(({ isDefault }) => isDefault) ?? models[0];
  const effort = model?.efforts.includes(choice[provider]?.effort ?? '') ? choice[provider]!.effort : '';
  const usable = !['NOT_INSTALLED', 'AUTH_REQUIRED', 'PAUSED', 'ERROR'].includes(agent.availability);
  const waits = agent.availability === 'QUOTA_EXHAUSTED' ? 'งานจะรอคิวจนโควตารีเซ็ต' : runs?.some(({ status }) => status === 'RUNNING') ? 'มีงานรันอยู่ งานนี้อาจต้องรอคิว' : '';

  async function start(event?: FormEvent) {
    event?.preventDefault();
    if (busy || !model || !usable || !prompt.trim()) return;
    setBusy(true);
    setTrouble('');
    try {
      const run = await api<Run>('/runs', 'POST', { projectId, provider, model: model.model, effort: effort || null, prompt });
      sessionStorage.removeItem(`prompt:${projectId}`);
      go(`/runs/${run.id}`);
    } catch (error) {
      setTrouble(messageOf(error));
      setBusy(false);
    }
  }
  return (
    <form onSubmit={start} className="grid gap-4 rounded-lg border border-line bg-panel p-5">
      <div className="grid gap-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2><label htmlFor="prompt">ให้ agent ทำอะไร</label></h2>
          <span className="flex flex-wrap gap-x-3 text-[13px]">{EXAMPLES.map(([name, text]) => <button key={name} type="button" className="text-codex hover:underline" onClick={() => setPrompt(text)}>{name}</button>)}</span>
        </div>
        <textarea id="prompt" value={prompt} onChange={(event) => setPrompt(event.target.value)} rows={6} maxLength={50_000} className="resize-y"
          onKeyDown={(event) => event.key === 'Enter' && (event.ctrlKey || event.metaKey) && void start()} />
      </div>
      <div className="grid items-end gap-4 md:grid-cols-[auto_minmax(0,1fr)_minmax(0,1fr)_auto]">
        <fieldset className="grid gap-1">
          <legend className="mb-1 text-[13px] text-soft">Agent</legend>
          <div className="flex rounded-md border border-line p-0.5">
            {agents.map((entry) => (
              <label key={entry.provider} className={`flex cursor-pointer items-center gap-2 rounded px-3 py-1 whitespace-nowrap has-focus-visible:outline-2 ${entry.provider === provider ? 'bg-sunk font-medium' : 'text-soft'}`} title={AVAILABILITY[entry.availability].label}>
                <input type="radio" name="provider" className="sr-only" checked={entry.provider === provider} onChange={() => (setProvider(entry.provider), localStorage.setItem('provider', entry.provider))} />
                <Mark provider={entry.provider} />{PROVIDER_LABEL[entry.provider]}
              </label>
            ))}
          </div>
        </fieldset>
        <Label text="โมเดล">
          <select value={model?.model ?? ''} disabled={!model} onChange={(event) => setChoice({ ...choice, [provider]: { model: event.target.value, effort } })}>
            {models.map((entry) => <option key={entry.model} value={entry.model}>{entry.label}</option>)}
          </select>
        </Label>
        <Label text="ระดับการคิด (effort)">
          <select value={effort} disabled={!model} onChange={(event) => setChoice({ ...choice, [provider]: { model: model!.model, effort: event.target.value } })}>
            <option value="">ค่าเริ่มต้นของโมเดล</option>
            {model?.efforts.map((level) => <option key={level}>{level}</option>)}
          </select>
        </Label>
        <Button look="main" type="submit" disabled={busy || !usable || !model || !prompt.trim()} title="Ctrl+Enter">เริ่มรัน</Button>
      </div>
      {!usable && <Trouble>{PROVIDER_LABEL[provider]}: {AVAILABILITY[agent.availability].label}{agent.detail ? ` – ${agent.detail}` : ''}</Trouble>}
      {trouble && <Trouble>{trouble}</Trouble>}
      <p className="text-[13px] text-soft">
        อ่านอย่างเดียว: agent แก้ไฟล์ไม่ได้{provider === 'codex' && ' แต่ sandbox ของ Codex ไม่ได้กันการอ่านไฟล์นอก repository'}{waits && <span className="text-warn"> · {waits}</span>}
      </p>
    </form>
  );
}
