// Reads the two story-shaped sections of a spec: `## Stories` and
// `## Acceptance Criteria`. Text is copied, never reworded.
//
// File lists, exclusions, authorised edits, dependencies and workdirs are read by
// nax's own parsers (vendor/nax-prd.mjs), not here.
import { fencedLineIndices, INLINE_MARKER } from "./vendor/nax-prd.mjs";

const HEADING = /^(#{1,6})\s+(.*)$/;
/** Lists inside `## Stories` that nax's parsers read; their `**US-001**` lines are labels. */
const FILE_LIST = /^(?:modifi(?:es|ed\s+files)|context\s+files|creates|seams)\b/i;
/** The three ways a line can declare a story, as in nax's spec-structure grammar. */
const DECLARATIONS = [
  /^#{1,6}\s+(US-\d+)\b(.*)$/i,
  /^\s*(?:\d+\.|[-*])\s+\*\*\s*(US-\d+)\b(.*?)\*\*(.*)$/i,
  /^\s*\*\*\s*(US-\d+)\b(.*?)\*\*(.*)$/i,
];
const BULLET = /^(?:[-*]|\d+[.)])\s+(.*)$/;
const NO_TEST = /^\s*(?:[-*]\s+)?\*\*\s*no-test\s*:?\s*\*\*\s*:?\s*(.*)$/i;
/** The marker inside story text, where the reason is the sentence after it. */
const NO_TEST_IN_TEXT = /\*\*\s*no-test\s*:?\s*\*\*\s*:?\s*(.*)$/i;
const BOLD_LABEL = /^\*\*[^*]+\*\*/;

const trimSeparator = (text) => (text ?? "").replace(/^[\s—–:·-]+/, "").trim();
const unlist = (text) => text.replace(/^\s*(?:[-*]|\d+[.)])\s+/, "").trim();

