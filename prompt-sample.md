#### 📋 FIGMA MAKE PROMPT — Aion Project Interface

```
# Aion — AI-Powered Development Platform Interface Design

## Project Context

Aion is a production-grade autonomous AI agent that executes full-stack software engineering tasks — from pixel-perfect UI implementation to backend logic and bidirectional design-to-code synchronization. This design task is to create a complete web application interface for Aion itself.

## Design Principles

1. **Transparency**: Users should see the AI's thinking, decisions, and execution in real-time
2. **Progressive Disclosure**: Complex information is layered; users can drill down as needed
3. **Keyboard-First**: All operations are accessible via keyboard (⌘K Command Palette)
4. **Dark Theme**: Developer-oriented dark interface (#0D1117 background)
5. **AI-Native**: The interface is designed around AI-assisted development workflows, not traditional IDEs

## Design System Specifications

### Colors
- Background: #0D1117
- Surface: #161B22
- Border: #30363D
- Primary Text: #E6EDF3
- Secondary Text: #8B949E
- Primary (Blue): #58A6FF
- Success (Green): #3FB950
- Warning (Yellow): #D29922
- Error (Red): #F85149
- Purple (AI Brand): #8957E5

### Typography
- UI: Inter (https://fonts.google.com/specimen/Inter)
- Code: JetBrains Mono (https://fonts.google.com/specimen/JetBrains+Mono)
- Sizes: 12px / 14px / 16px / 20px / 24px / 32px

### Spacing
- 4px grid system
- Spacing scale: 4, 8, 12, 16, 24, 32, 48, 64

### Border Radius
- Small: 4px
- Medium: 8px
- Large: 12px
- Full: 9999px

## Pages & Components Inventory

### 1. Sidebar Navigation
- Position: Fixed left, width 240px
- Logo: "Aion" + pulsing dot indicator (shows AI status)
- Nav items: Dashboard, Tasks, Design Lab, Memory Manager, Settings, Audit Log
- Current item highlighted (primary color background)
- Bottom: User avatar + workspace switcher

### 2. Command Palette — ⌘K
- Global shortcut ⌘K triggers it
- Modal centered, width 640px
- Search input + shortcut hints
- Result categories: Navigation, Actions, Files, Memories
- Keyboard navigation supported (↑↓ select, Enter execute)

### 3. Dashboard
- Top: Page title + "New Task" button (primary)
- Stats row (4 cards): Active Tasks, Completed, Pending Review, Errors
- Task list: Card-based layout
  - Each card: Task title, status dot (running/paused/review/complete), timestamp
  - Hover: Quick actions (view details, pause, terminate)
- Recent Activity: Timeline view (right or below)

### 4. Task Detail Page — Core Interface
**Layout**: Two-column layout
- **Left (60%)**: Agent Timeline
  - Message bubbles: AI messages (left), User messages (right)
  - Tool calls: Expandable cards (show tool name, parameters, result)
  - Code blocks: Syntax highlighted, line numbers, diff view
  - Status indicators: Thinking (pulsing dot) / Executing (progress bar) / Done (checkmark)
- **Right (40%)**: Context Panel
  - Tab switch: Files | Memory | Sandbox
  - Files: List of files involved in the task (status: read/edited/created)
  - Memory: Current applied rules (top 5 highest priority)
  - Sandbox: Sandbox status (running/stopped), terminal output (live)

### 5. Code Diff Review
- Familiar GitHub-style split-pane diff
- Left: Old code (red strikethrough)
- Right: New code (green additions)
- Top: File path, status (approved/pending review)
- AI explanation panel: Collapsible at bottom, shows reasoning for changes
- Action buttons: Approve, Request Changes, Comment

### 6. Design & UI Lab
**Layout**: Three-column or two-column
- **Left**: Component Preview (Storybook style)
  - Component list (by category: Button, Input, Card, Modal...)
  - Current selected component rendered
  - Variant switching (props control)
- **Center**: Reference Image Comparison
  - Uploaded reference vs current render
  - Visual similarity score (SSIM)
- **Right**: Design Token Mapping
  - Table: Design Token Name | Value | Used in Code | Status (matched/unmatched/new)
  - Sync status: Synced to HelixDB / Pending

### 7. Memory Manager
- Top: Search + filters (categories: style | architecture | workflow | ux_rule | design_token)
- Rule list: Table or cards
  - Columns: Rule content, Category, Scope (project/user/session), Status (active/archived)
  - Conflict highlighting: Red background for conflicting rules
- Version history: Clicking a rule expands to show change history
- Actions: Edit, Archive, Resolve Conflict

### 8. Sync Log
- Event stream: Real-time updating log list
- Each event: Timestamp, Type (design→helix | helix→code | code→figma), Status (success/failed), Details
- Filter: By type/status/time range
- Export: Export as JSON / CSV

### 9. Settings
- Categories: General, AI Models, Integrations, Security, Team
- General: Workspace name, default project path, theme (dark/light)
- AI Models: Main LLM selection, temperature, max tokens
- Integrations: GitHub, Figma, Slack, Jira connection status
- Security: API key management (masked display), audit log toggle

## Interactions & Motion

1. **Status Indications**:
   - AI Thinking: Pulsing dot (breathing animation)
   - Task Executing: Progress bar (smooth animation)
   - Complete: Checkmark + glow effect

2. **Transition Animations**:
   - Page switching: Fade in/out (200ms)
   - Panel expand/collapse: Smooth height transition (300ms)
   - List items: Staggered fade-in

3. **Feedback**:
   - Success: Green toast (top-right, auto-dismiss in 3s)
   - Failure: Red toast + error details
   - Loading: Skeleton screens

## Responsive Requirements

- Desktop-first (minimum width 1280px)
- Tablet: Sidebar collapses to icons, two-column becomes single-column
- Mobile: Not supported in MVP (desktop only)

## Page Flow

```
Dashboard
    ├── Click task → Task Detail
    │   ├── Click file → Code Diff Review
    │   └── Click "Design" tab → Design & UI Lab
    ├── Click "Design Lab" (sidebar) → Design & UI Lab
    ├── Click "Memory" (sidebar) → Memory Manager
    ├── Click "Settings" (sidebar) → Settings
    └── ⌘K → Command Palette (overlay)
