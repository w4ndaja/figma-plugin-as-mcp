# FreeMCP for Figma Constitution
<!-- Spec Constitution: all agent work flows through the GitHub Spec Kit cycle -->

## Core Principles

### I. Spec Kit Workflow (NON-NEGOTIABLE)
Every ask, plan, implementation, and research item in this repository runs
through **GitHub Spec Kit tools** (`/speckit-*` commands). No ad-hoc work
outside the ledger:

- **Asks / features** → `/speckit-clarify` then `/speckit-specify` — keeps
  `specs/<feature>/spec.md` current with requirements, FR refs, success criteria.
- **Planning** → `/speckit-plan` — design artifacts, contracts, and phases into
  `specs/<feature>/plan.md`.
- **Implementation** → `/speckit-tasks` then `/speckit-implement` — the
  dependency-ordered ledger in `specs/<feature>/tasks.md`; one task, one commit.
- **Research** → captured during planning as `specs/<feature>/research.md`
  (findings from `obscura` / web land there, not in chat-only notes).
- **Verification** → `/speckit-checklist` + `/speckit-analyze` before claiming
  completion; branch/commit hygiene via `/speckit-git-*`.

## Artifact Boundaries

- `spec.md` — what and why (requirements, FR refs, success criteria)
- `plan.md` — how (design artifacts, contracts, phased approach)
- `tasks.md` — who does what: dependency-ordered task ledger
- `research.md` — findings feeding the plan; cite sources
- `checklists/requirements.md`, `quickstart.md` — executable validation
  scenarios and acceptance gates

`specs/<feature>/{spec,plan,tasks,research}.md` are the authoritative records;
chat messages and session notes are ephemeral.

## Development Workflow

- Spec Kit is the process layer (`.specify/workflows/speckit/workflow.yml`:
  specify → plan → tasks → implement, with review gates).
- The connected toolchain (`docs/TOOLCHAIN.md`, `/tool-routing`) executes Spec
  Kit tasks — it never bypasses the ledger.
- Every task reports evidence: tests run, typecheck, builds
  (`docs/DEVELOPMENT.md`).
- Run `/speckit-analyze` before marking a phase complete.

## Governance

Constitution supersedes all other practices. Amendments require documentation,
approval, and a migration plan; amend via `/speckit-constitution`. All Spec Kit
runs must verify compliance with Principle I.

**Version**: 1.0.0 | **Ratified**: 2026-08-14 | **Last Amended**: 2026-08-14
