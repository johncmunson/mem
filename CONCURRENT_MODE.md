I now know a little bit more about the design I would like to implement for `mem`.

Basically, I want to support a new config option:
```
{
  "concurrent_mode": true | false
}
```

If concurrent_mode is true, then we are going to enforce two important safety features that will help ensure data integrity and correctness in a concurrent multi-agent environment...
- Pessimistic File Locking
- Optimistic Concurrency Control

If concurrent_mode is false, then both of these features will be disabled to reduce overhead.

## Pessimistic File Locking

File locking should be fairly straightforward to implement. We will use `.mem/issues.lock` using `fs.open` with the `wx` flag (`O_CREAT | O_EXCL`), which atomically fails if the file already exists. Write the PID and timestamp into the lockfile for stale detection. Also, it's worth noting that this only applies to writes. Reads are lock-free and side-effect-free — they never acquire the lock, write to `meta.json`, or mutate snapshots.

> Important Note: `.mem/issues.lock` should be gitignored since it's transient process-level state.

### Write Ordering and Crash Safety

Every mutation follows this sequence under the lock:

1. **Acquire lock** — `fs.open('.mem/issues.lock', 'wx')` with PID + timestamp
2. **Validate OCC state** — compute the hash of `issues.jsonl` and compare against `meta.json`. If `meta.json` is missing, bootstrap it (see [Bootstrapping](#bootstrapping)). If the hash doesn't match, reset OCC state and reject the write (see [Content Hashing](#content-hashing)). If the hash matches, proceed.
3. **Snapshot pre-write state** — copy `issues.jsonl` to `.mem/snapshots/issues.rev{N}.jsonl`
4. **Write new `issues.jsonl`** — write to a temp file, then atomic `rename(2)` into place
5. **Update `meta.json`** — bump rev to N+1, write new checksum of `issues.jsonl`
6. **Prune old snapshots** — keep last N (e.g., 30), delete older ones
7. **Release lock** — delete `.mem/issues.lock`

The ordering is intentional: the file write (step 4) happens before the meta update (step 5). If a crash occurs between them, the file has advanced but meta is behind — detectable and fixable. The reverse (meta ahead of file) would reference a state that doesn't exist, which is harder to recover from.

#### `meta.json` Format

```json
{
  "rev": 7,
  "checksum": "sha256:ab3f..."
}
```

The checksum enables detection of meta/file desync and also detects external tampering (direct edits to `issues.jsonl` bypassing `mem`).

#### Future Optimization: Transparent Recovery

Crashes during the write sequence are extremely unlikely in practice — the entire path completes in single-digit milliseconds. If robustness becomes a concern, a lightweight `ensureConsistency()` check could be added to every `mem` invocation: compare the `issues.jsonl` hash against the stored checksum, detect stale locks via PID liveness and timestamp, and auto-repair before proceeding. This would be cheap (one hash, a few stat calls), idempotent, and invisible to the user — but it's not essential for an initial implementation.

### Stale Lock Recovery

A lock is considered stale if its timestamp is older than **2 seconds** — a 20x safety margin over the worst-case legitimate write time. PID checking (`process.kill(pid, 0)`) can be used as an additional heuristic, but the timestamp is the authoritative signal since PIDs can be recycled by the OS.

**Retry loop:**

1. Attempt `fs.open` with `wx`. If it succeeds, done.
2. Read the lock file's PID and timestamp.
3. If the timestamp is older than 2s: delete the lock file, go to step 1.
4. Otherwise: sleep for `75ms + random(0, 75ms)` (jitter prevents thundering herd), go to step 1.
5. If total elapsed time exceeds **5 seconds**: abort with an error.

The delete-then-reacquire race between multiple processes is safe because step 1 always uses `wx` — only one process can win the atomic create, and losers simply loop back to retry.

## Optimistic Concurrency Control

### Design: Issue-Level OCC, File-Level Interface

OCC in `mem` operates at two distinct layers:

- **Mechanism (internal):** Conflict detection is per-issue. When a stale rev is provided, `mem` diffs snapshots and checks whether the *specific issues* being mutated have drifted. Issues that haven't changed proceed; issues that have are rejected. This gives `mem` the precision to allow partial success — an agent's write can succeed for issues that are clean and fail only for those that have genuinely conflicted.

- **Interface (agent-facing):** A single rev number scoped to the entire file. Agents track one number, pass it back on writes, and receive an updated one in every response. They never need to know about or manage per-issue version tokens.

This separation is deliberate. A traditional per-resource OCC system (HTTP ETags, CouchDB `_rev`) requires the client to track a version token for every resource it interacts with. For an agent working with dozens of issues, that means carrying dozens of tokens and presenting the correct one for each mutation. This is unnecessary cognitive overhead for a language model — it inflates the context, increases the chance of bookkeeping errors, and adds no value that the system can't provide itself. The single file-level rev gives agents the simplicity of "here's the last rev I saw" while the system absorbs the complexity of resolving that coarse token into fine-grained per-issue conflict decisions.

### Rev and `--rev` Semantics

- A rev number and content hash are tracked for the entire file, stored in `.mem/meta.json`, which should be gitignored
- Every CLI response that returns issue data, whether a read or a write, includes a rev number provided that concurrent_mode is true
- `--rev` is **required** for all update operations (mutations to existing issues). The agent must provide the rev it is operating from, and OCC is enforced at the per-issue level.
- `--rev` is **optional** for create operations:
  - If omitted, the create proceeds with no OCC check. Per-issue OCC is vacuous for creates — the issue ID is new and cannot have drifted — so skipping the check loses nothing.
  - If provided, `mem` checks whether the given rev matches the current rev. If it matches, the create proceeds. If the rev is stale, the create is **rejected** and the response includes the current rev along with a changelog of issues that changed between the provided rev and the current rev (equivalent to `mem changelog --since <rev>` output). This gives the agent the information it needs to reassess whether the create is still appropriate.
  - The intent: an agent that bases its decision to create on reading the issue list (e.g., "no issue tracks X, so I'll create one") can opt into freshness checking. An agent creating from independent context (e.g., "I found a bug in the code") can skip it.
- When OCC rejects a write, or there was a partial success, the output should be actionable

For example, let's say that an agent is operating off of rev 6 view state, but the `issues.jsonl` file is currently at rev 8.

If the agent issues a command like `mem set status mem-a1b2c3d4 closed --rev 6`, then mem will perform the following actions...
1. Detect that the provided rev is behind the current rev
2. Perform a diff between rev 6 and rev 8 to get the list of issues that have changed
3. Compare this list with the list of issues that the agent is requesting updates for
4. For issues that have not drifted, allow the write to proceed. For issues that have changed, reject.
5. Output results so agent can proceed accordingly by fetching a fresh view state and going from there.

If `--rev` matches the current rev, no OCC diff is needed — the agent is up to date. Skip straight to the write.

Note: In order to make diffs possible between different `issues.jsonl` revs, we will need to preserve every file version. For example, whenever a write is made, the pre-write state should be archived in `.mem/snapshots/issues.revNo.jsonl` and the post-write state should become the new `.mem/issues.jsonl`.
- `.mem/snapshots` should be gitignored. They're operational state for OCC, not audit trail (git provides that). This also avoids bloating the repo.
- Keep the last N snapshots (e.g., 30) and prune older ones. If an agent provides a `--rev` that's too stale (snapshot doesn't exist), reject with something like: "Rev 3 is no longer available. Current rev is 52. Please fetch fresh state."
- Similarly, if an OCC reset occurs (content hash mismatch triggers rev back to 1), the rejection message should distinguish this from simple staleness. Instead of "Rev 47 is no longer available. Current rev is 1," which could confuse an agent, the message should indicate that the OCC state was reset due to an out-of-band file change (e.g., branch switch, manual edit, rebase). This signals to the agent that its entire view state is invalid — not just stale — and it needs to re-read from scratch.
- Pruning is performed automatically on write operations.

### OCC Cascade Semantics

**Two orthogonal rules compose together:**

1. **Explicitly listed IDs are independent.** Multi-ID commands (`mem delete id1 id2 id3`) apply OCC per-ID with partial success. A conflict on one ID doesn't block the others.

2. **A cascade under a single root is atomic.** If any issue in the subtree has drifted, the entire cascade for that root is rejected — the subtree is left untouched.

**Combined behavior:** In `mem delete id1 id2 id3 --force --cascade`, each root ID's cascade is evaluated independently. Roots with clean subtrees proceed; roots with drifted subtrees are rejected. The response reports per-root results with the new rev, giving the agent exactly what it needs to retry only the failed operations.

**Example response for combined behavior:**

```json
{
  "rev": 12,
  "results": [
    { "id": "mem-a1b2c3d4", "status": "ok", "affected": ["mem-a1b2c3d4", "mem-1111aaaa", "mem-2222bbbb"] },
    { "id": "mem-e5f6a7b8", "status": "ok", "affected": ["mem-e5f6a7b8", "mem-3333cccc"] },
    { "id": "mem-c9d0e1f2", "status": "conflict", "conflicting_issues": ["mem-4444dddd"], "message": "Issue mem-4444dddd was modified between rev 9 and rev 11." }
  ]
}
```

**Rev bumps under partial success:** If 2 of 3 roots succeed, the file changed, so the rev bumps. The response always includes the resulting rev. Agents should use this rev for their next command rather than attempting to compute it — especially under partial success, where the agent's prior rev is now doubly stale (behind both the concurrent writes *and* the writes that just succeeded on its behalf).

**Applicability beyond `delete`:** These same principles apply to `mem close`. A `mem close id1 id2 id3 --force --cascade` follows identical semantics: each root's cascade is independently evaluated for OCC conflicts, with partial success across the explicitly listed IDs. Any command that accepts multiple IDs or operates over a subtree should follow this pattern consistently.

Here's the sub-section:

### OCC State Management

#### `meta.json`

The file `.mem/meta.json` tracks the current revision number and a SHA-256 hash of `issues.jsonl`:

```json
{
  "rev": 12,
  "issues_hash": "sha256:ab3f..."
}
```

`meta.json` is **gitignored**. It is operational state that enables OCC, not semantic state about the issues themselves. Along with `issues.lock` and `snapshots/`, it belongs to the local OCC machinery — not to the repository.

#### Content Hashing

On every **write** operation (under the lock), `mem` computes the hash of the current `issues.jsonl` and compares it against `meta.json`'s `issues_hash`. If they match, the rev and snapshots are trustworthy. If they don't, the file has changed out-of-band — `mem` purges all snapshots and resets the rev (setting `meta.json` to `rev: 1` with the current file's hash). The write is then rejected, and the agent is required to fetch fresh state before retrying. No snapshot is taken at reset time — the first successful write after the reset will naturally create the initial snapshot as part of the write sequence (step 2).

Reads also compute the hash and compare, but they **never trigger a reset**. If the hash matches, the read returns data along with the rev from `meta.json`. If the hash doesn't match, the read returns the data but omits the rev (or flags it as untrustworthy). The actual reset is deferred to the next write, which holds the lock and can safely mutate OCC state. This keeps reads lock-free and side-effect-free, avoiding a race where a read between steps 3 and 4 of the write sequence (file renamed but `meta.json` not yet updated) could spuriously detect a hash mismatch and destroy snapshots that a concurrent writer just created.

This content hashing mechanism is necessary because `meta.json` and `snapshots/` are gitignored and therefore persist across git branch switches. Without content hashing, a branch switch silently decouples the OCC state from the actual file content:

- Rev numbers from different branches collide (both branches independently reach "rev 5"), causing snapshots from one branch to overwrite snapshots from another.
- OCC diffs would compare the current file against a snapshot from an unrelated branch, producing nonsensical conflict decisions.

Content hashing detects this incoherence and resets before any damage is done. It is mechanism-based rather than policy-based — it doesn't need to know *why* the file changed (branch switch, `git stash pop`, manual edit, rebase), only *that* it changed.

#### Why Not Commit `meta.json`?

Committing `meta.json` was considered. It would allow git to restore the correct rev when switching branches, preserving OCC continuity. However, it was rejected for three reasons:

1. **Merge conflicts.** The entire JSONL storage format is designed for merge-friendliness. `meta.json` with its rev counter would conflict on every merge where both branches made writes. The conflicts are trivially resolvable, but they contradict the design philosophy and add friction to every merge.
2. **Commit hygiene burden.** Developers would need to stage `meta.json` alongside `issues.jsonl` on every commit. Forgetting causes the committed `meta.json` to fall out of sync — the content hash catches this, but it means unnecessary resets from a subtle footgun.
3. **The cost of gitignoring is minimal.** A branch switch triggers a hash mismatch and an OCC reset. Agents must re-read state before their next write — but they should do this after a branch switch anyway, since the issues are different. The only loss is stale-rev diffing capability until snapshots rebuild over a few writes, which is the same graceful degradation as any "snapshots unavailable" scenario.

#### Bootstrapping

When `meta.json` does not exist — the typical case being a fresh clone of a repo where `mem` is already in use, since `meta.json` is gitignored and never part of the repository — the system is effectively at rev 1. `mem` handles it as follows:

- **Reads** return the data with `rev: 1`. No `meta.json` is created — the rev is derived from its absence. This keeps reads side-effect-free while still providing a usable rev, consistent with the principle that all CLI responses always include a rev.
- **Writes** (under the lock, at step 2 of the write sequence) detect the missing `meta.json` and create it with `rev: 1` and the hash of the current `issues.jsonl`. This is a bootstrap pre-step — the write then proceeds through the normal sequence starting from step 3. No snapshot is taken at bootstrap time; the write sequence's own pre-write snapshot (step 3) becomes the first snapshot. Unlike a hash mismatch reset, the write is **not** rejected — there is no stale agent state to protect against, since no prior OCC state existed. After the full write sequence completes, `meta.json` contains `rev: 2` and one snapshot exists (`issues.rev1.jsonl`).

From that point forward, OCC operates normally. Missing `meta.json` shares the same initialization logic as a hash mismatch reset (purge snapshots, set rev to 1, compute hash), but differs in outcome: resets reject the write (the agent's rev is based on invalidated state), while bootstrapping proceeds (there was no prior state at all).

## New Command: `mem changelog`

#### `mem changelog --since <rev>`

Output a summary of all issues that changed between the given rev and the current rev. This is a read-only command — lock-free and side-effect-free.

Uses the same snapshot-diffing machinery that the OCC write path uses internally. For each issue that differs between the two snapshots, reports the issue ID and the type of change.

**Example output:**

> Note: The example below is pretty sparse. We may want to consider including at least the title for each issue that changed so that the agent has a better grounding for what happened while it was working. Another option is to support a flag like `--verbose`. However, we'll defer on any hard decisions here for now until a more thorough and holistic examination of the CLI public interface is performed.

```json
{
  "rev": 20,
  "since": 5,
  "changes": [
    { "id": "mem-a1b2c3d4", "type": "created" },
    { "id": "mem-e5f6a7b8", "type": "modified", "fields_changed": ["status", "priority"] },
    { "id": "mem-c9d0e1f2", "type": "deleted" }
  ]
}
```

Subject to the same snapshot availability constraints as OCC. If the requested rev's snapshot has been pruned, the command rejects with a message like: "Rev 5 is no longer available. Oldest available rev is 12. Current rev is 20." The agent can fall back to `mem changelog --since 12` for a partial view, or do a full `mem list` if it needs the complete picture.

This command serves two purposes:
1. **Situational awareness.** When an agent's write succeeds but the rev jumped significantly (e.g., from 5 to 20), the agent can immediately run `mem changelog --since 5` to understand what happened while it was working.
2. **OCC rejection context.** When a create with `--rev` is rejected due to staleness, the rejection response includes changelog-equivalent output inline, so the agent doesn't need a separate round trip.

## `mem doctor` Extensions for Concurrent Mode

When `concurrent_mode` is enabled, `mem doctor` should additionally check:

- Content hash verification (`meta.json` `issues_hash` matches the actual hash of `issues.jsonl`).
- Stale lock detection (check if `issues.lock` exists and whether the holding PID is still alive / timestamp is expired).
- Snapshot integrity (snapshots referenced by recent revs exist and are valid JSONL).
- Snapshot continuity (no gaps in the snapshot sequence within the retention window).

## Updated `.mem/` directory structure

Just to clarify, the `.mem/` directory structure will be updated to the following...

```
.mem/
├── issues.jsonl          # committed
├── config.json           # committed
├── meta.json             # gitignored
├── issues.lock           # gitignored
└── snapshots/            # gitignored
    ├── issues.rev1.jsonl
    ├── issues.rev2.jsonl
    └── ...
```
