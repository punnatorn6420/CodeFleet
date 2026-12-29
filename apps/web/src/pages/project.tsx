import { INTEGRATION_BRANCH, type ProjectDetail, type Run, type TaskCard, type TaskStatus } from '@adm/shared';
import { useAgents, useApi, useNews, useTasks } from '../api.ts';
import { go, Link } from '../router.tsx';
import { Button, Copy, Mark, TaskState, Took, Trouble } from '../ui.tsx';
import { Ask } from './ask.tsx';
import { ProjectSettings } from './project-settings.tsx';
import { Changes } from './projects.tsx';
import { NewTask } from './task-form.tsx';

const TABS = [['', 'งาน'], ['ask', 'ถาม'], ['settings', 'ตั้งค่าโปรเจกต์']] as const;

export function Project({ id, tab = '' }: { id: string; tab?: string }) {
  const { data: project, error, reload, set } = useApi<ProjectDetail>(`/projects/${id}`);
  const { agents } = useAgents();
  useNews('task', (task) => task.projectId === id && ['COMPLETED', 'RUNNING'].includes(task.status) && void reload());
  if (!project) return error ? <Trouble>{error.message}</Trouble> : null;
  return (
    <div className="grid gap-6">
      <header className="grid min-w-0 gap-0.5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4"><h1 className="min-w-0 truncate">{project.name}</h1><button type="button" className="text-[13px] text-soft hover:text-ink" onClick={() => void reload()}>อ่าน Git ใหม่</button></div>
        {project.description && <p>{project.description}</p>}
        <p className="truncate font-mono text-[12.5px] text-soft">{project.path}</p>
        {project.git ? <p className="flex flex-wrap gap-x-3 text-[13px]"><span className="min-w-0"><b className="font-medium">{project.git.branch ?? 'detached'}</b> <span className="text-soft">{project.git.head} {project.git.headSubject}</span></span><Changes count={project.git.changedFiles} /></p> : <Trouble>{project.problem}</Trouble>}
        <p className="text-[13px] text-soft">{[project.stack.join(', '), project.instructions.length ? `เอกสาร: ${project.instructions.join(', ')}` : ''].filter(Boolean).join(' · ')}</p>
      </header>
      <nav className="flex gap-1 border-b border-line" aria-label="ส่วนของโปรเจกต์">
        {TABS.map(([name, label]) => {
          const here = tab === name || (!name && tab === 'new');
          return <Link key={name} to={`/projects/${id}${name && `/${name}`}`} aria-current={here ? 'page' : undefined} className={`-mb-px border-b-2 px-3 py-1.5 ${here ? 'border-ink font-medium' : 'border-transparent text-soft hover:text-ink'}`}>{label}</Link>;
        })}
      </nav>
      {tab === 'settings' ? <ProjectSettings key={project.id} project={project} saved={set} /> : project.git && agents && (tab === 'ask' ? <Ask projectId={id} agents={agents} /> : tab === 'new' ? <NewTask projectId={id} agents={agents} /> : <Board project={project} />)}
    </div>
  );
}

