/**
 * API Endpoint Handlers for Zotero MCP Plugin
 */


import { formatItem, formatItems } from "./itemFormatter";
import {
  formatCollection,
  formatCollectionBrief,
  formatCollectionList,
  formatCollectionDetails,
  formatCollectionTree,
} from "./collectionFormatter";
import { handleSearchRequest, MCPError } from "./searchEngine";
import { FulltextService } from "./fulltextService";
import {
  commitNotifierQueue,
  createNotifierQueue,
  notifierSaveOptions,
} from "./deferredNotifierCommitter";

declare let ztoolkit: ZToolkit;

// Define a simple interface for HTTP responses, aligning with what httpServer expects.
interface HttpResponse {
  status: number;
  statusText: string;
  headers?: Record<string, string>;
  body?: string;
}

function resolveLibraryID(query: URLSearchParams): number {
  const rawLibraryID = query.get("libraryID");
  if (rawLibraryID === null) {
    return Zotero.Libraries.userLibraryID;
  }

  // Treat empty or whitespace-only values the same as an omitted libraryID.
  if (!rawLibraryID.trim()) {
    return Zotero.Libraries.userLibraryID;
  }

  const libraryID = Number(rawLibraryID);
  if (!Number.isInteger(libraryID) || !Number.isFinite(libraryID)) {
    throw new MCPError(400, "Invalid libraryID: must be an integer");
  }

  // Some MCP clients pass 0 as a placeholder for the default user library.
  // Zotero library IDs are positive; treat 0 the same as an omitted libraryID.
  if (libraryID === 0) {
    return Zotero.Libraries.userLibraryID;
  }

  return libraryID;
}

/**
 * Handles the /ping endpoint for health checks.
 * @returns A promise that resolves to an HttpResponse.
 */
export async function handlePing(): Promise<HttpResponse> {
  return {
    status: 200,
    statusText: "OK",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({
      message: "pong",
      timestamp: new Date().toISOString(),
    }),
  };
}

/**
 * Handles listing all available Zotero libraries.
 * @param query - URL query parameters.
 * @returns A promise that resolves to an HttpResponse.
 */
export async function handleGetLibraries(
  query: URLSearchParams,
): Promise<HttpResponse> {
  try {
    const limit = parseInt(query.get("limit") || "100", 10);
    const offset = parseInt(query.get("offset") || "0", 10);

    const allLibraries = Zotero.Libraries.getAll();
    const total = allLibraries.length;
    const paginated = allLibraries.slice(offset, offset + limit);
    const libraries = paginated.map((library) => ({
      libraryID: library.libraryID,
      name: library.name,
      libraryType: library.libraryType,
    }));

    return {
      status: 200,
      statusText: "OK",
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "X-Total-Count": total.toString(),
      },
      body: JSON.stringify(libraries),
    };
  } catch (e) {
    const error = e instanceof Error ? e : new Error(String(e));
    Zotero.logError(error);
    return {
      status: 500,
      statusText: "Internal Server Error",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ error: "An unexpected error occurred" }),
    };
  }
}

/**
 * Handles searching Zotero libraries by name.
 * @param query - URL query parameters.
 * @returns A promise that resolves to an HttpResponse.
 */
export async function handleSearchLibraries(
  query: URLSearchParams,
): Promise<HttpResponse> {
  try {
    const q = query.get("q");
    if (!q) {
      return {
        status: 400,
        statusText: "Bad Request",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({ error: "Missing query parameter 'q'" }),
      };
    }

    const limit = parseInt(query.get("limit") || "100", 10);
    const offset = parseInt(query.get("offset") || "0", 10);
    const lowerCaseQuery = q.toLowerCase();

    const matchedLibraries = Zotero.Libraries.getAll().filter((library) =>
      library.name.toLowerCase().includes(lowerCaseQuery),
    );

    const total = matchedLibraries.length;
    const paginated = matchedLibraries.slice(offset, offset + limit);
    const libraries = paginated.map((library) => ({
      libraryID: library.libraryID,
      name: library.name,
      libraryType: library.libraryType,
    }));

    return {
      status: 200,
      statusText: "OK",
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "X-Total-Count": total.toString(),
      },
      body: JSON.stringify(libraries),
    };
  } catch (e) {
    const error = e instanceof Error ? e : new Error(String(e));
    const status = (error as any).status || 500;
    Zotero.logError(error);
    return {
      status,
      statusText: status === 400 ? "Bad Request" : "Internal Server Error",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ error: status === 400 ? error.message : "An unexpected error occurred" }),
    };
  }
}

