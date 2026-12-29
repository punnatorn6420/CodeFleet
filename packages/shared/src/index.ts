// Types and input schemas shared by the server and the web app.
import { z } from 'zod';

export const PROVIDERS = ['claude', 'codex'] as const;
export type Provider = (typeof PROVIDERS)[number];
export const PROVIDER_LABEL: Record<Provider, string> = { claude: 'Claude Code', codex: 'OpenAI Codex' };

/** Life of one run of an agent. A finished run says that the agent ended normally, not that its work is right. */
export const RUN_STATUSES = ['QUEUED', 'RUNNING', 'FINISHED', 'FAILED', 'CANCELLED', 'TIMED_OUT', 'INTERRUPTED'] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];
export const isActive = (status: RunStatus) => status === 'QUEUED' || status === 'RUNNING';

/** `ask` only reads, `work` changes files for a task in a folder of its own, `check` runs the tests of a project. */
export type RunKind = 'ask' | 'work' | 'check';
export type FailReason = 'USAGE_LIMIT' | 'AUTH' | 'MODEL' | 'TEMPORARY' | 'NO_RESULT' | 'NOT_INSTALLED' | 'NOT_READY' | 'CHECK' | 'OTHER';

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
  /** What a test command prints. */
  | { kind: 'output'; text: string }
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
  /** Where tasks start from. Null until the first task: then the branch that is checked out. */
  baseBranch: string | null;
  /** Prepares a fresh folder, such as `pnpm install --frozen-lockfile`. */
  setupCommand: string;
  checkCommand: string;
  /** Run the checks by themselves when an agent is done. */
  autoCheck: boolean;
}
export interface ProjectView extends Project {
  /** Null when the folder is gone or no longer a Git repository. */
  git: GitInfo | null;
  problem: string | null;
  stack: string[];
  instructions: string[];
}
/** One project, with what only its own page shows. */
export interface ProjectDetail extends ProjectView {
  branches: string[];
  /** Commands that fit what is in the repository. They are never used before the user saves them. */
  suggested: { setup: string; check: string };
  /** Approved work that the base branch does not have yet. */
  waiting: { branch: string; commits: { commit: string; subject: string }[] } | null;
}

