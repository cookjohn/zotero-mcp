import { expect } from "chai";
import {
  buildRerankDocument,
  getRerankEndpoint,
  loadRerankConfig,
  RERANK_PREFS,
  rerankResults,
  resolveRerankApiKey,
  type RerankConfig,
} from "../src/modules/semantic/rerank.ts";
import {
  SemanticSearchService,
  type SemanticSearchResult,
} from "../src/modules/semantic/semanticSearchService.ts";

const PREFIX = "extensions.zotero.zotero-mcp-plugin";
const STUBBED = ["ztoolkit", "Zotero"] as const;

const CONFIG: RerankConfig = {
  enabled: true,
  apiBase: "https://rerank.example/v1",
  apiKey: "test-key",
  model: "test-reranker",
  candidates: 30,
  timeoutMs: 30000,
};

function item(itemKey: string, score: number): SemanticSearchResult {
  return {
    itemKey,
    title: `Title ${itemKey}`,
    score,
    matchedChunks: [{ chunkId: 0, text: `Text ${itemKey}`, score }],
  };
}

describe("semantic search reranking", function () {
  let saved: Array<PropertyDescriptor | undefined> = [];
  let prefs: Record<string, unknown>;
  let requests: Array<{ url: string; options: any; body: any }>;
  let respond: (body: any) => { status: number; response: unknown };

  /** Scores documents so that the last candidate becomes the first result. */
  const reverseOrder = (body: any) => ({
    status: 200,
    response: {
      results: body.documents.map((_: string, index: number) => ({
        index,
        relevance_score: (index + 1) / body.documents.length,
      })),
    },
  });

  beforeEach(function () {
    saved = STUBBED.map((name) =>
      Object.getOwnPropertyDescriptor(globalThis, name),
    );
    prefs = {};
    requests = [];
    respond = reverseOrder;
    const globals = globalThis as Record<string, unknown>;
    globals.ztoolkit = { log: () => undefined };
    globals.Zotero = {
      Prefs: { get: (key: string) => prefs[key] },
      HTTP: {
        request: async (_method: string, url: string, options: any) => {
          const body = JSON.parse(options.body);
          requests.push({ url, options, body });
          return respond(body);
        },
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

  describe("configuration", function () {
    it("is disabled unless explicitly true", function () {
      expect(loadRerankConfig(() => undefined).enabled).to.equal(false);
      expect(loadRerankConfig(() => "true").enabled).to.equal(false);
    });

    it("applies defaults and bounds", function () {
      const defaults = loadRerankConfig(() => undefined);
      expect(defaults.candidates).to.equal(30);
      expect(defaults.timeoutMs).to.equal(30000);
      prefs[RERANK_PREFS.candidates] = 5000;
      prefs[RERANK_PREFS.timeoutSeconds] = 1;
      const bounded = loadRerankConfig((key) => prefs[key]);
      expect(bounded.candidates).to.equal(100);
      expect(bounded.timeoutMs).to.equal(5000);
    });

    it("accepts a base URL with or without /rerank", function () {
      expect(getRerankEndpoint("https://a.example/v1/")).to.equal(
        "https://a.example/v1/rerank",
      );
      expect(getRerankEndpoint("https://a.example/v1/rerank")).to.equal(
        "https://a.example/v1/rerank",
      );
    });

    it("reuses the embedding key only for the same origin", function () {
      prefs[`${PREFIX}.embedding.apiBase`] = "https://api.example/v1";
      prefs[`${PREFIX}.embedding.apiKey`] = "embedding-key";
      const get = (key: string) => prefs[key];
      const resolve = (base: string, key = "") =>
        resolveRerankApiKey(get, base, key);
      expect(resolve("https://api.example/v2")).to.equal("embedding-key");
      expect(resolve("https://api.example/v2", "own")).to.equal("own");
      expect(resolve("https://other.example/v1")).to.equal("");
      expect(resolve("http://api.example/v1")).to.equal("");
      expect(resolve("https://api.example:8443/v1")).to.equal("");
      expect(resolve("")).to.equal("");
    });
  });

  describe("rerankResults", function () {
    it("orders by relevance and keeps the vector score", async function () {
      const { results, info } = await rerankResults(
        "query",
        [item("A", 0.9), item("B", 0.8)],
        CONFIG,
      );
      expect(results.map((r) => r.itemKey)).to.deep.equal(["B", "A"]);
      expect(results[0]).to.include({ score: 1, vectorScore: 0.8 });
      expect(info).to.include({
        applied: true,
        model: "test-reranker",
        candidates: 2,
      });
      expect(requests[0].url).to.equal("https://rerank.example/v1/rerank");
      expect(requests[0].options.headers.Authorization).to.equal(
        "Bearer test-key",
      );
      expect(requests[0].body.documents[0]).to.equal("Title A\nText A");
    });

    const failures: Array<[string, () => any, RegExp]> = [
      ["an HTTP error", () => ({ status: 401, response: {} }), /HTTP 401/],
      ["a malformed body", () => ({ status: 200, response: {} }), /results/],
      [
        "a partial response",
        () => ({
          status: 200,
          response: { results: [{ index: 1, relevance_score: 1 }] },
        }),
        /scored 1 of 2/,
      ],
      [
        "a network failure",
        () => {
          throw new Error("offline");
        },
        /offline/,
      ],
    ];

    it("keeps the vector order when the service misbehaves", async function () {
      for (const [name, failure, message] of failures) {
        respond = failure;
        const candidates = [item("A", 0.9), item("B", 0.8)];
        const { results, info } = await rerankResults(
          "query",
          candidates,
          CONFIG,
        );
        expect(results, name).to.deep.equal(candidates);
        expect(info.applied, name).to.equal(false);
        expect(info.error, name).to.match(message);
      }
    });

    it("sends nothing without an API base or model", async function () {
      const { info } = await rerankResults(
        "query",
        [item("A", 0.9), item("B", 0.8)],
        { ...CONFIG, model: "" },
      );
      expect(info.applied).to.equal(false);
      expect(info.error).to.match(/not configured/);
      expect(requests).to.have.length(0);
    });

    it("bounds the text sent per item", function () {
      const long = item("A", 0.9);
      long.matchedChunks[0].text = "x".repeat(10000);
      expect(buildRerankDocument(long)).to.have.length(2000);
    });
  });

  describe("SemanticSearchService", function () {
    /** Service whose vector store holds `size` items, best match first. */
    function createService(size: number) {
      const service = new SemanticSearchService() as any;
      const storeCalls: any[] = [];
      service.initialize = async () => undefined;
      service.fillItemMetadata = async () => undefined;
      service.getVisibilityFilter = async () => () => true;
      service.embeddingService = {
        getConfig: () => ({ model: "embedding-model" }),
        embed: async () => ({
          embedding: new Float32Array([1, 0]),
          language: "en",
          dimensions: 2,
        }),
      };
      service.vectorStore = {
        getStoredDimensions: async () => 2,
        getIndexModel: async () => "embedding-model",
        search: async (_vector: Float32Array, options: any) => {
          storeCalls.push(options);
          return Array.from({ length: size }, (_, i) => ({
            itemKey: `K${i}`,
            chunkId: 0,
            chunkText: `Text ${i}`,
            score: 1 - i / 100,
          })).slice(0, options.topK);
        },
      };
      return { service: service as SemanticSearchService, storeCalls };
    }

    function configure(enabled: boolean) {
      prefs[RERANK_PREFS.enabled] = enabled;
      prefs[RERANK_PREFS.apiBase] = CONFIG.apiBase;
      prefs[RERANK_PREFS.model] = CONFIG.model;
      prefs[RERANK_PREFS.candidates] = 20;
    }

    it("sends no request and keeps the pool size when disabled", async function () {
      configure(false);
      const { service, storeCalls } = createService(40);
      const { results, rerank } = await service.searchWithInfo("q", {
        topK: 2,
      });
      expect(results.map((r) => r.itemKey)).to.deep.equal(["K0", "K1"]);
      expect(rerank).to.equal(undefined);
      expect(requests).to.have.length(0);
      expect(storeCalls[0].topK).to.equal(6);
    });

    it("picks topK from the wider candidate pool when enabled", async function () {
      configure(true);
      const { service, storeCalls } = createService(40);
      const { results, rerank } = await service.searchWithInfo("q", {
        topK: 2,
      });
      expect(storeCalls[0].topK).to.equal(60);
      expect(requests[0].body.documents).to.have.length(20);
      expect(results.map((r) => r.itemKey)).to.deep.equal(["K19", "K18"]);
      expect(rerank?.applied).to.equal(true);
    });

    it("lets a call override the preference", async function () {
      configure(true);
      const { service } = createService(40);
      await service.search("q", { rerank: false });
      expect(requests).to.have.length(0);
      configure(false);
      await service.search("q", { rerank: true });
      expect(requests).to.have.length(1);
    });

    it("still returns topK vector results when the service fails", async function () {
      configure(true);
      respond = () => ({ status: 503, response: null });
      const { service } = createService(40);
      const { results, rerank } = await service.searchWithInfo("q", {
        topK: 2,
      });
      expect(results.map((r) => r.itemKey)).to.deep.equal(["K0", "K1"]);
      expect(rerank?.applied).to.equal(false);
    });
  });
});
