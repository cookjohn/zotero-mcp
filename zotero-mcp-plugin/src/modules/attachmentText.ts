/**
 * Single entry point for the plain text of an attachment, shared by
 * get_content and search_fulltext so both see the same text and offsets.
 */

import { MCPSettingsService } from "./mcpSettingsService";
import {
  extractPdfText,
  isZoteroTextComplete,
  PdfTextExtractionError,
} from "./pdfTextExtraction";
import type { OcrLike } from "./ocr/types";
import { TextFormatter } from "./textFormatter";
import { readZoteroCachedFulltext } from "./zoteroFulltextCache";

declare const Zotero: any;
declare const IOUtils: any;
declare const ztoolkit: ZToolkit;

/**
 * Get child items by ID. Zotero loads a library's items when the library is
 * first opened, and Zotero.Items.get() throws for items not loaded by then.
 */
export async function loadItems(ids: number[]): Promise<any[]> {
  if (ids.length === 0) return [];
  // getAsync() returns the items that were already loaded first; keep our order
  await Zotero.Items.getAsync(ids);
  const items = ids.map((id) => Zotero.Items.get(id)).filter(Boolean);
  await Zotero.Items.loadDataTypes(items);
  return items;
}

export type AttachmentKind = "pdf" | "epub" | "html" | "text";

export type AttachmentTextFailure =
  | "unsupported_type"
  | "file_missing"
  | "not_indexed"
  | "no_text_layer"
  | "no_text"
  | "extraction_failed";

export class AttachmentTextError extends Error {
  readonly reason: AttachmentTextFailure;

  constructor(reason: AttachmentTextFailure, message: string) {
    super(message);
    this.name = "AttachmentTextError";
    this.reason = reason;
  }
}

export interface AttachmentText {
  text: string;
  /** How the text was obtained, e.g. "zotero_cache" or "pdf_worker". */
  source: string;
  warnings: string[];
  /** Offset of each page; empty when pages are unknown. */
  pageStarts: number[];
}

const HTML_TYPES = new Set([
  "text/html",
  "application/xhtml+xml",
  "text/xml",
  "application/xml",
]);
/** Snapshot markup beyond this is not parsed; it would block the UI (#78). */
const MAX_HTML_CHARS = 2_000_000;

/** Null for types without a text extractor, such as images and Office files. */
export function getAttachmentKind(attachment: any): AttachmentKind | null {
  const type = String(attachment?.attachmentContentType || "")
    .split(";")[0]
    .trim()
    .toLowerCase();
  const name = String(attachment?.attachmentFilename || "").toLowerCase();
  if (type === "application/pdf" || name.endsWith(".pdf")) return "pdf";
  if (type === "application/epub+zip" || name.endsWith(".epub")) return "epub";
  if (HTML_TYPES.has(type)) return "html";
  if (type.startsWith("text/")) return "text";
  return null;
}

/**
 * Worker extraction takes seconds and Zotero only caches the pages it indexed
 * (100 by default), so paging through a longer PDF would repeat the whole
 * extraction for every window. Keep the last few results in memory.
 */
const MAX_CACHED_CHARS = 4_000_000;
const workerResults = new Map<string, { stamp: string; value: AttachmentText }>();
const pendingWork = new Map<string, Promise<AttachmentText>>();

function remember(key: string, stamp: string, value: AttachmentText): void {
  workerResults.delete(key);
  if (value.text.length > MAX_CACHED_CHARS) return;
  workerResults.set(key, { stamp, value });
  let total = 0;
  for (const entry of workerResults.values()) total += entry.value.text.length;
  for (const [oldKey, entry] of workerResults) {
    if (total <= MAX_CACHED_CHARS) break;
    workerResults.delete(oldKey);
    total -= entry.value.text.length;
  }
}

export function clearAttachmentTextCache(): void {
  workerResults.clear();
}

async function fileStamp(path: string): Promise<string | null> {
  try {
    const stat = await IOUtils.stat(path);
    return `${path}|${stat.size}|${stat.lastModified}`;
  } catch {
    return null;
  }
}

export interface AttachmentTextOptions {
  /**
   * null disables the OCR fallback for this call; undefined uses the plugin's
   * opt-in OCR setting.
   */
  ocr?: OcrLike | null;
  /**
   * Never start a PDF extraction; use the text Zotero indexed or one extracted
   * recently.
   */
  indexedTextOnly?: boolean;
  /** Result of loadFullyIndexedIDs(), for callers that read a whole library. */
  fullyIndexed?: Set<number> | null;
}

