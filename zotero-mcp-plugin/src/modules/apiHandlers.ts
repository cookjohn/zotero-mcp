/**
 * API Endpoint Handlers for Zotero MCP Plugin
 */


import { formatItem, formatItemListing, formatItems } from "./itemFormatter";
import { loadItems } from "./attachmentText";
import {
  formatCollectionBrief,
  formatCollectionList,
  formatCollectionDetails,
  formatCollectionTree,
} from "./collectionFormatter";
import { handleSearchRequest } from "./searchEngine";
import { FulltextService } from "./fulltextService";
import { resolveLibraryID as resolveLibrary } from "./libraryId";
import { parseCount } from "./searchQuery";
import { normalizeStringList } from "./writeArguments";
import {
  commitNotifierQueue,
  createNotifierQueue,
  notifierSaveOptions,
  revertOnError,
} from "./deferredNotifierCommitter";

declare let ztoolkit: ZToolkit;

// Define a simple interface for HTTP responses, aligning with what httpServer expects.
interface HttpResponse {
  status: number;
  statusText: string;
  headers?: Record<string, string>;
  body?: string;
}

const STATUS_TEXT: Record<number, string> = {
  200: "OK",
  400: "Bad Request",
  404: "Not Found",
};

function jsonResponse(body: unknown, status = 200): HttpResponse {
  return {
    status,
    statusText: STATUS_TEXT[status] ?? "Internal Server Error",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify(body),
  };
}

function requestError(status: 400 | 404, message: string): Error {
  return Object.assign(new Error(message), { status });
}

/** Runs a handler and turns what it throws into a response with the reason. */
async function respond(
  name: string,
  handler: () => Promise<HttpResponse> | HttpResponse,
): Promise<HttpResponse> {
  try {
    return await handler();
  } catch (e) {
    const error = e instanceof Error ? e : new Error(String(e));
    const status = (error as any).status || 500;
    ztoolkit.log(`[MCP ApiHandlers] ${name}: ${error.message}\n${error.stack}`, "error");
    if (status >= 500) Zotero.logError(error);
    return jsonResponse({ error: error.message }, status);
  }
}

function resolveLibraryID(query: URLSearchParams): number {
  return resolveLibrary(query.get("libraryID"));
}

/** The requested part of a list, and whether more follows. */
function paginate<T>(entries: T[], query: URLSearchParams) {
  const limit = parseCount(query.get("limit"), "limit") ?? 100;
  const offset = parseCount(query.get("offset"), "offset") ?? 0;
  const page = entries.slice(offset, offset + limit);
  const nextOffset = offset + page.length;
  const hasMore = page.length > 0 && nextOffset < entries.length;
  return {
    page,
    pagination: {
      total: entries.length,
      offset,
      limit,
      hasMore,
      ...(hasMore && { nextOffset }),
    },
  };
}

async function getItem(key: string | undefined, query: URLSearchParams): Promise<Zotero.Item> {
  if (!key) throw requestError(400, "Missing itemKey parameter");
  const item = await Zotero.Items.getByLibraryAndKeyAsync(resolveLibraryID(query), key);
  if (!item) throw requestError(404, `Item with key ${key} not found`);
  // #105: item data is loaded lazily per library. Load it explicitly so that
  // libraries not opened this session don't return empty fields.
  await Zotero.Items.loadDataTypes([item]);
  return item;
}

async function getCollection(
  key: string | undefined,
  query: URLSearchParams,
): Promise<Zotero.Collection> {
  if (!key) throw requestError(400, "Missing collectionKey parameter");
  const collection = await Zotero.Collections.getByLibraryAndKeyAsync(
    resolveLibraryID(query),
    key,
  );
  if (!collection) throw requestError(404, `Collection with key ${key} not found`);
  return collection as Zotero.Collection;
}

/** A page of collections, or with recursive=true all of them as a tree. */
function listCollections(
  collections: Zotero.Collection[],
  query: URLSearchParams,
): HttpResponse {
  if (query.get("recursive") === "true") {
    return jsonResponse({
      pagination: { total: collections.length, hasMore: false },
      results: collections.map(formatCollectionTree),
    });
  }
  const { page, pagination } = paginate(collections, query);
  return jsonResponse({ pagination, results: formatCollectionList(page) });
}

