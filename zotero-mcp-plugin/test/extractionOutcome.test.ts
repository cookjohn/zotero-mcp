import { expect } from "chai";
import {
  summarizeExtractionOutcomes,
  type AttachmentExtractionOutcome,
} from "../src/modules/semantic/extractionOutcome.ts";

describe("summarizeExtractionOutcomes", function () {
  it("skips one unreadable attachment and keeps the rest indexed", function () {
    const outcomes: AttachmentExtractionOutcome[] = [
      { attachmentKey: "SCAN0001", kind: "empty" },
      { attachmentKey: "TEXT0002", kind: "text", chars: 175388 },
    ];

    const summary = summarizeExtractionOutcomes(outcomes, false);

    expect(summary.pdfExtractionFailed).to.equal(false);
    expect(summary.pdfError).to.equal("");
    expect(summary.warnings).to.have.length(1);
    expect(summary.warnings[0]).to.contain("SCAN0001");
    expect(summary.warnings[0]).to.contain("no text layer");
  });

  it("records a hard attachment failure as a warning when another PDF succeeded", function () {
    const outcomes: AttachmentExtractionOutcome[] = [
      { attachmentKey: "BAD00001", kind: "failed", error: "boom" },
      { attachmentKey: "GOOD0002", kind: "text", chars: 120 },
    ];

    const summary = summarizeExtractionOutcomes(outcomes, false);

    expect(summary.pdfExtractionFailed).to.equal(false);
    expect(summary.pdfError).to.equal("");
    expect(summary.warnings.join(" ")).to.contain("BAD00001");
    expect(summary.warnings.join(" ")).to.contain("skipped");
    expect(summary.warnings.join(" ")).to.contain("boom");
  });

  it("does not fail an image-only-only item", function () {
    const summary = summarizeExtractionOutcomes(
      [{ attachmentKey: "SCAN0001", kind: "empty" }],
      false,
    );

    expect(summary.pdfExtractionFailed).to.equal(false);
    expect(summary.warnings.join(" ")).to.contain("scanned PDF");
  });

  it("still fails an item when every PDF errored and no other text exists", function () {
    const summary = summarizeExtractionOutcomes(
      [{ attachmentKey: "BAD00001", kind: "failed", error: "corrupt file" }],
      false,
    );

    expect(summary.pdfExtractionFailed).to.equal(true);
    expect(summary.pdfError).to.contain("BAD00001");
    expect(summary.pdfError).to.contain("corrupt file");
    expect(summary.warnings.join(" ")).to.contain("corrupt file");
  });

  it("does not fail when a hard PDF error is offset by plain text or annotations", function () {
    const summary = summarizeExtractionOutcomes(
      [{ attachmentKey: "BAD00001", kind: "failed", error: "corrupt file" }],
      true,
    );

    expect(summary.pdfExtractionFailed).to.equal(false);
    expect(summary.warnings.join(" ")).to.contain("skipped");
  });

  it("produces no failure or warnings when every PDF yielded text", function () {
    const summary = summarizeExtractionOutcomes(
      [{ attachmentKey: "GOOD0002", kind: "text", chars: 10 }],
      false,
    );

    expect(summary).to.deep.equal({
      pdfExtractionFailed: false,
      pdfError: "",
      warnings: [],
    });
  });
});
