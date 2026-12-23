// Layouts that once lost, moved or inverted spec text. Each must either compile to
// the right place or be refused; silence is the failure.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkPrd, compilePrd } from "../skills/spec-to-prd/scripts/compile.mjs";

const cli = join(dirname(fileURLToPath(import.meta.url)), "../skills/spec-to-prd/scripts/compile-prd.mjs");
const temps = [];
after(() => temps.forEach((dir) => rmSync(dir, { recursive: true, force: true })));
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), "spec-layouts-"));
  temps.push(dir);
  return dir;
};

const compile = (text, repoRoot = tempDir()) => compilePrd(text, { feature: "demo", repoRoot, project: "demo", now: new Date(0) });
const STORY = "### US-001 — Core\n\nNo dependencies.\n\nBuild it.";
const TWO = `${STORY}\n\n### US-002 — Wire\n\nDepends on US-001.\n\nCall it.`;
const spec = (stories, criteria) => `# SPEC\n\n## Stories\n\n${stories}\n\n## Acceptance Criteria\n\n${criteria}\n`;
const first = (criteria) => compile(spec(STORY, `### US-001\n\n${criteria}`)).prd.userStories[0];

const EXCLUSIONS = {
  "inline marker that introduces a list": ["- [unit] a\n\n**Out of scope:** the following:\n- Retry\n- Paging", ["Retry", "Paging"]],
  "inline text with bullets directly under it": ["- [unit] a\n\n**Out of scope:** not here.\n- Retry", ["not here.", "Retry"]],
  heading: ["- [unit] a\n\n#### Out of Scope\n\n- Retry", ["Retry"]],
  "heading with other wording": ["- [unit] a\n\n#### Non-goals\n- Retry", ["Retry"]],
  "not in scope": ["- [unit] a\n\n**Not in scope:**\n- Retry", ["Retry"]],
  "plain label": ["- [unit] a\n\nOut of scope:\n- Retry", ["Retry"]],
  "plain label right under a criterion": ["- [unit] a\nOut of scope:\n- Retry", ["Retry"]],
  "bulleted label": ["- [unit] a\n- Out of scope: retry", ["retry"]],
  "bulleted bold label": ["- [unit] a\n- **Out of scope:** retry", ["retry"]],
};
for (const [name, [criteria, expected]] of Object.entries(EXCLUSIONS)) {
  test(`exclusion as ${name}`, () => {
    const story = first(criteria);
    assert.deepEqual(story.acceptanceCriteria, ["[unit] a"]);
    assert.deepEqual(story.outOfScope, expected);
  });
}

test("a tagged criterion about scope stays a criterion", () => {
  assert.deepEqual(first("- [unit] Out of scope: tokens are refused").acceptanceCriteria, ["[unit] Out of scope: tokens are refused"]);
});

test("refuses when a bullet could be either an exclusion or a criterion", () => {
  for (const criteria of [
    "**Out of scope:**\n- Retry\n\n- [unit] a\n- [unit] b",
    "- [unit] a\n\n**Out of scope:** paging.\n- [unit] b",
    "- [unit] a\n\n**Out of scope:** paging.\n\n- Retry",
    "- [unit] a\n- Out of scope requests are refused",
  ]) assert.throws(() => first(criteria), /US-001.*(exclusion|out of scope)/i, criteria);
});

test("a heading ends an exclusion list", () => {
  const story = first("- [unit] a\n\n**Out of scope:**\n- Retry\n\n#### Error handling\n\n- [unit] b");
  assert.deepEqual(story.acceptanceCriteria, ["[unit] a", "[unit] b"]);
  assert.deepEqual(story.outOfScope, ["Retry"]);
});

test("a paragraph or rule after the list is not glued to the last criterion", () => {
  assert.deepEqual(first("- [unit] a\n\nAll criteria run on PostgreSQL.").acceptanceCriteria, ["[unit] a"]);
  assert.match(first("- [unit] a\n\nAll criteria run on PostgreSQL.").description, /All criteria run on PostgreSQL\./);
  assert.deepEqual(first("- [unit] a\n\n---").acceptanceCriteria, ["[unit] a"]);
  assert.deepEqual(first("- [unit] a\n---").acceptanceCriteria, ["[unit] a"]);
  assert.deepEqual(first("- [unit] a\n\n  more of a").acceptanceCriteria, ["[unit] a more of a"]);
});

