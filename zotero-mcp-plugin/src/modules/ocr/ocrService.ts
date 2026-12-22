/**
 * OCR orchestration (#136): preference gate, provider selection, size
 * limits and the per-attachment cache. Providers, cache and file stat are
 * injected so the flow is testable without network or processes.
 */

import type { OcrConfig } from "./ocrConfig";
import {
  OcrError,
  type OcrLike,
  type OcrLog,
  type OcrProvider,
  type OcrProviderId,
  type OcrRequest,
  type OcrResult,
} from "./types";
import { OCR_CACHE_VERSION, type OcrCache } from "./ocrCache";

export interface OcrFileStat {
  size: number;
  lastModified: number;
}

export interface OcrServiceDeps {
  getConfig(): OcrConfig;
  getProvider(id: OcrProviderId): OcrProvider | null;
  cache: OcrCache;
  statFile(path: string): Promise<OcrFileStat>;
  log: OcrLog;
  now?: () => number;
}

export function providerVariant(cfg: OcrConfig): string {
  return cfg.provider === "ocrmypdf"
    ? `ocrmypdf:${cfg.ocrmypdf.languages}`
    : `deepseek:${cfg.deepseek.endpoint}:${cfg.deepseek.purpose}`;
}

export class OcrService implements OcrLike {
  private readonly deps: OcrServiceDeps;
  private readonly pending = new Map<string, Promise<OcrResult>>();

  constructor(deps: OcrServiceDeps) {
    this.deps = deps;
  }

  isEnabled(): boolean {
    return this.deps.getConfig().enabled;
  }

  async recognize(attachment: any, filePath: string): Promise<OcrResult> {
    const cfg = this.deps.getConfig();
    if (!cfg.enabled) {
      throw new OcrError("disabled", "OCR is disabled");
    }
    if (!filePath) {
      throw new OcrError(
        "not_configured",
        "OCR needs a readable PDF file path",
      );
    }

    let stat: OcrFileStat;
    try {
      stat = await this.deps.statFile(filePath);
    } catch (error) {
      throw new OcrError(
        "file_unreadable",
        `OCR could not stat ${filePath}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (stat.size > cfg.maxFileSizeBytes) {
      throw new OcrError(
        "file_too_large",
        `PDF is ${Math.round(stat.size / 1048576)} MB, above the OCR limit of ${Math.round(cfg.maxFileSizeBytes / 1048576)} MB`,
      );
    }

    const attachmentKey: string = attachment?.key ?? "attachment";
    const attachmentModified: string = attachment?.dateModified ?? "";
    const key = this.deps.cache.keyFor({
      attachmentKey,
      fileSize: stat.size,
      fileModified: stat.lastModified,
      attachmentModified,
      provider: cfg.provider,
      variant: `${attachment?.libraryID ?? ""}:${providerVariant(cfg)}`,
    });

    // Indexing and get_content can reach the same scan concurrently. Share
    // the cache lookup and provider call so a paid request is only sent once.
    const pending = this.pending.get(key);
    if (pending) return pending;
    const task = this.recognizeOnce(key, cfg.provider, {
      attachmentKey,
      attachmentID: attachment?.id,
      filePath,
      fileSize: stat.size,
      fileModified: stat.lastModified,
      attachmentModified,
    });
    this.pending.set(key, task);
    try {
      return await task;
    } finally {
      this.pending.delete(key);
    }
  }

  private async recognizeOnce(
    key: string,
    providerID: OcrProviderId,
    request: OcrRequest,
  ): Promise<OcrResult> {
    const { attachmentKey, attachmentModified, fileSize, fileModified } = request;
    const cached = await this.deps.cache.get(key);
    if (cached && cached.text.trim()) {
      this.deps.log(
        `[OcrService] cache hit for ${attachmentKey} (${cached.provider}, ${cached.pages} pages)`,
      );
      return {
        text: cached.text,
        provider: cached.provider,
        pages: cached.pages,
        warnings: cached.warnings ?? [],
        usage: cached.usage,
        fromCache: true,
      };
    }

    const provider = this.deps.getProvider(providerID);
    if (!provider) {
      throw new OcrError(
        "not_configured",
        `OCR provider "${providerID}" is not available`,
      );
    }

    const result = await provider.recognize(request);
    if (!result.text || !result.text.trim()) {
      throw new OcrError("no_text", `${provider.id} OCR returned no text`);
    }

    try {
      await this.deps.cache.set(key, {
        ...result,
        fromCache: undefined,
        version: OCR_CACHE_VERSION,
        attachmentKey,
        fileSize,
        fileModified,
        attachmentModified,
        createdAt: (this.deps.now ?? Date.now)(),
      });
    } catch (error) {
      this.deps.log(
        `[OcrService] could not persist OCR cache for ${attachmentKey}: ${error instanceof Error ? error.message : String(error)}`,
        "warn",
      );
    }

    return result;
  }

  async clearCache(): Promise<void> {
    await this.deps.cache.clear();
  }
}
