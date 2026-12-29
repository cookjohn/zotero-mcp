import { expect } from "chai";
import { markdownToNoteHtml } from "../src/modules/noteMarkdown.ts";

/** Whitespace between tags has no meaning in a note. */
const convert = (markdown: string) =>
  markdownToNoteHtml(markdown).replace(/>\n+</g, "><").replace(/\n+</g, "<");

describe("markdownToNoteHtml", function () {
  it("keeps code exactly as written", function () {
    const code = "# comment\na * b * c < d\n\n  x = '**y**'";
    expect(markdownToNoteHtml("```python\n" + code + "\n```")).to.equal(
      "<pre># comment\na * b * c &lt; d\n\n  x = '**y**'</pre>",
    );
    expect(convert("use `a*b*c` here")).to.equal(
      "<p>use <code>a*b*c</code> here</p>",
    );
  });

  it("converts nested and spaced lists, tables and quotes", function () {
    expect(convert("- one\n  - sub\n- two")).to.equal(
      "<ul><li>one<ul><li>sub</li></ul></li><li>two</li></ul>",
    );
    expect(convert("1. A\n\n2. B").match(/<ol>/g)).to.have.length(1);
    expect(convert("* first *important* point")).to.equal(
      "<ul><li>first <em>important</em> point</li></ul>",
    );
    expect(convert("| a | b |\n|---|---|\n| 1 | 2 |")).to.contain("<td>2</td>");
    expect(convert("> quote")).to.equal("<blockquote><p>quote</p></blockquote>");
    expect(convert("- [ ] a\n- [x] b")).to.contain("☐ a").and.contain("☑ b");
  });

  it("writes formulas the way the note editor stores them", function () {
    expect(convert("$a*b*c$ and \\(x_1\\)")).to.equal(
      '<p><span class="math">$a*b*c$</span> and <span class="math">$x_1$</span></p>',
    );
    expect(convert("$$\na < b\n$$\nafter")).to.equal(
      '<pre class="math">$$a &lt; b$$</pre><p>after</p>',
    );
    expect(convert("costs $5 and $6, or $5-$6")).to.equal(
      "<p>costs $5 and $6, or $5-$6</p>",
    );
  });

  it("leaves plain asterisks alone and handles bold in Chinese text", function () {
    expect(convert("2 * 3 = 6 and 4 * 5")).to.equal("<p>2 * 3 = 6 and 4 * 5</p>");
    expect(convert("**注意：**后面*强调*")).to.equal(
      "<p><strong>注意：</strong>后面<em>强调</em></p>",
    );
    expect(convert("**a [b](https://c.d)** and ***e***")).to.equal(
      '<p><strong>a <a href="https://c.d">b</a></strong> and <em><strong>e</strong></em></p>',
    );
  });

  it("keeps links with brackets and turns images into links", function () {
    const doi = "https://doi.org/10.1016/S0140-6736(20)30183-5";
    expect(convert(`[x](${doi})`)).to.equal(`<p><a href="${doi}">x</a></p>`);
    expect(convert("![图](https://e.com/a.png)")).to.equal(
      '<p><a href="https://e.com/a.png">图</a></p>',
    );
  });

  it("keeps note HTML and shows other tags as text", function () {
    const html = "<p>a</p>\n\n<ul><li>b</li></ul>";
    expect(markdownToNoteHtml(html)).to.equal(html);
    const pre = "<pre>x\n\ny **z**</pre>";
    expect(markdownToNoteHtml(pre)).to.equal(pre);
    expect(convert("<p>a</p>\n\n## H")).to.equal("<p>a</p><h2>H</h2>");
    expect(convert("Hello <b>x</b>, vector<int> & 1 < 2")).to.equal(
      "<p>Hello <b>x</b>, vector&lt;int> &amp; 1 &lt; 2</p>",
    );
    expect(convert("<script>alert(1)</script>")).to.not.contain("<script");
  });

  it("keeps single line breaks and empty input", function () {
    expect(convert("a\nb\n\nc")).to.equal("<p>a<br>b</p><p>c</p>");
    expect(markdownToNoteHtml("")).to.equal("");
  });
});
