# Job workspace: layout and document navigation

Working proposal for [issue #365](https://github.com/koldFU5iON/resume/issues/365). The accompanying `mockup.html` is an interactive concept using illustrative job, assessment, and CV content. It does not read or write application data.

## Design proposal

Keep the main app sidebar and existing visual identity. Move Search, Add job, Coach, and theme controls into it. Replace the hub's asset sidebar with a persistent job header and a document navigation strip.

- **Job header:** return to Applications, company/role identity, editable status, compact fit summary with Deep Dive access, and Archive. These controls remain present while changing documents.
- **Document strip:** Job Description first, followed by actual named documents, then a visible **+** action. More documents live in a searchable document list/overflow; creating a document never replaces an existing one. Deep Dive is opened from the header rather than occupying a permanent document tab.
- **Job Description:** description and factual metadata, edit/listing actions, plus secondary access to existing notes, contacts, events, and application history. Retain underlying progress/applied/updated fields; remove their prominence from the workspace header.
- **Writing Desk:** the editor behind each document. Tabs are named for the document, not “Writing Desk.” Create a blank typed document or start from an existing source CV; generation replacement comes later.
- **Coach:** toggle from the sidebar. Dock only when the remaining document area is usable; otherwise overlay a bounded panel. On mobile it becomes a full-width layer with a visible close action. This avoids repeating the current squeezed columns.

## Accepted refinements

- Preserve the proposed navigation ordering.
- Keep the sidebar trigger inside the sidebar, with a separate hit target from the currnt home/logo link. In icon mode, show the logo and toggle in separate vertical slots; neither may cover or replace the other. Provide a mobile navigation trigger outside the closed drawer.
- Keep the job header and document navigation outside the content scroller. Only the document/page content moves; editor scrolling must not move navigation.
- Explore a compact mobile header after scrolling: reduce company/title detail and collapse secondary controls behind a labeled, keyboard-accessible Expand job controls action. Keep document switching and + visible. Expanded controls expose status, fit/Deep Dive, and Archive; return to the full header near the top. Avoid repeated layout jumps with separate collapse/expand thresholds. Validate this behavior before committing it to production.
- Style Archive with the destructive red token in both themes; retain a visible text label. Restore uses neutral styling. Reuse existing archive semantics and recovery.
- Review the broader color system in a separate design phase: reduce the stark black/white feeling through surface, neutral, and accent exploration. Do not pick a replacement palette or expand the shell change into a rebrand yet.

## Coordination

This conversation remains the central control thread for scope, design decisions, dependency order, and review. Issue #365 is the durable index. Each bounded implementation phase can run in its own thread once started; record its issue, branch/PR, validation, and outstanding decisions here. Do not launch dependent implementation work before its prerequisite contract is stable.

Start with the shared shell. Follow with the document-model foundation, then the creation/editor flow. Verification is part of every phase. Palette exploration and generation replacement have separate scopes; generation remains later work. Creating phase issues does not start implementation threads or authorize concurrent schema changes.

## Mockup review

Open `mockup.html`, or use the inline concept in the conversation. Switch between Job Description, CV, and Deep Dive; use **+** to create more documents; toggle Coach, sidebar, theme, and phone view. The new-document flow has a document type, editable name, source choice, and an explicit Create action. Status and archive are local demonstrations. Content is held only in memory and resets on reload.

Proposed choices for discussion:

1. Fit and Deep Dive share one header entry point. Its selected state is visible while analysis is open.
2. Job Description is the stable first tab. Notes can also be documents, while existing job notes remain available until an explicit migration is agreed.
3. Creation starts with a blank document by default. “Use existing CV” is available for CV documents; future generation should create/populate this same document type.
4. On mobile, retain job controls and use a document selector beside **+**, rather than a long tab strip. Main sidebar utilities live in a drawer.

## Phase issues and coordination

The design conversation is the central control thread; this issue is the durable index. Navigation order is accepted. The first phase includes fixed header/document navigation, compact mobile controls, separate currnt-logo/sidebar-toggle targets, and red Archive styling.

- [ ] [Phase 1: Shared job workspace layout and persistent navigation](https://github.com/koldFU5iON/resume/issues/369)
- [ ] [Phase 2: Support multiple named Writing Desk documents per job](https://github.com/koldFU5iON/resume/issues/370)
- [ ] [Phase 3: Create and switch document instances from the job navigation](https://github.com/koldFU5iON/resume/issues/371)
- [ ] [Design phase: Explore a softer color system for the job workspace](https://github.com/koldFU5iON/resume/issues/372)
- [ ] [Future phase: Generate tailored CVs into new Writing Desk documents](https://github.com/koldFU5iON/resume/issues/373)

Dependency order: shared shell → multiple-document foundation → creation/editor flow. Palette exploration is a separate design track; generation replacement remains later work. Verification belongs to each phase. Start implementation threads one phase at a time and bring scope decisions, PR links, checks, and review outcomes back to the central conversation and this issue. No implementation threads have been launched by this planning update.

## Delivery sequence

### 1. Shared workspace shell

Build the job header/document strip and relocate global utilities. Reuse status/archive mutations and preserve keyboard shortcuts and page context. Keep a sidebar trigger accessible when collapsed. Map current hub content to Job Description and secondary details; do not silently drop notes, contacts, events, salary assessment, or existing actions. Render existing asset links in the new navigation before migrating their editors.

Acceptance: collapsed branding and trigger have separate accessible targets; header/document navigation remain visible while content scrolls; compact mobile controls can be expanded without losing the current document; Archive uses red in both themes. Moving between existing job and document routes keeps the same job identity, status, archive, fit access, and selected navigation. Global utilities work with an expanded/collapsed sidebar, in both themes, and on mobile. Archive follows the existing application-list behavior and offers recovery consistent with it.

### 2. Multiple Writing Desk documents — prerequisite for real “+” tabs

Current constraints: `WritingDeskDocument.jobApplicationId` is `@unique`; `JobApplication.writingDesk` is singular; `getOrCreateWritingDesk(jobId)` uses a job-scoped upsert. PDF export is addressed by job ID. Draft/agent integrations also assume a current job desk. A UI-only change cannot safely provide multiple independent documents.

Smallest proposed model change: add a document name, change the job relation to one-to-many, replace uniqueness with an appropriate job/profile lookup index, and retain each existing desk's ID, content, type, revision, source links, and draft history. Backfill sensible names without rewriting content. Use `npm run db:migrate -- --name <name>`; commit the SQL migration alongside code. No schema change is part of this design task.

Add profile-scoped document list/create/read operations under `src/modules/writing-desk/`. Validate names/types/source ownership at the boundary. Route individual editors and PDF exports by document ID, verifying the owning profile and job. Keep the old job-scoped URL compatible by resolving its pre-existing document; define the fallback explicitly for jobs with several documents. Review MCP tools/API contracts before changing default-document resolution; an agent must never write into an arbitrary tab. Preserve the rule that accepting a draft stays a user action.

Acceptance: create two CVs and a note for one job; each has a stable URL, independent content/revisions/drafts, and correct export. Reload and deep links reopen the same document. Another profile cannot list, read, update, export, or select its sources. Existing desks and old links still resolve correctly.

### 3. Connect the document creation/editor flow

Wire **+ → type/name/source → Create → open document**. Render the existing Writing Desk editing and source-import capabilities per document. Give source replacement an explicit action so it cannot overwrite populated work silently. Show saving/saved/failure states and retain local edits when saving fails; handle revision conflicts using the existing revision checks. Guard navigation when work is not saved. Provide tab overflow/document selection, keyboard access, and predictable active states.

Legacy CV/cover-letter/prep assets continue to link to their existing editors until their migration is intentionally scoped. Do not label an old editor as a new Writing Desk instance. Notes can initially use the existing Other type; agree whether a distinct Note type is warranted before adding it. The prototype's formatted preview/export is illustrative and does not promise new editor features in this phase.

Acceptance: switch among several documents without content crossing between them; create without an LLM key; recover from save failure/conflict; use a source CV without changing the source; reach all documents when names are long or there are many tabs.

### 4. Verify and roll out

Check desktop at 1440 and 1280 widths, tablet at 768, and phone at 390. Include both themes, collapsed sidebar, Coach open/closed, long job titles, no assessment/pending/failed assessment, no documents, many documents, and legacy documents. Use the actual assessment state/scale; the mockup's “Strong fit” is sample content, not a scoring change.

Run typecheck/lint and focused tests for ownership, multi-document migration/routing, revision conflicts, and legacy PDF/MCP resolution. Browser-check the complete route flow: application → Job Description → Deep Dive → create document → edit/switch/reload → change status → archive/recover. Follow local Next.js 16 documentation before application code changes. No generation calls are needed to validate the layout.

## Separate future work

Rebuild generation around submission → initial analysis → optional Deep Dive → decision to create a tailored CV → create/populate a Writing Desk document with Markdown. Clarify whether submission means a source CV, a job opportunity, or both. Do not make analysis a mandatory gate for manual writing without a separate product decision.

Retiring the old Generate CV path, changing prompts/assembly, migrating all legacy editors, and redesigning the wider application pipeline need their own scope. Keep current generation available until the replacement is validated. Leave room for a future action from analysis that opens a new named document, without showing a nonfunctional Generate button in the first layout release.
