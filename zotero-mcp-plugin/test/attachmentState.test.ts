import { expect } from "chai";
import {
  NO_ATTACHMENTS,
  compareAttachmentState,
  formatAttachmentState,
} from "../src/modules/semantic/attachmentState.ts";

describe("attachment state of an indexed item", function () {
  const state = {
    modified: "2026-01-01 10:00:00",
    attachments: 2,
    annotations: 1,
    annotated: "2026-02-01 10:00:00",
    fileTime: 1000,
  };
  const indexedAt = Date.parse("2026-03-01T00:00:00Z") / 1000;
  const compare = (stored: string | null, current: any) =>
    compareAttachmentState(stored, current, indexedAt);

  it("recognizes its own notation", function () {
    expect(compare(formatAttachmentState(state), state)).to.equal("same");
    expect(formatAttachmentState(NO_ATTACHMENTS)).to.equal("");
    expect(compare("", NO_ATTACHMENTS)).to.equal("same");
    expect(compare(null, NO_ATTACHMENTS)).to.equal("same");
  });

  it("notices every kind of change", function () {
    const changes = [
      { modified: "2026-01-02 10:00:00" },
      { attachments: 1 },
      { annotations: 2 },
      { annotated: "2026-02-02 10:00:00" },
      { fileTime: 2000 },
    ];
    for (const change of changes) {
      expect(compare(formatAttachmentState(state), { ...state, ...change }), JSON.stringify(change)).to.equal("changed");
    }
    expect(compare(formatAttachmentState(state), NO_ATTACHMENTS)).to.equal("changed");
    expect(compare("", state)).to.equal("changed");
  });

  it("does not need the file times", function () {
    const { fileTime, ...unread } = state;
    expect(fileTime).to.equal(1000);
    expect(compare(formatAttachmentState(state), unread)).to.equal("same");
    expect(compare(formatAttachmentState(unread), state)).to.equal("outdated");
  });

  it("goes by the time of indexing for entries of older versions", function () {
    expect(compare(state.modified, state)).to.equal("outdated");
    expect(compare(state.modified, { ...state, annotated: "2026-03-02 10:00:00" })).to.equal("changed");
    expect(compare(state.modified, { ...state, fileTime: indexedAt * 1000 + 1 })).to.equal("changed");
    expect(compare("2025-01-01 00:00:00", state)).to.equal("changed");
  });
});
