import type { AgentEvent, QuotaWindow } from '@adm/shared';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { agentEnv, type Command } from '../processes.ts';
import { SECRET_FILES } from '../redact.ts';
import { findTool } from './find.ts';
import { type AgentAdapter, type AgentTask, asText, cut, isoFrom, readJson, reasonOf } from './types.ts';

const exec = promisify(execFile);
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
/** The tool has no command that lists models. These aliases follow its newest version: code.claude.com/docs/en/model-config */
const MODELS = [
  { model: 'haiku', label: 'Haiku', isDefault: false, note: null },
  { model: 'sonnet', label: 'Sonnet', isDefault: true, note: null },
  { model: 'opus', label: 'Opus', isDefault: false, note: null },
];
const DENIED = SECRET_FILES.flatMap((name) => ['Read', 'Edit'].map((tool) => `${tool}(**/${name})`)).join(',');
/** --restricted keeps the file tools inside the working directory and leaves out the user's own settings and hooks. No tool can run a command, and nothing is left in the history of the user's own chats. */
const command = (exe: string, { model, effort, prompt }: AgentTask, tools: string, mode: string): Command => ({
  exe,
  args: [
    '-p', '--output-format', 'stream-json', '--verbose', '--no-session-persistence', '--restricted', '--strict-mcp-config',
    '--tools', tools, '--disallowedTools', DENIED,
    '--permission-mode', mode, '--permission-prompts', 'none',
    '--model', model, ...(effort ? ['--effort', effort] : []),
  ],
  stdin: prompt.replace(/^\//, ' /'), // At the very start, "/login" is a command of the tool and not part of a question.
});

const detailOf = (input: Record<string, unknown> = {}) => String(input.file_path ?? input.pattern ?? input.path ?? input.command ?? JSON.stringify(input));

export const claude: AgentAdapter = {
  provider: 'claude',
  find: () => findTool({ variable: 'ADM_CLAUDE_PATH', names: ['claude.exe', 'claude'], extension: /^anthropic\.claude-code-/, inside: ['resources', 'native-binary', process.platform === 'win32' ? 'claude.exe' : 'claude'] }),

  async probe(exe) {
    const options = { env: agentEnv(), windowsHide: true, timeout: 20_000 };
    const [version, status] = await Promise.all([
      exec(exe, ['--version'], options).then(({ stdout }) => stdout.trim().split(' ')[0] ?? null),
      // It answers with exit code 1 when nobody is signed in.
      exec(exe, ['auth', 'status', '--json'], options).then(({ stdout }) => stdout, (error: { stdout?: string }) => error.stdout ?? ''),
    ]);
    const answer = readJson(status);
    return {
      version,
      signedIn: typeof answer?.loggedIn === 'boolean' ? answer.loggedIn : null,
      plan: typeof answer?.subscriptionType === 'string' ? answer.subscriptionType : null,
      quota: null, // Told during a run only.
      models: MODELS.map((entry) => ({ ...entry, provider: 'claude', efforts: EFFORTS, source: 'config' })),
      problem: answer ? null : 'The sign-in status could not be read.',
    };
  },

  readCommand: (exe, task) => command(exe, task, 'Read,Glob,Grep', 'dontAsk'),
  workCommand: (exe, task) => command(exe, task, 'Read,Glob,Grep,Edit,Write', 'acceptEdits'),
  hint: null,
  wantsContents: false,
  ownRules: null, // With --restricted it opens neither CLAUDE.md nor AGENTS.md unless it is told to.

  parse(line) {
    const said = readJson(line);
    if (!said) return [];
    if (said.type === 'system' && said.subtype === 'init') return [{ kind: 'session', sessionId: String(said.session_id), model: said.model }];
    if (said.type === 'system' && said.subtype === 'api_retry')
      return [{ kind: 'notice', level: 'warn', text: `Trying again (${said.attempt}/${said.max_retries}): ${said.error ?? said.error_status ?? 'API error'}` }];
    if (said.type === 'rate_limit_event') {
      const info = said.rate_limit_info ?? {};
      const windows = Object.entries<Record<string, unknown>>(info.unifiedWindows ?? {}).flatMap(([name, window]): QuotaWindow[] =>
        typeof window?.utilization === 'number'
          ? [{ name: name === 'five_hour' || name === 'seven_day' ? name : 'other', minutes: name === 'five_hour' ? 300 : name === 'seven_day' ? 10_080 : null, usedPercent: Math.round(window.utilization * 100), resetsAt: isoFrom(window.resetsAt) }]
          : [],
      );
      return [{ kind: 'quota', windows, limitReached: info.status === 'rejected' }];
    }
    if (said.type === 'assistant' || said.type === 'user') {
      const content: Record<string, any>[] = Array.isArray(said.message?.content) ? said.message.content : [];
      // An error of the API arrives as a message of a made-up model; the result says it again.
      if (said.message?.model === '<synthetic>') return [];
      return content.flatMap((part): AgentEvent[] => {
        if (part.type === 'text' && said.type === 'assistant' && part.text.trim()) return [{ kind: 'text', text: part.text }];
        if (part.type === 'tool_use') return [{ kind: 'tool', id: String(part.id), name: String(part.name), detail: cut(detailOf(part.input), 500), state: 'started' }];
        if (part.type === 'tool_result') return [{ kind: 'tool', id: String(part.tool_use_id), name: '', detail: '', state: part.is_error ? 'failed' : 'done', output: cut(asText(part.content)) }];
        return [];
      });
    }
    if (said.type === 'result') {
      const { usage = {}, result } = said;
      const text = asText(result);
      return [
        { kind: 'usage', usage: { input: (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0), cached: usage.cache_read_input_tokens ?? 0, output: usage.output_tokens ?? 0 }, estimatedApiUsd: said.total_cost_usd },
        ...(said.is_error || said.subtype !== 'success'
          ? [{ kind: 'end', ok: false, reason: reasonOf(text, said.api_error_status), message: text || String(said.subtype) } as const]
          : ([{ kind: 'text', text, final: true }, { kind: 'end', ok: true }] as const)),
      ];
    }
    return [];
  },
};