test("criteria lists may be indented or use +, and a nested tagged bullet is refused", () => {
  assert.deepEqual(first("  - [unit] a\n  - [unit] b").acceptanceCriteria, ["[unit] a", "[unit] b"]);
  assert.deepEqual(first("+ [unit] a\n+ [unit] b").acceptanceCriteria, ["[unit] a", "[unit] b"]);
  assert.throws(() => first("- [unit] a\n  - [unit] b"), /US-001.*nested/i);
});

test("a file-list label must name only the story", () => {
  for (const list of ["Modifies", "Context Files", "Creates"]) {
    const files = `### ${list}\n\n**US-001**\n- \`t/a.ts\` — x\n\n**US-002 — Wire**\n- \`t/b.ts\` — y`;
    assert.throws(() => compile(spec(`${TWO}\n\n${files}`, "### US-001\n- [unit] a\n\n### US-002\n- [unit] b")), /US-002 — Wire/);
  }
});

test("seams, file reasons and list-like headings are not dropped", () => {
  const stories = `${STORY}\n\n#### Creates the index lazily\n\nOn first read.\n\n### Context Files\n\n**US-001**\n- \`src/a.ts\` — copy its locking order\n\n### Creates\n\n**US-001**\n- \`src/b.ts\` — holds the index\n\n### Seams\n\n- [integration] stub \`run\``;
  const { prd, notes } = compile(spec(stories, "### US-001\n- [unit] a"));
  const { description } = prd.userStories[0];
  assert.match(description, /Creates the index lazily\n\nOn first read\./);
  assert.match(description, /`src\/a\.ts` — copy its locking order/);
  assert.match(description, /`src\/b\.ts` — holds the index/);
  assert.ok(notes.textOutsideStories.includes("- [integration] stub `run`"));
});

test("refuses a repeated section, a repeated story and conflicting statements", () => {
  const cases = [
    [`${spec(STORY, "### US-001\n- [unit] a")}\n## Stories (phase 2)\n\n### US-003 — Later\n\nNo dependencies.\n`, /Stories.*more than once/i],
    [spec(`${STORY}\n\n${STORY}`, "### US-001\n- [unit] a"), /US-001.*more than once/i],
    [spec("1. **US-001: Core** — No dependencies.\n2. **US-002: Wire** — Depends on US-001.\n   - **US-001** supplies the parser.", "### US-001\n- [unit] a\n\n### US-002\n- [unit] b"), /US-001.*more than once/i],
    [spec(STORY.replace("No dep", "Workdir: `a`\nWorkdir: `b`\nNo dep"), "### US-001\n- [unit] a"), /US-001 states 2 different Workdir/],
    [spec(`${TWO.replace("Depends on US-001.", "No dependencies on Redis. Depends on US-001.")}`, "### US-001\n- [unit] a\n\n### US-002\n- [unit] b"), /US-002 states both/],
  ];
  for (const [text, expected] of cases) assert.throws(() => compile(text), expected);
});

test("a bold story mention inside criteria stays with its story", () => {
  const { prd } = compile(spec(TWO, "### US-001\n- [unit] a\n\n### US-002\n- **US-001** output is parsed\n- [unit] b"));
  assert.deepEqual(prd.userStories[1].acceptanceCriteria, ["**US-001** output is parsed", "[unit] b"]);
});

test("refuses more authorised edits than nax keeps", () => {
  const bullets = Array.from({ length: 45 }, (_, i) => `- \`t/${i}.ts\` — x`).join("\n");
  assert.throws(() => compile(spec(`${STORY}\n\n### Modifies\n\n**US-001**\n${bullets}`, "### US-001\n- [unit] a")), /US-001.*45.*Modifies/);
});

