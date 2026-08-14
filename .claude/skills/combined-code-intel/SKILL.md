---
name: combined-code-intel
description: Use when a coding task needs symbol-level precision, diagnostics, live documentation, or web context while working in code. Triggers on: explain this function or type, get diagnostics or type errors for a file, what does this symbol do, find where X is defined, check this against the docs, verify an API/webpage while reading code, debug a type across the repo, research a library, cross-check local code with live documentation, understand how this codebase fits together before editing.
---

# Combined Code Intelligence (codebase-memory + LSP + obscura)

Three MCP providers are always connected. Pick per need, combine in one workflow when a task touches both code and web.

## Provider Roles

| Provider | What it is good at | Cost profile |
|----------|-------------------|--------------|
| `codebase-memory-mcp` | Indexed knowledge graph: broad search, callers/callees, architecture clusters, impact analysis, dead code | ~500 tokens per structural query |
| `lsp` | Live TypeScript language server: hover/type info, completions, diagnostics, code actions, per-file precision | precise, needs file opened first |
| `obscura` | Headless browser: live docs, webpages, screenshots, markdown extraction | real network I/O |

## Decision Matrix

| Need | Call |
|------|------|
| Explore / architecture / "who calls X" | `codebase-memory` `search_graph`, `trace_path`, `get_architecture` |
| Read exact source | `get_code_snippet(qualified_name=...)` |
| Hover / type of a symbol | `lsp` `start_lsp(root)` then `open_document(file)` then `get_info_on_location(file, line, column)` |
| Completions at a position | `get_completions(file, line, column)` |
| Type errors / diagnostics | `get_diagnostics(file)` or all open files |
| Quick fix / refactor options | `get_code_actions(file, start_line..end_column)` |
| Live docs / verify URL / screenshot | `obscura` `browser_navigate`, `browser_markdown`, `browser_search`, `browser_screenshot` |

## Combined Coding Workflow

1. **Orient with the graph**: `list_projects` / `index_status` to confirm index, then `search_graph(query="<what you need>")` or `get_architecture` to locate the symbol and its neighbors. (Re-index with `index_repository` if stale.)
2. **Pinpoint with LSP**: `start_lsp(root_dir="<repo>")` once per session, `open_document(file_path, language_id="typescript")`, then `get_info_on_location` at the symbol's line/column for exact types and `get_diagnostics` for errors. Finish with `close_document`.
3. **Confirm against the web**: `browser_navigate("https://docs...")`, read via `browser_markdown`/`browser_search`, screenshot if visuals matter. Cross-reference what the code does with the live API docs.
4. **Verify before completion**: run `get_diagnostics` on edited files; re-trace changed symbols with `codebase-memory` `detect_changes`.

## Gotchas

- `lsp` tools require `start_lsp` first, then `open_document` before hover/completions/diagnostics on that file.
- LSP positions are line/column; aim the cursor at the symbol itself (not whitespace). Off-by-one is common; retry adjacent columns if hover is empty.
- `lsp` is wired to this workspace's `typescript-language-server`; other repos need the server registered for them in `~/.jcode/mcp.json`.
- `obscura` cannot perform HTTP POST (v0.2.0): form POST navigation and XHR/fetch POST fail. Use GET-based flows, evaluate-JS navigation, or a different engine for POST-heavy forms.
- Prefer `codebase-memory` for structure, `lsp` for symbol truth, `obscura` for anything live on the web; don't re-read files you can get from `get_code_snippet`.