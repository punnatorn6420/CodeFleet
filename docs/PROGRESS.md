# Progress

Last updated: 2026-12-29

## Done

- **Phase 0**, on Windows 11 with Claude Code 2.1.358 and Codex 0.180.0-alpha.5.1: JSON events, JSON Schema, resume, cancelling, quota, edits inside a worktree, refusal of writes outside it.
- **Phase 1**: projects, agent status, model list, read-only runs, live log, history, cancelling, time limit, recovery after a crash, settings.
- Tried for real on an existing project with both agents; the repository stayed unchanged.

## Open

- PowerShell needs about 21 s to start inside the Codex sandbox (`cmd` and `node` need under 1 s). It happens before the script begins, in both sandbox modes. Cause unknown; a blocked network request is a guess. Not tried: PowerShell 7.
- Codex can read files outside the repository.
- Reaching a real usage limit is not tested. It is recognised by the text of the message, checked with made-up examples only.
- Long runs (more than a few minutes) are not tested.
- Availability has no `RATE_LIMITED`, `SUBSCRIPTION_EXPIRED` or `OFFLINE`: neither tool reports them clearly.

## Next

P2-1 in `TASKS.md`.
