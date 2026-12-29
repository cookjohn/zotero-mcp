declare const expect: Chai.ExpectStatic;
declare const IOUtils: any;
declare const PathUtils: any;

import { loadFullyIndexedIDs } from "../src/modules/pdfTextExtraction";
import { SemanticSearchService } from "../src/modules/semantic/semanticSearchService";

const PAGES = 130; // More than the 100 pages Zotero indexes by default
const LINES = 45;
const PORT_PREF = "extensions.zotero.zotero-mcp-plugin.mcp.server.port";

/** Minimal text PDF: one Helvetica content stream per page. */
function buildPdf(): Uint8Array {
  const objects: string[] = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${PAGES} /Kids [${Array.from({ length: PAGES }, (_, i) => `${4 + i * 2} 0 R`).join(" ")}] >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  for (let page = 1; page <= PAGES; page++) {
    const lines = Array.from(
      { length: LINES },
      (_, l) =>
        `(Page ${page} line ${l + 1}: the measured value of sample ${page * 100 + l} was recorded and later compared.) Tj T*`,
    );
    const stream = `BT /F1 9 Tf 14 TL 50 780 Td ${lines.join(" ")} ET`;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${objects.length + 2} 0 R >>`,
      `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    );
  }
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((body, i) => {
    const offset = pdf.length;
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return offset;
  });
  const xref = pdf.length;
  pdf +=
    `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` +
    offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("") +
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new TextEncoder().encode(pdf);
}

async function callTool(name: string, args: object): Promise<any> {
  const port = Zotero.Prefs.get(PORT_PREF, true);
  const response = await fetch(`http://127.0.0.1:${port}/mcp`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    }),
  });
  const { result, error } = (await response.json()) as any;
  if (error) throw new Error(error.message);
  return result.content[0].text;
}

const callJson = async (name: string, args: object) =>
  JSON.parse(await callTool(name, args));

