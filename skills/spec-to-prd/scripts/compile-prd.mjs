#!/usr/bin/env node
// Command line for compile.mjs. No model call, no network, no dependencies.
import { execFileSync } from "node:child_process";
import { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { checkPrd, compilePrd } from "./compile.mjs";

const USAGE = `usage:
  node compile-prd.mjs compile --spec <spec.md> --feature <name> [--repo <dir>] [--branch <name>] [--force]
  node compile-prd.mjs check   --spec <spec.md> --feature <name> [--repo <dir>]

compile  writes <repo>/.nax/features/<name>/prd.json from the spec
check    confirms an edited prd.json still says everything the spec says
`;

function readOptions(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      spec: { type: "string" },
      feature: { type: "string" },
      repo: { type: "string", default: "." },
      branch: { type: "string" },
      force: { type: "boolean", default: false },
    },
  });
  const [command] = positionals;
  if (!["compile", "check"].includes(command) || positionals.length > 1 || !values.spec || !values.feature) throw new Error("missing or unknown argument");
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(values.feature) || values.feature.includes("..")) throw new Error(`invalid feature name: ${values.feature}`);
  const repoRoot = resolve(values.repo);
  return { ...values, command, repoRoot, out: join(repoRoot, ".nax", "features", values.feature, "prd.json") };
}

/** The name `nax plan` records: package.json's, else the origin repository's. */
function projectName(repoRoot) {
  try {
    const { name } = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8"));
    if (typeof name === "string" && name) return name;
  } catch {
    // no readable package.json
  }
  try {
    const url = execFileSync("git", ["-C", repoRoot, "remote", "get-url", "origin"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    return /\/([^/]+?)(?:\.git)?$/.exec(url.trim())?.[1] ?? "unknown";
  } catch {
    return "unknown";
  }
}

/** lstat that also sees a dangling link; null when nothing is there. */
function entryAt(path) {
  return lstatSync(path, { throwIfNoEntry: false }) ?? null;
}

/** A link anywhere below the repo root could send the write outside it. */
function assertNoLinks(repoRoot, feature) {
  let path = repoRoot;
  for (const part of [".nax", "features", feature, "prd.json"]) {
    path = join(path, part);
    if (entryAt(path)?.isSymbolicLink()) throw new Error(`${path} is a symbolic link; nothing is written through a link`);
  }
}

function assertReplaceable(out, force) {
  if (!entryAt(out)) return;
  let stories;
  try {
    stories = JSON.parse(readFileSync(out, "utf8")).userStories;
    if (!stories.every((story) => typeof story === "object" && story !== null)) throw new Error("not stories");
  } catch {
    throw new Error(`${out} cannot be read as a PRD, so it may belong to a run that has started; move it aside by hand`);
  }
  const started = stories.some((story) => (story.status ?? "pending") !== "pending" || story.passes || story.attempts > 0);
  if (started) throw new Error(`${out} belongs to a run that has started; it is never replaced. Move it aside by hand to start over.`);
  if (!force) throw new Error(`${out} already exists; pass --force to replace it`);
}

/** Write beside the target, then rename, so a failure never leaves half a PRD. */
function writePrd(out, prd) {
  mkdirSync(dirname(out), { recursive: true });
  const temporary = `${out}.${process.pid}.tmp`;
  try {
    writeFileSync(temporary, `${JSON.stringify(prd, null, 2)}\n`, { flag: "wx" });
    renameSync(temporary, out);
  } finally {
    rmSync(temporary, { force: true });
  }
}

function compile(options) {
  assertNoLinks(options.repoRoot, options.feature);
  assertReplaceable(options.out, options.force);
  const { prd, notes } = compilePrd(readFileSync(options.spec, "utf8"), {
    feature: options.feature,
    repoRoot: options.repoRoot,
    project: projectName(options.repoRoot),
    ...(options.branch ? { branch: options.branch } : {}),
  });
  writePrd(options.out, prd);
  const stories = prd.userStories.map((story) => ({ id: story.id, title: story.title, criteria: story.acceptanceCriteria.length, workdir: story.workdir ?? "." }));
  return { ok: true, prd: options.out, stories, ...notes };
}

function check(options) {
  const { problems, added } = checkPrd(readFileSync(options.spec, "utf8"), JSON.parse(readFileSync(options.out, "utf8")), options);
  return { ok: problems.length === 0, prd: options.out, problems, addedCriteria: added };
}

let options;
try {
  options = readOptions(process.argv.slice(2));
} catch (error) {
  process.stderr.write(`${error.message}\n${USAGE}`);
  process.exit(2);
}
try {
  const report = options.command === "compile" ? compile(options) : check(options);
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  process.exitCode = report.ok ? 0 : 1;
} catch (error) {
  process.stderr.write(`${options.command} failed:\n${error.message}\n`);
  process.exitCode = 1;
}