/** Lines of the first H2 section called `name`, each with whether it sits in a code fence. */
function sectionLines(specContent, name) {
  const lines = specContent.split(/\r?\n/);
  const fenced = fencedLineIndices(lines);
  const all = lines.map((text, index) => ({ text, fenced: fenced.has(index) }));
  const start = all.findIndex((line) => !line.fenced && name.test(line.text));
  if (start < 0) return [];
  const rest = all.slice(start + 1);
  const end = rest.findIndex((line) => !line.fenced && /^#{1,2}\s/.test(line.text));
  return end < 0 ? rest : rest.slice(0, end);
}

function declaration(text) {
  for (const pattern of DECLARATIONS) {
    const match = pattern.exec(text);
    if (match) return { id: match[1].toUpperCase(), title: trimSeparator(match[2]), rest: trimSeparator(match[3]) };
  }
  return null;
}

/**
 * Split a section into `{ id, title, lines }` blocks, skipping nax's file lists.
 * `outside` holds the lines that belong to no story.
 */
function storyBlocks(lines) {
  const blocks = new Map();
  const outside = [];
  let current = null;
  let currentLevel = 0;
  let skipLevel = 0;

  for (const line of lines) {
    const heading = line.fenced ? null : HEADING.exec(line.text);
    const level = heading ? heading[1].length : 0;
    if (heading && (skipLevel === 0 || level <= skipLevel)) {
      skipLevel = FILE_LIST.test(heading[2].replace(/^[*_]+/, "")) ? level : 0;
    }
    if (skipLevel > 0) continue;

    const declared = line.fenced ? null : declaration(line.text);
    if (declared) {
      const known = blocks.get(declared.id);
      current = known ?? { id: declared.id, title: declared.title, lines: [] };
      if (!known) blocks.set(declared.id, current);
      currentLevel = level;
      if (declared.rest) current.lines.push({ text: declared.rest, fenced: false });
      continue;
    }
    // A sibling or parent heading ends the story; a deeper one is part of it.
    if (heading && (currentLevel === 0 || level <= currentLevel)) current = null;
    if (current) current.lines.push(line);
    else if (line.text.trim() !== "") outside.push(line.text.trim());
  }
  return { blocks: [...blocks.values()], outside };
}

/** Drop the common indent of a list item's continuation lines, and outer blank lines. */
function paragraph(lines) {
  const text = lines.map((line) => line.text);
  const indents = text.filter((line) => /^\s+\S/.test(line)).map((line) => /^\s*/.exec(line)[0].length);
  const flush = text.slice(1).some((line) => /^\S/.test(line));
  const cut = flush || indents.length === 0 ? 0 : Math.min(...indents);
  return text
    .map((line) => (/^\s/.test(line) ? line.slice(cut) : line).trimEnd())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** First sentence, for a story whose declaring line carries only its id. */
function firstSentence(text) {
  const line = text.split("\n").find((candidate) => candidate.trim() !== "") ?? "";
  return (/^.*?[.!?](?=\s|$)/.exec(line)?.[0] ?? line).trim();
}

/**
 * Sort one criteria block into criteria, exclusions, the no-test reason and prose.
 *
 * `**Out of scope:** text` runs to the next blank line. A bare `**Out of scope:**`
 * owns everything under it up to the next bold label, because authors leave a
 * blank line before its list. Neither may ever reach `criteria`: that would turn
 * "do not build this" into work to verify.
 */
function readCriteria(lines) {
  const result = { criteria: [], exclusions: [], noTest: null, prose: [] };
  let mode = "prose";

  const extend = (list, line) => {
    const last = list.length - 1;
    const text = line.text.trim();
    if (line.fenced || unlist(line.text) !== text) list[last] += `\n${line.text.trimEnd()}`;
    else list[last] += ` ${text}`;
  };

  for (const line of lines) {
    const text = line.text.trim();
    if (!line.fenced) {
      const noTest = NO_TEST.exec(line.text);
      if (noTest) {
        result.noTest = noTest[1].trim();
        mode = "no-test";
        continue;
      }
      if (INLINE_MARKER.test(line.text)) {
        const rest = line.text.replace(INLINE_MARKER, "").trim();
        mode = rest ? "exclusion-text" : "exclusion-list";
        if (rest) result.exclusions.push(rest);
        continue;
      }
      if (text === "") {
        if (mode === "exclusion-text" || mode === "no-test") mode = "prose";
        if (mode === "prose") result.prose.push(line);
        continue;
      }
      const bullet = BULLET.exec(line.text);
      if (mode === "exclusion-list" && !BOLD_LABEL.test(line.text)) {
        if (bullet || result.exclusions.length === 0) result.exclusions.push(unlist(line.text));
        else extend(result.exclusions, line);
        continue;
      }
      if (bullet) {
        result.criteria.push(bullet[1].trim());
        mode = "criterion";
        continue;
      }
      if (mode === "exclusion-text") {
        extend(result.exclusions, line);
        continue;
      }
      if (mode === "no-test") {
        result.noTest = `${result.noTest} ${text}`.trim();
        continue;
      }
      if (mode === "criterion" && !(BOLD_LABEL.test(line.text) || HEADING.test(line.text))) {
        // An unindented line right under a bullet is a lazy continuation of it.
        extend(result.criteria, line);
        continue;
      }
      mode = "prose";
      result.prose.push(line);
      continue;
    }
    if (mode === "criterion") extend(result.criteria, line);
    else if (mode.startsWith("exclusion") && result.exclusions.length > 0) extend(result.exclusions, line);
    else result.prose.push(line);
  }
  return result;
}

/** Every story the spec declares, with its text and its criteria. */
export function readStories(specContent) {
  const storySection = storyBlocks(sectionLines(specContent, /^##\s+Stories\b/i));
  const criteriaSection = storyBlocks(sectionLines(specContent, /^##\s+Acceptance Criteria\b/i));
  const criteriaBlocks = new Map(criteriaSection.blocks.map((block) => [block.id, block]));

  const stories = storySection.blocks.map((block) => {
    const criteriaBlock = criteriaBlocks.get(block.id);
    const read = readCriteria(criteriaBlock?.lines ?? []);
    const noTestLine = block.lines.map((line) => (line.fenced ? null : NO_TEST_IN_TEXT.exec(line.text))).find(Boolean);
    const body = paragraph(block.lines);
    return {
      id: block.id,
      title: block.title || criteriaBlock?.title || firstSentence(body),
      description: [body, paragraph(read.prose)].filter(Boolean).join("\n\n"),
      criteria: read.criteria,
      exclusions: read.exclusions,
      noTest: read.noTest ?? (noTestLine ? firstSentence(noTestLine[1]) : null),
    };
  });
  const declared = new Set(stories.map((story) => story.id));
  return {
    stories,
    undeclared: [...criteriaBlocks.keys()].filter((id) => !declared.has(id)),
    outside: [...storySection.outside, ...criteriaSection.outside],
  };
}

/** H2 sections whose text has no field in a PRD, so a compile cannot carry it. */
export function uncarriedSections(specContent) {
  const lines = specContent.split(/\r?\n/);
  const fenced = fencedLineIndices(lines);
  const carried = /^(?:stories|acceptance criteria|out[\s-]of[\s-]scope|non[\s-]?goals?|not[\s-]in[\s-]scope|summary|motivation)\b/i;
  return lines
    .filter((line, index) => !fenced.has(index) && /^##\s+\S/.test(line))
    .map((line) => line.replace(/^##\s+/, "").trim())
    .filter((title) => !carried.test(title));
}