function listLibraries(libraries: any[], query: URLSearchParams): HttpResponse {
  const { page, pagination } = paginate(libraries, query);
  return jsonResponse({
    pagination,
    results: page.map((library) => ({
      libraryID: library.libraryID,
      name: library.name,
      libraryType: library.libraryType,
      editable: library.editable,
    })),
  });
}

/** Handles the /ping endpoint for health checks. */
export async function handlePing(): Promise<HttpResponse> {
  return jsonResponse({ message: "pong", timestamp: new Date().toISOString() });
}

/** Lists all Zotero libraries. */
export async function handleGetLibraries(query: URLSearchParams): Promise<HttpResponse> {
  return respond("handleGetLibraries", () =>
    listLibraries(Zotero.Libraries.getAll(), query),
  );
}

/** Lists the libraries whose name contains `q`. */
export async function handleSearchLibraries(query: URLSearchParams): Promise<HttpResponse> {
  return respond("handleSearchLibraries", () => {
    const q = query.get("q")?.trim().toLowerCase();
    if (!q) throw requestError(400, "Missing query parameter 'q'");
    return listLibraries(
      Zotero.Libraries.getAll().filter((library) => library.name.toLowerCase().includes(q)),
      query,
    );
  });
}

/** Details of the item params[1]; `fields` limits them. */
export async function handleGetItem(
  params: Record<string, string>,
  query: URLSearchParams,
): Promise<HttpResponse> {
  return respond("handleGetItem", async () => {
    const item = await getItem(params[1], query);
    return jsonResponse(await formatItem(item, query.get("fields")?.split(",")));
  });
}

/** Searches for items, see searchEngine.ts for the parameters. */
export async function handleSearch(query: URLSearchParams): Promise<HttpResponse> {
  return respond("handleSearch", async () => {
    const searchParams: Record<string, any> = Object.fromEntries(query.entries());
    if (searchParams.tags) {
      searchParams.tags = searchParams.tags
        .split(",")
        .map((tag: string) => tag.trim())
        .filter(Boolean);
    }
    if (query.has("libraryID")) searchParams.libraryID = resolveLibraryID(query);

    // Backward compatibility: a single 'tag'
    if (searchParams.tag && !searchParams.tags) searchParams.tags = [searchParams.tag];
    if (searchParams.tags) {
      searchParams.tagMode = searchParams.tagMode || "any";
      searchParams.tagMatch = searchParams.tagMatch || "exact";
    }
    return jsonResponse(await handleSearchRequest(searchParams));
  });
}

/** Lists top-level collections, or the children of `parentCollection`. */
export async function handleGetCollections(query: URLSearchParams): Promise<HttpResponse> {
  return respond("handleGetCollections", async () => {
    const parentKey = query.get("parentCollection");
    // getByLibrary without the second parameter returns only top-level collections
    const collections: Zotero.Collection[] = parentKey
      ? (await getCollection(parentKey, query)).getChildCollections(false)
      : Zotero.Collections.getByLibrary(resolveLibraryID(query));
    return listCollections(sortByName(collections), query);
  });
}

function sortByName(collections: Zotero.Collection[]): Zotero.Collection[] {
  return [...collections].sort((a, b) => (Zotero as any).localeCompare(a.name, b.name));
}

/** Lists the collections of any level whose name contains `q`. */
export async function handleSearchCollections(query: URLSearchParams): Promise<HttpResponse> {
  return respond("handleSearchCollections", () => {
    const q = query.get("q")?.trim().toLowerCase();
    if (!q) throw requestError(400, "Missing query parameter 'q'");
    const collections = Zotero.Collections.getByLibrary(resolveLibraryID(query), true);
    const { page, pagination } = paginate(
      collections.filter((collection) => collection.name.toLowerCase().includes(q)),
      query,
    );
    return jsonResponse({ pagination, results: formatCollectionList(page) });
  });
}

/** Details of the collection params[1]. */
export async function handleGetCollectionDetails(
  params: Record<string, string>,
  query: URLSearchParams,
): Promise<HttpResponse> {
  return respond("handleGetCollectionDetails", async () =>
    jsonResponse(
      await formatCollectionDetails(await getCollection(params[1], query), {
        includeItems: query.get("includeItems") === "true",
        includeSubcollections: query.get("includeSubcollections") === "true",
        itemsLimit: parseCount(query.get("itemsLimit"), "itemsLimit") ?? 50,
      }),
    ),
  );
}

