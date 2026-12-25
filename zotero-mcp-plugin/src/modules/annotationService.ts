/**
 * Notes and annotations behind get_annotations and search_annotations.
 *
 * Filters run on Zotero's items and only the entries of the requested page are
 * converted, so nothing is cut before it is filtered or searched.
 */

import {
  buildRelevance,
  colorName,
  fitEntries,
  parseColors,
  parseCount,
  parseTypes,
  type AnnotationType,
  type SizedEntry,
} from "./annotationQuery";
import { loadItems } from "./attachmentText";
import { MCPSettingsService } from "./mcpSettingsService";
import { SearchArgumentError } from "./searchQuery";
import { TextFormatter } from "./textFormatter";
import { normalizeStringList } from "./writeArguments";

declare const Zotero: any;

/** Without a token budget, still no more than a client can use at once. */
const UNBUDGETED_TOKENS = 75_000;
/** Time spent on notes before Zotero's window gets a turn. */
const SLICE_MS = 12;

export interface AnnotationFilters {
  libraryID?: number;
  types?: unknown;
  colors?: unknown;
  tags?: unknown;
  mode?: string;
  maxTokens?: unknown;
  limit?: unknown;
  offset?: unknown;
}

export interface AnnotationEntry extends SizedEntry {
  id: string;
  type: AnnotationType;
  /** Relevance to the query, only in searches. */
  relevance?: number;
  color?: string;
  colorName?: string;
  tags: string[];
  /** Page label as printed, a number where possible. */
  page?: number | string;
  /** Page counted from the start of the PDF, when the label differs. */
  pdfPage?: number;
  dateModified: string;
  /** The item the entry belongs to, or the note itself when it stands alone. */
  itemKey: string;
  /** The attachment of an annotation, the item of a child note. */
  parentKey?: string;
}

export interface AnnotationResponse {
  mode: string;
  includedCount: number;
  estimatedTokens: number;
  metadata: {
    extractedAt: string;
    processingTime: string;
    pagination: {
      total: number;
      offset: number;
      limit: number;
      hasMore: boolean;
      nextOffset?: number;
    };
    /** Requested keys that are no note or annotation of this library. */
    notFound?: string[];
    /** Drawings, areas and the like that were left out for having no text. */
    withoutText?: number;
    messages?: string[];
  };
  data: AnnotationEntry[];
}

interface Candidate {
  item: any;
  relevance?: number;
}

const TYPE_OF: Record<string, AnnotationType> = {
  highlight: "highlight",
  note: "text",
  image: "image",
  ink: "ink",
};

function typeOf(item: any): AnnotationType {
  return item.isNote() ? "note" : (TYPE_OF[item.annotationType] ?? "annotation");
}

function noteText(note: any): string {
  const settings = MCPSettingsService.getEffectiveSettings();
  return TextFormatter.htmlToText(note.getNote() || "", {
    preserveParagraphs: settings.preserveFormatting,
    preserveHeadings: settings.preserveHeadings,
    preserveLists: settings.preserveLists,
    preserveEmphasis: settings.preserveEmphasis,
  });
}

function tagsOf(item: any): string[] {
  return item.getTags().map((entry: any) => entry.tag);
}

/** An image or drawing without a comment or tag says nothing by itself. */
function hasContent(item: any): boolean {
  if (item.isNote()) {
    return (item.getNote() || "").replace(/<[^>]*>|&nbsp;|\s/g, "") !== "";
  }
  return Boolean(
    item.annotationText?.trim() || item.annotationComment?.trim() || item.getTags().length,
  );
}

function searchableText(item: any): string {
  const parts = item.isNote()
    ? [noteText(item)]
    : [item.annotationText, item.annotationComment];
  return [...parts, ...tagsOf(item)].filter(Boolean).join("\n");
}

function pageOf(item: any): { page?: number | string; pdfPage?: number } {
  const label = String(item.annotationPageLabel || "").trim();
  const page = /^\d+$/.test(label) ? Number(label) : label || undefined;
  // Only a PDF's sort index has three parts: page index, text offset, position
  const position = /^(\d+)\|\d+\|\d+$/.exec(item.annotationSortIndex || "");
  const pdfPage = position ? Number(position[1]) + 1 : undefined;
  return {
    ...(page !== undefined && { page }),
    ...(pdfPage !== undefined && pdfPage !== page && { pdfPage }),
  };
}

