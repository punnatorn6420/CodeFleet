# Architecture

```text
browser ── HTTP + SSE (cookie, 127.0.0.1) ── server ── spawn ── claude.exe / codex.exe
                                               │                commands of a project (tests)
                                               ├── SQLite (.data/manager.db)
                                               └── git ── the repository, and a folder per task next to it
```

| `apps/server/src` | Knows |
|---|---|
| `http.ts` | routes, session, live updates |
| `projects.ts` | registered repositories and their settings |
| `tasks.ts` | tasks, their states, what happens to the work |
| `workspace.ts` | branches and folders of tasks |
| `git.ts` | how Git is called |
| `brief.ts` | what an agent is told |
| `runs.ts` | the queue, running processes, events |
| `agents/` | one adapter per tool, and what is known about each tool |
| `processes.ts` | starting and ending programs, and what they see of the environment |

## A run

`ask` reads a repository, `work` changes files for a task, `check` runs the tests of a project.

1. `create()` stores the run as `QUEUED` with a plan: `prepare` makes everything ready when its turn comes, `after` puts things in order when it is over, also when it never began. Plans live in memory only.
2. `pump()` starts waiting runs, oldest first, up to `maxConcurrent`. Runs of a paused agent, or of one whose limit is reached, keep waiting.
3. The adapter builds the command. `runLines` starts it without a shell, with a short list of environment variables, and gives the prompt through stdin.
4. The adapter turns each line of JSON into `AgentEvent`s. They are redacted, stored in `runEvents` and sent to the browser by SSE.
5. When the process has ended, the run gets its final status.

`FINISHED` needs both an `end` event with `ok` and exit code 0. Neither is enough: Codex can exit with 0 without having opened a file, and Claude reports `subtype: "success"` for an API error. A finished run without any tool call carries a warning. A check has its exit code only.

Statuses: `QUEUED → RUNNING → FINISHED | FAILED | CANCELLED | TIMED_OUT | INTERRUPTED`. `INTERRUPTED` means that the app closed. On start, `recover()` ends agents that were left behind; it compares the start time of the process, because Windows reuses process numbers.

## A task

`BACKLOG → RUNNING → REVIEW → COMPLETED`, or `BLOCKED` when the agent could not finish, or `CANCELLED`. `TASK_MOVES` in `packages/shared` lists every change there is.

| Name | Is |
|---|---|
| `agents/<number>-<title>` | the branch of a task |
| `<repository>.worktrees/<number>-<title>` | its folder, a Git worktree |
| `agents/integration` | collects approved work; new tasks begin here |

1. **Start.** The newest work of the base branch is brought into `agents/integration`. Branch and folder of the task are made, or found as they were left. The agent gets a brief and works in the folder.
2. **End.** Whatever is in the folder is committed to the branch of the task, also when the run failed or was stopped. A finished run with changes leads to `REVIEW`, everything else to `BLOCKED` with the reason. A run that never got to the folder leaves it alone (`run.commit` is null).
3. **Check.** The setup command (once, and again when a file that names packages changes) and the check command run in the folder. The result counts for the tested commit only.
4. **Approve.** Needs the commit that the reviewer looked at, a passed check of exactly that commit (or the user's word that it may be missing), and all approved work already inside. Its files then become one commit on `agents/integration`; folder and branch are removed.
5. **Merge.** The user runs `git merge agents/integration`. The app shows the command and the list of tasks.

When another task was approved in the meantime, "update" merges it in. When both changed the same places, an agent gets the files with conflict marks; if a mark is left or the run fails, the merge is taken back.

**Handoff.** `brief.ts` writes what an agent is told from the task, the earlier runs, the diff, the last check and what the user says now. Nothing is needed from the tool that worked before, so any agent can go on. Codex also gets the contents of the files it will need, because every read costs it a command; Claude reads them itself.

## Git

- Starting Git takes more than 0.1 s on Windows: one command answers as much as it can, and what is true about commits is remembered. Merges are worked out with `git merge-tree`, without a folder.
- Agents write in the folder of a task. Its `.git` file could be made to name another repository, whose settings start programs. So `inside()` asks the repository itself, and gives Git `--git-dir` and `--work-tree`.
- After every run `tidy()` takes away links that lead out of the folder and repositories inside it, and writes that down. Git for Windows follows such links when it reads and when it writes.
- Folders are deleted by Node. `git worktree remove --force` empties what a link points to.
- Hooks, signing, file system monitor and maintenance are off in all commands of the app.

## Agents

`AgentAdapter` (`agents/types.ts`) finds the program, asks it about itself without using a model, builds the commands and reads the output. `agents/service.ts` keeps what is known and works out the availability.

| | Claude Code | Codex |
|---|---|---|
| Sign-in and plan | `auth status --json` | app server: `account/read` |
| Quota | `rate_limit_event` during a run only (not in the headless documentation) | app server: `account/rateLimits/read` |
| Models | list in `claude.ts` (the CLI has none) | app server: `model/list` |
| For a question | `--restricted`, tools Read, Glob, Grep | `-s read-only` |
| For a task | also Edit and Write, `acceptEdits` | `-s workspace-write`, no network, no temporary folders |
| Commands | none | in its sandbox; told to use `cmd.exe` |
| Reading outside the folder | refused | **possible**: the prompt asks not to |
| Secret files (`SECRET_FILES`) | refused | refused in a task for files that Git knows, with the elevated sandbox; otherwise the prompt asks not to |
| Rules of the project | named in the brief | reads `AGENTS.md` itself, `CLAUDE.md` is named in the brief |
| Web | none | search in the index of the provider |

Both leave out the user's settings, hooks, plugins and MCP servers, and the settings that lie in the folder. For Codex that takes `--ignore-user-config`, `--ignore-rules` and `--disable` for `apps`, `plugins`, `hooks` and `goals`: rules of the user can allow commands outside the sandbox, and apps that are connected to the ChatGPT account are out of its reach altogether.

A file that Codex must not read gets a rule for the accounts of its sandbox. The rule stays after the run and also holds for the Codex that the user runs. That is why it is used in folders of tasks and not in the repository itself.

`pnpm test:fence` starts the real tools with these commands and a made-up model that gives bad orders.

## Security

- Listens on 127.0.0.1. Every request must name a known `Host`; `/api` also needs the session cookie, and a known `Origin` for changes.
- The key is in `.data/session-key`. The link in the terminal exchanges it for an HttpOnly, SameSite=Strict cookie.
- Registering a repository is what allows agents to read it and to write in folders next to it. Only the root of a local Git repository is accepted.
- A worktree is not a sandbox. Checks run code that an agent wrote, with the rights of the user; their environment has no variables that look like secrets. They start by themselves only when the user has switched that on for the project.
- Text of agents is untrusted: shown as text, never as HTML, and links name the site they lead to. `redact.ts` removes common shapes of secrets; it cannot know all of them.
- Changed files that need care are marked: secrets, packages, migrations, automation, and files that the task does not name.

## Database

`MIGRATIONS` in `db.ts` bring a database forward one step at a time. Before the first step the old one is copied to `manager.db.v<version>`.
