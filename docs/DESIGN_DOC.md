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
  id: string;                      // Hash ID, fixed 8-char hex with prefix, e.g. "m-a1b2c3d4"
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

Issue IDs use the format `m-XXXXXXXX` where `XXXXXXXX` is 8 hex characters derived from a UUID or content hash.

- The `m-` prefix makes IDs instantly recognizable when they appear in commit messages, branch names, or code comments. Without it, a bare `a1b2c3d4` is ambiguous — it could be a git SHA, a hex constant, or anything else.
- The prefix provides a namespace if the system ever coexists with other ID schemes.

Array item IDs use a shorter format with a type-specific prefix and 4 hex characters:

| Type                | Format      | Example     |
|---------------------|-------------|-------------|
| Labels              | `lb-XXXX`   | `lb-5e6f`   |
| Acceptance criteria | `ac-XXXX`   | `ac-1a2b`   |
| Notes               | `nt-XXXX`   | `nt-9c0d`   |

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

**Mutual exclusivity invariant:** A given issue ID may appear in at most one relational field for any single issue. If `parent_id === "m-a1b2c3d4"`, then `"m-a1b2c3d4"` must not also appear in `blocked_by` or `related_to` for that same issue.

## CLI

### Invocation

```
mem <command> [options] [arguments]
```

Subcommand style (e.g., `mem create`, `mem list`, `mem add label`). This leaves room for non-issue commands like `mem init`, `mem prime`, `mem doctor`.

### Agent Interaction

Agents interact exclusively through the CLI. They invoke `mem` commands the same way a human would. No direct file manipulation.

---

## Commands

### System Commands

#### `mem init`

Initializes `.mem/issues.jsonl` and `.mem/config.json`. Also creates `.mem/.gitignore` with entries for operational files used by concurrent mode (see below).