/**
 * Handles the /items/:itemKey endpoint to retrieve a single item.
 * @param params - URL parameters, where params[1] is the itemKey.
 * @param query - URL query parameters, may contain 'fields'.
 * @returns A promise that resolves to an HttpResponse.
 */
export async function handleGetItem(
  params: Record<string, string>,
  query: URLSearchParams,
): Promise<HttpResponse> {
  const itemKey = params[1];
  if (!itemKey) {
    return {
      status: 400,
      statusText: "Bad Request",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ error: "Missing itemKey parameter" }),
    };
  }

  try {
    const libraryID = resolveLibraryID(query);
    const item = await Zotero.Items.getByLibraryAndKeyAsync(
      libraryID,
      itemKey,
    );

    if (!item) {
      return {
        status: 404,
        statusText: "Not Found",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({ error: `Item with key ${itemKey} not found` }),
      };
    }

    // #105: item data is loaded lazily per library — load explicitly so
    // feed/group libraries not opened this session don't return empty fields
    await Zotero.Items.loadDataTypes([item]);

    const fieldsParam = query.get("fields");
    const fields = fieldsParam ? fieldsParam.split(",") : undefined;
    const formattedItem = await formatItem(item, fields);

    return {
      status: 200,
      statusText: "OK",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify(formattedItem),
    };
  } catch (e) {
    const error = e instanceof Error ? e : new Error(String(e));
    const status = (error as any).status || 500;
    Zotero.logError(error);
    return {
      status,
      statusText: status === 400 ? "Bad Request" : "Internal Server Error",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ error: status === 400 ? error.message : "An unexpected error occurred" }),
    };
  }
}

/**
 * Handles the /search endpoint to search for items.
 * @param query - URL query parameters for the search.
 * @returns A promise that resolves to an HttpResponse.
 */
export async function handleSearch(
  query: URLSearchParams,
): Promise<HttpResponse> {
  ztoolkit.log("[MCP ApiHandlers] handleSearch called");

  try {
    // Convert URLSearchParams to a plain object for handleSearchRequest
    // Convert URLSearchParams to a plain object, handling tags specifically
    const searchParams: Record<string, any> = {};
    for (const [key, value] of query.entries()) {
      if (key === "tags") {
        // Split comma-separated tags into an array
        searchParams[key] = value
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean);
      } else {
        searchParams[key] = value;
      }
    }

    const libraryID = resolveLibraryID(query);
    if (query.has("libraryID")) {
      searchParams.libraryID = libraryID;
    }

    // Backward compatibility: if 'tag' is present but 'tags' is not, use 'tag'
    if (searchParams.tag && !searchParams.tags) {
      searchParams.tags = [searchParams.tag];
    }

    // Set default values for new tag parameters if not provided
    if (searchParams.tags) {
      searchParams.tagMode = searchParams.tagMode || "any";
      searchParams.tagMatch = searchParams.tagMatch || "exact";
    }

    ztoolkit.log(
      `[MCP ApiHandlers] Converted search params: ${JSON.stringify(searchParams)}`,
    );

    const searchResult = await handleSearchRequest(searchParams);

    ztoolkit.log(
      `[MCP ApiHandlers] Search engine returned ${searchResult.results?.length || 0} results`,
    );

    // The search result from searchEngine already contains formatted items.
    const response = {
      status: 200,
      statusText: "OK",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify(searchResult),
    };

    ztoolkit.log(
      `[MCP ApiHandlers] Returning response with body length: ${response.body.length}`,
    );

    return response;
  } catch (e) {
    const error = e instanceof Error ? e : new Error(String(e));
    ztoolkit.log(
      `[MCP ApiHandlers] Error in handleSearch: ${error.message}`,
      "error",
    );
    ztoolkit.log(`[MCP ApiHandlers] Error stack: ${error.stack}`, "error");
    Zotero.logError(error);

    // Check if it's a custom error with a status code
    const status = (error as any).status || 500;

    const errorResponse = {
      status,
      statusText: status === 400 ? "Bad Request" : "Internal Server Error",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ error: error.message }),
    };

    ztoolkit.log(
      `[MCP ApiHandlers] Returning error response: ${errorResponse.status} ${errorResponse.statusText}`,
      "error",
    );

    return errorResponse;
  }
}

/**
 * Handles GET /collections endpoint.
 * @param query - URL query parameters.
 * @returns A promise that resolves to an HttpResponse.
 */
