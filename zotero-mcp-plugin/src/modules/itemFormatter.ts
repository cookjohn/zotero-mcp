import { cutText } from "./annotationQuery";
import { getAttachmentKind, loadItems } from "./attachmentText";
import { getCollectionPath } from "./collectionFormatter";
import { TextFormatter } from "./textFormatter";

declare let ztoolkit: ZToolkit;
declare const IOUtils: any;

/** Notes are named with their beginning; get_content reads them in full. */
const MAX_NOTES = 20;
const NOTE_EXCERPT_CHARS = 300;
/** Text shown when the requested item is a note itself. */
const NOTE_CHARS = 3000;

/**
 * Formats a single Zotero item into a brief JSON object for search results.
 * @param item The Zotero.Item object to format.
 * @returns A JSON object with essential item details.
 */
export function formatItemBrief(item: Zotero.Item): Record<string, any> {
  return {
    key: item.key,
    itemType: item.itemType,
    title: item.getField("title") || "No Title",
    creators: item
      .getCreators()
      .map((c) => `${c.firstName || ""} ${c.lastName || ""}`.trim())
      .join(", "),
    // "date" keeps its name but holds the year, also for patents and cases
    date: String(item.getField("year" as any) || "").replace("0000", ""),
  };
}

/** One line of a collection listing: what is needed to tell items apart. */
export function formatItemListing(item: any): Record<string, any> {
  const publication = item.isRegularItem()
    ? item.getField("publicationTitle", false, true)
    : "";
  const DOI = item.isRegularItem() ? item.getField("DOI") : "";
  return {
    ...formatItemBrief(item),
    ...(publication && { publicationTitle: publication }),
    ...(DOI && { DOI }),
    tags: getTagNames(item),
  };
}

/** Link that selects the item in Zotero; feeds have none. */
export function getSelectUrl(item: any): string | undefined {
  const library: any = Zotero.Libraries.get(item.libraryID);
  if (library?.libraryType === "feed") return undefined;
  const path =
    library?.libraryType === "group" ? `groups/${library.groupID}` : "library";
  return `zotero://select/${path}/items/${item.key}`;
}

function getTagNames(item: any): string[] {
  return item.getTags().map((tag: any) => tag.tag);
}

function getNoteText(note: any): string {
  return TextFormatter.htmlToText(note.getNote() || "").trim();
}

function describeText(text: string, maxChars: number): Record<string, any> {
  return {
    content: cutText(text, maxChars),
    ...(text.length > maxChars && { truncated: true }),
    contentLength: text.length,
  };
}

async function formatNotes(item: any): Promise<Record<string, any>> {
  const ids: number[] = item.isRegularItem() ? item.getNotes() : [];
  const notes = (await loadItems(ids.slice(0, MAX_NOTES))).map((note) => ({
    key: note.key,
    title: note.getNoteTitle(),
    ...describeText(getNoteText(note), NOTE_EXCERPT_CHARS),
  }));
  return {
    notes,
    ...(ids.length > notes.length && {
      noteCount: ids.length,
      notesMessage: `Only the first ${notes.length} notes are listed; get_annotations with types ["note"] pages through all of them.`,
    }),
  };
}

async function formatAttachment(attachment: any): Promise<Record<string, any>> {
  const path = attachment.getFilePath() || "";
  let size = 0;
  if (path) {
    try {
      size = (await IOUtils.stat(path)).size;
    } catch {
      // Not downloaded to this computer
    }
  }
  return {
    key: attachment.key,
    title: attachment.getField("title"),
    filename: attachment.attachmentFilename || "",
    contentType: attachment.attachmentContentType || "",
    linkMode: attachment.attachmentLinkMode,
    hasFulltext: getAttachmentKind(attachment) !== null,
    path,
    size,
    url: attachment.getField("url"),
  };
}

function formatCollections(item: any): Array<Record<string, any>> {
  return item
    .getCollections()
    .map((id: number) => Zotero.Collections.get(id))
    .filter(Boolean)
    .map((collection: any) => ({
      key: collection.key,
      name: collection.name,
      path: getCollectionPath(collection),
    }));
}

/** Everything known about the item, by type (#96, #91). */
function getDefaultFields(item: any): string[] {
  const common = ["tags", "collections", "dateAdded", "dateModified"];
  if (item.isNote() || item.isAnnotation()) return ["title", "content", ...common];
  if (item.isAttachment()) return ["title", "file", ...common];
  const typeFields = Zotero.ItemFields.getItemTypeFields(item.itemTypeID).map(
    (fieldID: number) => Zotero.ItemFields.getName(fieldID) as string,
  );
  return ["title", ...typeFields, "creators", ...common, "notes", "attachments"];
}

async function readField(item: any, field: string): Promise<Record<string, any>> {
  switch (field) {
    case "key":
    case "itemType":
      return {}; // Always part of the result
    case "creators":
      return {
        creators: item.getCreators().map((creator: any) => ({
          firstName: creator.firstName || "",
          lastName: creator.lastName || "",
          creatorType: Zotero.CreatorTypes.getName(creator.creatorTypeID) || "unknown",
        })),
      };
    case "tags":
      return { tags: getTagNames(item) };
    case "collections":
      return { collections: formatCollections(item) };
    case "notes":
      return formatNotes(item);
    case "attachments": {
      const ids = item.isRegularItem() ? item.getAttachments() : [];
      return {
        attachments: await Promise.all((await loadItems(ids)).map(formatAttachment)),
      };
    }
    case "file": {
      const { key: _key, title: _title, ...file } = await formatAttachment(item);
      return file;
    }
    case "content":
      if (item.isNote()) return describeText(getNoteText(item), NOTE_CHARS);
      return {
        content: item.annotationText || item.annotationComment || "",
        ...(item.annotationText &&
          item.annotationComment && { comment: item.annotationComment }),
      };
    default:
      return { [field]: String(item.getField(field) ?? "") };
  }
}

/**
 * Formats a single Zotero item into a detailed JSON object.
 * @param item The Zotero.Item object to format.
 * @param fields Optional array of fields to include in the output.
 * @returns A JSON object representing the item.
 */
export async function formatItem(
  item: any,
  fields: string[] = getDefaultFields(item),
): Promise<Record<string, any>> {
  const zoteroUrl = getSelectUrl(item);
  const result: Record<string, any> = {
    key: item.key,
    itemType: item.itemType,
    ...(zoteroUrl && { zoteroUrl }),
    ...(item.parentKey && { parentItem: item.parentKey }),
  };
  for (const field of new Set(fields)) {
    try {
      Object.assign(result, await readField(item, field));
    } catch (error) {
      // One unreadable field must not hide the others
      ztoolkit.log(`[ItemFormatter] ${item.key}: cannot read ${field}: ${error}`, "warn");
      result[field] = null;
    }
  }
  return result;
}

/** Formats several items; one that fails is reported in its place. */
export async function formatItems(
  items: any[],
  fields?: string[],
): Promise<Array<Record<string, any>>> {
  return Promise.all(
    items.map(async (item) => {
      try {
        return await formatItem(item, fields);
      } catch (error) {
        ztoolkit.log(`[ItemFormatter] Error formatting ${item.key}: ${error}`, "error");
        return { key: item.key, error: error instanceof Error ? error.message : String(error) };
      }
    }),
  );
}
