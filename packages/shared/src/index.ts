// Types and input schemas shared by the server and the web app.
import { z } from 'zod';

export const PROVIDERS = ['claude', 'codex'] as const;
export type Provider = (typeof PROVIDERS)[number];
export const PROVIDER_LABEL: Record<Provider, string> = { claude: 'Claude Code', codex: 'OpenAI Codex' };

/** Life of one run of an agent. A finished run says that the agent ended normally, not that its work is right. */
export const RUN_STATUSES = ['QUEUED', 'RUNNING', 'FINISHED', 'FAILED', 'CANCELLED', 'TIMED_OUT', 'INTERRUPTED'] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];
export const isActive = (status: RunStatus) => status === 'QUEUED' || status === 'RUNNING';

export type FailReason = 'USAGE_LIMIT' | 'AUTH' | 'MODEL' | 'TEMPORARY' | 'NO_RESULT' | 'NOT_INSTALLED' | 'OTHER';

export interface Usage {
  /** Tokens read for the first time (including those written to the cache). */
  input: number;
  cached: number;
  output: number;
}
export interface QuotaWindow {
  name: 'five_hour' | 'seven_day' | 'other';
  minutes: number | null;
  usedPercent: number;
  /** ISO time. */
  resetsAt: string | null;
}

/** What an agent does, in the same words for every provider. */
export type AgentEvent =
  | { kind: 'session'; sessionId: string; model?: string }
  | { kind: 'text'; text: string; final?: boolean }
  | { kind: 'tool'; id: string; name: string; detail: string; state: 'started' | 'done' | 'failed'; output?: string }
  | { kind: 'usage'; usage: Usage; estimatedApiUsd?: number }
  | { kind: 'quota'; windows: QuotaWindow[]; limitReached: boolean }
  | { kind: 'notice'; level: 'info' | 'warn' | 'error'; text: string }
  | { kind: 'end'; ok: boolean; reason?: FailReason; message?: string };
export interface RunEvent {
  seq: number;
  at: string;
  event: AgentEvent;
}

export interface GitInfo {
  branch: string | null;
  head: string | null;
  headSubject: string | null;
  changedFiles: number;
}
export interface Project {
  id: string;
  name: string;
  description: string;
  path: string;
  createdAt: string;
}
export interface ProjectView extends Project {
  /** Null when the folder is gone or no longer a Git repository. */
  git: GitInfo | null;
  problem: string | null;
  stack: string[];
  instructions: string[];
}

export interface Run {
  id: string;
  projectId: string;
  provider: Provider;
  model: string;
  effort: string | null;
  prompt: string;
  status: RunStatus;
  reason: FailReason | null;
  message: string | null;
  result: string | null;
  sessionId: string | null;
  usage: Usage | null;
  estimatedApiUsd: number | null;
  toolCalls: number;
  createdAt: string;
  startedAt: string | null;
  endedAt: string | null;
}

export type Availability = 'AVAILABLE' | 'BUSY' | 'QUOTA_EXHAUSTED' | 'AUTH_REQUIRED' | 'NOT_INSTALLED' | 'PAUSED' | 'ERROR' | 'UNKNOWN';
export interface ModelEntry {
  provider: Provider;
  model: string;
  label: string;
  efforts: string[];
  isDefault: boolean;
  /** `cli`: listed by the tool itself. `config`: written down here, because the tool has no list. */
  source: 'cli' | 'config';
  enabled: boolean;
  note: string | null;
}
export interface AgentView {
  provider: Provider;
  availability: Availability;
  detail: string | null;
  version: string | null;
  executable: string | null;
  plan: string | null;
  paused: boolean;
  /** Null: the provider has not told us anything that is still valid. */
  quota: { windows: QuotaWindow[]; seenAt: string } | null;
  checkedAt: string | null;
  models: ModelEntry[];
}

export interface Settings {
  maxConcurrent: number;
  timeoutMinutes: number;
}

export const newProjectInput = z.object({ path: z.string().trim().min(3).max(400), name: z.string().trim().max(80).optional(), description: z.string().trim().max(500).default('') });
export const newRunInput = z.object({
  projectId: z.string().min(1).max(60),
  provider: z.enum(PROVIDERS),
  // A model or effort becomes an argument of a program: it must never look like an option.
  model: z.string().regex(/^[a-z0-9][\w.:[\]-]{0,79}$/i),
  effort: z.string().regex(/^[a-z]{2,12}$/).nullable().default(null),
  prompt: z.string().trim().min(1).max(50_000),
});
export const settingsInput = z.object({ maxConcurrent: z.int().min(1).max(4), timeoutMinutes: z.int().min(1).max(120) });
export const agentInput = z.object({ paused: z.boolean() });
export const modelInput = z.object({ provider: z.enum(PROVIDERS), model: newRunInput.shape.model, enabled: z.boolean() });
