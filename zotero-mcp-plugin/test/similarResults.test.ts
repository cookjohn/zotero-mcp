import { expect } from "chai";
import {
  bestHitPerItem,
  groupHitsByItem,
  searchTopItems,
} from "../src/modules/semantic/similarResults.ts";

interface Hit {
  itemKey: string;
  chunkId: number;
  score: number;
}

function hit(itemKey: string, chunkId: number, score: number): Hit {
  return { itemKey, chunkId, score };
}

describe("bestHitPerItem (find_similar ranking)", function () {
  it("returns other items even when the source item owns every top chunk", function () {
    // Regression for #108: with a `topK + 1` window, these two source chunks
    // plus one other chunk filtered down to a single result at best, and to
    // nothing whenever the source occupied the whole window.
    const hits = [
      hit("SRC", 0, 0.99),
      hit("SRC", 1, 0.98),
      hit("SRC", 2, 0.97),
      hit("OTHER", 0, 0.9),
    ];

    const result = bestHitPerItem(hits, "SRC");

    expect(result.map((r) => r.itemKey)).to.deep.equal(["OTHER"]);
  });

  it("keeps only the best chunk per item", function () {
    const hits = [
      hit("A", 0, 0.5),
      hit("A", 1, 0.8),
      hit("B", 0, 0.7),
      hit("A", 2, 0.2),
    ];

    const result = bestHitPerItem(hits, "SRC");

    expect(result.map((r) => [r.itemKey, r.chunkId])).to.deep.equal([
      ["A", 1],
      ["B", 0],
    ]);
  });

  it("sorts by score descending regardless of input order", function () {
    const hits = [hit("A", 0, 0.1), hit("B", 0, 0.9), hit("C", 0, 0.5)];

    const result = bestHitPerItem(hits, "SRC");

    expect(result.map((r) => r.itemKey)).to.deep.equal(["B", "C", "A"]);
  });

  it("returns an empty list when every hit belongs to the source item", function () {
    const hits = [hit("SRC", 0, 0.9), hit("SRC", 1, 0.8)];

    expect(bestHitPerItem(hits, "SRC")).to.deep.equal([]);
  });

  it("drops malformed hits instead of throwing", function () {
    const hits = [null, hit("A", 0, 0.4)];

    const result = bestHitPerItem(hits as Hit[], "SRC");

    expect(result.map((r) => r.itemKey)).to.deep.equal(["A"]);
  });
});

// In-memory stand-in for VectorStore.search: best `limit` chunks by score.
function fakeStore(all: Hit[]): (limit: number) => Promise<Hit[]> {
  return async (limit) =>
    [...all].sort((a, b) => b.score - a.score).slice(0, limit);
}

describe("groupHitsByItem", function () {
  it("groups chunks per item, best chunk first, best item first", function () {
    const groups = groupHitsByItem([
      hit("A", 0, 0.5),
      hit("B", 0, 0.9),
      hit("A", 1, 0.7),
    ]);

    expect(groups.map((g) => g.itemKey)).to.deep.equal(["B", "A"]);
    expect(groups[1].maxScore).to.equal(0.7);
    expect(groups[1].hits.map((h) => h.chunkId)).to.deep.equal([1, 0]);
  });
});

describe("searchTopItems (semantic search ranking)", function () {
  it("returns topK items when one long item owns the first topK * 3 chunks", async function () {
    // A 40-chunk book matches the query in every chunk, so the old fixed
    // window of 3 * topK chunks held a single item and returned one result.
    const all: Hit[] = [];
    for (let c = 0; c < 40; c++) all.push(hit("BOOK", c, 0.95 - c * 0.001));
    for (let i = 0; i < 6; i++) all.push(hit(`PAPER${i}`, 0, 0.8 - i * 0.01));

    const groups = await searchTopItems(fakeStore(all), 5);

    expect(groups.map((g) => g.itemKey)).to.deep.equal([
      "BOOK",
      "PAPER0",
      "PAPER1",
      "PAPER2",
      "PAPER3",
    ]);
  });

  it("makes a single search when the first window already has topK items", async function () {
    const all = [hit("A", 0, 0.9), hit("B", 0, 0.8), hit("C", 0, 0.7)];
    const limits: number[] = [];
    const fetchHits = async (limit: number) => {
      limits.push(limit);
      return fakeStore(all)(limit);
    };

    const groups = await searchTopItems(fetchHits, 2);

    expect(groups.map((g) => g.itemKey)).to.deep.equal(["A", "B"]);
    expect(limits).to.deep.equal([6]);
  });

  it("stops widening when the store has fewer matches than the window", async function () {
    const all = [hit("A", 0, 0.9), hit("A", 1, 0.8)];
    let calls = 0;
    const fetchHits = async (limit: number) => {
      calls++;
      return fakeStore(all)(limit);
    };

    const groups = await searchTopItems(fetchHits, 5);

    expect(groups.map((g) => g.itemKey)).to.deep.equal(["A"]);
    expect(calls).to.equal(1);
  });
});