export async function handleGetCollections(
  query: URLSearchParams,
): Promise<HttpResponse> {
  try {
    const libraryID = resolveLibraryID(query);
    const limit = parseInt(query.get("limit") || "100", 10);
    const offset = parseInt(query.get("offset") || "0", 10);
    const sort = query.get("sort") || "name";
    const direction = query.get("direction") || "asc";
    const recursive = query.get("recursive") === "true";
    const parentCollection = query.get("parentCollection");

    let collections: Zotero.Collection[] = [];
    if (parentCollection) {
      const parent = await Zotero.Collections.getByLibraryAndKeyAsync(
        libraryID,
        parentCollection,
      );
      if (!parent) {
        return {
          status: 404,
          statusText: "Not Found",
          headers: { "Content-Type": "application/json; charset=utf-8" },
          body: JSON.stringify({
            error: `Parent collection ${parentCollection} not found`,
          }),
        };
      }
      const childIDs = parent.getChildCollections(true);
      collections = Zotero.Collections.get(childIDs) as Zotero.Collection[];
    } else {
      // getByLibrary without the second parameter returns only top-level collections
      collections = Zotero.Collections.getByLibrary(libraryID) as Zotero.Collection[];
    }

    // Sorting
    collections.sort((a: any, b: any) => {
      const aVal = a[sort] || "";
      const bVal = b[sort] || "";
      if (aVal < bVal) return direction === "asc" ? -1 : 1;
      if (aVal > bVal) return direction === "asc" ? 1 : -1;
      return 0;
    });

    // When recursive, return the full nested tree (pagination does not apply)
    if (recursive) {
      const tree = collections.map(formatCollectionTree);
      return {
        status: 200,
        statusText: "OK",
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "X-Total-Count": collections.length.toString(),
        },
        body: JSON.stringify(tree),
      };
    }

    const total = collections.length;
    const paginated = collections.slice(offset, offset + limit);

    return {
      status: 200,
      statusText: "OK",
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "X-Total-Count": total.toString(),
      },
      body: JSON.stringify(formatCollectionList(paginated)),
    };
  } catch (e) {
    const error = e instanceof Error ? e : new Error(String(e));
    const status = (error as any).status || 500;
    Zotero.logError(error);
    return {
      status,
      statusText: status === 400 ? "Bad Request" : "Internal Server Error",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ error: status === 400 ? error.message : "An unexpected error occurred" }),
    };
  }
}

/**
 * Handles GET /collections/search endpoint.
 * @param query - URL query parameters.
 * @returns A promise that resolves to an HttpResponse.
 */
export async function handleSearchCollections(
  query: URLSearchParams,
): Promise<HttpResponse> {
  try {
    const q = query.get("q");
    if (!q) {
      return {
        status: 400,
        statusText: "Bad Request",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({ error: "Missing query parameter 'q'" }),
      };
    }
    const libraryID = resolveLibraryID(query);
    const limit = parseInt(query.get("limit") || "100", 10);
    const offset = parseInt(query.get("offset") || "0", 10);

    const allCollections = Zotero.Collections.getByLibrary(libraryID, true) || [];
    const lowerCaseQuery = q.toLowerCase();

    const matchedCollections = allCollections.filter(
      (collection: Zotero.Collection) =>
        collection.name.toLowerCase().includes(lowerCaseQuery),
    );

    const collections = matchedCollections;
    const total = collections.length;
    const paginated = collections.slice(offset, offset + limit);

    return {
      status: 200,
      statusText: "OK",
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "X-Total-Count": total.toString(),
      },
      body: JSON.stringify(formatCollectionList(paginated)),
    };
  } catch (e) {
    const error = e instanceof Error ? e : new Error(String(e));
    const status = (error as any).status || 500;
    Zotero.logError(error);
    return {
      status,
      statusText: status === 400 ? "Bad Request" : "Internal Server Error",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ error: status === 400 ? error.message : "An unexpected error occurred" }),
    };
  }
}

/**
 * Handles GET /collections/:collectionKey endpoint.
 * @param params - URL parameters.
 * @param query - URL query parameters.
 * @returns A promise that resolves to an HttpResponse.
 */
export async function handleGetCollectionDetails(
  params: Record<string, string>,
  query: URLSearchParams,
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
    const libraryID = resolveLibraryID(query);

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
          error: `Collection with key ${collectionKey} not found`,
        }),
      };
    }

    const options = {
      includeItems: query.get("includeItems") === "true",
      includeSubcollections: query.get("includeSubcollections") === "true",
      itemsLimit: parseInt(query.get("itemsLimit") || "50", 10),
    };

    return {
      status: 200,
      statusText: "OK",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify(await formatCollectionDetails(collection, options)),
    };
  } catch (e) {
    const error = e instanceof Error ? e : new Error(String(e));
    const status = (error as any).status || 500;
    Zotero.logError(error);
    return {
      status,
      statusText: status === 400 ? "Bad Request" : "Internal Server Error",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ error: status === 400 ? error.message : "An unexpected error occurred" }),
    };
  }
}

