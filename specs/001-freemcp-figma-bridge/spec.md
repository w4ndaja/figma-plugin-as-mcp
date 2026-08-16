# Feature Specification: FreeMCP for Figma — Universal MCP Bridge

**Feature Branch**: `001-freemcp-figma-bridge`

**Created**: 2026-08-13

**Status**: Draft

**Input**: User description: "FreeMCP for Figma — Universal MCP Bridge to bypass Figma's paid MCP limitations"

## User Scenarios & Testing *(mandatory)*

### User Story 1 - AI-Assisted Design Context Extraction (Priority: P1)

**As a developer**, I want to select any frame in Figma and ask my AI coding agent (Cursor/Claude) to "turn this into React code" without hitting API rate limits, so I can rapidly prototype UI implementations.

**Why this priority**: This is the foundational read capability that provides immediate value and demonstrates the core concept of bypassing Figma's API limits.

**Independent Test**: Can be fully tested by selecting a Figma frame, running an MCP query via Cursor/Claude, and receiving complete style/structure data without rate limit errors. Delivers immediate value for design-to-code workflows.

**Acceptance Scenarios**:

1. **Given** a Figma file is open with frames selected, **When** user asks AI agent to "describe this design", **Then** agent returns complete style context (colors, typography, layout) within 500ms
2. **Given** user has made 10+ design queries, **When** attempting another query, **Then** system continues to work without rate limit errors (unlike official MCP's 6 calls/month on free tier)
3. **Given** a complex component with nested layers, **When** requesting design context, **Then** system returns full hierarchical structure with all child nodes

---

### User Story 2 - AI-Generated Canvas Manipulation (Priority: P1)

**As a designer**, I want to type natural language commands like "Create 3 button variants with primary, secondary, and tertiary styles" and see them generated natively in my Figma file, so I can rapidly iterate on design systems.

**Why this priority**: This is the core write capability that replicates Figma's upcoming paid "Write to Canvas" feature before it becomes paid-only. Critical differentiator.

**Independent Test**: Can be tested by issuing a natural language command to create UI elements, and verifying they appear in Figma with correct properties. Delivers immediate design productivity value.

**Acceptance Scenarios**:

1. **Given** a blank Figma canvas, **When** user prompts "create a card component with title, description, and action button", **Then** system creates a properly structured frame with all three elements using Auto Layout
2. **Given** an existing design, **When** user requests "duplicate this button and change to red", **Then** system clones the element and applies the requested color modification
3. **Given** multiple write operations queued, **When** creating 100+ elements via `batch_run`, **Then** system batches operations to prevent UI lag and completes within 3 seconds (FR-208, SC-004)
4. **Given** a design system with published components and variables, **When** user requests "insert a primary button bound to our brand color", **Then** system creates a `create_component_instance` by key and binds its fill to a color variable (FR-209, FR-211)

---

### User Story 3 - Offline AI Design Workflow (Priority: P2)

**As a DevOps engineer**, I want to run the MCP server entirely offline without sending design data to third-party clouds, so I can maintain security compliance and work in air-gapped environments.

**Why this priority**: Critical for enterprise adoption and security-conscious users. Enables local LLM integration (Ollama).

**Independent Test**: Can be tested by disconnecting from internet, running the local MCP server with Ollama, and verifying full read/write capabilities function without external network calls.

**Acceptance Scenarios**:

1. **Given** no internet connection, **When** user runs local MCP server with Ollama, **Then** all design read/write operations complete successfully
2. **Given** sensitive design files, **When** performing any operation, **Then** system logs confirm zero external API calls or data transmission
3. **Given** air-gapped environment, **When** installing via bundled package, **Then** setup completes without requiring npm registry access

---

### User Story 4 - Design-to-Code Generation (Priority: P2)

**As a frontend developer**, I want to select a Figma component and generate production-ready React/Vue/HTML code with a single command, so I can eliminate manual design translation work.

**Why this priority**: High-impact productivity multiplier once read capabilities are stable. Complements P1 stories.

**Independent Test**: Can be tested by selecting a complex component, running code generation, and verifying the output compiles and renders identically to the Figma design.

**Acceptance Scenarios**:

1. **Given** a Figma component with Auto Layout, **When** requesting React code generation, **Then** system outputs Flexbox-based JSX with Tailwind classes that matches the design
2. **Given** text styles with custom fonts, **When** generating code, **Then** output includes proper font-family declarations and fallbacks
3. **Given** a component using Figma variables, **When** generating code, **Then** output includes CSS custom properties mapped from Figma variable names

---

### User Story 5 - Rapid Setup for New Users (Priority: P3)

**As a product manager**, I want to install the plugin and start using it within 5 minutes via a single `npx` command, so I can experiment without complex configuration.

**Why this priority**: Lowers adoption barrier and enables viral growth. Secondary to core functionality.

**Independent Test**: Can be tested by timing a fresh installation from start to first successful MCP interaction. Delivers immediate user satisfaction.

**Acceptance Scenarios**:

1. **Given** a new user with Figma Desktop installed, **When** running `npx @figma-free-mcp/server`, **Then** the server prints one-time plugin import instructions, starts the local bridge on 127.0.0.1:3700, and the user completes import + first MCP interaction within 5 minutes (SC-007)
2. **Given** Claude Desktop is installed, **When** adding config entry and reloading the MCP client, **Then** MCP tools appear and respond to `ping`
3. **Given** first-time setup, **When** any error occurs, **Then** system displays actionable error messages with troubleshooting links

---

### Edge Cases

- What happens when Figma file contains 10,000+ nodes and user requests full context extraction?
- How does system handle malformed AI commands that request invalid coordinates or non-existent node types?
- What happens when the plugin's long-poll bridge request fails or the server restarts mid-operation? (plugin re-polls `/next` and re-registers)
- How does system behave when user attempts write operations on read-only files (view-only access)?
- What happens when Figma Plugin API changes or deprecates methods used by the bridge?
- How does system handle concurrent requests from multiple AI agents accessing same file?

## Requirements *(mandatory)*

### Functional Requirements

#### Read Capabilities (FR-1xx)

- **FR-101**: System MUST extract complete design context (fills, strokes, effects, typography) from selected Figma nodes within 500ms
- **FR-102**: System MUST retrieve all local variables (color, number, string) and their mode values
- **FR-103**: System MUST fetch text styles, effect styles, and grid styles from current file
- **FR-104**: System MUST return hierarchical node structures including all child nodes with accurate bounding boxes
- **FR-105**: System MUST handle selection of multiple nodes simultaneously and return aggregated context
- **FR-106**: System MUST list local components and component sets with their importable keys (`get_components`)
- **FR-107**: System MUST list top-level nodes on the current page (`get_page_children`)

#### Write Capabilities (FR-2xx)

- **FR-201**: System MUST create frames with specified dimensions, position, and Auto Layout properties
- **FR-202**: System MUST create primitive shapes (rectangles, ellipses, polygons) with configurable properties
- **FR-203**: System MUST create text nodes with font family, size, weight, alignment, and color
- **FR-204**: System MUST apply solid fills and gradient fills to existing nodes (image fills deferred — they need a Figma imageHash, not a URL)
- **FR-205**: System MUST configure Auto Layout with direction (horizontal/vertical), padding, spacing, and alignment
- **FR-206**: System MUST duplicate nodes while preserving all properties and child structure
- **FR-207**: System MUST delete nodes by ID with confirmation mechanism
- **FR-208**: System MUST batch multiple write operations to prevent UI blocking (target: 100+ operations in < 3 seconds)
- **FR-209**: System MUST insert an instance of an existing component/component set by key (local or published library) instead of rebuilding raw frames
- **FR-210**: System MUST author a reusable `ComponentNode` (design-system library) with optional Auto Layout and parent
- **FR-211**: System MUST bind a Figma variable to a node property (fill/strokes/cornerRadius/opacity) by variableId; empty string unbinds
- **FR-212**: System MUST apply a text/effect/grid style by styleId; empty string clears
- **FR-213**: System MUST set layout constraints on a node (layoutAlign/layoutGrow, primaryAxisSizing/counterAxisSizing)
- **FR-214**: System MUST set an arbitrary effect array (e.g. DROP_SHADOW, BACKGROUND_BLUR); `[]` clears
- **FR-215**: System MUST nest created nodes under a `parent` and accept layout/text polish on create ops (layoutAlign/layoutGrow, lineHeight/letterSpacing/textCase/textDecoration/textAutoResize, stroke/strokeWeight/cornerRadius)
- **FR-216**: System MUST zoom the viewport onto nodes created by a write/batch so the agent sees its result

#### Code Generation (FR-3xx)

- **FR-301**: System MUST generate React JSX with Tailwind CSS classes from selected frames
- **FR-302**: System MUST generate Vue 3 Composition API code from selected frames
- **FR-303**: System MUST generate semantic HTML/CSS from selected frames
- **FR-304**: System MUST map Figma Auto Layout to Flexbox properties accurately
- **FR-305**: System MUST convert Figma variables to CSS custom properties with consistent naming

#### Integration & Communication (FR-4xx)

- **FR-401**: System MUST implement standard MCP Server protocol over STDIO for Claude Desktop/Cursor/VS Code integration
- **FR-402**: System MUST translate AI function calls into Figma Plugin API commands via an HTTP long-poll bridge on `127.0.0.1:3700`
- **FR-403**: System MUST maintain conversational context across multiple operations (e.g., "undo last change", "modify the button I just created")
- **FR-404**: System MUST validate all incoming commands using schema validation (Zod) before execution
- **FR-405**: System MUST provide detailed error messages with suggested fixes when commands fail

#### Security & Privacy (FR-5xx)

- **FR-501**: System MUST operate entirely within Figma Plugin sandbox without requiring Figma API tokens
- **FR-502**: System MUST run MCP server locally (no cloud hosting) to ensure design data privacy
- **FR-503**: System MUST NOT log or transmit design file contents to external services
- **FR-504**: System MUST implement user consent flow before executing any write operations

### Key Entities

- **DesignContext**: Represents the complete style and structure information of a Figma node including type, name, bounds, fills, strokes, effects, text properties, and child hierarchy
- **MCPCommand**: Represents an incoming command from the AI agent including unique ID, tool name, and parameters object
- **PluginBridge**: Manages bidirectional communication between local MCP server and Figma Plugin via HTTP long-poll (`POST /register`, `GET /next`, `POST /result`) on `127.0.0.1`
- **CodeGenerator**: Transforms DesignContext tree into target framework code (React/Vue/HTML) with style mappings
- **VariableMapping**: Maps Figma variable names/values to CSS custom properties or framework-specific tokens

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Users can perform unlimited design read operations without encountering rate limits (0 HTTP 429 errors)
- **SC-002**: System achieves 5,000+ plugin installs on Figma Community within first month of launch
- **SC-003**: Read operations (get_selection, get_design_context) return results in under 500ms for files with < 1000 nodes
- **SC-004**: Batching 100+ write operations completes in under 3 seconds without UI blocking (FR-208)
- **SC-005**: Generated code (React/Vue/HTML) from selected Auto Layout designs with variable bindings compiles and renders within 5% pixel difference of the Figma export (verified by screenshot comparison on 3 representative fixture components)
- **SC-006**: Plugin maintains average user rating of 4.7/5 stars on Figma Community
- **SC-007**: New users complete installation and first successful MCP interaction within 5 minutes
- **SC-008**: System covers 90%+ of official Figma MCP tool signatures within 3 months of launch
- **SC-009**: Zero security incidents related to data leakage or unauthorized access during first 6 months
- **SC-010**: Plugin-to-MCP communication latency stays below 100ms for local HTTP long-poll connections

## Assumptions

- Users have Figma Desktop (Mac/Windows) or browser version (Chrome/Edge) installed
- Users have Node.js installed for running the local MCP server via npx
- Users have an AI coding agent (Claude Desktop, Cursor, VS Code) configured for MCP integration
- Figma Plugin API remains stable and does not deprecate core methods (createFrame, setFills, etc.) during development
- Users have edit access to Figma files where they want to perform write operations
- Figma plugin manifest permits outbound requests to `127.0.0.1` (`networkAccess.allowedDomains`) with no restrictive local firewall
- Users accept that this is a single-user tool (no real-time collaboration features)
- Generated code targets modern browsers (ES6+, Flexbox support) and does not require legacy polyfills
- Performance targets assume typical design files (< 5000 nodes); extreme cases may require pagination
- Users understand this tool bypasses Figma's official rate limits by using Plugin API instead of REST API