test("reports an exclusion list that reaches nax's limit", () => {
  const bullets = Array.from({ length: 30 }, (_, i) => `- no ${i}`).join("\n");
  const { notes } = compile(`## Out of Scope\n\n${bullets}\n\n${spec(STORY, "### US-001\n- [unit] a")}`);
  assert.equal(notes.exclusionsAtLimit, true);
});

test("one file spelled two ways is one authorised edit", () => {
  const { prd } = compile(spec(`${STORY}\n\n### Modifies\n\n**US-001**\n- \`./t/a.ts\` — x\n- \`t/a.ts\` — y`, "### US-001\n- [unit] a"));
  assert.deepEqual(prd.userStories[0].modifiedFiles, [{ path: "t/a.ts", reason: "x. Also: y" }]);
});

test("CRLF and a byte-order mark change nothing", () => {
  const text = spec(`${TWO}\n\n### Modifies\n\n**US-001**\n- \`t/a.ts\` — the job workdir: \`tmp/x\` is absolute; order depends on US-003 no longer`, "### US-001\n- [unit] a\n\n### US-002\n- [unit] b");
  assert.deepEqual(compile(`\uFEFF${text.replaceAll("\n", "\r\n")}`).prd, compile(text).prd);
});

test("refuses absurdly long lines quickly", () => {
  assert.throws(() => compile(spec(STORY, `### US-001\n- [unit] a\n\n${"|".repeat(100_000)}`)), /line \d+ .*long/i);
});

test("check notices a removed file", () => {
  const text = spec(`${STORY}\n\n### Context Files\n\n**US-001**\n- \`src/a.ts\` — x\n\n### Creates\n\n**US-001**\n- \`src/b.ts\` — y`, "### US-001\n- [unit] a");
  const repoRoot = tempDir();
  const { prd } = compile(text, repoRoot);
  for (const field of ["contextFiles", "expectedFiles"]) {
    const copy = structuredClone(prd);
    delete copy.userStories[0][field];
    assert.match(checkPrd(text, copy, { repoRoot }).problems.join(), new RegExp(`${field}.*src/`));
  }
});

function cliRepo() {
  const repo = join(tempDir(), "repo");
  mkdirSync(repo);
  writeFileSync(join(repo, "spec.md"), spec(STORY, "### US-001\n- [unit] a"));
  const run = (...extra) => spawnSync(process.execPath, [cli, "compile", "--spec", join(repo, "spec.md"), "--repo", repo, "--feature", "demo", ...extra], { encoding: "utf8" });
  return { repo, outside: dirname(repo), run };
}

test("CLI never writes through a symlink", () => {
  const place = {
    ".nax": (repo, target) => symlinkSync(target, join(repo, ".nax")),
    feature: (repo, target) => { mkdirSync(join(repo, ".nax/features"), { recursive: true }); symlinkSync(target, join(repo, ".nax/features/demo")); },
    "dangling file": (repo, target) => { mkdirSync(join(repo, ".nax/features/demo"), { recursive: true }); symlinkSync(join(target, "prd.json"), join(repo, ".nax/features/demo/prd.json")); },
  };
  for (const [name, link] of Object.entries(place)) {
    const { repo, outside, run } = cliRepo();
    const target = join(outside, "target");
    mkdirSync(target);
    link(repo, target);
    const result = run("--force");
    assert.equal(result.status, 1, name);
    assert.match(result.stderr, /symbolic link/, name);
    assert.deepEqual(readdirSync(target), [], name);
  }
});

test("CLI keeps an unreadable PRD even with --force, and leaves no temporary file", () => {
  const { repo, run } = cliRepo();
  const folder = join(repo, ".nax/features/demo");
  assert.equal(run().status, 0);
  assert.deepEqual(readdirSync(folder), ["prd.json"]);
  writeFileSync(join(folder, "prd.json"), "{ broken");
  assert.equal(run("--force").status, 1);
  assert.equal(readFileSync(join(folder, "prd.json"), "utf8"), "{ broken");
});

test("CLI rejects a feature name nax rejects", () => {
  const { repo, run } = cliRepo();
  assert.equal(run("--feature", "a..b").status, 2);
  assert.equal(existsSync(join(repo, ".nax")), false);
});