/**
 * Handles GET /collections/:collectionKey/items endpoint.
 * @param params - URL parameters.
 * @param query - URL query parameters.
 * @returns A promise that resolves to an HttpResponse.
 */
export async function handleGetCollectionItems(
  params: Record<string, string>,
  query: URLSearchParams,
): Promise<HttpResponse> {
  try {
    const collectionKey = params[1];
    ztoolkit.log(`[ApiHandlers] Getting collection items for key: ${collectionKey}`);
    
    if (!collectionKey) {
      return {
        status: 400,
        statusText: "Bad Request",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({ error: "Missing collectionKey parameter" }),
      };
    }
    const libraryID = resolveLibraryID(query);

    ztoolkit.log(`[ApiHandlers] Using libraryID: ${libraryID}`);

    const collection = await Zotero.Collections.getByLibraryAndKeyAsync(
      libraryID,
      collectionKey,
    );

    if (!collection) {
      ztoolkit.log(`[ApiHandlers] Collection not found: ${collectionKey} in library ${libraryID}`, "error");
      return {
        status: 404,
        statusText: "Not Found",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({
          error: `Collection with key ${collectionKey} not found`,
        }),
      };
    }

    ztoolkit.log(`[ApiHandlers] Found collection: ${collection.name}`);

    const limit = parseInt(query.get("limit") || "100", 10);
    const offset = parseInt(query.get("offset") || "0", 10);
    const fields = query.get("fields")?.split(",");

    ztoolkit.log(`[ApiHandlers] Pagination: limit=${limit}, offset=${offset}`);
    ztoolkit.log(`[ApiHandlers] Fields requested: ${fields?.join(", ") || "default"}`);

    const itemIDs = collection.getChildItems(true);
    const total = itemIDs.length;
    ztoolkit.log(`[ApiHandlers] Collection contains ${total} items, IDs: [${itemIDs.slice(0, 5).join(", ")}${itemIDs.length > 5 ? "..." : ""}]`);
    
    const paginatedIDs = itemIDs.slice(offset, offset + limit);
    ztoolkit.log(`[ApiHandlers] Paginated IDs: [${paginatedIDs.join(", ")}]`);
    
    const items = Zotero.Items.get(paginatedIDs);
    ztoolkit.log(`[ApiHandlers] Retrieved ${items.length} item objects from Zotero`);

    ztoolkit.log(`[ApiHandlers] Starting formatItems...`);
    const formattedItems = await formatItems(items, fields);
    ztoolkit.log(`[ApiHandlers] Formatted ${formattedItems.length} items`);

    return {
      status: 200,
      statusText: "OK",
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "X-Total-Count": total.toString(),
      },
      body: JSON.stringify(formattedItems),
    };
  } catch (e) {
    const error = e instanceof Error ? e : new Error(String(e));
    const status = (error as any).status || 500;
    ztoolkit.log(`[ApiHandlers] Error in handleGetCollectionItems: ${error.message}`, "error");
    ztoolkit.log(`[ApiHandlers] Error stack: ${error.stack}`, "error");
    Zotero.logError(error);
    return {
      status,
      statusText: status === 400 ? "Bad Request" : "Internal Server Error",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ error: status === 400 ? error.message : "An unexpected error occurred" }),
    };
  }
}

/**
 * Handles GET /collections/:collectionKey/subcollections endpoint.
 * @param params - URL parameters.
 * @param query - URL query parameters.
 * @returns A promise that resolves to an HttpResponse.
 */
