// Tasks: what is to be done, who does it, in which folder, and what the user decided about it.
import {
  type ApproveInput, type FileFlag, type FilePatch, INTEGRATION_BRANCH, type NewTaskInput, type Project, PROVIDER_LABEL, type Provider, type Run, type StartInput, type Task, TASK_MOVES, type TaskCard,
  type TaskDeed, type TaskEntry, type TaskInput, type TaskStatus, type TaskView, type TaskWork,
} from '@adm/shared';
import { createHash, randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import type { Agents } from './agents/service.ts';
import type { AgentAdapter } from './agents/types.ts';
import { writeBrief } from './brief.ts';
import type { Database } from './db.ts';
import { git, listOf } from './git.ts';
import { messageOf, Problem } from './problem.ts';
import { shellLine } from './processes.ts';
import type { Projects } from './projects.ts';
import { isSecretFile, redact } from './redact.ts';
import type { Runs } from './runs.ts';
import * as space from './workspace.ts';

type Row = Omit<Task, 'files'> & { files: string; setupKey: string | null };
const toTask = ({ files, setupKey: _setupKey, ...row }: Row): Task => ({ ...row, files: JSON.parse(files) });
const LABEL: Record<TaskStatus, string> = { BACKLOG: 'รอทำ', RUNNING: 'กำลังทำ', BLOCKED: 'ติดอยู่', REVIEW: 'รอตรวจ', COMPLETED: 'เสร็จแล้ว', CANCELLED: 'ยกเลิกแล้ว' };
const NOT_SAVED = 'มีไฟล์ในโฟลเดอร์ของงานที่ยังไม่บันทึก เลือกว่าจะรวมหรือทิ้งก่อน';
const SETUP_DONE = '::adm-setup-done::';

const DEPENDENCIES = /(^|\/)(package\.json|pnpm-lock\.yaml|package-lock\.json|yarn\.lock|bun\.lockb?|pnpm-workspace\.yaml|\.npmrc|\.pnpmfile\.c?js|\.yarnrc(\.yml)?|requirements[^/]*\.txt|pyproject\.toml|poetry\.lock|go\.(mod|sum)|cargo\.(toml|lock)|[^/]+\.csproj|packages\.lock\.json|gemfile(\.lock)?|composer\.(json|lock))$/i;
const MIGRATION = /(^|\/)migrations?\/|\.sql$|(^|\/)schema\.prisma$/i;
const AUTOMATION = /^\.(github|gitlab|husky|vscode|claude|codex|circleci)\/|(^|\/)(\.gitlab-ci\.yml|azure-pipelines\.yml|jenkinsfile|dockerfile|docker-compose[^/]*\.ya?ml|makefile|\.mcp\.json|claude\.md|agents\.md)$|\.(ps1|bat|cmd|sh)$/i;
/** Whether a file is one of those the task names: a path, a folder, or a pattern with stars. */
export function isExpected(path: string, names: string[]) {
  return names.some((name) => {
    if (path === name || path.startsWith(name.endsWith('/') ? name : `${name}/`)) return true;
    if (!name.includes('*')) return false;
    const pattern = name.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*+\/?/g, (stars) => (stars.startsWith('**') ? '.*' : `[^/]*${stars.endsWith('/') ? '/' : ''}`));
    return new RegExp(`^${pattern}$`).test(path);
  });
}
export const flagsOf = (path: string, expected: string[]): FileFlag[] => [
  ...(isSecretFile(path) ? (['SECRET'] as const) : []),
  ...(expected.length && !isExpected(path, expected) ? (['UNEXPECTED'] as const) : []),
  ...(DEPENDENCIES.test(path) ? (['DEPENDENCIES'] as const) : []),
  ...(MIGRATION.test(path) ? (['MIGRATION'] as const) : []),
  ...(AUTOMATION.test(path) ? (['AUTOMATION'] as const) : []),
];

