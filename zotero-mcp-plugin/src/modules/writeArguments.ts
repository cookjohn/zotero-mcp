/**
 * Normalises tool arguments, mainly those of the write tools.
 *
 * Some MCP clients send arrays and objects as strings (#71). Iterating such a
 * string adds one tag per character, and ignoring it reports a success for
 * something that was not written, so anything unusable is an error here.
 */

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export function normalizeTags(value: unknown): string[] | undefined {
  return normalizeStringList(value, "tags");
}

/** Strings from an array, a JSON array, or comma-separated text. */
export function normalizeStringList(
  value: unknown,
  name: string,
): string[] | undefined {
  if (value === undefined || value === null) return undefined;
  let list: unknown = value;
  if (typeof value === "string") {
    const text = value.trim();
    list = text.startsWith("[") ? parseJson(text) : text.split(/[,，;；]/);
  }
  if (!Array.isArray(list)) {
    throw new Error(
      `${name} must be an array of strings, e.g. ["first", "second"]. Received: ${JSON.stringify(value)}`,
    );
  }
  const tags = list.map((entry) => {
    const tag =
      typeof entry === "object" && entry !== null
        ? (entry as { tag?: unknown }).tag
        : entry;
    if (typeof tag !== "string" && typeof tag !== "number") {
      throw new Error(`Not a valid entry of ${name}: ${JSON.stringify(entry)}`);
    }
    return String(tag).trim();
  });
  return [...new Set(tags.filter(Boolean))];
}

/** An object argument, or its JSON text. */
export function normalizeFields(
  value: unknown,
): Record<string, unknown> | undefined {
  if (value === undefined || value === null) return undefined;
  const parsed = typeof value === "string" ? parseJson(value) : value;
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error(
      `fields must be an object, e.g. {"title": "..."}. Received: ${JSON.stringify(value)}`,
    );
  }
  return parsed as Record<string, unknown>;
}

export interface CreatorInput {
  creatorType?: string;
  name?: string;
  firstName?: string;
  lastName?: string;
}

/**
 * Creators in the shape `setCreators` expects. Zotero replaces a type that
 * does not fit the item with the primary one and only logs a warning, so an
 * unsuitable type is refused with the list of usable ones.
 */
export function normalizeCreators(
  value: unknown,
  validTypes: string[],
  primaryType: string,
): Array<Record<string, string>> | undefined {
  if (value === undefined || value === null) return undefined;
  const parsed = typeof value === "string" ? parseJson(value) : value;
  if (!Array.isArray(parsed)) {
    throw new Error(
      `creators must be an array, e.g. [{"firstName": "Ada", "lastName": "Lovelace"}]. Received: ${JSON.stringify(value)}`,
    );
  }
  return parsed.map((creator: CreatorInput): Record<string, string> => {
    const creatorType = creator?.creatorType || primaryType;
    if (!validTypes.includes(creatorType)) {
      throw new Error(
        `Creator type "${creatorType}" is not valid for this item type. Use one of: ${validTypes.join(", ")}`,
      );
    }
    if (creator?.name) return { creatorType, name: creator.name };
    if (!creator?.firstName && !creator?.lastName) {
      throw new Error(
        `A creator needs lastName (and firstName) or name. Received: ${JSON.stringify(creator)}`,
      );
    }
    return {
      creatorType,
      firstName: creator.firstName || "",
      lastName: creator.lastName || "",
    };
  });
}

/** Windows file APIs in Zotero reject forward slashes. */
export function toNativePath(path: string, isWindows: boolean): string {
  return isWindows ? path.trim().replace(/\//g, "\\") : path.trim();
}

/**
 * Append HTML to a note. Zotero wraps notes in a container whose attributes
 * hold the schema version and the citation data, so new content belongs
 * inside it.
 */
export function appendToNoteHtml(current: string, addition: string): string {
  const container = /^\s*<div\b[^>]*\bdata-schema-version=[^>]*>/i;
  const end = current.lastIndexOf("</div>");
  if (container.test(current) && end >= 0 && !current.slice(end + 6).trim()) {
    return current.slice(0, end) + addition + current.slice(end);
  }
  return current + addition;
}

/** Whether an ISBN field, which may list several, contains this ISBN. */
export function isbnFieldContains(
  field: string,
  isbn: string,
  toIsbn13: (isbn: string) => string,
): boolean {
  const normalize = (text: string) => {
    const digits = text.replace(/[^0-9X]/gi, "").toUpperCase();
    if (digits.length !== 10) return digits;
    try {
      return toIsbn13(digits);
    } catch {
      return digits;
    }
  };
  const target = normalize(isbn);
  return field
    .split(/[\s,;]+/)
    .map(normalize)
    .some((candidate) => candidate.length >= 10 && candidate === target);
}