/** Items of the collection params[1]: a short listing, or the given `fields`. */
export async function handleGetCollectionItems(
  params: Record<string, string>,
  query: URLSearchParams,
): Promise<HttpResponse> {
  return respond("handleGetCollectionItems", async () => {
    const collection = await getCollection(params[1], query);
    const { page, pagination } = paginate(collection.getChildItems(true), query);
    const items = await loadItems(page);
    const fields = normalizeStringList(query.get("fields"), "fields");
    return jsonResponse({
      pagination,
      results: fields?.length
        ? await formatItems(items, ["title", ...fields])
        : items.map(formatItemListing),
    });
  });
}

/** Children of the collection params[1], as a tree with recursive=true. */
export async function handleGetSubcollections(
  params: Record<string, string>,
  query: URLSearchParams,
): Promise<HttpResponse> {
  return respond("handleGetSubcollections", async () => {
    const collection = await getCollection(params[1], query);
    return listCollections(sortByName(collection.getChildCollections(false)), query);
  });
}

/** Finds a phrase in the text of attachments, notes and abstracts. */
export async function handleSearchFulltext(query: URLSearchParams): Promise<HttpResponse> {
  return respond("handleSearchFulltext", async () => {
    const q = query.get("q");
    if (!q?.trim()) throw requestError(400, "Missing query parameter 'q'");
    return jsonResponse(
      await new FulltextService().searchFulltext(q, {
        libraryID: resolveLibraryID(query),
        itemKeys: query.get("itemKeys")?.split(",") || null,
        contextLength: parseInt(query.get("contextLength") || "200", 10),
        maxResults: Math.min(parseInt(query.get("maxResults") || "50", 10), 200),
        caseSensitive: query.get("caseSensitive") === "true",
        start: Math.max(0, parseInt(query.get("start") || "0", 10) || 0),
      }),
    );
  });
}

/** The abstract of the item params[1], as JSON or with format=text as text. */
export async function handleGetItemAbstract(
  params: Record<string, string>,
  query: URLSearchParams,
): Promise<HttpResponse> {
  return respond("handleGetItemAbstract", async () => {
    const item = await getItem(params[1], query);
    const abstract = new FulltextService().getItemAbstract(item);
    if (!abstract) throw requestError(404, "No abstract found for this item");
    if (query.get("format") === "text") {
      return {
        status: 200,
        statusText: "OK",
        headers: { "Content-Type": "text/plain; charset=utf-8" },
        body: abstract,
      };
    }
    return jsonResponse({
      itemKey: item.key,
      title: item.getDisplayTitle(),
      abstract,
      length: abstract.length,
      extractedAt: new Date().toISOString(),
    });
  });
}

/**
 * Handles creating a new collection.
 */
export async function handleCreateCollection(
  body: { name: string; parentCollection?: string; libraryID?: number },
): Promise<HttpResponse> {
  try {
    if (!body.name || body.name.trim().length === 0) {
      return {
        status: 400,
        statusText: "Bad Request",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({ error: "Missing required parameter 'name'" }),
      };
    }

    const libraryID = body.libraryID ?? Zotero.Libraries.userLibraryID;
    const collection = new Zotero.Collection();
    (collection as any).libraryID = libraryID;
    collection.name = body.name.trim();

    if (body.parentCollection) {
      const parent = await Zotero.Collections.getByLibraryAndKeyAsync(
        libraryID,
        body.parentCollection,
      );
      if (!parent) {
        return {
          status: 404,
          statusText: "Not Found",
          headers: { "Content-Type": "application/json; charset=utf-8" },
          body: JSON.stringify({
            error: `Parent collection ${body.parentCollection} not found in library ${libraryID}`,
          }),
        };
      }
      collection.parentKey = body.parentCollection;
    }

    const notifierQueue = createNotifierQueue();
    await collection.saveTx(notifierSaveOptions(notifierQueue));
    const notification = await commitNotifierQueue(notifierQueue, `create collection ${collection.key}`);
    ztoolkit.log(`[ApiHandlers] Created collection: ${collection.key} - ${collection.name}`);

    return {
      status: 201,
      statusText: "Created",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        ...formatCollectionBrief(collection),
        notificationStatus: notification.status,
      }),
    };
  } catch (e) {
    const error = e instanceof Error ? e : new Error(String(e));
    Zotero.logError(error);
    return {
      status: 500,
      statusText: "Internal Server Error",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ error: error.message }),
    };
  }
}

/**
 * Handles updating an existing collection (rename/move).
 */
