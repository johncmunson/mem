# Deployment Models & Workflows

---

## Table of Contents

- [Context](#context)
- [Storage Independence](#storage-independence)
- [The Scoping Question](#the-scoping-question)
- [Deployment Models](#deployment-models)
  - [Distributed (Git-Native)](#distributed-git-native)
  - [Local-Centralized](#local-centralized)
  - [Cloud-Centralized](#cloud-centralized)
  - [Hybrid / Offline-First with Sync](#hybrid--offline-first-with-sync)
- [Developer Workflows](#developer-workflows)
  - [Branch Switching](#branch-switching)
  - [Git Worktrees](#git-worktrees)
  - [Multiple Clones](#multiple-clones)
  - [Exploratory / Throwaway Branches](#exploratory--throwaway-branches)
  - [Summary](#workflow-model-summary)
- [Agent & Team Workflow Patterns](#agent--team-workflow-patterns)
  - [CI/CD Pipeline Agents](#cicd-pipeline-agents)
  - [Agent Sandboxing / Speculative Writes](#agent-sandboxing--speculative-writes)
  - [Cross-Repo / Workspace-Level Instance](#cross-repo--workspace-level-instance)
  - [Read-Only / Observer Mode](#read-only--observer-mode)
- [Cross-Cutting Concerns](#cross-cutting-concerns)
  - [Concurrent Mode](#concurrent-mode)
  - [Sync](#sync)
  - [Access Control](#access-control)
  - [Team Collaboration Primitives](#team-collaboration-primitives)
  - [Identity](#identity)
- [Supporting Multiple Models](#supporting-multiple-models)

---

## Context

The current `mem` design uses a single JSONL file committed to git, with in-place updates and hard deletes. The choice of JSONL was driven by git's line-based merge: edits to different issues occupy different lines and merge cleanly, and new issues append lines that rarely conflict. This doesn't eliminate merge conflicts — concurrent edits to the same issue on different branches still collide — but it minimizes them compared to formats where a single change touches multiple lines or the entire file.

This storage choice necessarily assumes a distributed workflow: every clone, branch, and fork gets its own copy of the issue database, and git is the distribution and reconciliation mechanism.

However, the concurrent mode design — revisions, per-issue conflict detection, partial success, structured error types — turned out to be completely storage-agnostic. Nothing in the external interface (the CLI flags, response shapes, error taxonomy, or observable behavior) assumes JSONL. The CLI acts as an adapter layer: same commands, same flags, same response shapes, different storage behind it. This opens the door to alternative deployment models backed by different storage engines, all sharing the same agent-facing contract.

## Storage Independence

The concurrent mode external interface consists of:

- **A single `--rev` number.** Monotonically increasing integer, included in every response, passed back on writes. Could be backed by a file counter, a SQLite row, or a Postgres sequence.
- **Per-issue conflict detection with partial success.** "If the issues I'm mutating haven't changed since my rev, proceed; otherwise reject those specific mutations." Requires comparing issue states between two points in time, but is agnostic to how that comparison is implemented.
- **Cascade atomicity.** "If any issue in the subtree drifted, reject the whole subtree." A semantic rule about conflict granularity, not a storage constraint.
- **Three structured error types.** `stale_rev` (your view is behind, here's what conflicted), `occ_reset` (the world shifted under you, start over), `snapshot_unavailable` (you're too far behind for fine-grained diffing). These describe situations, not mechanisms.
- **`mem changelog --since <rev>`.** Returns changes between two revisions. A diff over issue states, not file lines.

### How error types shift across backends

The three OCC error types remain valid across all deployment models, but the conditions under which they fire narrow as the storage model becomes more centralized:

| Error                  | Distributed (Git)                           | Local-Centralized (SQLite)                 | Cloud-Centralized (Postgres)   |
| ---------------------- | ------------------------------------------- | ------------------------------------------ | ------------------------------ |
| `stale_rev`            | Common                                      | Common                                     | Common                         |
| `occ_reset`            | Common (branch switch, rebase, manual edit) | Rare (manual edit only)                    | Effectively impossible         |
| `snapshot_unavailable` | Possible (pruning window)                   | Possible, but could be made larger cheaply | Could retain unlimited history |

The error taxonomy doesn't need to change — some errors simply become increasingly rare or unreachable depending on the deployment model.

## The Scoping Question

The choice of deployment model is fundamentally a question of scoping: **what is the issue database attached to?**

- **Scoped to the code** (distributed). Issues live inside the repo and travel with the branch. Merge the branch, merge the issues. Delete the branch, delete the issues. The issue database forks and converges alongside the code.

- **Scoped to the developer** (local-centralized). Issues are a single unified list for one developer regardless of which branch or clone is active. The database is decoupled from git's branching model but still tied to one machine.

- **Scoped to the team** (cloud-centralized, hybrid). Issues are shared across all developers and agents. The database is decoupled from both git and the local machine.

Each scoping level gains something and loses something. Code-scoping gives automatic lifecycle coupling (issues die with their branch) but fragments the developer's view across branches. Developer-scoping gives a unified personal view but loses the code-issue coupling. Team-scoping enables collaboration but demands coordination primitives (assignment, richer statuses, access control) that a solo tool doesn't need.

This tension — particularly between code-scoped and developer-scoped — is the central design consideration that determines which deployment model best serves a given workflow.

## Deployment Models

### Distributed (Git-Native)

The current model. JSONL in `.mem/`, committed to git, every clone has its own copy.

**Storage:** JSONL — chosen for git's line-based merge.

**Distribution mechanism:** Git. Every clone, branch, and fork gets the full issue database. Merging follows git's normal rules.

**Scoping:** Code-scoped. The issue database is versioned alongside the code. Each branch can have a different set of issues. Issues created on a feature branch don't exist on `main` until the branch is merged.

**Concurrent mode relevance:** Solves the local problem of multiple agents/processes hitting the same file on one machine. The pessimistic lock prevents torn writes; OCC prevents logical conflicts between sequential writers. `occ_reset` is a routine event (branch switches, rebases). Snapshot pruning means `snapshot_unavailable` is a real concern for long-running agents.

**Strengths:**

- Zero infrastructure. No server, no database, no network.
- Full offline capability — the database is always local.
- Audit trail comes free from git history.
- Every developer/agent has the complete database.
- Issues are part of the code review — a reviewer sees issue changes in the PR diff.
- Exploratory branches get disposable issue databases for free.

**Weaknesses:**

- Scale ceiling. JSONL scans every line for every query. Fine for small-to-medium projects; degrades for large ones.
- Merge conflicts still possible for edits to the same issue on different branches.
- No access control — anyone who can clone can write.
- Branch switching swaps the issue database, which is disorienting for common single-developer workflows.
- Git worktrees and multiple clones produce isolated databases when the developer likely wants a shared one.

### Local-Centralized

A single SQLite database shared across multiple working directories on one machine, stored outside any single repo (e.g., `~/.mem/<project>/`).

**Storage:** SQLite — gains indexing, ACID transactions, and WAL-mode concurrency.

**Distribution mechanism:** None. The database is local to one machine. Multiple clones, worktrees, terminals, and agents on that machine share it.

**Scoping:** Developer-scoped. Issues persist across branch switches, worktrees, and clones. The developer sees one unified issue list regardless of what code is checked out.

**Concurrent mode relevance:** SQLite's own locking could subsume the pessimistic file lock layer entirely. OCC remains valuable for logical conflict detection between agents that read state, work for a while, then write back. `occ_reset` becomes rare — there are no branch switches changing the database out from under the OCC state, since both live outside the repo. `snapshot_unavailable` could be made cheaper by retaining more history (SQLite can store change records more efficiently than full-file snapshots).

**Strengths:**

- Faster queries (indexing, SQL).
- No merge conflicts — there's one database, not one per branch.
- Multiple repo clones and worktrees share a single source of truth.
- ACID transactions simplify the write path.
- Branch switching doesn't disrupt the issue database or OCC state.

**Weaknesses:**

- Single-machine only. No collaboration across machines without an additional sync layer.
- No git audit trail — would need its own change history mechanism.
- Issues don't travel with the code. No issue changes in PR diffs.
- Speculative issues from abandoned work persist and require manual cleanup.
- Scoping/discovery problem: the CLI needs a way to associate a working directory with the right database in `~/.mem/`.

### Cloud-Centralized

A hosted `mem` service. All developers and agents across machines talk to one server.

**Storage:** Postgres (or similar) behind an API.

**Distribution mechanism:** Network. The CLI talks to a remote server instead of (or in addition to) a local file.

**Scoping:** Team-scoped. All developers and agents share one database. This necessarily implies a team environment, which surfaces needs that the current schema doesn't address (see [Team Collaboration Primitives](#team-collaboration-primitives)).

**Concurrent mode relevance:** The `--rev` abstraction maps directly — it becomes analogous to an ETag or transaction sequence number. Per-issue conflict detection maps onto row-level comparisons. The pessimistic file lock is replaced by database-level concurrency control (row locks, serializable transactions). `occ_reset` becomes effectively impossible — there are no out-of-band file changes because the server controls all writes. `snapshot_unavailable` could be eliminated entirely by retaining unlimited change history in a `changes` table, though bounded retention may still be a sensible cost/performance tradeoff.

**Strengths:**

- True multi-machine, multi-developer collaboration.
- Centralized access control, identity, and audit logging.
- Unlimited query capability (Postgres).
- No merge conflicts, no sync complexity.

**Weaknesses:**

- Requires infrastructure — a running server, a database, network access.
- Network latency on every command. Agent workflows that issue many sequential `mem` commands would feel this.
- Offline work is impossible without a local caching layer (which pushes toward the hybrid model).
- Operational burden: uptime, backups, migrations.

### Hybrid / Offline-First with Sync

A local database on each machine (SQLite) for speed and offline capability, with asynchronous sync to a central server (Postgres). This is the model used by Linear, Notion, and CouchDB.

**Storage:** SQLite locally, Postgres centrally. Two databases kept in sync.

**Distribution mechanism:** Async sync protocol. Agents always write to the fast local database. Changes propagate to the central server in the background.

**Scoping:** Team-scoped (eventually consistent). Locally developer-scoped until sync completes. The same team collaboration implications as cloud-centralized apply.

**Concurrent mode relevance:** OCC applies at two distinct boundaries. Locally, it prevents conflicts between agents on the same machine (same as local-centralized). At the sync boundary, it detects conflicts between changes from different machines. This is a new class of problem — sync conflict resolution is distinct from concurrent-write conflict resolution. The `stale_rev` concept extends naturally (your local rev is behind the central rev), but the resolution may need to be richer: the sync layer might need to auto-merge non-conflicting changes rather than simply rejecting, since round-tripping a rejection to an agent that has already moved on is more disruptive than in the synchronous case.

**Strengths:**

- Combines local speed with central consistency.
- Full offline capability — degrades gracefully to local-only.
- Multi-machine collaboration without network latency on every command.

**Weaknesses:**

- Significant complexity. Two databases, a sync protocol, and conflict resolution at the sync boundary.
- Eventual consistency — an agent on machine A doesn't see machine B's writes until sync completes.
- Sync conflicts are harder to reason about than local concurrency conflicts.

## Developer Workflows

Different developer workflows stress the deployment models in different ways. This section examines common workflows through the lens of the [scoping question](#the-scoping-question) — whether code-scoped or developer-scoped storage better serves each pattern.

### Branch Switching

A single developer switching between multiple active branches in the same working directory (e.g., pausing `feature-a` to fix a bug on `feature-b`).

**Distributed:** Switching branches swaps the issue database. Issues created on `feature-a` vanish when the developer switches to `feature-b`. This is technically correct (the issues belong to `feature-a`'s context) but likely surprising — most developers think of their issue tracker as "my current work" not "this branch's work." Concurrent mode already acknowledges this friction: the entire `occ_reset` error exists because branch switches desync the OCC state from the file.

**Local-centralized:** The issue database is unaffected by branch switches. The developer sees all their issues regardless of which branch is checked out. No `occ_reset`, no vanishing issues. This matches the common mental model of "I have a list of things to do."

**Verdict:** Local-centralized serves this workflow better for the common case.

### Git Worktrees

Multiple working trees checked out from the same repository, each on a different branch, worked on simultaneously.

**Distributed:** Each worktree has its own working directory and therefore its own `.mem/issues.jsonl` (checked out from its branch), its own `meta.json`, its own lock file, its own snapshots. The worktrees are completely isolated from `mem`'s perspective — as independent as separate clones. There is no cross-worktree concurrency concern, but there is also no shared visibility. Issues created in worktree A don't appear in worktree B.

**Local-centralized:** All worktrees point to the same SQLite database in `~/.mem/<project>/`. Issues are visible across all worktrees. One source of truth.

**Verdict:** Local-centralized. A developer using worktrees is explicitly working on multiple streams simultaneously and almost certainly wants a unified issue view.

### Multiple Clones

Multiple full clones of the same repo on the same machine, used as independent working environments.

**Distributed:** Same isolation as worktrees. Each clone has its own `.mem/` directory with its own database and OCC state. No shared visibility.

**Local-centralized:** Same solution as worktrees. All clones share the database in `~/.mem/<project>/`. The scoping/discovery challenge is the same: the CLI needs to map a working directory to the correct database.

**Verdict:** Local-centralized. The problem is structurally identical to worktrees.

### Exploratory / Throwaway Branches

Spikes, prototypes, and "let me try this" branches that might be abandoned without merging.

**Distributed:** Issues created on an exploratory branch die with the branch if it's never merged. This happens automatically — delete the branch and the issues are gone (or more precisely, they were never merged into any surviving branch). The issue lifecycle is coupled to the code lifecycle, which is exactly the right behavior for speculative work.

**Local-centralized:** Speculative issues persist in `~/.mem/` even after the branch is deleted. They become orphans — referencing work that no longer exists, cluttering the database, requiring manual cleanup. This is the kind of bookkeeping `mem` is supposed to eliminate.

**Verdict:** Distributed. The automatic lifecycle coupling between code and issues is a genuine advantage for throwaway work.

### Workflow-Model Summary

| Workflow                                                  | Better model      | Why                                                |
| --------------------------------------------------------- | ----------------- | -------------------------------------------------- |
| Branch switching (active work)                            | Local-centralized | Unified view, no vanishing issues                  |
| Git worktrees                                             | Local-centralized | Shared visibility across concurrent work streams   |
| Multiple clones                                           | Local-centralized | Same as worktrees — structurally identical problem |
| Exploratory/throwaway branches                            | Distributed       | Issues die automatically with abandoned branches   |
| Issues reviewed alongside code (PR-style)                 | Distributed       | Issue changes appear in the PR diff                |
| Long-lived feature branches with branch-specific planning | Either            | Trade-off between isolation and visibility         |

## Agent & Team Workflow Patterns

These patterns are orthogonal to the deployment model — they layer on top of whichever storage tier is in use — but some are more natural or feasible in certain tiers.

### CI/CD Pipeline Agents

Ephemeral, stateless agents running in CI that read or mutate issues based on pipeline outcomes: closing issues when tests pass, creating issues from build failures, updating status based on deployments.

These agents have no persistent state between runs — no rev to carry forward, no accumulated context. Each invocation is a fresh read-mutate cycle.

**Deployment model affinity:**

- **Distributed:** Works naturally. The CI environment clones the repo, mutates, commits, pushes. The database is already there.
- **Local-centralized:** Awkward. The CI runner and the developer's machine would need to share a SQLite database, which only works if they're on the same machine.
- **Cloud-centralized:** Clean fit. The CI agent hits the same API as everyone else. Needs credentials/access but gains simplicity.
- **Hybrid:** Works against the central server, same as cloud-centralized.

**Open question:** Should a CI bot's writes be distinguishable from a human's or a coding agent's? This is an identity concern — see [Identity](#identity).

### Agent Sandboxing / Speculative Writes

An agent working on a multi-step task might want to stage a batch of mutations (create three related issues, link them, set up a parent hierarchy) and apply them atomically — or discard them all if the task fails. Today each `mem` command is an independent write, so a crash mid-workflow leaves a partially constructed issue graph.

A sandbox or transaction model would let an agent open a speculative context, make many mutations against a local draft, and commit or rollback the batch.

**Deployment model affinity:**

- **Distributed:** The sandbox is conceptually a set of uncommitted file changes. Could be implemented as a temp copy of the JSONL file that gets swapped in on commit.
- **Local-centralized / Cloud-centralized:** Maps naturally onto database transactions. SQLite and Postgres both support this natively.
- **Hybrid:** Sandboxed writes could be local-only until committed, then synced.

**Implication:** This would introduce transaction-like primitives to the CLI (`mem begin`, `mem commit`, `mem rollback` or similar), which is a meaningful extension to the agent-facing contract. Worth designing carefully if pursued.

### Cross-Repo / Workspace-Level Instance

A single `mem` database shared across multiple related repositories. In microservices or multi-repo projects, issues often span repo boundaries ("API change in repo A requires client update in repo B").

**Deployment model affinity:**

- **Distributed:** Awkward. There's no single repo to commit the database to. Would require a dedicated "meta" repo or a submodule-like mechanism.
- **Local-centralized:** Natural fit. A SQLite database in `~/.mem/workspaces/<workspace-name>/` can be referenced from multiple repo checkouts.
- **Cloud-centralized:** Natural fit. The server holds one database; repos are just metadata/labels on issues.
- **Hybrid:** Works through the central server, same as cloud-centralized.

### Read-Only / Observer Mode

Formalized read-only access for dashboards, monitoring tools, or stakeholders who need visibility without mutation capability.

**Deployment model affinity:**

- **Distributed:** Essentially unenforceable. Anyone who can clone can write to their local copy.
- **Local-centralized:** Possible via file permissions on the SQLite database.
- **Cloud-centralized:** Trivial to enforce at the server/API layer with role-based access.
- **Hybrid:** Enforced at the central server; local databases are inherently read-write.

## Cross-Cutting Concerns

### Concurrent Mode

Concurrent mode solves local concurrency — multiple processes on one machine writing to the same database simultaneously. It is relevant in every deployment model, but its implementation complexity varies:

| Deployment Model    | Pessimistic Locking                | OCC                                      |
| ------------------- | ---------------------------------- | ---------------------------------------- |
| Distributed (JSONL) | File lock (`O_CREAT \| O_EXCL`)    | Snapshot-based diffing, file-level rev   |
| Local-centralized   | SQLite WAL / built-in locking      | Row-level versioning or same rev scheme  |
| Cloud-centralized   | Database transactions              | Row-level versioning, sequence-based rev |
| Hybrid              | SQLite locally, Postgres centrally | OCC at both local and sync boundaries    |

The external interface (`--rev`, partial success, error types) stays the same across all models. The implementation behind it changes.

### Sync

Sync is only relevant for the hybrid model. It introduces concerns that don't exist in any other tier:

- **Conflict resolution at the sync boundary.** Distinct from local OCC. Two machines may have made non-conflicting changes that merge cleanly, or conflicting changes that require rejection or manual resolution.
- **Eventual consistency.** Agents on different machines see different states until sync completes. The `--rev` an agent holds is only locally meaningful until sync reconciles it with the central rev.
- **Ordering.** Writes that are locally sequential may interleave with writes from other machines during sync. Causal ordering (within one machine) must be preserved; global ordering is best-effort.

### Access Control

Access control is a concern that scales with centralization:

- **Distributed:** No enforcement. Git permissions are the only gate.
- **Local-centralized:** File-system permissions. Coarse-grained.
- **Cloud-centralized:** Full RBAC potential. Read-only roles, per-project scoping, API keys for CI agents.

### Team Collaboration Primitives

The current `mem` schema is designed for single-developer or single-agent workflows. Moving to cloud-centralized or hybrid deployment models necessarily implies a team environment — multiple people and agents collaborating on a shared issue database — which surfaces needs that the current schema doesn't address. These are fundamentally collaboration and communication primitives that become necessary when `mem` transitions from a personal tool to a team tool.

**Assignee.** An `assignee` field (or `assignees` for shared ownership) becomes essential when more than one person can act on issues. Without it, there's no way to express "this is mine" or "this is yours," and agents or developers risk duplicating work or stepping on each other. In the distributed model, assignment is implicit (whoever is working in their clone), but in a shared database it must be explicit.

**Richer status lifecycle.** The current `open | in_progress | closed` status set is sufficient for a solo workflow but too coarse for team collaboration. Statuses like `in_review`, `merged`, and `deployed` communicate where an issue sits in a multi-stage pipeline — information that teammates and CI agents need to coordinate handoffs. Rather than hardcoding a longer status list, supporting custom user-defined statuses (configured per project) would let teams model their own workflows without schema changes.

**TTL / staleness detection.** In a team environment, issues that stall in `in_progress` indefinitely are a coordination problem — they silently block others and obscure project status. A time-to-live mechanism (e.g., a configurable duration after which an `in_progress` issue is flagged as stale, auto-reverted to `open`, or surfaced in `mem doctor` warnings) would prevent this. This is less about enforcement and more about visibility: making it easy to detect issues that have gone cold so the team can reassign or unblock them.

**Deployment model relevance:**

- **Distributed:** Low-value. A single developer working alone knows what they're working on and doesn't need assignment, review statuses, or staleness alerts.
- **Local-centralized:** Mixed. If multiple agents on one machine are collaborating (e.g., a planning agent and an implementation agent), assignment and richer statuses help coordinate handoffs. TTL is less critical since the "team" is local.
- **Cloud-centralized / Hybrid:** High-value. These are full team environments where coordination overhead is real. Assignment prevents duplicate work, richer statuses communicate pipeline position, and TTL prevents issues from going stale across a distributed team.

### Identity

Who made a change? This matters for audit trails, accountability, and distinguishing between human edits, coding agent writes, and CI bot mutations. Identity is orthogonal to the deployment model, but is much more important in team environments than in single-developer usage.

- **Distributed:** Identity comes from git (commit author). All `mem` writes that get committed carry the committer's identity.
- **Local-centralized:** No inherent identity mechanism. Would need to be added — perhaps via an `--actor` flag or environment variable.
- **Cloud-centralized:** Authentication provides identity. Each API key or session maps to a user or service account.
- **Hybrid:** Identity at both layers — local writes tagged with the local user/agent, central sync authenticated against the server.

## Supporting Multiple Models

The distributed and local-centralized models optimize for different workflows, and neither strictly dominates the other. This raises the question: could `mem` support both?

A configuration-driven approach is plausible. A project-level or user-level setting (e.g., `"storage": "local"` vs. `"storage": "centralized"`) could select between `.mem/` in the repo (JSONL, git-committed) and `~/.mem/<project>/` (SQLite, machine-local). The CLI contract stays the same either way — same commands, same flags, same response shapes. The storage backend is an implementation detail behind the adapter layer.

The cost is real but bounded: two storage implementations to maintain, test, and document. The configuration and discovery logic for the centralized model adds complexity (mapping working directories to the right database in `~/.mem/`). And users need to understand the tradeoffs to make an informed choice — which means the documentation must clearly explain the scoping implications of each model.

Whether this is worth pursuing depends on how much the distributed model's weaknesses (branch switching disruption, worktree/multi-clone isolation) matter to `mem`'s target users. If the primary use case remains a single developer with a single clone on a single branch, the distributed model's simplicity wins. If worktrees, multiple clones, and frequent branch switching are common patterns, the local-centralized model becomes compelling enough to justify the additional complexity.
