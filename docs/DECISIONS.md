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
| 2026-12-29 | One run at a time by default | Agents, builds and tests need a lot of memory together. |
| 2026-12-29 | A folder per task, not per agent | Another agent goes on with the files as they are. |
| 2026-12-29 | Approved work is collected on `agents/integration`, and the user merges it | The app changes no branch and no file of the user, and tasks still build on each other. |
| 2026-12-29 | One commit per approved task | The branch reads like a list of tasks. |
| 2026-12-29 | Agents edit; the app commits and runs the tests | Claude needs no shell at all, and a test result is a fact and not the word of an agent. |
| 2026-12-29 | A check and an approval name a commit | Nothing can slip in between looking, testing and approving. |
| 2026-12-29 | The app writes the handoff, not a model | It costs no tokens, and an agent that has reached its limit cannot write one. |
| 2026-12-29 | Codex without the user's settings, connected apps, plugins, hooks and other agents | Rules can allow commands outside the sandbox. In a trusted repository a planted `.codex/config.toml` really started its program. Connected apps (mail, tickets, files) work outside the sandbox and are on by default. The prompt also gets a fifth shorter. |
| 2026-12-29 | A feature of Codex is switched off with `--disable` | An unknown name ends the run instead of leaving a fence open. |
| 2026-12-29 | Runs leave nothing in the chat history of the tools | The user sees their own chats there, and the app keeps its runs itself. Going on in the same session would need the history: the handoff does not. |
| 2026-12-29 | Codex may search the index of its provider, Claude has no web tool | `cached` opens no pages. For Claude it can be added when it is missed. |
| 2026-12-29 | Secret files are kept from Codex in folders of tasks only | The rule stays on the file and also holds for the Codex that the user runs. |
| 2026-12-29 | Small views of our own for diffs and Markdown | Two short files instead of libraries, and text of agents never becomes HTML. |

## To know for later

- The use that Codex reports after `exec resume` looked cumulative for the whole thread in one test: confirm before adding it up.
