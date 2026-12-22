/**
 * OCRmyPDF provider (#136): runs a user-installed `ocrmypdf` executable and
 * keeps only the recognized text.
 *
 *   ocrmypdf --output-type none --sidecar <tmp.txt> -l eng+chi_sim input.pdf -
 *
 * `--output-type none` produces no PDF, so the original attachment is never
 * modified; the sidecar holds the OCR text with pages separated by \f.
 * Process execution and file access are injected for testability.
 */

import type { OcrConfig } from "./ocrConfig";
import { isValidOcrLanguageList } from "./ocrConfig";
import {
  OcrError,
  type OcrLog,
  type OcrProvider,
  type OcrRequest,
  type OcrResult,
} from "./types";

/** Structural subset of Gecko's InputPipe. */
export interface OcrReadableStream {
  /** Gecko's InputPipe.read() resolves to an ArrayBuffer and to an empty one at EOF. */
  read(): Promise<string | ArrayBuffer | ArrayBufferView | null | undefined>;
  close(): void | Promise<void>;
}

export interface OcrProcess {
  pid?: number;
  wait(): Promise<{ exitCode: number }>;
  stdout?: OcrReadableStream | null;
  stderr?: OcrReadableStream | null;
  kill(): void;
}

export interface OcrProcessCallOptions {
  command: string;
  arguments: string[];
  workDir?: string;
  stderr?: "pipe" | "ignore";
  stdout?: "pipe" | "ignore";
}

export interface OcrProcessRunner {
  call(options: OcrProcessCallOptions): OcrProcess | Promise<OcrProcess>;
  /** Resolve a bare executable name to an absolute path (Gecko Subprocess.pathSearch). */
  pathSearch(command: string): Promise<string>;
}

export interface OcrMyPdfDeps {
  runProcess: OcrProcessRunner;
  fileExists(path: string): Promise<boolean>;
  readTextFile(path: string): Promise<string>;
  removeFile(path: string): Promise<void>;
  makeTempDir(): Promise<string>;
  getConfig(): OcrConfig;
  log: OcrLog;
  now?: () => number;
}

export const OCRMYPDF_DEFAULT_COMMAND = "ocrmypdf";

/** CLI arguments after the executable. The output placeholder is `-` because no PDF is written. */
export function buildOcrMyPdfArgs(input: {
  inputPath: string;
  sidecarPath: string;
  languages: string;
}): string[] {
  return [
    "--output-type",
    "none",
    "--sidecar",
    input.sidecarPath,
    "-l",
    input.languages,
    input.inputPath,
    "-",
  ];
}

function notInstalledError(name: string, reason?: unknown): OcrError {
  const detail =
    reason instanceof Error && reason.message ? ` (${reason.message})` : "";
  return new OcrError(
    "not_configured",
    `OCRmyPDF is not installed or not on PATH: "${name}" could not be found${detail}. Install OCRmyPDF and make sure it is on PATH, or set its full executable path in the OCR settings.`,
  );
}

async function searchExecutable(
  name: string,
  pathSearch: (command: string) => Promise<string>,
): Promise<string> {
  let resolved: string;
  try {
    resolved = (await pathSearch(name))?.trim() ?? "";
  } catch (error) {
    throw notInstalledError(name, error);
  }
  if (!resolved) {
    throw notInstalledError(name);
  }
  return resolved;
}

/** Resolve the configured executable to a full path; empty means `ocrmypdf` from PATH. */
export async function resolveOcrMyPdfCommand(
  configured: string,
  fileExists: (path: string) => Promise<boolean>,
  pathSearch: (command: string) => Promise<string>,
): Promise<string> {
  const value = configured.trim();
  if (!value) {
    return searchExecutable(OCRMYPDF_DEFAULT_COMMAND, pathSearch);
  }
  const isPath =
    value.includes("/") || value.includes("\\") || /^[A-Za-z]:/.test(value);
  if (isPath) {
    if (!(await fileExists(value))) {
      throw new OcrError(
        "not_configured",
        `OCRmyPDF executable not found: ${value}. Set a valid full path in the OCR settings.`,
      );
    }
    return value;
  }
  // Subprocess.call does not search $PATH, so map a bare name to a full path.
  return searchExecutable(value, pathSearch);
}

function toBytes(buffer: ArrayBuffer | ArrayBufferView): Uint8Array {
  if (ArrayBuffer.isView(buffer)) {
    return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  }
  return new Uint8Array(buffer);
}

async function readAll(
  stream: OcrReadableStream | null | undefined,
): Promise<string> {
  if (!stream) return "";
  const decoder = new TextDecoder("utf-8");
  let text = "";
  try {
    for (;;) {
      const chunk = await stream.read();
      if (chunk === null || chunk === undefined) break;
      if (typeof chunk === "string") {
        if (chunk.length === 0) break;
        text += chunk;
        continue;
      }
      const bytes = toBytes(chunk);
      if (bytes.byteLength === 0) break;
      text += decoder.decode(bytes, { stream: true });
    }
    text += decoder.decode();
  } catch {
    // The stream may be closed abruptly when the process is killed.
  }
  try {
    await stream.close();
  } catch {
    // ignore
  }
  return text;
}

