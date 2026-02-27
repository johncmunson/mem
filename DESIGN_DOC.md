# mem — Design Document

A structured, persistent memory system for task management that lives alongside the codebase. Designed for AI coding agents, auditable by humans.

> Note: "agent" here refers to any LLM that is equipped with a bash tool and has access to the mem CLI. Issuing commands, along with interpreting their responses, is not part of a deterministic workflow. Rather, it is part of an agentic process that is subject to the whims of the LLM.

---

## Table of Contents

- [Philosophy](#philosophy)
- [Storage](#storage)
- [Schema](#schema)
- [ID Format](#id-format)
- [Issue Hierarchy](#issue-hierarchy)
- [Relationships](#relationships)
- [CLI](#cli)
- [Commands](#commands)
  - [System Commands](#system-commands)
  - [Issue Lifecycle](#issue-lifecycle)
  - [Field Mutations](#field-mutations)
  - [Relationship Management](#relationship-management)
  - [Labels](#labels)
  - [Acceptance Criteria](#acceptance-criteria)
  - [Notes](#notes)
  - [Querying & Analysis](#querying--analysis)
- [Invariants](#invariants)
- [Distribution](#distribution)
- [Open Questions](#open-questions)
- [Future Considerations](#future-considerations)

---

## Philosophy

- **Agent-primary, human-auditable.** Agents do the heavy lifting — creating, updating, and querying issues via the CLI. Humans can inspect, override, and audit at any time.
- **Agents interact via CLI only.** No direct file manipulation; all reads and writes go through `mem` commands.
- **Simple and flat.** No explicit concepts like "epics," "projects," or "milestones." Hierarchy emerges naturally from parent-child relationships if the agent or user wants it.
- **Git is the audit log.** The on-disk file represents current truth. History, accountability, and recoverability are provided by git.

## Storage

### Format

A single [JSONL](https://jsonlines.org/) file: `.mem/issues.jsonl`

One issue per line. Each line is a complete, self-contained JSON object representing the current state of an issue.

### Why JSONL

- **Lightweight and portable.** A single text file with no runtime dependencies.
- **Merge-conflict friendly.** Git's line-based merge handles JSONL naturally. Append-only operations (new issues) almost never conflict. Edits to different issues (different lines) merge cleanly.
- **Loved by both agents and humans.** JSON is a universal data format that is easy to read and write for both humans and machines.
- **SQLite was considered and rejected.** SQLite has real advantages (indexing, querying, ACID), but these don't matter at the scale of a project issue tracker for small to medium-sized projects. The dealbreaker: SQLite is a binary format, so git treats the entire file as opaque. Two branches that each add an issue produce an unresolvable conflict without custom tooling.

### Mutation Strategy

- **In-place updates.** When an issue is mutated, its line in the JSONL file is replaced.
  - Persisted state equals view state — no event replay needed.
  - Simpler to implement
  - Reading is trivial, no parsing required
  - Diffs are easier to read and resolve
  - No replay/compaction machinery necessary
- **Hard deletes allowed.** Removing a line from the file permanently deletes the issue.
  - Git history preserves the deleted issue if recovery is needed
  - Provides a mechanism for taming context explosion when issues are made in error or are truly no longer relevant
  - Obviates the need for a "soft delete" state

### Location

The `.mem/` directory lives at the project root as a dotfile, committed to git.

```
.mem/
├── issues.jsonl
└── config.json       # If needed (TBD)
```

## Schema

```ts
type ArrayItem<T> = { id: string, value: T };

type Issue = {
  id: string;                      // Hash ID, fixed 8-char hex with prefix, e.g. "mem-a1b2c3d4"
  title: string;                   // Required, max 300 chars
  description?: string;            // Optional, max 2500 chars
  status: "open" | "in_progress" | "closed";
  priority: number;                // 0-4 (0=critical, 4=low)
  acceptance_criteria?: ArrayItem<string>[];  // Max 15 entries, max 300 chars each
  labels?: ArrayItem<string>[];               // Max 10 entries, deduped and sorted canonically on write
  notes?: ArrayItem<string>[];                // Max 30 entries, max 500 chars each
  parent_id?: string;              // Optional, ID of parent issue
  blocked_by?: string[];           // IDs of blocking issues
  related_to?: string[];           // IDs for loose one-way or bidirectional relationships
  created_at: string;              // RFC 3339 timestamp
  updated_at?: string;             // RFC 3339; absent at creation, required after first mutation
  closed_at?: string;              // RFC 3339; present only when status === "closed"
};
```

## ID Format

IDs use the format `mem-XXXXXXXX` where `XXXXXXXX` is 8 hex characters derived from a UUID or content hash.

- The `mem-` prefix makes IDs instantly recognizable when they appear in commit messages, branch names, or code comments. Without it, a bare `a1b2c3d4` is ambiguous — it could be a git SHA, a hex constant, or anything else.
- The prefix provides a namespace if the system ever coexists with other ID schemes.

## Issue Hierarchy

Issues support a single optional `parent_id`, which allows a tree hierarchy to emerge naturally. This supports concepts like "epics" without explicitly modeling them.

- **Maximum depth: 3.** Hardcoded for now; could be made configurable in the future.
- A "root" issue has no `parent_id`. A child issue references exactly one parent.

## Relationships

Three kinds of relationships exist between issues:

| Field        | Semantics                                                          |
|--------------|--------------------------------------------------------------------|
| `parent_id`  | Structural hierarchy (parent-child)                                |
| `blocked_by` | Dependency — this issue cannot proceed until blockers are resolved |
| `related_to` | Loose, informational — one-way or bidirectional                    |

**Mutual exclusivity invariant:** A given issue ID may appear in at most one relational field for any single issue. If `parent_id === "mem-a1b2c3d4"`, then `"mem-a1b2c3d4"` must not also appear in `blocked_by` or `related_to` for that same issue.

## CLI

### Invocation

```
mem <command> [options] [arguments]
```

Subcommand style (e.g., `mem create`, `mem list`, `mem label add`). This leaves room for non-issue commands like `mem init`, `mem prime`, `mem doctor`.

### Agent Interaction

Agents interact exclusively through the CLI. They invoke `mem` commands the same way a human would. No direct file manipulation.

---

## Commands

### System Commands

#### `mem init`

Initializes `.mem/issues.jsonl` and `.mem/config.json`. Also creates `.mem/.gitignore` with entries for operational files used by concurrent mode (see below).

> **Open:** Behavior when `.mem/` already exists is undecided. See [Open Questions](#open-questions).

##### `.mem/.gitignore`

`mem init` preemptively creates `.mem/.gitignore` regardless of whether `config.json` exists or whether `concurrent_mode` is enabled. The entries don't cause harm when concurrent mode is off, and having them in place avoids accidental commits if concurrent mode is enabled later.

```gitignore
# Operational state for concurrent mode (pessimistic file locking).
# Transient process-level lock file — not meaningful across machines or restarts.
issues.lock

# Operational state for concurrent mode (optimistic concurrency control).
# Tracks the current revision number and content hash for OCC.
# Local to each clone — rev numbers are not portable across machines.
meta.json

# Operational state for concurrent mode (optimistic concurrency control).
# Point-in-time snapshots of issues.jsonl used for OCC diffing.
# Local to each clone — snapshots are not portable across machines.
snapshots/
```

#### `mem prime`

Outputs a prompt intended for agent consumption. Can be placed somewhere the agent has access to, such as `AGENTS.md`. Contains instructions, guidance, and common workflows for interacting with mem. Should probably return a prompt that is tailored to the specific `mem` config that is being used (e.g. `concurrent_mode` is true or false).

#### `mem doctor`

Performs validations and integrity checks on the JSONL database.

> **Open:** The specific set of validations is undecided. See [Open Questions](#open-questions).

### Issue Lifecycle

#### `mem create`

Create a new issue.

##### Usage Examples

- `mem create --json '{ "title": "..." }'`
- `mem create --title "..."`
- `mem create --json < issue.json`

> Note: Flags are supported for all relevant fields, such as `title`, `description`, `status`, `priority`, etc. If a flag/field is not provided, a default value will be used (e.g. `undefined` for description, `4` for priority, etc.). Using the `--json` flag together with a flag like `--title` will result in an error.

##### Response format

**Success (stdout, exit 0):**

```json
{
  "data": {
    "id": "mem-a1b2c3d4"
  }
}
```

The response confirms creation and provides the generated ID — the one piece of information the caller doesn't already have. The agent authored the title, description, notes, etc., so echoing them back would duplicate content already present in the context window. If the full issue is ever needed, `mem show` is available.

**Error (stderr, exit non-zero):**

```json
{
  "error": "VALIDATION_ERROR",
  "message": "Title exceeds maximum length of 300 characters"
}
```

`error` is a machine-readable string for programmatic matching; `message` is a human-readable explanation. The error object may carry additional keys specific to the error code.

Error codes applicable to `mem create`:

| Code                   | Trigger                                                                      |
|------------------------|------------------------------------------------------------------------------|
| `VALIDATION_ERROR`     | A field value fails schema constraints (too long, out of range, wrong type)  |
| `REFERENCE_NOT_FOUND`  | `parent_id` references a nonexistent issue                                   |
| `DEPTH_EXCEEDED`       | Creating this child would exceed the max hierarchy depth of 3                |
| `INPUT_ERROR`          | Malformed JSON via `--json`, or `--json` combined with individual field flags |
| `NOT_INITIALIZED`      | `.mem/` directory not found; run `mem init` first                            |
| `DUPLICATE_TITLE`      | A sibling issue, <id>, already exists with the same title                    |

#### `mem list`

List issues, with support for filtering, sorting, limiting, and controlling output detail.

##### Flags

**Filtering:**

| Flag                    | Description                                                              |
|-------------------------|--------------------------------------------------------------------------|
| `--status <value>`      | Filter by status (`open`, `in_progress`, `closed`)                       |
| `--priority <value>`    | Filter by priority (`0`–`4`)                                             |
| `--label <label>`       | Filter to issues carrying this label                                     |
| `--root`                | Filter to root issues only (no `parent_id`)                              |
| `--leaf`                | Filter to leaf issues only (no children, mutually exclusive with --root) |

Multiple filters may be combined in a single invocation; they are ANDed together. Repeating the same flag (e.g. `--label bug --label ux`) is allowed where it makes sense and ORs within that flag. `--parent` and `--root` are mutually exclusive.

**Sorting:**

| Flag              | Description                                                                 |
|-------------------|-----------------------------------------------------------------------------|
| `--sort <field>`  | Sort by field: `created_at`, `updated_at`, `priority`, `status`, `title`    |
| `--asc`           | Sort ascending                                                              |
| `--desc`          | Sort descending                                                             |

Default sort is `created_at` descending (newest first). `--asc` and `--desc` are mutually exclusive; if neither is provided, the direction falls back to the default for the chosen sort field: `priority` defaults ascending (critical first), all others default descending.

**Limiting:**

| Flag           | Description                    |
|----------------|--------------------------------|
| `--limit <n>`  | Return at most `n` results     |

No default limit — all matching issues are returned unless `--limit` is specified.

**Output level:**

| Flag          | Fields included                                          |
|---------------|----------------------------------------------------------|
| *(none)*      | `id`, `title`, `description`                             |
| `--compact`   | `id`, `title`                                            |
| `--verbose`   | `id`, `title`, `description`, `notes`, `acceptance_criteria` |

`--compact` and `--verbose` are mutually exclusive.

##### Usage Examples

- `mem list`
- `mem list --status open --sort priority`
- `mem list --label bug --label ux --limit 10 --compact`
- `mem list --root --verbose`

##### Response Format

**Success (stdout, exit 0):**

Default output level:

```json
{
  "data": [
    {
      "id": "mem-a1b2c3d4",
      "title": "Implement auth middleware",
      "description": "Add JWT validation to all protected routes"
    },
    {
      "id": "mem-e5f6a7b8",
      "title": "Fix login redirect loop",
      "description": null
    }
  ]
}
```

When no issues match the filters, `data` is an empty array:

```json
{
  "data": []
}
```

**Error (stderr, exit non-zero):**

```json
{
  "error": "VALIDATION_ERROR",
  "message": "Invalid status value: 'pending'. Must be one of: open, in_progress, closed"
}
```

Error codes applicable to `mem list`:

| Code                  | Trigger                                                                     |
|-----------------------|-----------------------------------------------------------------------------|
| `VALIDATION_ERROR`    | Invalid flag value (bad status, priority out of range, non-positive limit)  |
| `REFERENCE_NOT_FOUND` | `--parent` references a nonexistent issue                                   |
| `INPUT_ERROR`         | Mutually exclusive flags combined (`--compact` + `--verbose`, `--leaf` + `--root`, `--asc` + `--desc`) |
| `NOT_INITIALIZED`     | `.mem/` directory not found; run `mem init` first                           |

#### `mem show <id>`

Show the complete state of a single issue, including all schema fields. Optionally include related issues for additional context.

##### Flags

**Related issues:**

| Flag           | Description                                                            |
|----------------|------------------------------------------------------------------------|
| `--children`   | Include direct children of this issue                                  |
| `--parent`     | Include the parent issue                                               |
| `--siblings`   | Include sibling issues (other issues sharing the same parent)          |
| `--blockers`   | Include issues that block this issue (`blocked_by` references)         |
| `--blocking`   | Include issues that this issue blocks (reverse `blocked_by` lookup)    |
| `--relations`  | Include loosely related issues (`related_to` references)               |

Multiple flags may be combined in a single invocation. When no relationship flags are provided, only the target issue is returned. Each flag adds a corresponding key to the response — the key is absent when the flag is not provided.

Related issues use a summary representation (`id`, `title`, `status`, `priority`) rather than full issue objects. This keeps the response compact while giving the caller enough context to decide whether to `mem show` a related issue for more detail.

##### Usage Examples

- `mem show mem-a1b2c3d4`
- `mem show mem-a1b2c3d4 --children`
- `mem show mem-a1b2c3d4 --parent --siblings`
- `mem show mem-a1b2c3d4 --blockers --blocking`
- `mem show mem-a1b2c3d4 --children --parent --blockers --blocking --siblings --relations`

##### Response Format

**Success (stdout, exit 0):**

Without relationship flags — `data` is the full issue object:

```json
{
  "data": {
    "id": "mem-a1b2c3d4",
    "title": "Implement auth middleware",
    "description": "Add JWT validation to all protected routes",
    "status": "in_progress",
    "priority": 2,
    "acceptance_criteria": [
      { "id": "ac-1a2b", "value": "All /api/* routes require a valid JWT" },
      { "id": "ac-3c4d", "value": "Expired tokens return 401" }
    ],
    "labels": [
      { "id": "lb-5e6f", "value": "backend" },
      { "id": "lb-7a8b", "value": "security" }
    ],
    "notes": [
      { "id": "nt-9c0d", "value": "Consider using jose library for JWT handling" }
    ],
    "parent_id": "mem-f1e2d3c4",
    "blocked_by": ["mem-b5a6c7d8"],
    "related_to": ["mem-e9f0a1b2"],
    "created_at": "2026-02-20T14:30:00Z",
    "updated_at": "2026-02-25T09:15:00Z"
  }
}
```

With relationship flags (e.g., `--children --blockers`) — corresponding keys are added to `data` alongside the issue's own fields:

```json
{
  "data": {
    "id": "mem-a1b2c3d4",
    "title": "Implement auth middleware",
    "...": "...all other issue fields...",
    "children": [
      { /** all issue fields */ },
      { /** all issue fields */ }
    ],
    "blockers": [
      { /** all issue fields */ }
    ]
  }
}
```

`parent` is a single object (or `null` if the issue has no parent). All other relationship keys are arrays (empty if no matching issues exist). `siblings` returns an empty array for root issues — the concept only applies to issues that share a common parent.

**Error (stderr, exit non-zero):**

```json
{
  "error": "REFERENCE_NOT_FOUND",
  "message": "No issue found with ID 'mem-a1b2c3d4'"
}
```

Error codes applicable to `mem show`:

| Code                  | Trigger                                            |
|-----------------------|----------------------------------------------------|
| `VALIDATION_ERROR`    | Malformed issue ID (doesn't match `mem-XXXXXXXX`)  |
| `REFERENCE_NOT_FOUND` | No issue exists with the given ID                  |
| `NOT_INITIALIZED`     | `.mem/` directory not found; run `mem init` first  |

#### `mem start <id>`

Start an issue. Sets `status` to `"in_progress"` and updates `updated_at`.

- If the issue is already `"in_progress"`, the command is rejected.
- If the issue is `"closed"`, the command is rejected — use `mem reopen` first.
- If the issue has open blockers, the `--force` flag must be provided. Without it, reject with a helpful error message listing the open blockers.

##### Flags

| Flag          | Description                                       |
|---------------|---------------------------------------------------|
| `--force`     | Allow starting an issue that has open blockers.   |

##### Usage Examples

- `mem start mem-a1b2c3d4`
- `mem start mem-a1b2c3d4 --force`

##### Response Format

**Success (stdout, exit 0):**

```json
{
  "data": {
    "id": "mem-a1b2c3d4"
  }
}
```

**Error (stderr, exit non-zero):**

```json
{
  "error": "OPEN_BLOCKERS",
  "message": "Issue mem-a1b2c3d4 has 2 open blockers. Use --force to start anyway.",
  "blockers": ["mem-b5a6c7d8", "mem-c9d0e1f2"]
}
```

Error codes applicable to `mem start`:

| Code                   | Trigger                                                                     |
|------------------------|-----------------------------------------------------------------------------|
| `VALIDATION_ERROR`     | Malformed issue ID (doesn't match `mem-XXXXXXXX`)                           |
| `REFERENCE_NOT_FOUND`  | No issue exists with the given ID                                           |
| `ALREADY_IN_PROGRESS`  | Issue is already in `"in_progress"` status                                  |
| `ALREADY_CLOSED`       | Issue is in `"closed"` status; use `mem reopen` first                       |
| `OPEN_BLOCKERS`        | Issue has open blockers and `--force` was not provided                      |
| `NOT_INITIALIZED`      | `.mem/` directory not found; run `mem init` first                           |

#### `mem close <id>`

Close an issue. Sets `status` to `"closed"`, sets `closed_at` to the current timestamp, and updates `updated_at`.

- If the issue is already closed, the command is rejected.
- If the issue has open children or open blockers, the `--force` flag must be provided. Without it, reject with a helpful error message listing the open children and/or blockers.
- To close the issue **and** all open children/descendants, include both `--force` and `--cascade`. During a cascade close, every open descendant has its status set to `"closed"` and a note appended: `"Parent/ancestor issue <issue-id> closed using --cascade"` (where `<issue-id>` is the ID of the issue that was explicitly closed, not the descendant's immediate parent). This note is the marker that `mem reopen --cascade` uses to identify which descendants to reopen.
- `--cascade` without `--force` is an error.

##### Flags

| Flag          | Description                                                                                 |
|---------------|---------------------------------------------------------------------------------------------|
| `--force`     | Allow closing an issue that has open children. Without `--cascade`, children are left open. |
| `--cascade`   | Close all open children and descendants. Must be combined with `--force`.                   |

##### Usage Examples

- `mem close mem-a1b2c3d4`
- `mem close mem-a1b2c3d4 --force`
- `mem close mem-a1b2c3d4 --force --cascade`

##### Response Format

**Success (stdout, exit 0):**

Without `--cascade`:

```json
{
  "data": {
    "id": "mem-a1b2c3d4"
  }
}
```

With `--cascade`:

```json
{
  "data": {
    "id": "mem-a1b2c3d4",
    "cascade_closed": ["mem-b5a6c7d8", "mem-c9d0e1f2"]
  }
}
```

`cascade_closed` lists the IDs of all descendants whose status was changed to `"closed"`. Descendants that were already closed are excluded. If `--cascade` is provided but the issue has no open descendants, `cascade_closed` is an empty array.

**Error (stderr, exit non-zero):**

```json
{
  "error": "OPEN_CHILDREN",
  "message": "Issue mem-a1b2c3d4 has 3 open children. Use --force to close anyway, or --force --cascade to close this issue and all descendants.",
  "children": ["mem-e5f6a7b8", "mem-c9d0e1f2", "mem-d3e4f5a6"]
}
```

Error codes applicable to `mem close`:

| Code                  | Trigger                                                                     |
|-----------------------|-----------------------------------------------------------------------------|
| `VALIDATION_ERROR`    | Malformed issue ID (doesn't match `mem-XXXXXXXX`)                           |
| `REFERENCE_NOT_FOUND` | No issue exists with the given ID                                           |
| `ALREADY_CLOSED`      | Issue is already in `"closed"` status                                       |
| `OPEN_CHILDREN`       | Issue has open children and `--force` was not provided                      |
| `OPEN_BLOCKERS`       | Issue has open blockers and `--force` was not provided                      |
| `INPUT_ERROR`         | `--cascade` provided without `--force`                                      |
| `NOT_INITIALIZED`     | `.mem/` directory not found; run `mem init` first                           |

#### `mem reopen <id>`

Reopen a closed issue.

- To also reopen children that were closed during a previous cascade operation, use `--cascade`. This searches for children/descendants containing the cascade-close note and reopens them.

#### `mem delete <id>`

Hard delete an issue.

- Accepts multiple IDs in a single invocation.
- If an issue has children, the operation is rejected and an error is returned.
- `--force` — Delete the issue and transparently unlink its children (children become root issues).
- `--force --cascade` — Delete the issue and its entire descendant tree.
- Regardless of whether of not `--force` is neeeded, transparently unlink all other issues that reference the deleted issue using either `blocked_by` or `related_to`. Recursively apply this same logic to all children of the deleted issue.

### Field Mutations

These commands are sugar over direct field updates. They enforce the same invariants as any other mutation path.

> **Note:** There is no general-purpose `update` command. The sugar commands below cover the needed use cases. The `update` command was considered (using JSON Patch or JSON Merge Patch) but was dropped because these sugar commands cover ~95% of use cases with a simpler, less error-prone interface.

#### `mem set title <id> <title>`

Set or rename the title of an issue.

#### `mem set description <id> <description>`

Set or change the description of an issue.

#### `mem set status <id> <status>`

Update the status of an issue. Must enforce the same invariants as `close` and `reopen` (e.g., checking for open children when closing).

#### `mem set priority <id> <priority>`

Update the priority of an issue.

#### `mem move <id> <new-parent-id>`

Move an issue to a different parent. Must enforce the max depth invariant.

### Relationship Management

#### `mem dep add <id> <blocker-id>`

Add a blocking dependency to an issue.

#### `mem dep remove <id> <blocker-id>`

Remove a blocking dependency from an issue.

#### `mem link <id> <related-id>`

Add a generic relation between two issues. Supports flags for one-way and bidirectional relationships.

#### `mem unlink <id> <related-id>`

Remove a generic relation between two issues.

### Labels

#### `mem label add <id> <label>`

Add a label to an issue. Labels are deduped and sorted canonically on write.

#### `mem label remove <id> <label>`

Remove a label from an issue.

#### `mem label list-all`

List all labels in use across all issues. May include basic stats about label usage.

### Acceptance Criteria

#### `mem ac add <id> <text>`

Add an acceptance criterion to an issue.

#### `mem ac remove <id> <partial-string>`

Remove an acceptance criterion. Does not use an array index. Instead, takes a partial string that is matched against the beginning of existing acceptance criteria. Removes the first match.

#### `mem ac update <id> <partial-string> <new-text>`

Update an acceptance criterion. Uses the same prefix-matching strategy as `ac remove` to identify the target entry, then replaces it with the new text.

### Notes

#### `mem note add <id> <text>`

Add a note to an issue.

#### `mem note remove <id> <partial-string>`

Remove a note. Uses the same prefix-matching strategy as `ac remove`.

#### `mem note update <id> <partial-string> <new-text>`

Update a note. Uses the same prefix-matching strategy as `ac update`.

### Querying & Analysis

#### `mem ready`

Output all issues that are ready to be worked on.

> **Open:** The ready algorithm is undecided. See [Open Questions](#open-questions).

#### `mem blocked`

Output all issues that are currently blocked.

> **Open:** The blocked algorithm is undecided. See [Open Questions](#open-questions).

#### `mem stats`

Output aggregate statistics about the issues list.

#### `mem search`

Search through the issues list. Should support flags such as `--limit`.

> **Open:** The search implementation details are undecided. See [Open Questions](#open-questions).

#### `mem count`

Output the number of issues that meet certain criteria.

#### `mem possible-dupes`

Use Jaccard similarity as a first pass at identifying potential duplicate issues. Output the list. The coding agent can then decide for itself whether any are actual duplicates and close or delete them accordingly.

> **Open:** The specific similarity implementation details are undecided.

---

## Invariants

The following invariants must be enforced regardless of which command is used. Sugar commands (e.g., `close`) and their underlying equivalents (e.g., `set status closed`) must go through the same validation paths.

1. **Relational mutual exclusivity.** A given issue ID may appear in at most one relational field (`parent_id`, `blocked_by`, or `related_to`) for any single issue.
2. **Max hierarchy depth of 3.** No parent chain may exceed three levels.
3. **Closed-field co-occurrence.** `closed_at` is present only when `status === "closed"`.
4. **Label canonicalization.** Labels are deduped and sorted on every write.
5. **Updated timestamp.** `updated_at` is absent at creation and required after any mutation.
6. **Child-aware closing.** An issue with open children cannot be closed without `--force`.
7. **Issue Schema Enforcement.** All issues must adhere to the schema defined in the `Issue` type.

---

## Distribution

- **Language/Runtime:** TypeScript, targeting Node.js.
- **Bundler:** [tsdown](https://github.com/nicepkg/tsdown) to produce a bundled output.
- **Package:** Distributed as an npm package (e.g., `npm install -g mem-cli` or `npx mem-cli`).
- **Future consideration:** Switch to Bun for distribution as a single executable binary.

---

## Open Questions

The following items have been explicitly identified as needing further design work.

### `ready` Algorithm

How should `mem ready` determine that an issue is workable? Candidates discussed but not decided:

- Simple: `status === "open"` and all `blocked_by` entries are closed.
- Leaf-first: Also exclude parent issues that have open children (the children are the actual work).
- Ancestor check: Also verify no ancestor in the parent chain is itself blocked.

### `blocked` Algorithm

How should `mem blocked` work? Related sub-questions:

- Can there be transitive blocking scenarios?
- How does the parent-child graph interact with the blocking dependency graph?

### Closing Issues with Open Blockers

Should an issue with open blockers be allowed to close? This could lead to inconsistencies where a closed issue appears to depend on still-open blockers.

Options raised:
- Require a `--force` flag to close an issue with open blockers.
- Allow closing freely, but disallow transitioning from `open` to `in_progress` if blockers are open.

### `mem init` — Behavior When `.mem/` Already Exists

Undecided. Options discussed:
- No-op with a message (exit 0).
- Error out (exit non-zero).
- Idempotent merge — create missing files, leave existing files untouched.

### `mem doctor` — Validation Suite

Undecided. Candidates discussed:
- Schema validation (every line matches the Issue type).
- Referential integrity (all referenced IDs exist).
- Depth check (no parent chain exceeds max depth).
- Duplicate ID detection.
- Invariant checks (e.g., `closed_at` ↔ `status` co-occurrence, relational mutual exclusivity).
- Orphan detection (children whose parents were hard-deleted).
- Cycle detection (circular parent chains or blocking loops).

### Output Style

TODO

### Search Implementation

How `mem search` should work, what fields it searches, and what matching strategy it uses.

### Config File

Whether `.mem/config.json` is needed and what it would contain.
