import { expect } from "chai";
import {
  handleGetTrash,
  handleRestoreItem,
} from "../src/modules/apiHandlers.ts";

interface FakeItem {
  id: number;
  key: string;
  title: string;
  itemTypeID: number;
  deleted: boolean;
  parentKey: string | false;
  savedDeletedStates: boolean[];
  savedOptions: any[];
  getDisplayTitle(): string;
  isNote(): boolean;
  isAttachment(): boolean;
  getNotes(includeTrashed?: boolean): number[];
  getAttachments(includeTrashed?: boolean): number[];
  saveTx(options?: any): Promise<void>;
}

interface FakeItemSeed {
  id: number;
  key: string;
  title?: string;
  itemTypeID?: number;
  deleted?: boolean;
  parentKey?: string;
  childNoteIDs?: number[];
  childAttachmentIDs?: number[];
  failSave?: boolean;
}

function createFakeZotero() {
  const itemsById = new Map<number, FakeItem>();
  const itemsByKey = new Map<string, FakeItem>();
  const deletedIDs: number[] = [];
  const commits: any[] = [];
  const calls: {
    getDeleted: Array<[number, boolean | undefined]>;
    loadDataTypes: string[][];
  } = { getDeleted: [], loadDataTypes: [] };
  const notesByParent = new Map<number, number[]>();
  const attachmentsByParent = new Map<number, number[]>();

  const typeNames: Record<number, string> = {
    1: "journalArticle",
    2: "note",
    3: "attachment",
  };

  const addItem = (seed: FakeItemSeed): FakeItem => {
    const item: FakeItem = {
      id: seed.id,
      key: seed.key,
      title: seed.title ?? `Title ${seed.key}`,
      itemTypeID: seed.itemTypeID ?? 1,
      deleted: seed.deleted ?? false,
      parentKey: seed.parentKey ?? false,
      savedDeletedStates: [],
      savedOptions: [],
      getDisplayTitle() {
        return this.title;
      },
      isNote() {
        return this.itemTypeID === 2;
      },
      isAttachment() {
        return this.itemTypeID === 3;
      },
      getNotes() {
        return notesByParent.get(this.id) ?? [];
      },
      getAttachments() {
        return attachmentsByParent.get(this.id) ?? [];
      },
      async saveTx(options?: any) {
        if (seed.failSave) throw new Error(`save failed for ${this.key}`);
        this.savedDeletedStates.push(this.deleted);
        this.savedOptions.push(options);
      },
    };
    itemsById.set(item.id, item);
    itemsByKey.set(item.key, item);
    if (item.deleted) deletedIDs.push(item.id);
    if (seed.childNoteIDs) notesByParent.set(item.id, seed.childNoteIDs);
    if (seed.childAttachmentIDs) {
      attachmentsByParent.set(item.id, seed.childAttachmentIDs);
    }
    return item;
  };

  const fakeZotero = {
    Libraries: { userLibraryID: 1 },
    ItemTypes: {
      getName: (id: number) => typeNames[id] ?? "unknown",
    },
    Items: {
      getDeleted: async (libraryID: number, asIDs?: boolean) => {
        calls.getDeleted.push([libraryID, asIDs]);
        return [...deletedIDs];
      },
      getAsync: async (ids: number[] | number) => {
        const list = Array.isArray(ids) ? ids : [ids];
        return list
          .map((id) => itemsById.get(id))
          .filter((item): item is FakeItem => Boolean(item));
      },
      loadDataTypes: async (items: FakeItem[]) => {
        calls.loadDataTypes.push(items.map((item) => item.key));
      },
      getByLibraryAndKeyAsync: async (_libraryID: number, key: string) =>
        itemsByKey.get(key) ?? false,
    },
    Notifier: {
      Queue: class FakeNotifierQueue {},
      commit: async (queue: any) => {
        commits.push(queue);
      },
    },
    logError: () => undefined,
  };

  return { fakeZotero, addItem, commits, calls, itemsByKey };
}

