import type { Project, ProjectView } from '@adm/shared';
import { randomUUID } from 'node:crypto';
import { readFile, realpath, stat } from 'node:fs/promises';
import { basename, isAbsolute, join, normalize, relative } from 'node:path';
import type { Database } from './db.ts';
import { git, gitInfo, topLevel } from './git.ts';
import { Problem } from './problem.ts';

const PACKAGES: Record<string, string> = {
  next: 'Next.js', react: 'React', vue: 'Vue', '@angular/core': 'Angular', svelte: 'Svelte', vite: 'Vite', fastify: 'Fastify', express: 'Express', '@nestjs/core': 'NestJS',
  tailwindcss: 'Tailwind CSS', typescript: 'TypeScript', zod: 'Zod', prisma: 'Prisma', 'better-sqlite3': 'SQLite', vitest: 'Vitest', playwright: 'Playwright', '@playwright/test': 'Playwright', electron: 'Electron',
};
const FILES: [RegExp, string][] = [
  [/(^|\/)pnpm-lock\.yaml$/, 'pnpm'], [/\.csproj$/, '.NET'], [/(^|\/)(pyproject\.toml|requirements\.txt)$/, 'Python'], [/(^|\/)go\.mod$/, 'Go'], [/(^|\/)Cargo\.toml$/, 'Rust'],
  [/(^|\/)pom\.xml$/, 'Java'], [/(^|\/)composer\.json$/, 'PHP'], [/(^|\/)Dockerfile$/, 'Docker'],
];
const INSTRUCTIONS = ['AGENTS.md', 'CLAUDE.md', 'README.md'];

/** The stack, read from the files that Git knows. */
async function lookAt(path: string) {
  const files = (await git(path, 'ls-files')).split('\n').filter(Boolean);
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

export function createProjects(db: Database) {
  const all = () => db.prepare('SELECT * FROM projects ORDER BY name COLLATE NOCASE').all() as unknown as Project[];
  const get = (id: string) => {
    const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as unknown as Project | undefined;
    if (!project) throw new Problem(404, 'ไม่พบโปรเจกต์นี้');
    return project;
  };
  const view = async (project: Project): Promise<ProjectView> => {
    try {
      const [info, seen] = await Promise.all([gitInfo(project.path), lookAt(project.path)]);
      return { ...project, ...seen, git: info, problem: null };
    } catch {
      return { ...project, git: null, stack: [], instructions: [], problem: 'เปิดโฟลเดอร์นี้ไม่ได้ หรือไม่ใช่ Git repository แล้ว' };
    }
  };
  return {
    get,
    view,
    list: () => Promise.all(all().map(view)),

    /** Registering a folder is what allows agents to work in it: only the root of a repository on this computer. */
    async add(input: { path: string; name?: string; description: string }) {
      const typed = input.path.replace(/^"(.*)"$/, '$1');
      if (!isAbsolute(typed) || /^[\\/]{2}/.test(typed)) throw new Problem(400, 'ใส่ path เต็มของโฟลเดอร์ในเครื่องนี้ เช่น D:\\work\\my-app');
      const path = await realpath(normalize(typed)).catch(() => null);
      if (!path || /^[\\/]{2}/.test(path) || !(await stat(path)).isDirectory()) throw new Problem(400, 'ไม่พบโฟลเดอร์นี้');
      const top = await topLevel(path);
      if (!top) throw new Problem(400, 'โฟลเดอร์นี้ไม่ใช่ Git repository');
      if (relative(await realpath(top), path)) throw new Problem(400, `ต้องเป็นโฟลเดอร์บนสุดของ repository: ${normalize(top)}`);
      if (all().some((project) => project.path.toLowerCase() === path.toLowerCase())) throw new Problem(409, 'ลงทะเบียนโปรเจกต์นี้ไว้แล้ว');
      const project: Project = { id: randomUUID(), name: input.name || basename(path), description: input.description, path, createdAt: new Date().toISOString() };
      db.prepare('INSERT INTO projects (id, name, description, path, createdAt) VALUES (?, ?, ?, ?, ?)').run(project.id, project.name, project.description, project.path, project.createdAt);
      return view(project);
    },
    /** Forgets the project and its runs. The folder itself is left alone. */
    remove(id: string) {
      get(id);
      if (db.prepare("SELECT 1 FROM runs WHERE projectId = ? AND status IN ('QUEUED', 'RUNNING')").get(id)) throw new Problem(409, 'ยังมีงานรันอยู่ในโปรเจกต์นี้ ยกเลิกงานก่อน');
      db.prepare('DELETE FROM projects WHERE id = ?').run(id);
    },
  };
}
export type Projects = ReturnType<typeof createProjects>;
