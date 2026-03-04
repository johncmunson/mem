# mem — Design Document

A structured, persistent memory system for task management that lives alongside the codebase. Designed for AI coding agents, auditable by humans.

> Note: "agent" here refers to any LLM that is equipped with a bash tool and has access to the mem CLI. Issuing commands, along with interpreting their responses, is not part of a deterministic workflow. Rather, it is part of an agentic process that is subject to the whims of the LLM.

---

## Table of Contents

- [Philosophy](#philosophy)
- [Storage](#storage)
- [Configuration](#configuration)
  - [Statuses](#statuses)
  - [Default Status](#default-status)
  - [Blocker Enforcement](#blocker-enforcement)
  - [Allowed Labels](#allowed-labels)
  - [Config Validation](#config-validation)
- [Schema](#schema)
  - [Epics](#epics)
  - [Issues](#issues)
  - [Epic–Issue Relationship](#epicissue-relationship)
  - [Derived Epic Progress](#derived-epic-progress)
- [ID Format](#id-format)
- [Relationships](#relationships)
  - [Blockers (`blocked_by`)](#blockers-blocked_by)
  - [One-Way Relations (`related_to`)](#one-way-relations-related_to)
  - [Bidirectional Links](#bidirectional-links)
- [CLI](#cli)
- [Commands](#commands)
  - [System Commands](#system-commands)
    - [`mem init`](#mem-init)
    - [`mem prime`](#mem-prime)
    - [`mem doctor`](#mem-doctor)
  - [Creating Entities](#creating-entities)
    - [`mem create issue`](#mem-create-issue)
    - [`mem create epic`](#mem-create-epic)
  - [Listing Entities](#listing-entities)
    - [`mem list issues`](#mem-list-issues)
    - [`mem list epics`](#mem-list-epics)
    - [`mem list labels`](#mem-list-labels)
  - [Showing Entities](#showing-entities)
    - [`mem show issue`](#mem-show-issue)
    - [`mem show epic`](#mem-show-epic)
  - [Deleting Entities](#deleting-entities)
    - [`mem delete issue`](#mem-delete-issue)
    - [`mem delete epic`](#mem-delete-epic)
  - [Field Mutations](#field-mutations)
    - [`mem set title`](#mem-set-title)
    - [`mem set description`](#mem-set-description)
    - [`mem set status`](#mem-set-status)
    - [`mem set priority`](#mem-set-priority)
    - [`mem move`](#mem-move)
  - [Blockers](#blockers)
    - [`mem add blocker`](#mem-add-blocker)
    - [`mem remove blocker`](#mem-remove-blocker)
  - [Relations](#relations)
    - [`mem add relation`](#mem-add-relation)
    - [`mem remove relation`](#mem-remove-relation)
  - [Links](#links)
    - [`mem link`](#mem-link)
    - [`mem unlink`](#mem-unlink)
  - [Labels](#labels)
    - [`mem add label`](#mem-add-label)
    - [`mem remove label`](#mem-remove-label)
  - [Acceptance Criteria](#acceptance-criteria)
    - [`mem add ac`](#mem-add-ac)
    - [`mem remove ac`](#mem-remove-ac)
    - [`mem update ac`](#mem-update-ac)
  - [Notes](#notes)
    - [`mem add note`](#mem-add-note)
    - [`mem remove note`](#mem-remove-note)
    - [`mem update note`](#mem-update-note)
  - [Querying & Analysis](#querying--analysis)
    - [`mem stats`](#mem-stats)
    - [`mem search`](#mem-search)
    - [`mem count`](#mem-count)
    - [`mem possible-dupes`](#mem-possible-dupes)
  - [Tabled](#tabled)
    - [`mem ready`](#mem-ready)
    - [`mem blocked`](#mem-blocked)

---

## Philosophy

- **Agent-primary, human-auditable.** Agents do the heavy lifting — creating, updating, and querying issues via the CLI. Humans can inspect, override, and audit at any time.
- **Agents interact via CLI only.** No direct file manipulation; all reads and writes go through `mem` commands.
- **Two primitives: epics and issues.** Epics are lightweight containers for grouping related issues and holding high-level context. Issues are the units of work. There is no deeper nesting — the model is deliberately flat.
- **Configurable over conventional.** Status workflows, blocker enforcement rules, and defaults are defined in `config.json` rather than hardcoded. The system adapts to the project's process, not the other way around.
- **Git is the audit log.** The on-disk file represents current truth. History, accountability, and recoverability are provided by git.

---

## Storage

### Format

A single [JSONL](https://jsonlines.org/) file: `.mem/issues.jsonl`

One entity per line. Each line is a complete, self-contained JSON object representing the current state of an epic or issue. A `type` discriminator field (`"epic"` or `"issue"`) distinguishes the two entity types within the same file.

### Why JSONL

- **Lightweight and portable.** A single text file with no runtime dependencies.
- **Merge-conflict friendly.** Git's line-based merge handles JSONL naturally. Append-only operations (new entities) almost never conflict. Edits to different entities (different lines) merge cleanly.
- **Loved by both agents and humans.** JSON is a universal data format that is easy to read and write for both humans and machines.
- **SQLite was considered and rejected.** SQLite has real advantages (indexing, querying, ACID), but these don't matter at the scale of a project issue tracker for small to medium-sized projects. The dealbreaker: SQLite is a binary format, so git treats the entire file as opaque. Two branches that each add an issue produce an unresolvable conflict without custom tooling.

### Mutation Strategy

- **In-place updates.** When an entity is mutated, its line in the JSONL file is replaced.
  - Persisted state equals view state — no event replay needed.
  - Simpler to implement
  - Reading is trivial, no parsing required
  - Diffs are easier to read and resolve
  - No replay/compaction machinery necessary
- **Hard deletes allowed.** Removing a line from the file permanently deletes the entity.
  - Git history preserves the deleted entity if recovery is needed
  - Provides a mechanism for taming context explosion when entities are made in error or are truly no longer relevant
  - Obviates the need for a "soft delete" state

### Location

The `.mem/` directory lives at the project root as a dotfile, committed to git.

```
.mem/
├── issues.jsonl
└── config.json
```

---

## Configuration

`.mem/config.json` controls the status workflow, blocker enforcement, and allowed labels. It is created by `mem init` and read at the start of every command that touches the database.

### Full Shape

```json
{
  "default_status": "backlog",
  "statuses": [
    { "name": "backlog" },
    { "name": "on_deck" },
    { "name": "in_progress" },
    { "name": "review" },
    { "name": "closed", "terminal": true },
    { "name": "wont_fix", "terminal": true }
  ],
  "enforce_blockers": ["in_progress", "review", "closed"],
  "labels": ["bug", "feature", "security", "backend", "frontend"]
}
```

### Statuses

The `statuses` array defines the complete set of valid issue statuses. Each entry has a required `name` and an optional `terminal` flag.

**Array ordering.** Position in the array defines the canonical sort order for status-based sorting in commands like `mem list issues`. The first status in the array sorts highest; the last sorts lowest.

**Terminal statuses.** Statuses marked `terminal: true` indicate "done." This metadata drives two derived behaviors:

1. **Blocker resolution.** A blocking issue is considered resolved when it reaches a terminal status.
2. **Epic completeness.** An epic's derived `all_terminal` flag is `true` when every child issue is in a terminal status.

**Inference rule.** If no status in the array is explicitly marked `terminal`, the last status is inferred as terminal. This means a bare list like `["todo", "doing", "done"]` works out of the box — `"done"` is implicitly terminal.

### Default Status

`default_status` specifies which status new issues are created with. Must reference a `name` present in the `statuses` array.

### Blocker Enforcement

`enforce_blockers` is an optional top-level field containing an array of status names. It controls whether blockers are advisory or enforced.

- **Absent or empty array:** Blockers are advisory only. They are recorded and visible but never prevent status transitions.
- **Non-empty array:** Strict enforcement is enabled. An issue cannot transition _into_ any of the listed statuses while it has unresolved blockers (i.e., blocking issues that have not yet reached a terminal status).

Key rules:

- Enforcement is a **gate on transitions**, not a continuous invariant. If an issue is already in a guarded status and a new blocker is added afterward, the issue stays where it is. The blocker is recorded and visible, but the system does not retroactively force the issue backward.
- When strict enforcement is enabled, there is **no `--force` override**. The enforcement is absolute.
- If a user enables `enforce_blockers` and existing issues are already in violation (e.g., an issue is `in_progress` with unresolved blockers), `mem doctor` detects and reports the violations. The enforcement applies to future transitions only — existing violations are grandfathered until the next relevant mutation.

### Allowed Labels

`labels` is an optional top-level field containing an array of strings. When present, it defines the complete set of labels that may be applied to issues and epics.

- **Absent or omitted:** Labels are unrestricted. Any string (subject to per-label length constraints) may be used.
- **Present (even if empty):** Only labels in the configured list may be added. Any `mem add label` command whose value is not in the list is rejected with `LABEL_NOT_ALLOWED`.

**Impact on filters and label-aware commands.** When `labels` is configured, commands that accept a `--label` filter (`mem list issues`, `mem list epics`, `mem search`, `mem count`) validate the provided value against the configured list and reject unrecognized labels with `LABEL_NOT_ALLOWED`. This prevents queries against labels that cannot exist.

**Impact on `mem list labels`.** When `labels` is configured, `mem list labels` reports on the configured set: every allowed label is included in the output with its usage count (including `0` for labels not yet applied to any entity). Labels present in the data but absent from the configured list are excluded from the output — `mem doctor` is the mechanism for surfacing those.

**Stale labels after config changes.** If the `labels` list is narrowed (labels removed), entities that already carry a now-disallowed label are not retroactively mutated. The existing labels remain in the data. `mem doctor` detects and reports these violations. The labels can then be manually removed via `mem remove label`.

### Config Validation

The following rules are enforced whenever config is loaded:

- Minimum two statuses required. A single-status config is invalid.
- Status names must be unique within the `statuses` array.
- `default_status` must reference a `name` present in the `statuses` array.
- Every entry in `enforce_blockers` must reference a `name` present in the `statuses` array. An unrecognized name is a config validation error.
- `default_status` must not reference a `terminal` status.
- If `labels` is present, it must be an array of strings. Each entry must be lowercase, contain no spaces, and be at most 50 characters. Entries must be unique — duplicate label names are a config validation error.

---

## Schema

```ts
type ArrayItem = { id: string; value: string }
```

### Epics

```ts
type Epic = {
  type: "epic"
  id: string // ep-XXXXXXXX
  title: string
  description?: string
  labels?: ArrayItem[]
  notes?: ArrayItem[]
  created_at: string // RFC 3339
  updated_at?: string // RFC 3339; absent at creation, required after first mutation
}
```

Epics are lightweight containers for grouping related issues and holding high-level context. They are **not** units of work. Epics have no `status`, no `priority`, no `blocked_by`, no `related_to`, no `acceptance_criteria`, and no `closed_at`.

### Issues

```ts
type Issue = {
  type: "issue"
  id: string // is-XXXXXXXX
  title: string // max 300 chars
  description?: string // max 2500 chars
  status: string // must be a name from the configured statuses
  priority: number // 0–4 (0 = critical, 4 = low)
  epic_id?: string // optional reference to parent epic (ep-XXXXXXXX)
  acceptance_criteria?: ArrayItem[] // max 15 entries, max 300 chars each
  labels?: ArrayItem[] // max 10 entries, deduped and sorted canonically
  notes?: ArrayItem[] // max 30 entries, max 500 chars each
  blocked_by?: string[] // IDs of blocking issues
  related_to?: string[] // IDs for one-way or bidirectional issue references
  created_at: string // RFC 3339
  updated_at?: string // RFC 3339; absent at creation, required after first mutation
  closed_at?: string // RFC 3339; set on transition to terminal status, removed on transition out
}
```

### Epic–Issue Relationship

Issues may optionally belong to an epic via `epic_id`. The relationship is flat:

- There is no nesting of epics within epics.
- There is no nesting of issues within issues.
- An issue belongs to at most one epic.

`mem move <issue-id> <epic-id>` assigns an issue to an epic. `mem move <issue-id> --unset` removes the assignment, making the issue standalone. These are the only mutations for `epic_id`.

### Derived Epic Progress

Epic progress is never stored. It is computed on the fly and surfaced as an `issue_summary` whenever an epic is shown or listed.

```ts
type IssueSummary = {
  total: number
  by_status: Record<string, number>
  all_terminal: boolean
}
```

| Field          | Description                                                                                             |
| -------------- | ------------------------------------------------------------------------------------------------------- |
| `total`        | Count of issues belonging to the epic.                                                                  |
| `by_status`    | Breakdown of issue counts keyed by status name. Only statuses with count > 0 are included.              |
| `all_terminal` | `true` when every issue in the epic is in a terminal status. Vacuously `true` for epics with no issues. |

---

## ID Format

Every entity and sub-entity has a prefixed ID that makes it instantly recognizable and distinguishes entity types at a glance:

| Type                | Prefix |
| ------------------- | ------ |
| Epics               | `ep-`  |
| Issues              | `is-`  |
| Labels              | `lb-`  |
| Acceptance criteria | `ac-`  |
| Notes               | `nt-`  |

The hash segment after the prefix uses adaptive length and base-36 encoding. See [ID_GENERATION.md](./ID_GENERATION.md) for the full generation algorithm, adaptive length rules, uniqueness guarantees, and retry policy.

---

## Relationships

Three kinds of inter-issue relationships exist. All three are between issues only — epics do not participate in the relationship graph.

| Field        | Semantics                                                          | Managed by                                 |
| ------------ | ------------------------------------------------------------------ | ------------------------------------------ |
| `blocked_by` | Dependency — this issue cannot proceed until blockers are resolved | `mem add blocker` / `mem remove blocker`   |
| `related_to` | Loose, informational one-way reference                             | `mem add relation` / `mem remove relation` |
| `related_to` | Bidirectional reference (both issues reference each other)         | `mem link` / `mem unlink`                  |

**Mutual exclusivity.** A given issue ID may appear in at most one of `blocked_by` or `related_to` for any single issue. If `is-a1b2c3d4` appears in issue A's `blocked_by`, it must not also appear in A's `related_to`, and vice versa.

### Blockers (`blocked_by`)

`blocked_by` records which issues must be resolved before this issue can proceed. A blocker is considered **resolved** when the blocking issue reaches a terminal status (as defined in `config.json`).

- An issue cannot block itself.
- Adding a dependency must not create a blocking cycle (direct or transitive). If B is already blocked by A, then adding A blocked-by B would create the cycle A → B → A and is rejected.
- Whether unresolved blockers actually prevent status transitions depends on the `enforce_blockers` config. See [Blocker Enforcement](#blocker-enforcement).

### One-Way Relations (`related_to`)

`mem add relation A B` adds a one-way reference from A to B. Issue B is unaware of A — nothing is written to B's record. This is useful for "see also" pointers where the relationship is meaningful in one direction.

- An issue cannot be related to itself.
- The target issue must exist.
- The target must not already be in the source's `related_to` array.
- Mutual exclusivity with `blocked_by` is enforced: the target must not appear in the source's `blocked_by`.

Removed with `mem remove relation A B`, which removes B from A's `related_to`.

### Bidirectional Links

`mem link A B` adds a bidirectional reference — both A and B's `related_to` arrays are updated. `mem unlink A B` removes the reference from both sides.

Bidirectional links use the same `related_to` storage as one-way relations. The distinction is purely at the command level: `mem link` writes two `related_to` entries (one on each issue); `mem add relation` writes one. Once written, there is no stored marker distinguishing a bidirectional link from two coincidental one-way relations.

Validation for `mem link A B`:

- Both issues must exist. Neither may reference itself.
- Mutual exclusivity with `blocked_by` is enforced in both directions: B must not appear in A's `blocked_by`, and A must not appear in B's `blocked_by`.
- If the reverse link already exists (A is already in B's `related_to`), the reverse write is silently skipped — only the primary direction is required to be new.
- Both directions are validated upfront. If any validation fails, the entire command is rejected and nothing is written.

---

## CLI

### Invocation

```
mem <command> [subcommand] [options] [arguments]
```

Subcommand style (e.g., `mem create issue`, `mem set title`, `mem add blocker`). This leaves room for non-entity commands like `mem init`, `mem prime`, `mem doctor`.

### Agent Interaction

Agents interact exclusively through the CLI. They invoke `mem` commands the same way a human would. No direct file manipulation.

### Response Conventions

All commands that produce structured output use JSON on **stdout** with exit code **0**.

**Success envelopes:**

Commands that return meaningful data use a `data` wrapper:

```json
{ "data": { ... } }
```

Commands where there is nothing meaningful to return (mutations, removals) use:

```json
{ "success": true }
```

A `data` field may be added alongside `success` when there is side-effect metadata to report (e.g., cleaned-up references on delete):

```json
{ "success": true, "data": { "unlinked": ["is-e5f6a7b8"] } }
```

Summary by command type:

- **Create commands** — `{ "data": { "id": "..." } }`. The generated ID is the one piece of information the caller doesn't already have.
- **Add sub-entity commands** (`add label`, `add ac`, `add note`) — `{ "data": { "<type>_id": "..." } }`. Returns the generated sub-entity ID.
- **Mutations and removals** — `{ "success": true }`. The caller already knows what entity it acted on.
- **Deletes** — `{ "success": true, "data": { ... } }`. Includes side-effect information such as cleaned-up references.
- **Query commands** — `{ "data": { ... } }` or `{ "data": [ ... ] }`. Returns the matching results.

**Error envelope (stderr, non-zero exit):**

```json
{ "error": "ERROR_CODE", "message": "Human-readable explanation" }
```

`error` is a machine-readable code for programmatic matching. `message` is a human-readable explanation. The error object may carry additional keys specific to the error code (e.g., a `blockers` array on `BLOCKED`).

### Common Error Codes

The following error codes apply broadly and are **not** repeated in per-command documentation:

| Code                  | Trigger                                                                                         |
| --------------------- | ----------------------------------------------------------------------------------------------- |
| `NOT_INITIALIZED`     | `.mem/` directory not found; run `mem init` first                                               |
| `VALIDATION_ERROR`    | A field value fails schema constraints, a malformed ID, or an invalid flag value                |
| `REFERENCE_NOT_FOUND` | A referenced entity (issue, epic, sub-entity) does not exist                                    |
| `INPUT_ERROR`         | Malformed JSON via `--json`, mutually exclusive flags combined, or missing required arguments   |
| `LABEL_NOT_ALLOWED`   | A label value is not in the configured `labels` list. Only applies when `labels` is configured. |

Only **additional** error codes beyond these five are listed per command.

---

## Commands

### System Commands

#### `mem init`

Initializes `.mem/issues.jsonl` and `.mem/config.json`.

**Idempotent.** If `.mem/` already exists, creates any missing files and leaves existing files untouched. Always exits 0. Safe to run repeatedly in setup scripts, onboarding docs, and CI pipelines.

#### `mem prime`

Outputs a prompt intended for agent consumption. Contains instructions, guidance, and common workflows for interacting with mem, tailored to the current `config.json` (e.g., available statuses, enforcement rules).

#### `mem doctor`

Performs validations and integrity checks on the database.

Checks include:

- Schema validation (every line matches the `Epic` or `Issue` type)
- Referential integrity (all `epic_id`, `blocked_by`, `related_to` references resolve)
- Duplicate ID detection (across all entity and sub-entity IDs)
- Invariant checks (`closed_at` ↔ terminal status co-occurrence, `blocked_by`/`related_to` mutual exclusivity)
- Blocking cycle detection
- `enforce_blockers` violation detection (issues currently in violation of enforcement rules)
- Allowed-label violation detection (entities carrying labels not present in the configured `labels` list, when `labels` is configured)
- Config validation

---

### Creating Entities

#### `mem create issue`

Create a new issue.

```
mem create issue --title "..." [--description "..."] [--priority N] [--status S] [--epic <epic-id>]
mem create issue --json '{ "title": "...", ... }'
```

If a field is not provided, defaults apply: `status` uses `default_status` from config, `priority` defaults to `4` (low), others are absent. `--json` and individual field flags are mutually exclusive.

**Response:**

```json
{ "data": { "id": "is-a1b2c3d4" } }
```

**Additional error codes:** `DUPLICATE_TITLE` — an issue within the same scope (same epic, or among standalone issues) already has this title.

#### `mem create epic`

Create a new epic.

```
mem create epic --title "..." [--description "..."]
mem create epic --json '{ "title": "...", ... }'
```

**Response:**

```json
{ "data": { "id": "ep-7f3a9c01" } }
```

**Additional error codes:** `DUPLICATE_TITLE` — an epic with this title already exists.

---

### Listing Entities

#### `mem list issues`

List issues with filtering, sorting, limiting, and output level control. Different filters are ANDed together, and the repeatable filters can be used to OR within that filter.

**Filtering:**

| Flag                 | Description                                                                                                    |
| -------------------- | -------------------------------------------------------------------------------------------------------------- |
| `--status <value>`   | Filter by status (must be a configured status name) (repeatable, ORed)                                         |
| `--priority <value>` | Filter by priority (`0`–`4`) (repeatable, ORed)                                                                |
| `--label <label>`    | Filter to issues carrying this label (repeatable, ORed). Must be in the configured `labels` list when present. |
| `--epic <id>`        | Filter to issues belonging to a specific epic                                                                  |
| `--no-epic`          | Filter to standalone issues (no `epic_id`)                                                                     |

`--epic` and `--no-epic` are mutually exclusive. Multiple filters are ANDed together.

**Sorting:**

| Flag             | Description                                                        |
| ---------------- | ------------------------------------------------------------------ |
| `--sort <field>` | Sort by: `created_at`, `updated_at`, `priority`, `status`, `title` |
| `--asc`          | Sort ascending                                                     |
| `--desc`         | Sort descending                                                    |

Default sort is `created_at` descending. `--asc` and `--desc` are mutually exclusive. If neither is provided, `priority` defaults ascending (critical first); all others default descending.

No default limit — all matching issues are returned unless `--limit <n>` is specified.

**Response:**

```json
{
  "data": [
    {
      "id": "is-a1b2c3d4",
      "title": "Implement auth middleware",
      "description": "Add JWT validation",
      "epic_id": "ep-7f3a9c01",
      "status": "backlog",
      "priority": 2,
      "counts": { "labels": 2, "notes": 1, "acceptance_criteria": 2 }
    },
    {
      "id": "is-e5f6a7b8",
      "title": "Fix login redirect loop",
      "description": null,
      "epic_id": null,
      "status": "in_progress",
      "priority": 3,
      "counts": { "labels": 0, "notes": 0, "acceptance_criteria": 0 }
    }
  ]
}
```

Empty `data` array when no issues match.

#### `mem list epics`

List epics. Each epic includes its derived `issue_summary`.

**Filtering:**

| Flag              | Description                                                                                                   |
| ----------------- | ------------------------------------------------------------------------------------------------------------- |
| `--label <label>` | Filter to epics carrying this label (repeatable, ORed). Must be in the configured `labels` list when present. |
| `--empty`         | Filter to epics with no child issues                                                                          |
| `--open`          | Filter to epics that have open child issues (i.e. not terminal) (includes empty epics)                        |
| `--closed`        | Filter to epics whose child issues are all terminal                                                           |

`--open`, and `--closed` are mutually exclusive.

**Sorting:**

| Flag             | Description                                  |
| ---------------- | -------------------------------------------- |
| `--sort <field>` | Sort by: `created_at`, `updated_at`, `title` |
| `--asc`          | Sort ascending                               |
| `--desc`         | Sort descending                              |

Default sort is `created_at` descending. No default limit unless `--limit <n>` is specified.

**Response:**

```json
{
  "data": [
    {
      "id": "ep-7f3a9c01",
      "title": "Auth overhaul",
      "description": "Revamp the authentication system",
      "issue_summary": {
        "total": 5,
        "by_status": { "backlog": 2, "in_progress": 1, "closed": 2 },
        "all_terminal": false
      }
    }
  ]
}
```

#### `mem list labels`

List labels with usage counts, sorted alphabetically.

**Behavior depends on config:**

- **`labels` not configured:** Lists all distinct labels in use across all entities. Labels with zero usage are not shown.
- **`labels` configured:** Lists every label in the configured allowed list, including those with a count of `0`. Labels present in the data but absent from the configured list are excluded — use `mem doctor` to find those.

**Response:**

```json
{
  "data": [
    { "label": "backend", "count": 5 },
    { "label": "bug", "count": 3 },
    { "label": "feature", "count": 0 },
    { "label": "frontend", "count": 0 },
    { "label": "security", "count": 2 }
  ]
}
```

Empty `data` array when no labels exist (unconfigured) or when the configured list is empty. Use `--open` to filter to labels that are used on open (i.e. not terminal) issues and epics.
Use `--closed` to filter to labels that are used on closed (i.e. terminal) issues and epics. `--open` and `--closed` are mutually exclusive.

---

### Showing Entities

#### `mem show issue <id>`

Show the complete state of a single issue, including all schema fields.

**Relationship flags (optional):**

| Flag          | Description                                                         |
| ------------- | ------------------------------------------------------------------- |
| `--blockers`  | Include issues that block this issue (`blocked_by` references)      |
| `--blocking`  | Include issues that this issue blocks (reverse `blocked_by` lookup) |
| `--relations` | Include related issues (`related_to` references)                    |

When no relationship flags are provided, only the issue itself is returned. Each flag adds a corresponding key to the response. Related issues use the same representation as `mem list issues`.

**Response (with `--blockers`):**

```json
{
  "data": {
    "id": "is-a1b2c3d4",
    "title": "Implement auth middleware",
    "...": "...all issue fields...",
    "blockers": [
      {
        "id": "is-b5a6c7d8",
        "title": "Set up JWT keys",
        "description": "Generate and store RS256 key pair",
        "epic_id": "ep-7f3a9c01",
        "status": "in_progress",
        "priority": 1,
        "counts": { "labels": 1, "notes": 0, "acceptance_criteria": 2 }
      }
    ]
  }
}
```

#### `mem show epic <id>`

Show the complete state of an epic, including all schema fields and its derived `issue_summary`.

**Flags (optional):**

| Flag       | Description                                                                 |
| ---------- | --------------------------------------------------------------------------- |
| `--issues` | Include the list of child issues (same representation as `mem list issues`) |

**Response (with `--issues`):**

```json
{
  "data": {
    "id": "ep-7f3a9c01",
    "title": "Auth overhaul",
    "description": "Revamp the authentication system",
    "labels": [],
    "notes": [],
    "created_at": "2026-02-20T14:30:00Z",
    "issue_summary": {
      "total": 2,
      "by_status": { "backlog": 1, "closed": 1 },
      "all_terminal": false
    },
    "issues": [
      {
        "id": "is-a1b2c3d4",
        "title": "Implement auth middleware",
        "description": "Add JWT validation",
        "epic_id": "ep-7f3a9c01",
        "status": "backlog",
        "priority": 2,
        "counts": { "labels": 2, "notes": 1, "acceptance_criteria": 2 }
      },
      {
        "id": "is-e5f6a7b8",
        "title": "Migrate session store",
        "description": null,
        "epic_id": "ep-7f3a9c01",
        "status": "closed",
        "priority": 3,
        "counts": { "labels": 0, "notes": 0, "acceptance_criteria": 0 }
      }
    ]
  }
}
```

---

### Deleting Entities

#### `mem delete issue <id>`

Hard-delete an issue. Any `blocked_by` or `related_to` references on other issues that pointed to the deleted issue are transparently cleaned up.

**Response:**

```json
{ "success": true, "data": { "unlinked": ["is-e5f6a7b8"] } }
```

`unlinked` lists issues that had references to the deleted issue removed. Empty array if none.

#### `mem delete epic <id>`

Hard-delete an epic **and all of its child issues**. No `--force` required. Any `blocked_by` or `related_to` references on other issues that pointed to the deleted child issues are transparently cleaned up.

**Response:**

```json
{
  "success": true,
  "data": {
    "deleted_issues": ["is-a1b2c3d4", "is-b5a6c7d8"],
    "unlinked": ["is-e5f6a7b8"]
  }
}
```

`deleted_issues` lists the child issues that were cascade-deleted. `unlinked` lists surviving issues that had references cleaned up. Both are empty arrays when nothing was affected.

---

### Field Mutations

These commands update a single field on an entity and set `updated_at`. Unless otherwise noted, the success response is `{ "success": true }`.

#### `mem set title <id> <title>`

Set the title of an issue or epic.

**Additional error codes:** `DUPLICATE_TITLE`.

#### `mem set description <id> <description>`

Set the description of an issue or epic.

#### `mem set status <id> <status>`

Set the status of an issue. This is the **sole** status mutation command — there is no `mem start`, `mem close`, or `mem reopen`.

- The value must be a configured status name.
- If `enforce_blockers` is active and the target status is in the enforcement list, the issue must have no unresolved blockers. There is no `--force` override.
- Transitioning **to** a terminal status sets `closed_at` to the current timestamp.
- Transitioning **from** a terminal status removes `closed_at`.
- Setting status to its current value is rejected.

**Additional error codes:** `NO_CHANGE`, `BLOCKED` — issue has unresolved blockers and the target status is in `enforce_blockers`.

#### `mem set priority <id> <priority>`

Set the priority of an issue. Value must be `0`–`4`.

#### `mem move <id> <epic-id>`

Assign an issue to an epic, or remove it from its current epic.

```
mem move is-a1b2c3d4 ep-7f3a9c01
mem move is-a1b2c3d4 --unset
```

`--unset` removes the issue's `epic_id`, making it standalone. `--unset` and `<epic-id>` are mutually exclusive. Moving to the current epic, or `--unset` on a standalone issue, is rejected.

Moving an issue changes its title-uniqueness scope. If the target scope (the destination epic, or standalone issues when using `--unset`) already contains an issue with the same title, the move is rejected with `DUPLICATE_TITLE`.

**Additional error codes:** `NO_CHANGE`, `DUPLICATE_TITLE`.

---

### Blockers

Success response for both commands: `{ "success": true }`.

#### `mem add blocker <id> <blocker-id>`

Add a blocking dependency. Appends `blocker-id` to the issue's `blocked_by` and sets `updated_at`.

- Both issues must exist. An issue cannot block itself.
- Must not already be in `blocked_by`.
- Must not create a blocking cycle (direct or transitive).
- Mutual exclusivity: `blocker-id` must not appear in the issue's `related_to`.

**Additional error codes:** `SELF_REFERENCE`, `ALREADY_EXISTS`, `CYCLE_DETECTED`, `MUTUAL_EXCLUSIVITY`.

#### `mem remove blocker <id> <blocker-id>`

Remove a blocking dependency. Removes `blocker-id` from the issue's `blocked_by` and sets `updated_at`.

**Additional error codes:** `ENTRY_NOT_FOUND` — the blocker is not in the issue's `blocked_by`.

---

### Relations

Success response for both commands: `{ "success": true }`.

#### `mem add relation <id> <target-id>`

Add a one-way reference from `<id>` to `<target-id>`. The target issue is unaware — nothing is written to its record.

- Both issues must exist. An issue cannot reference itself.
- Must not already be in `related_to`.
- Mutual exclusivity: `target-id` must not appear in the issue's `blocked_by`.

**Additional error codes:** `SELF_REFERENCE`, `ALREADY_EXISTS`, `MUTUAL_EXCLUSIVITY`.

#### `mem remove relation <id> <target-id>`

Remove a one-way reference. Removes `target-id` from the issue's `related_to` and sets `updated_at`.

**Additional error codes:** `ENTRY_NOT_FOUND` — the target is not in the issue's `related_to`.

---

### Links

Success response for both commands: `{ "success": true }`.

#### `mem link <id-a> <id-b>`

Add a bidirectional reference. Both issues' `related_to` arrays are updated.

- Both issues must exist. Neither may reference itself.
- Mutual exclusivity with `blocked_by` is enforced in both directions.
- If the reverse link already exists (A is already in B's `related_to`), the reverse write is silently skipped — only the primary direction is required to be new.
- Validated atomically: if any check fails, nothing is written.

**Additional error codes:** `SELF_REFERENCE`, `ALREADY_EXISTS`, `MUTUAL_EXCLUSIVITY`.

#### `mem unlink <id-a> <id-b>`

Remove a bidirectional reference. Both issues' `related_to` arrays are updated. If the reverse entry doesn't exist, the reverse removal is silently skipped — only the primary direction is required to exist.

**Additional error codes:** `ENTRY_NOT_FOUND` — `<id-b>` is not in `<id-a>`'s `related_to`.

---

### Labels

#### `mem add label <id> <label>`

Add a label to an issue or epic. Labels must be lowercase and contain no spaces; violations are rejected with `VALIDATION_ERROR`. Duplicates are rejected. The `labels` array is kept sorted alphabetically after insertion. Max 10 labels per entity, max 50 characters each.

**Response:**

```json
{ "data": { "label_id": "lb-5e6f" } }
```

**Additional error codes:** `DUPLICATE_LABEL`, `LIMIT_EXCEEDED`.

#### `mem remove label <id> <label-id>`

Remove a label from an issue or epic by its sub-entity ID and set `updated_at`.

**Response:** `{ "success": true }`

**Additional error codes:** `ENTRY_NOT_FOUND`.

---

### Acceptance Criteria

Acceptance criteria exist on issues only (not epics).

#### `mem add ac <id> <text>`

Add an acceptance criterion. Max 15 per issue, max 300 characters each.

**Response:**

```json
{ "data": { "ac_id": "ac-1a2b" } }
```

**Additional error codes:** `LIMIT_EXCEEDED`.

#### `mem remove ac <id> <ac-id>`

Remove an acceptance criterion by its sub-entity ID and set `updated_at`.

**Response:** `{ "success": true }`

**Additional error codes:** `ENTRY_NOT_FOUND`.

#### `mem update ac <id> <ac-id> <new-text>`

Replace the text of an existing acceptance criterion and set `updated_at`. Identical text is rejected.

**Response:** `{ "success": true }`

**Additional error codes:** `ENTRY_NOT_FOUND`, `NO_CHANGE`.

---

### Notes

Notes exist on both issues and epics.

#### `mem add note <id> <text>`

Add a note. Max 30 per entity, max 500 characters each.

**Response:**

```json
{ "data": { "note_id": "nt-9c0d" } }
```

**Additional error codes:** `LIMIT_EXCEEDED`.

#### `mem remove note <id> <note-id>`

Remove a note by its sub-entity ID and set `updated_at`.

**Response:** `{ "success": true }`

**Additional error codes:** `ENTRY_NOT_FOUND`.

#### `mem update note <id> <note-id> <new-text>`

Replace the text of an existing note and set `updated_at`. Identical text is rejected.

**Response:** `{ "success": true }`

**Additional error codes:** `ENTRY_NOT_FOUND`, `NO_CHANGE`.

---

### Querying & Analysis

#### `mem stats`

Aggregate statistics about the database. No flags.

**Response:**

```json
{
  "data": {
    "issues": {
      "total": 24,
      "by_status": { "backlog": 8, "in_progress": 3, "closed": 13 }
    },
    "epics": {
      "total": 4,
      "all_terminal": 1
    }
  }
}
```

| Field                | Description                                                               |
| -------------------- | ------------------------------------------------------------------------- |
| `issues.total`       | Total number of issues                                                    |
| `issues.by_status`   | Count per configured status. All configured statuses are present as keys. |
| `epics.total`        | Total number of epics                                                     |
| `epics.all_terminal` | Number of epics whose `all_terminal` is `true`                            |

#### `mem search <query>`

Full-text case-insensitive substring search across issues. By default, all text fields are searched: `title`, `description`, `notes` (values), and `acceptance_criteria` (values).

| Flag              | Description                                                                                            |
| ----------------- | ------------------------------------------------------------------------------------------------------ |
| `--field <field>` | Restrict to specific fields (repeatable, ORed): `title`, `description`, `notes`, `acceptance_criteria` |

Supports the same filter, sort, and limit flags as `mem list issues`. Filters are ANDed with the text match.

**Response:** Same shape as `mem list issues`.

#### `mem count`

Count issues matching filter criteria. Supports the same filter flags as `mem list issues`. When no filters are provided, returns the total count of all issues.

**Response:**

```json
{ "data": { "count": 14 } }
```

#### `mem possible-dupes`

Identify potential duplicate issues using similarity analysis (e.g., Jaccard similarity on tokenized titles and descriptions). Outputs candidate pairs for the agent or user to review.

> **Open:** The specific similarity implementation and thresholds are undecided.

---

### Tabled

The following commands are tabled for future consideration. They were defined in V1 in terms of hardcoded statuses (`open`, `in_progress`, `closed`) and need rethinking to work with configurable statuses. They may be resurrected as config-aware queries in the future.

#### `mem ready`

Would output issues that are ready to be worked on — not blocked, in a non-terminal status, with all blockers resolved. Requires a config-aware definition of "ready."

#### `mem blocked`

Would output issues that are currently blocked — have at least one unresolved blocker. Requires a config-aware definition of which statuses are relevant.
