// Starts programs without a shell, and ends them with everything they started.
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const windows = process.platform === 'win32';

// Agents get these variables only. API keys stay out, so a run can never be billed to an API account by accident.
const PASSED = new Set(
  ('PATH PATHEXT SYSTEMROOT SYSTEMDRIVE WINDIR COMSPEC USERPROFILE HOMEDRIVE HOMEPATH APPDATA LOCALAPPDATA PROGRAMDATA PROGRAMFILES ' +
    'PROGRAMFILES(X86) PROGRAMW6432 COMMONPROGRAMFILES TEMP TMP USERNAME USERDOMAIN COMPUTERNAME OS NUMBER_OF_PROCESSORS PROCESSOR_ARCHITECTURE ' +
    'HTTP_PROXY HTTPS_PROXY NO_PROXY NODE_EXTRA_CA_CERTS CLAUDE_CONFIG_DIR CODEX_HOME HOME LANG').split(' '),
);
export const agentEnv = (from: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv =>
  Object.fromEntries(Object.entries(from).filter(([name]) => PASSED.has(name.toUpperCase())));

/** What the tests of a project may see: any tool of this computer, but no secret, and nothing that belongs to this app or to what started it. */
const toolEnv = (from: NodeJS.ProcessEnv = process.env) =>
  Object.fromEntries(Object.entries(from).filter(([name]) => !/key|token|secret|passw|credential|auth|cookie|^(adm|npm|pnpm_script)_|^(init_cwd|node_env|node_test_context)$/i.test(name)));

/** Ends a process and all its children. `child.kill()` leaves the children running on Windows. */
export async function killTree(pid: number) {
  try {
    if (windows) await exec('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true });
    else process.kill(-pid, 'SIGKILL');
  } catch {
    // It has ended already.
  }
}

/** The name and start of a running process: a number alone may belong to another program by now. */
export async function processInfo(pid: number): Promise<{ name: string; startedAt: number } | null> {
  if (!windows) return null;
  const script = `$p = Get-Process -Id ${Math.trunc(pid)} -ErrorAction SilentlyContinue; if ($p) { "$($p.ProcessName)|$(([DateTimeOffset]$p.StartTime).ToUnixTimeMilliseconds())" }`;
  try {
    const { stdout } = await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 15_000 });
    const [name, startedAt] = stdout.trim().split('|');
    return name && startedAt ? { name, startedAt: Number(startedAt) } : null;
  } catch {
    return null;
  }
}

export interface Command {
  exe: string;
  args: string[];
  stdin: string;
  env?: NodeJS.ProcessEnv;
  /** Hand over the arguments as they are, without quoting them again. */
  verbatim?: boolean;
  /** Read what goes to stderr like the rest of the output. */
  withErrors?: boolean;
}
/** A line from the settings of a project, written by the user. The only thing that is ever given to a shell. */
export const shellLine = (line: string): Command => ({
  ...(windows ? { exe: process.env.ComSpec ?? 'cmd.exe', args: ['/d', '/s', '/c', `"${line}"`], verbatim: true } : { exe: '/bin/sh', args: ['-c', line] }),
  stdin: '',
  env: { ...toolEnv(), CI: 'true', NO_COLOR: '1' },
  withErrors: true,
});
export interface Ended {
  code: number | null;
  stderr: string;
  /** The program could not be started at all. */
  startError?: string;
}
const MAX_LINE = 5_000_000;

/** Runs a command and hands over its output line by line. */
export function runLines(command: Command, cwd: string, onLine: (line: string) => void): { child: ChildProcess; ended: Promise<Ended> } {
  const child = spawn(command.exe, command.args, { cwd, env: { ...agentEnv(), ...command.env }, windowsHide: true, windowsVerbatimArguments: command.verbatim ?? false, detached: !windows, stdio: ['pipe', 'pipe', 'pipe'] });
  const ended = new Promise<Ended>((done) => {
    let stderr = '';
    child.stderr.on('data', (chunk) => (stderr = (stderr + chunk).slice(-8000)));
    for (const input of command.withErrors ? [child.stdout, child.stderr] : [child.stdout]) createInterface({ input }).on('line', (line) => line.length <= MAX_LINE && onLine(line));
    child.on('error', (error) => done({ code: null, stderr, startError: error.message }));
    child.on('close', (code) => done({ code, stderr }));
    // A forgotten grandchild may keep the pipes open after the agent itself is gone.
    child.on('exit', (code) => setTimeout(() => done({ code, stderr }), 3000).unref());
  });
  child.stdin.on('error', () => {}); // It ended before it read everything.
  child.stdin.end(command.stdin);
  return { child, ended };
}