**Idempotent merge.** If `.mem/` already exists, `mem init` creates any missing files and leaves existing files untouched. Always exits 0. This makes the command safe to run repeatedly — useful in setup scripts, onboarding docs, and CI pipelines without requiring callers to check whether initialization has already occurred.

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
    "id": "m-a1b2c3d4"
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
      "id": "m-a1b2c3d4",
      "title": "Implement auth middleware",
      "description": "Add JWT validation to all protected routes"
    },
    {
      "id": "m-e5f6a7b8",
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

- `mem show m-a1b2c3d4`
- `mem show m-a1b2c3d4 --children`
- `mem show m-a1b2c3d4 --parent --siblings`
- `mem show m-a1b2c3d4 --blockers --blocking`
- `mem show m-a1b2c3d4 --children --parent --blockers --blocking --siblings --relations`

##### Response Format

**Success (stdout, exit 0):**

Without relationship flags — `data` is the full issue object:

```json
{
  "data": {
    "id": "m-a1b2c3d4",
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
    "parent_id": "m-f1e2d3c4",
    "blocked_by": ["m-b5a6c7d8"],
    "related_to": ["m-e9f0a1b2"],
    "created_at": "2026-02-20T14:30:00Z",
    "updated_at": "2026-02-25T09:15:00Z"
  }
}
```

With relationship flags (e.g., `--children --blockers`) — corresponding keys are added to `data` alongside the issue's own fields:

```json
{
  "data": {
    "id": "m-a1b2c3d4",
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
  "message": "No issue found with ID 'm-a1b2c3d4'"
}
```

Error codes applicable to `mem show`:

| Code                  | Trigger                                            |
|-----------------------|----------------------------------------------------|
| `VALIDATION_ERROR`    | Malformed issue ID (doesn't match `m-XXXXXXXX`)  |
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

- `mem start m-a1b2c3d4`
- `mem start m-a1b2c3d4 --force`

##### Response Format

**Success (stdout, exit 0):**

```json
{
  "data": {
    "id": "m-a1b2c3d4"
  }
}
```

**Error (stderr, exit non-zero):**

```json
{
  "error": "OPEN_BLOCKERS",
  "message": "Issue m-a1b2c3d4 has 2 open blockers. Use --force to start anyway.",
  "blockers": ["m-b5a6c7d8", "m-c9d0e1f2"]
}
```

Error codes applicable to `mem start`:

| Code                   | Trigger                                                                     |
|------------------------|-----------------------------------------------------------------------------|
| `VALIDATION_ERROR`     | Malformed issue ID (doesn't match `m-XXXXXXXX`)                           |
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

- `mem close m-a1b2c3d4`
- `mem close m-a1b2c3d4 --force`
- `mem close m-a1b2c3d4 --force --cascade`

##### Response Format

**Success (stdout, exit 0):**

Without `--cascade`:

```json
{
  "data": {
    "id": "m-a1b2c3d4"
  }
}
```

With `--cascade`:

```json
{
  "data": {
    "id": "m-a1b2c3d4",
    "cascade_closed": ["m-b5a6c7d8", "m-c9d0e1f2"]
  }
}
```

`cascade_closed` lists the IDs of all descendants whose status was changed to `"closed"`. Descendants that were already closed are excluded. If `--cascade` is provided but the issue has no open descendants, `cascade_closed` is an empty array.

**Error (stderr, exit non-zero):**

```json
{
  "error": "OPEN_CHILDREN",
  "message": "Issue m-a1b2c3d4 has 3 open children. Use --force to close anyway, or --force --cascade to close this issue and all descendants.",
  "children": ["m-e5f6a7b8", "m-c9d0e1f2", "m-d3e4f5a6"]
}
```

Error codes applicable to `mem close`:

| Code                  | Trigger                                                                     |
|-----------------------|-----------------------------------------------------------------------------|
| `VALIDATION_ERROR`    | Malformed issue ID (doesn't match `m-XXXXXXXX`)                           |
| `REFERENCE_NOT_FOUND` | No issue exists with the given ID                                           |
| `ALREADY_CLOSED`      | Issue is already in `"closed"` status                                       |
| `OPEN_CHILDREN`       | Issue has open children and `--force` was not provided                      |
| `OPEN_BLOCKERS`       | Issue has open blockers and `--force` was not provided                      |
| `INPUT_ERROR`         | `--cascade` provided without `--force`                                      |
| `NOT_INITIALIZED`     | `.mem/` directory not found; run `mem init` first                           |

#### `mem reopen <id>`

Reopen a closed issue. Sets `status` to `"open"`, removes `closed_at`, and updates `updated_at`.

- If the issue is not currently `"closed"`, the command is rejected.
- To also reopen descendants that were closed during a previous `mem close --cascade` on this issue, use `--cascade`. This searches for descendants containing the cascade-close note referencing this issue's ID (`"Parent/ancestor issue <id> closed using --cascade"`), reopens any that are still closed, and removes the note from all matched descendants.

##### Flags

| Flag          | Description                                                                                       |
|---------------|---------------------------------------------------------------------------------------------------|
| `--cascade`   | Reopen descendants that were closed by a previous `mem close --cascade` on this issue.            |

##### Usage Examples

- `mem reopen m-a1b2c3d4`
- `mem reopen m-a1b2c3d4 --cascade`

##### Response Format

**Success (stdout, exit 0):**

Without `--cascade`:

```json
{
  "data": {
    "id": "m-a1b2c3d4"
  }
}
```

With `--cascade`:

```json
{
  "data": {
    "id": "m-a1b2c3d4",
    "cascade_reopened": ["m-b5a6c7d8", "m-c9d0e1f2"]
  }
}
```

`cascade_reopened` lists the IDs of all descendants whose status was changed from `"closed"` to `"open"`. Descendants that had the cascade-close note but were already reopened manually are excluded. If `--cascade` is provided but no matching descendants are found, `cascade_reopened` is an empty array.

**Error (stderr, exit non-zero):**

```json
{
  "error": "NOT_CLOSED",
  "message": "Issue m-a1b2c3d4 is not closed (current status: 'open')"
}
```

Error codes applicable to `mem reopen`:

| Code                  | Trigger                                                                     |
|-----------------------|-----------------------------------------------------------------------------|
| `VALIDATION_ERROR`    | Malformed issue ID (doesn't match `m-XXXXXXXX`)                           |
| `REFERENCE_NOT_FOUND` | No issue exists with the given ID                                           |
| `NOT_CLOSED`          | Issue is not in `"closed"` status                                           |
| `NOT_INITIALIZED`     | `.mem/` directory not found; run `mem init` first                           |

#### `mem delete <id>`

Hard delete an issue.
- If an issue has children, the operation is rejected and an error is returned.
- `--force` — Delete the issue and transparently unlink its children (children become root issues).
- `--force --cascade` — Delete the issue and its entire descendant tree.
- Regardless of whether of not `--force` is neeeded, transparently unlink all other issues that reference the deleted issue using either `blocked_by` or `related_to`.
- Additionally, if the deleted issue's descendants are also deleted (e.g. `--force --cascade`), then recursively apply this same unlinking logic.
- `--cascade` without `--force` is an error.

##### Flags

| Flag          | Description                                                                                          |
|---------------|------------------------------------------------------------------------------------------------------|
| `--force`     | Allow deleting an issue that has children. Without `--cascade`, children are unlinked and become root issues. |
| `--cascade`   | Delete the issue and its entire descendant tree. Must be combined with `--force`.                    |

##### Usage Examples

- `mem delete m-a1b2c3d4`
- `mem delete m-a1b2c3d4 --force`
- `mem delete m-a1b2c3d4 --force --cascade`

##### Response Format

**Success (stdout, exit 0):**

Without `--force`:

```json
{
  "data": {
    "id": "m-a1b2c3d4",
    "unlinked": []
  }
}
```

With `--force` (children become root issues):

```json
{
  "data": {
    "id": "m-a1b2c3d4",
    "orphaned": ["m-b5a6c7d8"],
    "unlinked": ["m-e5f6a7b8"]
  }
}
```

With `--force --cascade`:

```json
{
  "data": {
    "id": "m-a1b2c3d4",
    "cascade_deleted": ["m-b5a6c7d8", "m-c9d0e1f2"],
    "unlinked": ["m-e5f6a7b8"]
  }
}
```

`unlinked` lists issues that had `blocked_by` or `related_to` references to any deleted issue cleaned up. Always present; empty array if no references were affected. `orphaned` lists children whose `parent_id` was removed, making them root issues. Present only when `--force` is used without `--cascade`. `cascade_deleted` lists all descendants that were also deleted. Present only when `--force --cascade` is used; empty array if the issue has no descendants.

**Error (stderr, exit non-zero):**

```json
{
  "error": "HAS_CHILDREN",
  "message": "Issue m-a1b2c3d4 has 2 children. Use --force to delete and orphan children, or --force --cascade to delete this issue and all descendants.",
  "children": ["m-b5a6c7d8", "m-c9d0e1f2"]
}
```

Error codes applicable to `mem delete`:

| Code                  | Trigger                                                                     |
|-----------------------|-----------------------------------------------------------------------------|
| `VALIDATION_ERROR`    | Malformed issue ID (doesn't match `m-XXXXXXXX`)                           |
| `REFERENCE_NOT_FOUND` | No issue exists with the given ID                                           |
| `HAS_CHILDREN`        | Issue has children and `--force` was not provided                           |
| `INPUT_ERROR`         | `--cascade` provided without `--force`                                      |
| `NOT_INITIALIZED`     | `.mem/` directory not found; run `mem init` first                           |

### Field Mutations

These commands are sugar over direct field updates. They enforce the same invariants as any other mutation path.

> **Note:** There is no general-purpose `update` command. The sugar commands below cover the needed use cases. The `update` command was considered (using JSON Patch or JSON Merge Patch) but was dropped because these sugar commands cover ~95% of use cases with a simpler, less error-prone interface.

#### `mem set title <id> <title>`

Set or rename the title of an issue. Updates `updated_at`.

##### Usage Examples

- `mem set title m-a1b2c3d4 "Implement auth middleware"`

##### Response Format

**Success (stdout, exit 0):**

```json
{
  "data": {
    "id": "m-a1b2c3d4"
  }
}
```

**Error (stderr, exit non-zero):**

```json
{
  "error": "DUPLICATE_TITLE",
  "message": "A sibling issue m-e5f6a7b8 already has the title 'Implement auth middleware'"
}
```

Error codes applicable to `mem set title`:

| Code                  | Trigger                                                                    |
|-----------------------|----------------------------------------------------------------------------|
| `VALIDATION_ERROR`    | Malformed issue ID, or title exceeds 300 characters                        |
| `REFERENCE_NOT_FOUND` | No issue exists with the given ID                                          |
| `DUPLICATE_TITLE`     | A sibling issue already exists with the same title                         |
| `NOT_INITIALIZED`     | `.mem/` directory not found; run `mem init` first                          |

#### `mem set description <id> <description>`

Set or change the description of an issue. Updates `updated_at`.

##### Usage Examples

- `mem set description m-a1b2c3d4 "Add JWT validation to all protected routes"`

##### Response Format

**Success (stdout, exit 0):**

```json
{
  "data": {
    "id": "m-a1b2c3d4"
  }
}
```

**Error (stderr, exit non-zero):**

```json
{
  "error": "VALIDATION_ERROR",
  "message": "Description exceeds maximum length of 2500 characters"
}
```

Error codes applicable to `mem set description`:

| Code                  | Trigger                                                                    |
|-----------------------|----------------------------------------------------------------------------|
| `VALIDATION_ERROR`    | Malformed issue ID, or description exceeds 2500 characters                 |
| `REFERENCE_NOT_FOUND` | No issue exists with the given ID                                          |
| `NOT_INITIALIZED`     | `.mem/` directory not found; run `mem init` first                          |

#### `mem set status <id> <status>`

Update the status of an issue. Sets `status` to the given value and updates `updated_at`. Enforces the same invariants as the lifecycle commands (`start`, `close`, `reopen`).

Status transition rules:

- **`open → in_progress`:** If the issue has open blockers, `--force` is required.
- **`open → closed` or `in_progress → closed`:** If the issue has open children or open blockers, `--force` is required. Sets `closed_at` to the current timestamp.
- **`in_progress → open`:** Allowed unconditionally.
- **`closed → open`:** Removes `closed_at`. Allowed unconditionally.
- **`closed → in_progress`:** Removes `closed_at`. If the issue has open blockers, `--force` is required.
- Setting status to its current value is rejected as a no-op.

Does not support `--cascade`. For cascade close or cascade reopen, use the dedicated `mem close --force --cascade` or `mem reopen --cascade` commands.

##### Flags

| Flag          | Description                                                    |
|---------------|----------------------------------------------------------------|
| `--force`     | Allow transitions that have open blockers or open children.    |

##### Usage Examples

- `mem set status m-a1b2c3d4 in_progress`
- `mem set status m-a1b2c3d4 closed --force`

##### Response Format

**Success (stdout, exit 0):**

```json
{
  "data": {
    "id": "m-a1b2c3d4"
  }
}
```

**Error (stderr, exit non-zero):**

```json
{
  "error": "OPEN_BLOCKERS",
  "message": "Issue m-a1b2c3d4 has 2 open blockers. Use --force to override.",
  "blockers": ["m-b5a6c7d8", "m-c9d0e1f2"]
}
```

Error codes applicable to `mem set status`:

| Code                  | Trigger                                                                                       |
|-----------------------|-----------------------------------------------------------------------------------------------|
| `VALIDATION_ERROR`    | Malformed issue ID, or invalid status value                                                    |
| `REFERENCE_NOT_FOUND` | No issue exists with the given ID                                                              |
| `NO_CHANGE`           | Issue already has the given status                                                             |
| `OPEN_BLOCKERS`       | Transition to `in_progress` or `closed` blocked by open blockers; `--force` not provided       |
| `OPEN_CHILDREN`       | Transition to `closed` blocked by open children; `--force` not provided                        |
| `NOT_INITIALIZED`     | `.mem/` directory not found; run `mem init` first                                              |

#### `mem set priority <id> <priority>`

Update the priority of an issue. Sets `priority` to the given value and updates `updated_at`.

##### Usage Examples

- `mem set priority m-a1b2c3d4 1`

##### Response Format

**Success (stdout, exit 0):**

```json
{
  "data": {
    "id": "m-a1b2c3d4"
  }
}
```

**Error (stderr, exit non-zero):**

```json
{
  "error": "VALIDATION_ERROR",
  "message": "Invalid priority: 5. Must be 0-4 (0=critical, 4=low)"
}
```

Error codes applicable to `mem set priority`:

| Code                  | Trigger                                                                    |
|-----------------------|----------------------------------------------------------------------------|
| `VALIDATION_ERROR`    | Malformed issue ID, or priority not in range 0–4                           |
| `REFERENCE_NOT_FOUND` | No issue exists with the given ID                                          |
| `NOT_INITIALIZED`     | `.mem/` directory not found; run `mem init` first                          |

#### `mem move <id> <new-parent-id>`

Move an issue under a different parent. Sets `parent_id` to the new parent's ID and updates `updated_at`. To unparent an issue (make it a root issue), use `--root` instead of providing a `<new-parent-id>`.

- The new parent must exist.
- Moving an issue under one of its own descendants is rejected (would create a cycle).
- Moving an issue to its current parent is rejected as a no-op. Using `--root` on a root issue is likewise rejected.
- The max hierarchy depth of 3 must be satisfied after the move. The check considers the full subtree of the moved issue — if the issue has children or deeper descendants, the deepest descendant's new depth must not exceed 3.
- Relational mutual exclusivity must hold: the new parent ID must not appear in the issue's `blocked_by` or `related_to`.
- `--root` and `<new-parent-id>` are mutually exclusive.

##### Flags

| Flag          | Description                                                                                    |
|---------------|------------------------------------------------------------------------------------------------|
| `--root`      | Remove the issue's parent, making it a root issue. Mutually exclusive with `<new-parent-id>`.  |

##### Usage Examples

- `mem move m-a1b2c3d4 m-f1e2d3c4`
- `mem move m-a1b2c3d4 --root`

##### Response Format

**Success (stdout, exit 0):**

```json
{
  "data": {
    "id": "m-a1b2c3d4"
  }
}
```

**Error (stderr, exit non-zero):**

```json
{
  "error": "DEPTH_EXCEEDED",
  "message": "Moving m-a1b2c3d4 under m-f1e2d3c4 would result in a maximum depth of 4, exceeding the limit of 3"
}
```

Error codes applicable to `mem move`:

| Code                   | Trigger                                                                                        |
|------------------------|------------------------------------------------------------------------------------------------|
| `VALIDATION_ERROR`     | Malformed issue ID (either the issue or the new parent)                                        |
| `REFERENCE_NOT_FOUND`  | The issue or the new parent does not exist                                                      |
| `NO_CHANGE`            | Issue already has the specified parent, or `--root` used on an issue that is already a root     |
| `DEPTH_EXCEEDED`       | Moving the issue (and its subtree) would exceed the max hierarchy depth of 3                    |
| `CYCLE_DETECTED`       | The new parent is a descendant of the issue being moved                                         |
| `MUTUAL_EXCLUSIVITY`   | The new parent ID appears in the issue's `blocked_by` or `related_to`                           |
| `INPUT_ERROR`          | `--root` provided together with a `<new-parent-id>`, or neither `--root` nor `<new-parent-id>` provided |
| `NOT_INITIALIZED`      | `.mem/` directory not found; run `mem init` first                                               |

### Relationship Management

#### `mem dep add <id> <blocker-id>`

Add a blocking dependency to an issue. Appends `blocker-id` to the issue's `blocked_by` array and updates `updated_at`.

- Both issues must exist.
- An issue cannot block itself.
- The blocker must not already be in the issue's `blocked_by` array.
- Relational mutual exclusivity must hold: `blocker-id` must not appear in the issue's `parent_id` or `related_to`.
- Adding the dependency must not create a blocking cycle (direct or transitive). For example, if B is already blocked by A, adding A blocked-by B creates the cycle A → B → A.

##### Usage Examples

- `mem dep add m-a1b2c3d4 m-b5a6c7d8`

##### Response Format

**Success (stdout, exit 0):**

```json
{
  "data": {
    "id": "m-a1b2c3d4"
  }
}
```

**Error (stderr, exit non-zero):**

```json
{
  "error": "CYCLE_DETECTED",
  "message": "Adding m-b5a6c7d8 as a blocker of m-a1b2c3d4 would create a blocking cycle: m-a1b2c3d4 → m-b5a6c7d8 → m-a1b2c3d4"
}
```

Error codes applicable to `mem dep add`:

| Code                   | Trigger                                                                          |
|------------------------|----------------------------------------------------------------------------------|
| `VALIDATION_ERROR`     | Malformed issue ID (either the issue or the blocker)                             |
| `REFERENCE_NOT_FOUND`  | The issue or the blocker does not exist                                          |
| `SELF_REFERENCE`       | The issue and blocker IDs are the same                                           |
| `ALREADY_BLOCKED_BY`   | The blocker is already in the issue's `blocked_by` array                         |
| `MUTUAL_EXCLUSIVITY`   | The blocker ID appears in the issue's `parent_id` or `related_to`               |
| `CYCLE_DETECTED`       | Adding this dependency would create a direct or transitive blocking cycle        |
| `NOT_INITIALIZED`      | `.mem/` directory not found; run `mem init` first                                |

#### `mem dep remove <id> <blocker-id>`

Remove a blocking dependency from an issue. Removes `blocker-id` from the issue's `blocked_by` array and updates `updated_at`.

- The issue must exist.
- The `blocker-id` must be present in the issue's `blocked_by` array.

##### Usage Examples

- `mem dep remove m-a1b2c3d4 m-b5a6c7d8`

##### Response Format

**Success (stdout, exit 0):**

```json
{
  "data": {
    "id": "m-a1b2c3d4"
  }
}
```

**Error (stderr, exit non-zero):**

```json
{
  "error": "NOT_BLOCKED_BY",
  "message": "Issue m-a1b2c3d4 is not blocked by m-b5a6c7d8"
}
```

Error codes applicable to `mem dep remove`:

| Code                   | Trigger                                                                          |
|------------------------|----------------------------------------------------------------------------------|
| `VALIDATION_ERROR`     | Malformed issue ID (either the issue or the blocker)                             |
| `REFERENCE_NOT_FOUND`  | The issue does not exist                                                         |
| `NOT_BLOCKED_BY`       | The blocker ID is not present in the issue's `blocked_by` array                  |
| `NOT_INITIALIZED`      | `.mem/` directory not found; run `mem init` first                                |

#### `mem link <id> <related-id>`

Add a relation between two issues. Appends `related-id` to the issue's `related_to` array and updates `updated_at`. By default, the relation is one-way (from `<id>` to `<related-id>`). Use `--bidirectional` to add the relation in both directions.

- Both issues must exist.
- An issue cannot be related to itself.
- `related-id` must not already be in the issue's `related_to` array.
- Relational mutual exclusivity must hold: `related-id` must not appear in the issue's `parent_id` or `blocked_by`.
- When `--bidirectional` is specified, the reverse direction is also validated: `<id>` must not appear in `<related-id>`'s `parent_id` or `blocked_by`. If the reverse link already exists (i.e., `<id>` is already in `<related-id>`'s `related_to`), it is silently skipped — only the primary direction is required to be new. Both directions are validated upfront; if any validation fails, the entire command is rejected and nothing is written.

##### Flags

| Flag               | Description                                                                        |
|--------------------|------------------------------------------------------------------------------------|
| `--bidirectional`  | Add the relation in both directions. Both issues' `related_to` arrays are updated. |

##### Usage Examples

- `mem link m-a1b2c3d4 m-e5f6a7b8`
- `mem link m-a1b2c3d4 m-e5f6a7b8 --bidirectional`

##### Response Format

**Success (stdout, exit 0):**

```json
{
  "data": {
    "id": "m-a1b2c3d4"
  }
}
```

**Error (stderr, exit non-zero):**

```json
{
  "error": "MUTUAL_EXCLUSIVITY",
  "message": "Cannot link m-a1b2c3d4 to m-e5f6a7b8: m-e5f6a7b8 already appears in blocked_by"
}
```

Error codes applicable to `mem link`:

| Code                   | Trigger                                                                          |
|------------------------|----------------------------------------------------------------------------------|
| `VALIDATION_ERROR`     | Malformed issue ID (either the issue or the related issue)                       |
| `REFERENCE_NOT_FOUND`  | The issue or the related issue does not exist                                    |
| `SELF_REFERENCE`       | The issue and related issue IDs are the same                                     |
| `ALREADY_LINKED`       | `related-id` is already in the issue's `related_to` array                        |
| `MUTUAL_EXCLUSIVITY`   | `related-id` appears in the issue's `parent_id` or `blocked_by` (or, when `--bidirectional`, `<id>` appears in `<related-id>`'s `parent_id` or `blocked_by`) |
| `NOT_INITIALIZED`      | `.mem/` directory not found; run `mem init` first                                |

#### `mem unlink <id> <related-id>`

Remove a relation between two issues. Removes `related-id` from the issue's `related_to` array and updates `updated_at`. Use `--bidirectional` to remove the relation in both directions.

- The issue must exist.
- `related-id` must be present in the issue's `related_to` array.
- When `--bidirectional` is specified, the reverse direction (`<id>` in `<related-id>`'s `related_to`) is also removed if present. If the reverse link does not exist, it is silently skipped — only the primary direction is required to exist.

##### Flags

| Flag               | Description                                                                           |
|--------------------|---------------------------------------------------------------------------------------|
| `--bidirectional`  | Remove the relation in both directions. Both issues' `related_to` arrays are updated. |

##### Usage Examples

- `mem unlink m-a1b2c3d4 m-e5f6a7b8`
- `mem unlink m-a1b2c3d4 m-e5f6a7b8 --bidirectional`

##### Response Format

**Success (stdout, exit 0):**

```json
{
  "data": {
    "id": "m-a1b2c3d4"
  }
}
```

**Error (stderr, exit non-zero):**

```json
{
  "error": "NOT_LINKED",
  "message": "Issue m-a1b2c3d4 does not have m-e5f6a7b8 in its related_to"
}
```

Error codes applicable to `mem unlink`:

| Code                   | Trigger                                                                          |
|------------------------|----------------------------------------------------------------------------------|
| `VALIDATION_ERROR`     | Malformed issue ID (either the issue or the related issue)                       |
| `REFERENCE_NOT_FOUND`  | The issue does not exist                                                         |
| `NOT_LINKED`           | `related-id` is not present in the issue's `related_to` array                    |
| `NOT_INITIALIZED`      | `.mem/` directory not found; run `mem init` first                                |

### Labels

#### `mem add label <id> <label>`

Add a label to an issue. Appends a new entry to the issue's `labels` array and updates `updated_at`.

- The label value is canonicalized to lowercase on write.
- Duplicate detection uses the canonicalized form — adding `"Bug"` when `"bug"` already exists is rejected.
- After insertion, the `labels` array is sorted alphabetically by canonicalized value.
- Maximum 10 labels per issue. Maximum 50 characters per label.

##### Usage Examples

- `mem add label m-a1b2c3d4 backend`
- `mem add label m-a1b2c3d4 "needs review"`

##### Response Format

**Success (stdout, exit 0):**

```json
{
  "data": {
    "id": "m-a1b2c3d4",
    "label_id": "lb-5e6f"
  }
}
```

The response includes the generated array item ID for the new label entry, which can be used with `mem remove label` later.

**Error (stderr, exit non-zero):**

```json
{
  "error": "DUPLICATE_LABEL",
  "message": "Issue m-a1b2c3d4 already has the label 'backend'"
}
```

Error codes applicable to `mem add label`:

| Code                  | Trigger                                                                    |
|-----------------------|----------------------------------------------------------------------------|
| `VALIDATION_ERROR`    | Malformed issue ID, or label is empty or exceeds 50 characters             |
| `REFERENCE_NOT_FOUND` | No issue exists with the given ID                                          |
| `DUPLICATE_LABEL`     | The issue already has a label with the same canonicalized value            |
| `LIMIT_EXCEEDED`      | The issue already has 10 labels                                            |
| `NOT_INITIALIZED`     | `.mem/` directory not found; run `mem init` first                          |

#### `mem remove label <id> <label-id>`

Remove a label from an issue. Removes the entry with the matching array item ID from the issue's `labels` array and updates `updated_at`.

##### Usage Examples

- `mem remove label m-a1b2c3d4 lb-5e6f`

##### Response Format

**Success (stdout, exit 0):**

```json
{
  "data": {
    "id": "m-a1b2c3d4"
  }
}
```

**Error (stderr, exit non-zero):**

```json
{
  "error": "ENTRY_NOT_FOUND",
  "message": "No label with ID 'lb-5e6f' found on issue m-a1b2c3d4"
}
```

Error codes applicable to `mem remove label`:

| Code                  | Trigger                                                                    |
|-----------------------|----------------------------------------------------------------------------|
| `VALIDATION_ERROR`    | Malformed issue ID or label ID                                             |
| `REFERENCE_NOT_FOUND` | No issue exists with the given ID                                          |
| `ENTRY_NOT_FOUND`     | No label entry with the given ID exists on the issue                       |
| `NOT_INITIALIZED`     | `.mem/` directory not found; run `mem init` first                          |

#### `mem list-labels`

List all distinct labels in use across all issues, with usage counts. Labels are returned sorted alphabetically.

##### Usage Examples

- `mem list-labels`

##### Response Format

**Success (stdout, exit 0):**

```json
{
  "data": [
    { "label": "backend", "count": 5 },
    { "label": "bug", "count": 3 },
    { "label": "security", "count": 2 }
  ]
}
```

When no labels exist across any issues, `data` is an empty array:

```json
{
  "data": []
}
```

**Error (stderr, exit non-zero):**

Error codes applicable to `mem list-labels`:

| Code                  | Trigger                                                                    |
|-----------------------|----------------------------------------------------------------------------|
| `NOT_INITIALIZED`     | `.mem/` directory not found; run `mem init` first                          |

### Acceptance Criteria

#### `mem add ac <id> <text>`

Add an acceptance criterion to an issue. Appends a new entry to the issue's `acceptance_criteria` array and updates `updated_at`.

- Maximum 15 acceptance criteria per issue.
- Maximum 300 characters per entry.

##### Usage Examples

- `mem add ac m-a1b2c3d4 "All /api/* routes require a valid JWT"`
- `mem add ac m-a1b2c3d4 "Expired tokens return 401"`

##### Response Format

**Success (stdout, exit 0):**

```json
{
  "data": {
    "id": "m-a1b2c3d4",
    "ac_id": "ac-1a2b"
  }
}
```

The response includes the generated array item ID for the new acceptance criterion, which can be used with `mem remove ac` or `mem update ac` later.

**Error (stderr, exit non-zero):**

```json
{
  "error": "LIMIT_EXCEEDED",
  "message": "Issue m-a1b2c3d4 already has 15 acceptance criteria (maximum)"
}
```

Error codes applicable to `mem add ac`:

| Code                  | Trigger                                                                    |
|-----------------------|----------------------------------------------------------------------------|
| `VALIDATION_ERROR`    | Malformed issue ID, or text is empty or exceeds 300 characters             |
| `REFERENCE_NOT_FOUND` | No issue exists with the given ID                                          |
| `LIMIT_EXCEEDED`      | The issue already has 15 acceptance criteria                               |
| `NOT_INITIALIZED`     | `.mem/` directory not found; run `mem init` first                          |

#### `mem remove ac <id> <ac-id>`

Remove an acceptance criterion from an issue. Removes the entry with the matching array item ID from the issue's `acceptance_criteria` array and updates `updated_at`.

##### Usage Examples

- `mem remove ac m-a1b2c3d4 ac-1a2b`

##### Response Format

**Success (stdout, exit 0):**

```json
{
  "data": {
    "id": "m-a1b2c3d4"
  }
}
```

**Error (stderr, exit non-zero):**

```json
{
  "error": "ENTRY_NOT_FOUND",
  "message": "No acceptance criterion with ID 'ac-1a2b' found on issue m-a1b2c3d4"
}
```

Error codes applicable to `mem remove ac`:

| Code                  | Trigger                                                                    |
|-----------------------|----------------------------------------------------------------------------|
| `VALIDATION_ERROR`    | Malformed issue ID or acceptance criterion ID                              |
| `REFERENCE_NOT_FOUND` | No issue exists with the given ID                                          |
| `ENTRY_NOT_FOUND`     | No acceptance criterion with the given ID exists on the issue              |
| `NOT_INITIALIZED`     | `.mem/` directory not found; run `mem init` first                          |

#### `mem update ac <id> <ac-id> <new-text>`

Update the text of an existing acceptance criterion. Replaces the value of the entry with the matching array item ID and updates `updated_at`.

- Maximum 300 characters for the new text.
- If the new text is identical to the current text, the command is rejected as a no-op.

##### Usage Examples

- `mem update ac m-a1b2c3d4 ac-1a2b "All /api/* and /admin/* routes require a valid JWT"`

##### Response Format

**Success (stdout, exit 0):**

```json
{
  "data": {
    "id": "m-a1b2c3d4"
  }
}
```

**Error (stderr, exit non-zero):**

```json
{
  "error": "ENTRY_NOT_FOUND",
  "message": "No acceptance criterion with ID 'ac-1a2b' found on issue m-a1b2c3d4"
}
```

Error codes applicable to `mem update ac`:

| Code                  | Trigger                                                                              |
|-----------------------|--------------------------------------------------------------------------------------|
| `VALIDATION_ERROR`    | Malformed issue ID or acceptance criterion ID, or text is empty or exceeds 300 chars |
| `REFERENCE_NOT_FOUND` | No issue exists with the given ID                                                    |
| `ENTRY_NOT_FOUND`     | No acceptance criterion with the given ID exists on the issue                        |
| `NO_CHANGE`           | The new text is identical to the current text                                        |
| `NOT_INITIALIZED`     | `.mem/` directory not found; run `mem init` first                                    |

### Notes

#### `mem add note <id> <text>`

Add a note to an issue. Appends a new entry to the issue's `notes` array and updates `updated_at`.

- Maximum 30 notes per issue.
- Maximum 500 characters per entry.

##### Usage Examples

- `mem add note m-a1b2c3d4 "Consider using jose library for JWT handling"`
- `mem add note m-a1b2c3d4 "Discussed with team — agreed to use RS256 signing"`

##### Response Format

**Success (stdout, exit 0):**

```json
{
  "data": {
    "id": "m-a1b2c3d4",
    "note_id": "nt-9c0d"
  }
}
```

The response includes the generated array item ID for the new note, which can be used with `mem remove note` or `mem update note` later.

**Error (stderr, exit non-zero):**

```json
{
  "error": "LIMIT_EXCEEDED",
  "message": "Issue m-a1b2c3d4 already has 30 notes (maximum)"
}
```

Error codes applicable to `mem add note`:

| Code                  | Trigger                                                                    |
|-----------------------|----------------------------------------------------------------------------|
| `VALIDATION_ERROR`    | Malformed issue ID, or text is empty or exceeds 500 characters             |
| `REFERENCE_NOT_FOUND` | No issue exists with the given ID                                          |
| `LIMIT_EXCEEDED`      | The issue already has 30 notes                                             |
| `NOT_INITIALIZED`     | `.mem/` directory not found; run `mem init` first                          |

#### `mem remove note <id> <note-id>`

Remove a note from an issue. Removes the entry with the matching array item ID from the issue's `notes` array and updates `updated_at`.

##### Usage Examples

- `mem remove note m-a1b2c3d4 nt-9c0d`

##### Response Format

**Success (stdout, exit 0):**

```json
{
  "data": {
    "id": "m-a1b2c3d4"
  }
}
```

**Error (stderr, exit non-zero):**

```json
{
  "error": "ENTRY_NOT_FOUND",
  "message": "No note with ID 'nt-9c0d' found on issue m-a1b2c3d4"
}
```

Error codes applicable to `mem remove note`:

| Code                  | Trigger                                                                    |
|-----------------------|----------------------------------------------------------------------------|
| `VALIDATION_ERROR`    | Malformed issue ID or note ID                                              |
| `REFERENCE_NOT_FOUND` | No issue exists with the given ID                                          |
| `ENTRY_NOT_FOUND`     | No note with the given ID exists on the issue                              |
| `NOT_INITIALIZED`     | `.mem/` directory not found; run `mem init` first                          |

#### `mem update note <id> <note-id> <new-text>`

Update the text of an existing note. Replaces the value of the entry with the matching array item ID and updates `updated_at`.

- Maximum 500 characters for the new text.
- If the new text is identical to the current text, the command is rejected as a no-op.

##### Usage Examples

- `mem update note m-a1b2c3d4 nt-9c0d "Use jose library for JWT — confirmed it supports RS256 and EdDSA"`

##### Response Format

**Success (stdout, exit 0):**

```json
{
  "data": {
    "id": "m-a1b2c3d4"
  }
}
```

**Error (stderr, exit non-zero):**

```json
{
  "error": "ENTRY_NOT_FOUND",
  "message": "No note with ID 'nt-9c0d' found on issue m-a1b2c3d4"
}
```

Error codes applicable to `mem update note`:

| Code                  | Trigger                                                                    |
|-----------------------|----------------------------------------------------------------------------|
| `VALIDATION_ERROR`    | Malformed issue ID or note ID, or text is empty or exceeds 500 characters  |
| `REFERENCE_NOT_FOUND` | No issue exists with the given ID                                          |
| `ENTRY_NOT_FOUND`     | No note with the given ID exists on the issue                              |
| `NO_CHANGE`           | The new text is identical to the current text                              |
| `NOT_INITIALIZED`     | `.mem/` directory not found; run `mem init` first                          |

### Querying & Analysis

#### `mem ready`

Output all issues that are ready to be worked on.

An issue is considered **ready** if all of the following are true:

1. Its status is `open`.
2. It has no open direct blockers — every issue in its `blocked_by` list (if any) has `status === "closed"`.
3. None of its open ancestors are directly blocked — walking up the `parent_id` chain, every ancestor whose status is `open` or `in_progress` must also satisfy condition 2.

##### Flags

**Sorting:**

| Flag              | Description                                                                 |
|-------------------|-----------------------------------------------------------------------------|
| `--sort <field>`  | Sort by field: `created_at`, `updated_at`, `priority`, `status`, `title`    |
| `--asc`           | Sort ascending                                                              |
| `--desc`          | Sort descending                                                             |

Default sort is `priority` ascending (critical first). `--asc` and `--desc` are mutually exclusive; if neither is provided, the direction falls back to the default for the chosen sort field: `priority` defaults ascending (critical first), all others default descending.

**Limiting:**

| Flag           | Description                    |
|----------------|--------------------------------|
| `--limit <n>`  | Return at most `n` results     |

No default limit — all ready issues are returned unless `--limit` is specified.

**Output level:**

| Flag          | Fields included                                              |
|---------------|--------------------------------------------------------------|
| *(none)*      | `id`, `title`, `description`                                 |
| `--compact`   | `id`, `title`                                                |
| `--verbose`   | `id`, `title`, `description`, `notes`, `acceptance_criteria` |

`--compact` and `--verbose` are mutually exclusive.

##### Usage Examples

- `mem ready`
- `mem ready --sort priority`
- `mem ready --limit 5 --compact`
- `mem ready --verbose`

##### Response Format

**Success (stdout, exit 0):**

Default output level:

```json
{
  "data": [
    {
      "id": "m-a1b2c3d4",
      "title": "Implement auth middleware",
      "description": "Add JWT validation to all protected routes"
    },
    {
      "id": "m-e5f6a7b8",
      "title": "Fix login redirect loop",
      "description": null
    }
  ]
}
```

When no issues are ready, `data` is an empty array:

```json
{
  "data": []
}
```

**Error (stderr, exit non-zero):**

```json
{
  "error": "VALIDATION_ERROR",
  "message": "Invalid sort field: 'name'. Must be one of: created_at, updated_at, priority, status, title"
}
```

Error codes applicable to `mem ready`:

| Code                  | Trigger                                                                                                |
|-----------------------|--------------------------------------------------------------------------------------------------------|
| `VALIDATION_ERROR`    | Invalid flag value (bad sort field, non-positive limit)                                                |
| `INPUT_ERROR`         | Mutually exclusive flags combined (`--compact` + `--verbose`, `--asc` + `--desc`)                      |
| `NOT_INITIALIZED`     | `.mem/` directory not found; run `mem init` first                                                      |

#### `mem blocked`

Output all issues that are currently directly blocked.

An issue is considered **blocked** if both of the following are true:

1. Its status is `open`.
2. It has at least one direct blocker whose status is **not** `closed` — i.e., at least one issue in its `blocked_by` list has `status === "open"` or `status === "in_progress"`.

Only directly blocked issues are returned. An issue that is transitively blocked (e.g., its blocker is itself blocked, but the blocker's status is not `closed`) is not included unless the issue also has its own non-closed direct blocker.

##### Flags

**Sorting:**

| Flag              | Description                                                                 |
|-------------------|-----------------------------------------------------------------------------|
| `--sort <field>`  | Sort by field: `created_at`, `updated_at`, `priority`, `status`, `title`    |
| `--asc`           | Sort ascending                                                              |
| `--desc`          | Sort descending                                                             |

Default sort is `priority` ascending (critical first). `--asc` and `--desc` are mutually exclusive; if neither is provided, the direction falls back to the default for the chosen sort field: `priority` defaults ascending (critical first), all others default descending.

**Limiting:**

| Flag           | Description                    |
|----------------|--------------------------------|
| `--limit <n>`  | Return at most `n` results     |

No default limit — all blocked issues are returned unless `--limit` is specified.

**Output level:**

| Flag          | Fields included                                              |
|---------------|--------------------------------------------------------------|
| *(none)*      | `id`, `title`, `description`, `blockers`                     |
| `--compact`   | `id`, `title`, `blockers`                                    |
| `--verbose`   | `id`, `title`, `description`, `notes`, `acceptance_criteria`, `blockers` |

`--compact` and `--verbose` are mutually exclusive.

The `blockers` key is always present on each result and lists the non-closed direct blockers using a summary representation (`id`, `title`, `status`, `priority`). This tells the caller exactly which issues need to be resolved to unblock the issue.

##### Usage Examples

- `mem blocked`
- `mem blocked --sort priority`
- `mem blocked --limit 5 --compact`
- `mem blocked --verbose`

##### Response Format

**Success (stdout, exit 0):**

Default output level:

```json
{
  "data": [
    {
      "id": "m-a1b2c3d4",
      "title": "Implement auth middleware",
      "description": "Add JWT validation to all protected routes",
      "blocked_by": ["m-b5a6c7d8"]
    },
    {
      "id": "m-e5f6a7b8",
      "title": "Deploy to staging",
      "description": null,
      "blocked_by": ["m-d3e4f5a6"]
    }
  ]
}
```

When no issues are blocked, `data` is an empty array:

```json
{
  "data": []
}
```

**Error (stderr, exit non-zero):**

```json
{
  "error": "VALIDATION_ERROR",
  "message": "Invalid sort field: 'name'. Must be one of: created_at, updated_at, priority, status, title"
}
```

Error codes applicable to `mem blocked`:

| Code                  | Trigger                                                                                                |
|-----------------------|--------------------------------------------------------------------------------------------------------|
| `VALIDATION_ERROR`    | Invalid flag value (bad sort field, non-positive limit)                                                |
| `INPUT_ERROR`         | Mutually exclusive flags combined (`--compact` + `--verbose`, `--asc` + `--desc`)                      |
| `NOT_INITIALIZED`     | `.mem/` directory not found; run `mem init` first                                                      |

#### `mem stats`

Output aggregate statistics about the issue tracker. Provides a high-level snapshot of the current state — useful for agents orienting themselves at the start of a session or for humans doing a quick health check.

No flags. The output shape is fixed.

##### Usage Examples

- `mem stats`

##### Response Format

**Success (stdout, exit 0):**

```json
{
  "data": {
    "total": 24,
    "by_status": {
      "open": 14,
      "in_progress": 3,
      "closed": 7
    },
    "by_priority": {
      "0": 1,
      "1": 4,
      "2": 8,
      "3": 6,
      "4": 5
    },
    "blocked": 3,
    "ready": 9,
    "root": 6,
    "leaf": 18
  }
}
```

| Field           | Description                                                                                      |
|-----------------|--------------------------------------------------------------------------------------------------|
| `total`         | Total number of issues                                                                           |
| `by_status`     | Count per status value. All three keys are always present, even if the count is 0.               |
| `by_priority`   | Count per priority level (0–4). All five keys are always present, even if the count is 0.        |
| `blocked`       | Number of open issues with at least one non-closed direct blocker (same criteria as `mem blocked`) |
| `ready`         | Number of issues that satisfy the readiness criteria (same criteria as `mem ready`)              |
| `root`          | Number of issues with no `parent_id`                                                             |
| `leaf`          | Number of issues with no children                                                                |

When no issues exist, all counts are 0.

**Error (stderr, exit non-zero):**

Error codes applicable to `mem stats`:

| Code                  | Trigger                                                                    |
|-----------------------|----------------------------------------------------------------------------|
| `NOT_INITIALIZED`     | `.mem/` directory not found; run `mem init` first                          |

#### `mem search <query>`

Full-text search across issues. Matches `<query>` as a case-insensitive substring against issue text fields. Returns issues where at least one searched field contains the query.

By default, all text fields are searched: `title`, `description`, `notes` (values), and `acceptance_criteria` (values). Use `--field` to restrict the search to specific fields.

##### Flags

**Field restriction:**

| Flag                    | Description                                                                                          |
|-------------------------|------------------------------------------------------------------------------------------------------|
| `--field <field>`       | Restrict search to specific field(s): `title`, `description`, `notes`, `acceptance_criteria`. Repeatable; multiple `--field` flags are ORed (match in any specified field). |

**Filtering:**

| Flag                    | Description                                                              |
|-------------------------|--------------------------------------------------------------------------|
| `--status <value>`      | Filter by status (`open`, `in_progress`, `closed`)                       |
| `--priority <value>`    | Filter by priority (`0`–`4`)                                             |
| `--label <label>`       | Filter to issues carrying this label                                     |

Filters are ANDed with the text match — an issue must match the query *and* all specified filters. Repeating the same filter flag (e.g. `--label bug --label ux`) ORs within that flag, consistent with `mem list`.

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

| Flag          | Fields included                                              |
|---------------|--------------------------------------------------------------|
| *(none)*      | `id`, `title`, `description`                                 |
| `--compact`   | `id`, `title`                                                |
| `--verbose`   | `id`, `title`, `description`, `notes`, `acceptance_criteria` |

`--compact` and `--verbose` are mutually exclusive.

##### Usage Examples

- `mem search "auth middleware"`
- `mem search "JWT" --field title --field description`
- `mem search "validation" --status open --limit 5`
- `mem search "security" --label backend --verbose`
- `mem search "deploy" --sort priority --compact`

##### Response Format

**Success (stdout, exit 0):**

Default output level:

```json
{
  "data": [
    {
      "id": "m-a1b2c3d4",
      "title": "Implement auth middleware",
      "description": "Add JWT validation to all protected routes"
    },
    {
      "id": "m-e5f6a7b8",
      "title": "Fix JWT expiration handling",
      "description": null
    }
  ]
}
```

When no issues match, `data` is an empty array:

```json
{
  "data": []
}
```

**Error (stderr, exit non-zero):**

```json
{
  "error": "VALIDATION_ERROR",
  "message": "Invalid --field value: 'labels'. Must be one of: title, description, notes, acceptance_criteria"
}
```

Error codes applicable to `mem search`:

| Code                  | Trigger                                                                                                |
|-----------------------|--------------------------------------------------------------------------------------------------------|
| `VALIDATION_ERROR`    | Empty query, invalid `--field` value, invalid filter value (bad status, priority out of range, non-positive limit, bad sort field) |
| `INPUT_ERROR`         | Mutually exclusive flags combined (`--compact` + `--verbose`, `--asc` + `--desc`)                      |
| `NOT_INITIALIZED`     | `.mem/` directory not found; run `mem init` first                                                      |

#### `mem count`

Output the number of issues matching the given filter criteria. Supports the same filter flags as `mem list`. When no filters are provided, returns the total count of all issues.

##### Flags

**Filtering:**

| Flag                    | Description                                                              |
|-------------------------|--------------------------------------------------------------------------|
| `--status <value>`      | Filter by status (`open`, `in_progress`, `closed`)                       |
| `--priority <value>`    | Filter by priority (`0`–`4`)                                             |
| `--label <label>`       | Filter to issues carrying this label                                     |
| `--root`                | Filter to root issues only (no `parent_id`)                              |
| `--leaf`                | Filter to leaf issues only (no children, mutually exclusive with --root) |
| `--blocked`             | Filter to blocked issues (same criteria as `mem blocked`)                |
| `--ready`               | Filter to ready issues (same criteria as `mem ready`)                    |

Multiple filters may be combined in a single invocation; they are ANDed together. Repeating the same flag (e.g. `--label bug --label ux`) is allowed where it makes sense and ORs within that flag. `--root` and `--leaf` are mutually exclusive. `--blocked` and `--ready` are mutually exclusive.

##### Usage Examples

- `mem count`
- `mem count --status open`
- `mem count --status open --priority 0`
- `mem count --label bug`
- `mem count --root`
- `mem count --blocked`
- `mem count --ready --label backend`

##### Response Format

**Success (stdout, exit 0):**

```json
{
  "data": {
    "count": 14
  }
}
```

When no issues match, `count` is 0.

**Error (stderr, exit non-zero):**

```json
{
  "error": "VALIDATION_ERROR",
  "message": "Invalid status value: 'pending'. Must be one of: open, in_progress, closed"
}
```

Error codes applicable to `mem count`:

| Code                  | Trigger                                                                                                |
|-----------------------|--------------------------------------------------------------------------------------------------------|
| `VALIDATION_ERROR`    | Invalid flag value (bad status, priority out of range)                                                 |
| `INPUT_ERROR`         | Mutually exclusive flags combined (`--root` + `--leaf`, `--blocked` + `--ready`)                       |
| `NOT_INITIALIZED`     | `.mem/` directory not found; run `mem init` first                                                      |

#### `mem possible-dupes`

Use Jaccard similarity as a first pass at identifying potential duplicate issues. Output the list. The coding agent can then decide for itself whether any are actual duplicates and close or delete them accordingly.

> **Open:** The specific similarity implementation details are undecided.

---

## Invariants

The following is a non-exhaustive list of invariants that must be enforced regardless of which command is used. Sugar commands (e.g., `close`) and their underlying equivalents (e.g., `set status closed`) must go through the same validation paths.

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
- **Bundler:** [tsdown](https://github.com/rolldown/tsdown) to produce a bundled output.
- **Package:** Distributed as an npm package (e.g., `npm install -g mem-cli` or `npx mem-cli`).
- **Future consideration:** Switch to Bun for distribution as a single executable binary.

---

## Open Questions

The following items have been explicitly identified as needing further design work.

### Closing Issues with Open Blockers

Should an issue with open blockers be allowed to close? This could lead to inconsistencies where a closed issue appears to depend on still-open blockers.

Options raised:
- Require a `--force` flag to close an issue with open blockers.
- Allow closing freely, but disallow transitioning from `open` to `in_progress` if blockers are open.

### `mem doctor` — Validation Suite

Undecided. Candidates discussed:
- Schema validation (every line matches the Issue type).
- Referential integrity (all referenced IDs exist).
- Depth check (no parent chain exceeds max depth).
- Duplicate ID detection.
- Invariant checks (e.g., `closed_at` ↔ `status` co-occurrence, relational mutual exclusivity).
- Orphan detection (children whose parents were hard-deleted).
- Cycle detection (circular parent chains or blocking loops).
