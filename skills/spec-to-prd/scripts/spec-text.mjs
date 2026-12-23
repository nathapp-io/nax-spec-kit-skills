// Reads the two story-shaped sections of a spec: `## Stories` and
// `## Acceptance Criteria`. Text is copied, never reworded, and anything that could
// be read two ways is returned as a problem instead of being guessed at.
//
// File lists, exclusions, authorised edits, dependencies and workdirs are read by
// nax's own parsers (vendor/nax-prd.mjs), not here.
import { fencedLineIndices } from "./vendor/nax-prd.mjs";

const HEADING = /^(#{1,6})\s+(.*)$/;
/** A heading that names one of nax's file lists, and not a sentence starting with the same word. */
const LIST_HEADING = /^[*_]*(modifi(?:es|ed\s+files)|context\s+files|creates|seams)[*_]*\s*(?:$|[:(/&,+—–-]|and\b)/i;
/** The three ways a line can declare a story, as in nax's spec-structure grammar. */
const STORY_HEADING = /^#{1,6}\s+(US-\d+)\b(.*)$/i;
const STORY_BOLD = [/^\s*(?:\d+\.|[-*])\s+\*\*\s*(US-\d+)\b(.*?)\*\*(.*)$/i, /^\s*\*\*\s*(US-\d+)\b(.*?)\*\*(.*)$/i];
/** Inside a file list nax reads a bold label as a story only when it holds nothing else. */
const LIST_LABEL = /^\s*(?:[-*+]\s+)?\*\*\s*US-\d+/i;
const BARE_LIST_LABEL = /^\s*\*\*\s*US-\d+\s*\*\*\s*:?\s*$/i;

const BULLET = /^(\s*)(?:[-*+]|\d+[.)])\s+(.*)$/;
const TAGGED = /^`?\[(?:unit|integration|cli|review)\]/i;
const RULE = /^\s*([-*_])(?:\s*\1){2,}\s*$/;
const BOLD_LABEL = /^\*\*[^*]+\*\*/;
const NO_TEST = /^\s*(?:[-*]\s+)?\*\*\s*no-test\s*:?\s*\*\*\s*:?\s*(.*)$/i;
/** The marker inside story text, where the reason is the sentence after it. */
const NO_TEST_IN_TEXT = /\*\*\s*no-test\s*:?\s*\*\*\s*:?\s*(.*)$/i;

const SCOPE = "(?:out[\\s-]?of[\\s-]?scope|non[\\s-]?goals?|not[\\s-]in[\\s-]scope)";
const SCOPE_START = new RegExp(`^[*_]*\\s*${SCOPE}\\b`, "i");
const SCOPE_LABELS = [
  new RegExp(`^\\*\\*\\s*${SCOPE}\\b[^*]*:\\s*\\*\\*\\s*(.*)$`, "i"),
  new RegExp(`^\\*\\*\\s*${SCOPE}\\b[^*]*\\*\\*\\s*:\\s*(.*)$`, "i"),
  new RegExp(`^\\*\\*\\s*${SCOPE}\\s*(?:\\([^)]*\\))?\\s*\\*\\*\\s*(.*)$`, "i"),
  new RegExp(`^${SCOPE}\\s*(?:\\([^)]*\\))?\\s*:\\s*(.*)$`, "i"),
  new RegExp(`^${SCOPE}\\s*(?:\\([^)]*\\))?\\s*()$`, "i"),
];
const NOTHING = /^(?:none|n\/?a|nothing|tbd|-)\.?$/i;

const trimSeparator = (text) => (text ?? "").replace(/^[\s—–:·-]+/, "").trim();
const quote = (text) => `"${text.trim().slice(0, 80)}"`;

/** Lines of the H2 section called `name`, each with whether it sits in a code fence. */
function sectionLines(specContent, name) {
  const lines = specContent.split("\n");
  const fenced = fencedLineIndices(lines);
  const all = lines.map((text, index) => ({ text, fenced: fenced.has(index) }));
  const opens = (line) => !line.fenced && name.test(line.text);
  const start = all.findIndex(opens);
  if (start < 0) return { lines: [], count: 0 };
  const rest = all.slice(start + 1);
  const end = rest.findIndex((line) => !line.fenced && /^#{1,2}\s/.test(line.text));
  return { lines: end < 0 ? rest : rest.slice(0, end), count: all.filter(opens).length };
}

function declaration(text, headingsOnly) {
  for (const pattern of headingsOnly ? [STORY_HEADING] : [STORY_HEADING, ...STORY_BOLD]) {
    const match = pattern.exec(text);
    if (match) return { id: match[1].toUpperCase(), title: trimSeparator(match[2]), rest: trimSeparator(match[3]) };
  }
  return null;
}

/**
 * Split a section into `{ id, title, lines }` blocks, leaving out the file lists nax
 * reads. `outside` holds the lines that belong to no story and to no list entry.
 */
function storyBlocks(lines, { headingsOnly }) {
  const blocks = new Map();
  const outside = [];
  const problems = [];
  let current = null;
  let currentLevel = 0;
  let list = null;
  let underHeadings = false;

  const readListLine = (text) => {
    if (text.trim() === "") {
      list.inEntry = false;
      return;
    }
    if (list.name === "seams") {
      outside.push(text.trim());
      return;
    }
    if (LIST_LABEL.test(text) && !BARE_LIST_LABEL.test(text)) {
      problems.push(`the file-list label ${quote(text)} must be the story ID alone, like **US-001**; nax gives its files to another story`);
    }
    if (BULLET.test(text)) list.inEntry = true;
    else if (LIST_LABEL.test(text) || HEADING.test(text)) list.inEntry = false;
    else if (!list.inEntry && !/^\s*[>_]/.test(text)) outside.push(text.trim());
  };

  for (const line of lines) {
    const heading = line.fenced ? null : HEADING.exec(line.text);
    const level = heading ? heading[1].length : 0;
    if (heading && (list === null || level <= list.level)) {
      const name = LIST_HEADING.exec(heading[2])?.[1].toLowerCase();
      list = name ? { name, level, inEntry: false } : null;
      if (list) continue;
    }
    if (list) {
      if (!line.fenced) readListLine(line.text);
      continue;
    }

    // Once stories have headings, a bold ID below one is a mention, not a declaration.
    const declared = line.fenced ? null : declaration(line.text, headingsOnly || underHeadings);
    if (declared) {
      const known = blocks.get(declared.id);
      const label = BARE_LIST_LABEL.test(line.text);
      if (level > 0) underHeadings = true;
      // A summary list may come first, with a heading or a bare label opening the details.
      if (known && (known.detailed || !(level > 0 || label))) {
        problems.push(`${declared.id} is declared more than once: ${quote(line.text)}; merge the two, or write a mention without bold`);
      }
      current = known ?? { id: declared.id, title: declared.title, lines: [], detailed: false };
      if (known) current.lines.push({ text: "", fenced: false });
      current.title ||= declared.title;
      current.detailed ||= level > 0 || label;
      blocks.set(declared.id, current);
      currentLevel = level;
      if (declared.rest) current.lines.push({ text: declared.rest, fenced: false });
      continue;
    }
    // A sibling or parent heading ends the story; a deeper one is part of it.
    if (heading && (currentLevel === 0 || level <= currentLevel)) current = null;
    if (current) current.lines.push(line);
    else if (line.text.trim() !== "" && !RULE.test(line.text)) outside.push(line.text.trim());
  }
  return { blocks: [...blocks.values()], outside, problems };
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

/** The text after an exclusion label, or null when `text` carries no such label. */
function exclusionLabel(text) {
  for (const pattern of SCOPE_LABELS) {
    const match = pattern.exec(text);
    if (match) return match[1].trim();
  }
  return null;
}

/**
 * Sort one criteria block into criteria, exclusions, the no-test reason and prose.
 *
 * An exclusion must never reach `criteria`: that would turn "do not build this" into
 * work to verify. The reverse loses a requirement. So a bullet that could be either
 * is a problem for the author to settle.
 */
function readCriteria(lines) {
  const result = { criteria: [], exclusions: [], noTest: null, prose: [], problems: [] };
  // prose | criterion | no-test | exclusion (open text or list) | after-exclusion
  let mode = "prose";
  let afterBlank = true;
  let listIndent = 0;
  let exclusionBullets = false;

  const extend = (list, text) => {
    list[list.length - 1] += text;
  };
  const openExclusion = (rest) => {
    mode = "exclusion";
    exclusionBullets = rest === "" || rest.endsWith(":");
    listIndent = -1;
    if (!exclusionBullets) result.exclusions.push(rest);
  };
  const addBullet = (list, indent, text, raw) => {
    if (listIndent < 0 || indent <= listIndent) {
      list.push(text);
      listIndent = indent;
    } else extend(list, `\n${raw.trimEnd()}`);
  };

  const readBullet = (line, indent, text) => {
    const label = exclusionLabel(text);
    if (label !== null) {
      openExclusion(label);
      return;
    }
    if (SCOPE_START.test(text)) {
      result.problems.push(`${quote(text)} reads as an exclusion or a criterion: start it with "Out of scope:" or with its test tag, like [unit]`);
      return;
    }
    const tagged = TAGGED.test(text);
    if (mode === "exclusion") {
      if (tagged) result.problems.push(`the criterion ${quote(text)} sits in an exclusion list: move the exclusions below the criteria`);
      else {
        addBullet(result.exclusions, indent, text, line);
        exclusionBullets = true;
      }
      return;
    }
    if (mode === "after-exclusion" && !tagged) {
      result.problems.push(`${quote(text)} follows an exclusion and may belong to it: join it to the exclusion, or give it a test tag, like [unit]`);
      return;
    }
    if (mode !== "criterion") listIndent = -1;
    if (tagged && listIndent >= 0 && indent > listIndent) {
      result.problems.push(`the criterion ${quote(text)} is nested under another one: give it its own top-level bullet`);
      return;
    }
    mode = "criterion";
    addBullet(result.criteria, indent, text, line);
  };

  const readText = (line, text) => {
    const indented = /^\s/.test(line);
    const continues = !afterBlank || indented;
    const label = continues && mode === "criterion" && !/^[A-Z*]/.test(line) ? null : exclusionLabel(text);
    if (label !== null) {
      openExclusion(label);
      return;
    }
    const isLabel = BOLD_LABEL.test(line);
    if (mode === "criterion" && continues && !isLabel) return extend(result.criteria, ` ${text}`);
    if (mode === "no-test" && !afterBlank && !isLabel) {
      result.noTest = `${result.noTest} ${text}`.trim();
      return;
    }
    if (mode === "exclusion" && !isLabel) {
      const list = result.exclusions;
      if (exclusionBullets && listIndent < 0) {
        // A bare label followed by prose: each paragraph is one exclusion.
        if (afterBlank || list.length === 0) list.push(text);
        else extend(list, ` ${text}`);
        return;
      }
      if (continues) return extend(list, ` ${text}`);
    }
    mode = mode === "exclusion" || mode === "after-exclusion" ? (isLabel ? "prose" : "after-exclusion") : "prose";
    result.prose.push({ text: line, fenced: false });
  };

  for (const { text: line, fenced } of lines) {
    const text = line.trim();
    if (fenced) {
      if (mode === "criterion") extend(result.criteria, `\n${line.trimEnd()}`);
      else if (mode === "exclusion" && result.exclusions.length > 0) extend(result.exclusions, `\n${line.trimEnd()}`);
      else result.prose.push({ text: line, fenced });
      afterBlank = false;
      continue;
    }
    if (text === "" || RULE.test(line)) {
      afterBlank = true;
      if (mode === "exclusion" && !exclusionBullets) mode = "after-exclusion";
      if (mode === "prose") result.prose.push({ text: "", fenced: false });
      continue;
    }
    const heading = HEADING.exec(line);
    const noTest = NO_TEST.exec(line);
    const bullet = BULLET.exec(line);
    if (heading) {
      if (SCOPE_START.test(heading[2])) openExclusion("");
      else {
        mode = "prose";
        result.prose.push({ text: "", fenced: false }, { text: line, fenced: false }, { text: "", fenced: false });
      }
    } else if (noTest) {
      result.noTest = noTest[1].trim();
      mode = "no-test";
    } else if (bullet) readBullet(line, bullet[1].length, bullet[2].trim());
    else readText(line, text);
    afterBlank = false;
  }
  result.exclusions = result.exclusions.filter((item) => !NOTHING.test(item));
  return result;
}

/** Every story the spec declares, with its text and its criteria. */
export function readStories(specContent) {
  const storyLines = sectionLines(specContent, /^##\s+Stories\b/i);
  const criteriaLines = sectionLines(specContent, /^##\s+Acceptance Criteria\b/i);
  const storySection = storyBlocks(storyLines.lines, { headingsOnly: false });
  // Criteria often name another story in bold, so bold declares only where no heading does.
  const headed = criteriaLines.lines.some((line) => !line.fenced && STORY_HEADING.test(line.text));
  const criteriaSection = storyBlocks(criteriaLines.lines, { headingsOnly: headed });
  const criteriaBlocks = new Map(criteriaSection.blocks.map((block) => [block.id, block]));

  const problems = [...storySection.problems, ...criteriaSection.problems];
  if (storyLines.count > 1) problems.push("the `## Stories` section appears more than once; merge them");
  if (criteriaLines.count > 1) problems.push("the `## Acceptance Criteria` section appears more than once; merge them");

  const stories = storySection.blocks.map((block) => {
    const criteriaBlock = criteriaBlocks.get(block.id);
    const read = readCriteria(criteriaBlock?.lines ?? []);
    problems.push(...read.problems.map((problem) => `${block.id}: ${problem}`));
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
  for (const id of criteriaBlocks.keys()) if (!declared.has(id)) problems.push(`${id} has acceptance criteria but is not declared under \`## Stories\``);
  return { stories, problems, outside: [...storySection.outside, ...criteriaSection.outside] };
}

/**
 * Two copies of the spec for nax's list parser: one with only the files to read, one
 * with only the files to create. They differ where a single section holds both lists
 * under `- Context Files:` and `- Creates:` labels, which nax reads as one list.
 */
export function separateFileLists(specContent) {
  const lines = specContent.split("\n");
  const fenced = fencedLineIndices(lines);
  const toRead = [...lines];
  const toCreate = [...lines];
  const label = /^\s*(?:[-*+]\s+)?[*_]*(context\s+files|creates)[*_]*\s*:?\s*[*_]*\s*$/i;
  let level = 0;
  let headingIndex = -1;
  let under = "context files";

  for (const [index, line] of lines.entries()) {
    if (fenced.has(index)) continue;
    const heading = HEADING.exec(line);
    if (heading && (level === 0 || heading[1].length <= level)) {
      level = /^[*_]*context\s+files\b/i.test(heading[2]) ? heading[1].length : 0;
      headingIndex = index;
      under = "context files";
      continue;
    }
    if (level === 0) continue;
    const found = label.exec(line)?.[1].toLowerCase().replace(/\s+/g, " ");
    if (found) {
      under = found;
      toRead[index] = "";
      toCreate[index] = "";
      if (under === "creates") toCreate[headingIndex] = `${"#".repeat(level)} Creates`;
    } else if (BARE_LIST_LABEL.test(line) || heading) under = "context files";
    else if (under === "creates") toRead[index] = "";
    else toCreate[index] = "";
  }
  return { toRead: toRead.join("\n"), toCreate: toCreate.join("\n") };
}

/** H2 sections whose text has no field in a PRD, so a compile cannot carry it. */
export function uncarriedSections(specContent) {
  const lines = specContent.split("\n");
  const fenced = fencedLineIndices(lines);
  const carried = /^(?:stories|acceptance criteria|out[\s-]of[\s-]scope|non[\s-]?goals?|not[\s-]in[\s-]scope|summary|motivation)\b/i;
  return lines
    .filter((line, index) => !fenced.has(index) && /^##\s+\S/.test(line))
    .map((line) => line.replace(/^##\s+/, "").trim())
    .filter((title) => !carried.test(title));
}