export async function handleGetSubcollections(
  params: Record<string, string>,
  query: URLSearchParams,
): Promise<HttpResponse> {
  try {
    const collectionKey = params[1];
    ztoolkit.log(`[ApiHandlers] Getting subcollections for key: ${collectionKey}`);
    
    if (!collectionKey) {
      return {
        status: 400,
        statusText: "Bad Request",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({ error: "Missing collectionKey parameter" }),
      };
    }
    
    const libraryID = resolveLibraryID(query);

    ztoolkit.log(`[ApiHandlers] Using libraryID: ${libraryID}`);

    const collection = await Zotero.Collections.getByLibraryAndKeyAsync(
      libraryID,
      collectionKey,
    );

    if (!collection) {
      ztoolkit.log(`[ApiHandlers] Collection not found: ${collectionKey} in library ${libraryID}`, "error");
      return {
        status: 404,
        statusText: "Not Found",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({
          error: `Collection with key ${collectionKey} not found`,
        }),
      };
    }

    ztoolkit.log(`[ApiHandlers] Found collection: ${collection.name}`);

    const limit = parseInt(query.get("limit") || "100", 10);
    const offset = parseInt(query.get("offset") || "0", 10);
    const includeRecursive = query.get("recursive") === "true";

    ztoolkit.log(`[ApiHandlers] Pagination: limit=${limit}, offset=${offset}, recursive=${includeRecursive}`);

    // Get subcollections IDs (second parameter is includeTrashed)
    const subcollectionIDs = collection.getChildCollections(true, false);
    const total = subcollectionIDs.length;
    ztoolkit.log(`[ApiHandlers] Collection contains ${total} subcollections, IDs: [${subcollectionIDs.slice(0, 5).join(", ")}${subcollectionIDs.length > 5 ? "..." : ""}]`);

    // If recursive is enabled, build the full nested tree (pagination does not apply)
    if (includeRecursive) {
      const subcollections = Zotero.Collections.get(subcollectionIDs) as Zotero.Collection[];
      const tree = subcollections.map(formatCollectionTree);
      ztoolkit.log(`[ApiHandlers] Returning recursive tree with ${tree.length} top-level subcollections`);
      return {
        status: 200,
        statusText: "OK",
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "X-Total-Count": total.toString(),
        },
        body: JSON.stringify(tree),
      };
    }

    const paginatedIDs = subcollectionIDs.slice(offset, offset + limit);
    ztoolkit.log(`[ApiHandlers] Paginated IDs: [${paginatedIDs.join(", ")}]`);

    const subcollections = Zotero.Collections.get(paginatedIDs) as Zotero.Collection[];
    ztoolkit.log(`[ApiHandlers] Retrieved ${subcollections.length} subcollection objects from Zotero`);

    // Format subcollections
    const formattedSubcollections = formatCollectionList(subcollections);

    ztoolkit.log(`[ApiHandlers] Formatted ${formattedSubcollections.length} subcollections`);

    return {
      status: 200,
      statusText: "OK",
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "X-Total-Count": total.toString(),
      },
      body: JSON.stringify(formattedSubcollections),
    };
  } catch (e) {
    const error = e instanceof Error ? e : new Error(String(e));
    const status = (error as any).status || 500;
    ztoolkit.log(`[ApiHandlers] Error in handleGetSubcollections: ${error.message}`, "error");
    ztoolkit.log(`[ApiHandlers] Error stack: ${error.stack}`, "error");
    Zotero.logError(error);
    return {
      status,
      statusText: status === 400 ? "Bad Request" : "Internal Server Error",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ error: status === 400 ? error.message : "An unexpected error occurred" }),
    };
  }
}

// REMOVED: handleGetPDFContent - replaced by unified get_content tool


// REMOVED: handleSearchAnnotations - replaced by SmartAnnotationExtractor in MCP tools

/**
 * Handles GET /items/:itemKey/notes endpoint.
 * @param params - URL parameters, where params[1] is the itemKey.
 * @param query - URL query parameters.
 * @returns A promise that resolves to an HttpResponse.
 */
export async function handleGetItemNotes(
  params: Record<string, string>,
  query: URLSearchParams,
): Promise<HttpResponse> {
  const itemKey = params[1];
  if (!itemKey) {
    return {
      status: 400,
      statusText: "Bad Request",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ error: "Missing itemKey parameter" }),
    };
  }

  ztoolkit.log(`[MCP ApiHandlers] Getting notes for item ${itemKey}`);

  try {
    // Note: This function should be replaced by unified content tools
    // For now, return empty result to maintain compatibility
    const allNotes: any[] = [];

    // 添加分页支持
    const limit = Math.min(parseInt(query.get("limit") || "20", 10), 100);
    const offset = parseInt(query.get("offset") || "0", 10);
    const totalCount = allNotes.length;
    const paginatedNotes = allNotes.slice(offset, offset + limit);

    return {
      status: 200,
      statusText: "OK",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        // 元数据在前
        pagination: {
          limit,
          offset,
          total: totalCount,
          hasMore: offset + limit < totalCount,
        },
        totalCount,
        version: "2.0",
        endpoint: "items/notes",
        itemKey,
        // 数据在后
        notes: paginatedNotes,
      }),
    };
  } catch (e) {
    const error = e instanceof Error ? e : new Error(String(e));
    ztoolkit.log(
      `[MCP ApiHandlers] Error in handleGetItemNotes: ${error.message}`,
      "error",
    );
    Zotero.logError(error);

    if (error.message.includes("not found")) {
      return {
        status: 404,
        statusText: "Not Found",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({ error: error.message }),
      };
    }

    return {
      status: 500,
      statusText: "Internal Server Error",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ error: "An unexpected error occurred" }),
    };
  }
}

