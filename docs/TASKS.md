# Tasks

Done means: types, lint and tests pass, tried on Windows, no invented data in the app, documents updated.

| ID | Task | Needs | Accepted when | State |
|---|---|---|---|---|
| P0-1 | Find the CLIs | – | found without a fixed version in the path | done |
| P0-2 | Slow PowerShell in Codex | P0-1 | a short command under 3 s, or a way around it | worked around: file contents in the prompt |
| P0-3 | Writing in a throwaway repository | P0-1 | both edit in a worktree, neither writes outside | done |
| P1-1 | Structure, database, local security | P0-3 | requests without key or from other origins are refused | done |
| P1-2 | Adapters and process control | P1-1 | run, cancel, time limit; nothing left running | done |
| P1-3 | Agent status, quota, models | P1-2 | real values or "unknown", with the time of the check | done |
| P1-4 | Projects, runs, live log, history | P1-2 | a read-only run on a real project leaves it unchanged | done |
| P2-1 | Worktrees, status, diff viewer | P1-4 | uncommitted work of the owner is never touched | next |
| P2-2 | Tasks, board, state machine | P1-4 | an invalid change of state is refused | planned |
| P2-3 | Tests, review, approve or reject, retry | P2-1, P2-2 | merged into the integration branch after approval only | planned |
| P2-4 | Continue interrupted work, manual handoff | P2-3 | another agent continues from the real files | planned |
| P3-1 | Requirement to plan | P2-2 | the plan names files that exist; it can be edited and approved | planned |
| P3-2 | Dependencies and scheduler | P2-3, P3-1 | circles are found, nothing runs twice | planned |
| P3-3 | Rule-based model advice, token statistics | P1-3, P2-2 | gives its reason; the owner can choose otherwise | planned |
| P4 | Cross-review, automatic fallback, overnight runs, reports, local models | stable MVP | to be split up | later |