function toEntry({ item, relevance }: Candidate): AnnotationEntry {
  const parent = item.parentItemID ? Zotero.Items.get(item.parentItemID) : null;
  const owner = parent?.parentItemID ? Zotero.Items.get(parent.parentItemID) : parent;
  const text = item.isNote() ? noteText(item) : item.annotationText || "";
  const comment = item.isNote() ? "" : item.annotationComment || "";
  const color = item.isNote() ? "" : item.annotationColor || "";
  return {
    id: item.key,
    type: typeOf(item),
    content: text || comment,
    ...(text && comment && { comment }),
    ...(relevance !== undefined && { relevance: Math.round(relevance * 100) / 100 }),
    ...(color && { color, colorName: colorName(color) }),
    tags: tagsOf(item),
    ...(item.isNote() ? {} : pageOf(item)),
    dateModified: item.dateModified,
    itemKey: (owner ?? item).key,
    ...(parent && { parentKey: parent.key }),
  };
}

async function toEntries(candidates: Candidate[]): Promise<AnnotationEntry[]> {
  // Zotero.Items.get() needs the parents of a library that is not open yet
  const parents = await loadItems(parentIDs(candidates.map(({ item }) => item)));
  await loadItems(parentIDs(parents));
  return candidates.map(toEntry);
}

function parentIDs(items: any[]): number[] {
  return [...new Set(items.map((item) => item.parentItemID).filter(Boolean))] as number[];
}

export class AnnotationService {
  /** Entries of one item, attachment or note in reading order, or by their own keys. */
  async getAnnotations(
    args: AnnotationFilters & {
      itemKey?: string;
      annotationId?: string;
      annotationIds?: unknown;
    },
  ): Promise<AnnotationResponse> {
    const started = Date.now();
    const libraryID = args.libraryID ?? Zotero.Libraries.userLibraryID;
    const keys = [
      ...(args.annotationId ? [args.annotationId] : []),
      ...(normalizeStringList(args.annotationIds, "annotationIds") ?? []),
    ];
    if (keys.length > 0) {
      const { items, notFound } = await this.byKeys(libraryID, keys);
      return this.respond(items, args, started, { notFound, named: true });
    }
    if (!args.itemKey) {
      throw new SearchArgumentError("Provide itemKey, annotationId or annotationIds");
    }
    return this.respond(await this.ofItem(libraryID, args.itemKey), args, started);
  }

  /** Entries of the library or of some items: best match first, newest first without a query. */
  async searchAnnotations(
    query: string | undefined,
    args: AnnotationFilters & { itemKeys?: unknown; minRelevance?: unknown } = {},
  ): Promise<AnnotationResponse> {
    const started = Date.now();
    const libraryID = args.libraryID ?? Zotero.Libraries.userLibraryID;
    const itemKeys = normalizeStringList(args.itemKeys, "itemKeys");
    const minRelevance = Number(args.minRelevance ?? 0.1);
    if (!(minRelevance >= 0 && minRelevance <= 1)) {
      throw new SearchArgumentError("minRelevance must be between 0 and 1");
    }

    let items: any[];
    if (itemKeys?.length) {
      const found = [];
      for (const key of itemKeys) found.push(...(await this.ofItem(libraryID, key)));
      items = [...new Set(found)];
    } else {
      items = await this.ofLibrary(libraryID, args);
    }
    return this.respond(items, args, started, {
      search: { query: query?.trim() ?? "", minRelevance },
    });
  }

