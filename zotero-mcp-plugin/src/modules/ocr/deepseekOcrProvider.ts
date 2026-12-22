/**
 * DeepSeek OCR provider (#136).
 *
 * POST <endpoint>  multipart/form-data
 *   purpose=text_recognition
 *   file=@document.pdf
 * -> { pages: [{ index, text, finish_reason }], page_count, usage }
 *
 * `Zotero.HTTP.request` only accepts string/Uint8Array bodies, so the
 * multipart body is assembled by hand. HTTP and file access are injected so
 * the provider is testable without a network or a Zotero runtime.
 */

import type { OcrConfig } from "./ocrConfig";
import {
  OcrError,
  type OcrLog,
  type OcrProvider,
  type OcrRequest,
  type OcrResult,
} from "./types";

export interface DeepSeekOcrPage {
  index?: number;
  text?: string;
  finish_reason?: string;
}

export interface DeepSeekOcrResponse {
  id?: string;
  object?: string;
  page_count?: number;
  pages?: DeepSeekOcrPage[];
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    total_tokens?: number;
  };
  error?: {
    message?: string;
    type?: string;
    code?: string;
  };
}

export interface DeepSeekHttpRequestOptions {
  headers: Record<string, string>;
  body: Uint8Array;
  responseType: "json";
  timeout: number;
}

export interface DeepSeekHttpLike {
  /** Resolves on 2xx; rejects with an error exposing `.xmlhttp` (XHR) like Zotero.HTTP.request. */
  request(
    url: string,
    options: DeepSeekHttpRequestOptions,
  ): Promise<{ status: number; response: unknown; responseText?: string }>;
}

export interface DeepSeekOcrDeps {
  http: DeepSeekHttpLike;
  readFile(path: string): Promise<Uint8Array>;
  getPageCount?(id: number): Promise<number | undefined>;
  getConfig(): OcrConfig;
  log: OcrLog;
  /** Injectable for tests; defaults to a crypto-random boundary. */
  randomBoundary?: () => string;
}

// https://api-docs.deepseek.com/guides/ocr/
const MAX_BYTES = 100 * 1024 * 1024;
const MAX_PAGES = 1000;

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

export function defaultRandomBoundary(): string {
  const bytes = new Uint8Array(16);
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return (
    "zmpocr" +
    Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")
  );
}

/** Basename of a path with either separator, used for the upload filename. */
export function baseName(filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/");
  const name = normalized.substring(normalized.lastIndexOf("/") + 1);
  return name || "document.pdf";
}

/**
 * Assemble a multipart/form-data body:
 *   --boundary\r\nContent-Disposition: form-data; name="purpose"\r\n\r\nvalue\r\n
 *   --boundary\r\nContent-Disposition: form-data; name="file"; filename="x.pdf"\r\n
 *   Content-Type: application/pdf\r\n\r\n<bytes>\r\n--boundary--\r\n
 */
