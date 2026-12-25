/**
 * Page-aware clean-up of extracted PDF text. Kept free of Gecko imports so it
 * stays testable under plain Node.
 *
 * Input is what Zotero's worker writes to `.zotero-ft-cache`: pages separated
 * by \f, detected paragraph breaks as \n, and wrapped lines joined with a
 * space. Three properties of that format matter here:
 * - Wrapped and letter-spaced CJK text contains spaces inside words, which
 *   breaks phrase search ("深度学 习").
 * - For CJK documents \n usually marks every printed line rather than a
 *   paragraph, so it is preserved as is and not interpreted further.
 * - Running headers, footers and page numbers sit on the first and last lines
 *   of a page.
 *
 * Output keeps line breaks as \n, separates pages with a blank line and
 * reports where each page starts, so callers can address text by page.
 */

export interface NormalizedPdfText {
  text: string;
  /**
   * Offset in `text` at which each source page starts. A page without text
   * shares the offset of the page after it. Empty when `text` is empty.
   */
  pageStarts: number[];
}

/** CJK punctuation, kana, ideographs and full-width forms; not Hangul, which uses spaces. */
const CJK = "\\u3001-\\u30ff\\u3400-\\u9fff\\uf900-\\ufaff\\uff01-\\uffef";
const CJK_GAP = new RegExp(`(?<=[${CJK}]) +(?=[${CJK}])`, "g");
/** "张三 李四 王五": short lines made only of name-sized tokens keep their spaces. */
const CJK_NAME_LIST = /^[\u4e00-\u9fff]{2,4}(?: [\u4e00-\u9fff]{2,4})+$/;
const NAME_LIST_MAX_LENGTH = 40;

/** One or more spaces of any kind, except a single ordinary space. */
const ODD_SPACES =
  /[\t\v\u00a0\u2000-\u200b\u202f\u205f\u3000\ufeff][ \t\v\u00a0\u2000-\u200b\u202f\u205f\u3000\ufeff]*| [ \t\v\u00a0\u2000-\u200b\u202f\u205f\u3000\ufeff]+/g;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\x00-\x08\x0e-\x1f\x7f]/g;

/** Lines inspected at the top and at the bottom of each page. */
const FURNITURE_DEPTH = 2;
const FURNITURE_MAX_LENGTH = 100;
const FURNITURE_MIN_PAGES = 3;
const FURNITURE_MIN_SHARE = 0.3;
/** Forms and records repeat the same lines on every page; those are content. */
const FURNITURE_MAX_REMOVED = 0.15;

/**
 * Steps that work on the whole text at once. A search normalizes the text of
 * every attachment in the library, and doing this per line is much slower.
 */
function cleanCharacters(raw: string): string {
  let text = raw.replace(/\r\n?/g, "\n");
  // Words hyphenated across printed lines (OCR output keeps these).
  if (text.includes("-\n")) {
    text = text.replace(/(\p{Ll})-\n(?=\p{Ll})/gu, "$1");
  }
  return text.replace(CONTROL_CHARS, "").replace(ODD_SPACES, " ");
}

function cleanLine(untrimmed: string): string {
  const line = untrimmed.trim();
  if (!line.includes(" ")) return line;
  if (line.length <= NAME_LIST_MAX_LENGTH && CJK_NAME_LIST.test(line)) {
    return line;
  }
  return line.replace(CJK_GAP, "");
}

function count(map: Map<string, number>, key: string): void {
  map.set(key, (map.get(key) ?? 0) + 1);
}

/**
 * Identity of a possible header or footer line, or null if it cannot be one.
 * A bare number only counts as a page number when it advances with the page
 * index, so numeric table cells at a page edge are left alone.
 */
function furnitureKey(line: string, pageIndex: number): string | null {
  if (line.length > FURNITURE_MAX_LENGTH) return null;
  const words = line.replace(/[\d\s\p{P}\p{S}]+/gu, "");
  if (words) return `text:${line.replace(/\d+/g, "#")}`;
  const digits = line.match(/\d+/g);
  if (digits?.length !== 1) return digits ? null : `mark:${line}`;
  return `page:${Number(digits[0]) - pageIndex}`;
}

/** Collapse blank lines to a single paragraph break and drop them at the edges. */
function tidyBlankLines(lines: string[]): string[] {
  return lines.filter(
    (line, i) => line !== "" || (i > 0 && i < lines.length - 1 && lines[i - 1] !== ""),
  );
}

function dropBlankEdges(lines: string[]): void {
  while (lines[0] === "") lines.shift();
  while (lines.at(-1) === "") lines.pop();
}

function textLength(pages: string[][]): number {
  return pages.reduce(
    (sum, lines) => sum + lines.reduce((n, line) => n + line.length, 0),
    0,
  );
}

/** Remove repeated edge lines, from the outside in. */
function stripFurniture(original: string[][]): string[][] {
  const pages = original.map((lines) => [...lines]);
  const threshold = Math.max(
    FURNITURE_MIN_PAGES,
    pages.filter((lines) => lines.length > 0).length * FURNITURE_MIN_SHARE,
  );
  for (let depth = 0; depth < FURNITURE_DEPTH; depth++) {
    for (const edge of [0, -1]) {
      const seen = new Map<string, number>();
      const keys = pages.map((lines, index) => {
        const line = lines.at(edge);
        const key = line === undefined ? null : furnitureKey(line, index);
        if (key) count(seen, key);
        return key;
      });
      pages.forEach((lines, index) => {
        const key = keys[index];
        if (!key || (seen.get(key) ?? 0) < threshold) return;
        if (edge === 0) lines.shift();
        else lines.pop();
        dropBlankEdges(lines);
      });
    }
  }
  const before = textLength(original);
  return before - textLength(pages) > before * FURNITURE_MAX_REMOVED
    ? original
    : pages;
}

export function normalizePdfText(raw: string): NormalizedPdfText {
  if (!raw || typeof raw !== "string") return { text: "", pageStarts: [] };

  const cleaned = cleanCharacters(raw)
    .split("\f")
    .map((page) => tidyBlankLines(page.split("\n").map(cleanLine)));
  cleaned.forEach(dropBlankEdges);
  const pages = stripFurniture(cleaned);

  let text = "";
  const pageStarts: number[] = [];
  for (const lines of pages) {
    const body = lines.join("\n");
    if (body && text) text += "\n\n";
    pageStarts.push(text.length);
    text += body;
  }
  if (!text) return { text: "", pageStarts: [] };

  // An empty page was recorded before the separator of the next page.
  for (let i = pageStarts.length - 2; i >= 0; i--) {
    if (pages[i].length === 0) pageStarts[i] = pageStarts[i + 1];
  }
  return { text, pageStarts };
}
