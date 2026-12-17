import { expect } from "chai";
import {
  PdfTextExtractionError,
  isNoTextLayerPdfError,
  noTextLayerMessage,
} from "../src/modules/pdfExtractionErrors.ts";

describe("PDF extraction error classification", function () {
  it("explains that an empty worker result means a missing text layer", function () {
    const error = new PdfTextExtractionError(
      "no_text_layer",
      "SCAN0001",
      noTextLayerMessage("SCAN0001"),
    );

    expect(error.message).to.contain("no text layer");
    expect(error.message).to.contain("scanned");
    expect(error.message).to.contain("SCAN0001");
    expect(isNoTextLayerPdfError(error)).to.equal(true);
  });

  it("treats the worker's empty-result error as a no-text-layer case", function () {
    expect(
      isNoTextLayerPdfError(
        new Error("PDF text extraction returned empty result"),
      ),
    ).to.equal(true);
  });

  it("does not classify genuine extraction errors as no-text-layer", function () {
    expect(
      isNoTextLayerPdfError(new Error("PDF worker error: invalid PDF")),
    ).to.equal(false);
    expect(
      isNoTextLayerPdfError(
        new PdfTextExtractionError(
          "extraction_failed",
          "BAD00001",
          "PDF attachment BAD00001 could not be extracted: boom",
        ),
      ),
    ).to.equal(false);
    expect(
      isNoTextLayerPdfError(
        new PdfTextExtractionError(
          "missing_source",
          "NOPATH01",
          "PDF attachment NOPATH01 has neither a readable file path nor a Zotero full-text cache",
        ),
      ),
    ).to.equal(false);
  });
});
