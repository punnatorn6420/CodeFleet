import { INTEGRATION_BRANCH, type Project, type ProjectDetail, type ProjectView } from '@adm/shared';
import { randomUUID } from 'node:crypto';
import { readFile, realpath, stat } from 'node:fs/promises';
import { basename, isAbsolute, join, normalize, relative } from 'node:path';
import type { Database } from './db.ts';
import { git, gitInfo, topLevel } from './git.ts';
import { Problem } from './problem.ts';
import { approvedBeyond, commitOf, PREFIX } from './workspace.ts';

const PACKAGES: Record<string, string> = {
  next: 'Next.js', react: 'React', vue: 'Vue', '@angular/core': 'Angular', svelte: 'Svelte', vite: 'Vite', fastify: 'Fastify', express: 'Express', '@nestjs/core': 'NestJS',
  tailwindcss: 'Tailwind CSS', typescript: 'TypeScript', zod: 'Zod', prisma: 'Prisma', 'better-sqlite3': 'SQLite', vitest: 'Vitest', playwright: 'Playwright', '@playwright/test': 'Playwright', electron: 'Electron',
};
const FILES: [RegExp, string][] = [
  [/(^|\/)pnpm-lock\.yaml$/, 'pnpm'], [/\.csproj$/, '.NET'], [/(^|\/)(pyproject\.toml|requirements\.txt)$/, 'Python'], [/(^|\/)go\.mod$/, 'Go'], [/(^|\/)Cargo\.toml$/, 'Rust'],
  [/(^|\/)pom\.xml$/, 'Java'], [/(^|\/)composer\.json$/, 'PHP'], [/(^|\/)Dockerfile$/, 'Docker'],
];
const INSTRUCTIONS = ['AGENTS.md', 'CLAUDE.md', 'README.md'];

const filesOf = async (path: string) => (await git(path, 'ls-files')).split('\n').filter(Boolean);
/** The stack, read from the files that Git knows. */
async function lookAt(path: string, files: string[]) {
  const manifests = files.filter((file) => /(^|\/)package\.json$/.test(file)).slice(0, 40);
  const stack = new Set<string>();
  for (const text of await Promise.all(manifests.map((file) => readFile(join(path, file), 'utf8').catch(() => '{}'))))
    try {
      const { dependencies = {}, devDependencies = {} } = JSON.parse(text) as Record<string, Record<string, string>>;
      for (const name of Object.keys({ ...dependencies, ...devDependencies })) if (PACKAGES[name]) stack.add(PACKAGES[name]);
    } catch {
      // A broken package.json says nothing.
    }
  for (const [pattern, name] of FILES) if (files.some((file) => pattern.test(file))) stack.add(name);
  return { stack: [...stack], instructions: INSTRUCTIONS.filter((file) => files.includes(file)) };
}
/** Commands that fit the files at the top of the repository. */
async function suggest(path: string, names: string[]) {
  const files = new Set(names);
  if (files.has('package.json')) {
    const [tool, setup] = files.has('pnpm-lock.yaml') ? ['pnpm', 'pnpm install --frozen-lockfile'] : files.has('yarn.lock') ? ['yarn', 'yarn install --frozen-lockfile'] : ['npm run', files.has('package-lock.json') ? 'npm ci' : 'npm install'];
    const { scripts = {} } = (await readFile(join(path, 'package.json'), 'utf8').then(JSON.parse).catch(() => ({}))) as { scripts?: Record<string, string> };
    const names = scripts.check ? ['check'] : ['typecheck', 'lint', 'test'].filter((name) => scripts[name] && !/no test specified/.test(scripts[name]));
    return { setup, check: names.map((name) => `${tool} ${name}`).join(' && ') };
  }
  if ([...files].some((file) => /\.(sln|slnx|csproj)$/.test(file))) return { setup: 'dotnet restore', check: 'dotnet test' };
  if (files.has('go.mod')) return { setup: '', check: 'go test ./...' };
  if (files.has('Cargo.toml')) return { setup: '', check: 'cargo test' };
  return { setup: '', check: '' };
}

type Row = Omit<Project, 'autoCheck'> & { autoCheck: number };
const toProject = (row: Row): Project => ({ ...row, autoCheck: Boolean(row.autoCheck) });

