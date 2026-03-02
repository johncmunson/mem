```
mem/
├── src/
│   ├── index.ts                  # bin entry point — argv parsing, command dispatch
│   ├── commands/                 # Thin CLI handlers: parse flags → call core → format output
│   │   ├── init.ts
│   │   ├── prime.ts
│   │   ├── doctor.ts
│   │   ├── create.ts
│   │   ├── list.ts
│   │   ├── show.ts
│   │   ├── start.ts
│   │   ├── close.ts
│   │   ├── reopen.ts
│   │   ├── delete.ts
│   │   ├── set.ts               # set title | description | status | priority
│   │   ├── move.ts
│   │   ├── dep.ts               # dep add | dep remove
│   │   ├── link.ts              # link + unlink
│   │   ├── label.ts             # add label, remove label, list-labels
│   │   ├── ac.ts                # add ac, remove ac, update ac
│   │   ├── note.ts              # add note, remove note, update note
│   │   ├── ready.ts
│   │   ├── blocked.ts
│   │   ├── stats.ts
│   │   ├── search.ts
│   │   ├── count.ts
│   │   └── possible-dupes.ts
│   ├── core/                    # Pure business logic — no I/O, no CLI concerns
│   │   ├── lifecycle.ts         # Status state machine, cascade close/reopen
│   │   ├── hierarchy.ts         # Depth checks, cycle detection, tree traversal
│   │   ├── relationships.ts     # blocked_by, related_to, mutual exclusivity
│   │   ├── labels.ts            # Canonicalization, dedup, alphabetical sort
│   │   ├── query.ts             # Filter, sort, ready/blocked resolution
│   │   └── search.ts            # Substring matching, Jaccard similarity
│   ├── store/
│   │   ├── jsonl.ts             # Low-level JSONL read/write/replace/delete-line
│   │   └── store.ts             # High-level data access: findById, findAll, persist, etc.
│   ├── schema/
│   │   ├── types.ts             # Issue, ArrayItem, config types
│   │   ├── validate.ts          # Field constraints, schema enforcement
│   │   └── id.ts                # mem-XXXXXXXX generation and format validation
│   ├── errors.ts                # Error codes enum, MemError class, factory helpers
│   └── output.ts                # JSON envelope formatting ({ data } / { error, message })
├── tests/
│   ├── unit/                    # Fast, isolated — mirrors src/ structure
│   │   ├── core/
│   │   │   ├── lifecycle.test.ts
│   │   │   ├── hierarchy.test.ts
│   │   │   └── ...
│   │   ├── store/
│   │   │   └── jsonl.test.ts
│   │   └── schema/
│   │       ├── validate.test.ts
│   │       └── id.test.ts
│   └── integration/             # End-to-end — spawn `mem` CLI, assert stdout/stderr/exit code
│       ├── lifecycle.test.ts
│       ├── relationships.test.ts
│       └── ...
├── docs/
│   └── DESIGN_DOC.md
├── package.json
├── tsconfig.json
└── vitest.config.ts
```
