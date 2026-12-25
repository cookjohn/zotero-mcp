import { expect } from "chai";
import { clearAttachmentTextCache } from "../src/modules/attachmentText.ts";
import { UnifiedContentExtractor } from "../src/modules/unifiedContentExtractor.ts";

const PREFIX = "extensions.zotero.zotero-mcp-plugin.";
const DOCX =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const STUBBED = ["ztoolkit", "Zotero", "IOUtils"] as const;

describe("UnifiedContentExtractor", function () {
  const globals = globalThis as Record<string, any>;
  let saved: Array<PropertyDescriptor | undefined> = [];
  let files: Record<string, string>;
  let items: Record<number, any>;
  let loaded: Set<number>;
  let prefs: Record<string, unknown>;
  let extractor: UnifiedContentExtractor;

  function attachment(
    id: number,
    key: string,
    contentType: string,
    filename: string,
    options: { file?: string; cache?: string } = {},
  ) {
    if (options.cache) files[`cache/${key}`] = options.cache;
    if (options.file) files[`files/${key}`] = options.file;
    items[id] = {
      id,
      key,
      libraryID: 1,
      attachmentContentType: contentType,
      attachmentFilename: filename,
      getFilePath: () => (options.file ? `files/${key}` : false),
      isAttachment: () => true,
      isNote: () => false,
      getDisplayTitle: () => filename,
    };
  }

  function note(id: number, key: string, html: string) {
    items[id] = {
      id,
      key,
      isNote: () => true,
      isAttachment: () => false,
      getNote: () => html,
      getNoteTitle: () => "A note",
      dateModified: "",
    };
  }

  function regularItem(id: number, key: string, children: number[], notes: number[] = []) {
    items[id] = {
      id,
      key,
      isNote: () => false,
      isAttachment: () => false,
      getDisplayTitle: () => "An item",
      getField: (field: string) => (field === "abstractNote" ? "The abstract." : ""),
      getAttachments: () => children,
      getNotes: () => notes,
    };
  }

  /** `count` pages in the format of Zotero's cache; line m of page n starts with "PnLm ". */
  function pdfText(count: number, linesPerPage = 3): string {
    return Array.from({ length: count }, (_, p) =>
      Array.from({ length: linesPerPage }, (_, l) => {
        const word = [...String(p * linesPerPage + l)].map((d) => "abcdefghij"[+d]).join("");
        return `P${p + 1}L${l + 1} body ${word} text here.`;
      }).join("\n"),
    ).join("\n\n\f");
  }

  beforeEach(function () {
    saved = STUBBED.map((name) => Object.getOwnPropertyDescriptor(globalThis, name));
    files = {};
    items = {};
    loaded = new Set();
    prefs = {};
    clearAttachmentTextCache();
    globals.ztoolkit = { log: () => undefined, getGlobal: () => globals.Zotero };
    globals.IOUtils = {
      exists: async (path: string) => path in files,
      stat: async () => ({ size: 1, lastModified: 1 }),
    };
    globals.Zotero = {
      version: "9.0",
      Libraries: { userLibraryID: 1 },
      Prefs: { get: (key: string) => prefs[key], set: () => undefined },
      Items: {
        getByLibraryAndKeyAsync: async (_lib: number, key: string) =>
          Object.values(items).find((item) => item.key === key) ?? false,
        getAsync: async (ids: number[]) => {
          ids.forEach((id) => loaded.add(id));
          return ids.map((id) => items[id]);
        },
        get: (id: number) => {
          if (!loaded.has(id)) throw new Error(`Item ${id} not yet loaded`);
          return items[id];
        },
        loadDataTypes: async () => undefined,
      },
      File: { getContentsAsync: async (path: string) => files[path] },
      Fulltext: {
        getItemCacheFile: (item: any) => ({ path: `cache/${item.key}` }),
        isFullyIndexed: async () => true,
      },
    };
    extractor = new UnifiedContentExtractor();
  });

  afterEach(function () {
    STUBBED.forEach((name, i) => {
      const descriptor = saved[i];
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globals[name];
    });
  });

  it("reads a long PDF window by window without gaps", async function () {
    attachment(1, "PDF", "application/pdf", "a.pdf", { cache: pdfText(300) });
    const whole = await extractor.getAttachmentContent("PDF", { mode: "complete" });
    expect(whole.truncated).to.equal(false);
    let joined = "";
    let offset: number | undefined = 0;
    while (offset !== undefined) {
      const part: any = await extractor.getAttachmentContent("PDF", { mode: "standard", offset });
      expect(part.length).to.be.at.most(3000);
      expect(part.originalLength).to.equal(whole.length);
      joined += part.content;
      offset = part.nextOffset;
    }
    expect(joined === whole.content).to.equal(true);
  });

  it("honours an explicit limit in every mode, for any length", async function () {
    attachment(1, "PDF", "application/pdf", "a.pdf", { cache: pdfText(900) });
    for (const mode of ["minimal", "standard", "complete"]) {
      const part = await extractor.getAttachmentContent("PDF", { mode, limit: 20000 });
      expect(part.length, mode).to.be.within(16000, 20000);
    }
  });

  it("applies the custom mode settings", async function () {
    attachment(1, "PDF", "application/pdf", "a.pdf", { cache: pdfText(900) });
    prefs[`${PREFIX}content.mode`] = "custom";
    prefs[`${PREFIX}custom.maxContentLength`] = 10000;
    const part = await extractor.getAttachmentContent("PDF");
    expect(part.length).to.be.within(8000, 10000);
  });

  it("continues very long texts in complete mode", async function () {
    attachment(1, "PDF", "application/pdf", "a.pdf", { cache: pdfText(500, 40) });
    const part = await extractor.getAttachmentContent("PDF", { mode: "complete" });
    expect(part.length).to.be.at.most(300_000);
    expect(part.nextOffset).to.equal(part.length);
  });

  it("reads PDF pages regardless of the mode length", async function () {
    attachment(1, "PDF", "application/pdf", "a.pdf", { cache: pdfText(20, 60) });
    const part = await extractor.getAttachmentContent("PDF", { mode: "minimal", pages: "3-4" });
    expect(part.content.startsWith("P3L1 ")).to.equal(true);
    expect(part.content.trim().endsWith("text here.")).to.equal(true);
    expect(part.content).to.contain("P4L60 ").and.not.contain("P5L1 ");
    expect(part.pages).to.deep.equal({ from: 3, to: 4, total: 20 });
  });

  it("rejects unusable positions with a clear message", async function () {
    attachment(1, "PDF", "application/pdf", "a.pdf", { cache: pdfText(3) });
    attachment(2, "TWO", "application/pdf", "b.pdf", { cache: pdfText(3) });
    regularItem(9, "ITEM", [1, 2]);
    const failures: Array<[Promise<any>, RegExp]> = [
      [extractor.getAttachmentContent("PDF", { pages: "9" }), /3 page/],
      [extractor.getAttachmentContent("PDF", { offset: 1, pages: "1" }), /not both/],
      [extractor.getAttachmentContent("PDF", { limit: 0 }), /positive integer/],
      [extractor.getAttachmentContent("PDF", { offset: NaN }), /non-negative/],
      [extractor.getItemContent("ITEM", { offset: 10 }), /PDF \(a\.pdf\), TWO \(b\.pdf\)/],
    ];
    for (const [promise, pattern] of failures) {
      let message = "";
      await promise.catch((error: Error) => (message = error.message));
      expect(message).to.match(pattern);
    }
  });

  it("reads EPUBs and PDFs without a local file from Zotero's index", async function () {
    attachment(1, "EPUB", "application/epub+zip", "b.epub", { file: "zip", cache: "Epub text." });
    attachment(2, "GONE", "application/pdf", "c.pdf", { cache: "Indexed text." });
    expect((await extractor.getAttachmentContent("EPUB")).content).to.equal("Epub text.");
    expect((await extractor.getAttachmentContent("GONE")).content).to.equal("Indexed text.");
  });

  it("names every attachment it could not read", async function () {
    attachment(1, "DOCX", DOCX, "d.docx", { file: "PK\u0003\u0004" });
    attachment(2, "EPUB", "application/epub+zip", "e.epub", { file: "zip" });
    attachment(3, "GONE", "text/plain", "f.txt");
    attachment(4, "TEXT", "text/markdown", "g.md", { file: "# Title" });
    regularItem(9, "ITEM", [1, 2, 3, 4]);
    const result = await extractor.getItemContent("ITEM", { mode: "complete" });
    expect(result.content.attachments.map((a: any) => a.attachmentKey)).to.deep.equal(["TEXT"]);
    expect(
      result.metadata.skippedAttachments?.map((s) => [s.attachmentKey, s.reason]),
    ).to.deep.equal([
      ["DOCX", "unsupported_type"],
      ["EPUB", "not_indexed"],
      ["GONE", "file_missing"],
    ]);
    const text = extractor.convertToText(result);
    expect(text).to.contain("# Title").and.contain("d.docx): [No text:");

    const single = await extractor.getAttachmentContent("DOCX");
    expect(single).to.include({ content: "", reason: "unsupported_type" });
    expect(extractor.convertToText(single)).to.match(/^\[No text: /);
  });

  it("limits notes and only repeats their markup when it is complete", async function () {
    note(1, "NOTE", `<p>${"A sentence here. ".repeat(2000)}</p>`);
    note(2, "TINY", "<p>Short.</p>");
    const cut = (await extractor.getItemContent("NOTE", { mode: "minimal" })).content.notes[0];
    expect(cut.length).to.be.at.most(500);
    expect(cut).to.not.have.property("htmlContent");
    expect(cut.nextOffset).to.equal(cut.length);
    const rest = await extractor.getItemContent("NOTE", { mode: "minimal", offset: cut.nextOffset });
    expect(rest.content.notes[0].offset).to.equal(cut.length);
    const tiny = (await extractor.getItemContent("TINY", { mode: "complete" })).content.notes[0];
    expect(tiny.htmlContent).to.equal("<p>Short.</p>");
  });

  it("tells text readers how to continue", async function () {
    attachment(1, "PDF", "application/pdf", "a.pdf", { cache: pdfText(300) });
    const text = extractor.convertToText(await extractor.getAttachmentContent("PDF", { mode: "minimal" }));
    expect(text).to.match(/Continue with attachmentKey="PDF", offset=\d+\.\]$/);
  });
});
