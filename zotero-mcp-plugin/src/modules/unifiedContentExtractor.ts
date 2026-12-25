/**
 * Content retrieval behind the get_content tool: abstract, attachments, notes
 * and web snapshots of an item, or one attachment, in readable windows.
 */

import {
  AttachmentTextError,
  extractAttachmentText,
  getAttachmentKind,
  loadItems,
  type AttachmentTextFailure,
} from "./attachmentText";
import { MCPSettingsService } from "./mcpSettingsService";
import { TextFormatter } from "./textFormatter";
import {
  parsePageRange,
  selectTextWindow,
  TextWindowError,
  type TextWindowRequest,
} from "./textWindow";

declare let Zotero: any;
declare let ztoolkit: ZToolkit;

/**
 * "complete" has no mode limit, but a whole book in one response is more than
 * any client can use. Longer texts are continued through nextOffset.
 */
export const COMPLETE_WINDOW_CHARS = 300_000;

export interface ContentIncludeOptions {
  pdf?: boolean;
  attachments?: boolean;
  notes?: boolean;
  abstract?: boolean;
  webpage?: boolean;
}

export interface ContentRequest {
  include?: ContentIncludeOptions;
  mode?: string;
  offset?: number;
  limit?: number;
  /** "5" or "3-7", 1-based. */
  pages?: string | number;
  libraryID?: number;
}

export interface SkippedAttachment {
  attachmentKey: string;
  filename: string;
  contentType: string;
  reason: AttachmentTextFailure | "mode_limit";
  message: string;
}

export interface ContentResult {
  itemKey: string;
  attachmentKey?: string;
  title: string;
  content: any;
  metadata: {
    extractedAt: string;
    sources: string[];
    totalLength: number;
    mode: string;
    appliedLimits: {
      maxContentLength: number;
      maxAttachments: number;
      maxNotes: number;
      truncated: boolean;
    };
    /** Attachments whose text is not part of this response, and why. */
    skippedAttachments?: SkippedAttachment[];
  };
}

type Limits = ReturnType<typeof MCPSettingsService.getContentLimits>;

function isPositioned(request: ContentRequest): boolean {
  return request.offset !== undefined || request.pages !== undefined;
}

function toWindowRequest(
  request: ContentRequest,
  limits: Limits,
): TextWindowRequest {
  const { limit } = request;
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) {
    throw new TextWindowError("limit must be a positive integer");
  }
  if (request.offset !== undefined && request.pages !== undefined) {
    throw new TextWindowError("Use either offset or pages, not both");
  }
  const modeLimit =
    limits.maxContentLength > 0 ? limits.maxContentLength : COMPLETE_WINDOW_CHARS;
  return {
    offset: request.offset,
    // An explicit page range is a request for those pages, not for an excerpt.
    limit:
      limit ?? (request.pages !== undefined ? COMPLETE_WINDOW_CHARS : modeLimit),
    pages:
      request.pages === undefined ? undefined : parsePageRange(request.pages),
  };
}

function describeAttachment(attachment: any) {
  return {
    attachmentKey: attachment.key as string,
    filename: (attachment.attachmentFilename || "") as string,
    contentType: (attachment.attachmentContentType || "") as string,
  };
}

export class UnifiedContentExtractor {
  /** Get content from an item, a standalone note or an attachment key. */
  async getItemContent(
    itemKey: string,
    request: ContentRequest = {},
  ): Promise<ContentResult> {
    const libraryID = request.libraryID ?? Zotero.Libraries.userLibraryID;
    const item = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, itemKey);
    if (!item) {
      throw new Error(`Item with key ${itemKey} not found`);
    }

    // Zotero loads item data lazily per library (only when the library is
    // first opened in the UI). Feed/group libraries never opened this session
    // would otherwise throw UnloadedDataException from getField()/getAttachments() (#105)
    await Zotero.Items.loadDataTypes([item]);

    const limits = MCPSettingsService.getContentLimits(request.mode);
    const window = toWindowRequest(request, limits);

    const result: ContentResult = {
      itemKey,
      title: item.isNote()
        ? item.getNoteTitle() || "Untitled Note"
        : item.getDisplayTitle(),
      content: {},
      metadata: {
        extractedAt: new Date().toISOString(),
        sources: [],
        totalLength: 0,
        mode: limits.mode,
        appliedLimits: {
          maxContentLength: window.limit ?? -1,
          maxAttachments: limits.maxAttachments,
          maxNotes: limits.maxNotes,
          truncated: false,
        },
      },
    };
    const skipped: SkippedAttachment[] = [];
    const add = (source: string, entries: any[]) => {
      if (entries.length === 0) return;
      result.metadata.sources.push(source);
      for (const entry of entries) {
        result.metadata.totalLength += entry.length;
        if (entry.truncated) result.metadata.appliedLimits.truncated = true;
      }
    };

    // Standalone note: getNotes()/getAttachments() cannot be called on note
    // items in Zotero core, so return its content directly (#99)
    if (item.isNote()) {
      const note = this.readNote(item, window, limits);
      if (note) result.content.notes = [note];
      add("notes", note ? [note] : []);
      return result;
    }

