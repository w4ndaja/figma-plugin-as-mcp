Here is a complete `spec.md` file formatted for GitHub SpecKit. It follows a structured, AI-friendly format covering context, goals, technical architecture, detailed tool definitions, and phased implementation milestones based on your research.

---

```markdown
# FreeMCP for Figma — Universal MCP Bridge Specification

**Version:** 1.0.0
**Status:** Draft
**Repository:** github.com/[org]/figma-free-mcp

## 1. Context & Problem Statement

The official Figma Model Context Protocol (MCP) server enables AI coding agents (Cursor, Claude, etc.) to interact directly with Figma design files. However, it imposes restrictive paywalls:

- **Starter / View / Collab seats:** Limited to **6 tool calls per month**.
- **Professional / Org (200–600 calls/day):** Paid seats required.
- **"Write to Canvas" feature:** Currently in beta but explicitly slated to become a **usage-based paid feature**.

**The Gap:** Millions of Figma free-tier users and open-source AI enthusiasts cannot leverage native MCP capabilities without incurring prohibitive costs or subscribing to expensive enterprise plans.

**Our Solution:** Build a **completely free, open-source Figma plugin + MCP Server bridge** that replicates 100% of the paid MCP functionality by directly utilizing the Figma Plugin API (client-side sandbox) to bypass Figma's REST API rate limits entirely.

## 2. Goals

### Primary Goals
1. **Zero Rate Limits:** Provide unlimited read/write operations without counting against Figma REST API quotas.
2. **Full Feature Parity:** Implement all critical MCP tools (Read Context, Write to Canvas, Variable Management, Code Generation).
3. **AI-Native Workflow:** Allow AI agents (Claude, Cursor, VS Code) to autonomously manipulate Figma files via natural language.
4. **5-Minute Setup:** Provide a single `npx` command or Figma Community plugin install to get started instantly.
5. **Read/Write Capability:** Immediately support "Write to Canvas" before it becomes a paid-only feature in the official MCP.

### Stretch Goals
- Local LLM integration (Ollama) for fully offline design generation.
- Design System Linting (AI checks for consistency against variables/components).

## 3. Non-Goals
- **Replacing Figma UI:** We do not intend to build a full design tool; we act as the AI glue layer.
- **Cloud Hosting:** Initially, the MCP server runs locally (STDIO) to avoid hosting costs and ensure privacy.
- **Real-time Collaboration:** This is a single-user agentic tool, not a multi-player live-editing platform.

## 4. User Stories
1. **As a developer,** I want to select a frame in Figma and ask Cursor to "turn this into React code" without hitting API limits.
2. **As a designer,** I want to type "Create 3 button variants with primary, secondary, and tertiary styles" and see them generated natively in my Figma file.
3. **As a product manager,** I want to copy a web page URL and tell the AI to "import this layout into Figma" to quickly iterate on ideas.
4. **As a DevOps engineer,** I want to run the MCP server entirely offline, without sending design data to any third-party cloud.

## 5. Functional Requirements (FR)

### FR-1: Design Context Extraction (Read)
| ID | Tool Name | Description |
|----|-----------|-------------|
| FR1.1 | `get_selection` | Get details of currently selected Figma nodes (IDs, types, bounding boxes). |
| FR1.2 | `get_design_context` | Fetch full style context (fills, strokes, effects, typography) of selected nodes. |
| FR1.3 | `get_variables` | Extract all local variables (color, number, string) and their modes. |
| FR1.4 | `get_styles` | Retrieve text styles, effect styles, and grid styles. |

### FR-2: Canvas Manipulation (Write) *(Bypasses the upcoming paid feature)*
| ID | Tool Name | Description |
|----|-----------|-------------|
| FR2.1 | `create_frame` | Create a new Frame/Artboard with specified dimensions and position. |
| FR2.2 | `create_shape` | Create Rectangles, Ellipses, or Polygons. |
| FR2.3 | `create_text` | Create text nodes with specified font, size, and alignment. |
| FR2.4 | `set_fill` | Apply solid, gradient, or image fills to a node. |
| FR2.5 | `set_auto_layout` | Enable/configure Flexbox-like Auto Layout (direction, padding, spacing). |
| FR2.6 | `duplicate_node` | Clone existing nodes. |
| FR2.7 | `delete_node` | Remove nodes by ID. |

### FR-3: Code Generation
| ID | Tool Name | Description |
|----|-----------|-------------|
| FR3.1 | `generate_react` | Convert selected frame to React/Next.js JSX (Tailwind or CSS Modules). |
| FR3.2 | `generate_vue` | Convert selected frame to Vue 3 composition API. |
| FR3.3 | `generate_html` | Convert to semantic HTML/CSS. |

### FR-4: MCP Agent Integration
| ID | Description |
|----|-------------|
| FR4.1 | The system must run a standard MCP Server over **STDIO** to integrate with Claude Desktop, Cursor, and VS Code. |
| FR4.2 | The system must translate LLM function calls into Figma Plugin API commands sent via `postMessage`. |
| FR4.3 | The system must support conversational context (e.g., "undo last change" or "modify the button I just created"). |

## 6. Non-Functional Requirements (NFR)
- **NFR1 (Performance):** Read operations must return within < 500ms. Write operations (e.g., creating 100 frames) must batch to avoid UI lag.
- **NFR2 (Latency):** Plugin-to-MCP communication latency < 100ms (local WebSocket/STDIO).
- **NFR3 (Security):** No Figma API tokens required. All operations are executed via the Figma Plugin sandbox with user consent. No external data logging.
- **NFR4 (Compatibility):** Supports Figma Desktop (Mac/Win) and Figma Browser (Chrome/Edge).
- **NFR5 (Resilience):** Graceful degradation if Figma API is unavailable (fallback to local cache of node structures).

## 7. Technical Architecture

```mermaid
graph LR
    Agent[AI Agent<br>Cursor/Claude] -->|MCP STDIO| Server[MCP Server<br>Node.js/TS]
    Server -->|WebSocket/Message| Plugin[Figma Plugin<br>Sandbox]
    Plugin -->|Reads/Writes| Canvas[Figma Document]
    
    subgraph User Machine
        Agent
        Server
        Plugin
    end
    
    Canvas -->|figma.currentPage| Plugin
