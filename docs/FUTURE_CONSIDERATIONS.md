# Future Considerations

- The current focus is on JSON output by default. However, in the future we could add flags for different output formats, such as: `--md`, `--tree`, `--graph`, etc.
- Import functionality. Import issues from external sources, such as: Jira, GitHub, GitLab, etc. Or, import issues from one `mem` database to another.
- Architecture Decision Records (ADRs) for major decisions.
- Allowing more configuration, while still shipping with sensible defaults.
- Support for configuring custom invariants, constraints, state transitions, etc.
- Support for label whitelists, custom issue types
- Interactive CLI mode / guided wizard mode (for humans)
- `--help` flag for agent discoverability
- stealth mode (for when a single developer wants to use mem but the rest of the team doesn't)
- an "aliases" feature in the config where the user can invent their own commands and map them to real mem commands + flags