  private async byKeys(
    libraryID: number,
    keys: string[],
  ): Promise<{ items: any[]; notFound: string[] }> {
    const items: any[] = [];
    const notFound: string[] = [];
    for (const key of new Set(keys)) {
      const item = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, key);
      if (item && (item.isNote() || item.isAnnotation())) items.push(item);
      else notFound.push(key);
    }
    if (items.length === 0) {
      throw new Error(
        `No note or annotation with key ${notFound.join(", ")} in library ${libraryID}`,
      );
    }
    await Zotero.Items.loadDataTypes(items);
    return { items, notFound };
  }

  private async ofItem(libraryID: number, key: string): Promise<any[]> {
    const item = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, key);
    if (!item) throw new Error(`Item with key ${key} not found`);
    await Zotero.Items.loadDataTypes([item]);
    if (item.isNote() || item.isAnnotation()) return [item];

    const isAttachment = item.isAttachment();
    const entries = isAttachment ? [] : await loadItems(item.getNotes());
    const attachments = isAttachment ? [item] : await loadItems(item.getAttachments());
    for (const attachment of attachments) {
      if (!attachment.isFileAttachment()) continue;
      const annotations = await loadItems(attachment.getAnnotations(false, true));
      annotations.sort((a, b) => {
        const [first, second] = [a, b].map((entry) => entry.annotationSortIndex || "");
        return first < second ? -1 : first > second ? 1 : 0;
      });
      entries.push(...annotations);
    }
    return entries;
  }

  private async ofLibrary(libraryID: number, args: AnnotationFilters): Promise<any[]> {
    const types = parseTypes(args.types);
    const itemTypes = [];
    // Notes have no color
    if (!parseColors(args.colors) && (!types || types.has("note"))) itemTypes.push("note");
    if (!types || [...types].some((type) => type !== "note")) itemTypes.push("annotation");

    const ids: number[] = [];
    for (const itemType of itemTypes) {
      const search = new Zotero.Search();
      search.libraryID = libraryID;
      search.addCondition("itemType", "is", itemType);
      ids.push(...(await search.search()));
    }
    return loadItems(ids);
  }

  private async respond(
    items: any[],
    args: AnnotationFilters,
    started: number,
    options: {
      /** Ranked by the query, or newest first when it is empty. */
      search?: { query: string; minRelevance: number };
      notFound?: string[];
      /** Asked for by key: shown in full and even when empty. */
      named?: boolean;
    } = {},
  ): Promise<AnnotationResponse> {
    const types = parseTypes(args.types);
    const colors = parseColors(args.colors);
    const tags = normalizeStringList(args.tags, "tags")?.map((tag) => tag.toLowerCase());
    const offset = parseCount(args.offset, "offset") ?? 0;
    const limits = MCPSettingsService.getContentLimits(args.mode);

    let matching = items.filter(
      (item) =>
        (!types || types.has(typeOf(item))) &&
        (!colors || (!item.isNote() && colors.has(item.annotationColor?.toLowerCase()))) &&
        (!tags?.length ||
          tagsOf(item).some((tag) => tags.some((wanted) => tag.toLowerCase().includes(wanted)))),
    );
    let withoutText = 0;
    if (!types && !options.named) {
      const withText = matching.filter(hasContent);
      withoutText = matching.length - withText.length;
      matching = withText;
    }

    const candidates = options.search
      ? await this.rank(matching, options.search)
      : matching.map((item) => ({ item }));

    const limit =
      parseCount(args.limit, "limit") ??
      (options.named || limits.maxAnnotationsPerRequest <= 0
        ? candidates.length
        : limits.maxAnnotationsPerRequest);
    const page = candidates.slice(offset, offset + limit);
    const { entries, tokens } = fitEntries(await toEntries(page), {
      maxChars: options.named && !args.mode ? 0 : limits.maxContentLength,
      maxTokens:
        parseCount(args.maxTokens, "maxTokens") ??
        (limits.enableCompression
          ? Number(MCPSettingsService.get("ai.maxTokens"))
          : UNBUDGETED_TOKENS),
    });

    const total = candidates.length;
    const nextOffset = offset + entries.length;
    const hasMore = nextOffset < total;
    const messages = [];
    if (entries.some((entry) => entry.truncated)) {
      messages.push(
        "Entries with truncated: true were cut; contentLength is their full length. Read one with annotationId, or a long note with get_content and its id as itemKey.",
      );
    }
    if (withoutText > 0) {
      messages.push(
        `${withoutText} annotation(s) without text, comment or tags were left out; name their types (image, ink, ...) to list them.`,
      );
    }
    return {
      mode: limits.mode,
      includedCount: entries.length,
      estimatedTokens: tokens,
      metadata: {
        extractedAt: new Date().toISOString(),
        processingTime: `${Date.now() - started}ms`,
        pagination: {
          total,
          offset,
          limit,
          hasMore,
          ...(hasMore && { nextOffset }),
        },
        ...(options.notFound?.length && { notFound: options.notFound }),
        ...(withoutText > 0 && { withoutText }),
        ...(messages.length > 0 && { messages }),
      },
      data: entries,
    };
  }

  private async rank(
    items: any[],
    { query, minRelevance }: { query: string; minRelevance: number },
  ): Promise<Candidate[]> {
    const newestFirst = (a: Candidate, b: Candidate) =>
      a.item.dateModified < b.item.dateModified ? 1 : a.item.dateModified > b.item.dateModified ? -1 : 0;
    if (!query) return items.map((item) => ({ item })).sort(newestFirst);

    const relevanceOf = buildRelevance(query);
    const candidates: Array<{ item: any; relevance: number }> = [];
    let sliceStart = Date.now();
    for (const item of items) {
      const relevance = relevanceOf(searchableText(item));
      if (relevance > 0 && relevance >= minRelevance) candidates.push({ item, relevance });
      if (Date.now() - sliceStart > SLICE_MS) {
        await Zotero.Promise.delay(0);
        sliceStart = Date.now();
      }
    }
    return candidates.sort((a, b) => b.relevance - a.relevance || newestFirst(a, b));
  }
}
