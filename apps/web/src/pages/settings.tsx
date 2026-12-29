import type { Settings as SettingsType } from '@adm/shared';
import { type FormEvent, useState } from 'react';
import { api, messageOf, useApi } from '../api.ts';
import { Button, Label, Trouble } from '../ui.tsx';

export function Settings() {
  const { data, error, set } = useApi<SettingsType>('/settings');
  const [said, setSaid] = useState<{ ok: boolean; text: string }>();
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      set(await api<SettingsType>('/settings', 'PUT', { maxConcurrent: Number(form.get('maxConcurrent')), timeoutMinutes: Number(form.get('timeoutMinutes')) }));
      setSaid({ ok: true, text: 'บันทึกแล้ว' });
    } catch (reason) {
      setSaid({ ok: false, text: messageOf(reason) });
    }
  }
  return (
    <div className="grid max-w-xl gap-5">
      <h1>ตั้งค่า</h1>
      {error && <Trouble>{error.message}</Trouble>}
      {data && (
        <form onSubmit={save} onChange={() => setSaid(undefined)} className="grid gap-4 rounded-lg border border-line bg-panel p-5">
          <Label text="รันพร้อมกันได้กี่งาน (1–4) งานที่เกินจะรอคิว"><input name="maxConcurrent" type="number" min={1} max={4} required defaultValue={data.maxConcurrent} /></Label>
          <Label text="หยุดงานที่รันนานเกินกี่นาที (1–120)"><input name="timeoutMinutes" type="number" min={1} max={120} required defaultValue={data.timeoutMinutes} /></Label>
          <div className="flex items-center gap-3"><Button look="main" type="submit">บันทึก</Button>{said?.ok && <span role="status" className="text-good">{said.text}</span>}</div>
          {said && !said.ok && <Trouble>{said.text}</Trouble>}
        </form>
      )}
      <p className="text-soft">แอปไม่ส่ง API key ให้ agent จึงใช้ได้เฉพาะ subscription ที่ login ไว้ และไม่มีการแก้ไฟล์ commit หรือ push ในเวอร์ชันนี้</p>
    </div>
  );
}
