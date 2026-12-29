import { expect } from "chai";
import { TextFormatter } from "../src/modules/textFormatter.ts";

describe("TextFormatter.htmlToText", function () {
  it("keeps paragraphs that end with punctuation apart", function () {
    expect(TextFormatter.htmlToText("<p>First.</p><p>Second!</p><p>Third</p>")).to.equal(
      "First.\n\nSecond!\n\nThird",
    );
  });

  it("decodes entities exactly once", function () {
    expect(
      TextFormatter.htmlToText("<p>A &amp; B&nbsp;&lt; 5 &#8211; &#x4E2D; &amp;lt; &bogus;</p>"),
    ).to.equal("A & B < 5 – 中 &lt; &bogus;");
  });

  it("does not change the case of headings", function () {
    expect(TextFormatter.htmlToText("<h2>mRNA and pH</h2><p>x</p>")).to.equal(
      "===== mRNA and pH =====\n\nx",
    );
  });
});