/** One at a time for the branches and folders of a project. */
const queues = new Map<string, Promise<unknown>>();
function inTurn<T>(projectId: string, work: () => Promise<T>): Promise<T> {
  const turn = (queues.get(projectId) ?? Promise.resolve()).then(work, work);
  queues.set(projectId, turn.catch(() => {}));
  return turn;
}

export function createTasks(deps: { db: Database; projects: Projects; runs: Runs; agents: Agents; adapters: Record<Provider, AgentAdapter> }) {
  const { db, projects, runs, agents, adapters } = deps;
  const bus = new EventEmitter<{ task: [TaskCard] }>().setMaxListeners(100);

  const row = (id: string) => {
    const found = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as unknown as Row | undefined;
    if (!found) throw new Problem(404, 'ไม่พบงานนี้');
    return found;
  };
  const get = (id: string) => toTask(row(id));
  function card(task: Task): TaskCard {
    const last = runs.ofTask(task.id, 1, 300)[0] ?? null;
    // A check says nothing about files that changed after it.
    const old = last?.kind === 'check' && db.prepare("SELECT 1 FROM taskLog WHERE taskId = ? AND deed IN ('saved', 'updated') AND at > ?").get(task.id, last.createdAt);
    return { ...task, last: old ? null : last };
  }
  function set(id: string, news: Partial<Row>) {
    const all: Partial<Row> = { ...news, updatedAt: new Date().toISOString() };
    const names = Object.keys(all) as (keyof Row)[];
    db.prepare(`UPDATE tasks SET ${names.map((name) => `"${name}" = ?`).join(', ')} WHERE id = ?`).run(...names.map((name) => all[name] ?? null), id);
    bus.emit('task', card(get(id)));
  }
  function log(taskId: string, deed: TaskDeed, { text = null, runId = null, commit = null }: Partial<Omit<TaskEntry, 'seq' | 'at' | 'deed'>> = {}) {
    db.prepare('INSERT INTO taskLog (taskId, seq, at, deed, text, runId, "commit") SELECT ?, coalesce(max(seq), 0) + 1, ?, ?, ?, ?, ? FROM taskLog WHERE taskId = ?').run(taskId, new Date().toISOString(), deed, text && redact(text), runId, commit, taskId);
  }
  /** The only way a task changes its status. */
  function move(id: string, to: TaskStatus, news: Partial<Row> = {}) {
    const { status } = get(id);
    if (!TASK_MOVES[status].includes(to)) throw new Problem(409, `งานที่ "${LABEL[status]}" เปลี่ยนเป็น "${LABEL[to]}" ไม่ได้`);
    set(id, { problem: null, ...news, status: to });
  }
  const isOpen = (folder: string | null): folder is string => Boolean(folder && existsSync(folder));
  /** The folder of a task that nobody works in right now. */
  function folderAtRest(id: string) {
    const task = get(id);
    if (task.status === 'RUNNING' || runs.isAtWork(id)) throw new Problem(409, 'ยังมีการรันของงานนี้อยู่ รอให้จบหรือหยุดก่อน');
    if (!isOpen(task.worktree)) throw new Problem(409, 'งานนี้ยังไม่มีโฟลเดอร์');
    return { task, worktree: task.worktree, project: projects.get(task.projectId) };
  }
  const demandSaved = async (worktree: string) => {
    const state = await space.stateOf(worktree);
    if (state.unsaved.length) throw new Problem(409, NOT_SAVED);
    return state;
  };
  const baseOf = (project: Project) => project.baseBranch ?? 'HEAD';

  /** From where to where the work of a task goes. */
  async function rangeOf(task: Task, project: Project, heads?: space.Heads): Promise<(space.Place & { merged: boolean }) | null> {
    if (task.mergedCommit) return { head: task.mergedCommit, base: `${task.mergedCommit}^`, behind: 0, conflicts: [], merged: true };
    if (!task.branch) return null;
    const place = await space.placeOf(project.path, heads ?? (await space.headsOf(project.path, baseOf(project))), task.branch, baseOf(project));
    if (!place) throw new Problem(409, `ไม่พบ branch ${task.branch} ของงานนี้ใน repository`);
    return { ...place, merged: false };
  }
  async function workOf(task: Task, project: Project): Promise<TaskWork | null> {
    if (!task.branch && !task.mergedCommit) return null;
    const live = task.status === 'RUNNING' && isOpen(task.worktree) ? task.worktree : null;
    const [heads, state] = await Promise.all([space.headsOf(project.path, baseOf(project)), !live && !task.mergedCommit && isOpen(task.worktree) ? space.stateOf(task.worktree) : null]);
    const range = await rangeOf(task, project, heads);
    if (!range) return null;
    const settled = () => space.changedFiles(project.path, range.base, range.head);
    const files = await (live ? space.changedSince(live, range.base).catch(settled) : settled()); // The folder may be in the making.
    const overlaps: TaskWork['overlaps'] = [];
    if (!range.merged)
      for (const other of listRows(project.id).filter(({ id, status, branch }) => id !== task.id && branch && ['RUNNING', 'BLOCKED', 'REVIEW'].includes(status))) {
        const theirs = await rangeOf(other, project, heads).then((place) => place && space.changedFiles(project.path, place.base, place.head)).catch(() => null);
        const same = theirs?.filter(({ path }) => files.some((file) => file.path === path)).map(({ path }) => path) ?? [];
        if (same.length) overlaps.push({ id: other.id, number: other.number, title: other.title, files: same });
      }
    return { head: range.head, files: files.map((file) => ({ ...file, flags: flagsOf(file.path, task.files) })), unsaved: state?.unsaved ?? [], behind: range.behind, conflicts: range.conflicts, overlaps };
  }
  const listRows = (projectId: string) => (db.prepare('SELECT * FROM tasks WHERE projectId = ? ORDER BY number DESC').all(projectId) as unknown as Row[]).map(toTask);

  const outputOf = (run: Run) => runs.events(run.id).map(({ event }) => (event.kind === 'output' ? event.text : '')).filter(Boolean).join('\n');
  const lastCheck = (taskId: string, head: string) => runs.ofTask(taskId).find((run) => run.kind === 'check' && run.commit === head) ?? null;

  /** Collects what the next agent needs to know, from the folder or, before there is one, from the branch it will start from. And the files it must not open. */
  async function briefFor(task: Task, project: Project, provider: Provider, note: string, conflicts: string[]) {
    const adapter = adapters[provider];
    const worktree = isOpen(task.worktree) ? task.worktree : null;
    const heads = await space.headsOf(project.path, baseOf(project));
    const range = await rangeOf(task, project, heads);
    const at = range?.head ?? heads.get(INTEGRATION_BRANCH) ?? heads.get(baseOf(project));
    const known = at ? new Set(listOf(await git(project.path, 'ls-tree', '-r', '-z', '--name-only', at))) : new Set<string>();
    const changed = range ? await space.changedFiles(project.path, range.base, range.head) : [];
    // Contents say most of it already.
    const diff = range && changed.length ? await space.textBetween(project.path, range.base, range.head, adapter.wantsContents ? 12_000 : 40_000) : null;
    const notes = new Map((db.prepare("SELECT runId, text FROM taskLog WHERE taskId = ? AND deed IN ('started', 'resolving')").all(task.id) as { runId: string; text: string | null }[]).map(({ runId, text }) => [runId, text]));

    const contents: { path: string; text: string }[] = [];
    if (adapter.wantsContents && at) {
      let size = 0;
      const wanted = new Set([...conflicts, ...task.files, ...changed.filter(({ change }) => change !== 'deleted').map(({ path }) => path)]);
      for (const path of wanted) {
        // Only what Git holds: files it ignores may be private.
        if ((!known.has(path) && !conflicts.includes(path)) || isSecretFile(path)) continue;
        const raw = worktree ? await readFile(join(worktree, path), 'utf8').catch(() => null) : await git(project.path, 'cat-file', 'blob', `${at}:${path}`).catch(() => null);
        const text = raw?.replaceAll('\r\n', '\n');
        // A text with something taken out of it would not match the file.
        if (text === undefined || text.includes('\0') || text.length > 60_000 || size + text.length > 160_000 || redact(text) !== text) continue;
        size += text.length;
        contents.push({ path, text });
      }
    }
    const check = range ? lastCheck(task.id, range.head) : null;
    const prompt = writeBrief({
      task, note, conflicts, contents, changed, hint: adapter.hint,
      instructions: adapter.ownRules && known.has(adapter.ownRules) ? [] : ['AGENTS.md', 'CLAUDE.md'].filter((name) => known.has(name)),
      earlier: runs.ofTask(task.id).filter((run) => run.kind === 'work' && run.commit && run.endedAt).reverse().map((run) => ({ ...run, note: notes.get(run.id) ?? null })),
      diff,
      check: check && (check.status === 'FINISHED' || check.reason === 'CHECK') ? { command: check.prompt, passed: check.status === 'FINISHED', output: outputOf(check) } : null,
    });
    return { prompt, secrets: [...known].filter(isSecretFile) };
  }

  /** Brings a task to rest after its agent has ended: keeps what is there, and says what the user can do next. */
  async function settle(run: Run, was?: { status: TaskStatus; problem: string | null }) {
    const task = get(run.taskId!);
    if (task.status !== 'RUNNING') return;
    // Taken back before it began: nothing has happened.
    if (!run.startedAt) return move(task.id, was?.status ?? (task.branch ? 'BLOCKED' : 'BACKLOG'), { problem: was ? was.problem : task.branch ? run.message : null });
    const who = PROVIDER_LABEL[run.provider!];
    let to: TaskStatus = 'BLOCKED';
    let problem: string | null = null;
    let commit: string | null = null;
    try {
      const project = projects.get(task.projectId);
      // A run that never got as far as the folder has nothing in it: what is there belongs to the user.
      const own = run.commit && isOpen(task.worktree) ? task.worktree : null;
      const taken = own ? await space.tidy(own) : [];
      if (taken.length) log(task.id, 'cleaned', { runId: run.id, text: taken.slice(0, 20).join('\n') });
      const merge = own ? await space.settleMerge(own, run.status === 'FINISHED') : null;
      const saved = own && (await space.checkpoint(own, `${task.title} (#${task.number})\n\nWork in progress by ${who}, kept when the run ended: ${run.status.toLowerCase()}.\n`));
      const range = await rangeOf(task, project);
      if (saved && range) runs.setCommit(run.id, (commit = range.head));
      const any = range ? (await space.changedFiles(project.path, range.base, range.head)).length > 0 : false;
      const undone = merge && (merge.left.length || run.status !== 'FINISHED');
      const kept = undone ? ' การรวมที่ค้างอยู่ถูกถอนออก งานกลับเป็นเหมือนก่อนรวม' : any ? ' สิ่งที่ทำไว้ถูกเก็บแล้ว' : '';
      if (run.status === 'FINISHED' && merge?.left.length) problem = `${who} ยังแก้ไฟล์ที่ชนกันไม่ครบ (${merge.left.join(', ')})${kept}`;
      else if (run.status === 'FINISHED' && any) to = 'REVIEW';
      else if (run.status === 'FINISHED') problem = `${who} จบโดยไม่ได้แก้ไฟล์ อ่านคำตอบแล้วบอกให้ทำต่อ หรือยกเลิกงาน`;
      else if (run.status === 'CANCELLED') problem = `คุณหยุดงานไว้${kept}`;
      else if (run.status === 'TIMED_OUT') problem = `${who} ทำนานเกินเวลาที่ตั้งไว้${kept}`;
      else if (run.status === 'INTERRUPTED') problem = `แอปปิดไประหว่างทำงาน${kept}`;
      else if (run.reason === 'USAGE_LIMIT') problem = `โควตาของ ${who} หมดระหว่างทำงาน${kept} ให้ agent อื่นทำต่อได้`;
      else if (run.reason === 'NOT_READY') problem = run.message;
      else problem = `${who} ทำไม่สำเร็จ: ${run.message ?? 'ไม่ทราบสาเหตุ'}${kept}`;
    } catch (error) {
      to = 'BLOCKED';
      problem = `เก็บงานหลังรันไม่สำเร็จ: ${messageOf(error)}`;
    }
    log(task.id, 'ended', { runId: run.id, commit, text: problem });
    move(task.id, to, { problem });
    const { autoCheck, checkCommand } = projects.get(task.projectId);
    if (to === 'REVIEW' && autoCheck && checkCommand) queueMicrotask(() => void afterRest(task.id));
  }
  /** The run that has just ended lets go of the task a moment later. */
  async function afterRest(id: string) {
    for (let i = 0; i < 50 && runs.isAtWork(id); i++) await new Promise((next) => setTimeout(next, 100));
    await check(id).catch((error) => console.error(messageOf(error)));
  }

  async function check(id: string) {
    const { task, worktree, project } = folderAtRest(id);
    if (!['REVIEW', 'BLOCKED'].includes(task.status)) throw new Problem(409, 'งานนี้ไม่มีอะไรให้ตรวจตอนนี้');
    if (!project.checkCommand) throw new Problem(409, 'ยังไม่ได้ตั้งคำสั่งตรวจในหน้าตั้งค่าของโปรเจกต์');
    const { head } = await demandSaved(worktree);
    folderAtRest(id); // Nobody else was faster.
    return runs.create({ projectId: project.id, taskId: id, kind: 'check', provider: null, model: null, effort: null, prompt: project.checkCommand, commit: head }, {
      async prepare() {
        const [now, files] = await Promise.all([space.stateOf(worktree), git(project.path, 'ls-tree', '-r', '-z', head)]);
        // It may have waited for a while, and the answer counts for this commit only.
        if (now.head !== head || now.unsaved.length) throw new Problem(409, 'ไฟล์ของงานเปลี่ยนไประหว่างรอคิว สั่งตรวจอีกครั้ง');
        // Packages are installed once, and again when a file that names them changes.
        const named = listOf(files).filter((line) => DEPENDENCIES.test(line.split('\t')[1] ?? ''));
        const key = createHash('sha256').update([project.setupCommand, ...named].join('\n')).digest('hex');
        const fresh = project.setupCommand && row(id).setupKey !== key;
        return {
          cwd: worktree,
          command: shellLine(fresh ? `${project.setupCommand} && echo ${SETUP_DONE} && ${project.checkCommand}` : project.checkCommand),
          parse(line) {
            if (line.trim() === SETUP_DONE) return (set(id, { setupKey: key }), []);
            return [{ kind: 'output', text: stripVTControlCharacters(line) }];
          },
        };
      },
      async after(run) {
        log(id, 'checked', { runId: run.id, commit: run.commit, text: run.status === 'FINISHED' ? 'ผ่าน' : run.reason === 'CHECK' ? 'ไม่ผ่าน' : 'ไม่จบ' });
        set(id, {});
      },
    });
  }

  /** Removes the folder of a task that is over. Kept for the next start of the app when a program still uses it. */
  const close = (id: string) =>
    inTurn(get(id).projectId, async () => {
      const { projectId, worktree, branch, status } = get(id);
      const { path, baseBranch } = projects.get(projectId);
      try {
        if (worktree) await space.closeWorkspace(path, worktree);
        set(id, { worktree: null, setupKey: null });
        const place = branch ? await space.placeOf(path, await space.headsOf(path, baseBranch ?? 'HEAD'), branch, baseBranch ?? 'HEAD') : null;
        // Everything of an approved task is in one commit now, and a branch without work of its own is of no use.
        if (!branch || !place || (status !== 'COMPLETED' && place.head !== place.base)) return;
        await space.deleteBranch(path, branch, place.head);
        if (status !== 'COMPLETED') set(id, { branch: null });
      } catch (error) {
        console.error(messageOf(error));
      }
    });

  return {
    bus,
    get,
    check,
    list: (projectId: string) => listRows(projects.get(projectId).id).map(card),
    /** Tasks of all projects that need the user. */
    waiting: () => (db.prepare("SELECT * FROM tasks WHERE status IN ('REVIEW', 'BLOCKED') ORDER BY updatedAt DESC").all() as unknown as Row[]).map(toTask).map(card),

    async view(id: string): Promise<TaskView> {
      const task = get(id);
      const project = projects.get(task.projectId);
      let work: TaskWork | null = null;
      let workProblem: string | null = null;
      try {
        work = await workOf(task, project);
      } catch (error) {
        workProblem = messageOf(error);
      }
      const { name, path, checkCommand, baseBranch } = project;
      return {
        ...card(get(id)), work, workProblem, project: { id: project.id, name, path, checkCommand, baseBranch }, runs: runs.ofTask(id),
        log: db.prepare('SELECT seq, at, deed, text, runId, "commit" FROM taskLog WHERE taskId = ? ORDER BY seq').all(id) as unknown as TaskEntry[],
        check: work && !task.mergedCommit ? lastCheck(id, work.head) : null,
      };
    },
    async diff(id: string): Promise<FilePatch[]> {
      const task = get(id);
      const project = projects.get(task.projectId);
      const range = await rangeOf(task, project);
      if (!range) return [];
      const [files, texts] = await Promise.all([space.changedFiles(project.path, range.base, range.head), space.patches(project.path, range.base, range.head)]);
      return files.map((file, index) => ({ ...file, flags: flagsOf(file.path, task.files), patch: texts?.length === files.length ? texts[index]! : null }));
    },
    /** Exactly what an agent would be told now. */
    async brief(id: string, provider: Provider, note: string) {
      const task = get(id);
      return (await briefFor(task, projects.get(task.projectId), provider, note, [])).prompt;
    },

    create({ projectId, ...input }: NewTaskInput) {
      projects.get(projectId);
      agents.choose(input);
      const id = randomUUID();
      const now = new Date().toISOString();
      db.prepare(`INSERT INTO tasks (id, projectId, number, title, description, acceptance, files, priority, provider, model, effort, status, createdAt, updatedAt)
        SELECT ?, ?, coalesce(max(number), 0) + 1, ?, ?, ?, ?, ?, ?, ?, ?, 'BACKLOG', ?, ? FROM tasks WHERE projectId = ?`).run(
        id, projectId, redact(input.title), redact(input.description), redact(input.acceptance), JSON.stringify(input.files), input.priority, input.provider, input.model, input.effort, now, now, projectId,
      );
      log(id, 'created');
      bus.emit('task', card(get(id)));
      return card(get(id));
    },
    edit(id: string, input: TaskInput) {
      if (!['BACKLOG', 'BLOCKED', 'REVIEW'].includes(get(id).status)) throw new Problem(409, 'แก้รายละเอียดของงานนี้ไม่ได้ในตอนนี้');
      agents.choose(input);
      set(id, { ...input, title: redact(input.title), description: redact(input.description), acceptance: redact(input.acceptance), files: JSON.stringify(input.files) });
      log(id, 'edited');
      return card(get(id));
    },

    /** Gives a task to an agent: the first time, to go on, to change something after a review, or in place of another agent. */
    async start(id: string, input: StartInput) {
      const { worktree, status: now } = get(id);
      agents.choose(input);
      if (now === 'REVIEW' && !input.note && !input.resolve) throw new Problem(400, 'บอก agent ว่าต้องแก้อะไร');
      if (isOpen(worktree)) await demandSaved(worktree);
      if (runs.isAtWork(id)) throw new Problem(409, 'ยังมีการรันของงานนี้อยู่ รอให้จบหรือหยุดก่อน');
      const { status, problem, projectId, title, number } = get(id);
      move(id, 'RUNNING', { provider: input.provider, model: input.model, effort: input.effort });
      const run = runs.create({ projectId, taskId: id, kind: 'work', provider: input.provider, model: input.model, effort: input.effort, prompt: `# Task #${number}: ${title}` }, {
        async prepare({ id: runId }) {
          const project = projects.get(projectId);
          const exe = await agents.program(input.provider);
          const conflicts = await inTurn(projectId, async () => {
            const { branch, number: no, title: name } = get(id);
            const fresh = !branch || input.resolve ? await space.syncIntegration(project.path, await projects.base(projectId)) : null;
            const place = branch ? { branch, worktree: space.folderOf(project.path, branch) } : space.freeNames(project.path, fresh!.heads, no, name);
            set(id, place);
            await space.openWorkspace(project.path, place, branch ? undefined : fresh!.integration);
            // From here on the folder belongs to this run: see `settle`.
            runs.setCommit(runId, branch ? (await demandSaved(place.worktree)).head : fresh!.integration);
            return input.resolve ? space.takeInWithMarks(place.worktree) : [];
          });
          const task = get(id);
          const adapter = adapters[input.provider];
          const { prompt, secrets } = await briefFor(task, projects.get(projectId), input.provider, input.note, conflicts);
          runs.setPrompt(runId, prompt);
          return { cwd: task.worktree!, command: adapter.workCommand(exe, { model: input.model, effort: input.effort, prompt, secrets }), parse: adapter.parse };
        },
        after: (ended) => settle(ended, { status, problem }),
      });
      log(id, input.resolve ? 'resolving' : 'started', { runId: run.id, text: input.note || null });
      return run;
    },
    async save(id: string) {
      const { worktree, task } = folderAtRest(id);
      const out = await space.strays(worktree);
      if (out.length) throw new Problem(409, `มีลิงก์ที่ชี้ออกนอกโฟลเดอร์ของงาน หรือ repository ซ้อนอยู่ รวมเข้างานไม่ได้: ${out.join(', ')} ลบออกก่อน หรือเลือกทิ้ง`);
      if (await space.checkpoint(worktree, `${task.title} (#${task.number})\n\nChanges made by hand.\n`)) log(id, 'saved', { commit: (await space.stateOf(worktree)).head });
      set(id, {});
    },
    async discard(id: string) {
      const { worktree } = folderAtRest(id);
      const { unsaved } = await space.stateOf(worktree);
      await space.discard(worktree);
      if (unsaved.length) log(id, 'discarded', { text: unsaved.slice(0, 20).join('\n') });
      set(id, {});
    },
    /** Brings approved work of other tasks in, so that what is reviewed and tested is what will be approved. */
    async update(id: string) {
      const { worktree, project, task } = folderAtRest(id);
      await demandSaved(worktree);
      await inTurn(project.id, async () => {
        const base = await projects.base(project.id);
        const { heads } = await space.syncIntegration(project.path, base);
        const place = await space.placeOf(project.path, heads, task.branch!, base);
        if (!place?.behind) return;
        if (place.conflicts.length) throw new Problem(409, `รวมเองไม่ได้ เพราะแก้ไฟล์เดียวกัน: ${place.conflicts.join(', ')} ให้ agent แก้ไฟล์ที่ชนกัน`);
        folderAtRest(id);
        await space.takeIn(worktree);
        log(id, 'updated', { commit: (await space.stateOf(worktree)).head });
      });
      set(id, {});
    },
    /** The user finds that a blocked task is good enough to look at. */
    async review(id: string) {
      const { task, project } = folderAtRest(id);
      const range = await rangeOf(task, project);
      if (!range || !(await space.changedFiles(project.path, range.base, range.head)).length) throw new Problem(409, 'งานนี้ยังไม่มีการแก้ไฟล์ให้ตรวจ');
      move(id, 'REVIEW');
      log(id, 'review');
    },
    async approve(id: string, { head, unchecked }: ApproveInput) {
      const { worktree, project } = folderAtRest(id);
      if (get(id).status !== 'REVIEW') throw new Problem(409, 'อนุมัติได้เฉพาะงานที่รอตรวจ');
      await demandSaved(worktree);
      const commit = await inTurn(project.id, async () => {
        const { branch, title, number, description, provider, model } = folderAtRest(id).task;
        if (project.checkCommand && !unchecked && lastCheck(id, head)?.status !== 'FINISHED') throw new Problem(409, 'โค้ดชุดนี้ยังไม่ผ่านการตรวจ');
        const merged = await space.approve(project.path, baseOf(project), branch!, head, `${title}\n\n${description ? `${description.slice(0, 2000)}\n\n` : ''}Task: #${number}\nAgent: ${PROVIDER_LABEL[provider]} (${model})\n`);
        move(id, 'COMPLETED', { mergedCommit: merged });
        return merged;
      });
      log(id, 'approved', { commit, text: unchecked ? 'อนุมัติโดยยังไม่ผ่านการตรวจ' : null });
      await close(id);
    },
    /** Gives a task up. What was done stays on its branch. */
    async abandon(id: string) {
      const { status, title, number, worktree } = get(id);
      if (status === 'RUNNING' || runs.isAtWork(id)) throw new Problem(409, 'หยุดการรันก่อนยกเลิกงาน');
      if (!TASK_MOVES[status].includes('CANCELLED')) throw new Problem(409, `ยกเลิกงานที่ "${LABEL[status]}" ไม่ได้`);
      if (isOpen(worktree)) {
        await space.tidy(worktree);
        await space.checkpoint(worktree, `${title} (#${number})\n\nChanges made by hand, kept when the task was given up.\n`);
      }
      move(id, 'CANCELLED');
      log(id, 'abandoned');
      await close(id);
    },
    /** Back to the start. What was done before is still on the branch, and is where the next agent goes on. */
    async reopen(id: string) {
      const { status, worktree, projectId, branch } = get(id);
      if (status === 'CANCELLED' && worktree) await close(id);
      if (get(id).worktree) throw new Problem(409, 'ยังลบโฟลเดอร์เดิมของงานนี้ไม่ได้ ปิดโปรแกรมที่ใช้โฟลเดอร์นั้นอยู่ก่อน');
      const gone = branch && !(await space.commitOf(projects.get(projectId).path, `refs/heads/${branch}`));
      move(id, 'BACKLOG', gone ? { branch: null } : {});
      log(id, 'reopened');
    },

    /** After a crash, once the runs are cleaned up: no task may look as if somebody worked on it. */
    async recover() {
      for (const { id } of db.prepare("SELECT id FROM tasks WHERE status = 'RUNNING'").all() as { id: string }[]) {
        const last = runs.ofTask(id).find(({ kind }) => kind === 'work');
        if (last) await settle(last);
        else move(id, 'BLOCKED', { problem: 'แอปปิดไประหว่างทำงาน' });
      }
      for (const { id } of db.prepare("SELECT id FROM tasks WHERE status IN ('COMPLETED', 'CANCELLED') AND worktree IS NOT NULL").all() as { id: string }[]) await close(id);
    },
  };
}
export type Tasks = ReturnType<typeof createTasks>;
