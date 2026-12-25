/** Filters, ranking and size limits for annotations. Pure module, no Gecko imports. */

import { buildSearchPattern } from "./searchPattern";
import { queryTerms, SearchArgumentError } from "./searchQuery";
import { normalizeStringList } from "./writeArguments";

/**
 * "note" is a Zotero note, "text" a sticky note on a page, and "annotation"
 * everything without a type of its own: underlines and text boxes.
 */
export const ANNOTATION_TYPES = [
  "note",
  "highlight",
  "annotation",
  "ink",
  "text",
  "image",
] as const;
export type AnnotationType = (typeof ANNOTATION_TYPES)[number];

/** Undefined when the caller did not restrict the types. */
export function parseTypes(value: unknown): Set<AnnotationType> | undefined {
  const names = normalizeStringList(value, "types");
  if (!names?.length) return undefined;
  const unknown = names.filter((name) => !(ANNOTATION_TYPES as readonly string[]).includes(name));
  if (unknown.length > 0) {
    throw new SearchArgumentError(
      `Unknown annotation type: ${unknown.join(", ")}. Use ${ANNOTATION_TYPES.join(", ")}.`,
    );
  }
  return new Set(names as AnnotationType[]);
}

/** Zotero's palette; the first name is the one shown in results. */
const COLORS: Record<string, string[]> = {
  "#ffd400": ["yellow", "question", "黄", "黄色"],
  "#ff6666": ["red", "error", "important", "红", "红色"],
  "#5fb236": ["green", "agree", "绿", "绿色"],
  "#2ea8e5": ["blue", "info", "蓝", "蓝色"],
  "#a28ae5": ["purple", "definition", "紫", "紫色"],
  "#e56eee": ["magenta", "pink", "粉", "粉色", "洋红"],
  "#f19837": ["orange", "todo", "橙", "橙色"],
  "#aaaaaa": ["gray", "grey", "灰", "灰色"],
};

/** Hex codes for a list of names and codes. */
export function parseColors(value: unknown): Set<string> | undefined {
  const wanted = normalizeStringList(value, "colors");
  if (!wanted?.length) return undefined;
  return new Set(
    wanted.map((entry) => {
      const name = entry.toLowerCase();
      if (/^#?[0-9a-f]{6}$/.test(name)) return `#${name.replace("#", "")}`;
      const match = Object.entries(COLORS).find(([, names]) => names.includes(name));
      if (match) return match[0];
      const known = Object.values(COLORS).map((names) => names[0]);
      throw new SearchArgumentError(
        `Unknown color "${entry}". Use a hex code such as #ffd400, or ${known.join(", ")}.`,
      );
    }),
  );
}

export function colorName(hex: string): string {
  return COLORS[hex.toLowerCase()]?.[0] ?? hex;
}

/** Undefined for a value that was left out, which clients also send as 0 or "". */
export function parseCount(value: unknown, name: string): number | undefined {
  if (value === undefined || value === null || value === "" || Number(value) === 0) {
    return undefined;
  }
  const count = Number(value);
  if (!Number.isInteger(count) || count < 0) {
    throw new SearchArgumentError(`${name} must be a positive integer`);
  }
  return count;
}

const STOP_WORDS = new Set(
  "a an and are as at be by for from in is it of on or that the to was with 的 了 在 是 和 与".split(" "),
);

/**
 * Relevance of a text to a query: 1 when it contains the phrase, otherwise up
 * to 0.7 for the share of the query's words, 0 when none occurs.
 */
export function buildRelevance(query: string): (text: string) => number {
  const phrase = buildSearchPattern(query);
  const all = queryTerms(query);
  const meaningful = all.filter((term) => !STOP_WORDS.has(term));
  const terms = (meaningful.length > 0 ? meaningful : all).map((term) => buildSearchPattern(term));
  return (text) => {
    if (text.search(phrase) >= 0) return 1;
    const found = terms.filter((term) => text.search(term) >= 0).length;
    return terms.length > 0 ? (0.7 * found) / terms.length : 0;
  };
}

/** Rough size: one token per Chinese, Japanese or Korean character, else four characters. */
export function estimateTokens(text: string): number {
  const cjk = text.match(/[\u3001-\u30ff\u3400-\u9fff\uac00-\ud7af\uf900-\uffef]/g)?.length ?? 0;
  return Math.ceil(cjk + (text.length - cjk) / 4);
}

/** Cut at the end of a sentence if one is near, and never inside a character. */
export function cutText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const head = text.slice(0, maxChars).replace(/[\ud800-\udbff]$/, "");
  const end = Math.max(...["。", ". ", "\n"].map((mark) => head.lastIndexOf(mark)));
  return `${end > maxChars * 0.6 ? head.slice(0, end + 1).trimEnd() : head}…`;
}

export interface SizedEntry {
  content: string;
  comment?: string;
  /** Set when the text was cut; contentLength is its full length. */
  truncated?: true;
  contentLength?: number;
}

function cutEntry<T extends SizedEntry>(entry: T, maxChars: number): T {
  const content = cutText(entry.content, maxChars);
  const comment = entry.comment && cutText(entry.comment, maxChars);
  if (content === entry.content && comment === entry.comment) return entry;
  return {
    ...entry,
    content,
    ...(comment && { comment }),
    truncated: true,
    contentLength: entry.contentLength ?? entry.content.length,
  };
}

/**
 * The entries that fit, from the first one on. The rest is left for the next
 * page instead of being skipped, so paging reaches every entry. The first is
 * always included, cut if need be; without it paging would not advance.
 */
export function fitEntries<T extends SizedEntry>(
  entries: T[],
  limits: { maxChars: number; maxTokens: number },
): { entries: T[]; tokens: number } {
  const fitted: T[] = [];
  let tokens = 0;
  for (const original of entries) {
    let entry = limits.maxChars > 0 ? cutEntry(original, limits.maxChars) : original;
    let size = estimateTokens(JSON.stringify(entry));
    if (tokens + size > limits.maxTokens) {
      if (fitted.length > 0) break;
      const share = limits.maxTokens / size;
      const longest = Math.max(entry.content.length, entry.comment?.length ?? 0);
      entry = cutEntry(entry, Math.max(50, Math.floor(longest * share * 0.9)));
      size = estimateTokens(JSON.stringify(entry));
    }
    fitted.push(entry);
    tokens += size;
  }
  return { entries: fitted, tokens };
}
