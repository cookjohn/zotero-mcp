/**
 * Optional OCR fallback for PDF attachments without a text layer (#136).
 *
 * OCR is opt-in (default off). It runs only when both Zotero's full-text
 * cache and the plugin's pdf worker yield no usable text, so normal
 * text-layer PDFs are never OCR'd and nothing is uploaded or executed
 * unless the user enabled it.
 */

export type OcrProviderId = "deepseek" | "ocrmypdf";

export interface OcrRequest {
  attachmentKey: string;
  attachmentID?: number;
  filePath: string;
  /** Bytes; part of the cache key so a replaced file is re-OCR'd. */
  fileSize: number;
  /** Last-modified timestamp of the file (epoch ms); part of the cache key. */
  fileModified: number;
  /** Attachment item dateModified; part of the cache key. */
  attachmentModified: string;
}

export interface OcrUsage {
  pages?: number;
  inputTokens?: number;
  outputTokens?: number;
}

export interface OcrResult {
  /** Recognized text, pages separated by blank lines. */
  text: string;
  provider: OcrProviderId;
  pages: number;
  warnings: string[];
  usage?: OcrUsage;
  fromCache?: boolean;
}

export type OcrErrorCode =
  | "disabled"
  | "not_configured"
  | "file_unreadable"
  | "file_too_large"
  | "http_error"
  | "timeout"
  | "api_error"
  | "invalid_response"
  | "process_error"
  | "process_timeout"
  | "no_text";

/** Typed failure so callers can tell "OCR off" from "OCR tried and failed". */
export class OcrError extends Error {
  readonly code: OcrErrorCode;
  readonly status?: number;

  constructor(code: OcrErrorCode, message: string, status?: number) {
    super(message);
    this.name = "OcrError";
    this.code = code;
    this.status = status;
  }
}

export interface OcrProvider {
  readonly id: OcrProviderId;
  /**
   * Recognize text in a PDF that has no text layer.
   * @throws OcrError with a non-disabled code on failure
   */
  recognize(request: OcrRequest): Promise<OcrResult>;
}

/** Structural view of OcrService so callers and tests can supply a stub. */
export interface OcrLike {
  isEnabled(): boolean;
  recognize(attachment: any, filePath: string): Promise<OcrResult>;
}

export type OcrLog = (
  message: string,
  level?: "error" | "warn" | "info",
) => void;

export function isOcrLike(value: unknown): value is OcrLike {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as OcrLike).isEnabled === "function" &&
    typeof (value as OcrLike).recognize === "function"
  );
}
