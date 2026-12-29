// Finds the command line tools: a path set by hand, the PATH, or the copy inside a VS Code extension.
import { existsSync } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';

interface Places {
  /** Environment variable with a full path. */
  variable: string;
  names: string[];
  extension: RegExp;
  /** Inside the extension. */
  inside: string[];
}
export async function findTool({ variable, names, extension, inside }: Places, env = process.env, home = homedir()): Promise<string | null> {
  const byHand = env[variable];
  if (byHand) return isAbsolute(byHand) && existsSync(byHand) ? byHand : null;
  // Only real programs: a .cmd file would need a shell.
  for (const folder of (env.PATH ?? env.Path ?? '').split(delimiter).filter(isAbsolute))
    for (const name of names) if (existsSync(join(folder, name))) return join(folder, name);
  const found: { path: string; at: number }[] = [];
  for (const editor of ['.vscode', '.vscode-insiders']) {
    const folder = join(home, editor, 'extensions');
    for (const entry of await readdir(folder).catch(() => []))
      if (extension.test(entry)) {
        const path = join(folder, entry, ...inside);
        if (existsSync(path)) found.push({ path, at: (await stat(join(folder, entry))).mtimeMs });
      }
  }
  return found.sort((a, b) => b.at - a.at)[0]?.path ?? null;
}
