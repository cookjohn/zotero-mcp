import { SearchArgumentError } from "./searchQuery";

declare const Zotero: any;

/**
 * The library a call is about. Clients send null, "" or 0 for "not specified",
 * which means the user's own library; Zotero's library IDs start at 1.
 * @throws SearchArgumentError for anything that is not an existing library
 */
export function resolveLibraryID(value: unknown): number {
  if (isLibraryUnspecified(value)) return Zotero.Libraries.userLibraryID;
  const libraryID = Number(value);
  if (!Number.isInteger(libraryID)) {
    throw new SearchArgumentError("Invalid libraryID: must be an integer");
  }
  if (!Zotero.Libraries.exists(libraryID)) {
    throw new SearchArgumentError(
      `Library ${libraryID} does not exist. Use get_libraries to list the available libraries.`,
    );
  }
  return libraryID;
}

export function isLibraryUnspecified(value: unknown): boolean {
  return (
    value === undefined || value === null || String(value).trim() === "" || Number(value) === 0
  );
}

/**
 * Loads the items of a library. Zotero does this when a library is first
 * selected in its window; before that, reading an item or the contents of a
 * collection fails or returns nothing.
 */
export async function openLibrary(libraryID: number): Promise<void> {
  await Zotero.Libraries.get(libraryID).waitForDataLoad("item");
}