    if (item.isAttachment()) {
      result.attachmentKey = item.key;
      const attachments = await this.readAttachments([item], window, skipped);
      if (attachments.length > 0) result.content.attachments = attachments;
      add("attachments", attachments);
      if (skipped.length > 0) result.metadata.skippedAttachments = skipped;
      return result;
    }

    if (isPositioned(request)) {
      const attachment = await this.onlyReadableAttachment(item);
      const attachments = await this.readAttachments(
        [attachment],
        window,
        skipped,
      );
      if (attachments.length > 0) result.content.attachments = attachments;
      add("attachments", attachments);
      if (skipped.length > 0) result.metadata.skippedAttachments = skipped;
      return result;
    }

    const include = {
      pdf: true,
      attachments: true,
      notes: true,
      abstract: true,
      webpage: limits.includeWebpage,
      ...request.include,
    };

    if (include.abstract) {
      const abstract = this.readAbstract(item);
      if (abstract) {
        result.content.abstract = {
          content: abstract,
          length: abstract.length,
          type: "abstract",
        };
        add("abstract", [result.content.abstract]);
      }
    }

    if (include.pdf || include.attachments) {
      const children = await loadItems(item.getAttachments());
      const wanted = children.filter((attachment) =>
        getAttachmentKind(attachment) === "pdf"
          ? include.pdf
          : include.attachments,
      );
      const count =
        limits.maxAttachments > 0 ? limits.maxAttachments : wanted.length;
      const attachments = await this.readAttachments(
        wanted.slice(0, count),
        window,
        skipped,
      );
      for (const attachment of wanted.slice(count)) {
        skipped.push({
          ...describeAttachment(attachment),
          reason: "mode_limit",
          message: `Mode "${limits.mode}" reads at most ${count} attachment(s); request this one by attachmentKey`,
        });
      }
      if (attachments.length > 0) result.content.attachments = attachments;
      add("attachments", attachments);
    }

    if (include.notes) {
      const notes = await this.readNotes(item, window, limits);
      if (notes.length > 0) result.content.notes = notes;
      add("notes", notes);
    }

    // Snapshots are attachments too; this only adds one when attachments were
    // excluded from the request.
    if (include.webpage && !include.attachments) {
      const webpage = await this.readWebpage(item, window);
      if (webpage) result.content.webpage = webpage;
      add("webpage", webpage ? [webpage] : []);
    }