export function createProjects(db: Database) {
  const all = () => (db.prepare('SELECT * FROM projects ORDER BY name COLLATE NOCASE').all() as unknown as Row[]).map(toProject);
  const get = (id: string) => {
    const row = db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as unknown as Row | undefined;
    if (!row) throw new Problem(404, 'ไม่พบโปรเจกต์นี้');
    return toProject(row);
  };
  const view = async (project: Project, files = filesOf(project.path)): Promise<ProjectView> => {
    try {
      const [info, seen] = await Promise.all([gitInfo(project.path), files.then((names) => lookAt(project.path, names))]);
      return { ...project, ...seen, git: info, problem: null };
    } catch {
      return { ...project, git: null, stack: [], instructions: [], problem: 'เปิดโฟลเดอร์นี้ไม่ได้ หรือไม่ใช่ Git repository แล้ว' };
    }
  };
  /** The branch that tasks start from: the one that is open now, until the user names another. */
  async function base(id: string): Promise<string> {
    const { baseBranch, path } = get(id);
    if (baseBranch) return baseBranch;
    const { branch, head } = await gitInfo(path);
    if (!branch || !head) throw new Problem(409, 'repository ต้องเปิดอยู่บน branch และมี commit อย่างน้อยหนึ่งครั้ง หรือเลือก branch หลักในหน้าตั้งค่าโปรเจกต์');
    if (branch.startsWith(PREFIX)) throw new Problem(409, `ตอนนี้เปิดอยู่ที่ ${branch} ซึ่งเป็น branch ของแอป เลือก branch หลักในหน้าตั้งค่าโปรเจกต์`);
    db.prepare('UPDATE projects SET baseBranch = ? WHERE id = ?').run(branch, id);
    return branch;
  }
  return {
    get,
    view,
    base,
    list: () => Promise.all(all().map((project) => view(project))),

    async detail(project: Project): Promise<ProjectDetail> {
      const files = filesOf(project.path);
      const seen = await view(project, files);
      if (!seen.git) return { ...seen, branches: [], suggested: { setup: '', check: '' }, waiting: null };
      const from = project.baseBranch ?? seen.git.branch;
      const [branches, suggested, commits] = await Promise.all([
        git(project.path, 'for-each-ref', '--format=%(refname:lstrip=2)', 'refs/heads').then((out) => out.split('\n').filter((name) => name && !name.startsWith(PREFIX))),
        suggest(project.path, await files),
        from ? approvedBeyond(project.path, from) : [],
      ]);
      return { ...seen, branches, suggested, waiting: commits.length ? { branch: INTEGRATION_BRANCH, commits } : null };
    },

    /** Registering a folder is what allows agents to work in it: only the root of a repository on this computer. */
    async add(input: { path: string; name?: string; description: string }) {
      const typed = input.path.replace(/^"(.*)"$/, '$1');
      if (!isAbsolute(typed) || /^[\\/]{2}/.test(typed)) throw new Problem(400, 'ใส่ path เต็มของโฟลเดอร์ในเครื่องนี้ เช่น D:\\work\\my-app');
      const path = await realpath(normalize(typed)).catch(() => null);
      if (!path || /^[\\/]{2}/.test(path) || !(await stat(path)).isDirectory()) throw new Problem(400, 'ไม่พบโฟลเดอร์นี้');
      const top = await topLevel(path);
      if (!top) throw new Problem(400, 'โฟลเดอร์นี้ไม่ใช่ Git repository');
      if (relative(await realpath(top), path)) throw new Problem(400, `ต้องเป็นโฟลเดอร์บนสุดของ repository: ${normalize(top)}`);
      if (/\.worktrees$/i.test(join(path, '..'))) throw new Problem(400, 'โฟลเดอร์นี้เป็นที่ทำงานของงานหนึ่งในแอป ให้เพิ่ม repository หลักแทน');
      if (all().some((project) => project.path.toLowerCase() === path.toLowerCase())) throw new Problem(409, 'ลงทะเบียนโปรเจกต์นี้ไว้แล้ว');
      const id = randomUUID();
      db.prepare('INSERT INTO projects (id, name, description, path, createdAt) VALUES (?, ?, ?, ?, ?)').run(id, input.name || basename(path), input.description, path, new Date().toISOString());
      return view(get(id));
    },
    async edit(id: string, input: Pick<Project, 'name' | 'description' | 'baseBranch' | 'setupCommand' | 'checkCommand' | 'autoCheck'>) {
      const { path } = get(id);
      if (input.baseBranch && (input.baseBranch.startsWith(PREFIX) || !(await commitOf(path, `refs/heads/${input.baseBranch}`)))) throw new Problem(400, `ไม่มี branch ${input.baseBranch}`);
      db.prepare('UPDATE projects SET name = ?, description = ?, baseBranch = ?, setupCommand = ?, checkCommand = ?, autoCheck = ? WHERE id = ?').run(
        input.name, input.description, input.baseBranch, input.setupCommand, input.checkCommand, Number(input.autoCheck), id,
      );
      return get(id);
    },
    /** Forgets the project, its tasks and runs. The repository itself is left alone. */
    remove(id: string) {
      get(id);
      if (db.prepare("SELECT 1 FROM runs WHERE projectId = ? AND status IN ('QUEUED', 'RUNNING')").get(id)) throw new Problem(409, 'ยังมีงานรันอยู่ในโปรเจกต์นี้ ยกเลิกงานก่อน');
      const { open } = db.prepare('SELECT count(*) AS open FROM tasks WHERE projectId = ? AND worktree IS NOT NULL').get(id) as { open: number };
      if (open) throw new Problem(409, `ยังมีงานที่มีโฟลเดอร์ค้างอยู่ ${open} งาน อนุมัติหรือยกเลิกงานเหล่านั้นก่อน`);
      db.prepare('DELETE FROM projects WHERE id = ?').run(id);
    },
  };
}
export type Projects = ReturnType<typeof createProjects>;
