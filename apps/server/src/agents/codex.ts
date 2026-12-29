import type { AgentEvent, QuotaWindow } from '@adm/shared';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { createInterface } from 'node:readline';
import { agentEnv, killTree } from '../processes.ts';
import { findTool } from './find.ts';
import { type AgentAdapter, cut, isoFrom, readJson, reasonOf, windowName } from './types.ts';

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
    const { userAgent, answers } = await ask(exe, ['account/read', 'account/rateLimits/read', 'model/list']);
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

  readCommand: (exe, { model, effort, prompt }) => ({
    exe,
    args: ['exec', '--json', '-c', 'approval_policy="never"', '-s', 'read-only', '-m', model, ...(effort ? ['--effort', effort] : []), '-'],
    // The sandbox stops changes, but not reading: that part is a request.
    stdin: `${prompt}\n\n---\nRules of this run: only read, and only inside the current repository. Never open .env files, keys or other secrets.`,
  }),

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
