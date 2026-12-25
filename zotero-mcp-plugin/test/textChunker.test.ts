import { expect } from "chai";
import { TextChunker } from "../src/modules/semantic/textChunker.ts";

function longBody(paragraphs = 30): string {
  return Array.from({ length: paragraphs }, (_, i) => {
    const n = i + 1;
    return (
      `Paragraph ${n}. This is a detailed discussion of the topic with ` +
      `enough prose to be useful for semantic indexing. It explains the ` +
      `background, method, evidence, and implications for later sections.`
    );
  }).join("\n\n");
}

function joined(chunker: TextChunker, text: string): string {
  return chunker.chunk(text).join("\n\n");
}

describe("TextChunker document structure detection", function () {
  const savedZtoolkit = Object.getOwnPropertyDescriptor(globalThis, "ztoolkit");

  beforeEach(function () {
    (globalThis as Record<string, unknown>).ztoolkit = { log: () => undefined };
  });

  afterEach(function () {
    if (savedZtoolkit) {
      Object.defineProperty(globalThis, "ztoolkit", savedZtoolkit);
    } else {
      delete (globalThis as Record<string, unknown>).ztoolkit;
    }
  });

  it("does not treat an ordinary use of 'abstract' as the abstract section", function () {
    const chunker = new TextChunker();
    const marker = "TAIL_MARKER_FALSE_ABSTRACT with enough surrounding text to form a real paragraph";
    const text = [
      "Book Title",
      "",
      "1. Introduction",
      "2. Method",
      "",
      "In this chapter we abstract the core idea into a compact model that explains the observed behavior in enough detail for the reader.",
      "",
      longBody(),
      "",
      marker,
    ].join("\n");

    const output = joined(chunker, text);

    expect(output).to.contain(marker);
    expect(output.length).to.be.greaterThan(text.length * 0.6);
    const metadata = chunker.chunkWithMetadata(text);
    expect(metadata.some((c) => c.type === "abstract")).to.equal(false);
  });

  it("does not end the body at a 'Bibliography' entry in the table of contents", function () {
    const chunker = new TextChunker();
    const marker = "TAIL_MARKER_FALSE_REFERENCES with enough surrounding text to form a real paragraph";
    const text = [
      "Book Title",
      "",
      "Bibliography",
      "",
      longBody(),
      "",
      marker,
    ].join("\n");

    const output = joined(chunker, text);

    expect(output).to.contain(marker);
    expect(output.length).to.be.greaterThan(text.length * 0.6);
    const metadata = chunker.chunkWithMetadata(text);
    expect(metadata.some((c) => c.type === "references")).to.equal(false);
  });

  it("uses the real references heading near the end, not an earlier TOC entry", function () {
    const chunker = new TextChunker();
    const bodyMarker = "BODY_MARKER_BEFORE_REFS with enough surrounding text to form a real paragraph";
    const refMarker = "UNIQUE_REFERENCE_ENTRY with enough surrounding text to form a real reference entry";
    const text = [
      "Book Title",
      "",
      "Bibliography",
      "",
      longBody(),
      "",
      bodyMarker,
      "",
      "References",
      "",
      `[1] ${refMarker}`,
    ].join("\n");

    const output = joined(chunker, text);

    expect(output).to.contain(bodyMarker);
    expect(output).not.to.contain(refMarker);
  });

  it("still detects a genuine abstract near the start of the document", function () {
    const chunker = new TextChunker();
    const text = [
      "A Study of Something",
      "",
      "Abstract",
      "This paper studies the problem in detail and presents a complete evaluation of the proposed method for readers.",
      "",
      "1. Introduction",
      "",
      longBody(),
      "",
      "GENUINE_ABSTRACT_TAIL with enough surrounding text to form a real paragraph",
    ].join("\n");

    const metadata = chunker.chunkWithMetadata(text);

    expect(metadata.some((c) => c.type === "abstract")).to.equal(true);
    expect(metadata.some((c) => c.type === "section")).to.equal(true);
    expect(metadata.map((c) => c.text).join("\n")).to.contain(
      "GENUINE_ABSTRACT_TAIL with enough surrounding text to form a real paragraph",
    );
  });

  it("falls back to paragraph splitting when all detected sections lie before the body", function () {
    const chunker = new TextChunker();
    const marker = "TAIL_MARKER_FALLBACK with enough surrounding text to form a real paragraph";
    const text = [
      "Book Title",
      "",
      "1. Introduction .......... 1",
      "2. Method ................ 10",
      "",
      "Abstract",
      "This book examines the topic in enough detail to deserve indexing across several chapters of the finished work.",
      "",
      longBody(),
      "",
      marker,
    ].join("\n");

    const output = joined(chunker, text);

    expect(output).to.contain(marker);
    expect(output.length).to.be.greaterThan(text.length * 0.5);
  });

  it("keeps Chinese 摘要 detection working", function () {
    const chunker = new TextChunker();
    const text = [
      "论文标题",
      "",
      "摘要：本文研究一个具体问题，并给出完整的实验分析和讨论，用于验证所提出方法的有效性，同时总结了相关工作的主要贡献和局限性。",
      "",
      "1. 引言",
      "",
      "这是正文部分，包含足够长度的内容来形成可索引的段落。".repeat(20),
    ].join("\n");

    const metadata = chunker.chunkWithMetadata(text);

    expect(metadata.some((c) => c.type === "abstract")).to.equal(true);
  });

  it("keeps short numbered sections instead of dropping them", function () {
    const body = "This paragraph describes the measured outcome in enough detail to be kept. ".repeat(4);
    const text = [
      "Opening paragraph with some context for the reader of this document.",
      "1. Methods",
      "1.1 Setup",
      body,
      "2. Limits",
      "Small sample.",
    ].join("\n");
    const joined = new TextChunker().chunk(text).join("\n");
    for (const part of ["1. Methods", "1.1 Setup", "2. Limits", "Small sample."]) {
      expect(joined).to.contain(part);
    }
  });

  it("skips the bibliography but keeps content that follows it", function () {
    const sentence = "The body explains the experiment and why the result matters to readers. ";
    const body = sentence.repeat(110);
    const refs = Array.from(
      { length: 20 },
      (_, i) => `[${i + 1}] Author ${i}. Cited work number ${i}. Journal, 20${10 + i}.`,
    ).join("\n");
    const appendix = "The appendix describes the questionnaire in plain words. ".repeat(40);
    const text = `${body}\nReferences\n${refs}\n${appendix}`;
    const joined = new TextChunker().chunk(text).join("\n");
    expect(joined).to.not.contain("Cited work number 5.");
    expect(joined).to.contain("questionnaire");
  });

  it("keeps the title and everything else before the abstract", function () {
    const text = [
      "人工智能时代的制度安排",
      "",
      "条目中的摘要写在这里，比正文里的摘要更早出现，搜索时最有用。".repeat(3),
      "",
      "Abstract",
      "This paper studies the problem in detail and presents a complete evaluation for readers.",
      "",
      "1. Introduction",
      longBody(5),
    ].join("\n");
    const output = joined(new TextChunker(), text);
    for (const part of ["人工智能时代的制度安排", "搜索时最有用", "This paper studies", "1. Introduction"]) {
      expect(output).to.contain(part);
    }
  });

  it("indexes texts that are short as a whole", function () {
    expect(new TextChunker().chunk("深度学习综述")).to.deep.equal(["深度学习综述"]);
    expect(new TextChunker().chunk("力学")).to.deep.equal(["力学"]);
    expect(new TextChunker().chunk("1984")).to.deep.equal(["1984"]);
    for (const nothing of ["", "  \n ", "。。。", "-- * --"]) {
      expect(new TextChunker().chunk(nothing), nothing).to.deep.equal([]);
    }
  });

  it("keeps short paragraphs", function () {
    const text = ["Title of the paper", "Short remark.", longBody(3), "Last words."].join("\n\n");
    const output = joined(new TextChunker(), text);
    for (const part of ["Title of the paper", "Short remark.", "Last words."]) expect(output).to.contain(part);
  });

  it("keeps every writing system", function () {
    const texts = {
      Russian: "Глубокое обучение применяется для анализа изображений и текста.",
      Korean: "딥러닝은 이미지와 텍스트 분석에 널리 사용되는 방법이다.",
      Greek: "Η βαθιά μάθηση χρησιμοποιείται για την ανάλυση εικόνων.",
      Arabic: "يستخدم التعلم العميق على نطاق واسع في تحليل الصور والنصوص.",
      Japanese: "ディープラーニングは、がぞうやテキストのぶんせきにひろくつかわれている。",
      Hindi: "गहन शिक्षण का उपयोग छवियों और पाठ के विश्लेषण के लिए किया जाता है।",
      Thai: "การเรียนรู้เชิงลึกถูกใช้อย่างแพร่หลายในการวิเคราะห์ภาพและข้อความ",
    };
    for (const [language, text] of Object.entries(texts)) {
      const output = joined(new TextChunker(), Array(20).fill(text).map((t, i) => `${t} ${i}`).join("\n"));
      expect(output, language).to.contain(text).and.to.contain(`${text} 19`);
    }
  });

  it("drops garbled lines of a PDF with a broken font table", function () {
    const garbled = "ᅩ໛֥؇വކđ൐௴ ࢝م ҕაaׄᄡܱᇿb ࢽ໱ᇑᄪүૅൊ໓ ৵৵ुp ۿ ۱ ؟֩ ି౵თđૄ۱౵თ׻ࣜݖࣚྏ";
    const real = "吴忠文旅蓬勃发展的背后，离不开法治的护航。今年以来，吴忠市立足自然风光、历史文化和法治氛围的独特优势。";
    const output = joined(new TextChunker(), [real, "", ...Array(12).fill(garbled).map((g, i) => `${g}${i}`)].join("\n"));
    expect(output).to.equal(real);
  });

  it("does not tear numbers apart and never exceeds the size by much", function () {
    const text = `${"The value of pi is 3.14159 and e is 2.71828 in version 1.2.3 of the text. ".repeat(20)}${"x".repeat(1200)} ${"无标点的长文本".repeat(200)}`;
    const chunks = new TextChunker().chunk(text);
    expect(chunks.join("")).to.contain("3.14159 and e is 2.71828 in version 1.2.3 of");
    expect(chunks.join("")).to.not.match(/3\. 14|1\. 2/);
    expect(Math.max(...chunks.map((c) => c.length))).to.be.at.most(550);
    // Nothing lost: the long word and one x in each "text"
    expect(chunks.join("").match(/x/g)).to.have.length.at.least(1200 + 20);
  });

  it("handles large texts quickly", function () {
    const text = Array.from({ length: 12000 }, (_, i) => `Предложение номер ${i} о методах, and one more in English.`).join("\n");
    const start = Date.now();
    expect(new TextChunker().chunk(text).length).to.be.greaterThan(1000);
    expect(Date.now() - start).to.be.below(4000);
  });

  it("ignores a references heading that no bibliography follows", function () {
    const sentence = "The body explains the experiment and why the result matters to readers. ";
    const text = `${sentence.repeat(60)}\n参考文献\n${"Closing remarks without any citation at all. ".repeat(40)}`;
    expect(new TextChunker().chunk(text).join("\n")).to.contain("Closing remarks");
  });
});
