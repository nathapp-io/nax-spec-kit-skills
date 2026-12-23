import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { checkPrd, compilePrd } from "../skills/spec-to-prd/scripts/compile.mjs";

const repoRoot = tmpdir();
const STORIES = "### US-001: Core\n\nNo dependencies.\n\nBuild it.\n\n### US-002: Wire\n\nDepends on US-001.\n\nCall it.";
const CRITERIA = "### US-001\n- [unit] a\n\n### US-002\n- [unit] b";
const spec = (design) => `# SPEC: Demo\n\n## Summary\n\nx\n\n${design}\n\n## Stories\n\n${STORIES}\n\n## Acceptance Criteria\n\n${CRITERIA}\n`;
const compile = (design) => compilePrd(spec(design), { feature: "demo", repoRoot, project: "demo", now: new Date(0) });
const descriptions = (design) => compile(design).prd.userStories.map((story) => story.description);
const check = (design, prd = compile(design).prd) => checkPrd(spec(design), prd, { repoRoot });

test("a section goes word for word to the stories its Applies to line names", () => {
  const design = "## Design\n\n### Layout\n\nApplies to: US-002.\n\nThe margin is 8 mm.\n\n1. Left first.\n2. Then right.";
  const [core, wire] = descriptions(design);
  assert.ok(wire.includes("Design rules:\n\n**Layout**\n\nThe margin is 8 mm.\n\n1. Left first.\n2. Then right."));
  assert.doesNotMatch(wire, /Applies to/);
  assert.doesNotMatch(core, /margin/);
  assert.deepEqual(compile(design).notes.designRules, [{ section: "Design > Layout", stories: ["US-002"] }]);
  assert.deepEqual(compile(design).notes.sectionsNotCarried, []);
  assert.deepEqual(check(design).problems, []);
});

for (const [name, marker, expected] of [
  ["two stories", "Applies to: US-001, US-002.", [true, true]],
  ["two stories joined by and", "Applies to: US-001 and US-002", [true, true]],
  ["bold label", "**Applies to:** us-001", [true, false]],
  ["bold label, colon outside", "**Applies to**: US-001", [true, false]],
  ["every story", "Applies to: all stories.", [true, true]],
  ["background", "Applies to: background.", [false, false]],
]) {
  test(`reads a marker for ${name}`, () => {
    const design = `## Design\n\n### Layout\n\n${marker}\n\nThe margin is 8 mm.`;
    assert.deepEqual(descriptions(design).map((text) => text.includes("The margin is 8 mm.")), expected);
    assert.deepEqual(check(design).problems, []);
  });
}

test("story IDs in brackets at the end of a heading assign the section", () => {
  const design = "## Design\n\n### Read credit (US-001, US-002)\n\nA `&` ends the command.";
  for (const text of descriptions(design)) assert.ok(text.includes("**Read credit**\n\nA `&` ends the command."));
  assert.deepEqual(check(design).problems, []);
});

test("a deeper heading follows its parent unless it has its own marker", () => {
  const design = "## Design\n\n### Layout (US-001)\n\nMargins.\n\n#### Edges\n\nRound.\n\n#### Fonts\n\nApplies to: US-002.\n\nSerif.";
  const [core, wire] = descriptions(design);
  assert.ok(core.includes("**Layout: Edges**\n\nRound."));
  assert.doesNotMatch(core, /Serif/);
  assert.ok(wire.includes("**Layout: Fonts**\n\nSerif."));
  assert.doesNotMatch(wire, /Margins|Round/);
});

test("a marker under an H2 covers its own text, not the sections below it", () => {
  const design = "## Design\n\nApplies to: all stories.\n\nFiles stay under 600 lines.\n\n### Layout\n\nThe margin is 8 mm.";
  for (const text of descriptions(design)) assert.ok(text.includes("Files stay under 600 lines.") && !text.includes("8 mm"));
  assert.deepEqual(compile(design).notes.sectionsNotCarried, ["Design > Layout"]);
});

test("check fails while a section is neither assigned nor background", () => {
  const design = "## Design\n\nIntro.\n\n### Layout\n\nThe margin is 8 mm.\n\n### Why\n\nApplies to: background.\n\nHistory.\n\n## Rollout\n\nDark first.";
  const { notes } = compile(design);
  assert.deepEqual(notes.sectionsNotCarried, ["Design", "Design > Layout", "Rollout"]);
  assert.deepEqual(notes.backgroundSections, ["Design > Why"]);
  const { problems } = check(design);
  assert.equal(problems.length, 3);
  assert.match(problems[1], /Design > Layout.*Applies to/);
});

test("a heading with no text of its own needs no marker", () => {
  assert.deepEqual(check("## Design\n\n<!-- note -->\n\n---\n\n### Layout (US-001)\n\nMargins.").problems, []);
});

test("check fails when an assigned rule is cut from the PRD", () => {
  const design = "## Design\n\n### Layout (US-001)\n\nThe margin is 8 mm.";
  const { prd } = compile(design);
  const cut = { ...prd, userStories: prd.userStories.map((story) => ({ ...story, description: story.description.replace("8 mm", "9 mm") })) };
  assert.match(check(design, cut).problems.join("\n"), /US-001/);
});

test("markers and headings inside a code fence are plain text", () => {
  const design = "## Design\n\n### Format (US-001)\n\n```md\n### Other (US-002)\nApplies to: US-002.\n```";
  const [core, wire] = descriptions(design);
  assert.ok(core.includes("```md\n### Other (US-002)\nApplies to: US-002.\n```"));
  assert.doesNotMatch(wire, /Other/);
});

test("a sentence that only starts like a marker leaves the section unassigned", () => {
  const design = "## Design\n\n### Paths\n\nApplies to: Linux and macOS.";
  assert.deepEqual(compile(design).notes.sectionsNotCarried, ["Design > Paths"]);
});

for (const [name, design, expected] of [
  ["an undeclared story", "### Layout\n\nApplies to: US-009.\n\nx", /US-009.*not declare/],
  ["an undeclared story in a heading", "### Layout (US-009)\n\nx", /US-009.*not declare/],
  ["a range", "### Layout\n\nApplies to: US-001 to US-002.\n\nx", /Applies to: US-001 to US-002/],
  ["a condition after the list", "### Layout\n\nApplies to: US-001, except on Windows.\n\nx", /except on Windows/],
  ["a marker below the text", "### Layout\n\nx\n\nApplies to: US-001.", /first line/],
  ["two markers", "### Layout\n\nApplies to: US-001.\nApplies to: US-002.\n\nx", /first line/],
  ["a heading and a marker that disagree", "### Layout (US-001)\n\nApplies to: US-002.\n\nx", /disagree/],
]) {
  test(`refuses ${name}`, () => assert.throws(() => compile(`## Design\n\n${design}`), expected));
}
