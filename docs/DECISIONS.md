# Decisions

| Date | Decision | Why |
|---|---|---|
| 2026-12-29 | CLIs with the owner's subscriptions, no API | No extra cost. Anthropic paused the separate credit for `claude -p`, so it uses the limits of the plan. |
| 2026-12-29 | Never `--bare` for Claude | It ignores the subscription sign-in. Anthropic says it will become the default of `-p`: check this when the CLI is updated. |
| 2026-12-29 | Personal use only for now | Anthropic does not allow products to send requests through the Pro or Max plans of their users. A commercial version needs API keys or an agreement. |
| 2026-12-29 | One server process, Vite + React, SSE | A local app needs no server rendering and no separate worker; one origin is easier to protect. |
| 2026-12-29 | `node:sqlite`, Node test runner | Part of Node, nothing to compile. `node:sqlite` still prints an "experimental" warning. |
| 2026-12-29 | TypeScript 5.9.3 | `typescript-eslint` 8.79 does not support version 7. |
| 2026-12-29 | Use the CLIs inside the VS Code extensions | They are signed in already. The path changes with every update, so it is looked up for each run. |
| 2026-12-29 | Runs only read until worktrees exist | An agent must never write into the owner's working copy. |
| 2026-12-29 | One run at a time by default | Agents, builds and tests need a lot of memory together. |

## For Phase 2

- One worktree per task, not per agent. A task starts from an integration branch that holds the approved work it depends on; the base commit is stored to notice stale work.
- Agents edit files; the app runs tests and Git. Claude then needs no shell at all.
- Give Codex the content of the expected files in the prompt: it then edits without the slow shell (15 s against about 21 s per command).
- Git inside the Codex sandbox fails with "dubious ownership", because the sandbox uses another account.
- For Codex writes, set `sandbox_workspace_write.exclude_tmpdir_env_var` and `exclude_slash_tmp`: the temporary folder is writable otherwise.
- The use that Codex reports after `exec resume` looked cumulative for the whole thread in one test: confirm before adding it up.
