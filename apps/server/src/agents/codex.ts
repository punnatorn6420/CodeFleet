import type { AgentEvent, QuotaWindow } from '@adm/shared';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { agentEnv, killTree } from '../processes.ts';
import { findTool } from './find.ts';
import { type AgentAdapter, type AgentTask, cut, isoFrom, readJson, reasonOf, windowName } from './types.ts';

const windows = process.platform === 'win32';
/** The kind of sandbox that is set up on this computer. The settings of the user say so, and are asked with every check. */
let sandbox: 'elevated' | 'unelevated' = 'unelevated';
/** What every run is told, apart from its rights. It leaves nothing in the history of the user's own chats: the app has one. */
const start = ({ model, effort }: AgentTask) => [
  'exec', '--json', '--ephemeral', '-c', 'approval_policy="never"', '-m', model, ...(effort ? ['--effort', effort] : []),
  // Commands that a rule of the user allows run outside the sandbox, and so do other tools from the settings. The ones in
  // the folder count as well once the user trusts the repository, and an agent may have written them. All of it stays out.
  '--ignore-user-config', '--ignore-rules', ...(windows ? ['-c', `windows.sandbox="${sandbox}"`] : []),
  // On by default, and out of reach of the sandbox: what is connected to the ChatGPT account (mail, tickets, files), plugins
  // and hooks. Other agents would use the plan where nobody sees it. A name that is unknown one day ends the run: good.
  ...['apps', 'plugins', 'hooks', 'goals'].flatMap((feature) => ['--disable', feature]), '--no-subagents',
  '--web-search', 'cached', // From the index of the provider, never from a page itself.
  '-c', 'analytics.enabled=false', // The user may have said so in the settings that are left out.
  // Commands run under another account there, and Git does not open the folder of somebody else.
  '-c', 'shell_environment_policy.set={GIT_CONFIG_COUNT="1",GIT_CONFIG_KEY_0="safe.directory",GIT_CONFIG_VALUE_0="*"}',
];
/** Write inside the folder, no network. The temporary folder is open as well unless it is named. */
const WRITE = ['-s', 'workspace-write', ...['exclude_tmpdir_env_var=true', 'exclude_slash_tmp=true', 'network_access=false'].flatMap((rule) => ['-c', `sandbox_workspace_write.${rule}`])];
/** The same, with files that cannot be read. Only a sandbox with accounts of its own can do that. */
const writeExcept = (secrets: string[]) => ['-c', 'default_permissions="task"', '-c', `permissions.task.filesystem={":root"="read",":workspace_roots"={"."="write",${secrets.map((path) => `${JSON.stringify(path)}="deny"`).join(',')}}}`];
/** The search program that it tells its models to use lies beside it, but it does not look there when it is started from the editor's folder. */
const env = (exe: string) => ({ PATH: [join(dirname(exe), 'codex-path'), process.env.PATH].join(delimiter) });
const SHELL = windows ? 'PowerShell takes about 30 seconds to start here. Give every shell command the shell "cmd.exe": that takes one second. Give rg a path, as in `rg word .`: without one it finds nothing here.' : null;

