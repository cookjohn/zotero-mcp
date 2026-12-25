import { expect } from "chai";
import {
  buildRelevance,
  cutText,
  estimateTokens,
  fitEntries,
  parseColors,
  parseTypes,
} from "../src/modules/annotationQuery.ts";
import { parseCount } from "../src/modules/searchQuery.ts";

describe("annotation queries", function () {
  it("reads types and refuses unknown ones", function () {
    expect(parseTypes(undefined)).to.equal(undefined);
    expect(parseTypes([])).to.equal(undefined);
    expect([...parseTypes('["ink","note"]')!]).to.deep.equal(["ink", "note"]);
    expect(() => parseTypes(["underline"])).to.throw(/Unknown annotation type: underline/);
  });

  it("matches colors by exact name or code", function () {
    expect([...parseColors(["Yellow", "红色", "FFD400", "#123abc"])!]).to.deep.equal([
      "#ffd400",
      "#ff6666",
      "#123abc",
    ]);
    // "disagree" used to match green through "agree"
    expect(() => parseColors(["disagree"])).to.throw(/Unknown color "disagree"/);
  });

  it("treats 0 and empty counts as left out", function () {
    expect(parseCount(0, "limit")).to.equal(undefined);
    expect(parseCount("", "limit")).to.equal(undefined);
    expect(parseCount("25", "limit")).to.equal(25);
    expect(() => parseCount(-1, "limit")).to.throw(/limit/);
    expect(() => parseCount("many", "limit")).to.throw(/limit/);
  });

  it("ranks the phrase above separate words", function () {
    const relevance = buildRelevance("critical thinking of students");
    expect(relevance("On Critical Thinking of  students")).to.equal(1);
    expect(relevance("students who avoid critical work")).to.be.closeTo((0.7 * 2) / 3, 1e-9);
    expect(relevance("a matter of taste")).to.equal(0);
    expect(buildRelevance("批判性思维")("关于批判性 思维的研究")).to.equal(1);
    expect(buildRelevance("the")("the end")).to.equal(1);
  });

  it("counts Chinese characters as tokens of their own", function () {
    expect(estimateTokens("批判性思维")).to.equal(5);
    expect(estimateTokens("abcdefgh")).to.equal(2);
  });

  it("cuts at a sentence end and never inside a character", function () {
    expect(cutText("short", 10)).to.equal("short");
    expect(cutText("First sentence. Second one", 20)).to.equal("First sentence.…");
    expect(cutText("ab😀cd", 3)).to.equal("ab…");
  });

  it("stops at the token budget without skipping entries", function () {
    const entries = [40, 4000, 40].map((length) => ({ content: "x".repeat(length) }));
    const first = fitEntries(entries, { maxChars: 0, maxTokens: 100 });
    expect(first.entries).to.have.length(1);
    const rest = fitEntries(entries.slice(1), { maxChars: 0, maxTokens: 100 });
    expect(rest.entries).to.have.length(1);
    expect(rest.entries[0]).to.include({ truncated: true, contentLength: 4000 });
    expect(rest.tokens).to.be.at.most(110);
  });

  it("cuts long entries to the limit of the mode", function () {
    const { entries } = fitEntries(
      [{ content: "y".repeat(600), comment: "z".repeat(900) }, { content: "ok" }],
      { maxChars: 500, maxTokens: 10_000 },
    );
    expect(entries[0].content).to.have.length(501);
    expect(entries[0].comment).to.have.length(501);
    expect(entries[1]).to.deep.equal({ content: "ok" });
  });
});