/** Split a sidecar text file into pages; returns page texts (empty pages dropped). */
export function splitSidecarPages(sidecar: string): string[] {
  return sidecar
    .split("\f")
    .map((page) => page.replace(/\r\n/g, "\n").trim())
    .filter((page) => page.length > 0);
}

export class OcrMyPdfProvider implements OcrProvider {
  readonly id = "ocrmypdf" as const;
  private readonly deps: OcrMyPdfDeps;

  constructor(deps: OcrMyPdfDeps) {
    this.deps = deps;
  }

  async recognize(request: OcrRequest): Promise<OcrResult> {
    const cfg = this.deps.getConfig();
    const languages = cfg.ocrmypdf.languages.trim();
    if (!languages || !isValidOcrLanguageList(languages)) {
      throw new OcrError(
        "not_configured",
        `Invalid OCRmyPDF language list "${cfg.ocrmypdf.languages}" (expected e.g. eng+chi_sim)`,
      );
    }
    const command = await resolveOcrMyPdfCommand(
      cfg.ocrmypdf.executable,
      this.deps.fileExists,
      (name) => this.deps.runProcess.pathSearch(name),
    );

    if (!(await this.deps.fileExists(request.filePath))) {
      throw new OcrError(
        "file_unreadable",
        `OCRmyPDF input file not found: ${request.filePath}`,
      );
    }

    const now = this.deps.now ?? Date.now;
    let tempDir: string;
    try {
      tempDir = await this.deps.makeTempDir();
    } catch (error) {
      throw new OcrError(
        "process_error",
        `OCRmyPDF could not create a temporary directory: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const sidecarPath = `${tempDir}/zotero-mcp-ocr-${request.attachmentKey.replace(/[^A-Za-z0-9_-]/g, "_")}-${now()}.txt`;
    const args = buildOcrMyPdfArgs({
      inputPath: request.filePath,
      sidecarPath,
      languages,
    });

    this.deps.log(
      `[OcrService] OCRmyPDF start: command=${command}, file=${request.filePath}, languages=${languages}`,
    );

    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      let proc: OcrProcess;
      try {
        proc = await this.deps.runProcess.call({
          command,
          arguments: args,
          stderr: "pipe",
          stdout: "ignore",
        });
      } catch (error) {
        throw new OcrError(
          "process_error",
          `OCRmyPDF could not be started (${command}): ${error instanceof Error ? error.message : String(error)}`,
        );
      }

      // Drain stderr concurrently so the child never blocks on a full pipe.
      const stderrPromise = readAll(proc.stderr);
      const timeoutMs = cfg.timeoutMs;
      const timeoutPromise = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(
            new OcrError(
              "process_timeout",
              `OCRmyPDF timed out after ${Math.round(timeoutMs / 1000)}s`,
            ),
          );
          try {
            proc.kill();
          } catch {
            // The process may have exited while its children held stderr open.
          }
        }, timeoutMs);
      });

      let exitCode: number;
      let stderr: string;
      try {
        // A helper process can inherit the pipe. Waiting for EOF outside
        // this race could hang past the timeout and delay sidecar cleanup.
        const [result, output] = await Promise.race([
          Promise.all([proc.wait(), stderrPromise]),
          timeoutPromise,
        ]);
        exitCode = result.exitCode;
        stderr = output;
      } catch (error) {
        if (error instanceof OcrError) throw error;
        throw new OcrError(
          "process_error",
          `OCRmyPDF failed to run: ${error instanceof Error ? error.message : String(error)}`,
        );
      } finally {
        clearTimeout(timer);
      }

      if (exitCode !== 0) {
        throw new OcrError(
          "process_error",
          `OCRmyPDF exited with code ${exitCode}${stderr.trim() ? `: ${stderr.trim().slice(-400)}` : ""}`,
        );
      }

      try {
        if (!(await this.deps.fileExists(sidecarPath))) {
          throw new OcrError(
            "process_error",
            "OCRmyPDF finished without producing a sidecar text file",
          );
        }
        const pages = splitSidecarPages(
          await this.deps.readTextFile(sidecarPath),
        );
        if (pages.length === 0) {
          throw new OcrError("no_text", "OCRmyPDF produced no recognized text");
        }
        this.deps.log(
          `[OcrService] OCRmyPDF done: pages=${pages.length}, chars=${pages.join("").length}`,
        );
        return {
          text: pages.join("\n\n"),
          provider: this.id,
          pages: pages.length,
          warnings: [],
          usage: { pages: pages.length },
        };
      } catch (error) {
        if (error instanceof OcrError) throw error;
        throw new OcrError(
          "process_error",
          `OCRmyPDF sidecar could not be read: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    } finally {
      try {
        await this.deps.removeFile(sidecarPath);
      } catch {
        // best-effort cleanup
      }
    }
  }
}

declare const ChromeUtils: any;

function getGeckoSubprocess(): any {
  try {
    return ChromeUtils.importESModule(
      "resource://gre/modules/Subprocess.sys.mjs",
    ).Subprocess;
  } catch {
    return ChromeUtils.importESModule("resource://gre/modules/Subprocess.jsm")
      .Subprocess;
  }
}

/** Gecko Subprocess runner (Zotero 7+/10). */
export function createGeckoProcessRunner(): OcrProcessRunner {
  return {
    call(options) {
      return getGeckoSubprocess().call(options);
    },
    pathSearch(command) {
      return getGeckoSubprocess().pathSearch(command);
    },
  };
}
