import { DatabaseSync } from "node:sqlite";
import { expect } from "chai";
import { VectorStore } from "../src/modules/semantic/vectorStore.ts";

describe("VectorStore.searchCachedContent", function () {
  const globals = globalThis as Record<string, any>;
  let savedToolkit: PropertyDescriptor | undefined;
  let store: any;
  let database: DatabaseSync;

  beforeEach(function () {
    savedToolkit = Object.getOwnPropertyDescriptor(globalThis, "ztoolkit");
    globals.ztoolkit = { log: () => undefined };
    database = new DatabaseSync(":memory:");
    database.exec("CREATE TABLE content_cache (item_key TEXT PRIMARY KEY, full_content TEXT)");
    const insert = database.prepare("INSERT INTO content_cache VALUES (?, ?)");
    insert.run("OLD", "关于深度学 习\n的 100% 综述，深度学习");
    insert.run("NEW", "深度学习的方法");
    insert.run("LATIN", "Machine\nlearning is a_b, not a1b.");
    store = new VectorStore();
    store.ensureInitialized = async () => undefined;
    store.db = {
      queryAsync: async (sql: string, params: any[]) => database.prepare(sql).all(...params),
    };
  });

  afterEach(function () {
    database.close();
    if (savedToolkit) Object.defineProperty(globalThis, "ztoolkit", savedToolkit);
    else delete globals.ztoolkit;
  });

  const keys = async (query: string, options = {}) =>
    (await store.searchCachedContent(query, options)).map((hit: any) => hit.itemKey);

  it("finds phrases in content indexed with spaces inside CJK words", async function () {
    expect(await keys("深度学习")).to.deep.equal(["OLD", "NEW"]);
    expect(await keys("深度学习的")).to.have.members(["OLD", "NEW"]);
    expect(await keys("深度学习", { limit: 1 })).to.deep.equal(["OLD"]);
  });

  it("matches Latin phrases across line breaks and respects case", async function () {
    expect(await keys("machine learning")).to.deep.equal(["LATIN"]);
    expect(await keys("machine learning", { caseSensitive: true })).to.deep.equal([]);
  });

  it("treats LIKE wildcards literally", async function () {
    expect(await keys("100% 综述")).to.deep.equal(["OLD"]);
    expect(await keys("a_b")).to.deep.equal(["LATIN"]);
    expect(await keys("a%b")).to.deep.equal([]);
  });
});
