import { expect } from "chai";
import { findMatches } from "../src/modules/searchPattern.ts";
import {
  buildFieldMatcher,
  buildFulltextPattern,
  isYearInRange,
  matchQuality,
  parseYearRange,
  queryTerms,
} from "../src/modules/searchQuery.ts";

describe("search_library arguments", function () {
  it("reads single years, open ranges and other dashes", function () {
    expect(parseYearRange("2020")).to.deep.equal({ from: 2020, to: 2020 });
    expect(parseYearRange("2020-2023")).to.deep.equal({ from: 2020, to: 2023 });
    expect(parseYearRange(" 2023 – 2020 ")).to.deep.equal({ from: 2020, to: 2023 });
    expect(parseYearRange("2020-")).to.deep.equal({ from: 2020, to: Infinity });
    expect(parseYearRange("-2023")).to.deep.equal({ from: -Infinity, to: 2023 });
    for (const bad of ["", "-", "recent", "20-23", "2020-01-01", "2020 2021"]) {
      expect(() => parseYearRange(bad), bad).to.throw(/Invalid yearRange/);
    }
  });

  it("leaves items without a year out of every range", function () {
    const all = parseYearRange("-2100");
    expect(isYearInRange("1999", all)).to.equal(true);
    for (const none of ["", "0000", undefined, "n.d."]) {
      expect(isYearInRange(none, all), String(none)).to.equal(false);
    }
  });

  it("matches fields by operator and rejects invalid ones", function () {
    const test = (operator: string, value: string, field: unknown) =>
      buildFieldMatcher(operator, value)(field);
    expect(test("contains", "LEARN", "Deep Learning")).to.equal(true);
    expect(test("exact", "deep learning", " Deep Learning ")).to.equal(true);
    expect(test("startsWith", "deep", "Deep Learning")).to.equal(true);
    expect(test("endsWith", "ing", "Deep Learning")).to.equal(true);
    expect(test("regex", "^卷积.*综述$", "卷积神经网络综述")).to.equal(true);
    expect(test("regex", "e-gov|digital", "Digital state")).to.equal(true);
    expect(test("regex", "a\\-b", "a-b")).to.equal(true);
    expect(test("contains", "x", undefined)).to.equal(false);
    expect(() => buildFieldMatcher("regex", "(")).to.throw(/Invalid regular expression/);
    expect(() => buildFieldMatcher("is", "x")).to.throw(/Unknown operator/);
  });

  it("distinguishes phrases, whole words and regular expressions", function () {
    const count = (text: string, query: string, operator: string) =>
      findMatches(text, buildFulltextPattern(query, operator), 10, 5).count;
    expect(count("cat, cats, CAT concat", "cat", "contains")).to.equal(4);
    expect(count("cat, cats, CAT concat", "cat", "exact")).to.equal(2);
    expect(count("使用CNN模型", "CNN", "exact")).to.equal(1);
    expect(count("深度学 习方法", "深度学习", "exact")).to.equal(1);
    expect(count("cost 5% now", "5%", "exact")).to.equal(1);
    expect(count("p < 0.05, p<0.01", "p\\s*<\\s*0\\.\\d+", "regex")).to.equal(2);
    expect(count("abc", "x*", "regex")).to.equal(0);
    expect(() => buildFulltextPattern("[", "regex")).to.throw(/Invalid regular expression/);
    expect(() => buildFulltextPattern("a", "fuzzy")).to.throw(/Unknown fulltextOperator/);
  });

  it("scores the phrase above its separate words", function () {
    expect(queryTerms('deep "neural network"')).to.deep.equal(["deep", "neural network"]);
    expect(matchQuality("Deep Learning for Text", "deep learning")).to.equal(1);
    expect(matchQuality("Learning deep models", "deep learning")).to.equal(0.7);
    expect(matchQuality("Deep sea", "deep learning")).to.equal(0.35);
    expect(matchQuality("Chemistry", "deep learning")).to.equal(0);
    expect(matchQuality("", "deep")).to.equal(0);
    expect(matchQuality("anything", " ")).to.equal(0);
  });
});
