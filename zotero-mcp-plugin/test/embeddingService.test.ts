import { expect } from "chai";
import {
  EmbeddingAPIError,
  EmbeddingService,
  NVIDIA_ALTERNATIVE_MODEL,
  NVIDIA_DEFAULT_MODEL,
  NVIDIA_NIM_API_BASE,
} from "../src/modules/semantic/embeddingService.ts";

const PREF_MODEL = "extensions.zotero.zotero-mcp-plugin.embedding.model";

interface RecordedCall {
  method: string;
  url: string;
  body: any;
}

interface StubOptions {
  prefs?: Record<string, unknown>;
  response?: unknown;
  error?: unknown;
}

function installStubs(options: StubOptions = {}) {
  const calls: RecordedCall[] = [];
  const prefStore: Record<string, unknown> = { ...(options.prefs || {}) };

  const Zotero = {
    Prefs: {
      get: (key: string) => prefStore[key],
      set: (key: string, value: unknown) => {
        prefStore[key] = value;
      },
      clear: (key: string) => {
        delete prefStore[key];
      },
    },
    HTTP: {
      request: async (method: string, url: string, opts: any) => {
        const body = opts?.body ? JSON.parse(opts.body) : undefined;
        calls.push({
          method,
          url,
          body,
        });
        if (options.error) {
          throw options.error;
        }
        if (options.response) {
          return options.response;
        }
        const inputs = Array.isArray(body?.input) ? body.input : [body?.input];
        return {
          status: 200,
          response: {
            data: inputs.map((_: unknown, index: number) => ({
              index,
              embedding: [0.1, 0.2, 0.3],
            })),
            usage: { total_tokens: inputs.length * 3 },
          },
        };
      },
    },
  };

  (globalThis as Record<string, unknown>).ztoolkit = {
    log: () => undefined,
  };
  (globalThis as Record<string, unknown>).Zotero = Zotero;
  return { calls, prefStore };
}

