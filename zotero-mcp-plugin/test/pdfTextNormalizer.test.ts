import { expect } from "chai";
import { normalizePdfText } from "../src/modules/pdfTextNormalizer.ts";

/** Same shape as Zotero's worker output: \n per paragraph, \n\n\f per page. */
function pages(...bodies: string[]): string {
  return bodies.join("\n\n\f").trim();
}

describe("normalizePdfText", function () {
  it("keeps line breaks and page boundaries", function () {
    const { text, pageStarts } = normalizePdfText(
      pages("First paragraph.\nSecond paragraph.", "Next page."),
    );
    expect(text).to.equal("First paragraph.\nSecond paragraph.\n\nNext page.");
    expect(pageStarts.map((start) => text.slice(start, start + 5))).to.deep.equal(
      ["First", "Next "],
    );
  });

  it("removes spaces inside CJK words but not around Latin text", function () {
    expect(normalizePdfText("深度学 习 在 医 学 中 的 应 用").text).to.equal(
      "深度学习在医学中的应用",
    );
    expect(normalizePdfText("使用 CNN 模型，准确率 达 95 %").text).to.equal(
      "使用 CNN 模型，准确率达 95 %",
    );
    expect(normalizePdfText("深い 学習 の 応用です").text).to.equal(
      "深い学習の応用です",
    );
    expect(normalizePdfText("딥 러닝 모델").text).to.equal("딥 러닝 모델");
  });

  it("keeps the spaces of author lists", function () {
    expect(normalizePdfText("张三 李四 欧阳小明").text).to.equal(
      "张三 李四 欧阳小明",
    );
  });

  it("removes running headers, footers and advancing page numbers", function () {
    const raw = pages(
      ...Array.from(
        { length: 6 },
        (_, i) =>
          `Journal of Tests\nBody of page ${"abcdef"[i]}. ${"Findings and discussion. ".repeat(8)}\n- ${i + 41} -`,
      ),
    );
    const { text, pageStarts } = normalizePdfText(raw);
    expect(text).to.not.contain("Journal of Tests");
    expect(text).to.not.match(/\d/);
    expect(pageStarts).to.have.length(6);
  });

  it("handles different headers on odd and even pages", function () {
    const raw = pages(
      ...Array.from(
        { length: 8 },
        (_, i) =>
          `${i % 2 ? "Smith et al." : "Short title"}\nBody ${"abcdefgh"[i]}. ${"Findings and discussion. ".repeat(8)}`,
      ),
    );
    expect(normalizePdfText(raw).text).to.not.match(/Smith|Short title/);
  });

  it("keeps numbers and repeated lines that are not page furniture", function () {
    const raw = pages(
      ...["7", "7", "19", "7", "3"].map((n, i) => `${n}\nRow ${"abcde"[i]}\nend ${"vwxyz"[i]}`),
    );
    expect(normalizePdfText(raw).text.match(/^\d+$/gm)).to.deep.equal([
      "7",
      "7",
      "19",
      "7",
      "3",
    ]);
    const middle = pages(
      ...Array.from({ length: 5 }, (_, i) => `a${i}x${"abcde"[i]}\nq${"abcde"[i]}\nNote\nr${"abcde"[i]}\nz${"abcde"[i]}`),
    );
    expect(normalizePdfText(middle).text.match(/Note/g)).to.have.length(5);
  });

  it("leaves forms alone whose pages all look the same", function () {
    const raw = pages(
      ...Array.from({ length: 6 }, (_, i) => `Record ${i + 3}\nName: none\nStatus ${i} ok`),
    );
    expect(normalizePdfText(raw).text.match(/Record \d/g)).to.have.length(6);
  });

  it("does not strip repeated lines from short documents", function () {
    expect(normalizePdfText(pages("Title\nBody a.", "Title\nBody b.")).text).to.equal(
      "Title\nBody a.\n\nTitle\nBody b.",
    );
  });

  it("aligns empty pages with the text that follows", function () {
    const { text, pageStarts } = normalizePdfText("One.\n\n\f\n\n\fThree.");
    expect(text).to.equal("One.\n\nThree.");
    expect(pageStarts).to.deep.equal([0, 6, 6]);
  });

  it("joins words hyphenated across lines", function () {
    expect(normalizePdfText("inter-\nnational COVID-\n19").text).to.equal(
      "international COVID-\n19",
    );
  });

  it("returns nothing for blank input", function () {
    expect(normalizePdfText(" \n\f \n")).to.deep.equal({ text: "", pageStarts: [] });
    expect(normalizePdfText("")).to.deep.equal({ text: "", pageStarts: [] });
  });

  it("keeps paragraph breaks of OCR text", function () {
    expect(normalizePdfText("\n\nOne.\n\n\n\nTwo.\nThree.\n\n").text).to.equal(
      "One.\n\nTwo.\nThree.",
    );
  });
});
