// Finds the stories each design section applies to. A PRD has no field for design
// text and the implementer never sees the spec, so a section reaches a story only
// when the spec says which one. Text is copied word for word.
import { fencedLineIndices } from "./vendor/nax-prd.mjs";

const HEADING = /^(#{1,6})\s+(.*)$/;
/** H2 sections that are carried another way, or that only introduce the feature. */
const ELSEWHERE = /^(?:stories|acceptance criteria|out[\s-]of[\s-]scope|non[\s-]?goals?|not[\s-]in[\s-]scope|summary|motivation)\b/i;
const RULE = /^\s*([-*_])(?:\s*\1){2,}\s*$/;

const MARKER = /^\s*(?:\*\*\s*applies to\s*(?::\s*\*\*|\*\*\s*:)|applies to\s*:)\s*(.*?)\s*$/i;
const ID_LIST = "US-\\d+(?:\\s*(?:,\\s*and\\b|,|&|\\band\\b)\\s*US-\\d+)*";
const ONLY_IDS = new RegExp(`^${ID_LIST}$`, "i");
/** `### Read credit (US-004)` */
const TITLE_IDS = new RegExp(`\\s*\\(\\s*(${ID_LIST})\\s*\\)\\s*$`, "i");

const BACKGROUND = "background";
const ALL = "all";
const idsIn = (text) => [...new Set(text.match(/US-\d+/gi).map((id) => id.toUpperCase()))];
const sameTarget = (a, b) => JSON.stringify([a].flat().sort()) === JSON.stringify([b].flat().sort());

/** What a marker line says: story IDs, ALL, BACKGROUND, `unclear`, or null for an ordinary sentence. */
function readMarker(text) {
  const value = MARKER.exec(text)?.[1].replace(/\.$/, "").trim();
  if (value === undefined) return null;
  if (ONLY_IDS.test(value)) return { target: idsIn(value) };
  if (/^(?:all|every)(?: stor(?:y|ies))?$/i.test(value)) return { target: ALL };
  if (/^background$/i.test(value)) return { target: BACKGROUND };
  return /US-\d+/i.test(value) ? { unclear: true } : null;
}

/** One block per heading of the sections nothing else carries, each holding only its own text. */
function headingBlocks(specContent) {
  const lines = specContent.split("\n");
  const fenced = fencedLineIndices(lines);
  const blocks = [];
  let parents = [];
  let current = null;
  for (const [index, text] of lines.entries()) {
    const heading = fenced.has(index) ? null : HEADING.exec(text);
    if (!heading) {
      current?.lines.push({ text, fenced: fenced.has(index) });
      continue;
    }
    const level = heading[1].length;
    if (level <= 2) parents = [];
    const inside = level === 2 ? !ELSEWHERE.test(heading[2].trim()) : level > 2 && parents.length > 0;
    if (!inside) {
      current = null;
      continue;
    }
    parents = parents.filter((parent) => parent.level < level);
    const ids = TITLE_IDS.exec(heading[2])?.[1];
    current = { level, title: heading[2].replace(TITLE_IDS, "").trim(), titleTarget: ids ? idsIn(ids) : null, parent: parents.at(-1) ?? null, lines: [] };
    parents = [...parents, current];
    blocks.push(current);
  }
  return blocks;
}

function pathOf(block) {
  return block.parent ? [...pathOf(block.parent), block.title] : [block.title];
}

/** Take the marker line out of a block, and say what is wrong with it. */
function readBlock(block, known) {
  const section = pathOf(block).join(" > ");
  const written = block.lines.findIndex((line) => line.text.trim() !== "");
  const markers = block.lines.map((line, index) => ({ index, text: line.text.trim(), marker: line.fenced ? null : readMarker(line.text) })).filter((line) => line.marker);
  const problems = [];
  for (const { index, text, marker } of markers) {
    if (marker.unclear) problems.push(`${section}: cannot read "${text}": list story IDs only, like "Applies to: US-001, US-002."`);
    else if (index !== written) problems.push(`${section}: "${text}" must be the first line under its heading, and the only marker there`);
  }
  const own = markers.find((line) => line.index === written && !line.marker.unclear)?.marker.target ?? null;
  if (own && block.titleTarget && !sameTarget(own, block.titleTarget)) problems.push(`${section}: the heading and its "Applies to" line disagree`);
  const target = own ?? block.titleTarget;
  if (Array.isArray(target)) {
    for (const id of target) if (!known.has(id)) problems.push(`${section} applies to ${id}, which the spec does not declare`);
  }
  const text = block.lines
    .filter((_, index) => own === null || index !== written)
    .map((line) => line.text.trimEnd())
    .join("\n")
    .trim();
  return { section, target, text, problems };
}

/** Whether a block says anything, apart from comments and rules. */
function saysSomething(text) {
  return text.replace(/<!--[\s\S]*?-->/g, "").split("\n").some((line) => line.trim() !== "" && !RULE.test(line));
}

/**
 * The design sections of a spec with the stories each applies to. A heading below H2
 * passes its target down; an H2 does not, because its text introduces unlike sections.
 */
export function readDesignRules(specContent, storyIds) {
  const known = new Set(storyIds);
  const targets = new Map();
  const problems = [];
  const sections = headingBlocks(specContent).flatMap((block) => {
    const read = readBlock(block, known);
    problems.push(...read.problems);
    const target = read.target ?? (block.parent && block.parent.level > 2 ? targets.get(block.parent) : null) ?? null;
    targets.set(block, target);
    if (!saysSomething(read.text)) return [];
    const title = block.parent ? pathOf(block).slice(1).join(": ") : block.title;
    const stories = target === ALL ? [...storyIds] : Array.isArray(target) ? storyIds.filter((id) => target.includes(id)) : [];
    return [{ section: read.section, title, text: read.text, stories, background: target === BACKGROUND, assigned: target !== null }];
  });
  return { sections, problems };
}

/** The design text one story's description carries, or an empty string. */
export function designText(sections, storyId) {
  const own = sections.filter((section) => section.stories.includes(storyId));
  return own.length === 0 ? "" : `Design rules:\n\n${own.map((section) => `**${section.title}**\n\n${section.text}`).join("\n\n")}`;
}
