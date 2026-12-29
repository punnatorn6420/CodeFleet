# Master plan

**Goal:** the owner manages several projects and coding agents in one place, and work goes on when one agent is used up.

**What sets it apart** from existing worktree boards: handoff between providers from the real state of the files, model choice that knows the remaining quota, and project knowledge shared by all agents.

| Phase | Result |
|---|---|
| 0 | Proof that both CLIs can be driven safely |
| 1 | Register a repository, run an agent read-only, see what it does |
| 2 | Agents change code in worktrees; the owner reviews and approves; manual handoff |
| 3 | A requirement becomes a plan of tasks that is approved and then run in order |
| 4 | Cross-review, automatic fallback, overnight runs, reports, local models |

**Limits that stay:** no automatic push, deployment or merge into main; no paid API without the owner's consent; no way around a provider's limits. Unattended overnight runs need another look at the providers' terms first, because the limits of a plan assume ordinary individual use.
