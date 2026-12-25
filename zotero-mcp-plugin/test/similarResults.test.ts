import { expect } from "chai";
import {
  groupHitsByItem,
  offerChunk,
} from "../src/modules/semantic/similarResults.ts";

interface Hit {
  itemKey: string;
  chunkId: number;
  score: number;
}

function hit(itemKey: string, chunkId: number, score: number): Hit {
  return { itemKey, chunkId, score };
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

describe("offerChunk (semantic search ranking)", function () {
  it("fills topK items even when a book owns more than 30 * topK chunks", function () {
    const hits: Hit[] = [];
    for (let c = 0; c < 1000; c++) offerChunk(hits, hit("BOOK", c, 0.95 - c / 10000), 15, 3);
    for (let i = 0; i < 6; i++) offerChunk(hits, hit(`PAPER${i}`, 0, 0.8 - i * 0.01), 15, 3);

    const groups = groupHitsByItem(hits).slice(0, 5);
    expect(groups.map((g) => g.itemKey)).to.deep.equal([
      "BOOK",
      "PAPER0",
      "PAPER1",
      "PAPER2",
      "PAPER3",
    ]);
    expect(groups[0].hits.map((h) => h.chunkId)).to.deep.equal([0, 1, 2]);
  });

  it("replaces a weaker chunk of the same item without losing other items", function () {
    const hits: Hit[] = [];
    const all = [hit("A", 0, 0.7), hit("B", 0, 0.6), hit("A", 1, 0.9),
      hit("C", 0, 0.1), hit("A", 2, 1), hit("A", 3, 0.9)];
    for (const h of all) offerChunk(hits, h, 4, 2);
    expect(hits).to.deep.equal([all[4], all[2], all[1], all[3]]);
  });

  it("matches exhaustive ranking in arbitrary scan order and bounds the window", function () {
    const all = Array.from({ length: 997 }, (_, i) =>
      hit(String(i % 23), i, ((i * 311) % 997) / 997),
    );
    for (const k of [0, 1, 5, 20, 30]) {
      const hits: Hit[] = [];
      for (const h of all) {
        offerChunk(hits, h, k * 3, 3);
        expect(hits.length).to.be.at.most(k * 3);
      }
      const expected = groupHitsByItem(all).flatMap((g) => g.hits.slice(0, 3))
        .sort((a, b) => b.score - a.score).slice(0, k * 3);
      expect(hits).to.deep.equal(expected);
      expect(groupHitsByItem(hits).slice(0, k).map((g) => g.itemKey))
        .to.deep.equal(groupHitsByItem(all).slice(0, k).map((g) => g.itemKey));
    }
  });

  it("preserves uncapped chunk search when no per-item limit is set", function () {
    const hits: Hit[] = [];
    for (let i = 0; i < 10; i++) offerChunk(hits, hit("A", i, i / 10), 5);
    expect(hits.map((h) => h.chunkId)).to.deep.equal([9, 8, 7, 6, 5]);
  });
});