describe("EmbeddingService NVIDIA NIM support", function () {
  const STUBBED = ["ztoolkit", "Zotero"] as const;
  let saved: Array<PropertyDescriptor | undefined> = [];

  beforeEach(function () {
    saved = STUBBED.map((name) =>
      Object.getOwnPropertyDescriptor(globalThis, name),
    );
  });

  afterEach(function () {
    STUBBED.forEach((name, i) => {
      const descriptor = saved[i];
      if (descriptor) {
        Object.defineProperty(globalThis, name, descriptor);
      } else {
        delete (globalThis as Record<string, unknown>)[name];
      }
    });
  });

  function createService(overrides: Record<string, unknown> = {}) {
    return new EmbeddingService({
      apiBase: NVIDIA_NIM_API_BASE,
      apiKey: "test-key",
      model: NVIDIA_DEFAULT_MODEL,
      maxRetries: 1,
      ...overrides,
    });
  }

  it("detects NVIDIA NIM endpoints before the generic /v1 OpenAI rule", function () {
    installStubs();
    expect(EmbeddingService.detectApiProvider(NVIDIA_NIM_API_BASE)).to.equal(
      "nvidia",
    );
    expect(
      EmbeddingService.detectApiProvider("https://integrate.api.nvidia.com"),
    ).to.equal("nvidia");
    expect(
      EmbeddingService.detectApiProvider("https://api.openai.com/v1"),
    ).to.equal("openai");
  });

  it("identifies only asymmetric NVIDIA models as requiring input_type", function () {
    const asymmetric = [
      "nvidia/nemotron-3.5-embed-1b",
      "nvidia/nemotron-3.5-embed-8b",
      "nvidia/nemotron-3-embed-1b",
      "nvidia/Nemotron-3.5-Embed-1B-BF16",
      "nvidia/llama-3.2-nv-embedqa-1b-v2",
      "nvidia/llama-nemotron-embed-vl-1b-v2",
      "nvidia/nv-embedqa-e5-v5",
    ];
    const symmetricOrOther = [
      "nvidia/gte-large",
      "nvidia/gtr-base",
      "text-embedding-3-small",
      "BAAI/bge-m3",
      "",
    ];

    for (const model of asymmetric) {
      expect(EmbeddingService.requiresNvidiaInputType(model), model).to.equal(
        true,
      );
    }
    for (const model of symmetricOrOther) {
      expect(EmbeddingService.requiresNvidiaInputType(model), model).to.equal(
        false,
      );
    }
  });

  it("sends input_type=query for query embeddings", async function () {
    const { calls } = installStubs();
    const service = createService();

    const result = await service.embed("find papers on pollen", "en", true);

    expect(result.dimensions).to.equal(3);
    expect(calls).to.have.length(1);
    expect(calls[0].url).to.equal(`${NVIDIA_NIM_API_BASE}/embeddings`);
    expect(calls[0].body).to.deep.equal({
      model: NVIDIA_DEFAULT_MODEL,
      input: ["find papers on pollen"],
      input_type: "query",
    });
  });

  it("sends input_type=passage for document embeddings", async function () {
    const { calls } = installStubs();
    const service = createService();

    await service.embed("Holocene Pollen Record", "en");

    expect(calls[0].body).to.deep.equal({
      model: NVIDIA_DEFAULT_MODEL,
      input: ["Holocene Pollen Record"],
      input_type: "passage",
    });
  });

  it("sends input_type=passage for batch indexing requests", async function () {
    const { calls } = installStubs();
    const service = createService({
      model: NVIDIA_ALTERNATIVE_MODEL,
    });

    const results = await service.embedBatch([
      { id: "A_0", text: "chunk one" },
      { id: "A_1", text: "chunk two" },
    ]);

    expect(results.size).to.equal(2);
    expect(calls).to.have.length(1);
    expect(calls[0].body).to.deep.equal({
      model: NVIDIA_ALTERNATIVE_MODEL,
      input: ["chunk one", "chunk two"],
      input_type: "passage",
    });
  });

  it("omits input_type for symmetric NVIDIA models", async function () {
    const { calls } = installStubs();
    const service = createService({ model: "nvidia/gte-large" });

    await service.embed("query", "en", true);
    await service.embedBatch([{ id: "A_0", text: "doc" }]);

    expect(calls).to.have.length(2);
    for (const call of calls) {
      expect(call.body).to.not.have.property("input_type");
    }
  });

  it("omits input_type for non-NVIDIA models on OpenAI-compatible endpoints", async function () {
    const { calls } = installStubs();
    const service = createService({
      apiBase: "https://api.openai.com/v1",
      model: "text-embedding-3-small",
    });

    await service.embed("query", "en", true);

    expect(calls[0].body).to.not.have.property("input_type");
  });

  it("migrates the retired nemotron-3-embed-1b preference on load", async function () {
    const { prefStore } = installStubs({
      prefs: { [PREF_MODEL]: "nvidia/nemotron-3-embed-1b" },
    });
    const service = createService();

    await service.initialize();

    expect(prefStore[PREF_MODEL]).to.equal(NVIDIA_DEFAULT_MODEL);
    expect(service.getConfig().model).to.equal(NVIDIA_DEFAULT_MODEL);
  });

  it("keeps supported model IDs unchanged during migration", function () {
    expect(
      EmbeddingService.migrateModelId("nvidia/nemotron-3-embed-1b"),
    ).to.equal(NVIDIA_DEFAULT_MODEL);
    expect(EmbeddingService.migrateModelId(NVIDIA_DEFAULT_MODEL)).to.equal(
      NVIDIA_DEFAULT_MODEL,
    );
    expect(EmbeddingService.migrateModelId(NVIDIA_ALTERNATIVE_MODEL)).to.equal(
      NVIDIA_ALTERNATIVE_MODEL,
    );
    expect(EmbeddingService.migrateModelId("text-embedding-3-small")).to.equal(
      "text-embedding-3-small",
    );
  });

  it("classifies HTTP 410 as a non-retryable retired-model error", async function () {
    installStubs({
      error: {
        status: 410,
        message: "Request failed with status code 410",
        xmlhttp: {
          status: 410,
          response: {
            object: "error",
            message: "'nvidia/nemotron-3-embed-1b' has been retired",
            type: "invalid_request_error",
          },
        },
      },
    });
    const service = createService();

    let caught: unknown;
    try {
      await service.embed("query", "en", true);
    } catch (error) {
      caught = error;
    }

    expect(caught).to.be.instanceOf(EmbeddingAPIError);
    const apiError = caught as EmbeddingAPIError;
    expect(apiError.type).to.equal("model_retired");
    expect(apiError.statusCode).to.equal(410);
    expect(apiError.retryable).to.equal(false);
    expect(apiError.getUserMessage()).to.include("410");
  });
});
