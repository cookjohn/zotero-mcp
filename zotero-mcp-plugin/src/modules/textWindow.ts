/**
 * Cut one readable window out of a long text. Pure module, no Gecko imports.
 *
 * Windows are exact slices: joining the windows of consecutive `nextOffset`
 * values reproduces the text, so nothing is lost or repeated between calls.
 */

export interface TextWindowRequest {
  /** Character offset to start at; ignored when `pages` is given. */
  offset?: number;
  /** Maximum number of characters; undefined or <= 0 means no limit. */
  limit?: number;
  /** 1-based inclusive page range. */
  pages?: PageRange;
}

export interface PageRange {
  from: number;
  to: number;
}

export interface TextWindow {
  content: string;
  offset: number;
  totalLength: number;
  truncated: boolean;
  /** Where to continue; absent when the window reaches the requested end. */
  nextOffset?: number;
  /** Pages covered by this window; absent when the text has no page info. */
  pages?: PageRange & { total: number };
}

export class TextWindowError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TextWindowError";
  }
}

/** Accepts "5", "3-7" and the number 5. */
export function parsePageRange(value: unknown): PageRange {
  const match = /^\s*(\d{1,6})(?:\s*[-–]\s*(\d{1,6}))?\s*$/.exec(String(value));
  const from = match ? Number(match[1]) : 0;
  const to = match?.[2] ? Number(match[2]) : from;
  if (from < 1 || to < from) {
    throw new TextWindowError(
      `Invalid pages "${String(value)}": use a page such as "5" or a range such as "3-7"`,
    );
  }
  return { from, to };
}

/** 1-based page that contains `offset`. */
export function pageAt(pageStarts: number[], offset: number): number {
  let page = 1;
  for (let i = 0; i < pageStarts.length && pageStarts[i] <= offset; i++) {
    page = i + 1;
  }
  return page;
}

/** Prefer a paragraph, line, sentence or word end in the last fifth. */
function snapEnd(text: string, start: number, hardEnd: number): number {
  const earliest = start + Math.floor((hardEnd - start) * 0.8);
  const tail = text.slice(earliest, hardEnd);
  for (const boundary of [/\n\n/g, /\n/g, /[.!?]\s|[。！？]/g, /\s/g]) {
    let end = -1;
    for (const match of tail.matchAll(boundary)) {
      end = match.index + match[0].length;
    }
    if (end > 0) return earliest + end;
  }
  // Do not split a surrogate pair.
  const last = text.charCodeAt(hardEnd - 1);
  return last >= 0xd800 && last <= 0xdbff && hardEnd - 1 > start
    ? hardEnd - 1
    : hardEnd;
}

export function selectTextWindow(
  text: string,
  pageStarts: number[],
  request: TextWindowRequest = {},
): TextWindow {
  let start = 0;
  let end = text.length;

  if (request.pages) {
    const { from, to } = request.pages;
    if (pageStarts.length === 0) {
      throw new TextWindowError(
        "Page numbers are not available for this text; use offset and limit",
      );
    }
    if (from > pageStarts.length) {
      throw new TextWindowError(
        `Page ${from} is out of range: the text has ${pageStarts.length} page(s)`,
      );
    }
    start = pageStarts[from - 1];
    end = to < pageStarts.length ? pageStarts[to] : text.length;
  } else if (request.offset !== undefined) {
    start = request.offset;
    if (!Number.isInteger(start) || start < 0) {
      throw new TextWindowError("offset must be a non-negative integer");
    }
    if (start > 0 && start >= text.length) {
      throw new TextWindowError(
        `offset ${start} is past the end of the text (${text.length} characters)`,
      );
    }
  }

  const limit = request.limit && request.limit > 0 ? Math.floor(request.limit) : 0;
  const cut = limit > 0 && end - start > limit;
  const stop = cut ? snapEnd(text, start, start + limit) : end;

  const window: TextWindow = {
    content: text.slice(start, stop),
    offset: start,
    totalLength: text.length,
    truncated: start > 0 || stop < text.length,
  };
  if (cut || (!request.pages && stop < text.length)) window.nextOffset = stop;
  if (pageStarts.length > 0) {
    window.pages = {
      from: pageAt(pageStarts, start),
      to: pageAt(pageStarts, Math.max(start, stop - 1)),
      total: pageStarts.length,
    };
    if (request.pages) window.pages.from = request.pages.from;
  }
  return window;
}