export interface Run {
  id: string;
  projectId: string;
  taskId: string | null;
  kind: RunKind;
  /** Null for a check: no agent takes part. */
  provider: Provider | null;
  model: string | null;
  effort: string | null;
  /** What the agent was told, or the command of a check. Lists hold only its beginning. */
  prompt: string;
  /** `work`: where it began, and once it is over the commit with what it did. Null when it never got to the folder. `check`: what was tested. */
  commit: string | null;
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

export const TASK_STATUSES = ['BACKLOG', 'RUNNING', 'BLOCKED', 'REVIEW', 'COMPLETED', 'CANCELLED'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
/** Every change of status that there is. */
export const TASK_MOVES: Record<TaskStatus, readonly TaskStatus[]> = {
  BACKLOG: ['RUNNING', 'CANCELLED'],
  // Back to where it was, when a waiting run is taken back before it starts.
  RUNNING: ['REVIEW', 'BLOCKED', 'BACKLOG'],
  BLOCKED: ['RUNNING', 'REVIEW', 'CANCELLED'],
  REVIEW: ['RUNNING', 'COMPLETED', 'CANCELLED'],
  COMPLETED: [],
  CANCELLED: ['BACKLOG'],
};
/** Collects approved work. Only the user brings it into another branch. */
export const INTEGRATION_BRANCH = 'agents/integration';
export const PRIORITIES = ['HIGH', 'NORMAL', 'LOW'] as const;
export type Priority = (typeof PRIORITIES)[number];

export interface Task {
  id: string;
  projectId: string;
  /** Counts up within a project. */
  number: number;
  title: string;
  description: string;
  acceptance: string;
  /** Files that are expected to change. */
  files: string[];
  priority: Priority;
  /** Who has it now. */
  provider: Provider;
  model: string;
  effort: string | null;
  status: TaskStatus;
  /** Why it is blocked. */
  problem: string | null;
  branch: string | null;
  /** The folder of the task. Null when there is none. */
  worktree: string | null;
  mergedCommit: string | null;
  createdAt: string;
  updatedAt: string;
}
/** A task on the board, with the run that was last. Null when that was a check and the files have changed since. */
export interface TaskCard extends Task {
  last: Run | null;
}
/** `started` and `resolving` carry what the user said to the agent; `resolving` also brings in approved work. `cleaned` names what led out of the folder. */
export type TaskDeed = 'created' | 'edited' | 'started' | 'resolving' | 'cleaned' | 'ended' | 'checked' | 'saved' | 'discarded' | 'updated' | 'review' | 'approved' | 'abandoned' | 'reopened';
export interface TaskEntry {
  seq: number;
  at: string;
  deed: TaskDeed;
  text: string | null;
  runId: string | null;
  commit: string | null;
}
/** Something about a changed file that a reviewer should not miss. */
export type FileFlag = 'SECRET' | 'UNEXPECTED' | 'DEPENDENCIES' | 'MIGRATION' | 'AUTOMATION';
export interface ChangedFile {
  path: string;
  oldPath: string | null;
  change: 'added' | 'deleted' | 'changed' | 'renamed';
  /** Null for binary files. */
  added: number | null;
  removed: number | null;
  flags: FileFlag[];
}
export interface FilePatch extends ChangedFile {
  /** Null when it is too large to show. */
  patch: string | null;
}
export interface TaskWork {
  head: string;
  files: ChangedFile[];
  /** Changes in the folder that no commit holds. */
  unsaved: string[];
  /** Approved commits that this task does not have yet. */
  behind: number;
  /** Files that both sides changed, when it is behind. */
  conflicts: string[];
  /** Other open tasks that change the same files. */
  overlaps: { id: string; number: number; title: string; files: string[] }[];
}
export interface TaskView extends TaskCard {
  project: { id: string; name: string; path: string; checkCommand: string; baseBranch: string | null };
  log: TaskEntry[];
  runs: Run[];
  work: TaskWork | null;
  /** Why the folder or the branch could not be read. */
  workProblem: string | null;
  /** The last check of exactly this state. */
  check: Run | null;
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

const command = z.string().trim().max(300).regex(/^[^\r\n]*$/);
export const projectInput = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(500),
  baseBranch: z.string().min(1).max(200).nullable(),
  setupCommand: command,
  checkCommand: command,
  autoCheck: z.boolean(),
});
export const newProjectInput = z.object({ path: z.string().trim().min(3).max(400), name: z.string().trim().max(80).optional(), description: z.string().trim().max(500).default('') });
const agentChoice = {
  provider: z.enum(PROVIDERS),
  // A model or effort becomes an argument of a program: it must never look like an option.
  model: z.string().regex(/^[a-z0-9][\w.:[\]-]{0,79}$/i),
  effort: z.string().regex(/^[a-z]{2,12}$/).nullable().default(null),
};
export const newRunInput = z.object({ projectId: z.string().min(1).max(60), ...agentChoice, prompt: z.string().trim().min(1).max(50_000) });
/** Inside the repository, written with forward slashes. */
const filePath = z.string().trim().transform((path) => path.replaceAll('\\', '/').replace(/^\.\//, '')).pipe(z.string().min(1).max(300).regex(/^(?!\/)(?![a-z]:)(?!.*(^|\/)\.\.(\/|$))[^\0\r\n]+$/i));
export const taskInput = z.object({
  title: z.string().trim().min(1).max(150).regex(/^[^\r\n]*$/),
  description: z.string().trim().max(20_000).default(''),
  acceptance: z.string().trim().max(5000).default(''),
  files: z.array(filePath).max(60).default([]),
  priority: z.enum(PRIORITIES).default('NORMAL'),
  ...agentChoice,
});
export const newTaskInput = taskInput.extend({ projectId: z.string().min(1).max(60) });
export type TaskInput = z.infer<typeof taskInput>;
export type NewTaskInput = z.infer<typeof newTaskInput>;
/** `resolve`: bring in the approved work and let the agent settle the files that both sides changed. */
export const startInput = z.object({ ...agentChoice, note: z.string().trim().max(20_000).default(''), resolve: z.boolean().default(false) });
/** `head` is what the reviewer looked at. `unchecked`: approve although no check of it has passed. */
export const approveInput = z.object({ head: z.string().regex(/^[0-9a-f]{40,64}$/), unchecked: z.boolean().default(false) });
export type StartInput = z.infer<typeof startInput>;
export type ApproveInput = z.infer<typeof approveInput>;
export const settingsInput = z.object({ maxConcurrent: z.int().min(1).max(4), timeoutMinutes: z.int().min(1).max(120) });
export const agentInput = z.object({ paused: z.boolean() });
export const modelInput = z.object({ provider: z.enum(PROVIDERS), model: newRunInput.shape.model, enabled: z.boolean() });
