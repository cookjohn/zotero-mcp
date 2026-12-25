/**
 * Read PDF text for an attachment, choosing between Zotero's cached full text
 * and the plugin's pdf worker (see pdfSourceSelection.ts for the policy).
 */

import { PDFProcessor } from "./pdfProcessor";
import { normalizePdfText } from "./pdfTextNormalizer";
import { readZoteroCachedFulltext } from "./zoteroFulltextCache";
import { choosePdfSource, type PdfTextSource } from "./pdfSourceSelection";
import {
  PdfTextExtractionError,
  isEmptyWorkerResult,
  noTextLayerMessage,
} from "./pdfExtractionErrors";
import { getOcrService } from "./ocr";
import { OcrError, type OcrLike } from "./ocr/types";

declare const Zotero: any;
declare const ztoolkit: ZToolkit;

export type { PdfTextSource } from "./pdfSourceSelection";
export {
  PdfTextExtractionError,
  isNoTextLayerPdfError,
  noTextLayerMessage,
} from "./pdfExtractionErrors";
export type { PdfTextExtractionErrorReason } from "./pdfExtractionErrors";

export interface PdfTextResult {
  text: string;
  source: PdfTextSource;
  warnings: string[];
  /** Offset of each page in `text`; empty when the source has no page info. */
  pageStarts: number[];
}

/** Structural view of PDFProcessor so callers and tests can supply a stub. */
export interface PdfWorkerLike {
  extractText(path: string): Promise<string>;
  fontDataFetchFailures: number;
  terminate(): void;
}

/**
 * IDs of all attachments that Zotero indexed completely. isFullyIndexed() runs
 * two queries per attachment, which adds up to seconds for a whole library.
 * Null when the query fails; isZoteroTextComplete() then asks Zotero.
 */
export async function loadFullyIndexedIDs(): Promise<Set<number> | null> {
  try {
    // Same conditions as Zotero.Fulltext.getIndexedState()
    const ids: number[] = await Zotero.DB.columnQueryAsync(
      "SELECT itemID FROM fulltextItems WHERE synced != ? AND (" +
        "(indexedPages > 0 AND indexedPages >= COALESCE(totalPages, 0)) OR " +
        "(indexedPages IS NULL AND indexedChars > 0 AND indexedChars >= COALESCE(totalChars, 0)))",
      [Zotero.Fulltext.SYNC_STATE_MISSING],
    );
    return new Set(ids);
  } catch (error) {
    ztoolkit.log(`[PdfSource] Could not list indexed attachments: ${error}`, "warn");
    return null;
  }
}

/**
 * Whether Zotero indexed the whole attachment rather than its first pages.
 * @param fullyIndexed result of loadFullyIndexedIDs(), to save the queries
 */
export async function isZoteroTextComplete(
  attachment: any,
  fullyIndexed?: Set<number> | null,
): Promise<boolean> {
  if (fullyIndexed) return fullyIndexed.has(attachment.id);
  const fulltext = Zotero?.Fulltext;
  try {
    // Preferred: Zotero's own notion of "fully indexed", which accounts for
    // the page cap, character limits and sync state.
    if (typeof fulltext?.isFullyIndexed === "function") {
      return (await fulltext.isFullyIndexed(attachment)) === true;
    }
    // Fallback: page counters. getPages() aliases totalPages to `total`.
    const pages = await fulltext?.getPages?.(attachment?.id);
    const total = pages?.totalPages ?? pages?.total;
    if (!total) {
      return true;
    }
    return (pages.indexedPages ?? 0) >= total;
  } catch (error) {
    // Unknown metadata: do not claim the cache is complete, otherwise long
    // PDFs silently come back truncated to Zotero's 600-page index.
    ztoolkit.log(
      `[PdfSource] Index completeness unknown for ${attachment?.key}: ${error}`,
      "warn",
    );
    return false;
  }
}

/**
 * OCR fallback for a PDF that has no text layer (#136). The OCR service is
 * opt-in: when disabled (the default) it throws `OcrError(disabled)` at once
 * and the caller sees the ordinary no-text-layer error. Any OCR failure is
 * non-fatal: the original no-text-layer error is rethrown with the OCR
 * reason appended, so a scanned PDF is still skipped rather than failing.
 */
