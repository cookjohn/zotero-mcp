/**
 * What an item's attachments looked like when the item was indexed. Stored as
 * text in index_status.attachment_modified, so a later build can tell whether
 * the text it would extract may have changed.
 *
 * Pure on purpose: no Zotero globals, so it stays unit-testable.
 */
export interface AttachmentState {
  /** Newest dateModified of the attachments, "" without attachments */
  modified: string;
  attachments: number;
  annotations: number;
  /** Newest dateModified of the annotations, "" without annotations */
  annotated: string;
  /** Newest file modification time in ms; undefined when it was not read */
  fileTime?: number;
}

export const NO_ATTACHMENTS: AttachmentState = {
  modified: "",
  attachments: 0,
  annotations: 0,
  annotated: "",
};

export function formatAttachmentState(state: AttachmentState): string {
  if (state.attachments === 0) return "";
  return [
    state.modified,
    state.attachments,
    state.annotations,
    state.annotated,
    state.fileTime ?? "",
  ].join("|");
}

/**
 * - "same": nothing to do
 * - "changed": the item has to be read again
 * - "outdated": unchanged, but stored by an older version that kept less
 */
export function compareAttachmentState(
  stored: string | null | undefined,
  current: AttachmentState,
  indexedAt: number,
): "same" | "changed" | "outdated" {
  const parts = (stored || "").split("|");
  if (parts[0] !== current.modified) return "changed";
  if (current.attachments === 0) return "same";

  if (parts.length < 5) {
    // Older versions stored the first part only. Reading every item again
    // would cost an embedding request each, so trust the time of indexing.
    const annotated = Date.parse(`${current.annotated.replace(" ", "T")}Z`) || 0;
    return Math.max(annotated, current.fileTime ?? 0) > indexedAt * 1000
      ? "changed"
      : "outdated";
  }

  const [, attachments, annotations, annotated, fileTime] = parts;
  if (
    Number(attachments) !== current.attachments ||
    Number(annotations) !== current.annotations ||
    annotated !== current.annotated
  ) {
    return "changed";
  }
  if (current.fileTime === undefined) return "same";
  if (fileTime === "") return "outdated";
  return Number(fileTime) === current.fileTime ? "same" : "changed";
}