describe("Trash handlers", function () {
  let env: ReturnType<typeof createFakeZotero>;

  beforeEach(function () {
    (globalThis as any).ztoolkit = { log: () => undefined };
    env = createFakeZotero();
    (globalThis as any).Zotero = env.fakeZotero;
  });

  describe("handleGetTrash", function () {
    it("lists trashed items with pagination and parent keys", async function () {
      env.addItem({ id: 1, key: "PARENT01", title: "Parent", deleted: true });
      env.addItem({
        id: 2,
        key: "NOTE0001",
        title: "Child note",
        itemTypeID: 2,
        parentKey: "PARENT01",
        deleted: true,
      });
      env.addItem({ id: 3, key: "LIVE0001", title: "Live item" });

      const response = await handleGetTrash(
        new URLSearchParams("limit=1&offset=1"),
      );
      expect(response.status).to.equal(200);
      expect(response.headers?.["X-Total-Count"]).to.equal("2");

      const body = JSON.parse(response.body!);
      expect(body.libraryID).to.equal(1);
      expect(body.pagination).to.deep.equal({
        limit: 1,
        offset: 1,
        total: 2,
        hasMore: false,
      });
      expect(body.items).to.deep.equal([
        {
          key: "NOTE0001",
          title: "Child note",
          itemType: "note",
          parentItemKey: "PARENT01",
        },
      ]);
      expect(env.calls.getDeleted).to.deep.equal([[1, true]]);
      expect(env.calls.loadDataTypes).to.deep.equal([["NOTE0001"]]);
    });

    it("returns an empty list when Trash is empty", async function () {
      const response = await handleGetTrash(new URLSearchParams(""));
      expect(response.status).to.equal(200);
      const body = JSON.parse(response.body!);
      expect(body.pagination).to.deep.equal({
        limit: 100,
        offset: 0,
        total: 0,
        hasMore: false,
      });
      expect(body.items).to.deep.equal([]);
      expect(env.calls.loadDataTypes).to.deep.equal([]);
    });

    it("rejects an invalid libraryID with 400", async function () {
      const response = await handleGetTrash(
        new URLSearchParams("libraryID=not-a-number"),
      );
      expect(response.status).to.equal(400);
      expect(JSON.parse(response.body!).error).to.contain("Invalid libraryID");
    });
  });

  describe("handleRestoreItem", function () {
    it("restores items, their trashed children, and reports the rest", async function () {
      const parent = env.addItem({
        id: 10,
        key: "PARENT10",
        title: "Parent",
        deleted: true,
        childNoteIDs: [11],
        childAttachmentIDs: [12],
      });
      const note = env.addItem({
        id: 11,
        key: "NOTE0011",
        title: "Trashed note",
        itemTypeID: 2,
        parentKey: "PARENT10",
        deleted: true,
      });
      const attachment = env.addItem({
        id: 12,
        key: "ATTACH12",
        title: "Live attachment",
        itemTypeID: 3,
        parentKey: "PARENT10",
        deleted: false,
      });
      const live = env.addItem({ id: 13, key: "LIVE0013", title: "Live" });

      const response = await handleRestoreItem(
        {},
        {
          itemKeys: [
            " PARENT10 ",
            "PARENT10",
            "LIVE0013",
            "NOTE0011",
            "MISSING1",
          ],
        },
      );
      expect(response.status).to.equal(200);
      const body = JSON.parse(response.body!);

      expect(body.success).to.equal(true);
      expect(body.restoredCount).to.equal(2);
      expect(body.restored).to.deep.equal([
        {
          key: "PARENT10",
          title: "Parent",
          itemType: "journalArticle",
        },
        {
          key: "NOTE0011",
          title: "Trashed note",
          itemType: "note",
          parentItemKey: "PARENT10",
        },
      ]);
      expect(body.notInTrash).to.deep.equal(["LIVE0013"]);
      expect(body.notFound).to.deep.equal(["MISSING1"]);
      expect(["completed", "pending"]).to.include(body.notificationStatus);

      expect(parent.deleted).to.equal(false);
      expect(parent.savedDeletedStates).to.deep.equal([false]);
      expect(note.deleted).to.equal(false);
      expect(note.savedDeletedStates).to.deep.equal([false]);
      expect(attachment.deleted).to.equal(false);
      expect(attachment.savedDeletedStates).to.deep.equal([]);
      expect(live.savedDeletedStates).to.deep.equal([]);
      expect(env.commits).to.have.length(1);
      expect(parent.savedOptions[0]?.notifierQueue).to.equal(env.commits[0]);
    });

    it("restores a child independently when its parent is not given", async function () {
      env.addItem({
        id: 20,
        key: "PARENT20",
        title: "Parent",
        deleted: true,
        childNoteIDs: [21],
      });
      const note = env.addItem({
        id: 21,
        key: "NOTE0021",
        title: "Child note",
        itemTypeID: 2,
        parentKey: "PARENT20",
        deleted: true,
      });

      const response = await handleRestoreItem(
        {},
        {
          itemKeys: ["NOTE0021"],
        },
      );
      expect(response.status).to.equal(200);
      const body = JSON.parse(response.body!);
      expect(body.restoredCount).to.equal(1);
      expect(body.restored).to.deep.equal([
        {
          key: "NOTE0021",
          title: "Child note",
          itemType: "note",
          parentItemKey: "PARENT20",
        },
      ]);
      expect(note.savedDeletedStates).to.deep.equal([false]);
      expect(env.calls.loadDataTypes).to.deep.equal([["NOTE0021"]]);
    });

    it("requires itemKeys", async function () {
      const response = await handleRestoreItem({}, { itemKeys: [] });
      expect(response.status).to.equal(400);
      expect(JSON.parse(response.body!).error).to.contain(
        "itemKeys array is required",
      );
    });

    it("returns 404 when no items are found", async function () {
      const response = await handleRestoreItem(
        {},
        {
          itemKeys: ["NOPE0001"],
        },
      );
      expect(response.status).to.equal(404);
      expect(JSON.parse(response.body!)).to.deep.equal({
        error: "No items found in library 1",
        notFound: ["NOPE0001"],
      });
    });

    it("commits queued notifications and returns 500 when a save fails", async function () {
      env.addItem({
        id: 30,
        key: "FAIL0030",
        title: "Cannot save",
        deleted: true,
        failSave: true,
      });

      const response = await handleRestoreItem(
        {},
        {
          itemKeys: ["FAIL0030"],
        },
      );
      expect(response.status).to.equal(500);
      expect(JSON.parse(response.body!).error).to.contain(
        "save failed for FAIL0030",
      );
      expect(env.commits).to.have.length(1);
    });
  });
});