export async function handleUpdateCollection(
  params: Record<string, string>,
  body: { name?: string; parentCollection?: string; libraryID?: number },
): Promise<HttpResponse> {
  try {
    const collectionKey = params[1];
    if (!collectionKey) {
      return {
        status: 400,
        statusText: "Bad Request",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({ error: "Missing collectionKey parameter" }),
      };
    }

    const libraryID = body.libraryID ?? Zotero.Libraries.userLibraryID;
    const collection = await Zotero.Collections.getByLibraryAndKeyAsync(
      libraryID,
      collectionKey,
    );

    if (!collection) {
      return {
        status: 404,
        statusText: "Not Found",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({
          error: `Collection with key ${collectionKey} not found in library ${libraryID}`,
        }),
      };
    }

    if (body.name != null) {
      if (body.name.trim().length === 0) {
        return {
          status: 400,
          statusText: "Bad Request",
          headers: { "Content-Type": "application/json; charset=utf-8" },
          body: JSON.stringify({ error: "Collection name cannot be empty" }),
        };
      }
    }

    if (body.parentCollection) {
      if (body.parentCollection === collectionKey) {
        return {
          status: 400,
          statusText: "Bad Request",
          headers: { "Content-Type": "application/json; charset=utf-8" },
          body: JSON.stringify({ error: "Cannot move a collection into itself" }),
        };
      }
      const parent = await Zotero.Collections.getByLibraryAndKeyAsync(
        libraryID,
        body.parentCollection,
      );
      if (!parent) {
        return {
          status: 404,
          statusText: "Not Found",
          headers: { "Content-Type": "application/json; charset=utf-8" },
          body: JSON.stringify({
            error: `Parent collection ${body.parentCollection} not found in library ${libraryID}`,
          }),
        };
      }
      if (collection.hasDescendent("collection", parent.id)) {
        return {
          status: 400,
          statusText: "Bad Request",
          headers: { "Content-Type": "application/json; charset=utf-8" },
          body: JSON.stringify({
            error: "Cannot move a collection into one of its descendants",
          }),
        };
      }
    }

    // Nothing is set before every argument has been checked
    const notifierQueue = createNotifierQueue();
    await revertOnError(collection, async () => {
      if (body.name != null) collection.name = body.name.trim();
      if (body.parentCollection != null) {
        // An empty key moves the collection to the top level
        (collection as any).parentKey = body.parentCollection || false;
      }
      await collection.saveTx(notifierSaveOptions(notifierQueue));
    });
    const notification = await commitNotifierQueue(notifierQueue, `update collection ${collectionKey}`);
    ztoolkit.log(`[ApiHandlers] Updated collection: ${collection.key} - ${collection.name}`);

    return {
      status: 200,
      statusText: "OK",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        ...formatCollectionBrief(collection),
        notificationStatus: notification.status,
      }),
    };
  } catch (e) {
    const error = e instanceof Error ? e : new Error(String(e));
    Zotero.logError(error);
    return {
      status: 500,
      statusText: "Internal Server Error",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ error: error.message }),
    };
  }
}

/**
 * Handles deleting a collection.
 */
export async function handleDeleteCollection(
  params: Record<string, string>,
  body: { deleteItems?: boolean; libraryID?: number },
): Promise<HttpResponse> {
  try {
    const collectionKey = params[1];
    if (!collectionKey) {
      return {
        status: 400,
        statusText: "Bad Request",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({ error: "Missing collectionKey parameter" }),
      };
    }

    const libraryID = body.libraryID ?? Zotero.Libraries.userLibraryID;
    const collection = await Zotero.Collections.getByLibraryAndKeyAsync(
      libraryID,
      collectionKey,
    );

    if (!collection) {
      return {
        status: 404,
        statusText: "Not Found",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({
          error: `Collection with key ${collectionKey} not found in library ${libraryID}`,
        }),
      };
    }

    const name = collection.name;
    const numItems = collection.getChildItems(true).length;
    const numSubcollections = collection.getChildCollections(true).length;

    let notificationStatus = "completed";
    if (body.deleteItems) {
      // Zotero does not propagate a custom notifier queue to descendant item
      // trash operations, so keep the native synchronous path for this case.
      await collection.eraseTx({ deleteItems: true });
    } else {
      const notifierQueue = createNotifierQueue();
      await collection.eraseTx(notifierSaveOptions(notifierQueue));
      const notification = await commitNotifierQueue(notifierQueue, `delete collection ${collectionKey}`);
      notificationStatus = notification.status;
    }
    ztoolkit.log(`[ApiHandlers] Deleted collection: ${collectionKey} - ${name}`);

    return {
      status: 200,
      statusText: "OK",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        success: true,
        notificationStatus,
        deleted: {
          key: collectionKey,
          name,
          numItems,
          numSubcollections,
          itemsDeleted: body.deleteItems ?? false,
        },
      }),
    };
  } catch (e) {
    const error = e instanceof Error ? e : new Error(String(e));
    Zotero.logError(error);
    return {
      status: 500,
      statusText: "Internal Server Error",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ error: error.message }),
    };
  }
}

