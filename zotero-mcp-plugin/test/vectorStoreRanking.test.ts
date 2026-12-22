import { expect } from "chai";
import { VectorStore } from "../src/modules/semantic/vectorStore.ts";

describe("VectorStore.search distinct items (#148)", function () {
  for (const int8 of [true, false]) {
    it(`scans the ${int8 ? "Int8" : "Float32"} index once across batches`, async function () {
      const saved = Object.getOwnPropertyDescriptor(globalThis, "ztoolkit");
      (globalThis as any).ztoolkit = { log() {} };
      try {
        const store = new VectorStore();
        const vectors: Record<string, number[]> = {
          BOOK: [1, 0], PAPER: [1, 1], BELOW_THRESHOLD: [0, 1],
        };
        const keys = [...Array(100).fill("BOOK"), "PAPER", "BELOW_THRESHOLD"];
        const offsets: number[] = [];
        // Simulate short SQLite batches while exercising the actual scoring loop.
        store["initialized"] = true;
        store["db"] = {
          async valueQueryAsync(sql: string) {
            return !int8 && sql.includes("vector_int8") ? 0 : keys.length;
          },
          async queryAsync(sql: string, args: any[]) {
            if (sql.startsWith("SELECT dimensions")) return [{ dimensions: 2 }];
            if (sql.includes("FROM vectors_f32")) {
              return [{ vector: new Float32Array(vectors[args[0]]).buffer }];
            }
            const offset = args[args.length - 1];
            offsets.push(offset);
            return keys.slice(offset, offset + 50).map((key, i) => ({
              item_key: key,
              chunk_id: offset + i,
              dimensions: 2,
              vector_int8: new Uint8Array(vectors[key]),
              vector_norm: Math.hypot(...vectors[key]),
              language: "en",
              chunk_text: key,
            }));
          },
        };
        const hits = await store.search(new Float32Array([1, 0]), {
          topK: 6, maxChunksPerItem: 3, minScore: 0.1,
        });
        expect(offsets).to.deep.equal([0, 50, 100]);
        expect(hits.map((hit) => hit.itemKey)).to.deep.equal(["BOOK", "BOOK", "BOOK", "PAPER"]);
        expect(hits.map((hit) => hit.chunkId)).to.deep.equal([0, 1, 2, 100]);
      } finally {
        if (saved) Object.defineProperty(globalThis, "ztoolkit", saved);
        else delete (globalThis as any).ztoolkit;
      }
    });
  }
});
