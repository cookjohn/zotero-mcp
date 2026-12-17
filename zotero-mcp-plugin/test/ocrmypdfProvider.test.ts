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

function stream(chunks: string[]) {
  let i = 0;
  return {
    async read() {
      return i < chunks.length ? chunks[i++] : null;
    },
    close() {},
  };
}

function fakeRunner(options: {
  exitCode?: number;
  stderr?: string[];
  onCall?: (call: OcrProcessCallOptions) => void;
  wait?: () => Promise<{ exitCode: number }>;
  sidecar?: string;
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
      const proc: OcrProcess = {
        pid: 4242,
        stderr: stream(options.stderr ?? []),
        wait:
          options.wait ?? (async () => ({ exitCode: options.exitCode ?? 0 })),
        kill() {
          killed = true;
        },
      };
      return proc;
    },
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
    expect(await resolveOcrMyPdfCommand("", async () => false)).to.equal(
      "ocrmypdf",
    );
    expect(
      await resolveOcrMyPdfCommand("ocrmypdf", async () => false),
    ).to.equal("ocrmypdf");
    expect(
      await resolveOcrMyPdfCommand(
        "/opt/bin/ocrmypdf",
        async (p) => p === "/opt/bin/ocrmypdf",
      ),
    ).to.equal("/opt/bin/ocrmypdf");
    {
      const failure = await reject(
        resolveOcrMyPdfCommand("/missing/ocrmypdf", async () => false),
      );
      expect(failure).to.be.instanceOf(OcrError);
      expect(failure.message).to.match(/not found/);
    }
  });

  it("runs ocrmypdf with a sidecar and returns the recognized pages", async function () {
    const { provider, runner, removed } = setup();
    const result = await provider.recognize(request);

    expect(runner.calls).to.have.length(1);
    expect(runner.calls[0].command).to.equal("ocrmypdf");
    expect(runner.calls[0].arguments).to.deep.equal([
      "--output-type",
      "none",
      "--sidecar",
      "/tmp/zotero-mcp-ocr/zotero-mcp-ocr-SCAN0001-1700000000000.txt",
      "-l",
      "eng",
      "/storage/SCAN0001/scan.pdf",
      "-",
    ]);
    expect(result.provider).to.equal("ocrmypdf");
    expect(result.pages).to.equal(2);
    expect(result.text).to.equal("first page\n\nsecond page");
    expect(removed).to.have.length(1);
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
    const { provider } = setup({
      exitCode: 2,
      stderr: ["syntax error: ", "unknown option"],
    });
    const failure = await provider.recognize(request).catch((e) => e);
    expect(failure).to.be.instanceOf(OcrError);
    expect(failure.code).to.equal("process_error");
    expect(failure.message).to.contain("exited with code 2");
    expect(failure.message).to.contain("unknown option");
  });

  it("kills the process and reports a timeout", async function () {
    const { provider, runner } = setup({
      cfg: config({}, 50),
      wait: () => new Promise(() => undefined),
    });
    const failure = await provider.recognize(request).catch((e) => e);
    expect(failure).to.be.instanceOf(OcrError);
    expect(failure.code).to.equal("process_timeout");
    expect(runner.killed()).to.equal(true);
  });

  it("treats an empty sidecar as no_text", async function () {
    const { provider } = setup({ sidecar: "\f\f" });
    {
      const failure = await reject(provider.recognize(request));
      expect(failure).to.be.instanceOf(OcrError);
      expect(failure.message).to.match(/no recognized text/);
    }
  });
});