test("a combined Context Files / Creates section keeps the two lists apart", () => {
  const files = "### Context Files / Creates\n\n**US-001**\n- Context Files:\n  - `src/a.ts` — read\n- Creates:\n  - `src/b.ts` — new";
  const [story] = compile(spec(`${STORY}\n\n${files}`, "### US-001\n- [unit] a")).prd.userStories;
  assert.deepEqual(story.contextFiles, ["src/a.ts"]);
  assert.deepEqual(story.expectedFiles, ["src/b.ts"]);
});

test("a summary list followed by one detailed section per story is one declaration", () => {
  const list = "1. **US-001: Core** — no dependencies\n2. **US-002: Wire** — depends on US-001";
  const criteria = "### US-001\n- [unit] a\n\n### US-002\n- [unit] b";
  for (const details of ["### US-001: Core\n\nBuild it.\n\n### US-002: Wire\n\nCall it.", "**US-001**\nBuild it.\n\n**US-002**\nCall it."]) {
    const [one, two] = compile(spec(`${list}\n\n${details}`, criteria)).prd.userStories;
    assert.equal(one.title, "Core");
    assert.match(one.description, /Build it\./);
    assert.doesNotMatch(one.description, /Call it/);
    assert.match(two.description, /Call it\./);
    assert.deepEqual(two.dependencies, ["US-001"]);
  }
});

test("a bold mention under a story heading stays in that story", () => {
  const stories = `${STORY}\n\n- **US-002** will call it.\n\n### US-002 — Wire\n\nDepends on US-001.\n\n- **US-001** supplies the parser.\n- Then wire the CLI.`;
  const [one, two] = compile(spec(stories, "### US-001\n- [unit] a\n\n### US-002\n- [unit] b")).prd.userStories;
  assert.match(one.description, /\*\*US-002\*\* will call it/);
  assert.match(two.description, /\*\*US-001\*\* supplies the parser\.\n- Then wire the CLI/);
  assert.equal(two.title, "Wire");
});

test("a bold Workdir label is read as the path, not as asterisks", () => {
  for (const label of ["**Workdir:** `apps/api`", "**Workdir**: `apps/api`", "**Workdir:** apps/api"]) {
    const [story] = compile(spec(STORY.replace("No dep", `${label}\nNo dep`), "### US-001\n- [unit] a")).prd.userStories;
    assert.equal(story.workdir, "apps/api", label);
  }
});

const CRITERIA_TWO = "### US-001\n- [unit] a\n\n### US-002\n- [unit] b";

test("untagged bullets after an exclusion are refused, whatever stands between", () => {
  for (const criteria of [
    "- [unit] a\n\n#### Out of Scope\n- Retry\n\n##### Later phases\n- Paging",
    "- [unit] a\n\n**Out of scope:**\n\n**Performance**\n- No caching work",
    "- returns 200\n- Out of scope: retry\n- returns 404 when missing",
    "- returns 200\n\n**Out of scope:**\n- Retry\n\n- returns 404 when missing",
  ]) assert.throws(() => first(criteria), /US-001.*exclusion/i, criteria);
});

test("a scope label is seen when indented, and an unlabelled scope sentence is refused", () => {
  const story = first("- [unit] a\n  **Out of scope:** retry");
  assert.deepEqual([story.acceptanceCriteria, story.outOfScope], [["[unit] a"], ["retry"]]);
  assert.throws(() => first("- [unit] a\nOut of scope for this story is retry."), /US-001.*out of scope/i);
  assert.deepEqual(first("- [unit] requests\n  out of scope are refused").acceptanceCriteria, ["[unit] requests out of scope are refused"]);
});

test("an exclusion written in the heading is kept", () => {
  assert.deepEqual(first("- [unit] a\n\n#### Out of scope: retries and paging").outOfScope, ["retries and paging"]);
});

