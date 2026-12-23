---
name: spec-writing
description: Convert brainstorming output into a guide-conformant SPEC-*.md ready for spec-review. Invoke when the user says "draft the spec", "write SPEC-X.md", "convert this brainstorm into a spec", or `/spec-writing <source>`, or when a stable intent needs a structured spec before planning. Assumes intent is stable — if still exploring, run brainstorming first. Project-agnostic and language-agnostic.
---

# Spec Writing Skill

A six-phase drafting protocol that converts brainstorming output into a `SPEC-*.md` satisfying this skill's spec-writing guide. Sits between `brainstorming` (intent exploration) and `spec-review` (audit) in the spec workflow:

```
brainstorming        → spec-writing         → nax spec lint           → spec-review      → nax plan
(intent exploration)   (intent → SPEC-*.md)   (machine-extraction gate) (codebase audit)   (decompose to PRD)
```

The `nax spec lint` stage runs inside Phase 6, immediately before the `spec-review`
handoff — it is a distinct stage because it checks something no other stage does:
whether the draft's machine-extracted sections actually extract. On a host with no
`nax` on PATH the stage is skipped and the skip is recorded in the final report.

Each phase has a stop-the-line gate — if it produces blockers, the next phase doesn't run until they're resolved. Phase 6 lints the draft and then hands it to `spec-review`; any spec-review blocker loops back to the owning phase.

**Execution model.** The spec targets nax **workflow mode**, the `nax run` default since v0.88.0: stories run one at a time, each through one implementer session (it writes the tests and the code), the deterministic gates, one story review (spec + quality verdict) and bounded fix rounds; then one whole-branch review, bounded branch-fix rounds, advisor adjudication of the residual, and a PR. Pipeline mode (`execution.mode: "pipeline"`) is deprecated and frozen; this skill does not tune for it. See guide § Execution model.

## When to Activate

- User says "draft the spec for X", "write SPEC-Y.md", "convert this into a spec"
- User invokes `/spec-writing <source>` explicitly
- After `brainstorming` has produced a stable intent summary and the user signals "ready to write it up"
- When extending existing code and the user wants a guide-conformant spec rather than a free-form design doc

## When NOT to Activate

