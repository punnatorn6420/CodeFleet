# Notes for coding agents

A local-first web app that runs coding agents (Claude Code, OpenAI Codex) on registered repositories, using the owner's own subscriptions. Read `docs/PROGRESS.md` for the state of the work and `docs/TASKS.md` for what comes next. Texts in the app and the README are Thai; code, comments and these documents are English. If `AGENTS.local.md` exists, read it too: notes about this computer that stay out of Git.

## Parts

- `packages/shared`: types and Zod input schemas, used as TypeScript source by both apps.
- `apps/server` (4700): Fastify, `node:sqlite`, one process. Node runs the TypeScript directly; there is no build.
- `apps/web`: React and Vite, served by the server from `dist`. `pnpm dev` puts Vite (4701) in front.

`docs/ARCHITECTURE.md` explains how they work together, and which file knows what.

## Commands

- `pnpm dev`, or `pnpm build` and `pnpm start`
- `pnpm check`: types, lint, server tests. `pnpm build && pnpm test:ui`: the app in Edge with test agents.
- `pnpm test:fence`: the real CLIs against their own limits, with a made-up model, so no plan is used. Run it after a change to an adapter and after an update of a CLI.
- Never test on `.data`: set `ADM_DATA_DIR` to a throwaway folder.

## Rules

- Do not commit or push unless asked. Do not add paid services. Ask before adding a dependency.
- The app never changes a file or a branch of the user, and never pushes. It writes in folders of tasks and on `agents/…` branches only.
- Never pass API keys to an agent (`agentEnv` is a list of what is allowed) and never use a bypass flag of a CLI.
- Never show invented numbers. What a provider does not tell is unknown.
- Start programs without a shell, with arguments as a list, and prompts through stdin. Only the two commands in the settings of a project go to a shell.
- End processes with `killTree`. `child.kill()` leaves children running on Windows.
- Only `apps/server/src/agents/<provider>.ts` may know how a CLI is called or what it prints.
- Agents write in the folder of a task, so nothing there is trusted. Git goes through `inside()` in `workspace.ts`; never run `git worktree remove` on a folder that still has files, because it follows links out of it.
- A task changes its status through `move()` in `tasks.ts` only.
- Never change a database migration that has been used: add one.
- Nothing personal or secret goes into Git: no names, addresses, folders of a person, names of private projects, keys, or real quota numbers. The repository is public. Commit with the identity in its own `.git/config`.
- Test writing agents on throwaway repositories only.
- Keep these documents in step with the code.
