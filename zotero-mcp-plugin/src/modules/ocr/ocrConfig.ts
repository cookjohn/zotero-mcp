/**
 * Preference keys and parsing for the optional OCR feature (#136).
 * Pure: the preference getter is injected so this stays testable in Node.
 *
 * Fail-closed: anything other than an explicit `true` for `ocr.enabled`
 * means disabled, so an unset/undefined pref can never turn OCR on.
 */

import type { OcrProviderId } from "./types";

export const OCR_PREFS = {
  enabled: "ocr.enabled",
  provider: "ocr.provider",
  timeoutSeconds: "ocr.timeoutSeconds",
  maxFileSizeMB: "ocr.maxFileSizeMB",
  deepseekApiKey: "ocr.deepseek.apiKey",
  deepseekEndpoint: "ocr.deepseek.endpoint",
  deepseekPurpose: "ocr.deepseek.purpose",
  ocrmypdfExecutable: "ocr.ocrmypdf.executable",
  ocrmypdfLanguages: "ocr.ocrmypdf.languages",
} as const;

export const OCR_DEFAULTS = {
  provider: "deepseek" as OcrProviderId,
  timeoutSeconds: 300,
  maxFileSizeMB: 100,
  deepseekEndpoint: "https://api.deepseek.com/v1/tools/ocr",
  deepseekPurpose: "text_recognition",
  ocrmypdfExecutable: "",
  ocrmypdfLanguages: "eng",
};

export const OCR_TIMEOUT_MIN_SECONDS = 30;
export const OCR_TIMEOUT_MAX_SECONDS = 3600;
export const OCR_MAX_FILE_SIZE_LIMIT_MB = 2048;

export const OCR_PROVIDERS: readonly OcrProviderId[] = ["deepseek", "ocrmypdf"];

export interface OcrConfig {
  enabled: boolean;
  provider: OcrProviderId;
  timeoutMs: number;
  maxFileSizeBytes: number;
  deepseek: {
    apiKey: string;
    endpoint: string;
    purpose: string;
  };
  ocrmypdf: {
    executable: string;
    languages: string;
  };
}

export type PrefReader = (fullKey: string) => unknown;

function asString(value: unknown, fallback: string): string {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function asBoundedInt(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
): number {
  const n =
    typeof value === "number" ? value : parseInt(String(value ?? ""), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

export function isOcrProviderId(value: unknown): value is OcrProviderId {
  return (
    typeof value === "string" &&
    (OCR_PROVIDERS as readonly string[]).includes(value)
  );
}

/**
 * Build an OcrConfig from preference values.
 * @param getPref returns the raw value of `<prefix>.<key>`
 * @param prefix plugin preference prefix
 */
export function loadOcrConfig(
  getPref: PrefReader,
  prefix = "extensions.zotero.zotero-mcp-plugin",
): OcrConfig {
  const read = (key: string) => getPref(`${prefix}.${key}`);

  const providerRaw = read(OCR_PREFS.provider);
  const provider: OcrProviderId = isOcrProviderId(providerRaw)
    ? providerRaw
    : OCR_DEFAULTS.provider;

  const timeoutSeconds = asBoundedInt(
    read(OCR_PREFS.timeoutSeconds),
    OCR_DEFAULTS.timeoutSeconds,
    OCR_TIMEOUT_MIN_SECONDS,
    OCR_TIMEOUT_MAX_SECONDS,
  );
  const maxFileSizeMB = asBoundedInt(
    read(OCR_PREFS.maxFileSizeMB),
    OCR_DEFAULTS.maxFileSizeMB,
    1,
    OCR_MAX_FILE_SIZE_LIMIT_MB,
  );

  return {
    // A stale provider name must never switch local OCR to a cloud upload.
    enabled: read(OCR_PREFS.enabled) === true &&
      (providerRaw === undefined || isOcrProviderId(providerRaw)),
    provider,
    timeoutMs: timeoutSeconds * 1000,
    maxFileSizeBytes: maxFileSizeMB * 1024 * 1024,
    deepseek: {
      apiKey: asString(read(OCR_PREFS.deepseekApiKey), ""),
      endpoint: asString(
        read(OCR_PREFS.deepseekEndpoint),
        OCR_DEFAULTS.deepseekEndpoint,
      ),
      purpose: asString(
        read(OCR_PREFS.deepseekPurpose),
        OCR_DEFAULTS.deepseekPurpose,
      ),
    },
    ocrmypdf: {
      executable: asString(
        read(OCR_PREFS.ocrmypdfExecutable),
        OCR_DEFAULTS.ocrmypdfExecutable,
      ),
      languages: asString(
        read(OCR_PREFS.ocrmypdfLanguages),
        OCR_DEFAULTS.ocrmypdfLanguages,
      ),
    },
  };
}

/** Validate the language list passed to OCRmyPDF's `-l`: letters, digits, `_` and `+`. */
export function isValidOcrLanguageList(languages: string): boolean {
  return /^[A-Za-z0-9_]+(?:\+[A-Za-z0-9_]+)*$/.test(languages);
}
