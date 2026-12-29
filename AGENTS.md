# Notes for coding agents

A local-first web app that runs coding agents (Claude Code, OpenAI Codex) on registered repositories, using the owner's own subscriptions. Read `docs/PROGRESS.md` for the state of the work and `docs/TASKS.md` for what comes next. Texts in the app are Thai; code, comments and these documents are English. If `AGENTS.local.md` exists, read it too: notes about this computer that stay out of Git.

## Parts

- `packages/shared`: types and Zod input schemas, used as TypeScript source by both apps.
- `apps/server` (4700): Fastify, `node:sqlite`, one process. Node runs the TypeScript directly; there is no build.
- `apps/web`: React and Vite, served by the server from `dist`. `pnpm dev` puts Vite (4701) in front.

`docs/ARCHITECTURE.md` explains how they work together.

## Commands

- `pnpm dev`, or `pnpm build` and `pnpm start`
- `pnpm check`: types, lint, server tests. `pnpm build && pnpm test:ui`: the app in Edge with test agents.
- Never test on `.data`: set `ADM_DATA_DIR` to a throwaway folder.

## Rules

- Do not commit or push unless asked. Do not add paid services. Ask before adding a dependency.
- Never pass API keys to an agent (`agentEnv` is a list of what is allowed) and never use a bypass flag of a CLI.
- Never show invented numbers. What a provider does not tell is unknown.
- Start programs without a shell, with arguments as a list, and prompts through stdin.
- End processes with `killTree`. `child.kill()` leaves children running on Windows.
- Only `apps/server/src/agents/<provider>.ts` may know how a CLI is called or what it prints.
- Nothing personal or secret goes into Git: no names, addresses, folders of a person, names of private projects, keys, or real quota numbers. The repository is public. Commit with the identity in its own `.git/config`.
- Test writing agents on throwaway repositories only.
- Keep these documents in step with the code.
