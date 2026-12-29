/** Query matching for extracted text. Pure module, no Gecko imports. */

const CJK_CHAR = /[\u3001-\u30ff\u3400-\u9fff\uf900-\ufaff\uff01-\uffef]/;

/**
 * Build a literal-phrase pattern that tolerates layout whitespace. Printed
 * lines of CJK documents break anywhere, so whitespace is allowed next to any
 * CJK character; spaces in the query match any run of whitespace.
 */
export function buildSearchPattern(query: string, caseSensitive = false): RegExp {
  const chars = [...query.trim().replace(/\s+/g, " ")];
  let source = "";
  chars.forEach((char, i) => {
    const previous = chars[i - 1];
    if (char === " ") {
      const besideCjk = CJK_CHAR.test(previous) || CJK_CHAR.test(chars[i + 1]);
      source += besideCjk ? "\\s*" : "\\s+";
      return;
    }
    if (i > 0 && previous !== " " && (CJK_CHAR.test(char) || CJK_CHAR.test(previous))) {
      source += "\\s*";
    }
    source += char.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");
  });
  return new RegExp(source, caseSensitive ? "gu" : "giu");
}

export function containsCjk(text: string): boolean {
  return CJK_CHAR.test(text);
}

export interface TextMatch {
  match: string;
  context: string;
  position: number;
}

/** Count all matches but only build context for the first `maxDetails`. */
export function findMatches(
  text: string,
  pattern: RegExp,
  contextLength: number,
  maxDetails: number,
): { count: number; matches: TextMatch[] } {
  const matches: TextMatch[] = [];
  let count = 0;
  for (const found of text.matchAll(pattern)) {
    if (!found[0]) continue; // A regex such as "x*" also matches nothing
    count++;
    if (matches.length >= maxDetails) continue;
    const end = found.index + found[0].length;
    matches.push({
      match: found[0],
      context: text
        .slice(Math.max(0, found.index - contextLength), end + contextLength)
        .trim(),
      position: found.index,
    });
  }
  return { count, matches };
}
