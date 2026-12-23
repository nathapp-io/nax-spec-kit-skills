// Compile a reviewed spec into the PRD `nax run` reads, with no model call, and
// check a PRD edited afterwards still says everything the spec says.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { designText, readDesignRules } from "./design-rules.mjs";
import { readStories, separateFileLists, unplacedLines } from "./spec-text.mjs";
import {
  applyModifiedFiles,
  applyOutOfScopeFallback,
  canonicalizePrdWorkdirs,
  extractGroupedPathSection,
  extractSpecContextFiles,
  extractSpecModifiedFiles,
  extractSpecStructure,
  findModifiesOverflow,
  MAX_MODIFIED_FILES,
  MAX_MODIFIED_FILES_PER_STORY,
  MAX_OUT_OF_SCOPE_ITEMS,
} from "./vendor/nax-prd.mjs";

const CREATES_HEADING = /^(#{1,6})\s*creates\b/i;
const MAX_CREATES = 200;
/** Some of nax's patterns slow down with the square of the line length. */
const MAX_LINE = 20_000;

/**
 * nax needs a complexity label, and a spec has none. This count-based one only
 * decides the model tier when nax's story classifier is not in `apply` mode.
 */
function complexityFor(count) {
  if (count <= 4) return "simple";
  return count <= 9 ? "medium" : "complex";
}

const entriesFor = (entries, storyId) => entries.filter((entry) => entry.storyId === null || entry.storyId.toUpperCase() === storyId);
const pathsOf = (entries) => [...new Set(entries.map((entry) => entry.path))];

/** A PRD lists only paths, so what the spec says about each file goes into the description. */
function fileNotes(title, entries) {
  const explained = entries.filter((entry) => entry.reason);
  return explained.length === 0 ? "" : `${title}:\n${explained.map((entry) => `- \`${entry.path}\` — ${entry.reason}`).join("\n")}`;
}

/** One spelling for line endings, so every parser sees the same lines. */
function normaliseText(specContent) {
  const text = specContent.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const long = text.split("\n").findIndex((line) => line.length > MAX_LINE);
  if (long >= 0) throw new Error(`line ${long + 1} is too long to read (over ${MAX_LINE} characters)`);
  return text;
}

/**
 * Relative, with no `..` segment. Tested on the normalised spelling, because nax
 * strips a leading `./`: `.//etc/passwd` ends up absolute. `[...].ts` is a legal name.
 */
function staysInRepo(path) {
  if (typeof path !== "string" || path.trim() === "") return false;
  const normal = path.trim().replaceAll("\\", "/").replace(/^(?:\.\/)+/, "");
  return !/^(?:\/|[A-Za-z]:)/.test(normal) && !normal.split("/").some((segment) => segment.trim() === "..");
}

/** One problem per path field of `story` that names something outside the repo. */
function unsafePaths(story) {
  const listed = ["contextFiles", "expectedFiles", "modifiedFiles"].flatMap((field) => (story[field] ?? []).map((entry) => [field, entry?.path ?? entry]));
  const all = story.workdir === undefined ? listed : [["workdir", story.workdir], ...listed];
  return all.filter(([, path]) => !staysInRepo(path)).map(([field, path]) => `${story.id}: ${field} names a path outside the repo: ${JSON.stringify(path)}`);
}

