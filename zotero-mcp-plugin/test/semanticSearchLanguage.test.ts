import { expect } from "chai";
import { SemanticSearchService } from "../src/modules/semantic/semanticSearchService.ts";

const STUBBED = ["ztoolkit", "Zotero"] as const;

describe("SemanticSearchService language filter", function () {
  let saved: Array<PropertyDescriptor | undefined> = [];

  beforeEach(function () {
    saved = STUBBED.map((name) =>
      Object.getOwnPropertyDescriptor(globalThis, name),
    );
    const globals = globalThis as Record<string, unknown>;
    globals.ztoolkit = { log: () => undefined };
    globals.Zotero = {
      Prefs: {
        get: () => undefined,
        set: () => undefined,
        clear: () => undefined,
      },
    };
  });

  afterEach(function () {
    STUBBED.forEach((name, i) => {
      const descriptor = saved[i];
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete (globalThis as Record<string, unknown>)[name];
    });
  });

  /** Runs a search with a query detected as Chinese and returns the store's filter. */
  async function languageSentToStore(language?: "zh" | "en" | "all") {
    const service = new SemanticSearchService() as any;
    let sent: unknown;
    service.initialize = async () => undefined;
    service.embeddingService = {
      embed: async () => ({
        embedding: new Float32Array([1, 0]),
        language: "zh",
        dimensions: 2,
      }),
    };
    service.vectorStore = {
      search: async (_vector: Float32Array, options: any) => {
        sent = options.language;
        return [];
      },
    };
    await service.search("个案研究的代表性", language ? { language } : {});
    return sent;
  }

  it("searches every language by default", async function () {
    expect(await languageSentToStore()).to.equal("all");
  });

  it("does not narrow an explicit 'all' to the query language", async function () {
    expect(await languageSentToStore("all")).to.equal("all");
  });

  it("keeps an explicit language filter", async function () {
    expect(await languageSentToStore("en")).to.equal("en");
  });
});
