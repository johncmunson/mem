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
