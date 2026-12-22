const TOOLBAR_ID = "zotero-items-toolbar";

export interface LibraryView {
  getElement(id: string): Element | null;
}

export function itemToolbars(doc: Document, view?: LibraryView): Element[] {
  if (view) {
    const toolbar = view.getElement(TOOLBAR_ID);
    return toolbar ? [toolbar] : [];
  }
  // The first view retains the legacy ID. Further tabs use the shared class.
  return Array.from(doc.querySelectorAll(`#${TOOLBAR_ID}, .${TOOLBAR_ID}`));
}

export function toolbarControlIds(toolbarId: string) {
  const suffix = toolbarId.slice(TOOLBAR_ID.length);
  return {
    button: `zotero-mcp-semantic-search-button${suffix}`,
    separator: `zotero-mcp-semantic-search-separator${suffix}`,
  };
}
