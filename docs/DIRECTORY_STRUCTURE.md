Below is the directory structure as envisioned when [DESIGN_DOC.md](./DESIGN_DOC.md) was first authored.

The actual directory structure may drift slightly from this as we are building out features.

```
mem/
├── src/
│   ├── index.ts                  # bin entry point — argv parsing, command dispatch
│   ├── commands/                 # Thin CLI handlers: parse flags → call core → format output
│   │   ├── init.ts
│   │   ├── prime.ts
│   │   ├── doctor.ts
│   │   ├── create.ts             # create issue | create epic
│   │   ├── list.ts               # list issues | list epics | list labels
│   │   ├── show.ts               # show issue | show epic
│   │   ├── delete.ts             # delete issue | delete epic
│   │   ├── set.ts                # set title | description | status | priority
│   │   ├── move.ts
│   │   ├── add.ts                # add blocker | relation | label | ac | note
│   │   ├── remove.ts             # remove blocker | relation | label | ac | note
│   │   ├── update.ts             # update ac | note
│   │   ├── link.ts               # link + unlink
│   │   ├── stats.ts
│   │   ├── search.ts
│   │   ├── count.ts
│   │   └── possible-dupes.ts
│   ├── core/                    # Pure business logic — no I/O, no CLI concerns
│   │   ├── lifecycle.ts         # Configurable status state machine, closed_at management
│   │   ├── epics.ts             # Epic–issue relationships, derived IssueSummary
│   │   ├── relationships.ts     # blocked_by, related_to, links, mutual exclusivity, cycle detection
│   │   ├── labels.ts            # Canonicalization, dedup, alphabetical sort
│   │   ├── query.ts             # Filter, sort, limit for issues and epics
│   │   ├── search.ts            # Substring matching, Jaccard similarity
│   │   └── config.ts            # Config loading and validation
│   ├── store/
│   │   ├── jsonl.ts             # Low-level JSONL read/write/replace/delete-line
│   │   └── store.ts             # High-level data access: findById, findAll, persist, etc.
│   ├── schema/
│   │   ├── types.ts             # Epic, Issue, ArrayItem, IssueSummary, config types
│   │   ├── validate.ts          # Field constraints, schema enforcement
│   │   └── id.ts                # Prefixed ID generation (ep-, is-, lb-, ac-, nt-) and format validation
│   ├── errors.ts                # Error codes enum, MemError class, factory helpers
│   └── output.ts                # JSON envelope formatting ({ data } / { success } / { error, message })
├── tests/
│   ├── unit/                    # Fast, isolated — mirrors src/ structure
│   │   ├── core/
│   │   │   ├── lifecycle.test.ts
│   │   │   ├── epics.test.ts
│   │   │   ├── relationships.test.ts
│   │   │   ├── config.test.ts
│   │   │   └── ...
│   │   ├── store/
│   │   │   └── jsonl.test.ts
│   │   └── schema/
│   │       ├── validate.test.ts
│   │       └── id.test.ts
│   └── integration/             # End-to-end — spawn `mem` CLI, assert stdout/stderr/exit code
│       ├── lifecycle.test.ts
│       ├── epics.test.ts
│       ├── relationships.test.ts
│       └── ...
├── docs/
│   └── DESIGN_DOC_V2.md
├── package.json
├── tsconfig.json
└── vitest.config.ts
```
