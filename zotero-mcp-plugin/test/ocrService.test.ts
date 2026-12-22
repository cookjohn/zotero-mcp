import { expect } from "chai";

/** Plain-chai replacement for chai-as-promised's rejectedWith. */
async function reject(promise: Promise<unknown>): Promise<any> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("expected the promise to reject");
}
import {
  MemoryOcrCacheStorage,
  StorageOcrCache,
  type OcrCache,
} from "../src/modules/ocr/ocrCache.ts";
import {
  OcrService,
  providerVariant,
  type OcrFileStat,
} from "../src/modules/ocr/ocrService.ts";
import type { OcrConfig } from "../src/modules/ocr/ocrConfig.ts";
import {
  OcrError,
  type OcrProvider,
  type OcrRequest,
  type OcrResult,
} from "../src/modules/ocr/types.ts";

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

function fakeProvider(result: Partial<OcrResult> | Error) {
  const calls: OcrRequest[] = [];
  const provider: OcrProvider = {
    id: "deepseek",
    async recognize(request) {
      calls.push(request);
      if (result instanceof Error) throw result;
      return {
        text: "recognized page",
        provider: "deepseek",
        pages: 1,
        warnings: [],
        ...result,
      };
    },
  };
  return { provider, calls };
}

function setup(
  options: {
    cfg?: OcrConfig;
    provider?: ReturnType<typeof fakeProvider>;
    stat?: OcrFileStat;
    cache?: OcrCache;
  } = {},
) {
  const provider = options.provider ?? fakeProvider({});
  const cache =
    options.cache ?? new StorageOcrCache(new MemoryOcrCacheStorage());
  const service = new OcrService({
    getConfig: () => options.cfg ?? config(),
    getProvider: () => provider.provider,
    cache,
    statFile: async () =>
      options.stat ?? { size: 1000, lastModified: 1700000000000 },
    log: () => undefined,
    now: () => 1,
  });
  return { service, provider, cache };
}

const attachment = { key: "SCAN0001", dateModified: "2026-12-01 00:00:00" };

describe("OcrService", function () {
  it("does nothing when OCR is disabled", async function () {
    const { service, provider } = setup({ cfg: config({ enabled: false }) });
    {
      const failure = await reject(service.recognize(attachment, "/p.pdf"));
      expect(failure).to.be.instanceOf(OcrError);
      expect(failure.message).to.match(/disabled/);
    }
    expect(provider.calls).to.have.length(0);
    expect(service.isEnabled()).to.equal(false);
  });

  it("requires a file path and a readable file", async function () {
    const { service } = setup();
    {
      const failure = await reject(service.recognize(attachment, ""));
      expect(failure).to.be.instanceOf(OcrError);
      expect(failure.message).to.match(/file path/);
    }
    const broken = setup({});
    broken.service["deps"].statFile = async () => {
      throw new Error("ENOENT");
    };
    {
      const failure = await reject(
        broken.service.recognize(attachment, "/missing.pdf"),
      );
      expect(failure).to.be.instanceOf(OcrError);
      expect(failure.message).to.match(/ENOENT/);
    }
  });

  it("skips files above the configured size without calling the provider", async function () {
    const { service, provider } = setup({
      stat: { size: 11 * 1024 * 1024, lastModified: 1 },
    });
    const failure = await service
      .recognize(attachment, "/big.pdf")
      .catch((e) => e);
    expect(failure).to.be.instanceOf(OcrError);
    expect(failure.code).to.equal("file_too_large");
    expect(provider.calls).to.have.length(0);
  });

  it("calls the provider once and serves repeated requests from the cache", async function () {
    const { service, provider } = setup();
    const first = await service.recognize(attachment, "/p.pdf");
    expect(first.fromCache).to.equal(undefined);
    expect(provider.calls).to.have.length(1);
    expect(provider.calls[0]).to.include({
      attachmentKey: "SCAN0001",
      fileSize: 1000,
    });

    const second = await service.recognize(attachment, "/p.pdf");
    expect(second.fromCache).to.equal(true);
    expect(second.text).to.equal("recognized page");
    expect(provider.calls).to.have.length(1);
  });

  it("shares concurrent reads within one library and separates identical keys across libraries", async function () {
    const { service, provider } = setup();
    const scan = { ...attachment, libraryID: 1 };
    await Promise.all([service.recognize(scan, "/p.pdf"), service.recognize(scan, "/p.pdf")]);
    expect(provider.calls).to.have.length(1);
    await service.recognize({ ...scan, libraryID: 2 }, "/other.pdf");
    expect(provider.calls).to.have.length(2);
  });

  it("re-runs OCR when the file or provider settings change", async function () {
    const { service, provider, cache } = setup();
    await service.recognize(attachment, "/p.pdf");
    const { service: resized } = setup({
      provider,
      cache,
      stat: { size: 2000, lastModified: 1700000000000 },
    });
    await resized.recognize(attachment, "/p.pdf");
    const { service: relanged } = setup({
      provider,
      cache,
      cfg: config({ provider: "ocrmypdf", ocrmypdf: { executable: "", languages: "chi_sim" } }),
    });
    await relanged.recognize(attachment, "/p.pdf");
    expect(provider.calls).to.have.length(3);
  });

  it("surfaces provider failures and never caches them", async function () {
    const failing = fakeProvider(new OcrError("timeout", "slow"));
    const { service } = setup({ provider: failing });
    {
      const failure = await reject(service.recognize(attachment, "/p.pdf"));
      expect(failure).to.be.instanceOf(OcrError);
      expect(failure.message).to.match(/slow/);
    }
    const provider = fakeProvider({});
    service["deps"].getProvider = () => provider.provider;
    const result = await service.recognize(attachment, "/p.pdf");
    expect(result.fromCache).to.equal(undefined);
    expect(provider.calls).to.have.length(1);
  });

  it("rejects an empty provider result as no_text", async function () {
    const { service } = setup({ provider: fakeProvider({ text: "   " }) });
    {
      const failure = await reject(service.recognize(attachment, "/p.pdf"));
      expect(failure).to.be.instanceOf(OcrError);
      expect(failure.message).to.match(/no text/);
    }
  });

  it("clears the cache on request", async function () {
    const { service, provider } = setup();
    await service.recognize(attachment, "/p.pdf");
    await service.clearCache();
    const again = await service.recognize(attachment, "/p.pdf");
    expect(again.fromCache).to.equal(undefined);
    expect(provider.calls).to.have.length(2);
  });
});
