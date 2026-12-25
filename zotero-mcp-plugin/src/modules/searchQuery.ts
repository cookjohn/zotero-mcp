/** Interpretation of search_library arguments. Pure module, no Gecko imports. */

import { buildSearchPattern, containsCjk } from "./searchPattern";

/** A mistake in the caller's arguments; the message is shown to the caller. */
export class SearchArgumentError extends Error {
  readonly status = 400;

  constructor(message: string) {
    super(message);
    this.name = "SearchArgumentError";
  }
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

export interface YearRange {
  from: number;
  to: number;
}

/** "2020", "2020-2023", "2020-" or "-2023". */
export function parseYearRange(text: string): YearRange {
  const match = /^\s*(\d{4})?\s*([-–—~～至到])?\s*(\d{4})?\s*$/.exec(text);
  const [, first, separator, second] = match ?? [];
  if ((!first && !second) || (first && second && !separator)) {
    throw new SearchArgumentError(
      `Invalid yearRange "${text}". Use "2020-2023", "2020-", "-2023" or "2020".`,
    );
  }
  if (!separator) {
    const year = Number(first ?? second);
    return { from: year, to: year };
  }
  const from = first ? Number(first) : -Infinity;
  const to = second ? Number(second) : Infinity;
  return from <= to ? { from, to } : { from: to, to: from };
}

/** Items without a year are not part of any range. */
export function isYearInRange(year: unknown, range: YearRange): boolean {
  const value = Number(year);
  return value > 0 && value >= range.from && value <= range.to;
}

function compileRegex(source: string, flags: string): RegExp {
  try {
    return new RegExp(source, `${flags}u`);
  } catch {
    // Escapes such as "\-" are only valid without the u flag
    try {
      return new RegExp(source, flags);
    } catch (error) {
      throw new SearchArgumentError(
        `Invalid regular expression "${source}": ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}

/** Case-insensitive test of one field; the regex is compiled once. */
export function buildFieldMatcher(
  operator: string,
  value: string,
): (field: unknown) => boolean {
  const wanted = value.toLowerCase();
  const text = (field: unknown) => String(field ?? "");
  switch (operator) {
    case "contains":
      return (field) => text(field).toLowerCase().includes(wanted);
    case "exact":
      return (field) => text(field).trim().toLowerCase() === wanted.trim();
    case "startsWith":
      return (field) => text(field).toLowerCase().startsWith(wanted);
    case "endsWith":
      return (field) => text(field).toLowerCase().endsWith(wanted);
    case "regex": {
      const pattern = compileRegex(value, "i");
      return (field) => pattern.test(text(field));
    }
    default:
      throw new SearchArgumentError(
        `Unknown operator "${operator}". Use contains, exact, startsWith, endsWith or regex.`,
      );
  }
}

const WORD = "[\\p{Script=Latin}\\p{Script=Greek}\\p{Script=Cyrillic}\\p{N}_]";

/**
 * Pattern for a full-text query. "contains" finds the phrase anywhere, "exact"
 * only as whole words. Chinese and Japanese have no word boundaries, so there
 * both mean the same.
 */
export function buildFulltextPattern(query: string, operator: string): RegExp {
  if (operator === "regex") return compileRegex(query, "gi");
  const phrase = buildSearchPattern(query);
  if (operator === "contains") return phrase;
  if (operator !== "exact") {
    throw new SearchArgumentError(
      `Unknown fulltextOperator "${operator}". Use contains, exact or regex.`,
    );
  }
  const chars = [...query.trim()];
  const before = containsCjk(chars[0] ?? "") ? "" : `(?<!${WORD})`;
  const after = containsCjk(chars[chars.length - 1] ?? "") ? "" : `(?!${WORD})`;
  return new RegExp(`${before}(?:${phrase.source})${after}`, phrase.flags);
}

/** Words of a query, as Zotero's quick search splits it: quotes keep phrases. */
export function queryTerms(query: string): string[] {
  return [...query.toLowerCase().matchAll(/"([^"]+)"|(\S+)/g)]
    .map((match) => (match[1] ?? match[2]).trim())
    .filter(Boolean);
}

/**
 * How well one field matches a query: 1 for the whole phrase, otherwise up to
 * 0.7 for the share of its words. Zotero matches word by word, so requiring
 * the phrase would leave most results without a score.
 */
export function matchQuality(field: string, query: string): number {
  const text = field.toLowerCase();
  if (!text || !query.trim()) return 0;
  if (text.includes(query.trim().toLowerCase())) return 1;
  const terms = queryTerms(query);
  const found = terms.filter((term) => text.includes(term)).length;
  return terms.length > 0 ? (0.7 * found) / terms.length : 0;
}
