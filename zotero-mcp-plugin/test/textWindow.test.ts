import { expect } from "chai";
import {
  parsePageRange,
  selectTextWindow,
} from "../src/modules/textWindow.ts";

const TEXT = "One. Two.\n\nThree. Four.\n\nFive.";
const PAGES = [0, 11, 25];

describe("selectTextWindow", function () {
  it("returns everything without a limit", function () {
    const window = selectTextWindow(TEXT, PAGES);
    expect(window.content).to.equal(TEXT);
    expect(window.truncated).to.equal(false);
    expect(window).to.not.have.property("nextOffset");
    expect(window.pages).to.deep.equal({ from: 1, to: 3, total: 3 });
  });

  it("covers the text exactly when following nextOffset", function () {
    const text = Array.from({ length: 400 }, (_, i) =>
      i % 7 === 0 ? `第${i}句讨论了结果。\n\n` : `Sentence ${i} is here. 😀`,
    ).join("");
    for (const limit of [1, 2, 37, 500, 5000]) {
      let offset: number | undefined = 0;
      let joined = "";
      while (offset !== undefined) {
        const window = selectTextWindow(text, [], { offset, limit });
        expect(window.content.length).to.be.greaterThan(0);
        joined += window.content;
        offset = window.nextOffset;
      }
      expect(joined === text, `limit ${limit}`).to.equal(true);
    }
  });

  it("prefers a paragraph or sentence boundary near the limit", function () {
    const text = `${"a".repeat(85)}. ${"b".repeat(50)}`;
    expect(selectTextWindow(text, [], { limit: 100 }).nextOffset).to.equal(87);
  });

  it("selects pages and lets a long page be continued", function () {
    const second = selectTextWindow(TEXT, PAGES, { pages: { from: 2, to: 2 } });
    expect(second.content.trim()).to.equal("Three. Four.");
    expect(second.pages).to.deep.equal({ from: 2, to: 2, total: 3 });
    expect(second).to.not.have.property("nextOffset");
    const cut = selectTextWindow(TEXT, PAGES, { pages: { from: 2, to: 9 }, limit: 8 });
    expect(cut.nextOffset).to.be.greaterThan(11);
  });

  it("reports unusable requests", function () {
    expect(() => selectTextWindow(TEXT, [], { pages: { from: 1, to: 1 } })).to.throw(/not available/);
    expect(() => selectTextWindow(TEXT, PAGES, { pages: { from: 4, to: 4 } })).to.throw(/3 page/);
    expect(() => selectTextWindow(TEXT, PAGES, { offset: 999 })).to.throw(/past the end/);
    expect(() => selectTextWindow(TEXT, PAGES, { offset: -1 })).to.throw(/non-negative/);
  });

  it("parses page ranges", function () {
    expect(parsePageRange("3-7")).to.deep.equal({ from: 3, to: 7 });
    expect(parsePageRange(5)).to.deep.equal({ from: 5, to: 5 });
    for (const bad of ["0", "7-3", "a", "", "1,2"]) {
      expect(() => parsePageRange(bad), bad).to.throw(/Invalid pages/);
    }
  });
});
