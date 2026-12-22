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
  DeepSeekOcrProvider,
  baseName,
  buildMultipartBody,
  mapDeepSeekOcrFailure,
  parseDeepSeekOcrResult,
  type DeepSeekHttpRequestOptions,
} from "../src/modules/ocr/deepseekOcrProvider.ts";
import { OCR_DEFAULTS, type OcrConfig } from "../src/modules/ocr/ocrConfig.ts";
import {
  OcrError,
  type OcrLog,
  type OcrRequest,
} from "../src/modules/ocr/types.ts";

const decoder = new TextDecoder();

function config(overrides: Partial<OcrConfig["deepseek"]> = {}): OcrConfig {
  return {
    enabled: true,
    provider: "deepseek",
    timeoutMs: 300_000,
    maxFileSizeBytes: 100 * 1024 * 1024,
    deepseek: {
      apiKey: "",
      endpoint: OCR_DEFAULTS.deepseekEndpoint,
      purpose: OCR_DEFAULTS.deepseekPurpose,
      ...overrides,
    },
    ocrmypdf: { executable: "", languages: "eng" },
  };
}

const request: OcrRequest = {
  attachmentKey: "SCAN0001",
  filePath: "/storage/SCAN0001/scan.pdf",
  fileSize: 4,
  fileModified: 0,
  attachmentModified: "",
};

function setup(
  options: {
    cfg?: OcrConfig;
    respond?: () => Promise<{ status: number; response: unknown }>;
    file?: Uint8Array;
    getPageCount?: (id: number) => Promise<number | undefined>;
  } = {},
) {
  const calls: Array<{ url: string; options: DeepSeekHttpRequestOptions }> = [];
  const logs: string[] = [];
  const cfg = options.cfg ?? config({ apiKey: "sk-secret" });
  const http = {
    async request(url: string, opts: DeepSeekHttpRequestOptions) {
      calls.push({ url, options: opts });
      if (options.respond) return options.respond();
      return {
        status: 200,
        response: {
          object: "ocr.result",
          page_count: 2,
          pages: [
            { index: 0, text: "Page one text", finish_reason: "stop" },
            { index: 1, text: "Page two text", finish_reason: "stop" },
          ],
          usage: { input_tokens: 100, output_tokens: 20, total_tokens: 120 },
        },
      };
    },
  };
  const log: OcrLog = (message) => logs.push(message);
  const provider = new DeepSeekOcrProvider({
    http,
    readFile: async () => options.file ?? new Uint8Array([1, 2, 3, 4]),
    getPageCount: options.getPageCount,
    getConfig: () => cfg,
    log,
    randomBoundary: () => "boundary123",
  });
  return { provider, calls, logs, cfg };
}

