// Development: the server (restarts when its code changes) and Vite in front of it.
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const webPort = '4701';
const start = (args, env = {}) => spawn(process.execPath, args, { cwd: root, stdio: 'inherit', env: { ...process.env, ...env } });
const children = [
  start(['--disable-warning=ExperimentalWarning', '--watch', 'apps/server/src/main.ts'], { ADM_WEB_PORT: webPort }),
  start([fileURLToPath(new URL('../apps/web/node_modules/vite/bin/vite.js', import.meta.url)), 'apps/web', '--port', webPort, '--strictPort']),
];
let stopping = false;
function stop() {
  if (stopping) return;
  stopping = true;
  for (const { pid } of children) if (pid) process.platform === 'win32' ? spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' }) : process.kill(pid);
}
for (const child of children) child.on('exit', stop);
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, stop);
