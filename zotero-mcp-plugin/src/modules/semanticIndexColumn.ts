/**
 * Semantic Index Status Column
 *
 * Adds a custom column to Zotero's main item list showing whether each item
 * has been indexed for semantic search.
 */

import { config } from "../../package.json";

// Cache for indexed items to avoid repeated database queries
let indexedItemsCache: Set<string> | null = null;
let cacheTimestamp: number = 0;
const CACHE_TTL_MS = 5000; // 5 seconds cache TTL
let refreshing: Promise<void> | null = null; // 防止并发刷新

// Registered column data key (false means registration failed)
let registeredDataKey: string | false | null = null;

/**
 * Register the semantic index status column
 */
export async function registerSemanticIndexColumn(): Promise<void> {
  try {
    // Check if ItemTreeManager is available (Zotero 7+)
    if (!Zotero.ItemTreeManager?.registerColumn) {
      ztoolkit.log("[SemanticColumn] ItemTreeManager.registerColumn not available, skipping column registration");
      return;
    }

    // Register the column
    registeredDataKey = await Zotero.ItemTreeManager.registerColumn({
      dataKey: 'mcpSemanticStatus',
      label: 'Semantic',
      pluginID: config.addonID,
      enabledTreeIDs: ['main'],
      flex: 0,
      width: '60',
      fixedWidth: true,
      showInColumnPicker: true,
      columnPickerSubMenu: true,
      zoteroPersist: ['width', 'hidden', 'sortDirection'],

      // Data provider - returns the status text for each item
      dataProvider: (item: Zotero.Item, dataKey: string) => {
        return getItemIndexStatus(item.key);
      },

      // Custom cell renderer for styling
      renderCell: (index: number, data: string, column: any, isFirstColumn: boolean, doc: Document) => {
        const cell = doc.createElement('span');
        cell.className = `cell ${column.className || ''}`;
        cell.textContent = data;
        cell.style.textAlign = 'center';
        cell.style.display = 'block';

        // Color coding
        if (data === '\u2713') {
          cell.style.color = '#4CAF50';
          cell.style.fontWeight = 'bold';
        } else {
          cell.style.color = '#999999';
        }

        return cell;
      }
    });

    ztoolkit.log(`[SemanticColumn] Column registered with dataKey: ${registeredDataKey}`);
  } catch (error) {
    ztoolkit.log(`[SemanticColumn] Failed to register column: ${error}`, 'error');
  }
}

/**
 * Unregister the semantic index status column
 * This is synchronous to work properly in onShutdown
 */
export function unregisterSemanticIndexColumn(): void {
  try {
    // Only unregister if we have a valid dataKey (not null and not false)
    if (typeof registeredDataKey === 'string' && Zotero.ItemTreeManager?.unregisterColumn) {
      const result = Zotero.ItemTreeManager.unregisterColumn(registeredDataKey);
      ztoolkit.log(`[SemanticColumn] Column unregistered: ${registeredDataKey}, result: ${result}`);
      registeredDataKey = null;
    }
  } catch (error) {
    ztoolkit.log(`[SemanticColumn] Failed to unregister column: ${error}`, 'error');
  }
}

/**
 * Get the index status for a specific item
 * Uses cached data to avoid repeated database queries
 */
function getItemIndexStatus(itemKey: string): string {
  if (!refreshing && Date.now() - cacheTimestamp > CACHE_TTL_MS) {
    void refreshAndRedraw();
  }
  // Show what is known until the refresh is done
  return indexedItemsCache?.has(itemKey) ? '\u2713' : '-';
}

async function refreshAndRedraw(): Promise<void> {
  const before = indexedItemsCache;
  await refreshCacheAsync();
  const after = indexedItemsCache;
  const isSame = before?.size === after?.size && [...(after ?? [])].every(key => before!.has(key));
  // Redrawing asks for the status again, which must not start another round
  if (!isSame) redrawItemTree();
}

/**
 * Refresh the indexed items cache. Zotero asks for the status of every row at
 * once, so concurrent calls share one query.
 */
function refreshCacheAsync(): Promise<void> {
  refreshing ??= loadIndexedItems().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

async function loadIndexedItems(): Promise<void> {
  try {
    const { getVectorStore } = require("./semantic/vectorStore");
    const vectorStore = getVectorStore();
    await vectorStore.initialize();
    // Exclude failure markers: an item recorded as 'failed:<type>' must not
    // show the indexed checkmark
    indexedItemsCache = await vectorStore.getSuccessfullyIndexedItems();
    ztoolkit.log(`[SemanticColumn] Cache refreshed: ${indexedItemsCache?.size || 0} indexed items`);
  } catch (error) {
    ztoolkit.log(`[SemanticColumn] Failed to refresh cache: ${error}`, 'warn');
  }
  // Also after a failure, so that it is not tried again for every row
  cacheTimestamp = Date.now();
}

/**
 * Manually refresh the column cache and trigger UI update
 * Call this after indexing operations complete
 */
export async function refreshSemanticColumn(): Promise<void> {
  // A query already under way may have missed the latest changes
  await refreshing;
  await refreshCacheAsync();
  redrawItemTree();
}

/**
 * Redraw the item list. It keeps the values of all columns per row, so those
 * have to be dropped as well.
 */
function redrawItemTree(): void {
  try {
    // Note: This requires Zotero internals, may not be available in all versions
    const itemsView = (Zotero.getMainWindow() as any)?.ZoteroPane?.itemsView;
    if (!itemsView?.tree) return;
    if (itemsView.invalidateRowCache) {
      itemsView.invalidateRowCache(true);
    } else {
      itemsView._rowCache = {};
    }
    itemsView.tree.invalidate();
  } catch (error) {
    ztoolkit.log(`[SemanticColumn] Failed to refresh column: ${error}`, 'warn');
  }
}

/**
 * Clear the cache (useful when index is cleared)
 */
export function clearSemanticColumnCache(): void {
  indexedItemsCache = null;
  cacheTimestamp = 0;
}
