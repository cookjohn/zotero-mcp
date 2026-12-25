import { StreamableMCPServer } from "../src/modules/streamableMCPServer";
import { flushWriteOperations } from "../src/modules/deferredNotifierCommitter";

declare const expect: Chai.ExpectStatic;

const WRITE_ENABLED_PREF = "extensions.zotero.zotero-mcp-plugin.write.enabled";

/** Runs inside Zotero: a refused write must leave nothing behind. */
describe("write tools with invalid input", function () {
  this.timeout(20000);
  let server: any;
  const call = async (name: string, args: any) => {
    const response = await server.handleMCPRequest(
      JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    );
    const { result, error } = JSON.parse(response.body);
    if (error) return { success: false, error: error.message, isError: true };
    return { ...JSON.parse(result.content[0].text), isError: result.isError === true };
  };
  const create = async (type: string, fields: Record<string, string> = {}) => {
    const item: any = new Zotero.Item(type as any);
    for (const [name, value] of Object.entries(fields)) item.setField(name, value);
    await item.saveTx();
    return item;
  };
  const stored = (item: any, field: string) =>
    Zotero.DB.valueQueryAsync(
      "SELECT value FROM itemData JOIN itemDataValues USING (valueID) WHERE itemID=? AND fieldID=?",
      [item.id, Zotero.ItemFields.getID(field) as number],
    );

  before(function () {
    (globalThis as any).ztoolkit = { log: () => undefined };
    server = new StreamableMCPServer();
    Zotero.Prefs.set(WRITE_ENABLED_PREF, true, true);
  });
  after(async function () {
    await flushWriteOperations();
    Zotero.Prefs.clear(WRITE_ENABLED_PREF, true);
  });

  it("undoes the valid part of a refused write_metadata", async function () {
    const item = await create("journalArticle", { title: "Old" });
    const refused = await call("write_metadata", { itemKey: item.key, fields: { title: "New", nonsense: "x" } });
    expect(refused.success).to.equal(false);
    expect(refused.isError).to.equal(true);
    expect(item.getField("title")).to.equal("Old");
    const badCreator = await call("write_metadata", {
      itemKey: item.key,
      fields: { title: "New" },
      creators: [{ creatorType: "director", lastName: "X" }],
    });
    expect(badCreator.error).to.contain("author");
    // The next save used to write the leftovers of the refused call
    expect((await call("write_tag", { action: "add", itemKey: item.key, tags: "单个" })).data.afterTags).to.deep.equal(["单个"]);
    expect(await stored(item, "title")).to.equal("Old");
    expect(item.numCreators()).to.equal(0);
  });

  it("reports the creators Zotero stored", async function () {
    const item = await create("film", { title: "F" });
    const result = await call("write_metadata", { itemKey: item.key, creators: [{ lastName: "Varda", firstName: "Agnès" }] });
    expect(result.data.afterCreators).to.deep.equal([{ creatorType: "director", firstName: "Agnès", lastName: "Varda" }]);
  });

  it("names attachments it could not attach and accepts keys as text", async function () {
    const note = await create("note");
    const created = await call("write_item", {
      action: "create",
      itemType: "book",
      fields: '{"title":"B"}',
      tags: '["x","y"]',
      attachmentKeys: `ZZZZZZZZ,${note.key}`,
    });
    expect(created.success).to.equal(true);
    expect(created.data.title).to.equal("B");
    expect(created.data.tagsCount).to.equal(2);
    expect(created.data.attachmentErrors.map((entry: any) => entry.key)).to.deep.equal(["ZZZZZZZZ", note.key]);
    const moved = await call("write_item", { action: "reparent", attachmentKeys: note.key, parentKey: created.data.itemKey });
    expect(moved.data.successCount).to.equal(1);
  });

  it("imports a file whose Windows path uses forward slashes", async function () {
    const item = await create("book", { title: "Import" });
    const path = PathUtils.join(Zotero.getTempDirectory().path, "import-me.txt");
    await IOUtils.writeUTF8(path, "text");
    const result = await call("write_item", { action: "import", filePath: path.replace(/\\/g, "/"), parentItemKey: item.key });
    expect(result.success, result.error).to.equal(true);
    const relative = await call("write_item", { action: "import", filePath: "import-me.txt", parentItemKey: item.key });
    expect(relative.error).to.contain("Not an absolute file path");
  });

  it("files the top-level items of a mixed batch", async function () {
    const collection: any = new Zotero.Collection({ name: "Batch" } as any);
    await collection.saveTx();
    const item = await create("book", { title: "Top" });
    const child: any = new Zotero.Item("note");
    child.parentID = item.id;
    await child.saveTx();
    const result = await call("add_items_to_collection", { collectionKey: collection.key, itemKeys: [item.key, child.key, "ZZZZZZZZ"] });
    expect(result.added).to.deep.equal([item.key]);
    expect(result.notTopLevel).to.deep.equal([child.key]);
    expect(result.notFound).to.deep.equal(["ZZZZZZZZ"]);
    expect(await Zotero.DB.valueQueryAsync("SELECT COUNT(*) FROM collectionItems WHERE collectionID=?", [collection.id])).to.equal(1);
    const nothing = await call("add_items_to_collection", { collectionKey: collection.key, itemKeys: [child.key] });
    expect(nothing.success).to.equal(false);
  });

  it("keeps a collection's name when its new parent does not exist", async function () {
    const collection: any = new Zotero.Collection({ name: "Before" } as any);
    await collection.saveTx();
    expect((await call("update_collection", { collectionKey: collection.key, name: "After", parentCollection: "ZZZZZZZZ" })).isError).to.equal(true);
    expect(collection.name).to.equal("Before");
    await call("update_collection", { collectionKey: collection.key, name: "After", parentCollection: null });
    expect(collection.name).to.equal("After");
  });

  it("finds an ISBN and a PMID that are already in the library", async function () {
    const book = await create("book", { title: "Deep Learning", ISBN: "9780262035613" });
    const paper = await create("journalArticle", { title: "P" });
    if (Zotero.ItemFields.getID("PMID")) paper.setField("PMID" as any, "31452104");
    else paper.setField("extra", "PMID: 31452104");
    await paper.saveTx();
    const result = await call("add_by_identifier", { identifiers: ["0262035618", "PMID: 31452104"], delayMs: 0 });
    expect(result.data.results.map((row: any) => [row.status, row.item?.itemKey])).to.deep.equal([
      ["exists", book.key],
      ["exists", paper.key],
    ]);
    const failed = await call("add_by_identifier", { identifiers: ["garbage"] });
    expect(failed.success).to.equal(false);
    const startedAt = Date.now();
    await call("add_by_identifier", { identifiers: Array(20).fill("10.1000/182"), dryRun: true });
    expect(Date.now() - startedAt).to.be.lessThan(3000);
  });

  it("appends inside the note's container", async function () {
    const note = await create("note");
    note.setNote('<div data-schema-version="9"><p>a</p></div>');
    await note.saveTx();
    await call("write_note", { action: "append", noteKey: note.key, content: "b", tags: "t" });
    expect(note.getNote()).to.equal('<div data-schema-version="9"><p>a</p><p>b</p></div>');
    expect(note.getTags().map((entry: any) => entry.tag)).to.deep.equal(["t"]);
  });
});