/**
 * Handles adding items to a collection.
 */
export async function handleAddItemsToCollection(
  params: Record<string, string>,
  body: { itemKeys: string[]; libraryID?: number },
): Promise<HttpResponse> {
  try {
    const collectionKey = params[1];
    if (!collectionKey) {
      return {
        status: 400,
        statusText: "Bad Request",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({ error: "Missing collectionKey parameter" }),
      };
    }

    if (!body.itemKeys || !Array.isArray(body.itemKeys) || body.itemKeys.length === 0) {
      return {
        status: 400,
        statusText: "Bad Request",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({ error: "Missing or empty itemKeys array" }),
      };
    }

    const libraryID = body.libraryID ?? Zotero.Libraries.userLibraryID;
    const collection = await Zotero.Collections.getByLibraryAndKeyAsync(
      libraryID,
      collectionKey,
    );

    if (!collection) {
      return {
        status: 404,
        statusText: "Not Found",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({
          error: `Collection with key ${collectionKey} not found in library ${libraryID}`,
        }),
      };
    }

    const added: string[] = [];
    const notFound: string[] = [];
    const alreadyInCollection: string[] = [];
    const notTopLevel: string[] = [];

    for (const itemKey of body.itemKeys) {
      const item = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, itemKey);
      if (!item) {
        notFound.push(itemKey);
        continue;
      }
      if (collection.hasItem(item)) {
        alreadyInCollection.push(itemKey);
        continue;
      }
      if (!item.isTopLevelItem()) {
        // Zotero files only top-level items; one child fails the whole batch
        notTopLevel.push(itemKey);
        continue;
      }
      added.push(itemKey);
    }

    let notificationStatus = "not-needed";
    if (added.length > 0) {
      const notifierQueue = createNotifierQueue();
      const items = (await Promise.all(added.map(
        (key: string) => Zotero.Items.getByLibraryAndKeyAsync(libraryID, key),
      ))) as Zotero.Item[];
      await revertOnError(items, () =>
        Zotero.DB.executeTransaction(async () => {
          await collection.addItems(
            items.map((item) => item.id),
            notifierSaveOptions(notifierQueue),
          );
        }),
      );
      const notification = await commitNotifierQueue(notifierQueue, `add items to collection ${collectionKey}`);
      notificationStatus = notification.status;
    }

    ztoolkit.log(
      `[ApiHandlers] Added ${added.length} items to collection ${collectionKey}`,
    );

    return {
      status: 200,
      statusText: "OK",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        success: added.length + alreadyInCollection.length > 0,
        notificationStatus,
        collectionKey,
        added,
        notFound,
        alreadyInCollection,
        ...(notTopLevel.length > 0
          ? {
              notTopLevel,
              hint: "Attachments and notes that belong to an item cannot be filed on their own; add the parent item instead",
            }
          : {}),
      }),
    };
  } catch (e) {
    const error = e instanceof Error ? e : new Error(String(e));
    Zotero.logError(error);
    return {
      status: 500,
      statusText: "Internal Server Error",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ error: error.message }),
    };
  }
}

/**
 * Handles removing items from a collection.
 */
