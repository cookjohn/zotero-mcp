import { expect } from "chai";
import { isFailedResult, serializeToolResult } from "../src/modules/toolResult.ts";

describe("serializeToolResult", function () {
  it("returns text results verbatim instead of as a JSON literal", function () {
    expect(serializeToolResult('line 1\nline "2"')).to.equal('line 1\nline "2"');
    expect(serializeToolResult("")).to.equal("");
  });

  it("pretty-prints small objects and compacts large ones", function () {
    expect(serializeToolResult({ a: 1 })).to.equal('{\n  "a": 1\n}');
    const large = { text: "x".repeat(100_001) };
    expect(serializeToolResult(large)).to.equal(JSON.stringify(large));
  });

  it("does not throw on missing results", function () {
    expect(serializeToolResult(null)).to.equal("null");
    expect(serializeToolResult(undefined)).to.equal("null");
  });
});

describe("isFailedResult", function () {
  it("recognises failures that tools return instead of throwing", function () {
    expect(isFailedResult({ error: "Item not found" })).to.equal(true);
    expect(isFailedResult({ success: false, error: "x" })).to.equal(true);
    expect(isFailedResult({ success: false })).to.equal(true);
  });

  it("leaves successes alone, including those that list partial errors", function () {
    for (const ok of [null, "text", [], { data: [] }, { error: null }]) {
      expect(isFailedResult(ok), JSON.stringify(ok)).to.equal(false);
    }
    expect(isFailedResult({ success: true, error: "1 of 3 skipped" })).to.equal(false);
  });
});
