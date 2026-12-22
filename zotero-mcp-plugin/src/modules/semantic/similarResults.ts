/**
 * Collapse chunk-level vector hits into per-item best matches.
 *
 * `find_similar` searches with one of the source item's own chunk vectors, so
 * the source item's chunks lead the ranking. Filtering a `topK + 1` result
 * list therefore filtered everything away for any multi-chunk item (#108).
 *
 * Pure on purpose: no Zotero globals, so it stays unit-testable.
 */

export interface ScoredItem {
  itemKey: string;
  score: number;
}

/**
 * @param hits chunk-level search hits, order irrelevant
 * @param excludeItemKey item whose own chunks must be dropped
 * @returns one hit per item (highest score), sorted by score descending
 */
export function bestHitPerItem<T extends ScoredItem>(
  hits: readonly T[],
  excludeItemKey: string,
): T[] {
  const best = new Map<string, T>();
  for (const hit of hits) {
    if (!hit || hit.itemKey === excludeItemKey) {
      continue;
    }
    const current = best.get(hit.itemKey);
    if (!current || hit.score > current.score) {
      best.set(hit.itemKey, hit);
    }
  }
  return Array.from(best.values()).sort((a, b) => b.score - a.score);
}

/**
 * Chunk hits of one item, best chunk first.
 */
export interface ItemHitGroup<T extends ScoredItem> {
  itemKey: string;
  maxScore: number;
  hits: T[];
}

/**
 * Group chunk-level hits by item, best item first.
 */
export function groupHitsByItem<T extends ScoredItem>(
  hits: readonly T[],
): ItemHitGroup<T>[] {
  const groups = new Map<string, ItemHitGroup<T>>();
  for (const hit of hits) {
    const group = groups.get(hit.itemKey);
    if (group) {
      group.hits.push(hit);
      group.maxScore = Math.max(group.maxScore, hit.score);
    } else {
      groups.set(hit.itemKey, {
        itemKey: hit.itemKey,
        maxScore: hit.score,
        hits: [hit],
      });
    }
  }
  const result = Array.from(groups.values());
  for (const group of result) {
    group.hits.sort((a, b) => b.score - a.score);
  }
  return result.sort((a, b) => b.maxScore - a.maxScore);
}

/**
 * Keep a descending window of hits during the vector scan. With capacity
 * K * M and at most M chunks per item, a full window always contains at
 * least K distinct items, even if a single book matches thousands of times.
 *
 * Replace an item's weakest chunk before evicting any other item. Equal
 * scores retain their scan order. Raw chunk searches omit the per-item cap.
 */
export function offerChunk<T extends ScoredItem>(
  hits: T[],
  hit: T,
  capacity: number,
  maxChunksPerItem?: number,
): void {
  if (capacity <= 0 || (hits.length >= capacity && hit.score <= hits[hits.length - 1].score)) {
    return;
  }
  if (maxChunksPerItem !== undefined) {
    let count = 0;
    for (let i = 0; i < hits.length; i++) {
      if (hits[i].itemKey !== hit.itemKey) continue;
      if (++count === maxChunksPerItem) {
        if (hit.score <= hits[i].score) return;
        hits.splice(i, 1);
        break;
      }
    }
  }
  let lo = 0;
  let hi = hits.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (hits[mid].score < hit.score) hi = mid;
    else lo = mid + 1;
  }
  hits.splice(lo, 0, hit);
  if (hits.length > capacity) hits.pop();
}
