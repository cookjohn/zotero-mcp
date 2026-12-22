import { expect } from "chai";
import {
  MemoryOcrCacheStorage,
  StorageOcrCache,
  computeOcrCacheKey,
  fnv1a,
  isOcrCacheEntry,
  type OcrCacheEntry,
} from "../src/modules/ocr/ocrCache.ts";
import { providerVariant } from "../src/modules/ocr/ocrService.ts";
import type { OcrConfig } from "../src/modules/ocr/ocrConfig.ts";

function config(overrides: Partial<OcrConfig> = {}): OcrConfig {
  return {
    enabled: true,
    provider: "deepseek",
    timeoutMs: 300_000,
    maxFileSizeBytes: 10 * 1024 * 1024,
    deepseek: {
      apiKey: "sk",
      endpoint: "https://api.deepseek.com/v1/tools/ocr",
      purpose: "text_recognition",
    },
    ocrmypdf: { executable: "", languages: "eng" },
    ...overrides,
  };
}

describe("OcrCache", function () {
  it("produces a stable key that changes with file, attachment or provider settings", function () {
    const base = {
      attachmentKey: "SCAN0001",
      fileSize: 10,
      fileModified: 1,
      attachmentModified: "",
      provider: "deepseek" as const,
      variant: "v",
    };
    const key = computeOcrCacheKey(base);
    expect(key).to.equal(computeOcrCacheKey({ ...base }));
    expect(key).to.match(/^SCAN0001-[0-9a-f]{8}$/);
    expect(computeOcrCacheKey({ ...base, fileSize: 11 })).not.to.equal(key);
    expect(computeOcrCacheKey({ ...base, fileModified: 2 })).not.to.equal(key);
    expect(
      computeOcrCacheKey({ ...base, attachmentModified: "x" }),
    ).not.to.equal(key);
    expect(computeOcrCacheKey({ ...base, provider: "ocrmypdf" })).not.to.equal(
      key,
    );
    expect(computeOcrCacheKey({ ...base, variant: "w" })).not.to.equal(key);
    expect(
      computeOcrCacheKey({ ...base, attachmentKey: "SCAN/0002" }),
    ).to.match(/^SCAN_0002-/);
    expect(fnv1a("")).to.equal("811c9dc5");
  });

  it("round-trips entries through storage and ignores corrupt values", async function () {
    const storage = new MemoryOcrCacheStorage();
    const cache = new StorageOcrCache(storage);
    const entry: OcrCacheEntry = {
      version: 1,
      text: "hello",
      provider: "ocrmypdf",
      pages: 1,
      warnings: [],
      attachmentKey: "A",
      fileSize: 1,
      fileModified: 1,
      attachmentModified: "",
      createdAt: 1,
    };
    await cache.set("k", entry);
    expect(await cache.get("k")).to.deep.equal(entry);

    storage.files.set("bad", "{not json");
    expect(await cache.get("bad")).to.equal(null);
    storage.files.set("old", JSON.stringify({ ...entry, version: 0 }));
    expect(await cache.get("old")).to.equal(null);
    expect(isOcrCacheEntry({ version: 1, text: 1 })).to.equal(false);

    await cache.clear();
    expect(await cache.get("k")).to.equal(null);
    expect(storage.files.size).to.equal(0);
  });

  it("uses the provider settings as the cache variant", function () {
    expect(providerVariant(config())).to.equal(
      "deepseek:https://api.deepseek.com/v1/tools/ocr:text_recognition",
    );
    expect(
      providerVariant(
        config({
          provider: "ocrmypdf",
          ocrmypdf: { executable: "", languages: "eng+chi_sim" },
        }),
      ),
    ).to.equal("ocrmypdf:eng+chi_sim");
  });
});
