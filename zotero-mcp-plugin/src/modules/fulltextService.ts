/**
 * Full-text search over attachments, notes and abstracts.
 *
 * Zotero's own index is deliberately not used to preselect items: it stores
 * CJK text with the spaces that line wrapping and letter-spacing leave inside
 * words, so it cannot find such phrases at all. The extracted text is scanned
 * instead, within a time budget, and the scan can be continued.
 */

import {
  AttachmentTextError,
  extractAttachmentText,
  getAttachmentKind,
  loadItems,
} from "./attachmentText";
import { loadFullyIndexedIDs } from "./pdfTextExtraction";
import { buildSearchPattern, findMatches, type TextMatch } from "./searchPattern";
import { TextFormatter } from "./textFormatter";
import { pageAt } from "./textWindow";

declare let Zotero: any;
declare let ztoolkit: ZToolkit;

/** Stay below the 30 s after which clients commonly give up on a request. */
const TIME_BUDGET_MS = 20_000;
/** Let the UI breathe after this much uninterrupted work. */
const YIELD_AFTER_MS = 30;
const MAX_MATCHES_PER_ITEM = 10;
/** Items read at the same time when only existing text files are read. */
const PARALLEL_ITEMS = 8;

export interface FulltextSearchOptions {
  libraryID: number;
  itemKeys?: string[] | null;
  contextLength?: number;
  maxResults?: number;
  caseSensitive?: boolean;
  /** Number of items to skip; pass `coverage.nextStart` to continue. */
  start?: number;
}

export interface SearchMatch extends TextMatch {
  type: "abstract" | "attachment" | "note";
  filename: string | null;
  attachmentKey?: string;
  noteKey?: string;
  page?: number;
}

type SearchSource = SearchMatch["type"];

const ALL_SOURCES: SearchSource[] = ["abstract", "attachment", "note"];

export interface ItemMatches {
  count: number;
  matches: SearchMatch[];
}

interface IncompleteAttachment {
  attachmentKey: string;
  reason: string;
}

export class FulltextService {
  getItemAbstract(item: any): string | null {
    try {
      return item.getField("abstractNote")?.trim() || null;
    } catch {
      return null; // Field is not valid for this item type
    }
  }

  async searchFulltext(
    query: string,
    options: FulltextSearchOptions,
    now: () => number = Date.now,
  ): Promise<any> {
    const {
      libraryID,
      itemKeys = null,
      contextLength = 200,
      maxResults = 50,
      caseSensitive = false,
      start = 0,
    } = options;
    const pattern = buildSearchPattern(query, caseSensitive);

    const items: any[] = itemKeys
      ? (
          await Promise.all(
            itemKeys.map((key) =>
              Zotero.Items.getByLibraryAndKeyAsync(libraryID, key),
            ),
          )
        ).filter(Boolean)
      : await Zotero.Items.getAll(libraryID, true);

    // Extracting a PDF takes seconds, so a library-wide search only reads text
    // that Zotero already has.
    const { hits, titles, coverage } = await this.scan(items, pattern, {
      contextLength,
      indexedTextOnly: !itemKeys,
      sources: ALL_SOURCES,
      start,
      now,
    });
    const results = [...hits].map(([item, found]) => ({
      itemKey: item.key,
      title: titles.get(item),
      itemType: item.itemType,
      totalMatches: found.count,
      matches: found.matches,
      relevanceScore: found.count,
    }));

    results.sort((a, b) => b.relevanceScore - a.relevanceScore);
    return {
      query,
      totalResults: results.length,
      results: results.slice(0, maxResults),
      coverage,
      searchOptions: options,
      searchedAt: new Date().toISOString(),
    };
  }

  /** Search the text Zotero already has of the given items. */
  async searchItems(
    items: any[],
    pattern: RegExp,
    options: { sources: SearchSource[]; contextLength: number },
  ): Promise<{ hits: Map<any, ItemMatches>; coverage: any }> {
    return this.scan(items, pattern, {
      ...options,
      indexedTextOnly: true,
      start: 0,
      now: Date.now,
    });
  }

