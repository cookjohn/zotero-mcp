import { expect } from "chai";
import {
  itemToolbars,
  toolbarControlIds,
} from "../src/modules/semantic/libraryToolbars.ts";

describe("Semantic search toolbars", function () {
  const first = { id: "zotero-items-toolbar" } as Element;
  const second = { id: "zotero-items-toolbar-tab-2" } as Element;

  it("supports a window before and after its library views load", function () {
    const loaded: Element[] = [];
    const doc = {
      querySelectorAll(selector: string) {
        expect(selector).to.equal("#zotero-items-toolbar, .zotero-items-toolbar");
        return loaded;
      },
    } as unknown as Document;
    expect(itemToolbars(doc)).to.deep.equal([]);
    loaded.push(first, second);
    expect(itemToolbars(doc)).to.deep.equal([first, second]);
  });

  it("never falls back to another tab during view load or unload", function () {
    const doc = { querySelectorAll: () => [first] } as unknown as Document;
    const view = {
      getElement: (id: string) => (id === first.id ? second : null),
    };
    expect(itemToolbars(doc, view)).to.deep.equal([second]);
    expect(itemToolbars(doc, { getElement: () => null })).to.deep.equal([]);
  });

  it("retains legacy control IDs and gives additional tabs unique IDs", function () {
    const legacy = toolbarControlIds(first.id);
    const extra = toolbarControlIds(second.id);
    expect(legacy.button).to.equal("zotero-mcp-semantic-search-button");
    expect(extra.button).to.equal(legacy.button + "-tab-2");
    expect(extra.separator).to.equal(legacy.separator + "-tab-2");
  });
});