```

## Deliverables

Please generate:
1. High-fidelity Figma designs for all pages
2. Complete component library (all variants and states)
3. Design token variables (colors, fonts, spacing, radii)
4. Interaction flows between pages (Prototype mode)
5. Responsive constraints (Auto Layout)

## File Naming Convention

- Pages: `Page/PageName` (e.g., `Page/Dashboard`)
- Components: `Component/ComponentName` (e.g., `Component/Button`)
- Design Tokens: `Token/Category/Name` (e.g., `Token/Color/Primary`)
- Interaction Flows: `Flow/FlowName` (e.g., `Flow/TaskNavigation`)
```

---

### 17.3 How to Use

1. **Enable Dev Mode MCP Server in Figma**:
   - Open the Figma desktop app (ensure the latest version)
   - Enter Dev Mode
   - Enable the MCP server

2. **Connect Your AI Tool**:
   - Configure the Figma MCP connection in Cursor / Claude Code / Windsurf
   - Add Figma as an MCP resource provider

3. **Execute the Prompt**:
   - Paste the prompt above into your AI tool's chat
   - The AI will directly operate Figma via MCP to generate the design

4. **Iterate & Refine**:
   - Provide feedback on the generated components
   - The AI will update the Figma design via MCP

### 17.4 Expected Output

After executing this prompt, the AI will generate in Figma:

1. **Complete page designs**: Dashboard, Task Detail, Design Lab, Memory Manager, Settings
2. **Reusable component library**: Button, Card, Modal, Toast, Sidebar, CommandPalette, and more
3. **Design system variables**: Colors, fonts, spacing, and border radii configured as variables
4. **Interactive prototypes**: Navigation flows between pages
5. **Design specification documents**: Automatically synced to HelixDB as specs