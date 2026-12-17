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
});