test("a bold mention does not move a workdir or a criterion", () => {
  const stories = "### US-001 — Core\n\nNo dependencies.\n\n### US-002 — Wire\n\nDepends on US-001.\n\n- **US-001** supplies the parser.\n\nWorkdir: `packages/b`";
  const [one, two] = compile(spec(stories, CRITERIA_TWO)).prd.userStories;
  assert.deepEqual([one.workdir, two.workdir], [undefined, "packages/b"]);

  const labels = "**US-001**\n- [unit] a\n- **US-002** consumes the result\n- [unit] a2\n\n**US-002**\n- [unit] b";
  const byLabel = compile(spec(TWO, labels)).prd.userStories;
  assert.deepEqual(byLabel[0].acceptanceCriteria, ["[unit] a", "**US-002** consumes the result", "[unit] a2"]);
  assert.deepEqual(byLabel[1].acceptanceCriteria, ["[unit] b"]);
});

test("a story declared only in bold among headings is refused", () => {
  assert.throws(() => compile(spec(`${STORY}\n\n**US-002 — Wire**\n\nCall it.`, "### US-001\n- [unit] a")), /US-002/);
});

test("file-list shapes nax would misread are refused", () => {
  const cases = {
    "unknown owner": "### Context Files\n\n**US-009**\n- `src/a.ts` — x",
    "unknown owner of a new file": "### Creates\n\n**US-009**\n- `src/a.ts` — x",
    "no owner under Modifies": "### Modifies\n\n- `src/a.ts` — x",
    "label with its files on one line": "### Context Files / Creates\n\n**US-001**\n- Context Files: `src/a.ts`\n- Creates: `src/new.ts`",
    "lists named in the other order": "### Creates / Context Files\n\n**US-001**\n- Context Files:\n  - `src/a.ts`\n- Creates:\n  - `src/b.ts`",
    "decorated label": "### Context Files / Creates\n\n**US-001**\n- Creates (new):\n  - `src/b.ts`",
    "combined heading without labels": "### Context Files / Creates\n\n**US-001**\n- `src/b.ts`",
    "nested list heading": "### Context Files\n\n**US-001**\n- `src/a.ts`\n\n#### Creates\n\n- `src/b.ts`",
  };
  for (const [name, files] of Object.entries(cases)) {
    assert.throws(() => compile(spec(`${STORY}\n\n${files}`, "### US-001\n- [unit] a")), /./, name);
  }
});

test("every line that reaches no field is reported", () => {
  const files = "### Modifies\n\n> Never touch the golden files.\n\n**US-001**\n- `t/a.ts` — new count:\n  ```\n  total 3\n  ```\n- All snapshot tests must be regenerated\n\n### Seams\n\n```\nstub run()\n```";
  const { textOutsideStories: left } = compile(spec(`${STORY}\n\n${files}`, "### US-001\n- [unit] a")).notes;
  for (const text of ["Never touch the golden files.", "total 3", "All snapshot tests must be regenerated", "stub run()"]) {
    assert.ok(left.some((line) => line.includes(text)), text);
  }
});

test("a paragraph after a list of stories belongs to none of them", () => {
  const stories = "1. **US-001: Core** — No dependencies.\n2. **US-002: Wire** — Depends on US-001.\n\nEvery story ships behind the flag.";
  const { prd, notes } = compile(spec(stories, CRITERIA_TWO));
  assert.doesNotMatch(prd.userStories[1].description, /behind the flag/);
  assert.ok(notes.textOutsideStories.includes("Every story ships behind the flag."));
});

test("a second, different title is kept as text", () => {
  const stories = "1. **US-001: Core** — No dependencies.\n\n### US-001: Core validator\n\nBuild it.";
  const [story] = compile(spec(stories, "### US-001\n- [unit] a")).prd.userStories;
  assert.equal(story.title, "Core");
  assert.match(story.description, /Core validator/);
});

test("CLI explains a PRD whose stories are not objects", () => {
  const { repo, run } = cliRepo();
  assert.equal(run().status, 0);
  writeFileSync(join(repo, ".nax/features/demo/prd.json"), '{"userStories":[null]}');
  const result = run("--force");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /cannot be read as a PRD/);
});
