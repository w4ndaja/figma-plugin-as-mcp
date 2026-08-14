---
name: tool-routing
description: "Single routing reference for all connected MCP providers in this workspace. Use when deciding which tool to call for any task: code questions (codebase-memory-mcp graph, lsp language server), web or browser work (obscura), Figma design work (figma-harness detached harness; figma.task/figma.recall/figma.status). Triggers on: which tool should I use, where do I look this up, hover or type or diagnostics for this file, search the codebase, who calls this function, browse the web, take a screenshot, extract a page, inspect or edit Figma nodes, read Figma variables or components, MCP tool selection, tool routing."
---

# Tool Routing — All Providers

Decision-first routing across every connected MCP provider in this workspace. Trading (mt5-trading) is intentionally excluded from routing.

## Provider Summary

| Provider | Domain | Flagship tools |
|----------|--------|----------------|
| `codebase-memory-mcp` | Structural code graph | `search_graph`, `trace_path`, `get_code_snippet`, `get_architecture`, `query_graph`, `detect_changes` |
| `lsp` | Live TypeScript language server | `start_lsp`, `open_document`, `get_info_on_location`, `get_completions`, `get_diagnostics`, `get_code_actions` |
| `obscura` | Headless browser | `browser_navigate`, `browser_snapshot`, `browser_markdown`, `browser_search`, `browser_evaluate`, `browser_screenshot` |
| `figma-harness` | Figma work via detached harness (main session; bridge is worker-only) | `figma.task`, `figma.recall`, `figma.status` |

## Primary Router

| If you need | Use |
|-------------|-----|
| Find symbol, definition, architecture, "who calls X" | `codebase-memory` `search_graph`, `trace_path`, `get_architecture` |
| Read exact source | `codebase-memory` `get_code_snippet(qualified_name=...)` |
| Hover / type / completions / diagnostics on a file | `lsp` `start_lsp(root)` → `open_document(file)` → `get_info_on_location` / `get_completions` / `get_diagnostics` |
| Quick fix / refactor options | `lsp` `get_code_actions` |
| Live webpage, docs, scrape, screenshot | `obscura` `browser_navigate` + `browser_markdown` / `browser_search` / `browser_screenshot` |
| Run JS in page / verify rendered state | `obscura` `browser_evaluate` |
| Any Figma work (read/write/codegen) | `figma-harness` `figma.task(brief, fileRef?)` — a stateless worker drives `figma-mcp-bridge` worker-side; the main session sees only the summary |
| Recall past Figma decisions / memory | `figma-harness` `figma.recall(question)` |
| Harness health / plugin state | `figma-harness` `figma.status()` |

## Workflows

### Code deep-dive
1. `codebase-memory`: `index_status` → `search_graph(query=...)` to locate the symbol and neighbors.
2. `lsp`: `start_lsp(root_dir="<repo>")` once per session → `open_document(file_path, language_id="typescript")` → `get_info_on_location` at symbol + `get_diagnostics`.
3. Read source with `get_code_snippet(qualified_name=...)`.
4. `close_document(file_path)` when done.

### Web research / verification
1. `obscura` `browser_navigate(url)`.
2. Read via `browser_markdown` / `browser_search`; `browser_screenshot` if visuals matter.
3. `browser_evaluate(expression)` for dynamic checks.

### Figma design-to-code (this project — detached)
1. `figma-harness` `figma.status()` — confirm the plugin is connected.
2. `figma.task(brief, fileRef?)` — describe the change. The worker reads the
   design (`get_selection`/`get_design_context`), applies tokens
   (`get_variables`/`get_styles`/`get_components`), writes
   (`create_frame`/`create_shape`/`create_text` + `apply_fill` +
   `set_auto_layout`; `batch_run` for bulk) and generates code
   (`to_react`/`to_vue`/`to_html`) via `figma-mcp-bridge` worker-side.
3. You receive only `{ ok, summary, nodeHandles, cost, contextBytes }`.
4. `figma.recall(question)` for prior decisions and provenance.

## Gotchas

- `lsp`: `start_lsp` once per root, `open_document` before hover/completions/diagnostics on that file. Positions are line/column aimed at the symbol; empty hover → retry adjacent columns. Wired to this workspace's `typescript-language-server`; other repos need registration in `~/.jcode/mcp.json`.
- `obscura` v0.2.0: no HTTP POST (form POST navigation and XHR/fetch POST fail). Use GET flows and `browser_evaluate`-driven navigation for forms.
- `codebase-memory`: `query_graph` has a 200-row cap; `trace_path` needs exact names (`search_graph` first); results default to 10 with `has_more`/`offset` pagination.
- `figma-harness`: the main session never calls the bridge directly. All Figma reads/writes happen worker-side; the main session gets only the summary contract. Writes keep `confirm: true`; batches ≤ 12; failed batches auto-undo. `figma-mcp-bridge` is configured for worker processes only — if a worker reports "bridge disconnected", open the Figma desktop plugin first.
- All providers auto-connect (`shared: true` in `~/.jcode/mcp.json`); if a provider is missing, `mcp reload` reconnects.