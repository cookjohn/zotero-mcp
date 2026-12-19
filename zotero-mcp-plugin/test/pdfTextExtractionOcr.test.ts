import { expect } from "chai";
import {
  extractPdfText,
  type PdfWorkerLike,
} from "../src/modules/pdfTextExtraction.ts";
import { PdfTextExtractionError } from "../src/modules/pdfExtractionErrors.ts";
import {
  OcrError,
  type OcrLike,
  type OcrResult,
} from "../src/modules/ocr/types.ts";

// These globals are only touched at call time; restore them after each test
// exactly like zoteroFulltextCache.test.ts does.
const STUBBED = ["ztoolkit", "Zotero", "IOUtils"] as const;

describe("extractPdfText OCR fallback (#136)", function () {
  let saved: Array<PropertyDescriptor | undefined> = [];

  beforeEach(function () {
    saved = STUBBED.map((name) =>
      Object.getOwnPropertyDescriptor(globalThis, name),
    );
    (globalThis as Record<string, unknown>).ztoolkit = { log: () => undefined };
    // No full-text cache API at all: every attachment looks unindexed.
    (globalThis as Record<string, unknown>).Zotero = { Fulltext: {} };
    (globalThis as Record<string, unknown>).IOUtils = {
      exists: async () => false,
    };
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

  function worker(result: string | Error): PdfWorkerLike {
    return {
      fontDataFetchFailures: 0,
      terminate() {},
      async extractText() {
        if (result instanceof Error) throw result;
        return result;
      },
    };
  }

  function ocrStub(outcome: OcrResult | OcrError): OcrLike & { calls: number } {
    const stub = {
      calls: 0,
      isEnabled: () => true,
      async recognize(): Promise<OcrResult> {
        stub.calls++;
        if (outcome instanceof OcrError) throw outcome;
        return outcome;
      },
    };
    return stub;
  }

  const attachment = { key: "SCAN0001", id: 7 };

  it("uses OCR text when the worker returns an empty string", async function () {
    const ocr = ocrStub({
      text: "Recognized paragraph one.\n\nRecognized paragraph two.",
      provider: "deepseek",
      pages: 2,
      warnings: ["page 1 output may be truncated"],
    });
    const result = await extractPdfText(attachment, {
      filePath: "/storage/SCAN0001/scan.pdf",
      processor: worker(""),
      ocr,
    });
    expect(ocr.calls).to.equal(1);
    expect(result.source).to.equal("ocr");
    expect(result.text).to.contain("Recognized paragraph one");
    expect(result.warnings.join(" ")).to.contain("OCR (deepseek, 2 page(s)");
    expect(result.warnings.join(" ")).to.contain("truncated");
  });

  it("uses OCR text when the worker reports an empty extraction", async function () {
    const ocr = ocrStub({
      text: "Recognized",
      provider: "ocrmypdf",
      pages: 1,
      warnings: [],
    });
    const result = await extractPdfText(attachment, {
      filePath: "/storage/SCAN0001/scan.pdf",
      processor: worker(new Error("PDF text extraction returned empty result")),
      ocr,
    });
    expect(result.source).to.equal("ocr");
    expect(result.warnings[0]).to.not.contain("cached");
  });

  it("keeps the no-text-layer error and adds the OCR reason when OCR fails", async function () {
    const ocr = ocrStub(new OcrError("not_configured", "no API key"));
    const failure = await extractPdfText(attachment, {
      filePath: "/storage/SCAN0001/scan.pdf",
      processor: worker(""),
      ocr,
    }).catch((e) => e);
    expect(failure).to.be.instanceOf(PdfTextExtractionError);
    expect(failure.reason).to.equal("no_text_layer");
    expect(failure.message).to.contain("no text layer");
    expect(failure.message).to.contain("OCR unavailable: no API key");
  });

  it("reports a plain no-text-layer error when OCR is disabled", async function () {
    const ocr = ocrStub(new OcrError("disabled", "OCR is disabled"));
    const failure = await extractPdfText(attachment, {
      filePath: "/storage/SCAN0001/scan.pdf",
      processor: worker(""),
      ocr,
    }).catch((e) => e);
    expect(failure).to.be.instanceOf(PdfTextExtractionError);
    expect(failure.reason).to.equal("no_text_layer");
    expect(failure.message).not.to.contain("OCR unavailable");
    expect(failure.message).to.contain("scanned/image-only PDF?");
  });

  it("does not attempt OCR when the fallback is explicitly disabled", async function () {
    const failure = await extractPdfText(attachment, {
      filePath: "/storage/SCAN0001/scan.pdf",
      processor: worker(""),
      ocr: null,
    }).catch((e) => e);
    expect(failure).to.be.instanceOf(PdfTextExtractionError);
    expect(failure.reason).to.equal("no_text_layer");
  });

  it("never calls OCR for a PDF that already has a text layer", async function () {
    const ocr = ocrStub({
      text: "should not be used",
      provider: "deepseek",
      pages: 1,
      warnings: [],
    });
    const result = await extractPdfText(attachment, {
      filePath: "/storage/SCAN0001/text.pdf",
      processor: worker("Real body text extracted from the pdf worker."),
      ocr,
    });
    expect(ocr.calls).to.equal(0);
    expect(result.source).to.equal("pdf_worker");
    expect(result.text).to.contain("Real body text");
  });

  it("falls back to the no-text-layer error when OCR yields only whitespace", async function () {
    const ocr = ocrStub({
      text: "   \n\n  ",
      provider: "deepseek",
      pages: 1,
      warnings: [],
    });
    const failure = await extractPdfText(attachment, {
      filePath: "/storage/SCAN0001/scan.pdf",
      processor: worker(""),
      ocr,
    }).catch((e) => e);
    expect(failure).to.be.instanceOf(PdfTextExtractionError);
    expect(failure.reason).to.equal("no_text_layer");
  });

  it("does not run OCR without a file path", async function () {
    const ocr = ocrStub({
      text: "text",
      provider: "deepseek",
      pages: 1,
      warnings: [],
    });
    const failure = await extractPdfText(attachment, {
      filePath: null,
      processor: worker(""),
      ocr,
    }).catch((e) => e);
    expect(ocr.calls).to.equal(0);
    expect(failure).to.be.instanceOf(PdfTextExtractionError);
  });
});