- User is still exploring intent — run `brainstorming` first; this skill assumes intent is stable
- User wants codebase audit of an existing spec — use `spec-review` instead
- User wants to decompose a stable spec into per-story PRD — use the project's planner (e.g. `nax plan`)
- Spec is for a one-off script with no downstream pipeline (no PRD, no per-story execution) — the guide's structure is overkill; write free-form
- The request is a feasibility probe ("can we…?") whose output is an answer, not code to keep — investigate and report a recommendation instead (Pre-flight Step 0's Probe path)

## Red Flags

These thoughts mean stop — you are rationalizing:

| Thought | Reality |
|---------|---------|
| "The intent is obvious, skip the Phase 1 field confirmation" | Misread intent is cheapest to fix before drafting. Required fields block for a reason. |
| "The `[unit]` tag makes the mechanism clear" | The planner strips tags from ~97% of ACs. The mechanism must be legible from the AC's prose alone. |
| "'Update affected tests' covers the Modifies entry" | The reason text is carried verbatim into the implementer prompt. A summary destroys the authorisation's specificity. |
| "Two paths in one Modifies bullet saves space" | The extractor takes only the leading backticked path; the second is swallowed and never authorised. |
| "The story can just update `.nax/rules/` too" | `.nax/` is read-only to the run (only `.nax/scratchpad/` is writable). A `.nax/` change is a manual step recorded in `## Out of Scope`, never a story's work. |
| "The guide says 15 ACs, so 15 is the cap" | The host's `maxAcCount` ranges 6–24 across real projects. Resolve it in Pre-flight and size against that. |
| "It needs 9 stories, so it must be split" | There is no story ceiling. Split on independence (separate capabilities, a bundle of unrelated fixes), never on count. See Phase 4 § Feature size. |
| "spec-review will catch it downstream" | Phase 6's own sweep is the primary gate; spec-review is defense-in-depth, not a backstop for known debt. |
| "It grew mid-draft, but I'm nearly done" | The ratchet is one-way: scale discovered mid-draft upgrades the Step 0 classification. Stop, split, re-enter. |
| "I just wrote this — reviewing it inline is faster" | The drafter's assumptions are what the audit tests. Dispatch the fresh reviewer; inline is only for hosts without subagents. |

## Inputs

- **Required:** brainstorm source — any of:
  - In-conversation context (the user has been discussing intent with you)
  - Path to a markdown file (notes, brainstorm export, draft stub)
  - Pasted summary in the invocation
- **Required:** target spec path — where to write the output (e.g. `docs/specs/SPEC-feature.md`)
- **Optional:** path to host project's rule store(s) if not auto-discoverable — nax-native `.nax/rules/` and/or Claude `.claude/rules/`

## Pre-flight

### Step 0 — Triage the intent's scale

One feature = one spec = one PRD — that is the planner's unit of execution, so classify the intent against it before committing to a single spec, and say the classification out loud so the user can override it:

- **Probe** — a feasibility question ("can we…?", "is it possible…?") whose output is an answer, not code to keep. No spec; investigate cheaply and report a recommendation. This skill does not apply.
- **Bounded** — a single well-scoped change, to existing code or a small greenfield piece (greenfield features often land here at 1–2 stories; see Greenfield specs under Operational rules). A one- or two-story spec is proportionate — proceed to step 1 and size accordingly — or use the one-off-script opt-out under When NOT to Activate.
- **Feature-sized** — one coherent capability that ships as one reviewable PR, usually 3–8 stories. There is no story ceiling; a capability that structurally needs more takes more (Phase 4 § Feature size). Proceed to step 1.
- **Multi-subsystem** — the intent describes several independently deliverable subsystems. Do **not** draft one spec: they would ship as one branch under one branch review, a human would have to merge unrelated work as one PR, and the dependency structure between subsystems would never be stated. Decompose into **one feature per subsystem**, state the dependency order between them, confirm the split with the user, then draft the *first* feature's spec through this skill — the rest queue behind it, each with its own spec and PRD.

**One-way ratchet.** Scale discovered mid-draft upgrades the classification — a bounded draft that grows past one story, or a feature whose stories split into two independent arcs, stops where it is: say so, split, and re-enter with the new classification. Nothing downgrades mid-draft.

### Steps 1–3 — Verify input, discover conventions, resolve the size gate

Before Phase 1:

1. **Verify brainstorm input is present.** If user invokes cold with no brainstorm context, no file, no inline summary: redirect to `brainstorming` and halt.
2. **Discover host conventions.** Load the project's rule store(s) to build forbidden-pattern and required-pattern lists. These feed Phase 5 (AC drafting) and Phase 3 (codebase grounding). Run both `ls .nax/rules/` and `ls .claude/rules/`, then read every `*.md` under each that exists.

   **Precedence — nax rules win.** When a project has both stores, `.nax/rules/` is the canonical, agent-neutral SSOT: per-agent shims (`CLAUDE.md`, `AGENTS.md`, `GEMINI.md`) are generated one-way *from* it via `nax rules export`, and manual edits to those shims are not read back. `.claude/rules/` is a Claude-specific layer (and a migration *source* for `.nax/rules/`, not a generated output). Apply this order, higher wins on conflict:

   1. `.nax/rules/*.md` — **highest priority** (nax-native canonical store)
   2. `.claude/rules/*.md` — Claude-specific layer; use as a supplement, but a `.nax/rules/` directive overrides a conflicting `.claude/rules/` one.

   nax rule files are path-scoped via frontmatter (`paths`, `appliesTo`, optional `priority`). For spec-level convention extraction, read all of them; when an AC or design block targets a specific package/path, prefer the rules whose `paths`/`appliesTo` match. Missing both stores is non-fatal — note in the report that project rules were not found and fall back to the guide's defaults.

3. **Read the project's story-size gate.** Load `<repo>/.nax/config.json` and read `precheck.storySizeGate`:

   | key | meaning | fallback when absent |
   |:---|:---|:---|
   | `enabled` | whether `nax plan` enforces the gate at all | `true` |
   | `maxAcCount` | hard cap on ACs per story | `15` |
   | `maxBulletPoints` | hard cap on description bullets per story | `15` |

   **State the resolved numbers before Phase 4** and size every story against *those*, not against the guide's generic 15 — observed values across real projects range from **6** to **24**, so the guide's number is wrong more often than right. If the file or the key is missing, say so and use the fallbacks. If `enabled` is `false`, the gate will not fail the run, but keep sizing to `maxAcCount` anyway — an oversized story is a planning problem before it is a precheck problem.

   **Root config only.** Do **not** read `.nax/mono/<pkg>/config.json` — per-package configs exist to override *commands* (build/test/lint), not sizing policy.

## Workflow

Phase outputs accumulate into the target spec file. At the end of each phase, the skill writes (or overwrites) `<target-path>` with the sections drafted so far plus an HTML comment marking the last completed phase:

```html
<!-- spec-writing: completed-through-phase-<N> -->
```

**The marker is the FIRST line of the file, above the `# SPEC:` heading — never at the end.** A trailing HTML comment is absorbed into `Out of Scope` extraction, lint-clean (see the guide's `## Out of Scope` traps); the region above the first heading is the only safe home. Phase 6 deletes the marker on a clean pass, so a finished spec carries no HTML comment at all.

This enables re-entry: if the user interrupts after Phase 3, the file on disk has the Summary, Motivation, and Design (Integration only) sections plus the phase marker. Re-invoking the skill reads the marker and resumes from the next phase.

### Phase 1 — Brainstorm ingestion

Read the brainstorm source. Extract structured fields:

- **Feature goal** — one sentence: what this does. *(required)*
- **Motivation** — what's broken / missing / requested. *(required)*
- **Issues fully resolved** — capture same-repository issue numbers the feature fully closes. Ask which issues it closes when the source leaves closure intent ambiguous; reuse explicit answers already supplied. Emit `Closes: #N, #M` below the title only for fully resolved issues, outside fences. Omit the line when there are none. Related or partly addressed issues stay in prose and Out of Scope (guide § `Closes:`).
- **In-scope** — what this spec will deliver. *(required)*
- **Out-of-scope** — what this spec explicitly defers or prohibits (feature-scoped prohibitions like "do not bump dependency X" route here — guide § Constraint routing). *(required)* This is not a
  throwaway field: it becomes the spec's `## Out of Scope` section, which `nax plan`
  parses into the PRD's `outOfScope` array and copies onto every story — the only
  channel by which a deferred arc reaches an implementer that never sees the spec.
  Capture each deferral as its own self-contained statement (see the guide's
  [reference/spec-writing-guide.md](reference/spec-writing-guide.md), section
  "`## Out of Scope` — machine-extracted, write it to the contract"). If the brainstorm
  states nothing was deferred, say so explicitly and confirm with the user rather than
  leaving the field blank.
- **Design decisions already made** — concrete choices (LLM vs AST, sync vs async, schema shape). *(capture if present)*
- **Constraints** — performance, compatibility, security, deadlines, version floors, dependency bans. *(capture if present — Phase 2 routes each one to a channel; see guide § Constraint routing)*
- **Naming choices** — type names, function names, file paths. *(capture if present — do not prompt the user to commit to names here; they emerge during Design)*
- **Extension vs greenfield** — does this modify existing code, or create new modules? Note: many features are **partial extension** (some new code + some existing-code modification) — capture both touchpoints. *(required)*
- **New package vs in-place (monorepo only)** — if the repo is a workspace monorepo, classify greenfield work as either **new modules inside an existing package** or a **completely new package** (a new workspace member with its own manifest/build). This drives the scaffolding gate below. *(required when the repo is a monorepo)*

Surface what was extracted to the user with a one-line summary per field. If any **required** field is missing or contradictory, ask targeted questions before proceeding. Optional fields stay blank.

#### New-package scaffolding gate (monorepo only)

Triggered when **both** hold:

1. The repo is a **workspace monorepo** — detect via any of: `workspaces` in root `package.json`, `pnpm-workspace.yaml`, a Cargo `[workspace]`, `go.work`, a Nx/Turbo/Lerna config, or an existing `.nax/mono/` directory.
2. This feature introduces a **completely new package** — a new workspace member with its own manifest and build, not just new files inside an existing package.

When triggered, ask the user: *scaffold the new package now, or leave package creation to the implementer?* Per the Dialogue-cadence rule, **batch this into Phase 1's single question prompt** alongside any missing-field questions — don't issue it as a separate round-trip. Do not scaffold silently — package creation is a side-effecting structural change, so it waits for the user's answer; the scaffold *action* below runs only after Phase 1's questions are resolved.

- **User says scaffold:** invoke the **`nax-setup` skill** to scaffold and wire the new package (its skeleton + per-package `.nax/mono/<pkg>/config.json` wired to the package's real build/test/lint/typecheck commands). After it completes, record the new package path and its resolved quality commands — Phase 3 grounds against the scaffolded skeleton, and Phase 5 verification notes cite the wired build/static gate.
  - **If the `nax-setup` skill is not available** (not installed in this environment): tell the user it's missing and offer a **best-effort scaffold** instead — only proceed on explicit user approval. The fallback mirrors a sibling package: create the new workspace member (manifest, `src/`, test dir, register it in the workspace list) following the conventions of an existing package in the monorepo, then add a per-package `.nax/mono/<pkg>/config.json` wired to the package's real build/test/lint/typecheck commands. Note in the spec that scaffolding was best-effort (no `nax-setup` skill) so the user can verify it. If the user declines the fallback, treat as "User declines" below.
- **User declines:** note the package as not-yet-existing. Phase 3 has no precedent to read for it (treat as pure-greenfield), and Phase 5 must phrase the package's build/static-gate notes as "once the package's `<build command>` is wired."

If only one of the two conditions holds (not a monorepo, or new modules inside an existing package), skip this gate entirely.

**Blocker:** required field missing; "extension vs greenfield" classification absent; monorepo new-package scaffolding gate triggered but unresolved (user not asked, or answered "scaffold" but the scaffold — via `nax-setup` or best-effort fallback — has not yet been performed).

**Output (written to file):** Summary section and Motivation section drafted from the required fields. If scaffolding ran, the Design section records the new package path and its wired quality commands (in the Integration block if the feature also extends existing code, otherwise as a standalone Design note).

### Phase 2 — Coverage map

Map the extracted intent onto the guide's required sections (Summary, Motivation, Design, Stories, Acceptance Criteria). For each section, classify:

- **Covered** — brainstorm has the content; draft it directly.
- **Partial** — some content; flag the gap and ask the user.
- **Missing** — no content; ask the user before drafting.

Also detect **conditional sub-sections** from the guide and check each:

- CLI tool? → require exit codes, stdout/stderr split, output format example.
- New file format? → require concrete example with every supported field.
- Extending existing code? → require Integration block (existing types, integration point, patterns to follow).
- Multi-implementation feature (LLM vs AST vs regex)? → require Approach declaration.
- Failure modes? → require fail-open/fail-closed, retry behaviour, error output.

For each missing sub-section the spec requires, ask the user one focused question. Batch the questions in a single prompt to minimise round-trips.

Also **route every constraint captured in Phase 1** — the guide's § Constraint routing table is the SSOT: a feature-scoped prohibition → a `## Out of Scope` bullet; a testable behaviour → an AC in its owning story (drafted in Phase 5); an authorisation to break an existing assertion → a `### Modifies` entry (drafted in Phase 4); a repo-wide, feature-transcending convention → the project rule store (propose that edit to the user — it outlives this feature — and leave a one-line pointer in Design naming the rule file; if the user declines, fall back to an `## Out of Scope` bullet). Record the chosen route per constraint — Phase 6's sweep re-reads the routes and blocks on any not materialized. A constraint left as Design prose reaches the implementer only through planner paraphrase — the same loss mode as an unextracted deferral.

Once the stories exist (Phase 4), **mark every Design section with the stories it governs**: `(US-00N)` at the end of its heading, or `Applies to:` on the first line under it (guide § Design sections name their stories).

**Blocker:** any required sub-section is `missing` and the user hasn't answered the corresponding question; a Phase 1 constraint routed to no channel (guide § Constraint routing).

**Output (written to file):** Design section scaffolded with required sub-sections (Integration / Approach / CLI Behavior / File Format / Failure Handling as applicable). Content is drafted from brainstorm + user answers; the Integration block is left as a placeholder if the feature touches existing code, to be filled by Phase 3.

### Phase 3 — Codebase grounding (extension touchpoints only)

Runs on the **extension-touching portions** of the feature. Pure-greenfield features skip this phase entirely. Mixed features (part extension, part new code) run Phase 3 against the extension touchpoints only — the new-code portions are not grounded here (they have no existing precedent to read).

For each extension touchpoint:

1. **Read the named integration points.** If the user named types/functions/files in Phase 1, open them. Verify they exist and capture their actual signatures.
2. **Identify existing patterns to mirror.** Find a similar feature already implemented in the codebase (e.g. an existing review plugin if speccing a new review check). Note its file layout, naming, error handling pattern.
3. **Detect novel shapes.** If the brainstorm proposes a code shape with no precedent in the codebase (e.g. a deterministic op in a codebase of LLM-only ops), flag for inclusion of a worked skeleton in Design (per guide's "Implementation Approach" rule).

This is a **light symbol audit** — not the full Phase 1 of spec-review. Its purpose is to ensure the Design's Integration block references real symbols with correct signatures, and that novel shapes for new code are paired with worked skeletons.

4. **Pair every mutated symbol with its target shape.** Split the Integration block in two: symbols the feature only **reads** get a single verified listing; symbols the feature **changes** get a `Baseline:` / `Target:` pair, under a lead-in saying the baseline exists only to locate the code and is never the interface to implement. A verified pre-change signature listed on its own is promoted by `nax plan` into the story's synthesised `**Interface**` block, where it contradicts that story's own acceptance criteria — no code fence needed. If in doubt, state only the target. See the guide's "State the target shape, not just the baseline".

**Blocker:** named integration point doesn't exist; novel shape proposed without a worked skeleton planned; a symbol the feature changes is listed at its pre-change shape with no target stated.

**Output (written to file):** Design § Integration block filled with verified symbols/signatures and pattern citations, mutated symbols carrying baseline/target pairs. Worked skeletons inserted for novel shapes.

### Phase 4 — Story decomposition

Estimate AC count and files touched from the intent + design notes. Apply the guide's **hard sizing bounds**:

> **Reads vs creates (see guide § Context Hints).** Per story, separate the files
> into a `Context Files` list (files the story **reads** → `contextFiles`) and a
> `Creates` list (new files the story **authors** → `expectedFiles`). Never list a
> file **this story** creates under its own `Context Files` — it trips a false
> "Relevant file not found" warning at runtime and loses the create-intent hint.
> **Exception — cross-story produced files:** a file an **upstream dependency**
> story creates may be listed under a consumer story's `Context Files` (annotate
> it, e.g. `` `ProposalCard.tsx` — created by US-002, integrated here ``). It is
> absent at plan time but exists at the consumer's runtime (dependencies run
> first), so it is a legitimate read — not a file this story authors. See
> guide § Context Hints.
>
> **Third list — `Modifies` (→ `modifiedFiles`).** An EXISTING file this story's
> own correct change necessarily breaks, almost always a test whose closed-world
> assertion pins a shape the story mutates. **It is a separate top-level
> `### Modifies` section, NOT a per-story label alongside `Context Files:` and
> `Creates:`** — writing it as one looks consistent and silently loses every
> entry: nested inside a `### Context Files` section the paths are extracted as
> `contextFiles` (the implementer is told to *read* the test, not that it may
> change it); under no section at all they extract to nothing. Group entries
> under a bold `**US-00N**` lead-in — which must be **ALONE on its line**, since
> it is matched against the whole line, so a `- ` bullet prefix or any trailing
> text makes it not a lead-in and the entries beneath attribute to no story. The
> section sits between `## Stories` and `## Acceptance Criteria`, sibling to
> `### Seams`. State the file, the assertion, and the invariant that replaces it — the text is carried **verbatim** into the implementer prompt, so
> "update affected tests" is a loss, not a summary. An entry with no `**US-00N**`
> group above it is dropped with a warning. **Write one file per bullet** — a
> bullet yields exactly one entry, because the extractor takes the leading
> backticked path and folds everything after it into the reason, so a
> comma-separated second path is swallowed and never authorised. Repeat the
> shared reason per bullet rather than grouping paths. Omitting a needed entry
> deadlocks the story: a correct implementation fails an old assertion and the
> implementer's remaining move is to revert. If nothing needs modifying, write
> the section anyway and open it with `None.` plus the justification. See
> guide § Context Hints.

**Must split** (lower bound enforcement):
- More ACs than the `maxAcCount` resolved in Pre-flight step 3 (fallback 15), **counted as assertions, not bullets.** `nax plan` atomically splits a compound AC into one AC per assertion, so 13 bullets can plan to 21 — split them while authoring and the spec count matches the PRD count. Also check description bullets against the resolved `maxBulletPoints`. (See guide § Story Sizing for why.)
- Context Files list >5 (the read list; `Creates` is counted separately)
- Story mixes additive ACs ("add X") and destructive ACs ("delete Y", "rename Z", "consolidate W") — split with destruction in a terminal-cleanup story
- Story has both "add new feature" and "refactor existing code"
- **(monorepo only)** Story touches more than one workspace package — split into one story per package so each story has a single `Workdir`. A repo-root-only story (root config, workspace manifest) is not a split trigger; it takes `Workdir: .` (see Workdir assignment below). This split applies before the Must-merge checks: a per-package split is structural and is never merged back into a multi-package story.

**Must merge** (granularity — story too small):
- Merge two stories when **either** condition holds: (a) they share a module and at least one has <4 ACs; or (b) one is meaningless without the other (regardless of module). **Never merge if the result would breach a Must-split rule above** (e.g. combined ACs over the resolved `maxAcCount`, additive+destructive mix) — leave them separate.
- **Granularity tiebreaker:** if the feature can be expressed in N-1 stories without breaching any Must-split rule, prefer N-1. Every story pays a fixed gates + story-review pass, and a story that exists only because the work "felt separable" is fragile. Story count is driven up by split rules, never by a preference to decompose. Single-story specs are acceptable for tiny features.

**Feature size** (the upper bound is on the feature, not on story count):
- There is **no story ceiling.** Measured across 58 workflow-mode runs, wall time and cost per story stay flat (about 0.35 h and $0.45 per story from 2 to 17 stories), so story count is not a cost lever.
- What grows with size is the **branch residual**: findings still open after the bounded branch-fix rounds, which go to the advisor and then to a human in the PR. Runs with a residual: 0 of 20 at ≤5 stories, 5 of 27 at 6–7, 4 of 11 at 8 or more.
- **At 8 or more stories**, say so in the Phase 4 proposal and confirm the spec is **one capability**. If it is a bundle of independent fixes or capabilities (4 of the 9 residual runs were hardening bundles), split it into features per Step 0's Multi-subsystem rule. If it is one coherent capability, proceed — expect a draft PR more often.
- Do **not** size the branch from `### Modifies` + `Creates`: declared paths undercount the files a run actually changes by about 2x (median; 1.2x–3.4x interquartile), so they do not predict branch size.

Detect **removal keywords** in the intent (`delete|remove|consolidate|retire|rename|migrate`). If any present:

- Plan a **terminal-cleanup story** at the end of the dependency chain.
- The terminal story is **deletion-only**: no new code — file deletions, caller migrations, import removals. Its removals are verified by the host project's build/static gate (compiler, linter, `bun run typecheck`), not by runtime acceptance criteria; record the gate command in the story's verification note.

Detect **producer/consumer seams**. A seam exists when story A introduces a **new externally-visible symbol** — anything added to a barrel/`index.ts`, exported from a module entry point, or otherwise callable from outside its declaring file — and story B is expected to call it. Pure internal helpers (file-local functions, non-exported types) do not need seam ACs.

For each seam:

- Plan a **Seam invariant** declared in B's ACs: a behavioral `[unit]`/`[integration]` AC where B's test stubs/spies the new symbol, triggers B's production path, and asserts the symbol was invoked with the expected arguments (see Phase 5 "Nax-friendly AC format"). This proves the call site exists *and* is wired — never a file-content/grep assertion that the text appears.
  - **Seam altitude — name the entry point, not "the production path."** The trigger must be the **outermost production entry point a real user or event reaches** — an HTTP route, CLI command, event `publish`, scheduled tick — named concretely, *not* an intermediate helper the feature itself introduces. If any wiring logic (a guard, a payload mapping, a once-per-transition/dedup check) sits **between** that entry point and the stubbed symbol, the seam test must enter **above** it, or the wiring ships green-but-blind and downstream adversarial review will (correctly) refuse to pass it. Write "*trigger `GET /orders/{id}` with `fetch_order` returning `filled`*", never "*trigger order placement*". Triggering an intermediate helper directly is not exercising the production path — it tests the stub's stub.
  - **Guarded seams need a re-trigger AC.** If the wiring has once-per-transition, dedup, or idempotency logic, add a second seam AC that **re-triggers the entry point and asserts the symbol is NOT invoked again**. A single-fire assertion cannot detect a missing guard.

There is a second, easily-missed seam: **data availability**. Seam invariants above track that B *invokes* A's symbol; they do **not** track that A's data contract actually *carries* every field B's ACs consume. Whenever a consumer AC renders, charts, plots, or aggregates data from a producer story's report/DTO/response model, check each datum it needs against the producer's declared fields:

- A **distribution / histogram** chart needs samples, bins, or a raw series — a producer exposing only summary percentiles/aggregates (p5/p50/p95) cannot feed it.
- A **time-series / bands / equity-curve** chart needs a per-step series — a producer exposing only per-bucket scalar summaries cannot feed it.
- Any `producer.foo` a consumer AC references must be a declared field on the producer contract.

If the visualization needs data the producer never emits, either **enrich the producer** (add the samples/series to its contract and an AC that produces them) or **write the consumer AC against the data that exists** — name the real datum ("renders a p5/p50/p95 percentile strip"), not a data-rich chart type ("renders the distribution histogram"). The richer noun ships an AC no implementer can satisfy without fabricating data: it may pass a `[unit]` test that only checks an element is present, yet deadlocks the story in semantic/adversarial review, which holds the render to the literal noun. spec-review Phase 8 re-checks this (contract seams) — resolve it at authoring time.

The same seam runs the other way: **request shape**. Whenever an AC has a site submit a payload across a boundary it does not own — HTTP body/query, event or queue message, RPC args, subprocess argv, a file another component parses — **name the wire shape, not the structure it was derived from**:

- ✅ "calls `submitSweep` with `param_grid` as an object keyed by parameter name (`{"period": [14, 21]}`)"
- ❌ "calls `submitSweep` with `param_grid` reflecting the entered grid rows"

The second admits any encoding of "the entered rows" — including an array of `{key, values}` against a `dict[str, list[Any]]` endpoint. Treat *reflects / corresponds to / matches / derived from* as warning words. No test catches this: the consumer asserts on what it *sent*, against a stub that accepts anything. It bites only where the payload is re-encoded (JSON/HTTP, queue, subprocess, file) — a shared type or generated client already enforces agreement. spec-review Phase 8 re-checks this.

#### Workdir assignment (monorepo only)

If the repo is a **workspace monorepo** (detected in Phase 1 — `workspaces` in root `package.json`, `pnpm-workspace.yaml`, Cargo `[workspace]`, `go.work`, Nx/Turbo/Lerna config, or an existing `.nax/mono/` directory), **every story must declare a `Workdir`** — the package directory the story operates in, relative to the repo root.

- The value is a single package path that matches a workspace member (e.g. `apps/api`, `apps/web`, `packages/core`) — ideally one with a wired per-package `.nax/mono/<pkg>/config.json`, so nax runs that package's build/test/lint/typecheck gates in the right directory.
- A story that operates only on repo-root files (root config, the workspace manifest, top-level tooling) takes `Workdir: .`.
- A story must never carry more than one package — the per-package Must-split rule above guarantees a single-valued `Workdir`. If you find yourself wanting two packages in one `Workdir`, split the story.
- For a **new package** scaffolded in Phase 1, the `Workdir` is that new package's path.
- Non-monorepo repos do not use `Workdir` — omit it entirely (do not write `Workdir: .` for a single-package repo).

`nax plan` maps each story's `Workdir` to the `workdir` field in `prd.json`, scoping the implementation session and quality gates to that package.

Every story must declare `Depends on US-001[, US-002]` or `No dependencies.` (`Depends on none.` also works), on its declaring line or in its prose within `## Stories`, outside fences and outside `### Modifies` / `### Seams` / `### Context Files` / `### Creates`. `Dependencies: US-001.` and a separate `### Dependencies` summary are not machine-read declarations. See the guide's Dependencies contract. Missing means unstated, not independent; repeated declarations must agree, and an empty declaration must not coexist with named dependencies.

Number stories in dependency order: a story may depend only on lower-numbered stories. `nax plan` keeps the spec's IDs and the run follows the graph, so a forward reference (US-001 depends on US-002) makes the run start at US-002 and the numbers stop telling a human what is left. If the list comes out of order, renumber it and update every reference that moves. See the guide's "Story IDs follow dependency order".

Propose the story list with these explicit dependencies (and per-story `Workdir` when monorepo) to the user. Confirm before proceeding.

**Blocker:** any story lacks a machine-readable dependency statement, has conflicting declarations, or names an unknown dependency, self-dependency, or cycle; any story depends on a higher-numbered story (renumber in dependency order); a Must-split or Must-merge rule not resolved; 8+ stories with neither a split into features nor a recorded one-capability confirmation; removal keywords present with no terminal-cleanup story planned; new externally-visible symbol without a planned seam AC for its consumer story; a consumer AC that renders/charts/aggregates data absent from the producer contract's declared fields (contract seam); **monorepo detected and any story is missing a `Workdir`, carries more than one package, or names a package path that is not a workspace member**.

**Output (written to file):** Stories section sized by the rules above (no fixed count), explicit machine-readable dependency declarations, per-story `Context Files` (reads) and `Creates` (new files), a top-level `### Modifies` section grouping existing files each story is authorised to change (or `None.` with a justification), a single-valued `Workdir` per story when the repo is a monorepo, terminal-cleanup story if applicable, and a `### Seams` block listing cross-story invariants.

### Phase 5 — AC drafting

For each story, draft ACs in two tracks:

**Track A — Behavioural ACs.** Per the guide's "Acceptance Criteria Format":

- One AC = one assertion.
- Concrete identifiers (function names, return types, error messages) — at least one per AC; it is the reviewer's only groundable quote surface (guide Rule 2).
- Specifies HOW things connect.
- No quality gates, no meta-ACs about tests passing, no vague verbs.
- **Pin every meaningful input class** (guide Rule 9). For a function whose inputs split into behaviourally distinct classes (sync vs async, present vs absent, valid vs malformed), write an AC per class handled and defer the rest to **Out-of-scope**. A class left silent is contested territory the reviewers cannot converge on.
- **State the composition when a function declares 2+ thresholds, limits or modes** (guide Rule 13). State the order the axes compose in — normally an ordered pipeline — and add one AC per interaction the order makes observable; checked **per pair**. Where several constants bound one quantity, state the satisfiability relation too.
- **Pin every applicable risk property, or declare it out of scope** (guide Rule 10 — the adversarial-scope rule; the canonical per-domain property table lives there). If a story touches a risk-sensitive domain — auth/sessions, rate limiting, replay (TOTP/OTP/MFA/nonce), idempotency/dedup stores, multi-tenancy, concurrency/atomicity, expiry/TTL, crypto/secrets — enumerate that domain's properties and either encode each as an executable AC or list it in the story's **Out of scope** with a one-line reason. Coverage is **per property**: a partial Out-of-scope section does not cover what it does not name.

- **Pin every failure-handling row, or defer it** (guide Rule 11). Every row in the story's `### Failure Handling` subsection must produce at least one AC in its owning story, or appear in that story's **Out of scope**. Otherwise `nax plan` authors the AC itself, in its own words. **Non-goal:** pin only rows the design already states — unanticipated negative paths belong in the planner's `suggestedCriteria`.

- **Pin every design mandate that names an API, or make the prose non-normative** (guide Rule 12). Design prose that constrains *how* the implementation must work by naming a symbol, API or call order — a "Library APIs used:" list, "X goes through `foo()` directly", "through A, **not** `B`", a numbered call sequence — is a normative contract. For each, either write an AC pinning the call observably, soften the prose to non-normative wording, or name it in the owning story's **Out of scope**. Sweep the *whole* Design section, not just `### Failure Handling`. **Fires on third-party and standard-library APIs too** — every other "must be invoked" guard here (two-anchor rule, seam ACs, unpaired-export blocker) triggers only on symbols this spec exports, so a dependency-API mandate has no other guard. **Mocked-collaborator corollary:** where the harness stubs the mandated dependency wholesale, an AC asserting only a downstream outcome is non-discriminating — the double gets shaped to whatever the implementation calls. Assert on the double's captured calls, or give the double the real contract (including the inputs on which it returns nothing). Unlike Rule 11, the planner does not backfill this: an unpinned mandate is reachable by no test and by exactly one detector — semantic review, which blocks on green code round after round.


- **Prefix every hoisted deferral with `US-00N only:`** (guide § per-story deferrals). Keep the story-local `**Out of scope:**` block; when the deferred property is one an adversarial reviewer would plausibly block on, *also* add a feature-level bullet — only that list is backfilled deterministically. The prefix is mandatory: `nax plan` copies the feature list onto every story, so an unprefixed hoist waives the property everywhere.


**Track B — Verification anchoring.** This is not a second list of ACs — it is the rule that every Track A AC must itself *be* the executable anchor (a real runtime test the implementer writes fail-first, then makes pass), plus the extra anchors (seam ACs, gate notes) below. Translate each mechanical claim into the behaviour that proves it:

- **Symbol exists / is usable** → don't assert the source text contains the name; assert you can *use* it. "Importing/referencing `Symbol` from `<module>` succeeds and `Symbol` is usable as a `<class|struct|function|type>`" — a `[unit]` test that imports and exercises it. (Pasting the name into a comment passes a grep; it fails an import-and-use test.)
- **Type / shape** → construct or obtain the value, assert its type/fields/return shape.
- **Config field default** → construct the config with the field unset, assert the resolved value equals the documented default.
- **New exported symbol from Track A** → pair with a **seam AC** (the **two-anchor rule**): the consumer's `[unit]`/`[integration]` test stubs the new symbol, triggers the consumer's production path **at the named outermost entry point** (route / command / event / tick — never an intermediate helper the feature introduces; see the seam-altitude rule in Phase 4), and asserts the symbol was invoked with the expected arguments. This proves *used*, not just *present*. If the wiring is guarded (once-per-transition/dedup), add the re-trigger AC that asserts a second trigger does not re-invoke. **When both the stubbed symbol and the entry point already exist** (neither is created by this spec), open the named entry point and confirm it actually reaches that symbol — including any enabling flag or guard on the path, and the specific method you are asserting on — *before* writing the AC. If a guard gates the path, either set it in the AC's own fixture or make it production config the story creates (a sibling AC declaring the option true) — and say which. If it does not reach at all, the AC describes wiring the story must first create: say so explicitly, or drop the AC. An AC asserting a call path that does not exist becomes an test that can never go green **and** a verbatim quote surface the adversarial reviewer can cite indefinitely.
- **Removal / absence** → **not** an acceptance criterion. Deleting a symbol is a compile error in statically-typed languages (Go, Rust, C++, TS) and only a weak runtime check in dynamic ones — neither is a fail-first-then-pass test an agent can implement. Route removal to the host project's **build/static gate** (compiler, linter, `bun run typecheck`) and record the gate command in the story's verification note. (For a dynamic-language project where "accessing the removed member raises the language's missing-member error" is meaningful, a `[unit]` test is *optional*, not required.)
- **Meta-ACs** (architectural invariants like "only N edit points") → if it isn't a runtime behaviour an implementer can test, it's not an AC. Express it as the build/static gate, or drop it.

**Track C — No-test stories.** A story with no runtime behaviour (documentation, prose rule/skill files, CI or tool config no test loads) still needs **at least one AC**: nax's PRD schema rejects an empty `acceptanceCriteria` for every story, no-test included. Mark the story `**No-test:** <one-line reason>` and write `[review]` ACs — artifact plus locus (file + heading/key/job), the end state the reviewer confirms from the diff, one fact each, no shell and no "does not contain". `[review]` is valid **only** in a no-test story; a story with any runtime behaviour keeps runtime tags and splits its prose/config part out. See the guide's "No-test stories".

After drafting:

1. Verify every AC has a verification mechanism tag: `[unit]` / `[integration]` / `[cli]`, or `[review]` in a story marked **No-test:**. Verify every story, no-test included, has at least one AC. The legacy `[grep]`, `[file]`, and `[verbatim]` tags are **banned** — they describe file-content greps, which are not agent-implementable test cases (see "Why" below). **Note the tag is authoring-time only:** `nax plan` strips it from ~97% of ACs (331/12547 retain one corpus-wide), so nothing downstream reads it. Its job is to force *you* to name a mechanism. Because only the prose survives, **the mechanism must be legible from the AC's wording itself** — if the tag is the only thing telling a reader what kind of test this is, rewrite the AC.
2. Verify every AC is a behaviour an implementer can write as a fail-first test — no "file X contains Y" / "file X matches regex Z" / "file X does not contain Y" assertions.
3. Verify the AC contains **zero shell commands** (no `grep`, `wc`, `find`, `awk`, `sed`, `|`, `$(...)`).
4. Verify the two-anchor rule on every new exported symbol (behavioral seam AC present).
5. Verify removal keywords trace to a build/static-gate verification note, not to an AC.
6. Verify every `### Failure Handling` row traces to an AC in its owning story, or to that story's **Out of scope**. Do not add ACs for failure paths the design does not state.
7. Verify every seam AC whose stubbed symbol **and** entry point both already exist names an entry point that genuinely reaches it — path present, any gating flag turned on by the AC's fixture or by production config the story creates, and the named method actually called. (If either endpoint is new, the path is being created and there is nothing to check.)

**Blocker:** untagged AC; a story with zero ACs (no-test included — `nax plan` rejects it); a `[review]` AC in a story not marked **No-test:**; AC tagged `[grep]` / `[file]` / `[verbatim]`; AC expressed as a file-content / grep / "file contains" assertion; **any AC containing a shell command** (`grep`, `wc -l`, `find`, `awk`, `sed`, shell pipe `|`) **or a language-specific test API** (`readFileSync`, `expect()`, `assert "X" in ...`, `os.ReadFile`, etc.); unpaired new externally-visible symbol with no behavioral seam AC (as defined in Phase 4); **seam AC over two already-existing endpoints whose entry point does not reach the stubbed symbol**; removal keyword encoded as an AC instead of a build/static-gate note; aspirational meta-AC; **risk-sensitive story with a canonical risk property neither encoded as an AC nor declared out of scope** (adversarial-scope rule); **a `### Failure Handling` row with neither a covering AC nor an out-of-scope entry** (guide Rule 11); **a Design-prose mandate naming a specific API, symbol or call sequence with neither a covering AC nor an out-of-scope entry in its owning story** (guide Rule 12); **two ACs that read literally demand opposite outputs for one input** (guide Rule 13).

**Major:** **two or more thresholds/limits/modes on one function with nothing stating how they compose** (guide Rule 13).

#### Nax-friendly AC format (mandatory)

`nax plan` decomposes the spec into `prd.json`, and each `acceptanceCriteria` entry becomes the direct input to a **nax agent implementation session**: the agent writes a failing test, then writes production code to make it pass. So **every AC must be a real runtime test case**, stated in **language-neutral prose** so the generator can emit it in the host project's framework — `bun:test` for TypeScript, `pytest` for Python, `go test` for Go, `cargo test` for Rust, JUnit for Java, etc.

Name the function/symbol, the inputs, and the expected output/exception/side-effect. The generator picks `expect()` / `assert` / `assert.Equal` / `assert_eq!` / `assertEquals`.

| ❌ Forbidden (file-content / grep / shell / language-specific) | ✅ Required (language-neutral runtime behaviour) |
|:---|:---|
| `[file]` `path/file` contains a line matching `^def foo\(` | `[unit]` calling `foo()` with `<inputs>` returns `<expected>` (and `foo` is importable from `<module>`). |
| `[file]` `file` contains the substring `BacktestCancelled` | `[unit]` `BacktestCancelled` is importable from `<module>` and is a subtype of the language's base error type. |
| `[file]` `file` contains field `timeout` with default `30` | `[unit]` constructing `Config` with `timeout` unset yields `config.timeout == 30`. |
| `[file]` no file under `src/` contains `old_symbol` | *(not an AC)* removal verified by build/static gate — note: `<build/lint command, e.g. bun run typecheck>`. |
| `` `grep -nE "PAT" path` returns 1 match `` | `[integration]` stub `<callee>`; trigger `<named entry point — route/command/event, above any wiring guard>`; assert `<callee>` called once with `<args>` (+ a re-trigger AC asserting no second call when the wiring is guarded). |
| `readFileSync(path).includes("X")` / `assert "X" in open(path).read()` | name the runtime behaviour that the presence of `X` is supposed to enable, and assert *that*. |

State the **behaviour**, not the implementation and not the source text. "Symbol is present in the file" is a meta-test about source text: it passes when the name is pasted anywhere — even in a comment — and proves nothing about whether the symbol is importable, correctly typed, or wired into a caller. Assert the behaviour the symbol enables instead.

**Why:** `prd.json` ACs run as agent-implemented tests, not as a static grep gate. A file-content assertion (1) passes as soon as the string appears anywhere in the file, (2) never verifies the symbol is importable/usable/typed, and (3) gives the implementer no signal about what the symbol must *do*. Negative-grep assertions ("no file contains X") can't be expressed as a runtime test at all. Shell pipelines and language-specific assertion APIs additionally break the polyglot generator. Language-neutral behavioural prose is the only form that survives `nax plan` into an executable, meaningful test. Static greps that you still want as a CI gate belong in `bun run typecheck` / a linter, never in `acceptanceCriteria`.

**Output (written to file):** Acceptance Criteria section, per-story AC blocks with verification anchors. Risk-sensitive stories additionally carry an `**Out of scope:**` list under their AC block naming each deferred risk property with its one-line reason. At this point the spec file is structurally complete.

### Phase 6 — Final-audit handoff

By Phase 6 the target file already contains the complete draft (Phases 1–5 wrote incrementally). This phase performs the final audit by **dispatching spec-review to a fresh reviewer** — a subagent that loads the spec-review skill and runs its phases 1-8 against the draft, given crafted context only:

- the spec path and the project root,
- the story-size gate numbers resolved in Pre-flight step 3,
- the rule-store paths discovered in Pre-flight step 2,
- the `nax spec lint` outcome (clean / N `[BLOCK]` findings fixed / skipped — nax not on PATH).

**The drafting session itself runs the `nax spec lint` stage and every pre-handoff sweep below *before* dispatching** — the reviewer receives a draft those gates have already passed, and the lint-outcome bullet is what tells it not to re-run them. Never hand over the drafting session's history. The drafter's assumptions — that a seam path exists, that a constant was obviously delegated — are exactly what the audit must test, and a reviewer that inherits them cannot; self-review bias is the one defect class an in-session pass structurally misses. The reviewer returns the report; its grep/read evidence stays in its own context, keeping the audit's 50–150 tool calls out of the drafting session.

**Fallback — no subagents on this host:** run spec-review inline (load the skill and run it in-session, as this phase formerly did) and record `inline — no subagent host` in the report's spec-review mode parenthetical, so the reader knows the audit was not fresh-eyes.

**Verify before editing.** Each returned blocker is checked against the codebase before the draft is changed — a reviewer can be wrong. Where the evidence contradicts a finding, push back in the report with that evidence and record the ruling; never edit the draft to satisfy a false positive.

#### Stage: `nax spec lint` (run first)

This is the pipeline's machine-extraction gate, shown between `spec-writing` and
`spec-review` in the banner above. It executes here, at the top of Phase 6, so
that a spec which `nax plan` would refuse never reaches the codebase audit.

The draft's `### Modifies`, `### Context Files` and `## Out of Scope` sections are
read by fixed parsers, and each **fails silently**: a section the parser cannot
see is not an error, it is simply absent from the PRD. On a nax host project run

```
nax spec lint <path-to-spec.md>
```

It runs the real extractors over the draft and exits non-zero exactly when
`nax plan` would refuse the spec. Fix every `[BLOCK]` finding in-file before
proceeding; `[warn]` findings are judgement calls.

**When `nax` is not on PATH** (or the command is unavailable), skip the stage and
record the skip as `skipped — nax not on PATH` on the report's **spec lint** line.
Do not fail the phase: this skill is project-agnostic and the stage is the only
part of it that requires a nax host. The sweep below still runs.

A dropped `Modifies` entry is otherwise findable only by planning the spec and
diffing the PRD, which is why this stage runs before the handoff rather than after.

#### Declaration sweep (mandatory, before spec-review)

- For every story in `## Stories`, verify a machine-readable `Depends on US-001[, US-002]`, `No dependencies.`, or `Depends on none.` statement on the declaring line or in its prose. Ignore fenced examples and grouped `Modifies` / `Seams` / `Context Files` / `Creates` reasons. Missing or conflicting declarations, unknown IDs, self-dependencies, cycles, and a dependency on a higher-numbered story block handoff; a separate dependency summary cannot satisfy this gate.
- Reconcile every issue Summary or other feature prose says the feature closes, fixes, or resolves against the plain `Closes: #N, #M` line below the title. Validate each token as a bare same-repo `#N` (no trailing punctuation), outside fences. Missing closure claims, invalid tokens, or an issue listed for closure while its resolution is excluded by Out of Scope block handoff. Related and partly addressed issues stay in prose; omit `Closes:` when there are no fully resolved issues. Confirm ambiguous closure intent with the user instead of silently claiming it.

These checks still run after a clean `nax spec lint`; lint passing does not establish that these declarations are present or reflect the author's intent. spec-review Phase 5 checks them again, and Phase 9 compares dependency sets after planning.

#### Pre-handoff shell sweep (mandatory)

Before invoking spec-review, grep the draft for non-runtime AC tokens. Any hit is a Phase 5 regression that must be fixed in-file before Phase 6 proceeds — do **not** rely on spec-review Phase 7 to catch this; that's a defense-in-depth check, not the primary gate.

Banned tokens (treat each hit as a blocker):

- Deprecated tags: `[grep]`, `[file]`, `[verbatim]` (file-content assertions are not agent-implementable tests).
- File-content phrasing in an AC: `contains the substring`, `contains exactly`, `matches the regex`, `does not contain`, `no file under` — these describe greps, not behaviours.
- `grep -` / `grep "` / `grep '`
- ` wc -l` / ` wc -c`
- ` find ` (as a shell invocation, not the English word)
- ` awk ` / ` sed `
- Shell pipe inside backticks: `` ` ... | ... ` ``
- Command substitution: `$(` inside backticks

For each hit, rewrite the AC into the runtime behaviour it is meant to prove, using the conversion table in §Nax-friendly AC format above (or move a removal/absence claim to the story's build/static-gate verification note). Re-grep until zero hits remain.

**Why this blocks:** nax has no shell executor — an implementation session writes a failing test and makes it pass, so a file-content / shell AC is not implementable (see the guide's anti-pattern table). Catching it here saves a planner round-trip; spec-review Phase 7/9 are defense-in-depth.

#### Constraint-route materialization (same gate)

Re-read the routes recorded in Phase 2. Each routed constraint must now exist at its destination: the `## Out of Scope` bullet present, the AC drafted, the `### Modifies` entry written, or the rule-store edit made with its one-line Design pointer. A route recorded and never materialized is a **blocker** — fix in-file before handoff. This is the silent loss the routing step exists to prevent; do not leave it for spec-review's Step 8c.

#### `.nax/` write sweep (same gate)

Every `### Creates` and `### Modifies` entry must sit outside `.nax/`, except `.nax/scratchpad/`, and no AC or story text may have a `.nax/` edit as its outcome. The guide's § Paths under `.nax/` are read-only to the run explains why. `Context Files` entries under `.nax/` are reads and are fine. Each hit is a blocker: move the change out of the run as a manual step recorded in `## Out of Scope`, or cite the project's write opt-in in Design. `nax spec lint` does not flag this, so this sweep is the primary gate, and spec-review Phase 5 Step 7b re-checks it.

#### Placeholder-sentinel sweep (same gate, second list)

The planner carries spec text into the implementer prompt verbatim or near-verbatim — Stories/Design prose is synthesised into the story's `description`, `### Modifies` reasons are copied verbatim, and `## Out of Scope` bullets are backfilled verbatim. A placeholder in any of them ships as an instruction, and in review as an ungroundable quote surface. Grep the four channel-reaching surfaces (Stories/Design prose, AC bullets, `## Out of Scope` bullets, `### Modifies` reasons) for these sentinels; each hit is a blocker to fix in-file:

- `TBD`, `TODO`, `FIXME`, `???` — **exception:** a bare `TBD`/`None.`/`N/A` as the *entire* `## Out of Scope` body is filtered by the extractor as "nothing deferred" and is not a hit; prefer a bare `None.` per the guide
- `handle … appropriately` / `handle … properly` / `as appropriate` — name the input, the error type, and the behaviour instead
- a trailing `etc.` inside an AC — an implementer cannot test an et-cetera; enumerate or defer to Out-of-scope (checked as a read-pass over AC bullets — a line grep cannot scope it)
- `similar to US-00N` / `same as US-00N` — stories execute in isolated sessions and the reader may never see US-00N; repeat the content
- `add validation` / `add error handling` with no named input, error type, or behaviour — a sentence that already names all three is not a hit; the sentinel is unpinned negative space, not the verb

A hit inside a fenced example block, or in Motivation prose quoting existing code, is not a finding. These sentinels are legal markdown and extract cleanly, so `nax spec lint` never flags them — this sweep is the primary gate (spec-review Phase 5 re-checks as defense-in-depth). Then dispatch the fresh reviewer (inline on the fallback host).

Loop policy:

- **First pass — no blockers:** hand the spec back to the user with a one-line summary. Done.
- **First pass — blockers:** identify which spec-writing phase owns each blocker (Phase 3 owns symbol-existence blockers, Phase 5 owns AC-tagging blockers, etc.). Fix in-file, then dispatch a fresh reviewer again (inline on the fallback host).
- **Second pass — still blockers:** stop. Hand back the partial spec with the remaining blocker list and ask the user to resolve. Two passes is the cap — further loops on a fundamentally broken draft burn budget without converging.

Do **not** invoke spec-review's Phase 9 (PRD fidelity) — there is no PRD yet. That phase runs after the host project's planner step (e.g. `nax plan`).

**Blocker:** spec-review reports unresolved blockers after 2 passes.

**Output (written to file):** Spec file as at Phase 5 with the phase marker **removed**, if spec-review passed clean — the handed-off spec carries no HTML comment (see the marker-placement rule under Workflow). Otherwise the file is updated with whichever blockers were fixed in pass 1 and the marker stays at `phase-5` so re-entry knows the audit is unresolved.

## Operational rules

### One fact, one home

[reference/spec-writing-guide.md](reference/spec-writing-guide.md) is the **rule SSOT**: it owns rule statements, formats, lookup tables, rationale, and evidence. This file owns the **workflow** — phase order, what each phase produces, and what blocks it.

So when a phase enforces a guide rule, state the directive and cite the rule (`guide Rule 9`); do **not** restate its reasoning here. Corpus statistics, real-case anecdotes, and "why this matters" belong in the guide. A rule explained in both files will drift, and this file is loaded on every invocation while the guide is read on demand — duplication costs context on every run.

The same split applies to spec-review: its `SKILL.md` carries the phase contract, its `checklists/` carry the procedure.

### Dialogue cadence

Phases 1, 2, 4 routinely require user input. Batch questions per phase — never ask one question, wait, then ask another in the same phase. The user should see one question prompt per phase, with all open questions in that prompt.

### Re-entry

Each phase writes the target file at completion and updates the phase marker comment on the file's **first line** (see the Workflow section for why the placement is load-bearing):

```html
<!-- spec-writing: completed-through-phase-<N> -->
```

If the user re-invokes the skill on a path that already exists:

1. Read the file. Grep for the phase marker.
2. If a marker is present: resume from `<N>+1`. The earlier sections are treated as already-drafted (do not re-prompt for Phase 1 fields the user has already answered). A marker never reads `phase-6` — Phase 6 deletes it on a clean pass.
3. If the file has no phase marker: it is either a completed skill run or a hand-edited spec — indistinguishable by design, and handled the same way. Offer to run spec-review, or to restart from Phase 1 with the existing content as a "brainstorm source."

### Greenfield specs

Phase 3 is skipped. Phase 4 may produce simpler decomposition (often 1-2 stories for greenfield CLI tools). Phase 5's two-anchor rule still applies — even for new code, isolated unit tests don't prove the production caller works.

**Monorepo new-package case.** When the greenfield work is a *completely new package* in a workspace monorepo, Phase 1's new-package scaffolding gate fires first: ask the user whether to scaffold, and if yes invoke the `nax-setup` skill to create and wire the package before drafting continues. If scaffolding ran, Phase 3 grounds against the new skeleton (no longer pure-greenfield for that package) and Phase 5 cites the wired per-package build/static gate; if declined, treat the package as pure-greenfield and phrase gate notes as pending package wiring.

### Removal-heavy specs

When the intent is dominated by deletions (consolidation specs, dead-code cleanup), Phase 4 will produce a terminal-cleanup story that's the bulk of the work. Its removals are verified by the host project's build/static gate (the compiler/linter rejects references to deleted symbols; `bun run typecheck` or a lint step confirms absence) — recorded as a verification note on the story, **not** as runtime acceptance criteria. Don't pad with behavioural ACs to make it feel "balanced," and don't invent file-content "does not contain" ACs — those aren't agent-implementable tests.

## Output format

The skill writes a `SPEC-*.md` matching the guide's structure. (During Phases 1–5 the phase marker occupies line 1, above the `# SPEC:` heading; Phase 6 removes it, so the finished shape below carries none.) The `Closes:` line below is optional: replace its example IDs with the fully resolved same-repo issues from Phase 1, or omit the line when there are none.

```markdown
# SPEC: <Feature Name>

Closes: #123, #456

## Summary
<one paragraph from Phase 1>

## Motivation
<from Phase 1>

## Design
<from Phase 2 coverage map + Phase 3 grounding>
### Integration (if extending)
<mutated symbols as Baseline/Target pairs; read-only symbols as single listings>
### Approach (if multi-implementation)
### CLI Behavior (if CLI)
### File Format (if new format)
### Failure Handling

## Out of Scope
<from Phase 1's Out-of-scope field — one self-contained bullet per deferred item, machine-extracted by `nax plan`; see the guide's `## Out of Scope` contract>

## Stories
<from Phase 4 — stories sized per Phase 4 (no fixed count), each explicitly stating `Depends on US-001[, US-002]` or `No dependencies.` in its declaring line/prose; each story carries a single-valued `Workdir: <package path>` when the repo is a monorepo>
### Context Files / Creates
<from Phase 4 — per story, under a `**US-00N**` lead-in ALONE on its line>
### Modifies
<from Phase 4 — existing files each story may change, under a `**US-00N**` lead-in ALONE on its line; `None.` plus a justification when there are none>
### Seams
<from Phase 4 — cross-story invariants>

## Acceptance Criteria
<from Phase 5 — per-story ACs with verification anchors>
```

After writing, produce a single-message summary to the user:

```markdown
# Spec Drafted — <spec path>

**Source:** <brainstorm source>
**Phases run:** 6 of 6
**spec lint:** <clean / N [BLOCK] findings fixed / skipped — nax not on PATH>
**spec-review:** <ready / blockers resolved after N iterations> (<fresh reviewer / inline — no subagent host>)

## What was drafted
- <N> stories, <M> ACs total (all runtime `[unit]`/`[integration]`/`[cli]`)
- Terminal-cleanup story: <yes/no> (removals verified via build/static gate: <command>)
- Seam ACs declared: <count>
- Risk-sensitive stories: <count> — each risk property pinned as an AC or declared out of scope
- Feature-level `## Out of Scope`: <count> bullets (extractable by `nax plan` into `prd.outOfScope`)
- Monorepo: <yes/no> — when yes, each story scoped to a `Workdir` (<list of distinct package paths>)

## User decisions captured
1. <decision from Phase 1>
2. <decision from Phase 2>
...

## Findings overruled
<only when a reviewer finding was rejected — per finding: the finding, the codebase evidence that contradicts it, and the ruling. Omit the section when nothing was overruled.>

## Next step
`nax spec lint` <passed clean / was skipped — nax not on PATH; run it on a nax host before `nax plan`>.
Run `spec-review --spec <path>` for a full codebase audit before `nax plan`.
```

## What this skill is NOT

- **Not brainstorming.** Assumes intent is stable. If intent is fluid, redirect to `brainstorming`.
- **Not spec-review.** Performs only a light symbol audit in Phase 3 and dispatches full spec-review to a fresh reviewer in Phase 6. Doesn't replace spec-review's nine phases.
- **Not `nax plan`.** Decomposes into stories at the spec level (user-visible capabilities, sized per Phase 4), not into PRD slices (per-AC executable plans).
- **Not a design reviewer.** Doesn't judge whether the design is good — only whether it's structured per the guide. Use `architect` or `code-reviewer` for design quality.
- **Not project-specific.** Rules come from [reference/spec-writing-guide.md](reference/spec-writing-guide.md) and the host project's rule store(s) — `.nax/rules/` (nax-native canonical store, higher priority) and/or `.claude/rules/`. Same skill works on any project.

## Cost & cadence

| Phase | Tool calls | Tokens | Notes |
|:---|:---|:---|:---|
| 1 — Ingest | 1-5 | 2-5k | Read brainstorm source. |
| 2 — Coverage | 0-2 | 3-8k | Mapping + question batching. |
| 3 — Grounding | 10-50 | 5-15k | Variable; greenfield skips this. |
| 4 — Decompose | 0-5 | 5-10k | Mostly LLM drafting. |
| 5 — AC drafting | 0-5 | 10-25k | Largest drafting phase. |
| 6 — Audit dispatch | 2-10 (drafting session) | 5-15k (drafting session) | Dispatches spec-review 1-2 times; the audit's 50-150 tool calls / 20-50k tokens run in the reviewer subagent (inline fallback keeps the old cost in-session). |
| **Total (extension)** | **60-220** | **50-130k** | Typical. |
| **Total (greenfield)** | **20-80** | **45-115k** | Phase 3 skipped, lighter Phase 6. |

Totals are all-in (drafting session + reviewer subagent); on a fresh-reviewer host the drafting session itself stays well under them.

Use this skill:

- **Once per spec** during the drafting workflow, after `brainstorming` and before `spec-review`
- **Not iteratively during drafting** — the user should review the output spec, edit it, then re-run `spec-review` standalone for revisions
- **Re-entry is supported** but full re-runs are not the intended cadence

## Spec-Writing Guide

See [reference/spec-writing-guide.md](reference/spec-writing-guide.md).