function assertInRepo(prd) {
  const problems = prd.userStories.flatMap(unsafePaths);
  if (problems.length > 0) throw new Error(problems.join("\n"));
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

function subdirectories(path) {
  if (!existsSync(path)) return [];
  return readdirSync(path, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== "node_modules" && !entry.name.startsWith("."))
    .map((entry) => entry.name);
}

/** Expand `packages/*` and `packages/**` style workspace patterns to package folders. */
function expandPattern(repoRoot, pattern) {
  let folders = [""];
  for (const segment of pattern.replace(/^\.\//, "").split("/").filter(Boolean)) {
    folders = folders.flatMap((folder) => {
      const children = () => subdirectories(join(repoRoot, folder)).map((name) => (folder ? `${folder}/${name}` : name));
      if (segment === "**") {
        const nested = (at) =>
          subdirectories(join(repoRoot, at)).flatMap((name) => [`${at}/${name}`, ...nested(`${at}/${name}`)]);
        return children().flatMap((child) => [child, ...nested(child)]);
      }
      if (segment.includes("*")) {
        const match = new RegExp(`^${segment.split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`);
        return children().filter((child) => match.test(child.split("/").at(-1)));
      }
      return [folder ? `${folder}/${segment}` : segment];
    });
  }
  return folders.filter((folder) => existsSync(join(repoRoot, folder, "package.json")));
}

/** Patterns under `packages:` in pnpm-workspace.yaml. */
function pnpmPatterns(repoRoot) {
  const file = join(repoRoot, "pnpm-workspace.yaml");
  if (!existsSync(file)) return [];
  const lines = readFileSync(file, "utf8").split(/\r?\n/);
  const start = lines.findIndex((line) => /^packages\s*:/.test(line));
  if (start < 0) return [];
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^[^\s#-]/.test(line));
  return (end < 0 ? rest : rest.slice(0, end)).map((line) => /^\s*-\s+["']?([^"'#\s]+)/.exec(line)?.[1]).filter(Boolean);
}

/**
 * Package folders of a monorepo, in nax's order of preference: packages with a
 * nax context file, else the workspaces the manifests declare.
 */
function workspacePackages(repoRoot) {
  const mono = join(repoRoot, ".nax", "mono");
  const nested = subdirectories(mono).flatMap((name) => [name, ...subdirectories(join(mono, name)).map((child) => `${name}/${child}`)]);
  const documented = nested.filter((folder) => existsSync(join(mono, folder, "context.md")));
  if (documented.length > 0) return documented;

  const turbo = readJson(join(repoRoot, "turbo.json"))?.packages;
  const workspaces = readJson(join(repoRoot, "package.json"))?.workspaces;
  const npm = Array.isArray(workspaces) ? workspaces : (workspaces?.packages ?? []);
  const patterns = [...(Array.isArray(turbo) ? turbo : []), ...npm, ...pnpmPatterns(repoRoot)];
  const included = patterns.filter((pattern) => typeof pattern === "string" && !pattern.startsWith("!") && staysInRepo(pattern));
  return [...new Set(included.flatMap((pattern) => expandPattern(repoRoot, pattern)))].sort();
}

function assertReadable({ stories, problems: found }, structure, overflow) {
  if (stories.length === 0) {
    throw new Error(["the spec declares no story: expected `US-001` entries under a `## Stories` heading", ...found].join("\n"));
  }
  const problems = [...found, ...structure.warnings.map((warning) => warning.message)];
  const declared = new Map(structure.stories.map((story) => [story.id, story]));
  const unclear = new Set(structure.warnings.filter((warning) => warning.field === "dependsOn").map((warning) => warning.storyId));
  const ids = new Set(stories.map((story) => story.id));
  for (const story of stories) {
    if (story.criteria.length === 0) problems.push(`${story.id} has no acceptance criteria under \`## Acceptance Criteria\``);
    if (!story.title) problems.push(`${story.id} has no title`);
    if (story.noTest === "") problems.push(`${story.id} is marked No-test without a reason`);
    const dependsOn = declared.get(story.id)?.dependsOn;
    if (dependsOn === undefined && !unclear.has(story.id)) {
      problems.push(`${story.id} states no dependency: write \`No dependencies.\` or \`Depends on US-00N.\` in its story text`);
    }
    for (const id of dependsOn ?? []) if (!ids.has(id)) problems.push(`${story.id} depends on ${id}, which the spec does not declare`);
  }
  for (const { storyId, count } of overflow.stories) {
    problems.push(`${storyId ?? "no story"} has ${count} entries under Modifies; nax keeps ${MAX_MODIFIED_FILES_PER_STORY} for one story`);
  }
  if (overflow.total > MAX_MODIFIED_FILES) problems.push(`the spec has ${overflow.total} entries under Modifies; nax keeps ${MAX_MODIFIED_FILES}`);
  for (const { id, workdir } of structure.stories) if (workdir?.includes("*")) problems.push(`${id}: the Workdir ${JSON.stringify(workdir)} is not a path`);
  const done = new Set();
  const visit = (id, path) => {
    if (path.includes(id)) problems.push(`dependency cycle: ${[...path.slice(path.indexOf(id)), id].join(" -> ")}`);
    else if (!done.has(id)) {
      for (const next of declared.get(id)?.dependsOn ?? []) visit(next, [...path, id]);
      done.add(id);
    }
  };
  for (const id of ids) visit(id, []);
  if (problems.length > 0) throw new Error(problems.join("\n"));
}

/** Verbatim reasons, separated the way nax separates them. */
function joinReasons(reasons) {
  return reasons.map((reason, index) => (index < reasons.length - 1 && !/[.!?]$/.test(reason) ? `${reason}.` : reason)).join(" Also: ");
}

/**
 * nax up to 0.96.17 keeps one entry per path, so a spec naming a file twice in one
 * story loses the second instruction (nax#3213). Join the reasons, as later versions do.
 */
function withEveryReason(prd, specContent) {
  const declared = extractSpecModifiedFiles(specContent);
  const reasonsFor = (storyId, path) => [...new Set(declared.filter((entry) => entry.storyId === storyId && entry.path === path && entry.reason).map((entry) => entry.reason))];
  return mapStories(prd, (story) =>
    story.modifiedFiles
      ? { ...story, modifiedFiles: story.modifiedFiles.map((entry) => ({ ...entry, reason: joinReasons(reasonsFor(story.id, entry.path)) })) }
      : story,
  );
}

const textsOf = (story) => [
  story.title,
  story.description,
  ...story.acceptanceCriteria,
  ...(story.outOfScope ?? []),
  ...(story.contextFiles ?? []),
  ...(story.expectedFiles ?? []),
  ...(story.modifiedFiles ?? []).flatMap((entry) => [entry.path, entry.reason]),
  story.routing.noTestJustification,
];

const mapStories = (prd, change) => ({ ...prd, userStories: prd.userStories.map(change) });

/** `./a.ts` and `a.ts` are one file once nax has normalised the spelling. */
function withoutRepeatedPaths(story) {
  const once = (list) => [...new Set(list)];
  const modified = story.modifiedFiles && once(story.modifiedFiles.map((entry) => entry.path)).map((path) => ({
    path,
    reason: joinReasons(once(story.modifiedFiles.filter((entry) => entry.path === path && entry.reason).map((entry) => entry.reason))),
  }));
  return {
    ...story,
    ...(story.contextFiles ? { contextFiles: once(story.contextFiles) } : {}),
    ...(story.expectedFiles ? { expectedFiles: once(story.expectedFiles) } : {}),
    ...(modified ? { modifiedFiles: modified } : {}),
  };
}

/**
 * The spec as nax's structure parser should see it. That parser takes every bold story
 * ID for a declaration, and in 0.96.17 reads the asterisks of `**Workdir:** a` as the
 * path (nax#3215).
 */
function forStructure(specContent, mentions) {
  const lines = specContent.split("\n");
  for (const index of mentions) lines[index] = lines[index].replace(/\*\*/g, "");
  return lines.join("\n").replace(/\*\*(workdir)\s*(?::\s*\*\*|\*\*\s*:)/gi, "$1:");
}

/** A file list whose story does not exist reaches nobody. */
function assertOwned(entries, ids) {
  const stray = entries.filter((entry) => entry.storyId !== null && !ids.has(entry.storyId.toUpperCase()));
  if (stray.length > 0) throw new Error(stray.map((entry) => `${entry.path} is listed for ${entry.storyId}, which the spec does not declare`).join("\n"));
}

/** Compile `specContent`. Throws, listing every problem, rather than guess at one. */
export function compilePrd(specText, { feature, repoRoot, project, branch = `feat/${feature}`, now = new Date() }) {
  const specContent = normaliseText(specText);
  const read = readStories(specContent);
  const declarations = extractSpecStructure(forStructure(specContent, read.mentions));
  assertReadable(read, declarations, findModifiesOverflow(specContent));
  const design = readDesignRules(specContent, read.stories.map((story) => story.id));
  if (design.problems.length > 0) throw new Error(design.problems.join("\n"));
  const structure = new Map(declarations.stories.map((story) => [story.id, story]));

  const fileLists = separateFileLists(specContent);
  const contextFiles = extractSpecContextFiles(fileLists.toRead);
  const creates = extractGroupedPathSection(fileLists.toCreate, CREATES_HEADING, MAX_CREATES);
  assertOwned([...contextFiles, ...creates], new Set(read.stories.map((story) => story.id)));
  const timestamp = now.toISOString();

  const draft = {
    project,
    feature,
    branchName: branch,
    createdAt: timestamp,
    updatedAt: timestamp,
    userStories: read.stories.map((story) => {
      const { workdir, dependsOn } = structure.get(story.id);
      const toRead = entriesFor(contextFiles, story.id);
      const toCreate = entriesFor(creates, story.id);
      const context = pathsOf(toRead);
      const expected = pathsOf(toCreate);
      const complexity = complexityFor(story.criteria.length);
      return {
        id: story.id,
        title: story.title,
        description: [
          story.description || story.title,
          designText(design.sections, story.id),
          fileNotes("Files to read", toRead),
          fileNotes("Files to create", toCreate),
        ].filter(Boolean).join("\n\n"),
        acceptanceCriteria: story.criteria,
        tags: [],
        dependencies: [...dependsOn],
        status: "pending",
        passes: false,
        attempts: 0,
        escalations: [],
        routing: {
          complexity,
          testStrategy: story.noTest === null ? "test-after" : "no-test",
          reasoning: `compiled from the spec: ${story.criteria.length} criteria -> ${complexity} (1-4 simple, 5-9 medium, 10+ complex)`,
          ...(story.noTest === null ? {} : { noTestJustification: story.noTest }),
        },
        ...(workdir === undefined ? {} : { workdir }),
        ...(context.length > 0 ? { contextFiles: context } : {}),
        ...(expected.length > 0 ? { expectedFiles: expected } : {}),
        ...(story.exclusions.length > 0 ? { outOfScope: story.exclusions } : {}),
      };
    }),
  };

  // Before the filesystem probes below, and again on what is written.
  assertInRepo(draft);
  const modified = applyModifiedFiles(draft, specContent);
  if (modified.invalidPaths.length > 0) {
    throw new Error(modified.invalidPaths.map((entry) => `${entry.storyId ?? "spec"}: modifiedFiles names a path outside the repo: ${JSON.stringify(entry.path)}`).join("\n"));
  }
  if (modified.orphans.length > 0) {
    throw new Error(modified.orphans.map((entry) => `${entry.path} under Modifies belongs to no declared story: put it under a **US-00N** label`).join("\n"));
  }
  assertInRepo(modified.prd);
  const scoped = applyOutOfScopeFallback(withEveryReason(modified.prd, specContent), specContent);
  const placed = canonicalizePrdWorkdirs(scoped, repoRoot, workspacePackages(repoRoot), (path) => existsSync(path));
  assertInRepo(placed.prd);

  const prd = mapStories(placed.prd, withoutRepeatedPaths);
  const placedTexts = [...read.outside, ...(prd.outOfScope ?? []), ...prd.userStories.flatMap(textsOf)];

  return {
    prd,
    notes: {
      designRules: design.sections.filter((entry) => entry.stories.length > 0).map(({ section, stories }) => ({ section, stories })),
      backgroundSections: design.sections.filter((entry) => entry.background).map((entry) => entry.section),
      sectionsNotCarried: design.sections.filter((entry) => !entry.assigned).map((entry) => entry.section),
      textOutsideStories: [...new Set([...read.outside, ...unplacedLines(read.lines, placedTexts)])],
      exclusionsAtLimit: (prd.outOfScope?.length ?? 0) >= MAX_OUT_OF_SCOPE_ITEMS,
      respelledPaths: placed.respelled,
    },
  };
}

/** Fields an edit must leave exactly as compiled. Descriptions, criteria and read lists may grow. */
const FIXED_STORY_FIELDS = ["title", "dependencies", "workdir", "modifiedFiles", "outOfScope", "routing", "status", "passes", "attempts"];
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Compare an edited PRD against a fresh compile of its spec. */
export function checkPrd(specContent, prd, { repoRoot }) {
  const { prd: compiled, notes } = compilePrd(specContent, { feature: prd.feature, repoRoot, project: prd.project, branch: prd.branchName });
  const problems = notes.sectionsNotCarried.map(
    (section) => `${section} reaches no story: write "Applies to: US-00N." or "Applies to: background." on the first line under its heading`,
  );
  const added = [];
  const ids = (list) => (list ?? []).map((story) => story.id);
  if (!same(ids(prd.userStories), ids(compiled.userStories))) {
    problems.push(`stories are ${ids(prd.userStories).join(", ")}; the spec declares ${ids(compiled.userStories).join(", ")}`);
  }
  if (!same(prd.outOfScope, compiled.outOfScope)) problems.push("outOfScope differs from the spec's exclusions");

  for (const expected of compiled.userStories) {
    const story = (prd.userStories ?? []).find((candidate) => candidate.id === expected.id);
    if (!story) continue;
    problems.push(...unsafePaths(story));
    for (const field of FIXED_STORY_FIELDS) if (!same(story[field], expected[field])) problems.push(`${story.id}: ${field} was changed`);
    for (const field of ["contextFiles", "expectedFiles"]) {
      const present = new Set((story[field] ?? []).map((entry) => entry?.path ?? entry));
      for (const path of expected[field] ?? []) if (!present.has(path)) problems.push(`${story.id}: ${field} no longer lists ${path}`);
    }
    if (!String(story.description ?? "").includes(expected.description)) {
      problems.push(`${story.id}: the spec's story text is no longer in the description; add to it instead of rewriting it`);
    }
    const criteria = Array.isArray(story.acceptanceCriteria) ? story.acceptanceCriteria : [];
    for (const criterion of expected.acceptanceCriteria) {
      if (!criteria.includes(criterion)) problems.push(`${story.id}: spec criterion missing or reworded: ${criterion}`);
    }
    for (const criterion of criteria) {
      if (typeof criterion !== "string" || criterion.trim() === "") problems.push(`${story.id}: empty criterion`);
      else if (!expected.acceptanceCriteria.includes(criterion)) added.push({ storyId: story.id, criterion });
    }
  }
  return { problems, added };
}
