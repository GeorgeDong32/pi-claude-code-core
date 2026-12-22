[package]
name = "pi_claude_code_core"
edition = "v0.13.3"
version = "0.1.0"

[dependencies]
ael = { path = ".gen/ael" }
packs = { path = ".gen/packs" }

[ael]
# Repository-relative globs excluded from source indexing.
ignore = ["extensions/modes/vitest.config.ts", "vitest.config.ts", "vitest.contracts.config.ts"]
