import { StreamableMCPServer } from "../src/modules/streamableMCPServer";

declare const expect: Chai.ExpectStatic;

/** Runs inside Zotero, on a library of its own. */
describe("item details and lists", function () {
  this.timeout(30000);
  const GROUP_ID = 900003;
  let server: any;
  let libraryID: number;
  let paper: any;
  let note: any;
  let file: any;
  let parent: any;

  const call = async (name: string, args: any = {}) => {
    const response = await server.handleMCPRequest(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: { libraryID, ...args } },
      }),
    );
    const { result, error } = JSON.parse(response.body);
    return error ? { error: error.message } : JSON.parse(result.content[0].text);
  };
  const create = async (type: string, fields: Record<string, any>, setUp?: (item: any) => void) => {
    const item: any = new Zotero.Item(type as any);
    item.libraryID = libraryID;
    for (const [name, value] of Object.entries(fields)) item.setField(name, value);
    setUp?.(item);
    await item.saveTx();
    return item;
  };
  const addCollection = async (name: string, parentID?: number) => {
    const collection: any = new Zotero.Collection();
    collection.libraryID = libraryID;
    collection.name = name;
    if (parentID) collection.parentID = parentID;
    await collection.saveTx();
    return collection;
  };
  /** The state of a library that was not opened since Zotero started. */
  const unload = () => {
    const items = Zotero.Items as any;
    for (const id of Object.keys(items._objectCache)) {
      if (items._objectCache[id].libraryID === libraryID) delete items._objectCache[id];
    }
    items._loadedLibraries[libraryID] = false;
    const library = Zotero.Libraries.get(libraryID) as any;
    delete library._dataLoaded.item;
    delete library._dataLoadedDeferreds.item;
  };

  before(async function () {
    (globalThis as any).ztoolkit = { log: () => undefined };
    server = new StreamableMCPServer();
    const group: any = new (Zotero as any).Group();
    group.id = GROUP_ID;
    Object.assign(group, { name: "Details group", description: "", editable: true, filesEditable: true, version: 1 });
    await group.saveTx();
    libraryID = group.libraryID;

    parent = await addCollection("Parent");
    const child = await addCollection("Child", parent.id);
    for (let i = 1; i <= 3; i++) await addCollection(`Topic ${i}`, child.id);

    paper = await create("conferencePaper", { title: "Paper", proceedingsTitle: "Proceedings", date: "2021-05", DOI: "10.1/x" }, (item) => {
      item.setCreators([{ firstName: "Ada", lastName: "Lovelace", creatorType: "author" }]);
      item.addTag("reading");
      item.addToCollection(child.key);
    });
    for (let i = 1; i <= 25; i++) {
      note = await create("note", {}, (item) => {
        item.parentID = paper.id;
        item.setNote(`<h1>Note ${i}</h1><p>${"many words ".repeat(1000)}</p>`);
      });
    }
    file = await create("attachment", { title: "Book" }, (item) => {
      item.parentID = paper.id;
      item.attachmentLinkMode = 0;
      item.attachmentContentType = "application/epub+zip";
      item.attachmentPath = "storage:book.epub";
    });
    for (let i = 1; i <= 4; i++) {
      await create("book", { title: `Book ${i}` }, (item) => item.addToCollection(child.key));
    }
  });
  after(async function () {
    await (Zotero as any).Groups.get(GROUP_ID).eraseTx();
  });

  it("names notes with their beginning instead of embedding them", async function () {
    const details = await call("get_item_details", { itemKey: paper.key });
    expect(details.notes).to.have.length(20);
    expect(details.noteCount).to.equal(25);
    expect(details.notes[0]).to.include({ truncated: true });
    expect(details.notes[0].title).to.match(/^Note \d+$/);
    expect(details.notes[0].contentLength).to.be.above(10000);
    expect(JSON.stringify(details).length).to.be.below(20000);
  });

  it("describes collections, attachments and the link of a group item", async function () {
    for (const mode of ["preview", "standard"]) {
      const details = await call("get_item_details", { itemKey: paper.key, mode });
      expect(details.collections).to.have.length(1);
      expect(details.collections[0]).to.include({ name: "Child", path: "Parent > Child" });
      expect(details.zoteroUrl).to.equal(`zotero://select/groups/${GROUP_ID}/items/${paper.key}`);
      expect(details.creators[0].lastName).to.equal("Lovelace");
    }
    const { attachments } = await call("get_item_details", { itemKey: paper.key });
    expect(attachments).to.have.length(1);
    expect(attachments[0]).to.include({ filename: "book.epub", hasFulltext: true, size: 0 });
  });

  it("returns the text of a note and the file of an attachment", async function () {
    const text = await call("get_item_details", { itemKey: note.key });
    expect(text).to.include({ itemType: "note", parentItem: paper.key, truncated: true });
    expect(text.content).to.contain("many words many words");
    const book = await call("get_item_details", { itemKey: file.key });
    expect(book).to.include({ itemType: "attachment", title: "Book", filename: "book.epub", parentItem: paper.key });
    expect((await call("get_item_details", { itemKey: "ZZZZZZZZ" })).error).to.contain("not found");
  });

  it("pages through lists and says when more follows", async function () {
    const all = await call("search_collections", { q: "topic" });
    expect(all.results.map((entry: any) => entry.name)).to.deep.equal(["Topic 1", "Topic 2", "Topic 3"]);
    expect(all.pagination).to.include({ total: 3, hasMore: false });
    const first = await call("search_collections", { q: "topic", limit: 2 });
    expect(first.pagination).to.include({ total: 3, hasMore: true, nextOffset: 2 });
    const rest = await call("search_collections", { q: "topic", limit: 2, offset: 2 });
    expect(rest.results.map((entry: any) => entry.name)).to.deep.equal(["Topic 3"]);

    const top = await call("get_collections");
    expect(top.results.map((entry: any) => entry.name)).to.deep.equal(["Parent"]);
    const tree = await call("get_collections", { recursive: true });
    expect(tree.results[0].subcollections[0].subcollections).to.have.length(3);
    const children = await call("get_subcollections", { collectionKey: parent.key });
    expect(children.results.map((entry: any) => entry.path)).to.deep.equal(["Parent > Child"]);
    expect((await call("get_collections", { limit: "many" })).error).to.contain("limit");
    const libraries = await call("search_libraries", { q: "details" });
    expect(libraries.results[0]).to.include({ libraryID, libraryType: "group", editable: true });
  });

  it("lists collection items briefly, or with the requested fields", async function () {
    const { results: [child] } = await call("get_subcollections", { collectionKey: parent.key });
    const page = await call("get_collection_items", { collectionKey: child.key, limit: 2 });
    expect(page.pagination).to.include({ total: 5, hasMore: true, nextOffset: 2 });
    const all = await call("get_collection_items", { collectionKey: child.key });
    const listed = all.results.find((entry: any) => entry.key === paper.key);
    expect(listed).to.deep.equal({
      key: paper.key,
      itemType: "conferencePaper",
      title: "Paper",
      creators: "Ada Lovelace",
      date: "2021",
      publicationTitle: "Proceedings",
      DOI: "10.1/x",
      tags: ["reading"],
    });
    const chosen = await call("get_collection_items", { collectionKey: child.key, fields: ["date"] });
    expect(chosen.results.find((entry: any) => entry.key === paper.key)).to.include({ title: "Paper", date: "2021-05" });
  });

  it("works for a library that was not opened yet", async function () {
    const { results: [child] } = await call("get_subcollections", { collectionKey: parent.key });
    unload();
    expect((await call("get_collection_items", { collectionKey: child.key })).results).to.have.length(5);
    unload();
    expect((await call("get_collection_details", { collectionKey: child.key })).meta).to.deep.equal({ numItems: 5, numCollections: 3 });
    unload();
    const details = await call("get_item_details", { itemKey: paper.key });
    expect(details.attachments).to.have.length(1);
    expect(details.noteCount).to.equal(25);
    unload();
    expect((await call("get_item_abstract", { itemKey: paper.key })).error).to.contain("No abstract");
  });
});
