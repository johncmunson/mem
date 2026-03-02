Please read @DESIGN_DOC.md. Avoid reading other files in this repo, as those should be considered speculative notes for hypothetical future work.

Thus far, much effort has been put into designing exactly which commands should be included in mem CLI. However, comparatively little work has been done towards designing what command output should look like, how it should be structured, what channels should be utilized and for what purposes (stdout vs stderr), etc.

I've begun work on this effort below in the Notes section. However, the primary concern of designing response structure has not yet been addressed.

**Your task** is to design a cohesive response structure for all primary mem cli commands that read or write issues. Special commands like `mem doctor` or `mem prime` may be ignored for the time being. Strive for elegance and consistency as much as possible. Ensure that you are accounting for things like...

- Reads vs writes
- Create vs update
- Single-ops vs multi-ops
- Cascade ops
- Success vs partial success vs outright failure
- Warnings
- Metadata vs actual payload

### Design principles

Here are some design principles to adhere to. Earlier principles generally take precedence over later principles in case of conflict.

1. Single envelope - Every response is a JSON object with a fixed top-level shape.
2. Hierarchical - Whole-response data/metadata/warnings/errors live at a higher level/layer. Per-issue data/metadata/warnings/errors live at a lower level/layer.
3. Colocation - All data/metadata/warnings/errors related to a single issue are grouped together in a single object.
4. Separation of concerns - There is a clear delineation between the response payload and the response metadata.
5. No redundant information - Do not include extra fields or status codes if the same information is already encoded within the structure of the response. Do not echo or parrot back the same information the caller just provided (e.g. if the caller issued `mem show mem-a1b2c3d4 --children` or similar, do not include something like `{"command": "mem show mem-a1b2c3d4", "flags": ["--children"]}` in the response).
6. Prefer iterable fields and data structures - Even for singular commands and single-item responses, prefer arrays in the response. This helps unify the response structure and eliminates the need for consumers to branch on, e.g., `error` vs `errors` or `result` vs `results`.

### Notes

**Output stream policy: strict non-mixing.**

Each `mem` invocation writes to exactly one stream — never both. On success or partial success, the full structured response goes to stdout and stderr is silent (exit 0). On outright failure, the structured error goes to stderr and stdout is silent (exit non-zero). Warnings, if emitted, are folded into the stdout response as structured data, not sent to stderr.

The reasoning: both humans at a terminal and agents using a bash tool see stdout and stderr as a single interleaved output. They can't distinguish which stream a given line came from. If a JSON response lands on stdout and a plain-text warning lands on stderr, the combined output — which is what everyone actually sees — is broken JSON with a stray string in the middle. Strict non-mixing guarantees that the combined output is always a single coherent, parseable response regardless of who's reading it or how. The stream separation remains available for the uncommon case where someone explicitly routes them (piping, redirection), but the design optimizes for the common case: one invocation, one clean output.

**Output stream routing is determined by command outcome.**

- **Full success** → stdout. The response is the data the caller asked for. May include warnings as structured data in the response.
- **Partial success** → stdout. The response is a mixed result — some operations succeeded, some failed — and the full picture must be conveyed as a single coherent object. May include warnings as structured data in the response.
- **Full rejection or error** → stderr. Nothing succeeded. The error response explains why, and may include structured data to support recovery.

Errors included in a partial success response should be structured the same as full rejection or error responses.

A command effecting multiple issues where ALL issues fail should respond using stderr.

The stream determines _what kind of thing it is_ (success vs. partial success vs. full rejection or error), not _how it's formatted_.

This routing keeps stdout clean for piping and composition (`mem list | jq ...` never encounters an error object), while ensuring that agents — which see both streams as combined terminal output — always receive the full picture in a predictable, parseable format.

**Output format: JSON always, formatting via TTY auto-detection.**

With few exceptions, `mem` commands emit structured JSON. There is no plain-text, markdown, or table output mode — JSON is the only format. This is the agent-primary choice: agents never need to opt into structured output, and the JSONL storage + JSON output makes `jq` a natural companion for any ad-hoc formatting humans want.

Formatting — whether the JSON is compact or pretty-printed — is determined by TTY auto-detection. If stdout is connected to a terminal (interactive use), output is pretty-printed with indentation for human readability. If stdout is piped or redirected (non-interactive use), output is compact single-line JSON for efficient machine consumption and minimal token overhead.

This handles the common cases automatically: a human typing `mem show mem-a1b2c3d4` at a terminal sees readable, indented JSON; an agent invoking the same command through a bash tool gets dense, parseable output with no wasted whitespace.

Two flags exist as explicit auto-detection overrides:

- `--pretty` — Force pretty-printed output regardless of TTY status. Useful when piping to a file but still wanting readability (e.g., `mem list --pretty > snapshot.json`).
- `--single-line` — Force compact single-line output regardless of TTY status. Useful when an agent is running in an interactive terminal context but wants dense output.
