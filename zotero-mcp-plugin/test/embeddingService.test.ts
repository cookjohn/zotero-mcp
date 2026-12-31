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

  it("uses the OpenAI format for the AI API (aiapi.network) preset address", async function () {
    const { calls } = installStubs();
    const service = createService({
      apiBase: "https://api.aiapi.network/v1",
      model: "text-embedding-3-small",
      dimensions: 512,
    });

    await service.embedBatch([
      { id: "A_0", text: "chunk one" },
      { id: "A_1", text: "chunk two" },
    ]);

    expect(calls).to.have.length(1);
    expect(calls[0].url).to.equal("https://api.aiapi.network/v1/embeddings");
    expect(calls[0].body).to.deep.equal({
      model: "text-embedding-3-small",
      input: ["chunk one", "chunk two"],
      dimensions: 512,
    });
  });

  it("does not silently mix models in an existing index on startup", async function () {
    const oldModel = "nvidia/nemotron-3-embed-1b";
    const { prefStore } = installStubs({ prefs: { [PREF_MODEL]: oldModel } });
    const service = createService();
    await service.initialize();
    expect(prefStore[PREF_MODEL]).to.equal(oldModel);
    expect(service.getConfig().model).to.equal(oldModel);
  });

  it("applies the NVIDIA default only to blank, default or retired IDs on selection", function () {
    for (const model of ["", "text-embedding-3-small", "nvidia/nemotron-3-embed-1b"]) {
      expect(EmbeddingService.nvidiaPresetModel(model)).to.equal(NVIDIA_DEFAULT_MODEL);
    }
    for (const model of [NVIDIA_ALTERNATIVE_MODEL, "custom-embed", NVIDIA_DEFAULT_MODEL]) {
      expect(EmbeddingService.nvidiaPresetModel(model)).to.equal(model);
    }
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
    expect(apiError.getUserMessage()).to.include("has been retired");
  });

  // Errors as Zotero.HTTP throws them
  const failWith = async (error: unknown) => {
    installStubs({ error });
    return createService()
      .embed("text")
      .catch((e: EmbeddingAPIError) => e) as Promise<EmbeddingAPIError>;
  };
  const statusError = (status: number, body: unknown = {}) => ({
    status,
    message: `HTTP POST https://dns.network.test/v1/embeddings failed with status code ${status}`,
    xmlhttp: { status, response: body, getResponseHeader: () => "300" },
  });

  it("recognizes that there was no connection", async function () {
    for (const error of [
      statusError(0),
      new Error("Request timed out after 30000 ms"),
      new Error("Request could not be completed because Zotero is offline"),
    ]) {
      expect((await failWith(error)).type).to.equal("network");
    }
  });

  it("goes by the HTTP status, not by words in the address", async function () {
    const types: Record<number, string> = {
      400: "invalid_request",
      401: "auth",
      402: "auth",
      403: "auth",
      404: "config",
      413: "payload_too_large",
      422: "invalid_request",
      429: "rate_limit",
      500: "server",
      503: "server",
      418: "unknown",
    };
    for (const [status, type] of Object.entries(types)) {
      expect((await failWith(statusError(Number(status)))).type, status).to.equal(type);
    }
  });

  it("passes on what the server said", async function () {
    const missing = await failWith(statusError(404, { error: 'model "x" not found' }));
    expect(missing.getUserMessage()).to.include("404").and.to.include('model "x" not found');
    const quota = await failWith(statusError(429, { error: { message: "You exceeded your current quota" } }));
    expect(quota.type).to.equal("auth");
    expect(quota.getUserMessage()).to.include("quota");
    const limit = await failWith(statusError(429));
    expect(limit.retryAfterMs).to.equal(300000);
    const tooLong = await failWith(statusError(400, { error: "the input length exceeds the context length" }));
    expect(tooLong.type).to.equal("payload_too_large");
  });

  it("refuses an answer with too few embeddings", async function () {
    installStubs({ response: { status: 200, response: { data: [{ index: 0, embedding: [1, 2] }] } } });
    const error = await createService()
      .embedBatch([{ id: "a", text: "one" }, { id: "b", text: "two" }])
      .catch((e: unknown) => e);
    expect(error).to.be.instanceOf(EmbeddingAPIError);
    expect((error as Error).message).to.include("expected 2 embeddings, got 1");
  });

  it("follows a changed address without a restart", async function () {
    const { calls } = installStubs();
    const service = createService();
    await service.embed("text");
    service.updateConfig({ apiBase: "http://localhost:11434" });
    await service.embed("text").catch(() => undefined);
    expect(calls[1].url).to.equal("http://localhost:11434/api/embed");
  });
});
