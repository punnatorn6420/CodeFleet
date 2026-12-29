import { PROVIDER_LABEL } from '@adm/shared';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { useAgents, useWaiting } from './api.ts';
import { Agents } from './pages/agents.tsx';
import { Project } from './pages/project.tsx';
import { Projects } from './pages/projects.tsx';
import { Run } from './pages/run.tsx';
import { Runs } from './pages/runs.tsx';
import { Settings } from './pages/settings.tsx';
import { Task } from './pages/task.tsx';
import { go, Link, usePath } from './router.tsx';
import './styles.css';
import { AVAILABILITY, Mark, Quota } from './ui.tsx';

const NAV = [
  { to: '/', label: 'โปรเจกต์', short: 'ป', under: '/projects', also: '/tasks' },
  { to: '/runs', label: 'การรัน', short: 'ร', under: '/runs' },
  { to: '/agents', label: 'Agents', short: 'A', under: '/agents' },
  { to: '/settings', label: 'ตั้งค่า', short: 'ต', under: '/settings' },
];
function Page({ path }: { path: string }) {
  const [, area, id, tab] = path.split('/');
  if (area === 'projects' && id) return <Project key={id} id={id} tab={tab} />;
  if (area === 'tasks' && id) return <Task key={id} id={id} />;
  if (area === 'runs') return id ? <Run key={id} id={id} /> : <Runs />;
  if (area === 'agents') return <Agents />;
  if (area === 'settings') return <Settings />;
  return <Projects />;
}
function flipTheme() {
  const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = theme;
  localStorage.setItem('theme', theme);
}

function App() {
  const path = usePath();
  const { agents, error } = useAgents();
  const waiting = useWaiting().length;
  useEffect(() => void (document.title = `${waiting ? `(${waiting}) ` : ''}AI Development Manager`), [waiting]);
  const [small, setSmall] = useState(() => localStorage.getItem('sidebar') === 'small');
  useEffect(() => localStorage.setItem('sidebar', small ? 'small' : 'wide'), [small]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey && event.key.toLowerCase() === 'b') (event.preventDefault(), setSmall((old) => !old));
      const target = event.altKey && NAV[Number(event.key) - 1];
      if (target) (event.preventDefault(), go(target.to));
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);
  if (error?.status === 401)
    return <main className="mx-auto mt-[20vh] max-w-md px-6"><h1>ยังไม่ได้รับอนุญาต</h1><p>เปิดแอปด้วยลิงก์ที่แสดงใน terminal ตอนเริ่มโปรแกรม ลิงก์นั้นมีรหัสของเครื่องนี้ และใช้ครั้งเดียวต่อเบราว์เซอร์ก็พอ</p></main>;
  return (
    <div className={`min-h-screen md:grid ${small ? 'md:grid-cols-[4rem_minmax(0,1fr)]' : 'md:grid-cols-[15rem_minmax(0,1fr)]'}`}>
      <aside className="flex flex-col gap-5 border-line bg-panel p-3 max-md:border-b md:sticky md:top-0 md:h-screen md:border-r">
        <div className="flex items-center gap-2.5 px-1.5"><img src="/icon.svg" alt="" className="size-7" /><span className={`leading-5 font-semibold ${small ? 'md:hidden' : ''}`}>AI Development Manager</span></div>
        <nav className="flex gap-1 md:grid" aria-label="เมนูหลัก">
          {NAV.map(({ to, label, short, under, also }, index) => {
            const here = path === to || path.startsWith(under) || Boolean(also && path.startsWith(also));
            return <Link key={to} to={to} title={`${label} (Alt+${index + 1})`} aria-current={here ? 'page' : undefined} className={`rounded-md px-3 py-1.5 ${here ? 'bg-sunk font-medium' : 'text-soft hover:text-ink'}`}><span className={`flex items-center justify-between gap-2 ${small ? 'md:hidden' : ''}`}>{label}{also && waiting > 0 && <span className="text-[13px] font-medium text-warn tabular-nums" title="งานที่รอคุณ">{waiting}</span>}</span>{small && <span aria-hidden className={`hidden text-center md:block ${also && waiting ? 'text-warn' : ''}`}>{short}</span>}</Link>;
          })}
        </nav>
        <div className="mt-auto grid gap-4 max-md:hidden">
          {agents?.map((agent) => (
            <Link key={agent.provider} to="/agents" className="grid gap-1.5 rounded-md px-1.5 py-1 hover:bg-sunk" title={`${PROVIDER_LABEL[agent.provider]}: ${AVAILABILITY[agent.availability].label}`}>
              <span className={`flex items-center gap-2 text-[13px] ${small ? 'justify-center' : ''}`}><Mark provider={agent.provider} />{!small && <><span className="font-medium">{PROVIDER_LABEL[agent.provider]}</span><span className={`ml-auto ${AVAILABILITY[agent.availability].tone}`}>{AVAILABILITY[agent.availability].label}</span></>}</span>
              {!small && (agent.quota ? <Quota windows={agent.quota.windows} tight /> : <span className="text-[12px] text-soft">ไม่ทราบโควตา</span>)}
            </Link>
          ))}
          <div className={`flex gap-1 border-t border-line pt-2 text-[13px] text-soft ${small ? 'flex-col' : 'justify-between'}`}>
            <button type="button" className="rounded px-1.5 py-1 hover:text-ink" onClick={flipTheme}>{small ? 'ธีม' : 'สลับธีม'}</button>
            <button type="button" className="rounded px-1.5 py-1 hover:text-ink" title="Ctrl+B" onClick={() => setSmall(!small)}>{small ? 'ขยาย' : 'ย่อเมนู'}</button>
          </div>
        </div>
      </aside>
      <main className="min-w-0 px-4 py-6 md:px-8"><div className={`mx-auto ${path.startsWith('/tasks') ? 'max-w-[112rem]' : path.startsWith('/projects/') ? 'max-w-7xl' : 'max-w-6xl'}`}><Page path={path} /></div></main>
    </div>
  );
}
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