async function extractPdf(
  attachment: any,
  filePath: string | null,
  options: AttachmentTextOptions,
): Promise<AttachmentText> {
  const { ocr, indexedTextOnly = false, fullyIndexed } = options;
  const key = `${attachment.libraryID}/${attachment.key}`;
  // The stamp is only needed to read or write the cache of worker results.
  const stamp =
    filePath && (!indexedTextOnly || workerResults.has(key))
      ? await fileStamp(filePath)
      : null;
  if (stamp) {
    const hit = workerResults.get(key);
    if (hit?.stamp === stamp) {
      remember(key, stamp, hit.value);
      return hit.value;
    }
  }

  const run = async (): Promise<AttachmentText> => {
    try {
      // Without a path, extractPdfText() can only return Zotero's own text.
      const value = await extractPdfText(attachment, {
        filePath: indexedTextOnly ? null : filePath,
        ocr,
        fullyIndexed,
      });
      if (stamp && value.source === "pdf_worker") remember(key, stamp, value);
      return value;
    } catch (error) {
      if (!(error instanceof PdfTextExtractionError)) throw error;
      throw new AttachmentTextError(
        error.reason !== "missing_source"
          ? error.reason
          : filePath
            ? "not_indexed"
            : "file_missing",
        error.message,
      );
    }
  };

  // Callers with different OCR settings must not share a result.
  const pendingKey = `${key}|${stamp}|${ocr === null ? "no-ocr" : "ocr"}|${indexedTextOnly}`;
  const pending = pendingWork.get(pendingKey);
  if (pending) return pending;
  const task = run().finally(() => pendingWork.delete(pendingKey));
  pendingWork.set(pendingKey, task);
  return task;
}

async function extractFromZoteroIndex(
  attachment: any,
  missing: AttachmentTextError,
  fullyIndexed?: Set<number> | null,
): Promise<AttachmentText> {
  const cached = await readZoteroCachedFulltext(attachment);
  if (!cached) throw missing;
  const complete = await isZoteroTextComplete(attachment, fullyIndexed);
  return {
    text: cached.replace(/\r\n?/g, "\n").trim(),
    source: complete ? "zotero_cache" : "zotero_cache_partial",
    warnings: complete
      ? []
      : [
          `Zotero only indexed part of ${attachment.key}; the text ends where Zotero's index ends.`,
        ],
    pageStarts: [],
  };
}

/** @throws AttachmentTextError when no text is available, with the reason */
export async function extractAttachmentText(
  attachment: any,
  options: AttachmentTextOptions = {},
): Promise<AttachmentText> {
  const kind = getAttachmentKind(attachment);
  const label = attachment?.attachmentFilename || attachment?.key;
  if (!kind) {
    throw new AttachmentTextError(
      "unsupported_type",
      `No text extraction for "${label}" (${attachment?.attachmentContentType || "unknown type"})`,
    );
  }

  const filePath: string | null = attachment.getFilePath() || null;
  if (kind === "pdf") return extractPdf(attachment, filePath, options);

  if (kind === "epub") {
    return extractFromZoteroIndex(
      attachment,
      new AttachmentTextError(
        "not_indexed",
        `Zotero has not indexed "${label}" yet; reindex the item in Zotero and retry`,
      ),
      options.fullyIndexed,
    );
  }

  if (!filePath) {
    return extractFromZoteroIndex(
      attachment,
      new AttachmentTextError(
        "file_missing",
        `The file of "${label}" is not available on this computer`,
      ),
      options.fullyIndexed,
    );
  }

  let content: string;
  try {
    content = String((await Zotero.File.getContentsAsync(filePath)) ?? "");
  } catch (error) {
    throw new AttachmentTextError(
      "extraction_failed",
      `Could not read "${label}": ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  const warnings: string[] = [];
  if (kind === "html") {
    if (content.length > MAX_HTML_CHARS) {
      warnings.push(
        `The snapshot is very large; only the first ${MAX_HTML_CHARS} characters of its markup were read.`,
      );
      ztoolkit.log(`[AttachmentText] ${label}: ${warnings[0]}`, "warn");
      content = content.slice(0, MAX_HTML_CHARS);
    }
    const settings = MCPSettingsService.getEffectiveSettings();
    content = TextFormatter.htmlToText(content, {
      preserveParagraphs: settings.preserveFormatting,
      preserveHeadings: settings.preserveHeadings,
      preserveLists: settings.preserveLists,
      preserveEmphasis: settings.preserveEmphasis,
    });
  }

  const text = content.trim();
  if (!text) {
    throw new AttachmentTextError("no_text", `"${label}" contains no text`);
  }
  return {
    text,
    source: kind === "html" ? "html_parsing" : "text_reading",
    warnings,
    pageStarts: [],
  };
}
