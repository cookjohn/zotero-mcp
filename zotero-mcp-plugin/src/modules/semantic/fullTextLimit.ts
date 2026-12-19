export const PDF_LIMIT_PREF =
  "extensions.zotero.zotero-mcp-plugin.semantic.maxFullTextLength";
export const DEFAULT_PDF_LIMIT = 50_000;

/** Zotero integer preferences are signed 32-bit values. Zero disables truncation. */
export function parsePdfLimit(raw: unknown): number | undefined {
  if (typeof raw === "string" && /^\d+$/.test(raw.trim())) raw = Number(raw);
  if (
    typeof raw === "number" &&
    Number.isInteger(raw) &&
    raw >= 0 &&
    raw <= 2_147_483_647
  ) {
    return raw;
  }
  return undefined;
}

export function limitPdfText(text: string, raw: unknown): string {
  const limit = parsePdfLimit(raw) ?? DEFAULT_PDF_LIMIT;
  return limit === 0 ? text : text.slice(0, limit);
}