describe("content retrieval over HTTP", function () {
  this.timeout(10000);
  let item: Zotero.Item;
  let pdfKey: string;
  let textKey: string;

  async function attach(name: string, bytes: Uint8Array): Promise<string> {
    const path = PathUtils.join(PathUtils.tempDir, `mcp-${Date.now()}-${name}`);
    await IOUtils.write(path, bytes);
    const attachment = await Zotero.Attachments.importFromFile({
      file: path,
      parentItemID: item.id,
    });
    await IOUtils.remove(path);
    return attachment.key;
  }

  before(async function () {
    item = new Zotero.Item("journalArticle");
    item.setField("title", "Content pipeline test");
    await item.saveTx();
    pdfKey = await attach("long.pdf", buildPdf());
    textKey = await attach(
      "wrapped.txt",
      new TextEncoder().encode("本文研究了深度学\n习在医学影像中的应用。"),
    );
  });

  after(async function () {
    await item?.eraseTx();
  });

  it("returns a PDF beyond Zotero's index in exact windows", async function () {
    let offset: number | undefined = 0;
    let text = "";
    const windows: any[] = [];
    while (offset !== undefined) {
      const part = await callJson("get_content", {
        attachmentKey: pdfKey,
        mode: "complete",
        offset,
      });
      windows.push(part);
      text += part.content;
      offset = part.nextOffset;
    }
    expect(windows.length).to.be.greaterThan(1);
    expect(text.length).to.equal(windows[0].originalLength);
    for (const page of [1, 100, 101, PAGES]) {
      expect(text).to.contain(`Page ${page} line ${LINES}:`);
    }
    expect(windows[0].pages.total).to.equal(PAGES);
  });

  it("delivers more than a megabyte in one response", async function () {
    const calls = Array.from({ length: 3 }, () =>
      callJson("get_content", { itemKey: item.key, limit: 5_000_000 }),
    );
    for (const result of await Promise.all(calls)) {
      const pdf = result.content.attachments.find((a: any) => a.attachmentKey === pdfKey);
      expect(pdf.truncated).to.equal(false);
      expect(pdf.length).to.equal(pdf.originalLength);
    }
  });

  it("reads single pages", async function () {
    const text = await callTool("get_content", {
      attachmentKey: pdfKey,
      pages: "120",
      format: "text",
    });
    expect(text.startsWith("Page 120 line 1:")).to.equal(true);
    expect(text).to.not.contain("Page 121 ");
  });

  it("finds phrases across line breaks and gives the page", async function () {
    const wrapped = await callJson("search_fulltext", { q: "深度学习", itemKeys: [item.key] });
    expect(wrapped.results[0].matches[0].attachmentKey).to.equal(textKey);
    const late = await callJson("search_fulltext", {
      q: "value of sample 12000 was",
      itemKeys: [item.key],
    });
    expect(late.results[0].matches[0].page).to.equal(120);
    const library = await callJson("search_fulltext", { q: "深度学习" });
    expect(library.coverage.complete).to.equal(true);
    expect(library.results.map((r: any) => r.itemKey)).to.contain(item.key);
  });

  it("agrees with Zotero on which attachments are fully indexed", async function () {
    const fulltext = (Zotero as any).Fulltext;
    await fulltext.indexItems(item.getAttachments());
    const complete = (await loadFullyIndexedIDs())!;
    const states: Record<string, boolean> = {};
    for (const id of item.getAttachments()) {
      states[Zotero.Items.get(id).key] = complete.has(id);
      expect(complete.has(id)).to.equal(await fulltext.isFullyIndexed(Zotero.Items.get(id)));
    }
    expect(states).to.deep.equal({ [pdfKey]: false, [textKey]: true });
  });

  it("includes EPUB text in the content for the semantic index", async function () {
    (globalThis as any).ztoolkit ??= { log: () => undefined };
    const book = new Zotero.Item("book");
    book.setField("title", "A book");
    await book.saveTx();
    const epub: any = new Zotero.Item("attachment");
    epub.parentID = book.id;
    epub.attachmentLinkMode = Zotero.Attachments.LINK_MODE_IMPORTED_FILE;
    epub.attachmentContentType = "application/epub+zip";
    epub.attachmentPath = "storage:book.epub";
    await epub.saveTx();
    const service: any = new SemanticSearchService();
    const withoutText = await service.extractItemContent(book);
    expect(withoutText.content).to.equal("A book");
    expect(withoutText.pdfExtractionFailed).to.equal(false);

    // Zotero writes the text it indexed to this file
    const { path } = (Zotero as any).Fulltext.getItemCacheFile(epub);
    await IOUtils.makeDirectory(PathUtils.parent(path), { ignoreExisting: true });
    await IOUtils.writeUTF8(path, "The first chapter.");
    const { content } = await service.extractItemContent(book);
    expect(content).to.equal("A book\n\nThe first chapter.");
    await book.eraseTx();
  });

  it("reads children of a library that Zotero has not loaded yet", async function () {
    const note = new Zotero.Item("note");
    note.parentID = item.id;
    note.setNote("<p>An unloaded remark</p>");
    await note.saveTx();
    // Known but not loaded, like the items of a group library before it is opened
    const cache = (Zotero.Items as any)._objectCache;
    const ids = [...item.getAttachments(), ...item.getNotes()];
    const evict = () => ids.forEach((id) => delete cache[id]);

    evict();
    expect(() => Zotero.Items.get(note.id)).to.throw();
    const content = await callJson("get_content", { itemKey: item.key });
    expect(content.content.attachments).to.have.length(2);
    expect(content.content.notes[0].content).to.contain("unloaded remark");

    evict();
    const found = await callJson("search_fulltext", { q: "unloaded remark" });
    expect(found.results[0].matches[0].noteKey).to.equal(note.key);
    expect(found.coverage).to.not.have.property("failedItems");
  });
});
