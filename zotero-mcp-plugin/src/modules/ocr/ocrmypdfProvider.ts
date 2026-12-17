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

/** Structural subset of Gecko's SubprocessInstance. */
export interface OcrReadableStream {
  read(): Promise<string | null>;
  close(): void;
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

/** Resolve the configured executable: empty means `ocrmypdf` from PATH. */
export async function resolveOcrMyPdfCommand(
  configured: string,
  fileExists: (path: string) => Promise<boolean>,
): Promise<string> {
  const value = configured.trim();
  if (!value) return OCRMYPDF_DEFAULT_COMMAND;
  const isPath =
    value.includes("/") || value.includes("\\") || /^[A-Za-z]:/.test(value);
  if (isPath && !(await fileExists(value))) {
    throw new OcrError(
      "not_configured",
      `OCRmyPDF executable not found: ${value}`,
    );
  }
  return value;
}

async function readAll(
  stream: OcrReadableStream | null | undefined,
): Promise<string> {
  if (!stream) return "";
  const chunks: string[] = [];
  try {
    for (;;) {
      const chunk = await stream.read();
      if (chunk === null || chunk === undefined) break;
      chunks.push(chunk);
    }
  } catch {
    // The stream may be closed abruptly when the process is killed.
  }
  try {
    stream.close();
  } catch {
    // ignore
  }
  return chunks.join("");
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
    let timer: ReturnType<typeof setTimeout> | undefined;
    let timedOut = false;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        timedOut = true;
        try {
          proc.kill();
        } catch {
          // ignore
        }
        reject(
          new OcrError(
            "process_timeout",
            `OCRmyPDF timed out after ${Math.round(timeoutMs / 1000)}s`,
          ),
        );
      }, timeoutMs);
    });

    let exitCode: number;
    try {
      const result = await Promise.race([proc.wait(), timeoutPromise]);
      exitCode = result.exitCode;
    } catch (error) {
      if (timedOut || error instanceof OcrError) {
        await stderrPromise.catch(() => "");
        throw error;
      }
      const stderr = await stderrPromise.catch(() => "");
      throw new OcrError(
        "process_error",
        `OCRmyPDF failed to run: ${error instanceof Error ? error.message : String(error)}${stderr ? ` — ${stderr.trim().slice(-400)}` : ""}`,
      );
    } finally {
      if (timer) clearTimeout(timer);
    }

    const stderr = await stderrPromise.catch(() => "");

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

/** Gecko Subprocess runner (Zotero 7+/10). */
export function createGeckoProcessRunner(): OcrProcessRunner {
  return {
    call(options) {
      let Subprocess: any;
      try {
        ({ Subprocess } = ChromeUtils.importESModule(
          "resource://gre/modules/Subprocess.sys.mjs",
        ));
      } catch {
        ({ Subprocess } = ChromeUtils.importESModule(
          "resource://gre/modules/Subprocess.jsm",
        ));
      }
      return Subprocess.call(options);
    },
  };
}
