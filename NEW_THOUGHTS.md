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

File locking should be fairly straightforward to implement. We will use `.mem/issues.lock` using `fs.open` with the `wx` flag (`O_CREAT | O_EXCL`), which atomically fails if the file already exists. Write the PID and timestamp into the lockfile for stale detection. Also, it's worth noting that this only applies to writes. Reads are lock-free.

> Important Note: `.mem/issues.lock` should be gitignored since it's transient process-level state.

### Write Ordering and Crash Safety

Every mutation follows this sequence under the lock:

1. **Acquire lock** — `fs.open('.mem/issues.lock', 'wx')` with PID + timestamp
2. **Snapshot pre-write state** — copy `issues.jsonl` to `.mem/snapshots/issues.rev{N}.jsonl`
3. **Write new `issues.jsonl`** — write to a temp file, then atomic `rename(2)` into place
4. **Update `meta.json`** — bump rev to N+1, write new checksum of `issues.jsonl`
5. **Prune old snapshots** — keep last N (e.g., 30), delete older ones
6. **Release lock** — delete `.mem/issues.lock`

The ordering is intentional: the file write (step 3) happens before the meta update (step 4). If a crash occurs between them, the file has advanced but meta is behind — detectable and fixable. The reverse (meta ahead of file) would reference a state that doesn't exist, which is harder to recover from.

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

For optimistic concurrency control...
- A rev number and content hash will be tracked for the entire file, stored in `.mem/meta.json`, which should be gitignored
- However, behind the scenes, OCC will be applied at the issue level
- Every CLI response that returns issue data, whether a read or a write, will include a rev number provided that concurrent_mode is true
- Every CLI command that mutates data will require a `--rev` flag to be provided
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
- Similarly, if 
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

On every operation, `mem` computes the hash of the current `issues.jsonl` and compares it against `meta.json`'s `issues_hash`. If they match, the rev and snapshots are trustworthy. If they don't, the file has changed out-of-band — `mem` purges all snapshots, snapshots the current state, and resets the rev. Agents are required to fetch fresh state before their next write.

This mechanism is necessary because `meta.json` and `snapshots/` are gitignored and therefore persist across git branch switches. Without content hashing, a branch switch silently decouples the OCC state from the actual file content:

- Rev numbers from different branches collide (both branches independently reach "rev 5"), causing snapshots from one branch to overwrite snapshots from another.
- OCC diffs would compare the current file against a snapshot from an unrelated branch, producing nonsensical conflict decisions.

Content hashing detects this incoherence and resets before any damage is done. It is mechanism-based rather than policy-based — it doesn't need to know *why* the file changed (branch switch, `git stash pop`, manual edit, rebase), only *that* it changed.

#### Why Not Commit `meta.json`?

Committing `meta.json` was considered. It would allow git to restore the correct rev when switching branches, preserving OCC continuity. However, it was rejected for three reasons:

1. **Merge conflicts.** The entire JSONL storage format is designed for merge-friendliness. `meta.json` with its rev counter would conflict on every merge where both branches made writes. The conflicts are trivially resolvable, but they contradict the design philosophy and add friction to every merge.
2. **Commit hygiene burden.** Developers would need to stage `meta.json` alongside `issues.jsonl` on every commit. Forgetting causes the committed `meta.json` to fall out of sync — the content hash catches this, but it means unnecessary resets from a subtle footgun.
3. **The cost of gitignoring is minimal.** A branch switch triggers a hash mismatch and an OCC reset. Agents must re-read state before their next write — but they should do this after a branch switch anyway, since the issues are different. The only loss is stale-rev diffing capability until snapshots rebuild over a few writes, which is the same graceful degradation as any "snapshots unavailable" scenario.

#### Bootstrapping

On a fresh clone (or after `mem init`), `meta.json` does not exist. On the first operation that reads or writes `issues.jsonl`, `mem` detects the missing `meta.json`, creates it with `rev: 1` and the hash of the current `issues.jsonl`, and snapshots the current state. From that point forward, OCC operates normally. This is the same code path as a hash mismatch reset — missing `meta.json` is treated as "unknown state, initialize from scratch."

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