    if (skipped.length > 0) result.metadata.skippedAttachments = skipped;
    return result;
  }

  /** Get the text of one attachment. Failures are described in the result. */
  async getAttachmentContent(
    attachmentKey: string,
    request: ContentRequest = {},
  ): Promise<any> {
    const libraryID = request.libraryID ?? Zotero.Libraries.userLibraryID;
    const attachment = await Zotero.Items.getByLibraryAndKeyAsync(
      libraryID,
      attachmentKey,
    );
    if (!attachment || !attachment.isAttachment()) {
      throw new Error(`Attachment with key ${attachmentKey} not found`);
    }
    await Zotero.Items.loadDataTypes([attachment]);

    const limits = MCPSettingsService.getContentLimits(request.mode);
    const skipped: SkippedAttachment[] = [];
    const [content] = await this.readAttachments(
      [attachment],
      toWindowRequest(request, limits),
      skipped,
    );
    if (content) return content;
    const { message, ...details } = skipped[0];
    return { ...details, content: "", length: 0, error: message };
  }

  /** offset and pages address one text, so the attachment must be unambiguous. */
  private async onlyReadableAttachment(item: any): Promise<any> {
    const attachments = await loadItems(item.getAttachments());
    const readable = attachments.filter(getAttachmentKind);
    if (readable.length === 1) return readable[0];
    if (readable.length === 0) {
      throw new TextWindowError(
        `Item ${item.key} has no attachment with readable text`,
      );
    }
    const choices = readable
      .map((a) => `${a.key} (${a.attachmentFilename || a.attachmentContentType})`)
      .join(", ");
    throw new TextWindowError(
      `Item ${item.key} has several attachments; use offset or pages with one attachmentKey: ${choices}`,
    );
  }

  private readAbstract(item: any): string | null {
    try {
      return item.getField("abstractNote")?.trim() || null;
    } catch {
      return null; // Field is not valid for this item type
    }
  }

  private async readAttachments(
    attachments: any[],
    window: TextWindowRequest,
    skipped: SkippedAttachment[],
  ): Promise<any[]> {
    const results: any[] = [];
    for (const attachment of attachments) {
      const details = describeAttachment(attachment);
      try {
        const extracted = await extractAttachmentText(attachment);
        const { content, totalLength, ...position } = selectTextWindow(
          extracted.text,
          extracted.pageStarts,
          window,
        );
        results.push({
          ...details,
          filePath: attachment.getFilePath() || null,
          type: getAttachmentKind(attachment),
          content,
          length: content.length,
          originalLength: totalLength,
          ...position,
          extractionMethod: extracted.source,
          extractedAt: new Date().toISOString(),
          // Surface integrity caveats (e.g. dropped CJK glyphs) instead of
          // letting a non-empty result look complete (#116).
          ...(extracted.warnings.length > 0 && { warnings: extracted.warnings }),
        });
      } catch (error) {
        if (error instanceof TextWindowError) throw error;
        const message = error instanceof Error ? error.message : String(error);
        ztoolkit.log(
          `[UnifiedContentExtractor] No text from attachment ${details.attachmentKey}: ${message}`,
          "warn",
        );
        skipped.push({
          ...details,
          reason:
            error instanceof AttachmentTextError
              ? error.reason
              : "extraction_failed",
          message,
        });
      }
    }
    return results;
  }

  private async readNotes(
    item: any,
    window: TextWindowRequest,
    limits: Limits,
  ): Promise<any[]> {
    const ids: number[] = item.getNotes();
    const count = limits.maxNotes > 0 ? limits.maxNotes : ids.length;
    const notes: any[] = [];
    for (const child of await loadItems(ids.slice(0, count))) {
      try {
        const note = this.readNote(child, window, limits);
        if (note) notes.push(note);
      } catch (error) {
        ztoolkit.log(
          `[UnifiedContentExtractor] Error extracting note ${child.key}: ${error}`,
          "warn",
        );
      }
    }
    return notes;
  }

  private readNote(note: any, window: TextWindowRequest, limits: Limits): any {
    const html = note?.isNote() ? note.getNote() : "";
    if (!html || !html.trim()) return null;
    const settings = MCPSettingsService.getEffectiveSettings();
    const text = TextFormatter.htmlToText(html, {
      preserveParagraphs: settings.preserveFormatting,
      preserveHeadings: settings.preserveHeadings,
      preserveLists: settings.preserveLists,
      preserveEmphasis: settings.preserveEmphasis,
    });
    const { content, totalLength, ...position } = selectTextWindow(
      text,
      [],
      window,
    );
    return {
      noteKey: note.key,
      title: note.getNoteTitle() || "Untitled Note",
      content,
      // The markup repeats the whole note, so it would defeat a length limit.
      ...(limits.mode === "complete" &&
        !position.truncated && { htmlContent: html }),
      length: content.length,
      originalLength: totalLength,
      ...position,
      dateModified: note.dateModified,
      type: "note",
    };
  }

  private async readWebpage(item: any, window: TextWindowRequest): Promise<any> {
    let url = "";
    try {
      url = item.getField("url");
    } catch {
      // Field is not valid for this item type
    }
    if (!url) return null;
    const attachments = await loadItems(item.getAttachments());
    const snapshots = attachments.filter(
      (attachment) => getAttachmentKind(attachment) === "html",
    );
    for (const snapshot of snapshots) {
      const [webpage] = await this.readAttachments([snapshot], window, []);
      if (webpage) return { ...webpage, url, type: "webpage_snapshot" };
    }
    return null;
  }

  /** Plain text of one get_content result, with notes on what is missing. */
  convertToText(result: any): string {
    if (typeof result?.content === "string") {
      return result.error
        ? `[No text: ${result.error}]`
        : result.content + this.continuation(result);
    }

    const parts: string[] = [];
    const { abstract, attachments, notes, webpage } = result?.content ?? {};
    if (abstract) parts.push(`ABSTRACT:\n${abstract.content}\n`);
    for (const a of attachments ?? []) {
      parts.push(
        `ATTACHMENT (${a.filename || a.type}):\n${a.content}${this.continuation(a)}\n`,
      );
    }
    for (const note of notes ?? []) {
      parts.push(
        `NOTE (${note.title}):\n${note.content}${this.continuation(note)}\n`,
      );
    }
    if (webpage) {
      parts.push(`WEBPAGE:\n${webpage.content}${this.continuation(webpage)}\n`);
    }
    for (const s of result?.metadata?.skippedAttachments ?? []) {
      parts.push(
        `ATTACHMENT (${s.filename || s.attachmentKey}): [No text: ${s.message}]\n`,
      );
    }
    return parts.join("\n---\n\n");
  }

  private continuation(entry: any): string {
    const lines = (entry.warnings ?? []).map((w: string) => `[Note: ${w}]`);
    if (entry.nextOffset !== undefined) {
      const key = entry.attachmentKey
        ? `attachmentKey="${entry.attachmentKey}"`
        : `itemKey="${entry.noteKey}"`;
      const pages = entry.pages
        ? `, pages ${entry.pages.from}-${entry.pages.to} of ${entry.pages.total}`
        : "";
      lines.push(
        `[Characters ${entry.offset}-${entry.nextOffset} of ${entry.originalLength}${pages}. Continue with ${key}, offset=${entry.nextOffset}.]`,
      );
    }
    return lines.length > 0 ? `\n\n${lines.join("\n")}` : "";
  }
}
