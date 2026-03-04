Here's my analysis of where the current `mem` design falls short for team environments, organized from the most fundamental gaps to more tactical concerns.

---

## 1. No Identity or Attribution

This is the most foundational gap. The schema has no concept of _who_ did anything. Issues have `created_at` and `updated_at`, but no `created_by`, `updated_by`, or any actor field. Notes and acceptance criteria are anonymous `{ id, value }` pairs with no author.

In a solo context, authorship is implicit — it's always you. In a team, it's essential:

- **Who created this issue?** Can't answer without `git blame`.
- **Who wrote this note?** Completely unknowable even with git, since notes are sub-entities within a JSON line.
- **Was this status change made by a human, a coding agent, or a CI bot?** No distinction exists.
- **Who is responsible for this decision?** The design doc says "git is the audit log," but git only records commit authors, not per-mutation actors. If a single commit contains multiple `mem` operations (common in agent workflows), git attributes them all to the committer, not to the individual agent or human who issued each command.

The DEPLOYMENT_MODELS doc explicitly calls this out in its [Identity section](#identity) but it remains unaddressed in V2.

## 2. No Assignment

There is no `assignee` field on issues. In a solo workflow, ownership is implicit. In a team:

- There's no way to express "I'm working on this" or "this is yours."
- No way to filter by who's responsible (`mem list issues --assignee alice`).
- No workload visibility — you can't answer "what is each person working on?" or "who's overloaded?"
- Agents and developers risk duplicating effort. Two agents could independently pick up the same unblocked issue with no mechanism to detect the collision except after the fact.

The `in_progress` status signals that _someone_ is working on something, but not _who_. In a team of 5 developers and several agents, multiple issues can be `in_progress` simultaneously with no way to partition them.

## 3. The Git-Scoped Database Fragments Team Visibility

This is arguably the deepest structural issue. The database lives in `.mem/issues.jsonl` _committed to git_, which means:

- **Every branch has a different issue database.** Developer A on `feature-x` and Developer B on `feature-y` are looking at different sets of issues. There is no single source of truth for "what is the team working on right now?"
- **Issues created on a branch are invisible to everyone else until merge.** If an agent on `feature-x` creates three issues, no one on `main` or any other branch sees them.
- **Merging branches merges issue databases.** Two branches that both added issues to the same epic will likely merge cleanly (different JSONL lines), but two branches that edited the same issue produce a merge conflict that requires manual JSON resolution — a terrible experience.
- **There's no way to get a global view.** No `mem` command can show "all issues across all active branches." The tool's worldview is limited to the current checkout.

The DEPLOYMENT_MODELS doc articulates this tension clearly (code-scoped vs. developer-scoped vs. team-scoped) and identifies it as the central design consideration. But V2 doesn't resolve it — it remains fully code-scoped, which is the least team-friendly option.

## 4. Concurrent Mode Solves the Wrong Concurrency Problem for Teams

The concurrent mode design is sophisticated and well-thought-out, but it exclusively addresses **local concurrency** — multiple processes on the same machine writing to the same file. The OCC mechanism, the file lock, the snapshots, the `--rev` protocol — all of this operates on a single `.mem/issues.jsonl` on a single filesystem.

The concurrency problem in a team environment is fundamentally different: **multiple people on different machines editing different copies of the database, reconciled through git merge.** Concurrent mode provides zero protection here:

- There's no `--rev` that spans across clones.
- Git merge has no semantic awareness of issue state — it just sees text lines.
- Two developers who both change the status of the same issue on different branches will get a git merge conflict that must be resolved manually by editing raw JSON.
- The OCC error types (`stale_rev`, `occ_reset`, `snapshot_unavailable`) are all local phenomena that don't surface cross-machine conflicts.

In effect, the team concurrency story is "hope git merge works" — which it often will for non-overlapping changes, but provides no graceful degradation when it doesn't.

## 5. No Notification or Event Awareness

There is no mechanism for team members to be notified of changes. No webhooks, no event stream, no subscription model. The only way to learn what changed is to actively poll:

- `mem changelog --since <rev>` exists in concurrent mode, but it's local and snapshot-dependent.
- `mem list issues` can be re-run, but there's no diff against a previous read.
- If Developer A changes the status of an issue that Developer B is blocked on, B has no way to know unless they happen to check.

In a team, this absence creates a coordination vacuum. Status transitions, new blockers, priority changes — all the events that should trigger action by others — are silent.

## 6. No Discussion or Commentary Model

Notes exist (`mem add note`), but they're inadequate for team communication:

- Notes are anonymous (no author — see point 1).
- Notes are flat (no threading, no replies).
- Notes have no timestamps of their own (only the parent entity's `updated_at` changes).
- There's no `@mention` or notification tie-in.
- Max 500 characters each — suitable for terse agent annotations, not for team discussion.

In team issue trackers, the comment thread on an issue is often where the real coordination happens — "I tried X and it didn't work," "blocked on a decision from Y," "this approach was abandoned in favor of Z." `mem` has no equivalent.

## 7. No Access Control

Anyone who can access the repository can execute any `mem` command. There are no roles, no permissions, no read-only mode enforceable at the `mem` layer.

- An agent can delete an epic (cascading all child issues) with no guardrails.
- A junior developer can change the priority of a critical issue.
- CI bots have the same mutation power as project leads.
- There's no way to lock down configuration changes (`config.json` is just a file anyone can edit).

The DEPLOYMENT_MODELS doc notes that access control "scales with centralization" and that distributed mode is essentially unenforceable. This is a hard constraint of the current architecture.

## 8. No Workflow Automation or Handoff Support

Teams need coordination at status transitions — handoffs from developer to reviewer, from reviewer to deployer, from CI to human. The current design has:

- Configurable statuses (good).
- Blocker enforcement (good).
- But no hooks, no automation triggers, no "when this issue moves to `review`, notify the reviewer" type mechanism.

The TTL/staleness detection mentioned in DEPLOYMENT_MODELS (flagging issues stuck in `in_progress` too long) would be valuable for teams but doesn't exist.

## 9. No Time Dimension for Planning

The schema has no `due_date`, no estimation, no sprint/iteration concept. For a solo developer, this is fine — you know your own timeline. For a team:

- No way to answer "what's due this week?"
- No way to detect scheduling conflicts.
- No way to track whether the team is on pace.
- Priority (0-4) expresses importance but not urgency or deadline.

## 10. Duplicate Detection is Weak and Unimplemented

`DUPLICATE_TITLE` prevents exact title matches within the same scope, and `mem possible-dupes` is listed as "open" with no implementation. In a team environment where multiple people and agents are creating issues concurrently (potentially on different branches), duplicate and near-duplicate issues are a much bigger problem:

- Two agents might independently discover the same bug and file separate issues.
- Issues created on different branches won't be checked against each other until merge.
- The title-based dedup is too narrow — issues with different titles but identical intent are common.

---

## Summary

The gaps cluster around a fundamental observation: `mem` V2 is designed as a **personal tool for a single developer (or a single developer's agents)** that happens to be stored in git. The design philosophy, the schema, the concurrency model, and the storage architecture all optimize for this use case. The transition to a team tool would require additions at multiple layers:

| Layer            | What's Missing                                                                             |
| ---------------- | ------------------------------------------------------------------------------------------ |
| **Schema**       | Assignee, author/actor on mutations and sub-entities, timestamps on notes                  |
| **Storage**      | A shared, non-branch-scoped database (or reconciliation tooling for the distributed model) |
| **Concurrency**  | Cross-machine conflict detection and resolution                                            |
| **Coordination** | Notifications, event streams, discussion threads                                           |
| **Governance**   | Access control, roles, audit trail beyond git                                              |
| **Planning**     | Due dates, estimation, staleness detection                                                 |

The DEPLOYMENT_MODELS doc does an excellent job diagnosing many of these tensions. The path forward likely involves choosing a deployment model (the doc's "scoping question") first, because many of the team primitives (identity, access control, notifications) are naturally provided by centralized models but must be manually engineered in the distributed model.
