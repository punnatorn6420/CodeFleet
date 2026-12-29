import type { ProjectView } from '@adm/shared';
import { useApi, useRuns } from '../api.ts';
import { RunRows, Trouble } from '../ui.tsx';

export function Runs() {
  const { runs, error } = useRuns();
  const { data: projects } = useApi<ProjectView[]>('/projects');
  return (
    <div className="grid gap-5">
      <h1>การรัน</h1>
      {error && <Trouble>{error.message}</Trouble>}
      {runs?.length ? <RunRows runs={runs} names={new Map(projects?.map(({ id, name }) => [id, name]))} /> : runs && <p className="text-soft">ยังไม่มีการรัน เลือกโปรเจกต์แล้วเขียนสิ่งที่อยากให้ agent ทำ</p>}
    </div>
  );
}
