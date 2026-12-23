// Compile a reviewed spec into the PRD `nax run` reads, with no model call, and
// check a PRD edited afterwards still says everything the spec says.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readStories, uncarriedSections } from "./spec-text.mjs";
import {
  applyModifiedFiles,
  applyOutOfScopeFallback,
  canonicalizePrdWorkdirs,
  extractGroupedPathSection,
  extractSpecContextFiles,
  extractSpecModifiedFiles,
  extractSpecStructure,
  findSpecStructureViolations,
  formatSpecStructureViolation,
} from "./vendor/nax-prd.mjs";

const CREATES_HEADING = /^(#{1,6})\s*creates\b/i;
const MAX_CREATES = 200;

/**
 * nax needs a complexity label, and a spec has none. This count-based one only
 * decides the model tier when nax's story classifier is not in `apply` mode.
 */
function complexityFor(count) {
  if (count <= 4) return "simple";
  return count <= 9 ? "medium" : "complex";
}

function pathsFor(entries, storyId) {
  const own = entries.filter((entry) => entry.storyId === null || entry.storyId.toUpperCase() === storyId);
  return [...new Set(own.map((entry) => entry.path))];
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

function assertReadable(stories, undeclared, structure) {
  if (stories.length === 0) {
    throw new Error("the spec declares no story: expected `US-001` entries under a `## Stories` heading");
  }
  const problems = [];
  const ids = new Set(stories.map((story) => story.id));
  for (const id of undeclared) problems.push(`${id} has acceptance criteria but is not declared under \`## Stories\``);
  for (const story of stories) {
    if (story.criteria.length === 0) problems.push(`${story.id} has no acceptance criteria under \`## Acceptance Criteria\``);
    if (!story.title) problems.push(`${story.id} has no title`);
    if (story.noTest === "") problems.push(`${story.id} is marked No-test without a reason`);
    const dependsOn = structure.get(story.id)?.dependsOn;
    if (dependsOn === undefined) {
      problems.push(`${story.id} states no dependency: write \`No dependencies.\` or \`Depends on US-00N.\` in its story text`);
    }
    for (const id of dependsOn ?? []) if (!ids.has(id)) problems.push(`${story.id} depends on ${id}, which the spec does not declare`);
  }
  const done = new Set();
  const visit = (id, path) => {
    if (path.includes(id)) problems.push(`dependency cycle: ${[...path.slice(path.indexOf(id)), id].join(" -> ")}`);
    else if (!done.has(id)) {
      for (const next of structure.get(id)?.dependsOn ?? []) visit(next, [...path, id]);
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
  return {
    ...prd,
    userStories: prd.userStories.map((story) =>
      story.modifiedFiles
        ? { ...story, modifiedFiles: story.modifiedFiles.map((entry) => ({ ...entry, reason: joinReasons(reasonsFor(story.id, entry.path)) })) }
        : story,
    ),
  };
}

/** Compile `specContent`. Throws, listing every problem, rather than guess at one. */
export function compilePrd(specContent, { feature, repoRoot, project, branch = `feat/${feature}`, now = new Date() }) {
  const { stories, undeclared, outside } = readStories(specContent);
  const structure = new Map(extractSpecStructure(specContent).stories.map((story) => [story.id, story]));
  assertReadable(stories, undeclared, structure);

  const contextFiles = extractSpecContextFiles(specContent);
  const creates = extractGroupedPathSection(specContent, CREATES_HEADING, MAX_CREATES);
  const timestamp = now.toISOString();

  const draft = {
    project,
    feature,
    branchName: branch,
    createdAt: timestamp,
    updatedAt: timestamp,
    userStories: stories.map((story) => {
      const { workdir, dependsOn } = structure.get(story.id);
      const context = pathsFor(contextFiles, story.id);
      const expected = pathsFor(creates, story.id);
      const complexity = complexityFor(story.criteria.length);
      return {
        id: story.id,
        title: story.title,
        description: story.description || story.title,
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
  assertInRepo(modified.prd);
  const scoped = applyOutOfScopeFallback(withEveryReason(modified.prd, specContent), specContent);
  const violations = findSpecStructureViolations(scoped, specContent);
  if (violations.length > 0) throw new Error(violations.map(formatSpecStructureViolation).join("\n"));
  const placed = canonicalizePrdWorkdirs(scoped, repoRoot, workspacePackages(repoRoot), (path) => existsSync(path));
  assertInRepo(placed.prd);

  return {
    prd: placed.prd,
    notes: {
      sectionsNotCarried: uncarriedSections(specContent),
      textOutsideStories: outside,
      respelledPaths: placed.respelled,
      unownedModifies: modified.orphans,
    },
  };
}

/** Fields an edit must leave exactly as compiled. Descriptions, criteria and read lists may grow. */
const FIXED_STORY_FIELDS = ["title", "dependencies", "workdir", "modifiedFiles", "outOfScope", "routing", "status", "passes", "attempts"];
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Compare an edited PRD against a fresh compile of its spec. */
export function checkPrd(specContent, prd, { repoRoot }) {
  const { prd: compiled } = compilePrd(specContent, { feature: prd.feature, repoRoot, project: prd.project, branch: prd.branchName });
  const problems = [];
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