export function buildMultipartBody(
  fields: Record<string, string>,
  file: {
    fieldName: string;
    filename: string;
    contentType: string;
    data: Uint8Array;
  },
  boundary: string,
): Uint8Array {
  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [];
  for (const [name, value] of Object.entries(fields)) {
    parts.push(
      encoder.encode(
        `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`,
      ),
    );
  }
  parts.push(
    encoder.encode(
      `--${boundary}\r\nContent-Disposition: form-data; name="${file.fieldName}"; filename="${file.filename}"\r\nContent-Type: ${file.contentType}\r\n\r\n`,
    ),
    file.data,
    encoder.encode(`\r\n--${boundary}--\r\n`),
  );
  return concatBytes(parts);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function parseDeepSeekOcrResult(json: unknown): {
  text: string;
  pages: number;
  warnings: string[];
  usage?: OcrResult["usage"];
  nonEmptyPages: number;
} {
  const body = isRecord(json)
    ? (json as unknown as DeepSeekOcrResponse)
    : undefined;
  const pages = Array.isArray(body?.pages) ? body!.pages! : null;
  if (!pages) {
    throw new OcrError(
      "invalid_response",
      "DeepSeek OCR response has no pages array",
    );
  }
  const sorted = [...pages].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  const warnings: string[] = [];
  const texts: string[] = [];
  let nonEmptyPages = 0;
  sorted.forEach((page, position) => {
    const text = typeof page.text === "string" ? page.text : "";
    if (text.trim()) nonEmptyPages++;
    texts.push(text);
    if (page.finish_reason && page.finish_reason !== "stop") {
      warnings.push(
        `DeepSeek OCR page ${page.index ?? position} output may be truncated (finish_reason=${page.finish_reason})`,
      );
    }
  });
  if (
    typeof body!.page_count === "number" &&
    body!.page_count !== sorted.length
  ) {
    warnings.push(
      `DeepSeek OCR reported ${body!.page_count} pages but returned ${sorted.length}`,
    );
  }
  const usage = body!.usage;
  return {
    text: texts.join("\n\n"),
    pages: sorted.length,
    warnings,
    usage: usage
      ? {
          pages: sorted.length,
          inputTokens: usage.input_tokens,
          outputTokens: usage.output_tokens,
        }
      : undefined,
    nonEmptyPages,
  };
}

function readErrorBody(error: unknown): { status?: number; body: unknown } {
  if (!error) return { body: undefined };
  const xhr = (error as { xmlhttp?: XMLHttpRequest }).xmlhttp;
  const status = xhr?.status ?? (error as { status?: number }).status;
  let body: unknown = (error as { response?: unknown }).response;
  if (body === undefined && xhr) {
    try {
      body = xhr.response;
    } catch {
      body = undefined;
    }
  }
  if (body === undefined) {
    const text =
      (error as { responseText?: string }).responseText ?? xhr?.responseText;
    if (typeof text === "string" && text) {
      try {
        body = JSON.parse(text);
      } catch {
        body = text;
      }
    }
  }
  return {
    status: typeof status === "number" && status > 0 ? status : undefined,
    body,
  };
}

export function errorBodyMessage(body: unknown): string | undefined {
  if (
    isRecord(body) &&
    isRecord(body.error) &&
    typeof body.error.message === "string"
  ) {
    return body.error.message;
  }
  if (typeof body === "string" && body.trim()) return body.trim().slice(0, 300);
  return undefined;
}

/** Classify a failed HTTP call into a typed OcrError. */
export function mapDeepSeekOcrFailure(
  status: number | undefined,
  body: unknown,
  fallbackMessage: string,
): OcrError {
  const message = errorBodyMessage(body) ?? fallbackMessage;
  const apiType =
    isRecord(body) && isRecord(body.error)
      ? String(body.error.type ?? body.error.code ?? "")
      : "";
  const looksLikeTimeout = /timeout|timed out|gateway_timeout/i.test(
    `${apiType} ${fallbackMessage}`,
  );
  if (looksLikeTimeout) {
    return new OcrError(
      "timeout",
      `DeepSeek OCR timed out: ${message}`,
      status,
    );
  }
  switch (status) {
    case 401:
    case 403:
      return new OcrError(
        "http_error",
        `DeepSeek OCR authentication failed (HTTP ${status}): check the API key`,
        status,
      );
    case 404:
      return new OcrError(
        "http_error",
        `DeepSeek OCR endpoint not found (HTTP 404): check the OCR endpoint`,
        status,
      );
    case 413:
      return new OcrError(
        "file_too_large",
        `DeepSeek OCR rejected the file as too large (HTTP 413)`,
        status,
      );
    case 429:
      return new OcrError(
        "http_error",
        `DeepSeek OCR rate limited (HTTP 429): try again later`,
        status,
      );
    default:
      if (status !== undefined && status >= 500) {
        return new OcrError(
          "api_error",
          `DeepSeek OCR server error (HTTP ${status}): ${message}`,
          status,
        );
      }
      return new OcrError(
        status === undefined ? "api_error" : "http_error",
        `DeepSeek OCR request failed${status ? ` (HTTP ${status})` : ""}: ${message}`,
        status,
      );
  }
}

export class DeepSeekOcrProvider implements OcrProvider {
  readonly id = "deepseek" as const;
  private readonly deps: DeepSeekOcrDeps;

  constructor(deps: DeepSeekOcrDeps) {
    this.deps = deps;
  }

  async recognize(request: OcrRequest): Promise<OcrResult> {
    const cfg = this.deps.getConfig();
    if (!cfg.deepseek.apiKey) {
      throw new OcrError(
        "not_configured",
        "DeepSeek OCR is selected but no API key is configured",
      );
    }

    const maxBytes = Math.min(cfg.maxFileSizeBytes, MAX_BYTES);
    if (request.fileSize > maxBytes) {
      throw new OcrError("file_too_large", "PDF exceeds the DeepSeek OCR size limit");
    }
    if (request.attachmentID && this.deps.getPageCount) {
      // Unindexed scans may have no page metadata. The API checks those.
      const pages = await this.deps.getPageCount(request.attachmentID).catch(() => undefined);
      if (pages && pages > MAX_PAGES) {
        throw new OcrError("file_too_large", "PDF exceeds the DeepSeek OCR limit of 1000 pages");
      }
    }

    let fileBytes: Uint8Array;
    try {
      fileBytes = await this.deps.readFile(request.filePath);
    } catch (error) {
      throw new OcrError(
        "file_unreadable",
        `DeepSeek OCR could not read ${request.filePath}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    if (fileBytes.byteLength > maxBytes) {
      throw new OcrError("file_too_large", "PDF exceeds the DeepSeek OCR size limit");
    }
    const boundary = (this.deps.randomBoundary ?? defaultRandomBoundary)();
    const body = buildMultipartBody(
      { purpose: cfg.deepseek.purpose },
      {
        fieldName: "file",
        filename: baseName(request.filePath).replace(/["\r\n]/g, "_"),
        contentType: "application/pdf",
        data: fileBytes,
      },
      boundary,
    );

    // The API key only ever appears in the Authorization header; it is never logged.
    const headers: Record<string, string> = {
      Authorization: `Bearer ${cfg.deepseek.apiKey}`,
      "Content-Type": `multipart/form-data; boundary=${boundary}`,
    };

    this.deps.log(
      `[OcrService] DeepSeek OCR request: bytes=${fileBytes.length}`,
    );

    let response: { status: number; response: unknown; responseText?: string };
    try {
      response = await this.deps.http.request(cfg.deepseek.endpoint, {
        headers,
        body,
        responseType: "json",
        timeout: cfg.timeoutMs,
      });
    } catch (error) {
      const { status, body: errorBody } = readErrorBody(error);
      const fallback =
        error instanceof Error
          ? error.message
          : String(error ?? "request failed");
      const failure = mapDeepSeekOcrFailure(status, errorBody, fallback);
      // A proxy may echo request details. The message reaches logs and MCP.
      failure.message = failure.message.split(cfg.deepseek.apiKey).join("[redacted]");
      throw failure;
    }

    const parsed = parseDeepSeekOcrResult(response.response);
    if (parsed.nonEmptyPages === 0) {
      throw new OcrError(
        "no_text",
        `DeepSeek OCR returned no text for ${parsed.pages} page(s)`,
      );
    }

    this.deps.log(
      `[OcrService] DeepSeek OCR done: pages=${parsed.pages}, nonEmpty=${parsed.nonEmptyPages}, chars=${parsed.text.length}`,
    );

    return {
      text: parsed.text,
      provider: this.id,
      pages: parsed.pages,
      warnings: parsed.warnings,
      usage: parsed.usage,
    };
  }
}