async function ocrOrNoTextLayer(
  attachment: any,
  attachmentLabel: string,
  filePath: string | null,
  ocr: OcrLike | null,
): Promise<PdfTextResult> {
  if (ocr && filePath) {
    try {
      const result = await ocr.recognize(attachment, filePath);
      const { text } = normalizePdfText(result.text);
      if (text.trim()) {
        return {
          text,
          source: "ocr",
          warnings: [
            `Text obtained via OCR (${result.provider}, ${result.pages} page(s)${result.fromCache ? ", cached" : ""}).`,
            ...result.warnings,
          ],
          // OCR providers join pages without a page separator.
          pageStarts: [],
        };
      }
      ztoolkit.log(
        `[PdfSource] OCR (${result.provider}) returned no usable text for ${attachmentLabel}`,
        "warn",
      );
    } catch (error) {
      if (!(error instanceof OcrError) || error.code !== "disabled") {
        const reason = error instanceof Error ? error.message : String(error);
        ztoolkit.log(
          `[PdfSource] OCR fallback failed for ${attachmentLabel}: ${reason}`,
          "warn",
        );
        throw new PdfTextExtractionError(
          "no_text_layer",
          attachmentLabel,
          `${noTextLayerMessage(attachmentLabel)} (OCR unavailable: ${reason})`,
        );
      }
    }
  }
  throw new PdfTextExtractionError(
    "no_text_layer",
    attachmentLabel,
    noTextLayerMessage(attachmentLabel),
  );
}

export async function extractPdfText(
  attachment: any,
  options: {
    filePath?: string | null;
    /** Reused worker; never terminated here. */
    processor?: PdfWorkerLike | null;
    /**
     * OCR fallback used only when the PDF has no text layer. Defaults to the
     * plugin's opt-in OCR service; pass null to disable the fallback.
     */
    ocr?: OcrLike | null;
    /** See isZoteroTextComplete(). */
    fullyIndexed?: Set<number> | null;
  } = {},
): Promise<PdfTextResult> {
  const attachmentLabel = attachment?.key ?? "attachment";
  const ocr = options.ocr === null ? null : (options.ocr ?? getOcrService());
  const cachedText = await readZoteroCachedFulltext(attachment);
  const cacheComplete = cachedText
    ? await isZoteroTextComplete(attachment, options.fullyIndexed)
    : false;
  const filePath = options.filePath ?? null;

  let workerText: string | null = null;
  let workerError: string | null = null;
  let fontDataFetchFailures = 0;

  const needsWorker = !cachedText || !cacheComplete;
  if (needsWorker && filePath) {
    const processor = options.processor ?? new PDFProcessor(ztoolkit);
    const ownsProcessor = !options.processor;
    // A shared processor accumulates failures across attachments, so only the
    // delta caused by this file may influence this file's decision.
    const failuresBefore = processor.fontDataFetchFailures;
    try {
      workerText = await processor.extractText(filePath);
    } catch (error) {
      workerError = error instanceof Error ? error.message : String(error);
    } finally {
      fontDataFetchFailures = processor.fontDataFetchFailures - failuresBefore;
      if (ownsProcessor) {
        processor.terminate();
      }
    }
  }

  const decision = choosePdfSource(
    {
      cachedText,
      cacheComplete,
      workerText,
      workerError,
      fontDataFetchFailures,
    },
    attachmentLabel,
  );

  if (!decision) {
    if (isEmptyWorkerResult(workerError)) {
      return ocrOrNoTextLayer(attachment, attachmentLabel, filePath, ocr);
    }
    if (filePath && workerError) {
      throw new PdfTextExtractionError(
        "extraction_failed",
        attachmentLabel,
        `PDF attachment ${attachmentLabel} could not be extracted: ${workerError}`,
      );
    }
    throw new PdfTextExtractionError(
      "missing_source",
      attachmentLabel,
      `PDF attachment ${attachmentLabel} has neither a readable file path nor a Zotero full-text cache`,
    );
  }

  // The decision carries a placeholder sentence; never pass it on as content.
  if (decision.source === "pdf_worker_timeout") {
    throw new PdfTextExtractionError(
      "extraction_failed",
      attachmentLabel,
      `PDF attachment ${attachmentLabel} could not be extracted: ${workerError}. ` +
        `Raise the PDF timeout or index the file in Zotero first.`,
    );
  }

  const { text, pageStarts } = normalizePdfText(decision.text);
  if (!text.trim()) {
    return ocrOrNoTextLayer(attachment, attachmentLabel, filePath, ocr);
  }

  return {
    text,
    source: decision.source,
    warnings: decision.warnings,
    pageStarts,
  };
}