const COLUMNS: [string, TaskStatus[]][] = [['รอทำ', ['BACKLOG']], ['กำลังทำ', ['RUNNING']], ['รอคุณ', ['REVIEW', 'BLOCKED']], ['เสร็จแล้ว', ['COMPLETED']]];
const WEIGHT = { HIGH: 0, NORMAL: 1, LOW: 2 };
function Board({ project }: { project: ProjectDetail }) {
  const { tasks, error } = useTasks(project.id);
  if (!tasks) return error ? <Trouble>{error.message}</Trouble> : null;
  const create = () => go(`/projects/${project.id}/new`);
  if (!tasks.length)
    return (
      <section className="grid max-w-2xl justify-items-start gap-3">
        <h2>ยังไม่มีงานในโปรเจกต์นี้</h2>
        <p>เขียนสิ่งที่อยากได้ แล้วเลือกว่าจะให้ Claude หรือ Codex ทำ แต่ละงานมีโฟลเดอร์และ branch ของตัวเอง ไฟล์ที่คุณเปิดทำอยู่จะไม่ถูกแตะ และไม่มีอะไรถูกรวมจนกว่าคุณจะตรวจและอนุมัติ</p>
        <Button look="main" onClick={create}>สร้างงานแรก</Button>
      </section>
    );
  const cancelled = tasks.filter(({ status }) => status === 'CANCELLED');
  return (
    <div className="grid gap-5">
      {project.waiting && <Approved waiting={project.waiting} base={project.baseBranch ?? 'main'} />}
      <div className="flex justify-end"><Button look="main" onClick={create}>สร้างงาน</Button></div>
      <div className="grid items-start gap-x-4 gap-y-6 md:grid-cols-2 xl:grid-cols-4">
        {COLUMNS.map(([name, statuses]) => {
          const mine = tasks.filter(({ status }) => statuses.includes(status));
          mine.sort((a, b) => (statuses[0] === 'BACKLOG' ? WEIGHT[a.priority] - WEIGHT[b.priority] || a.number - b.number : b.updatedAt.localeCompare(a.updatedAt)));
          return (
            <section key={name} className="grid min-w-0 content-start gap-2" aria-label={name}>
              <h2 className="flex items-baseline gap-2">{name}<span className="text-[13px] font-normal text-soft tabular-nums">{mine.length}</span></h2>
              {mine.slice(0, 30).map((task) => <Card key={task.id} task={task} />)}
              {!mine.length && <p className="rounded-lg border border-dashed border-line px-3.5 py-2.5 text-[13px] text-soft">ไม่มี</p>}
            </section>
          );
        })}
      </div>
      {cancelled.length > 0 && <details><summary className="text-soft">ยกเลิกแล้ว {cancelled.length} งาน</summary><div className="mt-2 grid gap-2 md:grid-cols-2 xl:grid-cols-4">{cancelled.map((task) => <Card key={task.id} task={task} />)}</div></details>}
    </div>
  );
}
function Card({ task }: { task: TaskCard }) {
  const { number, title, status, problem, priority, provider, model, last } = task;
  return (
    <Link to={`/tasks/${task.id}`} className="grid gap-1 rounded-lg border border-line bg-panel px-3.5 py-2.5 hover:border-soft">
      <span className="grid grid-cols-[auto_minmax(0,1fr)] gap-2"><span className="text-soft tabular-nums">#{number}</span><span className="font-medium break-words">{title}</span></span>
      {status === 'BLOCKED' && problem && <span className="line-clamp-2 text-[13px]">{problem}</span>}
      <span className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[13px] text-soft">
        <span className="flex items-center gap-1.5"><Mark provider={provider} />{model}</span>
        {(status === 'REVIEW' || status === 'BLOCKED') && <TaskState status={status} />}
        {status === 'RUNNING' && last && (last.status === 'QUEUED' ? <span>รอคิว</span> : <span className="tabular-nums"><Took run={last} /></span>)}
        {status === 'REVIEW' && last?.kind === 'check' && <Checked run={last} />}
        {status === 'BACKLOG' && priority !== 'NORMAL' && <span className={priority === 'HIGH' ? 'text-warn' : ''}>{priority === 'HIGH' ? 'สำคัญ' : 'ไม่รีบ'}</span>}
      </span>
    </Link>
  );
}
function Checked({ run: { endedAt, status, reason } }: { run: Run }) {
  if (!endedAt) return <span>กำลังตรวจ</span>;
  if (status === 'FINISHED') return <span className="text-good">ผ่านการตรวจ</span>;
  return reason === 'CHECK' ? <span className="text-bad">ไม่ผ่านการตรวจ</span> : <span>ตรวจไม่จบ</span>;
}
/** Approved work waits on a branch of the app. Bringing it into the user's own branch is left to the user. */
function Approved({ waiting, base }: { waiting: NonNullable<ProjectDetail['waiting']>; base: string }) {
  const command = `git merge ${INTEGRATION_BRANCH}`;
  return (
    <section className="grid gap-2 rounded-lg border border-good/50 bg-good/8 px-4 py-3">
      <p><b className="font-medium">อนุมัติแล้ว {waiting.commits.length} งาน แต่ยังไม่อยู่ใน {base}</b> เมื่อพร้อม ให้รันคำสั่งนี้ใน repository ขณะเปิดอยู่ที่ {base}</p>
      <div className="flex flex-wrap items-center gap-2"><code className="rounded-md border border-line bg-panel px-3 py-1.5 font-mono text-[12.5px]">{command}</code><Copy text={command} /></div>
      <details><summary className="text-[13px] text-soft">ดูรายการ</summary><ul className="mt-1 grid gap-0.5 text-[13px]">{waiting.commits.map(({ commit, subject }) => <li key={commit}><code className="font-mono text-soft">{commit}</code> {subject}</li>)}</ul></details>
    </section>
  );
}