/**
 * Handles GET /items/:itemKey/annotations endpoint.
 * @param params - URL parameters, where params[1] is the itemKey.
 * @param query - URL query parameters.
 * @returns A promise that resolves to an HttpResponse.
 */
export async function handleGetItemAnnotations(
  params: Record<string, string>,
  query: URLSearchParams,
): Promise<HttpResponse> {
  const itemKey = params[1];
  if (!itemKey) {
    return {
      status: 400,
      statusText: "Bad Request",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ error: "Missing itemKey parameter" }),
    };
  }

  ztoolkit.log(`[MCP ApiHandlers] Getting annotations for item ${itemKey}`);

  try {
    // Note: This function should be replaced by SmartAnnotationExtractor
    // For now, return empty result to maintain compatibility
    const annotations: any[] = [];

    // Apply optional filtering
    let filteredAnnotations = annotations;

    const typeFilter = query.get("type");
    if (typeFilter) {
      const types = typeFilter.split(",").map((t) => t.trim());
      filteredAnnotations = annotations.filter((ann) =>
        types.includes(ann.type),
      );
    }

    const colorFilter = query.get("color");
    if (colorFilter) {
      filteredAnnotations = filteredAnnotations.filter(
        (ann) => ann.color === colorFilter,
      );
    }

    // 添加分页支持
    const limit = Math.min(parseInt(query.get("limit") || "20", 10), 100);
    const offset = parseInt(query.get("offset") || "0", 10);
    const totalCount = filteredAnnotations.length;
    const paginatedAnnotations = filteredAnnotations.slice(offset, offset + limit);

    return {
      status: 200,
      statusText: "OK",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        // 元数据在前
        pagination: {
          limit,
          offset,
          total: totalCount,
          hasMore: offset + limit < totalCount,
        },
        totalCount,
        version: "2.0",
        endpoint: "items/annotations",
        itemKey,
        // 数据在后
        annotations: paginatedAnnotations,
      }),
    };
  } catch (e) {
    const error = e instanceof Error ? e : new Error(String(e));
    ztoolkit.log(
      `[MCP ApiHandlers] Error in handleGetItemAnnotations: ${error.message}`,
      "error",
    );
    Zotero.logError(error);

    if (error.message.includes("not found")) {
      return {
        status: 404,
        statusText: "Not Found",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({ error: error.message }),
      };
    }

    return {
      status: 500,
      statusText: "Internal Server Error",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ error: "An unexpected error occurred" }),
    };
  }
}


// REMOVED: handleGetAnnotationById - replaced by SmartAnnotationExtractor in MCP tools

// REMOVED: handleGetAnnotationsBatch - replaced by SmartAnnotationExtractor in MCP tools

// REMOVED: handleGetItemFulltext - replaced by unified get_content tool

// REMOVED: handleGetAttachmentContent - replaced by unified get_content tool

/**
 * Handles GET /search/fulltext endpoint.
 * @param query - URL query parameters.
 * @returns A promise that resolves to an HttpResponse.
 */
export async function handleSearchFulltext(
  query: URLSearchParams,
): Promise<HttpResponse> {
  const q = query.get("q");
  if (!q || q.trim().length === 0) {
    return {
      status: 400,
      statusText: "Bad Request",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ error: "Missing query parameter 'q'" }),
    };
  }

  ztoolkit.log(`[MCP ApiHandlers] Searching fulltext for: "${q}"`);

  try {
    const libraryID = resolveLibraryID(query);
    const fulltextService = new FulltextService();
    
    // Parse search options
    const options = {
      libraryID,
      itemKeys: query.get("itemKeys")?.split(",") || null,
      contextLength: parseInt(query.get("contextLength") || "200", 10),
      maxResults: Math.min(parseInt(query.get("maxResults") || "50", 10), 200),
      caseSensitive: query.get("caseSensitive") === "true"
    };

    const searchResult = await fulltextService.searchFulltext(q, options);

    return {
      status: 200,
      statusText: "OK",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify(searchResult, null, 2),
    };
  } catch (e) {
    const error = e instanceof Error ? e : new Error(String(e));
    const status = (error as any).status || 500;
    ztoolkit.log(
      `[MCP ApiHandlers] Error in handleSearchFulltext: ${error.message}`,
      "error",
    );
    Zotero.logError(error);

    return {
      status,
      statusText: status === 400 ? "Bad Request" : "Internal Server Error",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ error: status === 400 ? error.message : "An unexpected error occurred" }),
    };
  }
}