```

### Component Breakdown
1. **Figma Plugin (UI + Sandbox):**
   - Injects a hidden UI for `postMessage` bridging.
   - Listens to commands from the MCP server.
   - Directly calls `figma.createFrame()`, `node.setFills()`, etc.

2. **MCP Server (Local):**
   - Implements the Model Context Protocol specification.
   - Exposes `tools` defined in Section 5.
   - Validates arguments and translates high-level intents (e.g., "make it blue" -> specific hex string).

3. **Code Generator Module:**
   - Recursively traverses selected node trees.
   - Maps Figma styles to CSS/Tailwind classes using an internal mapping engine.

## 8. Data Models (Core Interfaces)

```typescript
// Command from MCP Server to Plugin
interface MCPCommand {
  id: string;
  tool: 'create_frame' | 'set_fill' | 'get_styles';
  params: Record<string, any>;
}

// Node Context Response
interface DesignContext {
  id: string;
  type: 'FRAME' | 'TEXT' | 'RECTANGLE' | 'COMPONENT';
  name: string;
  bounds: { x: number; y: number; width: number; height: number };
  styles: {
    fills: Paint[];
    strokes: Paint[];
    effects: Effect[];
    text?: TextStyles;
  };
  children: DesignContext[];
}

// Plugin Communication Payload
interface Payload<T> {
  type: 'READ' | 'WRITE' | 'RESPONSE' | 'ERROR';
  data: T;
}
```

## 9. Implementation Phases (Roadmap)

### Phase 0: Foundation (Week 1-2)
- Scaffold Figma Plugin (TypeScript) with `postMessage` listeners.
- Scaffold MCP Server with STDIO setup.
- Establish WebSocket bridge between local server and plugin.

### Phase 1: Read-Only Capabilities (Week 3-4) *[High Priority]*
- Implement `get_selection`, `get_design_context`, `get_variables`.
- **Test:** MCP returns correct style data for selected element in Cursor.

### Phase 2: Write Capabilities (Week 5-7) *[Core Differentiator]*
- Implement `create_frame`, `create_text`, `set_fill`, `set_auto_layout`.
- **Test:** Natural language prompt "Create a dark mode card with a heading and paragraph" successfully draws elements in Figma.

### Phase 3: Code Generation (Week 8-9)
- Integrate `html-to-figma` logic (reverse for generation).
- Implement JSX/Vue transpiler from node tree.
- **Test:** Select a complex component and copy-paste generated code into a Next.js app.

### Phase 4: AI Optimization & Batch (Week 10)
- Implement batching to handle MCP calls that request large-scale changes.
- Add caching layer to minimize redundant `get` operations.

### Phase 5: Distribution & Community (Week 11-12)
- Publish to Figma Community.
- Publish NPM package (`@figma-free-mcp/server`).
- Documentation: Video tutorials for Claude Desktop & Cursor integration.

## 10. Success Metrics & KPIs
- **Adoption:** 5,000+ plugin installs on Figma Community in first month.
- **Performance:** Zero errors related to API rate limiting (429 status codes).
- **Parity:** Cover > 90% of official Figma MCP tool signatures within 3 months.
- **Satisfaction:** Maintain an average user rating of 4.7/5 on Figma Community.

## 11. Risks & Mitigations

| Risk | Impact | Probability | Mitigation Strategy |
| :--- | :--- | :--- | :--- |
| **Figma deprecates Plugin API** (unlikely, but possible) | High | Low | Maintain REST API fallback (Token-based) with user-controlled refresh. |
| **Figma changes postMessage security policies** | Medium | Low | Implement `plugin-api-v2` compatibility shim. |
| **AI Hallucination** (LLM sends invalid coordinates) | Medium | High | Implement strict Zod validation and coordinate clamping on the MCP Server side before sending to plugin. |
| **Performance overhead for large files** (500+ nodes) | Medium | Medium | Implement pagination or depth limits for `get_selection`; allow users to target specific sub-trees. |

## 12. Setup Instructions (for End Users)

To be included in the README:

```bash
# 1. Install the plugin in Figma (Search: "Free MCP Bridge")
# 2. Run the local server
npx @figma-free-mcp/server
# 3. Add to Claude Desktop config (~/Library/Application Support/Claude/claude_desktop_config.json)
{
  "mcpServers": {
    "figma-free": {
      "command": "npx",
      "args": ["@figma-free-mcp/server", "--stdio"]
    }
  }
}
```

---

**Next Steps:** Fork this spec, break it down into `tasks.md` (spec kit tasks), and begin Phase 0 implementation.
```