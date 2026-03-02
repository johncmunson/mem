# jq Integration with mem

`mem` stores issues as JSONL and emits JSON from its CLI. This makes [`jq`](https://jqlang.github.io/jq/) a natural companion — both as a standalone tool piped alongside `mem`, and as a potential integration point within `mem` itself.

This document explores use cases across that spectrum, from zero-effort complementary usage to deeper integration ideas.

---

## Complementary: Piping `mem` output through `jq`

If `mem list` and `mem show` emit JSON, `jq` becomes the ad-hoc query layer for anything `mem` doesn't have a dedicated command for.

### Custom cross-cutting queries

Queries that don't justify a dedicated `mem` subcommand but are still useful:

```bash
# Priority matrix: group open issues by priority, show counts
mem list --json --status open | jq 'group_by(.priority) | map({priority: .[0].priority, count: length})'

# Find issues with the most blockers (triage bottlenecks)
mem list --json | jq '[.[] | select(.blocked_by) | {id, title, blocker_count: (.blocked_by | length)}] | sort_by(-.blocker_count)'

# All labels used on critical/high priority issues only
mem list --json | jq '[.[] | select(.priority <= 1) | .labels[]?.value] | unique'
```

### Field extraction for shell scripting and batch operations

```bash
# Close all issues with a specific label
mem list --json --label stale | jq -r '.[].id' | xargs -I{} mem close {}

# Batch re-prioritize: set all open P4 issues to P3
mem list --json --status open | jq -r '.[] | select(.priority == 4) | .id' | xargs -I{} mem set priority {} 3
```

This is a powerful pattern. It means `mem` doesn't need to anticipate every filtering or batch-operation scenario — `jq` fills the gaps for free.

## Complementary: Direct JSONL file queries

The `mem` philosophy states that agents should interact via the CLI, but humans may want to bypass it for read-only inspection. JSONL is `jq`'s native format — no `--slurp` needed for line-by-line processing:

```bash
# Quick triage: show all critical open issues with their acceptance criteria count
jq 'select(.status == "open" and .priority == 0) | {id, title, ac_count: (.acceptance_criteria // [] | length)}' .mem/issues.jsonl

# Dependency graph edges (for feeding into graphviz or mermaid)
jq '{from: .id, blocked_by: (.blocked_by // []), parent: .parent_id} | select(.blocked_by != [] or .parent != null)' .mem/issues.jsonl

# Staleness report: issues not updated in 7+ days
jq --arg cutoff "$(date -d '7 days ago' -Iseconds)" 'select((.updated_at // .created_at) < $cutoff and .status != "closed")' .mem/issues.jsonl
```

This doesn't violate the agent-primary philosophy — it's the human-auditable escape hatch working exactly as intended.

## Complementary: Analytics and reporting

Since `mem` stores timestamps, `jq` can compute time-based analytics that would be overkill to build into the CLI:

```bash
# Average time-to-close (in hours) for closed issues
jq -s '[.[] | select(.closed_at) | (((.closed_at | fromdateiso8601) - (.created_at | fromdateiso8601)) / 3600)] | add / length' .mem/issues.jsonl

# Issue velocity: count of issues created per day
jq -s 'group_by(.created_at[:10]) | map({date: .[0].created_at[:10], created: length})' .mem/issues.jsonl
```

---

## Integration idea: `--jq` flag

Rather than forcing users to pipe, `mem` could accept an inline `jq` expression on commands that emit JSON:

```bash
mem list --status open --jq 'select(.priority <= 1) | {id, title}'
```

This is a pattern tools like `gh` (GitHub CLI) and `aws-cli` already use with `--jq` or `--query`. Since `mem` is already emitting JSON, the implementation cost is low — either pipe through a `jq` child process or use a JS jq library. The benefit is reducing shell noise for common patterns.

## Integration idea: `mem query`

A step further — a dedicated subcommand that runs a `jq` expression against the full issue set:

```bash
# Fully custom query with jq's full power
mem query '.[] | select(.labels[]?.value == "bug" and .status == "open") | {id, title, priority}'

# Aggregation
mem query '[.[] | select(.status == "closed")] | length'
```

This could neatly address the "Search Implementation" open question from the design doc. Instead of designing a custom query language, `jq` _is_ the query language — already well-documented, widely known, and capable of handling every edge case. A simpler `mem search` command could still exist for basic text search, while `mem query` covers arbitrary structured queries.

## Integration idea: Validation via `jq`

`jq` can validate schema invariants directly against the JSONL file:

```bash
# Find issues where closed_at exists but status != "closed" (invariant violation)
jq 'select(.closed_at != null and .status != "closed")' .mem/issues.jsonl

# Find duplicate IDs
jq -s 'group_by(.id) | map(select(length > 1)) | .[0]' .mem/issues.jsonl
```

This could inform how `mem doctor` is partially implemented — shell out to `jq` for certain checks rather than writing all validation logic in TypeScript.

---

## Summary

| Approach                               | Effort                              | Value                                              |
| -------------------------------------- | ----------------------------------- | -------------------------------------------------- |
| Pipe `mem` JSON output into `jq`       | Zero — just document it             | High — covers most ad-hoc query needs              |
| Direct `jq` on `.mem/issues.jsonl`     | Zero — inherent to the JSONL choice | Medium — human power-user escape hatch             |
| `--jq` flag on `mem list` / `mem show` | Low                                 | Medium-high — convenience, follows `gh` precedent  |
| `mem query <jq-expr>` subcommand       | Medium                              | High — eliminates need for a custom query language |
| `mem doctor` using `jq` internally     | Low-medium                          | Medium — simplifies validation implementation      |

By choosing JSONL and JSON output, `mem` has already made `jq` a first-class companion whether intentionally or not. The question is whether to lean into it explicitly (document it, add `--jq`, add `mem query`) or let it be an emergent capability users discover on their own. Leaning in is likely the right call — it's consistent with the "simple and flat" philosophy and avoids reinventing a query language.
