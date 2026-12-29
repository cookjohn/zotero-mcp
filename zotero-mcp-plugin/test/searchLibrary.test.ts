import { StreamableMCPServer } from "../src/modules/streamableMCPServer";

declare const expect: Chai.ExpectStatic;

/** Runs inside Zotero, on a library of its own. */
describe("search_library", function () {
  this.timeout(30000);
  let server: any;
  let libraryID: number;
  const keys: Record<string, string> = {};

  const search = async (args: any) => {
    const response = await server.handleMCPRequest(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "search_library", arguments: { libraryID, ...args } },
      }),
    );
    const { result, error } = JSON.parse(response.body);
    if (error) return { error: error.message };
    return JSON.parse(result.content[0].text);
  };
  const titles = async (args: any) => {
    const found = await search(args);
    if (found.error) throw new Error(found.error);
    return found.results.map((entry: any) => entry.title);
  };
  const add = async (type: string, fields: Record<string, string>, tags: string[] = []) => {
    const item: any = new Zotero.Item(type as any);
    item.libraryID = libraryID;
    for (const [name, value] of Object.entries(fields)) item.setField(name, value);
    for (const tag of tags) item.addTag(tag);
    await item.saveTx();
    keys[fields.title] = item.key;
    return item;
  };
  const addNote = async (html: string, parentID?: number) => {
    const note: any = new Zotero.Item("note");
    note.libraryID = libraryID;
    if (parentID) note.parentID = parentID;
    note.setNote(html);
    await note.saveTx();
  };
  const addFile = async (title: string, parentID?: number) => {
    const file: any = new Zotero.Item("attachment");
    file.libraryID = libraryID;
    if (parentID) file.parentID = parentID;
    file.attachmentLinkMode = 0;
    file.attachmentContentType = "application/pdf";
    file.attachmentPath = `storage:${title}`;
    file.setField("title", title);
    await file.saveTx();
  };

  before(async function () {
    (globalThis as any).ztoolkit = { log: () => undefined };
    server = new StreamableMCPServer();
    const group: any = new (Zotero as any).Group();
    group.id = 900001;
    Object.assign(group, { name: "Search", description: "", editable: true, filesEditable: true, version: 1 });
    await group.saveTx();
    libraryID = group.libraryID;

    const survey = await add("journalArticle", { title: "卷积神经网络综述", date: "2020-03-01" }, ["综述"]);
    await add("journalArticle", { title: "Deep Learning for Text", date: "May 3, 2018" }, ["ml"]);
    await add("book", { title: "Learning deep models", date: "12/2021" });
    await add("book", { title: "Undated deep thoughts", date: "n.d." });
    await add("patent", { title: "Apparatus", issueDate: "2019-07-01" });
    await addNote("<p>讨论 zebra 与 数字</p>", survey.id);
    await addNote("<p>standalone zebras</p>");
    await addFile("child.pdf", survey.id);
    await addFile("alone.pdf");
  });
  after(async function () {
    await (Zotero as any).Groups.get(900001).eraseTx();
  });

  it("filters by the year of every date format", async function () {
    expect(await titles({ yearRange: "2018" })).to.deep.equal(["Deep Learning for Text"]);
    expect(await titles({ yearRange: "2021-" })).to.deep.equal(["Learning deep models"]);
    expect(await titles({ yearRange: "2019-2019" })).to.deep.equal(["Apparatus"]);
    expect(await titles({ yearRange: "-2100" })).to.have.length(4);
    expect((await search({ yearRange: "recent" })).error).to.contain("Invalid yearRange");
  });

  it("applies title operators, including regular expressions", async function () {
    expect(await titles({ title: "^卷积.*综述$", titleOperator: "regex" })).to.deep.equal(["卷积神经网络综述"]);
    expect(await titles({ title: "learning", titleOperator: "startsWith" })).to.deep.equal(["Learning deep models"]);
    expect((await search({ title: "(", titleOperator: "regex" })).error).to.contain("Invalid regular expression");
  });

  it("combines full text with the other conditions", async function () {
    const all = await search({ fulltext: "zebra" });
    expect(all.results.map((entry: any) => entry.itemType).sort()).to.deep.equal(["journalArticle", "note"]);
    const match = all.results.find((entry: any) => entry.itemType === "journalArticle").fulltextMatch;
    expect(match.matches[0].snippet).to.contain("zebra");
    expect(match.matches[0].key).to.match(/^[A-Z0-9]{8}$/);
    expect(await titles({ fulltext: "zebra", itemType: "journalArticle" })).to.deep.equal(["卷积神经网络综述"]);
    expect(await titles({ fulltext: "zebra", title: "Deep" })).to.deep.equal([]);
    expect(await titles({ fulltext: "zebra", fulltextOperator: "exact" })).to.deep.equal(["卷积神经网络综述"]);
    expect(await titles({ fulltext: "zebras?", fulltextOperator: "regex" })).to.have.length(2);
    expect(await titles({ fulltext: "zebra", fulltextMode: "attachment" })).to.deep.equal([]);
  });

  it("sorts by year and title and puts undated items last", async function () {
    expect(await titles({ sort: "year" })).to.deep.equal([
      "Learning deep models",
      "卷积神经网络综述",
      "Apparatus",
      "Deep Learning for Text",
      "Undated deep thoughts",
    ]);
    const ascending = await titles({ sort: "date", direction: "asc" });
    expect([ascending[0], ascending[4]]).to.deep.equal(["Deep Learning for Text", "Undated deep thoughts"]);
    const byTitle = (await titles({ sort: "title" })).filter((title: string) => /^[A-Z]/.test(title));
    expect(byTitle).to.deep.equal([...byTitle].sort());
  });

  it("scores results that match word by word", async function () {
    const found = await search({ q: "deep learning", sort: "relevance" });
    expect(found.results[0].title).to.equal("Deep Learning for Text");
    expect(found.results.every((entry: any) => entry.relevanceScore > 0)).to.equal(true);
    const scored = await search({ q: "deep learning", relevanceScoring: true });
    expect(scored.results.every((entry: any) => entry.relevanceScore > 0)).to.equal(true);
    expect(scored.relevanceStats.maxScore).to.be.greaterThan(0);
  });

  it("lists standalone files and notes on request", async function () {
    expect(await titles({ itemType: "attachment" })).to.deep.equal(["alone.pdf"]);
    expect(await titles({ itemType: "attachment", title: "nothing" })).to.deep.equal([]);
    expect(await titles({ itemType: "note" })).to.have.length(2);
    expect(await titles({ includeAttachments: "true" })).to.have.length(6);
    expect(await titles({})).to.have.length(5);
  });

  it("filters by tags and creator and pages without gaps", async function () {
    expect(await titles({ tags: ["综述", "ml"] })).to.have.length(2);
    expect(await titles({ tags: ["综述", "ml"], tagMode: "all" })).to.deep.equal([]);
    const pages = [];
    for (let offset = 0; offset < 5; offset += 2) {
      const page = await search({ limit: 2, offset });
      expect(page.pagination.total).to.equal(5);
      pages.push(...page.results.map((entry: any) => entry.key));
    }
    expect(new Set(pages).size).to.equal(5);
  });

  it("reports a library that does not exist", async function () {
    expect((await search({ libraryID: 987654 })).error).to.contain("does not exist");
  });
});
