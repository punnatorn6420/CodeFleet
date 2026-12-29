import { type AgentView, PROVIDER_LABEL } from '@adm/shared';
import { useState } from 'react';
import { api, messageOf, useAgents } from '../api.ts';
import { AVAILABILITY, Button, Mark, Quota, Trouble, when } from '../ui.tsx';

export function Agents() {
  const { agents, error, reload } = useAgents();
  return (
    <div className="grid gap-5">
      <div><h1>Agents</h1><p className="text-soft">การตรวจสถานะถามจากโปรแกรมในเครื่องโดยตรง ไม่เรียกโมเดลและไม่เสีย token</p></div>
      {error && <Trouble>{error.message}</Trouble>}
      <div className="grid gap-4 xl:grid-cols-2">{agents?.map((agent) => <Agent key={agent.provider} agent={agent} reload={reload} />)}</div>
    </div>
  );
}

function Agent({ agent, reload }: { agent: AgentView; reload: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [trouble, setTrouble] = useState('');
  async function send(path: string, method: string, body?: unknown) {
    setBusy(true);
    setTrouble('');
    await api(path, method, body).catch((error) => setTrouble(messageOf(error)));
    await reload();
    setBusy(false);
  }
  const { label, tone } = AVAILABILITY[agent.availability];
  return (
    <section className="grid content-start gap-4 rounded-lg border border-line bg-panel p-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2.5"><Mark provider={agent.provider} />{PROVIDER_LABEL[agent.provider]} <span className={`font-medium ${tone}`}>{label}</span></h2>
        <div className="flex gap-2">
          <Button disabled={busy} onClick={() => send(`/agents/${agent.provider}/check`, 'POST')}>{busy ? 'รอสักครู่' : 'ตรวจใหม่'}</Button>
          <Button disabled={busy} onClick={() => send(`/agents/${agent.provider}`, 'PATCH', { paused: !agent.paused })}>{agent.paused ? 'ใช้งานต่อ' : 'พักไว้'}</Button>
        </div>
      </header>
      {trouble && <Trouble>{trouble}</Trouble>}
      {agent.detail && <Trouble>{agent.detail}</Trouble>}
      <dl className="grid grid-cols-[7rem_minmax(0,1fr)] gap-x-3 gap-y-1">
        <dt className="text-soft">แพ็กเกจ</dt><dd>{agent.plan ?? 'ไม่ทราบ'}</dd>
        <dt className="text-soft">เวอร์ชัน</dt><dd>{agent.version ?? 'ไม่ทราบ'}</dd>
        <dt className="text-soft">โปรแกรม</dt><dd className="font-mono text-[12.5px] wrap-anywhere">{agent.executable ?? 'ไม่พบ'}</dd>
        <dt className="text-soft">ตรวจล่าสุด</dt><dd>{agent.checkedAt ? when(agent.checkedAt) : 'ยังไม่เคยตรวจ'}</dd>
      </dl>
      <div className="grid gap-2">
        <h3 className="text-[13px] text-soft">โควตาที่ใช้ไป{agent.quota && ` (ข้อมูลเมื่อ ${when(agent.quota.seenAt)})`}</h3>
        {agent.quota ? <Quota windows={agent.quota.windows} /> : <p>ไม่ทราบ{agent.provider === 'claude' && ' – Claude บอกโควตาเฉพาะระหว่างรันงาน'}</p>}
      </div>
      <div className="grid gap-1">
        <h3 className="text-[13px] text-soft">โมเดลที่ให้เลือกใช้{agent.provider === 'claude' && ' (รายชื่อตั้งไว้ในแอป เพราะ CLI ไม่มีคำสั่งแสดงรายชื่อ)'}</h3>
        <ul className="grid gap-x-4 sm:grid-cols-2">
          {agent.models.map(({ model, label: name, enabled }) => (
            <li key={model}><label className="flex cursor-pointer items-center gap-2 py-0.5"><input type="checkbox" checked={enabled} disabled={busy} onChange={(event) => send('/models', 'PUT', { provider: agent.provider, model, enabled: event.target.checked })} />{name}</label></li>
          ))}
        </ul>
      </div>
    </section>
  );
}
