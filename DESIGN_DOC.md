# mem — Design Document

A structured, persistent memory system for task management that lives alongside the codebase. Designed for AI coding agents, auditable by humans.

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

#### `mem list`

List issues. Supports flags for:
- Filtering
- Sorting
- Limiting results
- Controlling output level (verbose, compact, extended metadata, etc.)

#### `mem show <id>`

Output a full issue. Supports flags for including related issues:
- `--children`
- `--parent`
- `--siblings`
- `--ancestors`
- `--family`
- (and potentially others)

#### `mem close <id>`

Close an issue.

- If the issue has open children, the `--force` flag must be provided. Without it, reject with a helpful error message.
- To close the issue **and** all children/descendants, include both `--force` and `--cascade`.
- During a cascade close, the status of all open children and descendants is set to `"closed"` and a note is appended: `"Parent/ancestor issue <issue-id> closed using --cascade"`.

#### `mem reopen <id>`

Reopen a closed issue.

- To also reopen children that were closed during a previous cascade operation, use `--cascade`. This searches for children/descendants containing the cascade-close note and reopens them.

#### `mem delete <id> [<id>...]`

Hard delete one or more issues.

- Accepts multiple IDs in a single invocation.
- If an issue has children, that specific deletion is rejected, but other IDs in the same invocation are still processed (partial success). Warnings are output for rejected operations.
- `--force` — Delete the issue and transparently unlink its children (children become root issues).
- `--force --cascade` — Delete the issue and its entire descendant tree.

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

Undecided. Options discussed:
- Plain text, no color.
- Colored terminal output with `--no-color` flag and TTY auto-detection.
- JSON output by default.
- Human-readable by default with a `--json` flag.

### Search Implementation

How `mem search` should work, what fields it searches, and what matching strategy it uses.

### Config File

Whether `.mem/config.json` is needed and what it would contain.

---

## Future Considerations

- Centralized cloud-based storage service, possibly with support for local caching. This would allow for a higher degree of parallelization of the agent's work. It would also open up the door for more complex collaboration features (e.g. `assignees`, `reviewers`, `in_review`, `merged`, `deployed`, etc.). It could also pave a path towards monetization.
  - If `mem` is operating in a distributed manner (i.e. like it is right now since it is a JSONL file checked into git, and git itself is a distributed system), then it's crucial to have a way of resolving conflicts. That's why we settled on JSONL. However, if `mem` is operating in a centralized manner (i.e. like a traditional issue tracker), then it's not nearly as crucial to have a way of resolving conflicts. Therefore, the storage format can and should be changed to a relational database, such as SQLite or PostgreSQL.
- The current focus is on JSON output by default. However, in the future we could add flags for different output formats, such as: `--md`, `--tree`, `--graph`, etc.
- Official support (or docs) for `git worktree`, multiple local repo clones, etc.
- Import functionality. Import issues from external sources, such as: Jira, GitHub, GitLab, etc. Or, import issues from one `mem` database to another.
- Architecture Decision Records (ADRs) for major decisions.
- Allowing more configuration, while still shipping with sensible defaults.
- Support for configuring custom invariants, constraints, state transitions, etc.
- Support for label whitelists, custom issue types
- Interactive CLI mode / guided wizard mode (for humans)
- `--help` flag for agent discoverability
