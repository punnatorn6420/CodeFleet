# Architecture

```text
browser ── HTTP + SSE (cookie, 127.0.0.1) ── server ── spawn ── claude.exe / codex.exe
                                               ├── SQLite (.data/manager.db)
                                               └── git (read only so far)
```

## A run

1. `POST /api/runs` checks the input, the agent and the model, and stores the run as `QUEUED`.
2. `pump()` in `runs.ts` starts waiting runs, oldest first, up to `maxConcurrent`. Runs of a paused agent, or of one whose limit is reached, keep waiting.
3. The adapter builds the command. `runLines` starts it without a shell, with a short list of environment variables, and gives the prompt through stdin.
4. The adapter turns each line of JSON into `AgentEvent`s. They are redacted, stored in `runEvents` and sent to the browser by SSE.
5. When the process has ended, the run gets its final status.

`FINISHED` needs both an `end` event with `ok` and exit code 0. Neither is enough: Codex can exit with 0 without having opened a file, and Claude reports `subtype: "success"` for an API error. A finished run without any tool call carries a warning.

Statuses: `QUEUED → RUNNING → FINISHED | FAILED | CANCELLED | TIMED_OUT | INTERRUPTED`. `INTERRUPTED` means that the app closed. On start, `recover()` ends agents that were left behind; it compares the start time of the process, because Windows reuses process numbers.

## Agents

`AgentAdapter` (`agents/types.ts`): `find`, `probe` (no tokens), `readCommand`, `parse`. `agents/service.ts` keeps what is known and works out the availability.

| | Claude Code | Codex |
|---|---|---|
| Sign-in and plan | `auth status --json` | app server: `account/read` |
| Quota | `rate_limit_event` during a run only (not in the headless documentation) | app server: `account/rateLimits/read` |
| Models | list in `claude.ts` (the CLI has none) | app server: `model/list` |
| Read-only | `--restricted`, tools Read/Glob/Grep, secret files denied | `-s read-only`, `approval_policy="never"` |
| Reading outside the repository | refused | **possible**: the prompt asks not to |

## Security

- Listens on 127.0.0.1. Every request must name a known `Host`; `/api` also needs the session cookie, and a known `Origin` for changes.
- The key is in `.data/session-key`. The link in the terminal exchanges it for an HttpOnly, SameSite=Strict cookie.
- Registering a repository is what allows agents to read it. Only the root of a local Git repository is accepted.
- Text of agents is untrusted: shown as plain text, never as HTML. `redact.ts` removes common shapes of secrets; it cannot know all of them.
