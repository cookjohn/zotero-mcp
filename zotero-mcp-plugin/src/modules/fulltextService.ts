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

export interface FulltextSearchOptions {
  libraryID: number;
  itemKeys?: string[] | null;
  contextLength?: number;
  maxResults?: number;
  caseSensitive?: boolean;
  /** Number of items to skip; pass `coverage.nextStart` to continue. */
  start?: number;
}

interface SearchMatch extends TextMatch {
  type: "abstract" | "attachment" | "note";
  filename: string | null;
  attachmentKey?: string;
  noteKey?: string;
  page?: number;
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

    const results: any[] = [];
    const incomplete: Array<{ attachmentKey: string; reason: string }> = [];
    const failedItems: string[] = [];
    const started = now();
    let lastYield = started;
    let index = start;
    for (; index < items.length; index++) {
      if (index > start && now() - started > TIME_BUDGET_MS) break;
      if (now() - lastYield > YIELD_AFTER_MS) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        lastYield = now();
      }
      const item = items[index];
      try {
        await Zotero.Items.loadDataTypes([item]);
        const found = await this.searchItem(item, pattern, {
          contextLength,
          // Extracting a PDF takes seconds, so a library-wide search only
          // reads text that Zotero already has.
          indexedTextOnly: !itemKeys,
          incomplete,
        });
        if (found.count > 0) {
          results.push({
            itemKey: item.key,
            title: item.getDisplayTitle(),
            itemType: item.itemType,
            totalMatches: found.count,
            matches: found.matches,
            relevanceScore: found.count,
          });
        }
      } catch (error) {
        failedItems.push(item.key);
        ztoolkit.log(
          `[FulltextService] Error searching item ${item.key}: ${error}`,
          "warn",
        );
      }
    }

    results.sort((a, b) => b.relevanceScore - a.relevanceScore);
    const complete = index >= items.length;
    return {
      query,
      totalResults: results.length,
      results: results.slice(0, maxResults),
      coverage: {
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
      },
      searchOptions: options,
      searchedAt: new Date().toISOString(),
    };
  }

  private async searchItem(
    item: any,
    pattern: RegExp,
    context: {
      contextLength: number;
      indexedTextOnly: boolean;
      incomplete: Array<{ attachmentKey: string; reason: string }>;
    },
  ): Promise<{ count: number; matches: SearchMatch[] }> {
    const matches: SearchMatch[] = [];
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

    const attachments: any[] = item.isAttachment()
      ? [item]
      : item.isNote()
        ? []
        : await loadItems(item.getAttachments());
    const notes: any[] = item.isNote()
      ? [item]
      : item.isAttachment()
        ? []
        : await loadItems(item.getNotes());

    const abstract = this.getItemAbstract(item);
    if (abstract) search(abstract, { type: "abstract", filename: null });

    for (const attachment of attachments) {
      if (!attachment || !getAttachmentKind(attachment)) continue;
      try {
        const extracted = await extractAttachmentText(attachment, {
          // Searching must never trigger OCR: it can be a paid service.
          ocr: null,
          indexedTextOnly: context.indexedTextOnly,
        });
        if (extracted.source === "zotero_cache_partial") {
          context.incomplete.push({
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
          context.incomplete.push({ attachmentKey: attachment.key, reason });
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
    return { count, matches };
  }
}
