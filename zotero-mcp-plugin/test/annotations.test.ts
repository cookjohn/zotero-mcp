import { StreamableMCPServer } from "../src/modules/streamableMCPServer";

declare const expect: Chai.ExpectStatic;

/** Runs inside Zotero, on a library of its own. */
describe("annotation tools", function () {
  this.timeout(30000);
  let server: any;
  let libraryID: number;
  const key: Record<string, string> = {};

  const callRaw = async (name: string, args: any) => {
    const response = await server.handleMCPRequest(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: args },
      }),
    );
    const { result, error } = JSON.parse(response.body);
    return error ? { error: error.message } : JSON.parse(result.content[0].text);
  };
  const call = async (name: string, args: any) => {
    const result = await callRaw(name, { libraryID, ...args });
    if (result.error) throw new Error(result.error);
    return result;
  };
  const ids = (result: any) => result.data.map((entry: any) => entry.id);
  const names = (result: any) =>
    result.data.map((entry: any) => Object.keys(key).find((name) => key[name] === entry.id));

  const addItem = async (title: string) => {
    const item: any = new Zotero.Item("journalArticle");
    item.libraryID = libraryID;
    item.setField("title", title);
    await item.saveTx();
    key[title] = item.key;
    return item;
  };
  const addFile = async (name: string, contentType: string, parentID: number) => {
    const file: any = new Zotero.Item("attachment");
    file.libraryID = libraryID;
    file.parentID = parentID;
    file.attachmentLinkMode = 0;
    file.attachmentContentType = contentType;
    file.attachmentPath = `storage:${name}`;
    await file.saveTx();
    key[name] = file.key;
    return file;
  };
  const annotate = async (name: string, file: any, fields: Record<string, any>) => {
    const item: any = new Zotero.Item("annotation");
    item.libraryID = libraryID;
    item.parentID = file.id;
    const { tags = [], type = "highlight", page = 1, label = String(page), ...rest } = fields;
    item.annotationType = type;
    for (const [field, value] of Object.entries(rest)) item[field] = value;
    item.annotationColor ??= "#ffd400";
    item.annotationPageLabel = label;
    item.annotationSortIndex ??= `${String(page - 1).padStart(5, "0")}|000100|00100`;
    item.annotationPosition ??= JSON.stringify({ pageIndex: page - 1, rects: [[0, 0, 10, 10]] });
    for (const tag of tags) item.addTag(tag);
    await item.saveTx();
    key[name] = item.key;
    return item;
  };
  const addNote = async (name: string, html: string, parentID?: number) => {
    const note: any = new Zotero.Item("note");
    note.libraryID = libraryID;
    if (parentID) note.parentID = parentID;
    note.setNote(html);
    await note.saveTx();
    key[name] = note.key;
  };
  /** The state of a library that was not opened since Zotero started. */
  const unload = () => {
    const items = Zotero.Items as any;
    for (const id of Object.keys(items._objectCache)) {
      if (items._objectCache[id].libraryID === libraryID) delete items._objectCache[id];
    }
  };

  before(async function () {
    (globalThis as any).ztoolkit = { log: () => undefined };
    server = new StreamableMCPServer();
    const group: any = new (Zotero as any).Group();
    group.id = 900002;
    Object.assign(group, { name: "Annotations", description: "", editable: true, filesEditable: true, version: 1 });
    await group.saveTx();
    libraryID = group.libraryID;

    const paper = await addItem("Paper");
    const pdf = await addFile("paper.pdf", "application/pdf", paper.id);
    const epub = await addFile("book.epub", "application/epub+zip", paper.id);
    await annotate("last", pdf, { page: 9, label: "105", annotationText: "Closing words" });
    await annotate("commented", pdf, {
      page: 2,
      annotationText: "Critical thinking improves with practice",
      annotationComment: "核心观点",
      annotationColor: "#ff6666",
      tags: ["Key finding"],
    });
    await annotate("sticky", pdf, { page: 3, type: "note", annotationComment: "Check this number" });
    await annotate("area", pdf, { page: 4, type: "image" });
    await annotate("figure", pdf, { page: 5, type: "image", annotationComment: "Figure to reuse" });
    await annotate("underline", pdf, { page: 6, type: "underline", annotationText: "Practice matters" });
    await annotate("ebook", epub, {
      annotationText: "Thinking in chapters",
      label: "iv",
      annotationSortIndex: "00001|00000012",
      annotationPosition: JSON.stringify({ type: "FragmentSelector", value: "epubcfi(/6/4!/4/2)" }),
    });
    await addNote("child", "<h1>Summary</h1><p>students practice thinking</p>", paper.id);
    await addNote("alone", `<p>${"long text. ".repeat(400)}critical end</p>`);

    const gone = await addItem("Gone");
    const goneFile = await addFile("gone.pdf", "application/pdf", gone.id);
    await annotate("trashed", goneFile, { annotationText: "critical but deleted" });
    gone.deleted = true;
    await gone.saveTx();

    const many = await addItem("Many");
    const manyFile = await addFile("many.pdf", "application/pdf", many.id);
    for (let page = 1; page <= 120; page++) {
      await annotate(`many${page}`, manyFile, {
        page,
        annotationText: `repeated passage ${page}`,
        annotationColor: "#5fb236",
      });
    }
  });
  after(async function () {
    await (Zotero as any).Groups.get(900002).eraseTx();
  });

  it("returns every kind of entry in reading order", async function () {
    const result = await call("get_annotations", { itemKey: key.Paper });
    expect(names(result)).to.deep.equal([
      "child", "commented", "sticky", "figure", "underline", "last", "ebook",
    ]);
    expect(result.metadata.withoutText).to.equal(1);
    const all = await call("get_annotations", { itemKey: key.Paper, types: ["image"] });
    expect(names(all)).to.deep.equal(["area", "figure"]);
  });

  it("keeps the highlighted text next to its comment, and tells where it is", async function () {
    const { data } = await call("get_annotations", { itemKey: key.Paper });
    const [, commented, sticky, , , last, ebook] = data;
    expect(commented).to.include({
      type: "highlight",
      content: "Critical thinking improves with practice",
      comment: "核心观点",
      colorName: "red",
      page: 2,
      itemKey: key.Paper,
      parentKey: key["paper.pdf"],
    });
    expect(commented).to.not.have.property("pdfPage");
    expect(sticky).to.include({ type: "text", content: "Check this number" });
    expect(last).to.include({ page: 105, pdfPage: 9 });
    expect(ebook.page).to.equal("iv");
  });

  it("accepts attachments, notes and annotations as the item", async function () {
    expect(names(await call("get_annotations", { itemKey: key["book.epub"] }))).to.deep.equal(["ebook"]);
    expect(names(await call("get_annotations", { itemKey: key.alone }))).to.deep.equal(["alone"]);
    expect(names(await call("get_annotations", { itemKey: key.sticky }))).to.deep.equal(["sticky"]);
    expect((await callRaw("get_annotations", { libraryID, itemKey: "ZZZZZZZZ" })).error).to.contain("not found");
    expect((await callRaw("get_annotations", { libraryID: 987654, itemKey: key.Paper })).error).to.contain("does not exist");
  });

  it("finds entries by id, whatever their type or position in the library", async function () {
    const result = await call("get_annotations", {
      annotationIds: [key.many120, "ZZZZZZZZ", key.area, key.alone],
    });
    expect(names(result)).to.deep.equal(["many120", "area", "alone"]);
    expect(result.metadata.notFound).to.deep.equal(["ZZZZZZZZ"]);
    expect(result.data[2].content).to.match(/critical end$/);
    expect((await callRaw("get_annotations", { libraryID, annotationId: key.Paper })).error).to.contain("No note or annotation");
  });

  it("cuts long entries to the requested mode and says so", async function () {
    const args = { itemKey: key.alone };
    const minimal = (await call("get_annotations", { ...args, mode: "minimal" })).data[0];
    expect(minimal.content.length).to.be.within(300, 501);
    expect(minimal.truncated).to.equal(true);
    expect(minimal.contentLength).to.be.above(4400);
    const complete = (await call("get_annotations", { ...args, mode: "complete" })).data[0];
    expect(complete.content).to.match(/critical end$/);
    expect(complete).to.not.have.property("truncated");
  });

  it("pages through everything without gaps, by limit and by budget", async function () {
    for (const size of [{ limit: 50 }, { maxTokens: 600 }]) {
      const seen: string[] = [];
      let offset: number | undefined = 0;
      while (offset !== undefined) {
        const result: any = await call("get_annotations", { itemKey: key.Many, offset, ...size });
        expect(result.metadata.pagination.total).to.equal(120);
        seen.push(...ids(result));
        offset = result.metadata.pagination.nextOffset;
      }
      expect(seen).to.have.length(120);
      expect(new Set(seen).size).to.equal(120);
    }
  });

  it("searches text, comments and tags, phrase first", async function () {
    const found = await call("search_annotations", { q: "critical thinking" });
    expect(names(found)[0]).to.equal("commented");
    expect(names(found)).to.have.members(["commented", "alone", "child", "ebook"]);
    expect(found.data[0].relevance).to.equal(1);
    const phrase = await call("search_annotations", { q: "critical thinking", minRelevance: 1 });
    expect(names(phrase)).to.deep.equal(["commented"]);
    expect(names(await call("search_annotations", { q: "核心观点" }))).to.deep.equal(["commented"]);
    expect(names(await call("search_annotations", { q: "key finding" }))).to.deep.equal(["commented"]);
  });

  it("combines query, items, colors and tags, beyond 100 matches", async function () {
    const all = await call("search_annotations", { q: "passage", limit: 200, maxTokens: 50000 });
    expect(all.data).to.have.length(120);
    const both = await call("search_annotations", { q: "practice", itemKeys: [key.Many, key.Paper] });
    expect(names(both)).to.have.members(["child", "commented", "underline"]);
    expect(names(await call("search_annotations", { colors: ["red"] }))).to.deep.equal(["commented"]);
    expect(names(await call("search_annotations", { tags: ["finding"], itemKeys: [key.Many] }))).to.deep.equal([]);
    const green = await call("search_annotations", { colors: ["green"], q: "Practice" });
    expect(green.metadata.pagination.total).to.equal(0);
    expect((await callRaw("search_annotations", { libraryID, colors: ["disagree"] })).error).to.contain("Unknown color");
    // Without any filter: the latest entries
    expect((await call("search_annotations", { limit: 3 })).data).to.have.length(3);
  });

  it("works for a library that was not opened yet", async function () {
    unload();
    expect((await call("get_annotations", { itemKey: key.Paper })).data).to.have.length(7);
    unload();
    const found = await call("search_annotations", { q: "critical thinking" });
    expect(found.data[0]).to.include({ id: key.commented, itemKey: key.Paper });
    unload();
    expect((await call("get_annotations", { annotationId: key.last })).data[0].itemKey).to.equal(key.Paper);
  });
});