/**
 * Handles GET /items/:itemKey/abstract endpoint.
 * @param params - URL parameters, where params[1] is the itemKey.
 * @param query - URL query parameters.
 * @returns A promise that resolves to an HttpResponse.
 */
export async function handleGetItemAbstract(
  params: Record<string, string>,
  query: URLSearchParams,
): Promise<HttpResponse> {
  const itemKey = params[1];
  if (!itemKey) {
    return {
      status: 400,
      statusText: "Bad Request",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ error: "Missing itemKey parameter" }),
    };
  }

  ztoolkit.log(`[MCP ApiHandlers] Getting abstract for item ${itemKey}`);

  try {
    const libraryID = resolveLibraryID(query);
    const item = await Zotero.Items.getByLibraryAndKeyAsync(
      libraryID,
      itemKey,
    );

    if (!item) {
      return {
        status: 404,
        statusText: "Not Found",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({ error: `Item with key ${itemKey} not found` }),
      };
    }

    const fulltextService = new FulltextService();
    const abstract = fulltextService.getItemAbstract(item);

    if (!abstract) {
      return {
        status: 404,
        statusText: "Not Found",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({ error: "No abstract found for this item" }),
      };
    }

    const format = query.get("format") || "json";
    
    if (format === "text") {
      return {
        status: 200,
        statusText: "OK",
        headers: { "Content-Type": "text/plain; charset=utf-8" },
        body: abstract,
      };
    } else {
      return {
        status: 200,
        statusText: "OK",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({
          itemKey,
          title: item.getDisplayTitle(),
          abstract,
          length: abstract.length,
          extractedAt: new Date().toISOString()
        }, null, 2),
      };
    }
  } catch (e) {
    const error = e instanceof Error ? e : new Error(String(e));
    const status = (error as any).status || 500;
    ztoolkit.log(
      `[MCP ApiHandlers] Error in handleGetItemAbstract: ${error.message}`,
      "error",
    );
    Zotero.logError(error);

    return {
      status,
      statusText: status === 400 ? "Bad Request" : "Internal Server Error",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ error: status === 400 ? error.message : "An unexpected error occurred" }),
    };
  }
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

    if (body.name !== undefined) {
      if (body.name.trim().length === 0) {
        return {
          status: 400,
          statusText: "Bad Request",
          headers: { "Content-Type": "application/json; charset=utf-8" },
          body: JSON.stringify({ error: "Collection name cannot be empty" }),
        };
      }
      collection.name = body.name.trim();
    }

    if (body.parentCollection !== undefined) {
      if (body.parentCollection === "") {
        // Move to top level
        (collection as any).parentKey = false;
      } else {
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
        collection.parentKey = body.parentCollection;
      }
    }

    const notifierQueue = createNotifierQueue();
    await collection.saveTx(notifierSaveOptions(notifierQueue));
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
      added.push(itemKey);
    }

    let notificationStatus = "not-needed";
    if (added.length > 0) {
      const notifierQueue = createNotifierQueue();
      const itemIDs = (await Promise.all(added.map(
        (key: string) => Zotero.Items.getByLibraryAndKeyAsync(libraryID, key),
      ))).map((item) => (item as Zotero.Item).id);
      await Zotero.DB.executeTransaction(async () => {
        await collection.addItems(itemIDs, notifierSaveOptions(notifierQueue));
      });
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
        success: true,
        notificationStatus,
        collectionKey,
        added,
        notFound,
        alreadyInCollection,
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

function summarizeTrashItem(item: Zotero.Item): {
  key: string;
  title: string;
  itemType: string;
  parentItemKey?: string;
} {
  const summary: {
    key: string;
    title: string;
    itemType: string;
    parentItemKey?: string;
  } = {
    key: item.key,
    title: item.getDisplayTitle ? item.getDisplayTitle() : "",
    itemType: Zotero.ItemTypes.getName(item.itemTypeID),
  };
  if (item.parentKey) {
    summary.parentItemKey = item.parentKey;
  }
  return summary;
}

/**
 * Lists items in Zotero Trash for a library.
 * Uses Zotero.Items.getDeleted(), which is available in Zotero 7-10.
 */
export async function handleGetTrash(
  query: URLSearchParams,
): Promise<HttpResponse> {
  try {
    const libraryID = resolveLibraryID(query);
    const rawLimit = parseInt(query.get("limit") || "100", 10);
    const rawOffset = parseInt(query.get("offset") || "0", 10);
    const limit = Number.isFinite(rawLimit) && rawLimit >= 0 ? rawLimit : 100;
    const offset =
      Number.isFinite(rawOffset) && rawOffset >= 0 ? rawOffset : 0;

    const deletedIDs = (await Zotero.Items.getDeleted(
      libraryID,
      true,
    )) as number[];
    const allIDs = Array.isArray(deletedIDs) ? deletedIDs : [];
    const total = allIDs.length;
    const pageIDs = allIDs.slice(offset, offset + limit);

    let items: Zotero.Item[] = [];
    if (pageIDs.length > 0) {
      const loaded = (await Zotero.Items.getAsync(pageIDs)) as Zotero.Item[];
      const byID = new Map(loaded.map((item) => [item.id, item]));
      items = pageIDs
        .map((id) => byID.get(id))
        .filter((item): item is Zotero.Item => Boolean(item));
      if (items.length > 0) {
        // Zotero 9/10 loads item data lazily per library (#105)
        await Zotero.Items.loadDataTypes(items);
      }
    }

    return {
      status: 200,
      statusText: "OK",
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "X-Total-Count": total.toString(),
      },
      body: JSON.stringify({
        libraryID,
        pagination: {
          limit,
          offset,
          total,
          hasMore: offset + pageIDs.length < total,
        },
        items: items.map(summarizeTrashItem),
      }),
    };
  } catch (e) {
    const error = e instanceof Error ? e : new Error(String(e));
    const status = (error as any).status || 500;
    Zotero.logError(error);
    return {
      status,
      statusText: status === 400 ? "Bad Request" : "Internal Server Error",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        error: status === 400 ? error.message : "An unexpected error occurred",
      }),
    };
  }
}

