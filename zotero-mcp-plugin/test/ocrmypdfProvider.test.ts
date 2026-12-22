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
  OcrMyPdfProvider,
  buildOcrMyPdfArgs,
  resolveOcrMyPdfCommand,
  splitSidecarPages,
  type OcrProcess,
  type OcrProcessCallOptions,
  type OcrProcessRunner,
  type OcrReadableStream,
} from "../src/modules/ocr/ocrmypdfProvider.ts";
import type { OcrConfig } from "../src/modules/ocr/ocrConfig.ts";
import { OcrError, type OcrRequest } from "../src/modules/ocr/types.ts";

function config(
  overrides: Partial<OcrConfig["ocrmypdf"]> = {},
  timeoutMs = 300_000,
): OcrConfig {
  return {
    enabled: true,
    provider: "ocrmypdf",
    timeoutMs,
    maxFileSizeBytes: 100 * 1024 * 1024,
    deepseek: { apiKey: "", endpoint: "", purpose: "text_recognition" },
    ocrmypdf: { executable: "", languages: "eng", ...overrides },
  };
}

const request: OcrRequest = {
  attachmentKey: "SCAN0001",
  filePath: "/storage/SCAN0001/scan.pdf",
  fileSize: 4,
  fileModified: 0,
  attachmentModified: "",
};

const SIDECAR_PATH =
  "/tmp/zotero-mcp-ocr/zotero-mcp-ocr-SCAN0001-1700000000000.txt";

function stream(chunks: string[]) {
  let i = 0;
  return {
    async read() {
      return i < chunks.length ? chunks[i++] : null;
    },
    close() {},
  };
}

/** Mirrors Gecko's InputPipe: read() yields ArrayBuffers and an empty one at EOF. */
function geckoPipe(chunks: Uint8Array[]) {
  let i = 0;
  let reads = 0;
  return {
    reads: () => reads,
    async read() {
      reads++;
      if (reads > chunks.length + 1) {
        throw new Error("kept reading after the empty EOF buffer");
      }
      if (i < chunks.length) {
        const chunk = chunks[i++];
        return chunk.buffer.slice(
          chunk.byteOffset,
          chunk.byteOffset + chunk.byteLength,
        );
      }
      return new ArrayBuffer(0);
    },
    close() {},
  };
}

function fakeRunner(options: {
  exitCode?: number;
  stderr?: string[];
  stderrPipe?: () => OcrReadableStream;
  startError?: string;
  onCall?: (call: OcrProcessCallOptions) => void;
  wait?: () => Promise<{ exitCode: number }>;
  sidecar?: string;
  pathSearch?: (command: string) => Promise<string>;
}): {
  runner: OcrProcessRunner;
  calls: OcrProcessCallOptions[];
  killed: () => boolean;
} {
  const calls: OcrProcessCallOptions[] = [];
  let killed = false;
  const runner: OcrProcessRunner = {
    call(call) {
      calls.push(call);
      options.onCall?.(call);
      if (options.startError) throw new Error(options.startError);
      const proc: OcrProcess = {
        pid: 4242,
        stderr: options.stderrPipe
          ? options.stderrPipe()
          : stream(options.stderr ?? []),
        wait:
          options.wait ?? (async () => ({ exitCode: options.exitCode ?? 0 })),
        kill() {
          killed = true;
        },
      };
      return proc;
    },
    pathSearch:
      options.pathSearch ?? (async (command) => `/usr/bin/${command}`),
  };
  return { runner, calls, killed: () => killed };
}

function setup(
  options: Parameters<typeof fakeRunner>[0] & {
    cfg?: OcrConfig;
    exists?: (path: string) => boolean;
  } = {},
) {
  const runner = fakeRunner(options);
  const removed: string[] = [];
  const files = new Map<string, string>();
  const sidecar = options.sidecar ?? "first page\f\fsecond page\f";
  const provider = new OcrMyPdfProvider({
    runProcess: runner.runner,
    fileExists: async (path) =>
      options.exists
        ? options.exists(path)
        : path === request.filePath || path.endsWith(".txt"),
    readTextFile: async (path) => {
      files.set(path, sidecar);
      return sidecar;
    },
    removeFile: async (path) => {
      removed.push(path);
    },
    makeTempDir: async () => "/tmp/zotero-mcp-ocr",
    getConfig: () => options.cfg ?? config(),
    log: () => undefined,
    now: () => 1700000000000,
  });
  return { provider, runner, removed };
}

