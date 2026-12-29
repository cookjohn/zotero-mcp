import { expect } from "chai";
import { clearAttachmentTextCache } from "../src/modules/attachmentText.ts";
import { FulltextService } from "../src/modules/fulltextService.ts";
import { buildSearchPattern, findMatches } from "../src/modules/searchPattern.ts";

const STUBBED = ["ztoolkit", "Zotero", "IOUtils"] as const;

describe("full-text search", function () {
  describe("buildSearchPattern", function () {
    const count = (text: string, query: string, caseSensitive = false) =>
      findMatches(text, buildSearchPattern(query, caseSensitive), 10, 5).count;

    it("finds CJK phrases across spaces and line breaks", function () {
      expect(count("深度学 习与深度\n学习与深度学习", "深度学习")).to.equal(3);
      expect(count("使用CNN模型和 CNN 模型", "CNN 模型")).to.equal(2);
    });

    it("keeps Latin words literal", function () {
      expect(count("machine\nlearning, machine  learning", "machine learning")).to.equal(2);
      expect(count("m achine", "machine")).to.equal(0);
      expect(count("a.b axb (x)", "a.b")).to.equal(1);
      expect(count("cost is 5% [1]/x", "5% [1]/x")).to.equal(1);
    });

    it("respects case sensitivity", function () {
      expect(count("RNA rna", "RNA")).to.equal(2);
      expect(count("RNA rna", "RNA", true)).to.equal(1);
    });
  });

  describe("FulltextService.searchFulltext", function () {
    const globals = globalThis as Record<string, any>;
    let saved: Array<PropertyDescriptor | undefined> = [];
    let children: Record<number, any>;
    let library: any[];
    let loaded: Set<number>;
    let cache: Record<string, string>;
    let workersStarted: number;

    function addItem(key: string, pdfText: string | null, noteHtml = "") {
      const id = library.length * 10 + 1;
      const pdfKey = `${key}-PDF`;
      if (pdfText !== null) cache[pdfKey] = pdfText;
      children[id] = {
        id,
        key: pdfKey,
        libraryID: 1,
        attachmentContentType: "application/pdf",
        attachmentFilename: `${key}.pdf`,
        getFilePath: () => `files/${key}`,
      };
      children[id + 1] = {
        key: `${key}-NOTE`,
        getNote: () => noteHtml,
        getNoteTitle: () => "Note",
      };
      library.push({
        key,
        itemType: "book",
        isAttachment: () => false,
        isNote: () => false,
        getDisplayTitle: () => key,
        getField: () => "",
        getAttachments: () => [id],
        getNotes: () => (noteHtml ? [id + 1] : []),
      });
    }

    beforeEach(function () {
      saved = STUBBED.map((name) => Object.getOwnPropertyDescriptor(globalThis, name));
      children = {};
      library = [];
      loaded = new Set();
      cache = {};
      workersStarted = 0;
      clearAttachmentTextCache();
      globals.ztoolkit = { log: () => undefined, getGlobal: () => globals.Zotero };
      globals.IOUtils = {
        exists: async (path: string) => path in cache,
        stat: async () => ({ size: 1, lastModified: 1 }),
        read: async () => {
          workersStarted++;
          throw new Error("no worker in tests");
        },
      };
      globals.Zotero = {
        version: "9.0",
        Prefs: { get: () => undefined },
        Items: {
          getAll: async (_lib: number, onlyTopLevel: boolean) => (onlyTopLevel ? library : []),
          getByLibraryAndKeyAsync: async (_lib: number, key: string) =>
            library.find((item) => item.key === key) ?? false,
          getAsync: async (ids: number[]) => {
            ids.forEach((id) => loaded.add(id));
            return ids.map((id) => children[id]);
          },
          get: (id: number) => {
            if (!loaded.has(id)) throw new Error(`Item ${id} not yet loaded`);
            return children[id];
          },
          loadDataTypes: async () => undefined,
        },
        File: { getContentsAsync: async (path: string) => cache[path] },
        Fulltext: {
          getItemCacheFile: (item: any) => ({ path: item.key }),
          isFullyIndexed: async (item: any) => !item.key.startsWith("PART"),
        },
      };
    });

    afterEach(function () {
      STUBBED.forEach((name, i) => {
        const descriptor = saved[i];
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else delete globals[name];
      });
    });

    it("reports the page and key needed to read on", async function () {
      addItem("A", "Intro.\n\n\fThe key finding.\n\n\fEnd.", "<p>finding in a note</p>");
      const { results } = await new FulltextService().searchFulltext("finding", { libraryID: 1 });
      expect(results).to.have.length(1);
      expect(results[0].totalMatches).to.equal(2);
      expect(results[0].matches[0]).to.include({ type: "attachment", attachmentKey: "A-PDF", page: 2 });
      expect(results[0].matches[1]).to.include({ type: "note", noteKey: "A-NOTE" });
    });

    it("names items it could not search", async function () {
      addItem("GOOD", "word");
      addItem("BAD", "word");
      library[1].getNotes = () => {
        throw new Error("broken item");
      };
      const { results, coverage } = await new FulltextService().searchFulltext("word", { libraryID: 1 });
      expect(results.map((r: any) => r.itemKey)).to.deep.equal(["GOOD"]);
      expect(coverage.failedItems).to.deep.equal(["BAD"]);
    });

    it("ranks all matching items before applying maxResults", async function () {
      addItem("FEW", "word");
      addItem("MANY", "word word word");
      const { results, totalResults } = await new FulltextService().searchFulltext("word", {
        libraryID: 1,
        maxResults: 1,
      });
      expect(totalResults).to.equal(2);
      expect(results.map((r: any) => r.itemKey)).to.deep.equal(["MANY"]);
    });

    it("does not extract PDFs during a library search and says what is missing", async function () {
      addItem("NONE", null);
      addItem("PART", "word on an indexed page");
      const { results, coverage } = await new FulltextService().searchFulltext("word", { libraryID: 1 });
      expect(workersStarted).to.equal(0);
      expect(results.map((r: any) => r.itemKey)).to.deep.equal(["PART"]);
      expect(coverage.complete).to.equal(true);
      expect(coverage.incompleteExamples).to.deep.equal([
        { attachmentKey: "NONE-PDF", reason: "not_indexed" },
        { attachmentKey: "PART-PDF", reason: "partly_indexed" },
      ]);
    });

    it("asks for the index state of the whole library once", async function () {
      let queries = 0;
      globals.Zotero.Fulltext.SYNC_STATE_MISSING = 4;
      globals.Zotero.Fulltext.isFullyIndexed = async () => {
        throw new Error("must not be called per attachment");
      };
      globals.Zotero.DB = { columnQueryAsync: async () => (queries++, [1]) };
      addItem("FULL", "word");
      addItem("REST", "word");
      const { results, coverage } = await new FulltextService().searchFulltext("word", { libraryID: 1 });
      expect(queries).to.equal(1);
      expect(results).to.have.length(2);
      expect(coverage.incompleteExamples).to.deep.equal([
        { attachmentKey: "REST-PDF", reason: "partly_indexed" },
      ]);
    });

    it("stops at the time budget and can be continued", async function () {
      const all = Array.from({ length: 40 }, (_, i) => `ITEM${i}`);
      for (const key of all) addItem(key, "word");
      let time = 0;
      const clock = () => (time += 5000);
      const service = new FulltextService();
      const keys: string[] = [];
      let start: number | undefined = 0;
      let rounds = 0;
      while (start !== undefined) {
        const { results, coverage }: any = await service.searchFulltext("word", { libraryID: 1, start }, clock);
        keys.push(...results.map((r: any) => r.itemKey));
        start = coverage.nextStart;
        rounds++;
      }
      expect(rounds).to.be.greaterThan(1);
      expect(keys.sort()).to.deep.equal(all.sort());
    });
  });
});
