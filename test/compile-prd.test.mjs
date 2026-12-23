import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkPrd, compilePrd } from "../skills/spec-to-prd/scripts/compile.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const cli = join(root, "skills/spec-to-prd/scripts/compile-prd.mjs");
const temps = [];
after(() => temps.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

function tempRepo(files = {}) {
  const dir = mkdtempSync(join(tmpdir(), "spec-to-prd-"));
  temps.push(dir);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}

const compile = (spec, repo = tempRepo()) =>
  compilePrd(spec, { feature: "demo", repoRoot: repo, project: "demo", now: new Date(0) });

const spec = (stories, criteria, extra = "") =>
  `# SPEC: Demo\n\n${extra}## Stories\n\n${stories}\n\n## Acceptance Criteria\n\n${criteria}\n`;

const LAYOUTS = {
  heading: "### US-001 — Core\n\nNo dependencies.\n\nBuild it.\n\n### US-002: Wire\n\nDepends on US-001.\n\nCall it.",
  numbered: "1. **US-001: Core** — Build it. No dependencies.\n2. **US-002: Wire** — Call it. Depends on US-001.",
  bullet: "- **US-001 — Core** · deps: none\n  Build it. No dependencies.\n- **US-002 — Wire**\n  Call it. Depends on US-001.",
  bold: "**US-001: Core**\nBuild it. No dependencies.\n\n**US-002: Wire**\nCall it. Depends on US-001.",
};

for (const [name, stories] of Object.entries(LAYOUTS)) {
  test(`reads stories written as ${name}`, () => {
    const { prd } = compile(spec(stories, "### US-001\n- [unit] a\n\n### US-002\n1. [unit] b\n2. [unit] c"));
    assert.deepEqual(
      prd.userStories.map((s) => [s.id, s.title, s.dependencies, s.acceptanceCriteria]),
      [
        ["US-001", "Core", [], ["[unit] a"]],
        ["US-002", "Wire", ["US-001"], ["[unit] b", "[unit] c"]],
      ],
    );
    assert.match(prd.userStories[0].description, /Build it\./);
    assert.match(prd.userStories[1].description, /Call it\./);
    assert.doesNotMatch(prd.userStories[0].description, /Call it/);
  });
}

const ONE = "### US-001 — Core\n\nNo dependencies.\n\nBuild it.";

test("a story-local out-of-scope block never becomes a criterion", () => {
  const { prd } = compile(
    spec(ONE, "### US-001\n\n- [unit] a\n\n**Out of scope:**\n\n- Retry on failure.\n- Paging,\n  even for admins."),
  );
  assert.deepEqual(prd.userStories[0].acceptanceCriteria, ["[unit] a"]);
  assert.deepEqual(prd.userStories[0].outOfScope, ["Retry on failure.", "Paging, even for admins."]);
});

test("an inline out-of-scope sentence ends at the blank line; later bullets are criteria", () => {
  const { prd } = compile(spec(ONE, "### US-001\n- [unit] a\n\n**Out of scope:** paging.\n\n- [unit] b"));
  assert.deepEqual(prd.userStories[0].acceptanceCriteria, ["[unit] a", "[unit] b"]);
  assert.deepEqual(prd.userStories[0].outOfScope, ["paging."]);
});

test("a No-test story carries the strategy and its reason", () => {
  const { prd } = compile(spec(ONE, "### US-001\n\n**No-test:** documentation only.\n\n- [review] `README.md` says X"));
  assert.equal(prd.userStories[0].routing.testStrategy, "no-test");
  assert.equal(prd.userStories[0].routing.noTestJustification, "documentation only.");
  assert.deepEqual(prd.userStories[0].acceptanceCriteria, ["[review] `README.md` says X"]);
});

test("a No-test marker in the middle of the story text counts", () => {
  const stories = "1. **US-001: Docs** — No dependencies. **No-test:** documentation only. Update `README.md`.";
  const { prd } = compile(spec(stories, "### US-001\n- [review] `README.md` says X"));
  assert.equal(prd.userStories[0].routing.testStrategy, "no-test");
  assert.equal(prd.userStories[0].routing.noTestJustification, "documentation only.");
  assert.match(prd.userStories[0].description, /Update `README\.md`/);
});

test("prose beside the criteria is kept in the description", () => {
  const { prd } = compile(
    spec(ONE, "### US-001\n\nEvery criterion runs on PostgreSQL.\n\n**Verification note:** removal is checked by the compiler.\n\n- [unit] a"),
  );
  assert.match(prd.userStories[0].description, /Every criterion runs on PostgreSQL\./);
  assert.match(prd.userStories[0].description, /removal is checked by the compiler/);
});

test("wrapped lines, sub-bullets and fenced code stay inside their criterion", () => {
  const { prd } = compile(
    spec(ONE, "### US-001\n- [unit] first\n  wrapped\n  - sub item\n- [unit] prints\n  ```\n  - not a criterion\n  ### US-009\n  ```\n- [unit] last"),
  );
  const acs = prd.userStories[0].acceptanceCriteria;
  assert.equal(acs.length, 3);
  assert.equal(acs[0], "[unit] first wrapped\n  - sub item");
  assert.match(acs[1], /- not a criterion/);
});

test("fenced markdown in Stories declares nothing", () => {
  const { prd } = compile(spec(`${ONE}\n\n\`\`\`md\n### US-009 — Example\n\`\`\``, "### US-001\n- [unit] a"));
  assert.deepEqual(prd.userStories.map((s) => s.id), ["US-001"]);
});

test("file lists, exclusions and authorised edits come from the spec", () => {
  const files = "### Context Files\n\n**US-001**\n- `src/a.ts` — read it\n\n### Creates\n\n**US-001**\n- `src/new.ts` — new\n\n### Modifies\n\n**US-001**\n- `test/a.test.ts` — the count changes to 3\n";
  const { prd } = compile(
    spec(`${ONE}\n\n${files}`, "### US-001\n- [unit] a", "## Out of Scope\n\n- No paging.\n\n"),
  );
  const [story] = prd.userStories;
  assert.deepEqual(story.contextFiles.map((f) => f.path ?? f), ["src/a.ts"]);
  assert.deepEqual(story.expectedFiles, ["src/new.ts"]);
  assert.deepEqual(story.modifiedFiles, [{ path: "test/a.test.ts", reason: "the count changes to 3" }]);
  assert.deepEqual(prd.outOfScope, ["No paging."]);
  assert.match(story.description, /Files to read:\n- `src\/a\.ts` — read it/);
});

test("text that belongs to no story is reported, not lost", () => {
  const text = spec(`Every story is small.\n\n${ONE}\n\n### Rollout\n\nShip dark first.`, "Criteria run on PostgreSQL.\n\n### US-001\n- [unit] a", "## Design\n\nThe margin is 8 mm.\n\n");
  const { notes } = compile(text);
  assert.deepEqual(notes.sectionsNotCarried, ["Design"]);
  assert.deepEqual(notes.textOutsideStories, ["Every story is small.", "### Rollout", "Ship dark first.", "Criteria run on PostgreSQL."]);
});

test("a file listed twice under Modifies keeps both instructions", () => {
  const files = "### Modifies\n\n**US-001**\n- `test/a.test.ts` — line 10 becomes 3\n- `test/a.test.ts` — line 90 becomes text\n";
  const { prd } = compile(spec(`${ONE}\n\n${files}`, "### US-001\n- [unit] a"));
  assert.deepEqual(prd.userStories[0].modifiedFiles, [
    { path: "test/a.test.ts", reason: "line 10 becomes 3. Also: line 90 becomes text" },
  ]);
});

test("packages with a nax context file take precedence over workspaces", () => {
  const repo = tempRepo({
    "package.json": '{"workspaces":["packages/*"]}',
    "packages/api/package.json": "{}", "packages/api/src/a.ts": "",
    "packages/kit/package.json": "{}", "packages/kit/src/a.ts": "",
    ".nax/mono/packages/api/context.md": "x",
  });
  const stories = `${ONE}\n\n### Context Files\n\n**US-001**\n- \`src/a.ts\` — x`;
  assert.equal(compile(spec(stories, "### US-001\n- [unit] a"), repo).prd.userStories[0].workdir, "packages/api");
});

test("a stated workdir is kept and package-relative paths are re-spelled", () => {
  const repo = tempRepo({ "packages/api/src/a.ts": "", "packages/api/package.json": "{}", "package.json": '{"workspaces":["packages/*"]}' });
  const stories = "### US-001 — Core\n\nWorkdir: `packages/api`\nNo dependencies.\n\n### Context Files\n\n**US-001**\n- `src/a.ts` — x";
  const { prd } = compile(spec(stories, "### US-001\n- [unit] a"), repo);
  assert.equal(prd.userStories[0].workdir, "packages/api");
  assert.equal(prd.userStories[0].workdirSource, "stated");
  assert.deepEqual(prd.userStories[0].contextFiles.map((f) => f.path ?? f), ["packages/api/src/a.ts"]);
});

test("an unstated workdir is derived from the package that owns the files", () => {
  const repo = tempRepo({ "packages/api/src/a.ts": "", "packages/api/package.json": "{}", "package.json": '{"workspaces":["packages/*"]}' });
  const stories = `${ONE}\n\n### Context Files\n\n**US-001**\n- \`packages/api/src/a.ts\` — x`;
  const { prd } = compile(spec(stories, "### US-001\n- [unit] a"), repo);
  assert.equal(prd.userStories[0].workdir, "packages/api");
  assert.equal(prd.userStories[0].workdirSource, "derived");
});

test("refuses what it would otherwise have to guess", () => {
  const cases = [
    ["# SPEC\n\n## Summary\n\nx\n", /no story/i],
    [spec(ONE, "### US-002\n- [unit] a"), /US-001.*no acceptance criteria/i],
    [spec(ONE, "### US-001\n- [unit] a\n\n### US-002\n- [unit] b"), /US-002.*not declared/i],
    [spec(ONE.replace("No dependencies.", "Depends on US-007."), "### US-001\n- [unit] a"), /US-007/],
    [spec("### US-001 — A\n\nDepends on US-002.\n\n### US-002 — B\n\nDepends on US-001.", "### US-001\n- a\n\n### US-002\n- b"), /cycle|later story/i],
    [spec(ONE.replace("No dependencies.\n\n", ""), "### US-001\n- [unit] a"), /US-001.*dependenc/i],
  ];
  for (const [text, expected] of cases) assert.throws(() => compile(text), expected);
});

const UNSAFE = [".//etc/passwd", "././/etc/passwd", "./C:/x.ts", "../secrets.txt", "src/../../x.ts", "/etc/passwd", "C:\\\\x.ts", "\\\\\\\\host\\\\x.ts", "..\\\\x.ts"];

test("refuses declared paths that leave the repo", () => {
  for (const path of UNSAFE) {
    for (const list of ["Context Files", "Creates", "Modifies"]) {
      const text = spec(`${ONE}\n\n### ${list}\n\n**US-001**\n- \`${path}\` — x`, "### US-001\n- [unit] a");
      assert.throws(() => compile(text), /US-001.*outside the repo/, `${list} ${path}`);
    }
  }
  for (const workdir of ["../other", "/srv/app", ".//srv/app"]) {
    const text = spec(ONE.replace("No dependencies.", `Workdir: \`${workdir}\`\nNo dependencies.`), "### US-001\n- [unit] a");
    assert.throws(() => compile(text), /US-001.*outside the repo/, workdir);
  }
  const catchAll = spec(`${ONE}\n\n### Context Files\n\n**US-001**\n- \`api/[...].ts\` — x`, "### US-001\n- [unit] a");
  assert.equal(compile(catchAll).prd.userStories[0].contextFiles[0], "api/[...].ts");
});

test("a workspace pattern cannot place a story outside the repo", () => {
  const outer = tempRepo({ "other/package.json": "{}", "other/src/a.ts": "", "repo/package.json": '{"workspaces":["../other"]}' });
  const text = spec(`${ONE}\n\n### Context Files\n\n**US-001**\n- \`src/a.ts\` — x`, "### US-001\n- [unit] a");
  assert.equal(compile(text, join(outer, "repo")).prd.userStories[0].workdir, undefined);
});

test("check refuses unsafe paths added after the compile", () => {
  const text = spec(ONE, "### US-001\n- [unit] a");
  const repo = tempRepo();
  const { prd } = compile(text, repo);
  for (const entry of [...UNSAFE, { path: "../x.ts" }, 7]) {
    for (const field of ["contextFiles", "expectedFiles", "modifiedFiles"]) {
      const copy = structuredClone(prd);
      copy.userStories[0][field] = [entry];
      assert.match(checkPrd(text, copy, { repoRoot: repo }).problems.join(), /outside the repo/, `${field} ${JSON.stringify(entry)}`);
    }
  }
});

test("check accepts added detail and rejects changed spec content", () => {
  const text = spec(ONE, "### US-001\n- [unit] a\n- [unit] b", "## Out of Scope\n\n- No paging.\n\n");
  const repo = tempRepo();
  const { prd } = compile(text, repo);
  const edit = (change) => {
    const copy = structuredClone(prd);
    change(copy, copy.userStories[0]);
    return checkPrd(text, copy, { repoRoot: repo });
  };
  const ok = edit((_, s) => {
    s.description += "\n\nThe margin is 8 mm.";
    s.acceptanceCriteria.push("[unit] c");
    s.contextFiles = ["src/x.ts"];
  });
  assert.deepEqual(ok.problems, []);
  assert.deepEqual(ok.added, [{ storyId: "US-001", criterion: "[unit] c" }]);

  const bad = {
    "reworded criterion": (_, s) => { s.acceptanceCriteria[0] = "[unit] a, more or less"; },
    "dropped criterion": (_, s) => { s.acceptanceCriteria.pop(); },
    "dropped description": (_, s) => { s.description = "short"; },
    "renamed story": (_, s) => { s.title = "Other"; },
    "changed dependency": (_, s) => { s.dependencies = ["US-009"]; },
    "changed routing": (_, s) => { s.routing.complexity = "expert"; },
    "extra story": (p, s) => { p.userStories.push({ ...s, id: "US-002" }); },
    "dropped exclusion": (p) => { p.outOfScope = []; },
    "empty criterion": (_, s) => { s.acceptanceCriteria.push(" "); },
    "marked done": (_, s) => { s.status = "passed"; },
  };
  for (const [name, change] of Object.entries(bad)) assert.notDeepEqual(edit(change).problems, [], name);
});

const run = (...args) => spawnSync(process.execPath, [cli, ...args], { encoding: "utf8" });

test("CLI writes the PRD, never overwrites silently, and never replaces a started one", () => {
  const repo = tempRepo({ "spec.md": spec(ONE, "### US-001\n- [unit] a"), "package.json": '{"name":"demo-app"}' });
  const args = ["compile", "--spec", join(repo, "spec.md"), "--feature", "demo", "--repo", repo];
  const out = join(repo, ".nax/features/demo/prd.json");

  assert.equal(run(...args).status, 0);
  const prd = JSON.parse(readFileSync(out, "utf8"));
  assert.equal(prd.project, "demo-app");
  assert.equal(prd.branchName, "feat/demo");

  assert.equal(run("check", ...args.slice(1)).status, 0);
  const second = run(...args);
  assert.equal(second.status, 1);
  assert.match(second.stderr, /--force/);
  assert.equal(run(...args, "--force").status, 0);

  prd.userStories[0].status = "in-progress";
  writeFileSync(out, JSON.stringify(prd));
  const started = run(...args, "--force");
  assert.equal(started.status, 1);
  assert.match(started.stderr, /started/);
});

test("CLI rejects a feature name that escapes the features folder", () => {
  const repo = tempRepo({ "spec.md": spec(ONE, "### US-001\n- [unit] a") });
  assert.equal(run("compile", "--spec", join(repo, "spec.md"), "--feature", "../x", "--repo", repo).status, 2);
  assert.equal(existsSync(join(repo, ".nax")), false);
});

test("the bundled example spec compiles", () => {
  const text = readFileSync(join(root, "skills/spec-writing/examples/SPEC-example.md"), "utf8");
  const { prd } = compile(text);
  assert.deepEqual(prd.userStories.map((s) => s.acceptanceCriteria.length), [3, 3, 1]);
  assert.equal(prd.userStories[2].title, "Retire `checkConfig()`");
  assert.deepEqual(prd.userStories[0].expectedFiles, ["src/config/types.ts", "src/config/validator.ts"]);
  assert.equal(prd.userStories[0].contextFiles, undefined);
});
