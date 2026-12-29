# Progress

Last updated: 2026-12-29

## Done

- **Phase 0**, on Windows 11 with Claude Code 2.1.358 and Codex 0.180.0-alpha.5.1: JSON events, JSON Schema, resume, cancelling, quota, edits inside a worktree, refusal of writes outside it.
- **Phase 1**: projects, agent status, model list, read-only runs, live log, history, cancelling, time limit, recovery after a crash, settings. Tried for real on an existing project with both agents; the repository stayed unchanged.
- **Phase 2**: tasks with a branch and a folder of their own, board, live list of changed files, diff, checks, sending back, approval onto `agents/integration`, handoff to another agent, conflicts settled by an agent, giving up and taking up again, recovery after a crash.
- Tried for real on throwaway repositories: both agents wrote a function with its test, Codex went on where Claude had been stopped, Claude settled a conflict. Everything else is tested with stand-ins for the agents, and the fences with the real tools and a made-up model.

## Measured on one computer

- A small task (a function and its test): Claude with Haiku about 10 s. Codex with GPT-6 Luna and low effort about 20 s when the task names its files, about 45 s when it has to look for them.
- In the sandbox of Codex, `cmd.exe` takes 1–2 s per command and PowerShell about 30 s, in every variant that was tried. The brief tells the model to use `cmd.exe`, and it does.
- Files that Codex must not read make its session start in 7 s instead of 1 s, and an edit take 8–10 s instead of 2–6 s. Paid only when Git knows such files.

## Open

- Codex can read files outside the folder, also `.env` in the repository itself. A rule could stop that for single files, but it would also hold for the Codex that the user runs: the user has to want it.
- Why PowerShell is so slow there is unknown.
- Three runs of Codex that began in the same moment collided once on a file of the tool (`cap_sid`): one command failed.
- Reaching a real usage limit is not tested. It is recognised by the text of the message, checked with made-up examples only.
- Not tested: long runs (more than a few minutes), repositories with submodules or Git LFS, very large repositories, Linux and macOS.
- Codex calls `-c` deprecated. It still works; some settings have no flag of their own yet.
- Availability has no `RATE_LIMITED`, `SUBSCRIPTION_EXPIRED` or `OFFLINE`: neither tool reports them clearly.

## Next

P3-1 in `TASKS.md`.
