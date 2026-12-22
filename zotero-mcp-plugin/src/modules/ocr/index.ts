/**
 * Optional OCR for image-only PDFs (#136). Default off; see types.ts.
 *
 * Runtime wiring lives here so the providers and the service stay free of
 * Gecko imports. Everything is created lazily on first use.
 */

import {
  DeepSeekOcrProvider,
  type DeepSeekHttpLike,
} from "./deepseekOcrProvider";
import { createFileOcrCache, type OcrCache } from "./ocrCache";
import { loadOcrConfig, type OcrConfig } from "./ocrConfig";
import { createGeckoProcessRunner, OcrMyPdfProvider } from "./ocrmypdfProvider";
import { OcrService } from "./ocrService";
import type { OcrLog, OcrProvider, OcrProviderId } from "./types";

declare const Zotero: any;
declare const IOUtils: any;
declare const PathUtils: any;
declare const ztoolkit: ZToolkit;

export type {
  OcrProviderId,
  OcrRequest,
  OcrResult,
  OcrUsage,
  OcrLike,
} from "./types";
export type { OcrConfig } from "./ocrConfig";
export { OcrError, isOcrLike } from "./types";
export { loadOcrConfig, OCR_PREFS, OCR_DEFAULTS } from "./ocrConfig";
export { OcrService } from "./ocrService";
export { DeepSeekOcrProvider } from "./deepseekOcrProvider";
export { OcrMyPdfProvider } from "./ocrmypdfProvider";
export { createFileOcrCache, StorageOcrCache } from "./ocrCache";

const PREFS_PREFIX = "extensions.zotero.zotero-mcp-plugin";
const OCR_TEMP_DIR_NAME = "zotero-mcp-ocr";

const defaultLog: OcrLog = (message, level = "info") => {
  ztoolkit.log(message, level);
};

function getOcrConfigFromPrefs(): OcrConfig {
  return loadOcrConfig(
    (fullKey) => Zotero.Prefs.get(fullKey, true),
    PREFS_PREFIX,
  );
}

/** Adapter over Zotero.HTTP.request, which rejects with `error.xmlhttp` on non-2xx. */
const zoteroHttp: DeepSeekHttpLike = {
  async request(url, options) {
    const xhr = await Zotero.HTTP.request("POST", url, options);
    return { status: xhr.status, response: xhr.response };
  },
};

async function makeTempDir(): Promise<string> {
  const dir = PathUtils.join(PathUtils.tempDir, OCR_TEMP_DIR_NAME);
  await IOUtils.makeDirectory(dir, { ignoreExisting: true });
  return dir;
}

export function createDefaultOcrService(
  overrides: Partial<{
    getConfig: () => OcrConfig;
    cache: OcrCache;
    log: OcrLog;
  }> = {},
): OcrService {
  const getConfig = overrides.getConfig ?? getOcrConfigFromPrefs;
  const log = overrides.log ?? defaultLog;
  const providers: Record<OcrProviderId, OcrProvider> = {
    deepseek: new DeepSeekOcrProvider({
      http: zoteroHttp,
      readFile: (path) => IOUtils.read(path),
      async getPageCount(id) {
        const pages = await Zotero.Fulltext?.getPages?.(id);
        return pages?.totalPages ?? pages?.total;
      },
      getConfig,
      log,
    }),
    ocrmypdf: new OcrMyPdfProvider({
      runProcess: createGeckoProcessRunner(),
      fileExists: (path) => IOUtils.exists(path),
      readTextFile: (path) => IOUtils.readUTF8(path),
      removeFile: (path) => IOUtils.remove(path, { ignoreAbsent: true }),
      makeTempDir,
      getConfig,
      log,
    }),
  };
  return new OcrService({
    getConfig,
    getProvider: (id) => providers[id] ?? null,
    cache: overrides.cache ?? createFileOcrCache(),
    statFile: async (path) => {
      const stat = await IOUtils.stat(path);
      return { size: stat.size, lastModified: stat.lastModified };
    },
    log,
  });
}

let ocrServiceInstance: OcrService | null = null;

export function getOcrService(): OcrService {
  if (!ocrServiceInstance) {
    ocrServiceInstance = createDefaultOcrService();
  }
  return ocrServiceInstance;
}

export function resetOcrService(): void {
  ocrServiceInstance = null;
}