describe("DeepSeek OCR provider", function () {
  it("builds a multipart body with purpose and file fields", function () {
    const body = buildMultipartBody(
      { purpose: "text_recognition" },
      {
        fieldName: "file",
        filename: "scan.pdf",
        contentType: "application/pdf",
        data: new Uint8Array([0x25, 0x50, 0x44, 0x46]),
      },
      "bnd",
    );
    const text = decoder.decode(body);
    expect(text).to.contain(
      '--bnd\r\nContent-Disposition: form-data; name="purpose"\r\n\r\ntext_recognition\r\n',
    );
    expect(text).to.contain(
      'Content-Disposition: form-data; name="file"; filename="scan.pdf"\r\nContent-Type: application/pdf\r\n\r\n%PDF\r\n--bnd--\r\n',
    );
  });

  it("derives the upload filename from either path style", function () {
    expect(baseName("C:\\storage\\ABCD\\paper.pdf")).to.equal("paper.pdf");
    expect(baseName("/home/user/文档.pdf")).to.equal("文档.pdf");
    expect(baseName("")).to.equal("document.pdf");
  });

  it("parses pages in index order and flags truncated pages", function () {
    const parsed = parseDeepSeekOcrResult({
      page_count: 3,
      pages: [
        { index: 2, text: "third", finish_reason: "length" },
        { index: 0, text: "first", finish_reason: "stop" },
        { index: 1, text: "", finish_reason: "stop" },
      ],
      usage: { input_tokens: 5 },
    });
    expect(parsed.pages).to.equal(3);
    expect(parsed.nonEmptyPages).to.equal(2);
    expect(parsed.text).to.equal("first\n\n\n\nthird");
    expect(parsed.warnings).to.have.length(1);
    expect(parsed.warnings[0]).to.contain("page 2");
    expect(parsed.warnings[0]).to.contain("length");
    expect(parsed.usage?.inputTokens).to.equal(5);
  });

  it("rejects a response without pages", function () {
    expect(() => parseDeepSeekOcrResult({ object: "ocr.result" })).to.throw(
      OcrError,
      /no pages/,
    );
  });

  it("sends a bearer-authenticated multipart request and returns joined text", async function () {
    const { provider, calls, logs } = setup();
    const result = await provider.recognize(request);

    expect(calls).to.have.length(1);
    expect(calls[0].url).to.equal(OCR_DEFAULTS.deepseekEndpoint);
    expect(calls[0].options.headers.Authorization).to.equal("Bearer sk-secret");
    expect(calls[0].options.headers["Content-Type"]).to.equal(
      "multipart/form-data; boundary=boundary123",
    );
    expect(calls[0].options.timeout).to.equal(300_000);
    expect(decoder.decode(calls[0].options.body)).to.contain(
      'filename="scan.pdf"',
    );
    expect(result.provider).to.equal("deepseek");
    expect(result.pages).to.equal(2);
    expect(result.text).to.equal("Page one text\n\nPage two text");
    expect(result.usage?.inputTokens).to.equal(100);
    expect(JSON.stringify(logs)).not.to.contain("sk-secret");
  });

  it("refuses to call the API without a key", async function () {
    const { provider, calls } = setup({ cfg: config({ apiKey: "" }) });
    {
      const failure = await reject(provider.recognize(request));
      expect(failure).to.be.instanceOf(OcrError);
      expect(failure.message).to.match(/no API key/);
    }
    expect(calls).to.have.length(0);
  });

  it("skips oversized scans before upload even with a higher local limit", async function () {
    const { provider, calls, cfg } = setup({ getPageCount: async () => 1001 });
    cfg.maxFileSizeBytes = 200 * 1024 * 1024;
    const large = await reject(provider.recognize({ ...request, fileSize: 101 * 1024 * 1024 }));
    const long = await reject(provider.recognize({ ...request, attachmentID: 42 }));
    expect(large.code).to.equal("file_too_large");
    expect(long.message).to.contain("1000 pages");
    expect(calls).to.have.length(0);
  });

  it("does not require page metadata on an unindexed scan", async function () {
    const { provider } = setup({ getPageCount: async () => { throw new Error("unindexed"); } });
    const result = await provider.recognize({ ...request, attachmentID: 42 });
    expect(result.pages).to.equal(2);
  });

  it("redacts credentials echoed in transport errors and keeps endpoints out of logs", async function () {
    const { provider, logs } = setup({
      cfg: config({ apiKey: "sk-secret", endpoint: "https://example.test/ocr?token=sk-secret" }),
      respond: async () => { throw new Error("failed with Bearer sk-secret"); },
    });
    const failure = await reject(provider.recognize(request));
    expect(failure.message).not.to.contain("sk-secret");
    expect(JSON.stringify(logs)).not.to.contain("sk-secret");
  });

  it("treats an all-empty result as no_text", async function () {
    const { provider } = setup({
      respond: async () => ({
        status: 200,
        response: { pages: [{ index: 0, text: "  ", finish_reason: "stop" }] },
      }),
    });
    {
      const failure = await reject(provider.recognize(request));
      expect(failure).to.be.instanceOf(OcrError);
      expect(failure.message).to.match(/no text/);
    }
  });

  it("maps gateway timeouts, auth failures and server errors", async function () {
    const timeout = setup({
      respond: async () => {
        const err: Error & { xmlhttp?: unknown } = new Error(
          "HTTP 504 Gateway Timeout",
        );
        err.xmlhttp = {
          status: 504,
          response: {
            error: {
              message: "OCR did not finish in time",
              type: "gateway_timeout_error",
              code: "gateway_timeout_error",
            },
          },
        };
        throw err;
      },
    });
    {
      const failure = await reject(timeout.provider.recognize(request));
      expect(failure).to.be.instanceOf(OcrError);
      expect(failure.message).to.match(/timed out/);
    }

    const unauthorized = setup({
      respond: async () => {
        const err: Error & { xmlhttp?: unknown } = new Error("HTTP 401");
        err.xmlhttp = {
          status: 401,
          response: { error: { message: "Invalid API key" } },
        };
        throw err;
      },
    });
    {
      const failure = await reject(unauthorized.provider.recognize(request));
      expect(failure).to.be.instanceOf(OcrError);
      expect(failure.message).to.match(/API key/);
    }

    const server = setup({
      respond: async () => {
        const err: Error & { status?: number; response?: unknown } = new Error(
          "boom",
        );
        err.status = 503;
        err.response = { error: { message: "overloaded" } };
        throw err;
      },
    });
    const failure = await server.provider.recognize(request).catch((e) => e);
    expect(failure).to.be.instanceOf(OcrError);
    expect(failure.code).to.equal("api_error");
    expect(failure.message).to.contain("overloaded");
  });

  it("classifies raw status/body pairs", function () {
    expect(
      mapDeepSeekOcrFailure(
        undefined,
        { error: { type: "gateway_timeout_error", message: "slow" } },
        "x",
      ).code,
    ).to.equal("timeout");
    expect(mapDeepSeekOcrFailure(413, undefined, "big").code).to.equal(
      "file_too_large",
    );
    expect(mapDeepSeekOcrFailure(429, undefined, "busy").code).to.equal(
      "http_error",
    );
    expect(mapDeepSeekOcrFailure(404, undefined, "nf").message).to.contain(
      "endpoint",
    );
    expect(
      mapDeepSeekOcrFailure(undefined, "plain text body", "x").message,
    ).to.contain("plain text body");
  });
});
