import { expect } from "chai";
import { limitPdfText, parsePdfLimit } from "../src/modules/semantic/fullTextLimit.ts";

describe("Semantic PDF indexing limit", function () {
  const longText = "中".repeat(50_001);

  it("keeps the existing 50,000 character default", function () {
    expect(limitPdfText(longText, undefined)).to.have.length(50_000);
  });

  it("accepts numeric and saved string values, including zero", function () {
    expect(limitPdfText(longText, 0)).to.equal(longText);
    expect(limitPdfText(longText, "0")).to.equal(longText);
    expect(limitPdfText("第一篇", 2)).to.equal("第一");
    expect(limitPdfText("第二篇", "2")).to.equal("第二");
    expect(parsePdfLimit("2147483647")).to.equal(2147483647);
  });

  it("rejects malformed preferences without accidentally lifting the cap", function () {
    for (const value of ["", "  ", null, false, -1, 0.4, "0oops", "1e5", 2147483648]) {
      expect(parsePdfLimit(value)).to.equal(undefined);
      expect(limitPdfText(longText, value)).to.have.length(50_000);
    }
  });
});
