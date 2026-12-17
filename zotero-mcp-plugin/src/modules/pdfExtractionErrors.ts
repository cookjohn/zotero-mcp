/**
 * Typed PDF extraction failures and classification helpers. Kept free of
 * Gecko imports so they stay testable under plain Node.
 */

export type PdfTextExtractionErrorReason =
  | "no_text_layer"
  | "extraction_failed"
  | "missing_source";

/** Typed failure so callers can tell an image-only scan from a real error. */
export class PdfTextExtractionError extends Error {
  readonly reason: PdfTextExtractionErrorReason;
  readonly attachmentLabel: string;

  constructor(
    reason: PdfTextExtractionErrorReason,
    attachmentLabel: string,
    message: string,
  ) {
    super(message);
    this.name = "PdfTextExtractionError";
    this.reason = reason;
    this.attachmentLabel = attachmentLabel;
  }
}

export function noTextLayerMessage(attachmentLabel: string): string {
  return (
    `PDF attachment ${attachmentLabel} has no extractable text: ` +
    `no text layer found (scanned/image-only PDF?)`
  );
}

export function isEmptyWorkerResult(workerError: string | null): boolean {
  return (
    !!workerError && /empty result|returned empty|no text/i.test(workerError)
  );
}

/**
 * True when an attachment simply has no text layer (e.g. an image-only scan)
 * rather than being a broken file. Callers should skip it, not fail the item.
 */
export function isNoTextLayerPdfError(error: unknown): boolean {
  if (error instanceof PdfTextExtractionError) {
    return error.reason === "no_text_layer";
  }
  const message = error instanceof Error ? error.message : String(error ?? "");
  return /no text layer|no extractable text|returned empty result/i.test(
    message,
  );
}
