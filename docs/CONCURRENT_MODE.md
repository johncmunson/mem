# Concurrent Mode — Design Document

---

## Table of Contents

- [Overview](#overview)
- [Configuration](#configuration)
- [Directory Structure](#directory-structure)
- [Pessimistic File Locking](#pessimistic-file-locking)
  - [Lock Mechanism](#lock-mechanism)
  - [Lock Scope](#lock-scope)
  - [Write Sequence](#write-sequence)
  - [Crash Safety](#crash-safety)
  - [Stale Lock Recovery](#stale-lock-recovery)
  - [Future: Transparent Recovery](#future-transparent-recovery)
- [Optimistic Concurrency Control](#optimistic-concurrency-control)
  - [Design Philosophy](#design-philosophy)
  - [Rev Semantics](#rev-semantics)
    - [`--rev` on Mutations](#--rev-on-mutations)
    - [`--rev` on Creates](#--rev-on-creates)
  - [Conflict Detection and Resolution](#conflict-detection-and-resolution)
    - [Per-Issue Diffing](#per-issue-diffing)
    - [Partial Success](#partial-success)
    - [Cascade Semantics](#cascade-semantics)
    - [Rev Bumps Under Partial Success](#rev-bumps-under-partial-success)
  - [Snapshots](#snapshots)
    - [Storage and Retention](#storage-and-retention)
    - [Pruning](#pruning)
    - [Unavailable Snapshots](#unavailable-snapshots)
  - [State Management](#state-management)
    - [`meta.json` Format](#metajson-format)
    - [Content Hashing](#content-hashing)
      - [Behavior on Writes](#behavior-on-writes)
      - [Behavior on Reads](#behavior-on-reads)
      - [Why Content Hashing Is Necessary](#why-content-hashing-is-necessary)
    - [Why `meta.json` Is Gitignored](#why-metajson-is-gitignored)
    - [Bootstrapping](#bootstrapping)
    - [OCC Reset vs. Bootstrap](#occ-reset-vs-bootstrap)
  - [Error Messages](#error-messages)
    - [Stale Rev Rejection](#stale-rev-rejection)
    - [OCC Reset Rejection](#occ-reset-rejection)
    - [Snapshot Unavailable](#snapshot-unavailable)
- [CLI Extensions](#cli-extensions)
  - [`mem changelog`](#mem-changelog)
  - [`mem doctor` — Concurrent Mode Checks](#mem-doctor--concurrent-mode-checks)
  - [`mem init` — Gitignore Entries](#mem-init--gitignore-entries)

---

## Overview

Concurrent mode is an opt-in feature that protects data integrity when multiple agents (or humans) mutate the issue database simultaneously. It layers two complementary safety mechanisms on top of the standard read/write path:

1. **Pessimistic file locking.** A filesystem-level lock serializes all writes to `issues.jsonl`, preventing interleaved or torn writes. Reads are lock-free.

2. **Optimistic concurrency control (OCC).** A revision-based scheme detects when an agent's view of the database has gone stale. Conflict detection is per-issue, but the agent-facing interface is a single file-level rev number — agents track one number and the system absorbs the complexity of fine-grained diffing.

When concurrent mode is disabled, both mechanisms are inactive. Writes go directly to `issues.jsonl` with no locking, no rev tracking, and no snapshots. This is appropriate for single-agent or strictly serialized workflows where the overhead is unnecessary.

## Configuration

Concurrent mode is controlled by a boolean flag in `.mem/config.json`:

```json
{
  "concurrent_mode": true
}
```

When `true`, all writes acquire the file lock and enforce OCC. Every CLI response that returns issue data includes a `rev` number. Mutations require `--rev`.

When `false` (or when `config.json` is absent), locking and OCC are entirely disabled. No lock is acquired, no `meta.json` is maintained, no snapshots are created, and `--rev` is neither required nor accepted.

## Directory Structure

```
.mem/
├── issues.jsonl          # The issue database. Committed to git.
├── config.json           # Configuration. Committed to git.
├── .gitignore            # Ignores operational files below. Committed to git.
├── meta.json             # OCC state: current rev and content hash. Gitignored.
├── issues.lock           # Transient process-level lock file. Gitignored.
└── snapshots/            # Point-in-time copies of issues.jsonl for OCC diffing. Gitignored.
    ├── issues.rev1.jsonl
    ├── issues.rev2.jsonl
    └── ...
```

`meta.json`, `issues.lock`, and `snapshots/` are operational state for the local OCC and locking machinery. They are gitignored because they are process-local, machine-local, and not meaningful across clones, branches, or restarts. The `.gitignore` is created by `mem init` regardless of whether concurrent mode is enabled, so that these files are never accidentally committed if the mode is toggled on later.

## Pessimistic File Locking

A filesystem-level lock serializes all writes to `issues.jsonl`. The lock prevents interleaved or torn writes when multiple processes attempt mutations concurrently. Reads never acquire the lock.

### Lock Mechanism

The lock is implemented as an atomic file create using `fs.open('.mem/issues.lock', 'wx')` (`O_CREAT | O_EXCL`). This flag combination atomically fails if the file already exists, so exactly one process wins the race when multiple processes attempt to acquire simultaneously.

The lockfile contains the holding process's PID and a timestamp:

```json
{
  "pid": 12345,
  "timestamp": "2026-02-24T18:30:00.000Z"
}
```

These values are used for [stale lock recovery](#stale-lock-recovery) — they are not used for any other purpose.

### Lock Scope

Only write operations acquire the lock. Reads are lock-free and side-effect-free — they never acquire the lock, write to `meta.json`, or mutate snapshots. This is a deliberate constraint, not an optimization. If reads took the lock, a hanging or crashed writer would block all reads. More subtly, reads must not mutate OCC state because a read that occurs between steps 4 and 5 of the [write sequence](#write-sequence) would see a transient hash mismatch and could destroy snapshots that a concurrent writer just created.

### Write Sequence

Every mutation follows this sequence while holding the lock:

1. **Acquire lock** — `fs.open('.mem/issues.lock', 'wx')` with PID + timestamp.
2. **Validate OCC state** — compute the hash of `issues.jsonl` and compare against `meta.json`. If `meta.json` is missing, bootstrap it. If the hash doesn't match, reset OCC state and reject. If it matches, proceed. (See [State Management](#state-management) for full details.)
3. **Snapshot pre-write state** — copy `issues.jsonl` to `.mem/snapshots/issues.rev{N}.jsonl`.
4. **Write new `issues.jsonl`** — write to a temp file, then atomic `rename(2)` into place.
5. **Update `meta.json`** — bump rev to N+1, write new content hash.
6. **Prune old snapshots** — delete snapshots beyond the retention window. (See [Pruning](#pruning).)
7. **Release lock** — delete `.mem/issues.lock`.

### Crash Safety

The ordering of steps 4 and 5 is intentional. The file write happens _before_ the meta update. If a crash occurs between them, the file has advanced but `meta.json` is behind — a state that is detectable via content hashing and recoverable. The reverse (meta ahead of file) would reference a revision that doesn't exist on disk, which is harder to reason about and recover from.

A crash at any other point in the sequence is similarly safe:

- **Before step 4:** No data has changed. The stale lock is recovered on the next invocation.
- **After step 5:** The write is fully committed. The stale lock is recovered on the next invocation. Snapshot pruning (step 6) being skipped is harmless — it will run on the next successful write.

### Stale Lock Recovery

A lock is considered stale if its timestamp is older than **2 seconds** — a 20x safety margin over the worst-case legitimate write time (~100ms). PID checking (`process.kill(pid, 0)`) can supplement the timestamp as a heuristic, but the timestamp is the authoritative signal since PIDs can be recycled by the OS.

**Retry loop:**

1. Attempt `fs.open` with `wx`. If it succeeds, the lock is acquired.
2. Read the lockfile's PID and timestamp.
3. If the timestamp is older than 2s: delete the lockfile, go to step 1.
4. Otherwise: sleep for `75ms + random(0, 75ms)`, go to step 1.
5. If total elapsed time exceeds **5 seconds**: abort with an error.

The jitter in step 4 prevents thundering herd when multiple processes are waiting on the same lock. The delete-then-reacquire race in step 3 is safe because step 1 always uses `wx` — only one process can win the atomic create, and losers loop back to retry.

### Future: Transparent Recovery

The entire write sequence completes in single-digit milliseconds, making mid-sequence crashes extremely unlikely. If robustness becomes a concern, a lightweight `ensureConsistency()` check could be added to the start of every `mem` invocation: compare the `issues.jsonl` hash against the stored checksum, detect stale locks via PID liveness and timestamp, and auto-repair before proceeding. This would be cheap (one hash, a few stat calls), idempotent, and invisible to the user — but it's not necessary for an initial implementation.

## Optimistic Concurrency Control

File locking prevents physical corruption — torn writes, interleaved bytes — but it cannot prevent logical conflicts. Two agents that hold the lock sequentially can still overwrite each other's work if they both read the same state, make decisions based on it, and write back without knowing the file changed in between. Optimistic concurrency control (OCC) closes this gap by detecting when an agent's view of the database has gone stale and rejecting writes that would silently discard concurrent changes.

OCC does not replace locking; it layers on top of it. The lock serializes physical access to the file, and OCC validates the logical consistency of what gets written. Every write acquires the lock first, then checks OCC before proceeding — both mechanisms are always in play when concurrent mode is enabled.

### Design Philosophy

OCC in `mem` operates at two distinct layers:

- **Mechanism (internal).** Conflict detection is per-issue. When an agent provides a stale rev, `mem` diffs snapshots to determine which specific issues changed between the agent's rev and the current rev. Only issues that have actually drifted are rejected — untouched issues proceed. This gives the system the precision to support partial success: a single command that mutates multiple issues can succeed for clean issues and fail only for those that have genuinely conflicted.

- **Interface (agent-facing).** A single rev number scoped to the entire file. Every CLI response that returns issue data includes the current rev. Agents pass this rev back on writes via `--rev`, and receive an updated one in every response. They never need to know about or manage per-issue version tokens.

This separation is deliberate. A traditional per-resource OCC system — HTTP ETags, CouchDB `_rev` — requires the client to track a version token for every resource it interacts with. For an agent working with dozens of issues, that means carrying dozens of tokens and presenting the correct one for each mutation. This is unnecessary cognitive overhead for a language model: it inflates the context window, increases the chance of bookkeeping errors, and adds no value that the system can't provide itself.

The single file-level rev gives agents the simplicity of "here's the last rev I saw" while the system absorbs the complexity of resolving that coarse token into fine-grained per-issue conflict decisions.

### Rev Semantics

The rev is a monotonically increasing integer scoped to the entire `issues.jsonl` file, tracked in `meta.json`. It starts at 1 and increments by 1 on every successful write.

Every CLI response that returns issue data — whether from a read or a write — includes the current rev. This is the agent's view state: the rev it will pass back on its next write via `--rev` to signal which version of the database it believes it is operating against.

If the provided `--rev` matches the current rev, the agent is up to date and the write proceeds with no OCC diffing. If it is behind, the system diffs snapshots to determine whether the specific issues being mutated have changed — the mechanics of which are covered in [Conflict Detection and Resolution](#conflict-detection-and-resolution).

#### `--rev` on Mutations

`--rev` is **required** for all mutations to existing issues. The agent must provide the rev it is operating from, and OCC is enforced at the per-issue level.

This is a hard requirement, not a convenience. Mutations without a rev have no baseline to diff against — the system cannot distinguish between "the agent saw the latest state and intentionally made this change" and "the agent is operating on stale state and is about to silently overwrite a concurrent change."

#### `--rev` on Creates

`--rev` is **optional** for create operations.

- **If omitted**, the create proceeds with no OCC check. Per-issue OCC is inherently vacuous for creates — the issue ID is new and cannot have drifted — so skipping the check loses nothing.

- **If provided**, `mem` checks whether the given rev matches the current rev. If it matches, the create proceeds normally. If the rev is stale, the create is **rejected** and the response includes the current rev along with a changelog of what changed between the provided rev and the current rev (equivalent to `mem changelog --since <rev>` output).

The distinction exists because creates arise from two different contexts. An agent that reads the issue list, concludes "nothing tracks X," and creates an issue is making a decision predicated on the current state — it should opt into freshness checking by passing `--rev` so that a concurrent create of the same issue is caught. An agent creating from independent context — "I found a bug in the code" — has no dependency on the existing issue state and can safely skip the check.

### Conflict Detection and Resolution

When an agent provides a `--rev` that is behind the current rev, the system must determine whether the agent's intended mutations conflict with changes that occurred in the interim. Rather than rejecting all stale writes outright, `mem` performs fine-grained diffing to allow non-conflicting mutations to proceed.

#### Per-Issue Diffing

`mem` diffs the snapshot at the agent's rev against the current `issues.jsonl` to produce the set of issue IDs that changed between the two versions. It then intersects this set with the IDs targeted by the agent's command:

- Targeted issues that **have not changed** since the agent's rev proceed normally.
- Targeted issues that **have changed** (modified, deleted, or created after the agent's rev) are rejected.

If `--rev` matches the current rev, no diffing is needed — the agent's view is current and the write proceeds directly.

The diff compares full JSON lines per issue ID. An issue is considered "changed" if its serialized form differs in any way between the two snapshots, or if it exists in only one of them. Field-level merging is not attempted — this is a deliberate choice. The cost of a false conflict (agent retries one command) is low; the cost of a silent incorrect merge is high and difficult to recover from.

#### Partial Success

Explicitly listed IDs in a multi-ID command are evaluated for OCC conflicts independently. A conflict on one ID does not block the others.

For example, `mem delete mem-aaaa mem-bbbb mem-cccc --rev 6` where only `mem-bbbb` has drifted:

```json
{
  "rev": 12,
  "results": [
    { "id": "mem-aaaa", "status": "ok" },
    {
      "id": "mem-bbbb",
      "status": "conflict",
      "message": "Issue mem-bbbb was modified between rev 6 and rev 11."
    },
    { "id": "mem-cccc", "status": "ok" }
  ]
}
```

`mem-aaaa` and `mem-cccc` are written. `mem-bbbb` is rejected. The agent retries only the failed operation using the rev from this response.

Multi-ID commands are common in agent workflows (e.g., closing several completed issues at once), and forcing a full retry when only one ID conflicts would be unnecessarily disruptive.

#### Cascade Semantics

A cascade operation (`--force --cascade`) targets a root issue and its entire descendant subtree. OCC treats each cascade as **atomic**: if any issue in the subtree has drifted, the entire cascade for that root is rejected and the subtree is left untouched.

This is stricter than per-ID partial success, and intentionally so. A cascade is a structural operation on a tree — deleting or closing a root and all its descendants. Partial application within a subtree (some descendants processed, others not) would leave the tree in an inconsistent intermediate state that is difficult for agents to reason about and recover from.

When a cascade command lists multiple root IDs, the two rules compose naturally. Each root's cascade is evaluated independently — roots with clean subtrees proceed, roots with drifted subtrees are rejected. Partial success across roots; atomicity within each root's subtree.

```json
{
  "rev": 12,
  "results": [
    {
      "id": "mem-aaaa",
      "status": "ok",
      "affected": ["mem-aaaa", "mem-1111", "mem-2222"]
    },
    {
      "id": "mem-bbbb",
      "status": "conflict",
      "conflicting_issues": ["mem-4444"],
      "message": "Issue mem-4444 was modified between rev 9 and rev 11."
    },
    { "id": "mem-cccc", "status": "ok", "affected": ["mem-cccc", "mem-3333"] }
  ]
}
```

These semantics apply uniformly to any command that accepts multiple IDs or operates over a subtree — `delete`, `close`, and any future commands following this pattern.

#### Rev Bumps Under Partial Success

If any writes in a partially successful command succeed, the file has changed and the rev bumps. The response always includes the resulting rev.

Agents should use this rev for their next command rather than attempting to compute it. Under partial success, the agent's prior rev is doubly stale — behind both the concurrent writes that caused the conflict _and_ the writes that just succeeded on the agent's own behalf.

### Snapshots

Snapshots are point-in-time copies of `issues.jsonl` that enable OCC's per-issue diffing. When an agent provides a stale `--rev`, the system compares the snapshot at that rev against the current file to determine which specific issues changed — this is the mechanism behind everything described in [Conflict Detection and Resolution](#conflict-detection-and-resolution).

A snapshot captures the pre-write state of the file, taken at step 3 of the [write sequence](#write-sequence). No snapshots are created during [bootstrapping or OCC resets](#occ-reset-vs-bootstrap) — the first successful write after either event produces the first snapshot as part of the normal write sequence.

#### Storage and Retention

Snapshots are stored in `.mem/snapshots/` as `issues.rev{N}.jsonl`, where `N` is the current rev at the time the snapshot is taken (i.e., the rev _before_ the write increments it). A snapshot at rev 7 represents the state of `issues.jsonl` as it existed when rev 7 was the current rev — immediately before the write that produced rev 8.

The retention window is **30 snapshots**. This is a fixed default, not currently configurable. Thirty revisions of history provides substantial runway for agents that fall behind while working on long tasks, while bounding disk usage to at most 30x the size of `issues.jsonl`.

#### Pruning

Pruning runs at step 6 of the [write sequence](#write-sequence), under the lock, after the file and `meta.json` have been updated. Any snapshots outside the retention window are deleted.

If pruning is skipped — due to a crash after step 5, for example — the only consequence is extra snapshots on disk. They are cleaned up on the next successful write. No correctness properties depend on pruning running on every write.

#### Unavailable Snapshots

When an agent provides a `--rev` whose snapshot has been pruned, the system cannot perform the per-issue diff required for OCC. The write is rejected outright — the system has no way to determine which issues changed since the agent's rev, so it cannot safely allow any of them through.

The rejection response includes the oldest available rev and the current rev, giving the agent enough information to recover. The agent can either:

- Run `mem changelog --since <oldest-available-rev>` for a partial view of what changed.
- Run `mem list` to re-read the full database and start from the current rev.

The error messaging for unavailable snapshots is distinct from stale-rev rejections and OCC resets — see [Error Messages](#error-messages) for the specific phrasing of each case.

### State Management

`meta.json` is the single source of truth for OCC state. It tracks the current rev and a content hash of `issues.jsonl`, enabling the system to detect staleness, out-of-band changes, and the need for bootstrapping. This section covers its format, the content hashing mechanism that guards its integrity, and the initialization paths that bring it into existence.

#### `meta.json` Format

```json
{
  "rev": 12,
  "checksum": "sha256:ab3f..."
}
```

- `rev` — the current revision number. Monotonically increasing integer, starting at 1, incremented by 1 on every successful write.
- `checksum` — SHA-256 hash of `issues.jsonl` as it existed after the most recent successful write. Used by content hashing to detect file/meta desync.

#### Content Hashing

Every `mem` operation that reads `issues.jsonl` also computes its SHA-256 hash and compares the result against the `checksum` in `meta.json`. This comparison determines whether the OCC state — the rev, the snapshots — is still coherent with the actual file on disk.

A match means the file has not changed outside of `mem`'s write path. A mismatch means something external modified the file — a branch switch, a manual edit, a rebase, `git stash pop` — and the OCC state is no longer trustworthy. The response to a mismatch differs between writes and reads.

##### Behavior on Writes

A hash mismatch during a write (step 2 of the [write sequence](#write-sequence)) triggers an **OCC reset**: all snapshots are purged, `meta.json` is overwritten with `rev: 1` and the current file's hash, and the write is **rejected**. No snapshot is taken at reset time — the first successful write after the reset creates the initial snapshot as part of the normal write sequence.

The rejection is necessary because the agent's `--rev` was issued against a version history that no longer exists. Allowing the write would undermine the guarantees OCC is designed to provide.

##### Behavior on Reads

Reads compute the hash but **never trigger a reset**. If the hash matches, the read returns data along with the rev from `meta.json`. If the hash doesn't match, the read returns the data but omits the rev (or flags it as untrustworthy). The actual reset is deferred to the next write.

This asymmetry is essential, not incidental. Reads are lock-free (see [Lock Scope](#lock-scope)), which means a read can execute between steps 4 and 5 of a concurrent write — after the new `issues.jsonl` has been renamed into place but before `meta.json` has been updated. At that instant the hash genuinely doesn't match, but it's a transient state that the writer is about to resolve. If the read triggered a reset, it would destroy snapshots that the concurrent writer just created. Deferring resets to writes — which always hold the lock — eliminates this race.

##### Why Content Hashing Is Necessary

`meta.json` and `snapshots/` are gitignored, which means they persist across branch switches while `issues.jsonl` does not. Without content hashing, switching from `feature-a` to `feature-b` would silently decouple the OCC state from the file:

- Rev numbers from different branches collide. Both branches independently reach "rev 5," so a snapshot from `feature-a` is overwritten by one from `feature-b` — or worse, treated as if it belongs to the current branch's history.
- OCC diffs compare the current file against a snapshot from an unrelated branch, producing nonsensical conflict decisions.

Content hashing detects this incoherence and resets before any damage is done. It is mechanism-based rather than policy-based: it doesn't need to know _why_ the file changed, only _that_ it changed. This makes it robust against any source of external mutation, not just branch switches.

#### Why `meta.json` Is Gitignored

Committing `meta.json` was considered. It would allow git to restore the correct rev when switching branches, preserving OCC continuity and avoiding resets. It was rejected for three reasons:

1. **Merge conflicts.** The entire JSONL storage format was chosen for merge-friendliness. A `meta.json` with a rev counter would conflict on every merge where both branches made writes — trivially resolvable, but it contradicts the design philosophy and adds friction to every merge.

2. **Commit hygiene burden.** Developers would need to stage `meta.json` alongside `issues.jsonl` on every commit. Forgetting causes the committed `meta.json` to fall out of sync — content hashing catches this, but it creates a subtle footgun of unnecessary resets.

3. **The cost of gitignoring is minimal.** A branch switch triggers a hash mismatch and an OCC reset. The agent must re-read state before its next write — but it should do this after a branch switch anyway, since the issues themselves may be different. The only loss is snapshot diffing capability until a few writes rebuild the history, which is the same graceful degradation that occurs when snapshots are pruned.

#### Bootstrapping

When `meta.json` does not exist — typically a fresh clone of a repo where `mem` is already in use, since `meta.json` is gitignored and never part of the repository — the system treats this as rev 1.

- **Reads** return data with `rev: 1`. No `meta.json` is created — the rev is inferred from its absence. This keeps reads side-effect-free.

- **Writes** (under the lock, at step 2 of the [write sequence](#write-sequence)) detect the missing `meta.json` and create it with `rev: 1` and the hash of the current `issues.jsonl`. The write then proceeds through the normal sequence starting from step 3. The write is **not rejected** — there is no stale agent state to protect against, since no prior OCC state existed. After the full sequence completes, `meta.json` contains `rev: 2` and one snapshot exists (`issues.rev1.jsonl`).

From that point forward, OCC operates normally.

#### OCC Reset vs. Bootstrap

Bootstrap and OCC reset share the same initialization logic — purge snapshots, set rev to 1, compute hash — but differ in a critical way:

- **Reset** rejects the current write. The agent's `--rev` was issued against an OCC history that has been invalidated. Allowing the write would silently bypass conflict detection.

- **Bootstrap** allows the current write to proceed. No prior OCC state existed, so there is nothing to be stale _against_. The agent's `--rev` (if provided) is checked against rev 1, which is the only sensible baseline.

This distinction matters for implementation: the code path that detects "no `meta.json`" must not be conflated with the code path that detects "hash mismatch." They share setup logic but have opposite outcomes.

### Error Messages

Three distinct rejection scenarios can occur during OCC enforcement. Each conveys different information and implies a different recovery path. The error types must be unambiguously distinguishable — both by code (distinct `error` values) and by guidance — so that agents take the correct recovery action.

#### Stale Rev Rejection

The agent's `--rev` is behind the current rev, and one or more targeted issues have changed since that rev. The snapshot exists, so the system has full diffing capability and can report exactly what conflicted.

```json
{
  "error": "stale_rev",
  "provided_rev": 6,
  "current_rev": 11,
  "message": "Write rejected: issues have changed since rev 6.",
  "conflicting_issues": ["mem-a1b2c3d4"],
  "changelog": [
    {
      "id": "mem-a1b2c3d4",
      "type": "modified",
      "fields_changed": ["status", "priority"]
    },
    { "id": "mem-e5f6a7b8", "type": "created" }
  ]
}
```

The `changelog` includes **all** issues that changed between the provided rev and the current rev — not just the ones that conflicted with the agent's command. This gives the agent situational awareness beyond the immediate failure, equivalent to running `mem changelog --since <provided_rev>`. Without it, the agent would need a separate round trip to understand what happened while it was working.

**Recovery:** review the changelog, re-read any issues that need fresh state, and retry using `current_rev` from the response.

For multi-ID commands where some IDs succeed and others conflict, the response uses the partial-success format described in [Partial Success](#partial-success). The `changelog` is included at the top level of the response, shared across all results.

#### OCC Reset Rejection

The content hash of `issues.jsonl` does not match `meta.json`, indicating an out-of-band file change (branch switch, manual edit, rebase, `git stash pop`). The OCC state has been reset — snapshots purged, rev returned to 1 — and no diffing is possible.

```json
{
  "error": "occ_reset",
  "current_rev": 1,
  "message": "OCC state was reset due to an external change to issues.jsonl (e.g., branch switch, manual edit, rebase). All prior revision history has been invalidated. Re-read the issue database before retrying."
}
```

This must be clearly distinct from a stale rev rejection. An agent that provided `--rev 47` and receives `current_rev: 1` could misinterpret this as extreme staleness and attempt `mem changelog --since 1` — which would fail because no snapshots exist after a reset. The `occ_reset` error code and explicit messaging signal that the agent's **entire view state is invalid**, not merely stale. No changelog is included because there is nothing to diff against.

**Recovery:** full re-read via `mem list` to establish a new baseline. There is no partial recovery path.

#### Snapshot Unavailable

The agent's `--rev` is so far behind that its snapshot has been pruned. The OCC state is intact and trustworthy, but the system cannot perform the per-issue diff required for conflict detection. The write is rejected entirely — the system has no basis on which to determine which issues are safe to write.

```json
{
  "error": "snapshot_unavailable",
  "provided_rev": 3,
  "oldest_available_rev": 22,
  "current_rev": 52,
  "message": "Snapshot for rev 3 is no longer available. Oldest available rev is 22. Current rev is 52."
}
```

This is a softer failure than an OCC reset. The OCC state is coherent — the rev is trustworthy and snapshots exist for recent history — but the agent has fallen too far behind for fine-grained diffing.

**Recovery:** two options depending on how much context the agent needs:

- `mem changelog --since 22` for a partial view of recent changes (sacrificing visibility into revs 3–21).
- `mem list` for a complete re-read.

The distinction from OCC reset is operationally significant: after a snapshot-unavailable rejection, `mem changelog` works against recent history and the agent can incrementally catch up. After an OCC reset, the changelog is empty and only a full re-read is viable.

## CLI Extensions

The following commands are new or extended specifically for concurrent mode. They complement the core OCC and locking machinery described above.

### `mem changelog`

```
mem changelog --since <rev>
```

Output a summary of all issues that changed between the given rev and the current rev. This is a read-only command — lock-free and side-effect-free, consistent with the principle that reads never acquire the lock or mutate OCC state.

Internally, `mem changelog` uses the same snapshot-diffing machinery as the OCC write path. It loads the snapshot at the requested rev, compares it against the current `issues.jsonl`, and reports each issue that differs — created, modified, or deleted.

**Example output:**

```json
{
  "rev": 20,
  "since": 5,
  "changes": [
    { "id": "mem-a1b2c3d4", "type": "created" },
    {
      "id": "mem-e5f6a7b8",
      "type": "modified",
      "fields_changed": ["status", "priority"]
    },
    { "id": "mem-c9d0e1f2", "type": "deleted" }
  ]
}
```

The output format is intentionally identical to the `changelog` field included inline in [stale rev rejection](#stale-rev-rejection) responses.

Subject to the same snapshot availability constraints as OCC diffing. If the requested rev's snapshot has been pruned, the command rejects with a [snapshot unavailable](#snapshot-unavailable) error. The agent can fall back to `mem changelog --since <oldest-available-rev>` for a partial view, or `mem list` for a complete re-read.

This command serves two primary purposes:

1. **Situational awareness.** When an agent's write succeeds but the rev jumped significantly (e.g., from 5 to 20), `mem changelog --since 5` reveals what other agents did in the interim without requiring a full re-read.
2. **Post-rejection recovery.** Although stale rev rejections already include a changelog inline, `mem changelog` is useful as a standalone recovery tool after [snapshot unavailable](#snapshot-unavailable) rejections, where the agent needs to catch up using the oldest available rev rather than its original rev.

### `mem doctor` — Concurrent Mode Checks

When `concurrent_mode` is enabled, `mem doctor` extends its validation suite with checks specific to the OCC and locking machinery. These are in addition to the base checks defined in the main design document (schema validation, referential integrity, depth checks, etc.).

- **Content hash verification.** Compute the SHA-256 hash of `issues.jsonl` and compare it against the `checksum` in `meta.json`. A mismatch indicates file/meta desync — the same condition that triggers an [OCC reset](#behavior-on-writes) on the next write. `mem doctor` should report this as a warning rather than silently resetting, giving the operator visibility before a write triggers the reset automatically.

- **Stale lock detection.** Check whether `issues.lock` exists. If it does, inspect the PID and timestamp: report whether the holding process is still alive and whether the timestamp exceeds the 2-second staleness threshold. This surfaces stuck locks that would otherwise only be discovered when the next write attempts to acquire.

- **Snapshot integrity.** Verify that each snapshot file in `.mem/snapshots/` is valid JSONL — parseable and non-empty. Corrupted snapshots would cause OCC diffing to fail at write time with an opaque error; catching them early via `mem doctor` produces a clearer diagnostic.

- **Snapshot continuity.** Check for gaps in the snapshot sequence within the retention window. For example, if the current rev is 50 and snapshots exist for revs 21–49 except rev 35, that gap means any agent operating from rev 35 would receive a snapshot-unavailable rejection despite being within the retention window. Missing snapshots are not self-healing — they indicate a crash or bug during the write sequence — so surfacing them is valuable.

### `mem init` — Gitignore Entries

`mem init` creates `.mem/.gitignore` with entries for the three operational files used by concurrent mode:

```gitignore
# Pessimistic file locking — transient process-level lock file.
issues.lock

# OCC state — current revision number and content hash.
meta.json

# OCC snapshots — point-in-time copies of issues.jsonl for diffing.
snapshots/
```

These entries are created **unconditionally**, regardless of whether `concurrent_mode` is currently enabled in `config.json`. The entries are harmless when concurrent mode is off (they ignore files that don't exist), and having them in place from the start avoids accidental commits if concurrent mode is enabled later. Without this, a developer who toggles `concurrent_mode: true` and runs a few writes could unknowingly stage `meta.json` or snapshot files in their next commit.