/** Asks the app server of the tool. None of these questions uses a model. */
async function ask(exe: string, methods: string[]): Promise<{ userAgent: string; answers: Record<string, any> }> {
  const child = spawn(exe, ['app-server'], { cwd: tmpdir(), env: agentEnv(), windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  const send = (message: object) => child.stdin.write(`${JSON.stringify(message)}\n`);
  child.stdin.on('error', () => {});
  try {
    return await new Promise((done, fail) => {
      const timer = setTimeout(() => fail(new Error('The Codex app server did not answer in time.')), 25_000);
      const answers: Record<string, any> = {};
      let userAgent = '';
      child.on('error', fail);
      child.on('exit', () => (clearTimeout(timer), fail(new Error('The Codex app server ended early.'))));
      createInterface({ input: child.stdout }).on('line', (line) => {
        const message = readJson(line);
        if (message?.id === 0) {
          userAgent = String(message.result?.userAgent ?? '');
          send({ method: 'initialized' });
          methods.forEach((method, index) => send({ id: index + 1, method, params: {} }));
        } else if (typeof message?.id === 'number') {
          answers[methods[message.id - 1]!] = message.result ?? null;
          if (Object.keys(answers).length === methods.length) (clearTimeout(timer), done({ userAgent, answers }));
        }
      });
      send({ id: 0, method: 'initialize', params: { clientInfo: { name: 'ai_development_manager', title: 'AI Development Manager', version: '0.1.0' } } });
    });
  } finally {
    if (child.pid) await killTree(child.pid);
  }
}

export function quotaFrom(answer: any): { windows: QuotaWindow[]; limitReached: boolean } | null {
  const limits = answer?.rateLimits;
  if (!limits) return null;
  const windows = [limits.primary, limits.secondary].flatMap((window): QuotaWindow[] =>
    typeof window?.usedPercent === 'number'
      ? [{ name: windowName(window.windowDurationMins ?? null), minutes: window.windowDurationMins ?? null, usedPercent: window.usedPercent, resetsAt: isoFrom(window.resetsAt) }]
      : [],
  );
  return { windows, limitReached: Boolean(limits.rateLimitReachedType) };
}

export const codex: AgentAdapter = {
  provider: 'codex',
  find: () => findTool({ variable: 'ADM_CODEX_PATH', names: ['codex.exe', 'codex'], extension: /^openai\.chatgpt-/, inside: ['bin', process.platform === 'win32' ? 'windows-x86_64' : 'linux-x86_64', process.platform === 'win32' ? 'codex.exe' : 'codex'] }),

  async probe(exe) {
    const { userAgent, answers } = await ask(exe, ['account/read', 'account/rateLimits/read', 'model/list', 'config/read']);
    sandbox = answers['config/read']?.config?.windows?.sandbox === 'elevated' ? 'elevated' : 'unelevated';
    const account = answers['account/read']?.account;
    const models: any[] = answers['model/list']?.data ?? [];
    return {
      version: /\/(\d+\.\d+\.\d+\S*)/.exec(userAgent)?.[1] ?? null,
      signedIn: Boolean(account),
      plan: account?.planType ?? account?.type ?? null,
      quota: quotaFrom(answers['account/rateLimits/read']),
      models: models.filter((entry) => !entry.hidden).map((entry) => ({
        provider: 'codex', model: String(entry.model), label: String(entry.displayName ?? entry.model), isDefault: Boolean(entry.isDefault), source: 'cli', note: null,
        efforts: (entry.supportedReasoningEfforts ?? []).map((effort: { reasoningEffort: string }) => effort.reasoningEffort),
      })),
      // An API key would be billed by use: only a ChatGPT sign-in is accepted.
      problem: account && account.type !== 'chatgpt' ? 'Codex is signed in with an API key, which costs money by use. Sign in with ChatGPT instead.' : null,
    };
  },

  readCommand: (exe, task) => ({
    exe,
    args: [...start(task), '-s', 'read-only', '-'],
    env: env(exe),
    // The sandbox stops changes, but not reading: that part is a request. A rule against reading would stay on the files of
    // the user after the run, and also hold for the Codex that they use themselves.
    stdin: `${task.prompt}\n\n---\nRules of this run: only read, and only inside the current repository. Never open .env files, keys or other secrets.${SHELL ? ` ${SHELL}` : ''}`,
  }),
  workCommand: (exe, task) => ({ exe, args: [...start(task), ...(task.secrets?.length && windows && sandbox === 'elevated' ? writeExcept(task.secrets) : WRITE), '-'], env: env(exe), stdin: task.prompt }),
  hint: ['Change files with your file editing tool.', SHELL].filter(Boolean).join(' '),
  wantsContents: true,
  ownRules: 'AGENTS.md',

  parse(line) {
    const said = readJson(line);
    if (!said) return [];
    if (said.type === 'thread.started') return [{ kind: 'session', sessionId: String(said.thread_id) }];
    if (said.type === 'turn.completed') {
      const { input_tokens = 0, cached_input_tokens = 0, output_tokens = 0 } = said.usage ?? {};
      return [{ kind: 'usage', usage: { input: input_tokens - cached_input_tokens, cached: cached_input_tokens, output: output_tokens } }, { kind: 'end', ok: true }];
    }
    if (said.type === 'turn.failed') {
      const message = String(said.error?.message ?? 'The turn failed.');
      return [{ kind: 'end', ok: false, reason: reasonOf(message), message }];
    }
    if (said.type === 'error') return [{ kind: 'notice', level: 'error', text: String(said.message ?? 'Unknown error') }];
    const item = said.item;
    if (!item || !String(said.type).startsWith('item.')) return [];
    const state = said.type !== 'item.completed' ? 'started' : item.status === 'failed' || (typeof item.exit_code === 'number' && item.exit_code !== 0) ? 'failed' : 'done';
    const tool = (name: string, detail: string, output?: string): AgentEvent[] => [{ kind: 'tool', id: String(item.id), name, detail: cut(detail, 500), state, ...(output ? { output: cut(output) } : {}) }];
    if (item.type === 'agent_message' && said.type === 'item.completed') return [{ kind: 'text', text: String(item.text), ...(item.phase === 'final_answer' ? { final: true } : {}) }];
    if (item.type === 'command_execution') return tool('Shell', String(item.command), state === 'started' ? undefined : item.aggregated_output);
    if (item.type === 'file_change') return tool('Edit', (item.changes ?? []).map((change: { kind: string; path: string }) => `${change.kind} ${change.path}`).join('\n'));
    if (item.type === 'mcp_tool_call') return tool(`${item.server}.${item.tool}`, JSON.stringify(item.arguments ?? {}));
    if (item.type === 'web_search') return tool('WebSearch', String(item.query ?? ''));
    if (item.type === 'error') return [{ kind: 'notice', level: 'warn', text: String(item.message) }];
    return []; // `tool_call` only wraps the items above.
  },
};
