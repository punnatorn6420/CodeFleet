import type { AgentEvent, FailReason, ModelEntry, Provider, QuotaWindow } from '@adm/shared';
import type { Command } from '../processes.ts';

export interface AgentTask {
  model: string;
  effort: string | null;
  prompt: string;
  /** Files of the folder that it must not open. */
  secrets?: string[];
}
export interface AgentProbe {
  version: string | null;
  signedIn: boolean | null;
  plan: string | null;
  quota: { windows: QuotaWindow[]; limitReached: boolean } | null;
  models: Omit<ModelEntry, 'enabled'>[];
  problem: string | null;
}
/** One coding agent. Adding a provider means writing one of these; nothing else knows how a tool is called. */
export interface AgentAdapter {
  provider: Provider;
  /** Where the program is, or null. */
  find(): Promise<string | null>;
  /** Asks the tool about itself, without using a model. */
  probe(exe: string): Promise<AgentProbe>;
  /** A run that may read the project and change nothing. */
  readCommand(exe: string, task: AgentTask): Command;
  /** A run that may change files inside the folder it is started in, and nowhere else. */
  workCommand(exe: string, task: AgentTask): Command;
  /** Said to the agent before it works: what is special about this tool. */
  hint: string | null;
  /** Whether the files it will need should be in the prompt, because reading them is slow for it. */
  wantsContents: boolean;
  /** The file with rules of a project that this tool reads by itself. */
  ownRules: string | null;
  /** Turns one line of output into events. Unknown lines give none. */
  parse(line: string): AgentEvent[];
}

/** Why a run failed, from what the tool said. */
export function reasonOf(text: string, status?: number | null): FailReason {
  if (/hit your (session|weekly|usage|\w+) limit|usage limit|out of (usage )?credits|quota/i.test(text)) return 'USAGE_LIMIT';
  if (status === 401 || status === 403 || /not (logged|signed) in|please (log|sign) ?in|\/login|unauthorized|authentication|token (has )?expired/i.test(text)) return 'AUTH';
  if (status === 404 || /model.{0,80}(not exist|not found|not supported|not available|unknown|may not)/i.test(text)) return 'MODEL';
  if (status === 429 || (status ?? 0) >= 500 || /overloaded|rate.?limit|timed? ?out|stream disconnected|connection|network|ECONN|ENOTFOUND/i.test(text)) return 'TEMPORARY';
  return 'OTHER';
}
export const cut = (text: string, most = 4000) => (text.length > most ? `${text.slice(0, most)}\n… (${text.length - most} more characters)` : text);
export const asText = (value: unknown): string =>
  typeof value === 'string' ? value : Array.isArray(value) ? value.map((part) => (part && typeof part === 'object' && 'text' in part ? String(part.text) : '')).filter(Boolean).join('\n') : value == null ? '' : JSON.stringify(value);
export function readJson(line: string): Record<string, any> | null {
  try {
    const value: unknown = JSON.parse(line);
    return value && typeof value === 'object' ? value : null;
  } catch {
    return null;
  }
}
export const windowName = (minutes: number | null): QuotaWindow['name'] => (minutes === 300 ? 'five_hour' : minutes === 10_080 ? 'seven_day' : 'other');
export const isoFrom = (seconds: unknown) => (typeof seconds === 'number' && seconds > 0 ? new Date(seconds * 1000).toISOString() : null);
