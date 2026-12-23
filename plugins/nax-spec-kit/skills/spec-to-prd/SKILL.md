---
name: spec-to-prd
description: Use when a reviewed SPEC-*.md or .nax/features/<name>/spec.md needs a prd.json for `nax run` without the `nax plan` model call - "compile the spec to a PRD", "make the PRD from the spec", "skip nax plan", "planner is too slow", or `/spec-to-prd <spec>`. Not for a spec that has not passed spec-review, or for splitting a story that is too large.
---

# Spec to PRD

Compile a reviewed spec into `prd.json` with a script, have a fresh reviewer compare the two, then add what the script could not carry.

The script copies stories, criteria, dependencies, file lists, authorised edits and exclusions word for word, and refuses a line it could read two ways. A PRD has no field for design prose, and **the implementer never sees the spec**, so a design section reaches a story only when the spec says which one (see "Design sections"). The script cannot judge whether that choice is right. That is why a freshly compiled PRD is a draft, however clean the checks look.

## When to use which

| Situation | Use |
|---|---|
| Spec passed spec-review, stories already sized | this skill |
| Spec not reviewed yet | `spec-review` first |
| No spec, or stories still need splitting or designing | `nax plan` |
| `routing.agents.profiles` is not empty (the planner picks an agent per story) | `nax plan` |

## Workflow

`<skill>` is this skill's folder. The scripts need Node 20+ and nothing else, and call no model.

### Design sections

Each section under `## Design`, or under any other H2 the PRD has no field for, says which stories it governs:

```markdown
### Read credit (US-004)

### Size limits

Applies to: US-001, US-003.
```

The two forms mean the same. `Applies to: all stories.` and `Applies to: background.` (explains, but binds nobody) also work. The line comes first under its heading. A deeper heading follows its parent unless it has its own marker; text directly under an H2 needs a marker of its own.

`compile` copies the section into the description of each story it names. `check` fails while a section with text has no marker.

### 1. Lint the spec

```bash
nax spec lint -d <repo> <spec.md>
```

Fix blocking findings in the spec. If `nax` is not installed, skip this and say so in the report.

### 2. Compile

```bash
node <skill>/scripts/compile-prd.mjs compile --spec <spec.md> --feature <name> --repo <repo>
```

This writes `<repo>/.nax/features/<name>/prd.json`. When it refuses, it lists what the spec leaves unsaid. Correct the **spec** (see "Changing the spec") and compile again; do not write the PRD by hand to get past it.

`--force` replaces an existing PRD, **including anything Step 4 added to it**. Use it freely on a draft you compiled in this session; for any other PRD, ask the user first.

Keep the printed report. `designRules` shows which stories each design section went to. `sectionsNotCarried` lists the sections with no marker: add one to each in the spec and compile again. If you cannot tell which stories a section governs, that is a question for the user, not a `background`. `backgroundSections` and `textOutsideStories` name the text that reached no story. `exclusionsAtLimit: true` means nax's limit of 25 exclusions was reached and later ones may be cut: merge some in the spec.

### 3. Review with fresh eyes

Dispatch a **new subagent** to run `spec-review --spec <spec.md> --prd <prd.json> --phase 9`. Give it the spec path, the PRD path, the repo, and `designRules`, `backgroundSections` and `textOutsideStories` from Step 2. Phase 9 alone does not cover two things a compiled PRD needs, so ask for them by name:

- **Design coverage:** does each section in `designRules` go to every story it governs? A missing story is a major. For each rule, limit, wording and invariant in `backgroundSections` and `textOutsideStories`, which story's `description` or criterion carries it? None is a major.
- **Tests the stories break:** search the repo's tests and check scripts for assertions about behaviour a story changes or removes. One that no `### Modifies` entry authorises is a blocker, because the implementer may not touch it. Its fix is in the spec.

Ask for each finding's severity, story and spec line. Tell it to return findings in its reply and to write no file, not even the phase's `prd-fidelity-report.md`.

No subagents on this host: run the phase yourself and write "self-reviewed" in the report.

### 4. Add what is missing

First settle every finding whose fix is in the spec, and recompile. Only then make additions, because a recompile discards them.

Resolve every blocker and major. Resolve a minor when the spec clearly backs a small addition. Every fix is an **addition**:

| Missing | Where it goes |
|---|---|
| Design section sent to the wrong stories, or wrongly marked `background` | its marker in the **spec**; then compile again |
| One rule from a `background` section, or from text outside the stories | end of the owning story's `description`, with the spec's exact values |
| Required behaviour no criterion tests (often a failure-handling row) | a new entry at the end of `acceptanceCriteria`, traceable to a spec line |
| Rule that applies to several stories | the `description` of each story it governs |
| File to read | `contextFiles` |
| Wrong story, dependency, exclusion, authorised edit or criterion | the **spec**; then compile again |

Leave `analysis`, `tags` and `storyPoints` alone: `analysis` is not reliably shown to the implementer, `tags` can change how nax routes the story, and `storyPoints` is unused. Add only what the spec says.

#### Changing the spec

The spec has been reviewed, so its meaning is the user's to change.

- **Form only** (a missing `No dependencies.`, a heading nax cannot read, two paths in one bullet, an `Applies to:` line on a section whose stories are clear from its text): correct it, and list the edit in the report.
- **Meaning** (a new authorised edit, criterion, exclusion or dependency): do not edit. Finish the other steps, then put the exact proposed line under "Needs your decision" and call the PRD **not ready**.

### 5. Check

```bash
node <skill>/scripts/compile-prd.mjs check --spec <spec.md> --feature <name> --repo <repo>
```

It must print `"ok": true`. It confirms that the spec's own text is still intact and that every design section has a marker, and lists the criteria you added; read that list against the spec once more. It cannot tell whether Step 4 was complete.

### 6. Report

State, in this order:

1. **PRD:** path, stories, criteria compiled and criteria added.
2. **Review:** fresh reviewer or self-reviewed; findings by severity; what was fixed and where; what was left and why.
3. **Check:** `ok`, or the problems.
4. **Tier:** see below.
5. **Needs your decision:** proposed spec changes, or "none".
6. **Next:** once nothing is waiting for a decision, the exact `nax run` command, for the user to approve. It is billed and commits to the current branch, so do not start it yourself.

## Which model tier the stories start on

A planner judges each story's complexity; a script cannot. The compiled label only counts criteria. When the project uses nax's story classifier in apply mode (nax 0.96.15+), the classifier sets the starting tier and the label is only its fallback:

```json
{ "routing": { "classifier": { "mode": "apply", "model": "<provider/model>" } } }
```

Check `.config.routing.classifier.mode` in the output of `nax config -d <repo> --json --profile <profiles>`. If the mode is not `apply`, say in the report that tiers come from the criteria count.

## Common mistakes

| Mistake | Result |
|---|---|
| "Lint, compile and check all pass, so it is ready" | None of them knows whether a design section went to the right stories. Without Step 3 the PRD is unreviewed. |
| Marking a section `background` to get past `check` | The rule in it reaches nobody. |
| Sending a broad section to every story | Each story carries text it does not need, and nax warns about long descriptions. Split the section and mark each part. |
| Reviewing the PRD in the session that built it | The builder's assumptions are what the review tests. |
| Adding an authorised edit to the spec because it is obviously needed | It changes what the user approved. Propose it. |
| Rewording a criterion or tidying a description | `check` fails: the spec's wording is the contract. |
| Putting a missing rule in `analysis` | The implementer may never see it. |