/**
 * Restores items from Zotero Trash. Mirrors Zotero's "Restore to Library":
 * restoring a top-level item also restores its trashed child notes and
 * attachments.
 */
export async function handleRestoreItem(
  _params: Record<string, string>,
  body: { itemKeys?: string[]; libraryID?: number },
): Promise<HttpResponse> {
  try {
    const keys = Array.isArray(body.itemKeys)
      ? [
          ...new Set(
            body.itemKeys.map((key) => String(key).trim()).filter(Boolean),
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

    // Zotero 9/10 loads item data lazily per library; childItems is needed to
    // find trashed children of restored top-level items.
    await Zotero.Items.loadDataTypes(items);

    const restored: Array<{
      key: string;
      title: string;
      itemType: string;
      parentItemKey?: string;
    }> = [];
    const notInTrash: string[] = [];
    const restoredIDs = new Set<number>();
    const notifierQueue = createNotifierQueue();
    let writeFailed = false;
    let writeError: unknown;

    const restoreItem = async (item: Zotero.Item) => {
      if (restoredIDs.has(item.id)) return;
      restoredIDs.add(item.id);
      const summary = summarizeTrashItem(item);
      item.deleted = false;
      await item.saveTx(notifierSaveOptions(notifierQueue));
      restored.push(summary);
    };

    try {
      for (const item of items) {
        if (restoredIDs.has(item.id)) continue;
        if (!item.deleted) {
          notInTrash.push(item.key);
          continue;
        }

        await restoreItem(item);

        // Restoring a top-level item also restores its trashed children,
        // matching Zotero's own restoreSelectedItems() behavior.
        if (!item.parentKey) {
          const childIDs: number[] = [];
          if (!item.isNote()) {
            childIDs.push(...item.getNotes(true));
          }
          if (!item.isAttachment()) {
            childIDs.push(...item.getAttachments(true));
          }
          if (childIDs.length > 0) {
            const children = (await Zotero.Items.getAsync([
              ...new Set(childIDs),
            ])) as Zotero.Item[];
            const trashedChildren = children.filter((child) => child?.deleted);
            if (trashedChildren.length > 0) {
              await Zotero.Items.loadDataTypes(trashedChildren);
              for (const child of trashedChildren) {
                await restoreItem(child);
              }
            }
          }
        }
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
      `restore ${restored.length} item(s) from trash`,
    );
    if (writeFailed) throw writeError;

    ztoolkit.log(
      `[ApiHandlers] Restored ${restored.length} item(s) from trash`,
    );

    return {
      status: 200,
      statusText: "OK",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        success: true,
        notificationStatus: notification.status,
        restoredCount: restored.length,
        restored,
        notInTrash,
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
