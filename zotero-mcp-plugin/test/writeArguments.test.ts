import { expect } from "chai";
import {
  appendToNoteHtml,
  isbnFieldContains,
  normalizeCreators,
  normalizeFields,
  normalizeTags,
  toNativePath,
} from "../src/modules/writeArguments.ts";

describe("write tool arguments", function () {
  it("never splits a tag string into characters", function () {
    expect(normalizeTags("单个")).to.deep.equal(["单个"]);
    expect(normalizeTags('["a","b"]')).to.deep.equal(["a", "b"]);
    expect(normalizeTags("a, b，c")).to.deep.equal(["a", "b", "c"]);
    expect(normalizeTags([" a ", "a", "", { tag: "b" }, 2024])).to.deep.equal(["a", "b", "2024"]);
    expect(normalizeTags([])).to.deep.equal([]);
    expect(normalizeTags(undefined)).to.equal(undefined);
    expect(() => normalizeTags({ a: 1 })).to.throw(/array of strings/);
    expect(() => normalizeTags(["a", { name: "b" }])).to.throw(/Not a valid entry of tags/);
  });

  it("accepts fields as an object or JSON and refuses the rest", function () {
    expect(normalizeFields('{"title":"T"}')).to.deep.equal({ title: "T" });
    expect(normalizeFields(null)).to.equal(undefined);
    for (const bad of ["title: T", ["title"], 5]) {
      expect(() => normalizeFields(bad)).to.throw(/must be an object/);
    }
  });

  it("refuses creator types Zotero would silently replace", function () {
    const parse = (value: unknown) => normalizeCreators(value, ["author", "editor"], "author");
    expect(parse([{ lastName: "Lovelace" }, { creatorType: "editor", name: "WHO" }])).to.deep.equal([
      { creatorType: "author", firstName: "", lastName: "Lovelace" },
      { creatorType: "editor", name: "WHO" },
    ]);
    expect(parse([])).to.deep.equal([]);
    expect(parse(undefined)).to.equal(undefined);
    expect(() => parse([{ creatorType: "director", lastName: "X" }])).to.throw(/author, editor/);
    expect(() => parse(["Ada Lovelace"])).to.throw(/needs lastName/);
    expect(() => parse("Ada Lovelace")).to.throw(/must be an array/);
  });

  it("converts slashes only on Windows", function () {
    expect(toNativePath("C:/a b/c.pdf", true)).to.equal("C:\\a b\\c.pdf");
    expect(toNativePath("/home/x/c.pdf", false)).to.equal("/home/x/c.pdf");
  });

  it("appends inside the container that holds a note's citation data", function () {
    const open = '<div data-citation-items="%5B%5D" data-schema-version="9">';
    expect(appendToNoteHtml(`${open}<p>a</p></div>`, "<p>b</p>")).to.equal(`${open}<p>a</p><p>b</p></div>`);
    expect(appendToNoteHtml("<p>a</p>", "<p>b</p>")).to.equal("<p>a</p><p>b</p>");
    expect(appendToNoteHtml(`${open}a</div><p>x</p>`, "b")).to.equal(`${open}a</div><p>x</p>b`);
    expect(appendToNoteHtml("", "b")).to.equal("b");
  });

  it("matches ISBNs whatever their hyphens, length or neighbours", function () {
    const to13 = (isbn: string) => (isbn === "0262035618" ? "9780262035613" : isbn);
    const has = (field: string, isbn: string) => isbnFieldContains(field, isbn, to13);
    expect(has("978-0-262-03561-3", "9780262035613")).to.equal(true);
    expect(has("0-262-03561-8", "9780262035613")).to.equal(true);
    expect(has("978-1-4028-9462-6 978-0-262-03561-3", "0262035618")).to.equal(true);
    expect(has("978-1-4028-9462-6", "9780262035613")).to.equal(false);
    expect(has("", "")).to.equal(false);
  });
});