  private async scan(
    items: any[],
    pattern: RegExp,
    options: {
      contextLength: number;
      indexedTextOnly: boolean;
      sources: SearchSource[];
      start: number;
      now: () => number;
    },
  ): Promise<{
    hits: Map<any, ItemMatches>;
    titles: Map<any, string>;
    coverage: any;
  }> {
    const { contextLength, indexedTextOnly, sources, start, now } = options;
    const hits = new Map<any, ItemMatches>();
    const titles = new Map<any, string>();
    const incomplete: IncompleteAttachment[] = [];
    const failedItems: string[] = [];
    const context = {
      contextLength,
      indexedTextOnly,
      sources,
      fullyIndexed: indexedTextOnly ? await loadFullyIndexedIDs() : null,
    };
    // Each extraction starts its own PDF worker; run those one at a time.
    const step = indexedTextOnly ? PARALLEL_ITEMS : 1;
    const started = now();
    let lastYield = started;
    let index = start;
    for (; index < items.length; index = Math.min(index + step, items.length)) {
      if (index > start && now() - started > TIME_BUDGET_MS) break;
      if (now() - lastYield > YIELD_AFTER_MS) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        lastYield = now();
      }
      const batch = items.slice(index, index + step);
      const outcomes = await Promise.allSettled(
        batch.map(async (item) => {
          await Zotero.Items.loadDataTypes([item]);
          const found = await this.searchItem(item, pattern, context);
          return { ...found, title: item.getDisplayTitle() };
        }),
      );
      outcomes.forEach((outcome, i) => {
        const item = batch[i];
        if (outcome.status === "rejected") {
          failedItems.push(item.key);
          ztoolkit.log(
            `[FulltextService] Error searching item ${item.key}: ${outcome.reason}`,
            "warn",
          );
          return;
        }
        const { count, matches, title } = outcome.value;
        incomplete.push(...outcome.value.incomplete);
        if (count === 0) return;
        hits.set(item, { count, matches });
        titles.set(item, title);
      });
    }

    const complete = index >= items.length;
    const coverage = {
      totalItems: items.length,
      searchedFrom: Math.min(start, items.length),
      searchedTo: index,
      complete,
      ...(!complete && {
        nextStart: index,
        message: `Time limit reached after ${index} of ${items.length} items. Repeat the search with start=${index} for the rest.`,
      }),
      ...(incomplete.length > 0 && {
        incompleteAttachments: incomplete.length,
        incompleteExamples: incomplete.slice(0, 10),
      }),
      ...(failedItems.length > 0 && { failedItems }),
    };
    return { hits, titles, coverage };
  }

  private async searchItem(
    item: any,
    pattern: RegExp,
    context: {
      contextLength: number;
      indexedTextOnly: boolean;
      sources: SearchSource[];
      fullyIndexed: Set<number> | null;
    },
  ): Promise<{
    count: number;
    matches: SearchMatch[];
    incomplete: IncompleteAttachment[];
  }> {
    const matches: SearchMatch[] = [];
    const incomplete: IncompleteAttachment[] = [];
    let count = 0;
    const search = (
      text: string,
      source: Omit<SearchMatch, keyof TextMatch>,
      pageStarts: number[] = [],
    ) => {
      const found = findMatches(
        text,
        pattern,
        context.contextLength,
        MAX_MATCHES_PER_ITEM - matches.length,
      );
      count += found.count;
      for (const match of found.matches) {
        matches.push({
          ...source,
          ...match,
          ...(pageStarts.length > 0 && {
            page: pageAt(pageStarts, match.position),
          }),
        });
      }
    };

    const wants = (source: SearchSource) => context.sources.includes(source);
    const attachments: any[] = !wants("attachment")
      ? []
      : item.isAttachment()
        ? [item]
        : item.isNote()
          ? []
          : await loadItems(item.getAttachments());
    const notes: any[] = !wants("note")
      ? []
      : item.isNote()
        ? [item]
        : item.isAttachment()
          ? []
          : await loadItems(item.getNotes());

    const abstract = wants("abstract") ? this.getItemAbstract(item) : null;
    if (abstract) search(abstract, { type: "abstract", filename: null });

    for (const attachment of attachments) {
      if (!attachment || !getAttachmentKind(attachment)) continue;
      try {
        const extracted = await extractAttachmentText(attachment, {
          // Searching must never trigger OCR: it can be a paid service.
          ocr: null,
          indexedTextOnly: context.indexedTextOnly,
          fullyIndexed: context.fullyIndexed,
        });
        if (extracted.source === "zotero_cache_partial") {
          incomplete.push({
            attachmentKey: attachment.key,
            reason: "partly_indexed",
          });
        }
        search(
          extracted.text,
          {
            type: "attachment",
            filename: attachment.attachmentFilename || null,
            attachmentKey: attachment.key,
          },
          extracted.pageStarts,
        );
      } catch (error) {
        const reason =
          error instanceof AttachmentTextError ? error.reason : "extraction_failed";
        if (reason !== "no_text") {
          incomplete.push({ attachmentKey: attachment.key, reason });
        }
      }
    }

    for (const note of notes) {
      const html = note?.getNote?.();
      if (!html) continue;
      search(TextFormatter.htmlToText(html), {
        type: "note",
        filename: note.getNoteTitle() || null,
        noteKey: note.key,
      });
    }
    return { count, matches, incomplete };
  }
}
