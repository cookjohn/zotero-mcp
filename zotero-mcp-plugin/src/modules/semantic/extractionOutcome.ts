/**
 * Pure bookkeeping for the content extracted from an item's attachments.
 *
 * A single unreadable PDF attachment (an image-only scan, a corrupt file, ...)
 * must not discard text that was extracted from the item's other attachments:
 * unusable attachments become warnings, and the item is only marked as a
 * failed extraction when real extraction errors occurred and nothing else
 * (no PDF text, other attachment text or annotations) is available.
 *
 * Kept free of Gecko imports so it stays testable under plain Node.
 */

export type AttachmentExtractionOutcome =
  | { attachmentKey: string; kind: "text"; chars: number }
  | { attachmentKey: string; kind: "empty" }
  | { attachmentKey: string; kind: "failed"; error: string };

export interface ExtractionOutcomeSummary {
  pdfExtractionFailed: boolean;
  pdfError: string;
  warnings: string[];
}

export function summarizeExtractionOutcomes(
  outcomes: AttachmentExtractionOutcome[],
  hasOtherText: boolean,
): ExtractionOutcomeSummary {
  const failures: Array<{ attachmentKey: string; error: string }> = [];
  let hasPdfText = false;

  for (const outcome of outcomes) {
    if (outcome.kind === "text") {
      if (outcome.chars > 0) hasPdfText = true;
    } else if (outcome.kind === "failed") {
      failures.push(outcome);
    }
  }

  const pdfExtractionFailed =
    failures.length > 0 && !hasPdfText && !hasOtherText;

  const warnings: string[] = [];
  for (const outcome of outcomes) {
    if (outcome.kind === "empty") {
      warnings.push(
        `PDF attachment ${outcome.attachmentKey} has no extractable text (no text layer; image-only/scanned PDF?) and was skipped`,
      );
    } else if (outcome.kind === "failed") {
      warnings.push(
        `PDF attachment ${outcome.attachmentKey} extraction failed` +
          (pdfExtractionFailed
            ? `: ${outcome.error}`
            : ` and was skipped: ${outcome.error}`),
      );
    }
  }

  const pdfError = pdfExtractionFailed
    ? failures
        .map((failure) => `${failure.attachmentKey}: ${failure.error}`)
        .join("; ")
    : "";

  return { pdfExtractionFailed, pdfError, warnings };
}
