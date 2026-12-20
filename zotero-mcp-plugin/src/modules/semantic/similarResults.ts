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
 * Return the `topK` best items for a chunk-level search.
 *
 * A fixed window of `topK * 3` chunks is filled by a few long documents whose
 * chunks all match, so a search for 10 items could return 2. Widen the window
 * (doubling, up to `topK * 30` chunks) until it covers `topK` distinct items
 * or the store has no more hits. The first pass is the old window, so searches
 * that were already complete cost nothing extra.
 */
export async function searchTopItems<T extends ScoredItem>(
  fetchHits: (limit: number) => Promise<T[]>,
  topK: number,
): Promise<ItemHitGroup<T>[]> {
  const maxLimit = topK * 30;
  let limit = topK * 3;
  for (;;) {
    const hits = await fetchHits(limit);
    const groups = groupHitsByItem(hits);
    if (groups.length >= topK || hits.length < limit || limit >= maxLimit) {
      return groups.slice(0, topK);
    }
    limit = Math.min(limit * 2, maxLimit);
  }
}
