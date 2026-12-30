import { expect } from "chai";
import { SemanticSearchService } from "../src/modules/semantic/semanticSearchService";
import { getEmbeddingService } from "../src/modules/semantic/embeddingService";
import { getVectorStore } from "../src/modules/semantic/vectorStore";

declare const IOUtils: any;
declare const PathUtils: any;

const Z = Zotero as any;
const PREFIX = "extensions.zotero.zotero-mcp-plugin.";
const PROGRESS = `${PREFIX}semantic.indexProgress`;

// Texts about the same subject get similar vectors, whatever their language
const SUBJECTS = [
  ["深度学习", "deep learning"],
  ["history", "历史"],
  ["chemistry", "化学"],
  ["economy", "经济"],
  ["music", "音乐"],
  ["biology", "生物"],
];

function embed(text: string, dimensions: number): number[] {
  const vector = new Array(dimensions).fill(0.01);
  SUBJECTS.forEach((words, i) => {
    for (const word of words) vector[i] += text.toLowerCase().split(word).length - 1;
  });
  return vector;
}

describe("Semantic index", function () {
  this.timeout(30000);

  const originalRequest = Z.HTTP.request;
  let service: SemanticSearchService;
  let requests: string[][];
  /** Decides how the API answers; throws for an error */
  let answer: (texts: string[]) => unknown;
  let dimensions: number;

  const httpError = (status: number, message = `mock ${status}`) =>
    new Z.HTTP.UnexpectedStatusException(
      { status, response: { error: { message } }, channel: null },
      "http://mock.test/v1/embeddings",
      `HTTP POST http://mock.test/v1/embeddings failed with status code ${status}`,
    );

  before(async function () {
    (globalThis as any).ztoolkit = {
      log: () => undefined,
      getGlobal: (name: string) => (Z.getMainWindow() as any)[name] ?? (globalThis as any)[name],
    };
    const prefs: Record<string, unknown> = {
      "embedding.apiBase": "http://mock.test/v1",
      "embedding.apiKey": "key",
      "embedding.model": "mock-a",
      "embedding.rpm": "0",
      "embedding.tpm": "0",
      "semantic.enabled": true,
      "semantic.autoUpdate": false,
    };
    for (const [name, value] of Object.entries(prefs)) Z.Prefs.set(PREFIX + name, value, true);
  });

  beforeEach(async function () {
    requests = [];
    dimensions = 16;
    answer = () => undefined;
    Z.HTTP.request = async (_method: string, _url: string, options: any) => {
      const { input } = JSON.parse(options.body);
      const texts: string[] = [].concat(input);
      requests.push(texts);
      await answer(texts);
      return {
        status: 200,
        response: { data: texts.map((text, index) => ({ index, embedding: embed(text, dimensions) })) },
      };
    };
    getEmbeddingService().updateConfig({ apiBase: "http://mock.test/v1", model: "mock-a" });
    service = new SemanticSearchService();
    await service.initialize();
    await getVectorStore().clearAll();
    Z.Prefs.clear(PROGRESS, true);
    const all = await Z.Items.getAll(Z.Libraries.userLibraryID, true, true, true);
    if (all.length) await Z.Items.erase(all);
  });

  afterEach(function () {
    service.abortIndex();
    Z.HTTP.request = originalRequest;
  });

  async function addItem(title: string, abstractNote = `${title}. `.repeat(6)): Promise<any> {
    const item: any = new Zotero.Item("journalArticle");
    item.setField("title", title);
    item.setField("abstractNote", abstractNote);
    await item.saveTx();
    return item;
  }

  const addItems = async (count: number, subject: string) => {
    const items: any[] = [];
    for (let i = 0; i < count; i++) items.push(await addItem(`Paper ${i} on ${subject}`));
    return items;
  };

  async function attachFile(parent: any, name: string, text: string): Promise<any> {
    const path = PathUtils.join(Z.getTempDirectory().path, name);
    await IOUtils.writeUTF8(path, text);
    return Z.Attachments.importFromFile({ file: path, parentItemID: parent.id });
  }

  const findKeys = async (query: string, options: any = { minScore: 0.7 }) =>
    (await service.search(query, options)).map((result) => result.itemKey);

  const waitUntil = async (condition: () => boolean) => {
    for (let i = 0; i < 200 && !condition(); i++) await Zotero.Promise.delay(25);
    expect(condition(), "waited too long").to.equal(true);
  };

  /** Zotero stores dateModified in seconds */
  const nextSecond = () => Zotero.Promise.delay(1100);

  it("searches all languages unless one is asked for", async function () {
    const zh = await addItem("深度学习综述", "本文介绍深度学习的方法与应用。".repeat(5));
    const en = await addItem("A deep learning survey");
    await addItem("The economy of cities");
    expect((await service.buildIndex()).status).to.equal("completed");

    for (const options of [{}, { language: "all" }]) {
      expect(await findKeys("深度学习", { ...options, minScore: 0.7 })).to.have.members([zh.key, en.key]);
    }
    expect(await findKeys("深度学习", { language: "en", minScore: 0.7 })).to.deep.equal([en.key]);
    const similar = await service.findSimilar(zh.key, { minScore: 0.7 });
    expect(similar.map((result) => result.itemKey)).to.deep.equal([en.key]);
  });

  it("hides trashed items and forgets erased ones", async function () {
    const [trashed, erased, kept] = await addItems(3, "music");
    await service.buildIndex();
    await Zotero.Items.trashTx([trashed.id]);
    await Zotero.Items.erase([erased.id]);
    expect(await findKeys("music")).to.deep.equal([kept.key]);
    expect(await findKeys("music", { topK: 1 })).to.deep.equal([kept.key]);

    await service.buildIndex();
    expect(await getVectorStore().getStoredItemKeys()).to.have.members([trashed.key, kept.key]);
    trashed.deleted = false;
    await trashed.saveTx();
    expect(await findKeys("music")).to.have.members([trashed.key, kept.key]);
  });

  it("reranks what the vector search found", async function () {
    await addItems(3, "music");
    await addItem("The economy of cities");
    await service.buildIndex();
    const requestEmbeddings = Z.HTTP.request;
    let documents: string[] = [];
    Z.HTTP.request = async (method: string, url: string, options: any) => {
      if (!url.endsWith("/rerank")) return requestEmbeddings(method, url, options);
      documents = JSON.parse(options.body).documents;
      const results = documents.map((_, index) => ({ index, relevance_score: index / 10 }));
      return { status: 200, response: { results } };
    };
    Z.Prefs.set(`${PREFIX}reranking.apiBase`, "http://mock.test/v1", true);
    Z.Prefs.set(`${PREFIX}reranking.model`, "mock-reranker", true);
    try {
      const options = { topK: 2, minScore: 0.7, rerank: true };
      const { results, rerank } = await service.searchWithInfo("music", options);
      expect(rerank).to.include({ applied: true, model: "mock-reranker", candidates: 3 });
      expect(results.map((result) => result.score)).to.deep.equal([0.2, 0.1]);
      expect(documents[2]).to.contain(results[0].title);
      expect(results[0].vectorScore).to.be.greaterThan(0.7);
    } finally {
      Z.Prefs.clear(`${PREFIX}reranking.apiBase`, true);
      Z.Prefs.clear(`${PREFIX}reranking.model`, true);
    }
  });

  it("says when an item cannot be compared because it is not indexed", async function () {
    const item = await addItem("Music");
    const error = await service.findSimilar(item.key).catch((e) => e);
    expect(String(error)).to.contain("not in the semantic index");
  });

  it("indexes every item after an API error interrupted the build", async function () {
    const items = await addItems(12, "chemistry");
    answer = () => {
      if (requests.length > 3) throw httpError(401);
    };
    const build = service.buildIndex();
    await waitUntil(() => service.isPaused());
    expect(service.getIndexProgress()).to.include({ status: "paused", errorType: "auth" });
    expect(service.getIndexProgress().error).to.contain("mock 401");

    answer = () => undefined;
    service.resumeIndex();
    const result = await build;
    expect(result).to.include({ status: "completed", processed: 12, total: 12, failedCount: 0 });
    expect(result.error).to.equal(undefined);
    expect(await findKeys("chemistry", { topK: 20 })).to.have.members(items.map((i) => i.key));
  });

  it("indexes every item after the user paused the build", async function () {
    const items = await addItems(8, "biology");
    answer = () => Zotero.Promise.delay(200);
    const build = service.buildIndex();
    await waitUntil(() => requests.length > 0);
    service.pauseIndex();
    await Zotero.Promise.delay(400);
    const interrupted = requests.length;
    await Zotero.Promise.delay(400);
    expect(requests.length).to.equal(interrupted);

    service.resumeIndex();
    expect(await build).to.include({ status: "completed", processed: 8, total: 8 });
    expect(await findKeys("biology", { topK: 20 })).to.have.members(items.map((i) => i.key));
  });

  it("ends a build that nobody can resume when the API fails", async function () {
    const items = await addItems(7, "music");
    answer = () => {
      throw httpError(404, 'model "mock-a" not found');
    };
    const failed = await service.buildIndex({ stopOnError: true });
    expect(failed).to.include({ status: "error", errorType: "config", processed: 0 });
    expect(failed.error).to.contain('model "mock-a" not found');
    expect(service.isBuildActive()).to.equal(false);

    answer = () => undefined;
    expect(await service.buildIndex({ stopOnError: true })).to.include({ status: "completed", total: 7 });
    expect(await findKeys("music", { topK: 20 })).to.have.length(items.length);
  });

  it("treats a refused connection as a network problem of the whole build", async function () {
    await addItems(2, "music");
    Z.HTTP.request = originalRequest;
    getEmbeddingService().updateConfig({ apiBase: "http://127.0.0.1:9/v1" });
    const result = await service.buildIndex({ stopOnError: true });
    expect(result).to.include({ status: "error", errorType: "network", processed: 0, failedCount: 0 });
    expect(await getVectorStore().getFailedItemKeys()).to.deep.equal([]);
  });

  it("does not mark the library as failed when the API rejects everything", async function () {
    await addItems(6, "music");
    answer = () => {
      throw httpError(400, "unknown parameter");
    };
    const result = await service.buildIndex({ stopOnError: true });
    expect(result).to.include({ status: "error", errorType: "invalid_request", failedCount: 0 });
    expect(await getVectorStore().getFailedItemKeys()).to.deep.equal([]);
  });

  it("marks a single rejected item and tries it again when it changes", async function () {
    const items = await addItems(6, "music");
    const bad = await addItem("Forbidden economy");
    answer = (texts) => {
      if (texts.some((text) => text.includes("Forbidden"))) throw httpError(400);
    };
    const result = await service.buildIndex();
    expect(result).to.include({ status: "completed", processed: 7, failedCount: 1 });
    expect(await getVectorStore().getFailedItemKeys()).to.deep.equal([bad.key]);
    expect(await service.buildIndex()).to.include({ status: "completed", total: 0 });

    await nextSecond();
    bad.setField("title", "Allowed economy");
    bad.setField("abstractNote", "economy ".repeat(10));
    await bad.saveTx();
    expect(await service.buildIndex()).to.include({ total: 1, processed: 1, failedCount: 0 });
    expect(await findKeys("economy")).to.deep.equal([bad.key]);
    expect(service.getFailedItems()).to.deep.equal([]);
    expect(items).to.have.length(6);
  });

  it("keeps the old vectors of an item until the new ones are there", async function () {
    const [item] = await addItems(5, "history");
    await service.buildIndex();
    await nextSecond();
    item.setField("abstractNote", "history changed ".repeat(6));
    await item.saveTx();
    answer = () => {
      throw httpError(400);
    };
    expect(await service.buildIndex()).to.include({ status: "completed", failedCount: 1 });
    answer = () => undefined;
    expect(await findKeys("history", { topK: 20 })).to.contain(item.key);
    expect(await service.retryFailedItems()).to.include({ status: "completed", processed: 1, failedCount: 0 });
  });

  it("rebuilds only the items of a collection", async function () {
    const items = await addItems(4, "music");
    await service.buildIndex();
    requests = [];
    const result = await service.buildIndex({ itemKeys: [items[0].key, items[1].key], rebuild: true });
    expect(result).to.include({ status: "completed", total: 2, processed: 2 });
    expect(requests).to.have.length(2);
    expect(await findKeys("music")).to.have.members(items.map((i) => i.key));
  });

  it("keeps the index when a full rebuild cannot start", async function () {
    const items = await addItems(3, "music");
    await service.buildIndex();
    answer = () => {
      throw httpError(401);
    };
    expect(await service.buildIndex({ rebuild: true })).to.include({ status: "error", errorType: "auth" });
    answer = () => undefined;
    expect(await findKeys("music")).to.have.members(items.map((i) => i.key));
    expect(await service.buildIndex({ rebuild: true })).to.include({ status: "completed", processed: 3 });
  });

  it("refuses to mix or compare vectors of different models", async function () {
    await addItems(2, "music");
    await service.buildIndex();
    const extra = await addItem("New music");

    dimensions = 8;
    expect(await service.buildIndex()).to.include({ status: "error", errorType: "config" });
    expect(String(await service.search("music").catch((e) => e))).to.contain("Rebuild the index");

    dimensions = 16;
    getEmbeddingService().updateConfig({ model: "mock-b" });
    requests = [];
    expect(await service.buildIndex()).to.include({ status: "error", errorType: "config" });
    expect(String(await service.search("music").catch((e) => e))).to.contain("mock-a");
    expect(requests).to.deep.equal([]);

    expect(await service.buildIndex({ rebuild: true })).to.include({ status: "completed", processed: 3 });
    expect(await findKeys("music")).to.contain(extra.key);
  });

  it("notices new files, replaced files and annotations", async function () {
    const item = await addItem("Collected papers", "");
    await service.buildIndex();
    const file = await attachFile(item, "notes.txt", "economy ".repeat(10));
    expect(await service.buildIndex()).to.include({ total: 1 });
    expect(await findKeys("economy")).to.deep.equal([item.key]);
    expect(await service.buildIndex()).to.include({ total: 0 });

    const path = await file.getFilePathAsync();
    await IOUtils.writeUTF8(path, "chemistry ".repeat(10));
    await IOUtils.setModificationTime(path, Date.now() + 5000);
    expect(await service.buildIndex()).to.include({ total: 1 });
    expect(await findKeys("chemistry")).to.deep.equal([item.key]);

    const pdf: any = new Zotero.Item("attachment");
    pdf.parentID = item.id;
    pdf.attachmentLinkMode = Zotero.Attachments.LINK_MODE_IMPORTED_FILE;
    pdf.attachmentContentType = "application/pdf";
    pdf.attachmentPath = "storage:missing.pdf";
    await pdf.saveTx();
    await service.buildIndex();
    expect(await service.buildIndex()).to.include({ total: 0 });
    const annotation: any = new Zotero.Item("annotation");
    annotation.libraryID = pdf.libraryID;
    annotation.parentID = pdf.id;
    annotation.annotationType = "highlight";
    annotation.annotationText = "biology";
    annotation.annotationColor = "#ffd400";
    annotation.annotationSortIndex = "00000|000000|00000";
    annotation.annotationPosition = JSON.stringify({ pageIndex: 0, rects: [[0, 0, 1, 1]] });
    await annotation.saveTx();
    expect(await service.buildIndex()).to.include({ total: 1 });
  });

  it("finds an item by its abstract while its PDF is missing", async function () {
    const item = await addItem("On the economy");
    const pdf: any = new Zotero.Item("attachment");
    pdf.parentID = item.id;
    pdf.attachmentLinkMode = Zotero.Attachments.LINK_MODE_IMPORTED_FILE;
    pdf.attachmentContentType = "application/pdf";
    pdf.attachmentPath = "storage:missing.pdf";
    await pdf.saveTx();
    expect(await service.buildIndex()).to.include({ status: "completed", failedCount: 1 });
    expect(service.getFailedItems()[0]).to.include({ itemKey: item.key, errorType: "extraction" });
    expect(await findKeys("economy")).to.deep.equal([item.key]);
    expect(await getVectorStore().getFailedItemKeys()).to.deep.equal([item.key]);
    expect((await getVectorStore().getSuccessfullyIndexedItems()).has(item.key)).to.equal(false);
  });

  it("keeps an index from an older version without reading everything again", async function () {
    const item = await addItem("Old economy");
    const file = await attachFile(item, "old.txt", "economy ".repeat(10));
    await service.buildIndex();
    const store = getVectorStore();
    await nextSecond();
    const status = (await store.getIndexStatus(item.key))!;
    await store.updateIndexStatus(item.key, status.chunkCount, status.contentHash, status.itemModified, file.dateModified);
    await (store as any).db.queryAsync("DELETE FROM index_meta");
    expect(await service.buildIndex()).to.include({ status: "completed", total: 0 });
    expect((await store.getIndexStatus(item.key))!.attachmentModified).to.equal(status.attachmentModified);
    expect(await store.getIndexModel()).to.equal("mock-a");
  });

  it("looks again at items for which an older version stored no vectors", async function () {
    const item = await addItem("Биология", "");
    const other = await addItem("Old music");
    await service.buildIndex();
    const store = getVectorStore();
    for (const { key } of [item, other]) {
      const status = (await store.getIndexStatus(key))!;
      expect(status.chunkCount).to.equal(1);
    }
    await (store as any).db.queryAsync("UPDATE index_status SET version = 1");
    await (store as any).db.queryAsync("UPDATE index_status SET chunk_count = 0 WHERE item_key = ?", [item.key]);
    requests = [];
    expect(await service.buildIndex()).to.include({ status: "completed", total: 1 });
    expect(requests).to.deep.equal([["Биология"]]);
    expect(await service.buildIndex()).to.include({ status: "completed", total: 0 });
  });

  it("offers to resume a build that closing Zotero interrupted", async function () {
    await addItems(10, "music");
    answer = () => Zotero.Promise.delay(200);
    const build = service.buildIndex();
    await waitUntil(() => requests.length > 0);
    service.suspendIndex();
    expect((await build).status).to.equal("aborted");
    expect(JSON.parse(Z.Prefs.get(PROGRESS, true))).to.include({ status: "paused", total: 10 });

    answer = () => undefined;
    const restarted = new SemanticSearchService();
    await restarted.initialize();
    expect(restarted.getIndexProgress()).to.include({ status: "paused", total: 10 });
    restarted.resumeIndex();
    expect(await restarted.buildIndex()).to.include({ status: "completed" });
    expect(Z.Prefs.get(PROGRESS, true)).to.equal(undefined);
    expect(await findKeys("music", { topK: 20 })).to.have.length(10);
  });
});
