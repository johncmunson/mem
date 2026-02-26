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