export async function handleRemoveItemsFromCollection(
  params: Record<string, string>,
  body: { itemKeys: string[]; libraryID?: number },
): Promise<HttpResponse> {
  try {
    const collectionKey = params[1];
    if (!collectionKey) {
      return {
        status: 400,
        statusText: "Bad Request",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({ error: "Missing collectionKey parameter" }),
      };
    }

    if (!body.itemKeys || !Array.isArray(body.itemKeys) || body.itemKeys.length === 0) {
      return {
        status: 400,
        statusText: "Bad Request",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({ error: "Missing or empty itemKeys array" }),
      };
    }

    const libraryID = body.libraryID ?? Zotero.Libraries.userLibraryID;
    const collection = await Zotero.Collections.getByLibraryAndKeyAsync(
      libraryID,
      collectionKey,
    );

    if (!collection) {
      return {
        status: 404,
        statusText: "Not Found",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({
          error: `Collection with key ${collectionKey} not found in library ${libraryID}`,
        }),
      };
    }

    const removed: string[] = [];
    const notFound: string[] = [];
    const notInCollection: string[] = [];

    for (const itemKey of body.itemKeys) {
      const item = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, itemKey);
      if (!item) {
        notFound.push(itemKey);
        continue;
      }
      if (!collection.hasItem(item)) {
        notInCollection.push(itemKey);
        continue;
      }
      removed.push(itemKey);
    }

    if (removed.length > 0) {
      const itemIDs = (await Promise.all(removed.map(
        (key: string) => Zotero.Items.getByLibraryAndKeyAsync(libraryID, key),
      ))).map((item) => (item as Zotero.Item).id);
      await Zotero.DB.executeTransaction(async () => {
        await collection.removeItems(itemIDs);
      });
    }

    ztoolkit.log(
      `[ApiHandlers] Removed ${removed.length} items from collection ${collectionKey}`,
    );

    return {
      status: 200,
      statusText: "OK",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        success: true,
        notificationStatus: "completed",
        collectionKey,
        removed,
        notFound,
        notInCollection,
      }),
    };
  } catch (e) {
    const error = e instanceof Error ? e : new Error(String(e));
    Zotero.logError(error);
    return {
      status: 500,
      statusText: "Internal Server Error",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ error: error.message }),
    };
  }
}

/**
 * Moves items to Zotero Trash. Permanent deletion is intentionally unsupported.
 */
export async function handleTrashItems(
  _params: Record<string, string>,
  body: { itemKeys?: string[]; libraryID?: number },
): Promise<HttpResponse> {
  try {
    if (Object.prototype.hasOwnProperty.call(body, "permanent")) {
      return {
        status: 400,
        statusText: "Bad Request",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({
          error:
            "The permanent option is not supported. Items can only be moved to Zotero Trash.",
        }),
      };
    }

    const keys = Array.isArray(body.itemKeys)
      ? [
          ...new Set(
            body.itemKeys
              .map((key) => String(key).trim())
              .filter(Boolean),
          ),
        ]
      : [];

    if (keys.length === 0) {
      return {
        status: 400,
        statusText: "Bad Request",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({ error: "itemKeys array is required" }),
      };
    }

    const libraryID = body.libraryID ?? Zotero.Libraries.userLibraryID;
    const items: Zotero.Item[] = [];
    const notFound: string[] = [];

    for (const key of keys) {
      const item = await Zotero.Items.getByLibraryAndKeyAsync(
        libraryID,
        key,
      );
      if (item) {
        items.push(item);
      } else {
        notFound.push(key);
      }
    }

    if (items.length === 0) {
      return {
        status: 404,
        statusText: "Not Found",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({
          error: `No items found in library ${libraryID}`,
          notFound,
        }),
      };
    }

    const trashed: Array<{
      key: string;
      title: string;
      itemType: string;
    }> = [];
    const notifierQueue = createNotifierQueue();
    let writeFailed = false;
    let writeError: unknown;

    try {
      for (const item of items) {
        const summary = {
          key: item.key,
          title: item.getDisplayTitle ? item.getDisplayTitle() : "",
          itemType: Zotero.ItemTypes.getName(item.itemTypeID),
        };
        item.deleted = true;
        await item.saveTx(notifierSaveOptions(notifierQueue));
        trashed.push(summary);
      }
    } catch (error) {
      writeFailed = true;
      writeError = error;
    }

    // A batch can fail after earlier saveTx calls have committed. Hand their
    // queued notifications to the deferred committer before surfacing the
    // error, matching the other write handlers.
    const notification = await commitNotifierQueue(
      notifierQueue,
      `trash ${trashed.length} item(s)`,
    );
    if (writeFailed) throw writeError;

    ztoolkit.log(`[ApiHandlers] Trashed ${trashed.length} item(s)`);

    return {
      status: 200,
      statusText: "OK",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        success: true,
        notificationStatus: notification.status,
        trashedCount: trashed.length,
        trashed,
        notFound,
      }),
    };
  } catch (e) {
    const error = e instanceof Error ? e : new Error(String(e));
    Zotero.logError(error);
    return {
      status: 500,
      statusText: "Internal Server Error",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ error: error.message }),
    };
  }
}
