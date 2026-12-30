import { expect } from "chai";
import { isSameModel } from "../src/modules/semantic/modelName.ts";
import { parseSemanticSearchArguments } from "../src/modules/semantic/searchArguments.ts";

describe("arguments of the semantic tools", function () {
  it("leaves out what the client left out", function () {
    const none = { topK: undefined, minScore: undefined, language: undefined, rerank: undefined };
    expect(parseSemanticSearchArguments({})).to.deep.equal(none);
    expect(parseSemanticSearchArguments({ topK: null, minScore: null, language: "", rerank: null })).to.deep.equal(none);
    expect(parseSemanticSearchArguments({ topK: 0 })).to.deep.equal(none);
  });

  it("accepts numbers as text and limits topK", function () {
    expect(parseSemanticSearchArguments({ topK: "5", minScore: "0.5", language: "zh" })).to.deep.equal({
      topK: 5,
      minScore: 0.5,
      language: "zh",
      rerank: undefined,
    });
    expect(parseSemanticSearchArguments({ topK: 100000, minScore: 0 })).to.include({ topK: 200, minScore: 0 });
  });

  it("accepts rerank as a boolean or as text", function () {
    for (const [value, expected] of [[true, true], ["true", true], [false, false], ["false", false]]) {
      expect(parseSemanticSearchArguments({ rerank: value }).rerank).to.equal(expected);
    }
  });

  it("refuses values that mean nothing", function () {
    for (const args of [{ topK: -1 }, { topK: 1.5 }, { minScore: 50 }, { minScore: "high" }, { language: "fr" }, { rerank: "yes" }]) {
      expect(() => parseSemanticSearchArguments(args), JSON.stringify(args)).to.throw();
    }
  });
});

describe("isSameModel", function () {
  it("ignores how a provider spells the name", function () {
    expect(isSameModel("BAAI/bge-m3", "bge-m3:latest")).to.equal(true);
    expect(isSameModel("Qwen/Qwen3-Embedding-0.6B", "qwen3-embedding:0.6b")).to.equal(true);
  });

  it("tells versions and sizes apart", function () {
    expect(isSameModel("nvidia/nemotron-3-embed-1b", "nvidia/nemotron-3.5-embed-1b")).to.equal(false);
    expect(isSameModel("text-embedding-3-small", "text-embedding-3-large")).to.equal(false);
    expect(isSameModel("qwen3-embedding:0.6b", "qwen3-embedding:8b")).to.equal(false);
  });
});