describe("OCRmyPDF provider", function () {
  it("builds arguments that never write a PDF", function () {
    const args = buildOcrMyPdfArgs({
      inputPath: "/in/scan.pdf",
      sidecarPath: "/tmp/out.txt",
      languages: "eng+chi_sim",
    });
    expect(args).to.deep.equal([
      "--output-type",
      "none",
      "--sidecar",
      "/tmp/out.txt",
      "-l",
      "eng+chi_sim",
      "/in/scan.pdf",
      "-",
    ]);
  });

  it("splits the sidecar into pages and drops empty ones", function () {
    expect(splitSidecarPages("a\f\f\fb\f")).to.deep.equal(["a", "b"]);
    expect(splitSidecarPages("")).to.deep.equal([]);
  });

  it("resolves the executable from PATH unless a path is configured", async function () {
    const searched: string[] = [];
    const pathSearch = async (name: string) => {
      searched.push(name);
      return `/usr/local/bin/${name}`;
    };
    expect(
      await resolveOcrMyPdfCommand("", async () => false, pathSearch),
    ).to.equal("/usr/local/bin/ocrmypdf");
    expect(
      await resolveOcrMyPdfCommand("ocrmypdf", async () => false, pathSearch),
    ).to.equal("/usr/local/bin/ocrmypdf");
    expect(searched).to.deep.equal(["ocrmypdf", "ocrmypdf"]);
    expect(
      await resolveOcrMyPdfCommand(
        "/opt/bin/ocrmypdf",
        async (p) => p === "/opt/bin/ocrmypdf",
        async () => {
          throw new Error("pathSearch should not be used for a full path");
        },
      ),
    ).to.equal("/opt/bin/ocrmypdf");
    {
      const failure = await reject(
        resolveOcrMyPdfCommand(
          "/missing/ocrmypdf",
          async () => false,
          pathSearch,
        ),
      );
      expect(failure).to.be.instanceOf(OcrError);
      expect(failure.message).to.match(/not found/);
    }
  });

  it("reports a clear not-installed error when PATH lookup fails", async function () {
    const { provider, runner } = setup({
      pathSearch: async () => {
        throw new Error("Executable not found: ocrmypdf");
      },
    });
    const failure = await reject(provider.recognize(request));
    expect(failure).to.be.instanceOf(OcrError);
    expect(failure.code).to.equal("not_configured");
    expect(failure.message).to.match(/not installed or not on PATH/);
    expect(failure.message).to.contain("ocrmypdf");
    expect(runner.calls).to.have.length(0);
  });

  it("reports an empty PATH search result as not installed", async function () {
    const { provider, runner } = setup({
      pathSearch: async () => "",
    });
    const failure = await reject(provider.recognize(request));
    expect(failure).to.be.instanceOf(OcrError);
    expect(failure.code).to.equal("not_configured");
    expect(failure.message).to.match(/not installed or not on PATH/);
    expect(runner.calls).to.have.length(0);
  });

  it("runs ocrmypdf with a sidecar and returns the recognized pages", async function () {
    const { provider, runner, removed } = setup();
    const result = await provider.recognize(request);

    expect(runner.calls).to.have.length(1);
    expect(runner.calls[0].command).to.equal("/usr/bin/ocrmypdf");
    expect(runner.calls[0].arguments).to.deep.equal([
      "--output-type",
      "none",
      "--sidecar",
      SIDECAR_PATH,
      "-l",
      "eng",
      "/storage/SCAN0001/scan.pdf",
      "-",
    ]);
    expect(result.provider).to.equal("ocrmypdf");
    expect(result.pages).to.equal(2);
    expect(result.text).to.equal("first page\n\nsecond page");
    expect(removed).to.deep.equal([SIDECAR_PATH]);
  });

  it("rejects an invalid language list before starting a process", async function () {
    const { provider, runner } = setup({
      cfg: config({ languages: "eng --force-ocr" }),
    });
    {
      const failure = await reject(provider.recognize(request));
      expect(failure).to.be.instanceOf(OcrError);
      expect(failure.message).to.match(/language list/);
    }
    expect(runner.calls).to.have.length(0);
  });

  it("reports a configured executable that does not exist", async function () {
    const { provider } = setup({
      cfg: config({ executable: "/nope/ocrmypdf" }),
      exists: () => false,
    });
    {
      const failure = await reject(provider.recognize(request));
      expect(failure).to.be.instanceOf(OcrError);
      expect(failure.message).to.match(/executable not found/);
    }
  });

  it("surfaces stderr on a non-zero exit code", async function () {
    const { provider, removed } = setup({
      exitCode: 2,
      stderr: ["syntax error: ", "unknown option"],
    });
    const failure = await provider.recognize(request).catch((e) => e);
    expect(failure).to.be.instanceOf(OcrError);
    expect(failure.code).to.equal("process_error");
    expect(failure.message).to.contain("exited with code 2");
    expect(failure.message).to.contain("unknown option");
    expect(removed).to.deep.equal([SIDECAR_PATH]);
  });

  it("decodes Gecko-shaped ArrayBuffer stderr and stops at the empty EOF buffer", async function () {
    const encoder = new TextEncoder();
    const pipe = geckoPipe([
      encoder.encode("error: 扫描失败"),
      encoder.encode(" — details"),
    ]);
    const { provider, removed } = setup({
      exitCode: 2,
      stderrPipe: () => pipe,
    });
    const failure = await provider.recognize(request).catch((e) => e);
    expect(failure).to.be.instanceOf(OcrError);
    expect(failure.message).to.contain("exited with code 2");
    expect(failure.message).to.contain("error: 扫描失败 — details");
    expect(pipe.reads()).to.equal(3);
    expect(removed).to.deep.equal([SIDECAR_PATH]);
  });

  it("kills the process and reports a timeout", async function () {
    const { provider, runner, removed } = setup({
      cfg: config({}, 50),
      wait: () => new Promise(() => undefined),
    });
    const failure = await provider.recognize(request).catch((e) => e);
    expect(failure).to.be.instanceOf(OcrError);
    expect(failure.code).to.equal("process_timeout");
    expect(runner.killed()).to.equal(true);
    expect(removed).to.deep.equal([SIDECAR_PATH]);
  });

  it("times out and cleans up even if a child holds stderr open after exit", async function () {
    const { provider, removed } = setup({
      cfg: config({}, 30),
      stderrPipe: () => ({ read: () => new Promise(() => undefined), close() {} }),
    });
    const failure = await reject(provider.recognize(request));
    expect(failure.code).to.equal("process_timeout");
    expect(removed).to.deep.equal([SIDECAR_PATH]);
  });

  it("removes the sidecar when the process cannot be started", async function () {
    const { provider, removed } = setup({
      startError: "spawn failed",
    });
    const failure = await provider.recognize(request).catch((e) => e);
    expect(failure).to.be.instanceOf(OcrError);
    expect(failure.code).to.equal("process_error");
    expect(failure.message).to.contain("could not be started");
    expect(removed).to.deep.equal([SIDECAR_PATH]);
  });

  it("treats an empty sidecar as no_text", async function () {
    const { provider, removed } = setup({ sidecar: "\f\f" });
    {
      const failure = await reject(provider.recognize(request));
      expect(failure).to.be.instanceOf(OcrError);
      expect(failure.message).to.match(/no recognized text/);
    }
    expect(removed).to.deep.equal([SIDECAR_PATH]);
  });
});
