/**
 * Semantic Search Service for Zotero MCP Plugin
 *
 * Main service that orchestrates:
 * - Embedding generation (EmbeddingService)
 * - Vector storage and search (VectorStore)
 * - Text processing (TextChunker)
 * - Integration with existing Zotero services
 */

import { getEmbeddingService, EmbeddingService, EmbeddingAPIError, type EmbeddingErrorType } from './embeddingService';
import { getVectorStore, VectorStore, IndexMismatchError, isWorthAnotherLook, type IndexRecord } from './vectorStore';
import { getTextChunker, TextChunker } from './textChunker';
import { groupHitsByItem } from './similarResults';
import { loadRerankConfig, rerankResults, type RerankInfo } from './rerank';
import { NO_ATTACHMENTS, compareAttachmentState, formatAttachmentState, type AttachmentState } from './attachmentState';
import { isSameModel } from './modelName';
import { openLibrary } from '../libraryId';
import { limitPdfText, PDF_LIMIT_PREF } from './fullTextLimit';
import { TextFormatter } from '../textFormatter';
import { PDFProcessor } from '../pdfProcessor';
import { extractAttachmentText, getAttachmentKind } from '../attachmentText';
import { extractPdfText, isNoTextLayerPdfError } from '../pdfTextExtraction';
import { summarizeExtractionOutcomes, type AttachmentExtractionOutcome } from './extractionOutcome';

declare let Zotero: any;
declare let ztoolkit: ZToolkit;
declare let IOUtils: any;

// Items indexed at the same time, each with its own PDF worker
const CONCURRENCY = 5;

// Preference key for persisting index progress
const PREF_INDEX_PROGRESS = 'extensions.zotero.zotero-mcp-plugin.semantic.indexProgress';

// ============ Interfaces ============

export interface SemanticSearchOptions {
  topK?: number;              // Number of results
  minScore?: number;          // Minimum similarity threshold
  language?: 'zh' | 'en' | 'all';  // Language filter
  itemKeys?: string[];        // Limit to specific items
  rerank?: boolean;           // Override the reranking.enabled preference
}

export interface SemanticSearchResult {
  itemKey: string;
  parentKey?: string;
  title: string;
  creators?: string;
  year?: number;
  itemType?: string;
  score: number;              // Rerank relevance if reranked, else embedding similarity
  vectorScore?: number;       // Embedding similarity, set when reranked
  matchedChunks: Array<{
    chunkId: number;
    text: string;
    score: number;
  }>;
}

export interface IndexProgress {
  total: number;
  processed: number;
  currentItem?: string;
  status: 'idle' | 'indexing' | 'paused' | 'completed' | 'error' | 'aborted' | 'busy';
  error?: string;
  errorType?: EmbeddingErrorType;  // Type of error for UI display
  errorRetryable?: boolean;        // Whether the error can be retried
  startTime?: number;
  estimatedRemaining?: number;
  failedCount?: number;            // Items that failed in this build
}

export interface BuildIndexOptions {
  /** Only these items; all items of the library by default */
  itemKeys?: string[];
  /** Index again what is already indexed */
  rebuild?: boolean;
  /**
   * End the build when the API fails. By default the build waits, which only
   * makes sense where the user can see it and resume it.
   */
  stopOnError?: boolean;
  onProgress?: (progress: IndexProgress) => void;
}

type FailureType = EmbeddingErrorType | 'extraction';

export interface SemanticServiceStats {
  indexStats: {
    totalVectors: number;
    totalItems: number;
    zhVectors: number;
    enVectors: number;
    cachedContentItems?: number;
    cachedContentSizeBytes?: number;
    dbSizeBytes?: number;
  };
  serviceStatus: {
    initialized: boolean;
    embeddingReady: boolean;
    fallbackMode: boolean;
  };
  indexProgress: IndexProgress;
}

// ============ Service Implementation ============

export class SemanticSearchService {
  private embeddingService: EmbeddingService;
  private vectorStore: VectorStore;
  private textChunker: TextChunker;

  private initialized = false;
  private initPromise: Promise<void> | null = null;

  private indexProgress: IndexProgress = {
    total: 0,
    processed: 0,
    status: 'idle',
    failedCount: 0
  };

  // Pause/Resume control flags
  private _paused = false;
  private _aborted = false;
  private _pauseResolve: (() => void) | null = null;
  private _buildActive = false;

  // Error handling
  private _onErrorCallback?: (error: EmbeddingAPIError) => void;
  private _failedItems: Map<string, { error: string; errorType: FailureType; timestamp: number }> = new Map();

  constructor() {
    ztoolkit.log(`[SemanticSearch] Constructor called`);
    this.embeddingService = getEmbeddingService();
    this.vectorStore = getVectorStore();
    this.textChunker = getTextChunker();
    ztoolkit.log(`[SemanticSearch] Obtained VectorStore instance`);
  }

  /**
   * Initialize the semantic search service
   */
  async initialize(): Promise<void> {
    if (this.initialized) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = this._initialize();
    return this.initPromise;
  }

  private async _initialize(): Promise<void> {
    const startTime = Date.now();
    ztoolkit.log('[SemanticSearch] Initializing...');

    try {
      // Load persisted index progress (for resuming after restart)
      this.loadIndexProgress();

      // Initialize vector store first (faster)
      await this.vectorStore.initialize();

      // Initialize embedding service (may take longer due to model loading)
      await this.embeddingService.initialize();

      this.initialized = true;
      const elapsed = Date.now() - startTime;
      ztoolkit.log(`[SemanticSearch] Initialized in ${elapsed}ms`);

    } catch (error) {
      ztoolkit.log(`[SemanticSearch] Initialization failed: ${error}`, 'error');
      this.initPromise = null; // try again on the next call
      throw error;
    }
  }

  /**
   * Load persisted index progress from preferences
   */
  private loadIndexProgress(): void {
    try {
      const progressJson = Zotero.Prefs.get(PREF_INDEX_PROGRESS, true);
      if (progressJson) {
        const saved = JSON.parse(String(progressJson));
        // Only restore if it was paused or indexing (not completed/idle)
        if (saved.status === 'paused' || saved.status === 'indexing') {
          this.indexProgress = {
            total: saved.total || 0,
            processed: saved.processed || 0,
            status: 'paused',  // Always show as paused after restart
            currentItem: saved.currentItem,
            startTime: saved.startTime,
            estimatedRemaining: saved.estimatedRemaining
          };
          this._paused = true;  // Mark as paused so it can be resumed
          ztoolkit.log(`[SemanticSearch] Restored paused index progress: ${this.indexProgress.processed}/${this.indexProgress.total}`);
        }
      }
    } catch (e) {
      ztoolkit.log(`[SemanticSearch] Failed to load index progress: ${e}`, 'warn');
    }
  }

  /**
   * Save index progress to preferences
   */
  private saveIndexProgress(status = this.indexProgress.status): void {
    try {
      const toSave = {
        total: this.indexProgress.total,
        processed: this.indexProgress.processed,
        status,
        currentItem: this.indexProgress.currentItem,
        startTime: this.indexProgress.startTime,
        estimatedRemaining: this.indexProgress.estimatedRemaining
      };
      Zotero.Prefs.set(PREF_INDEX_PROGRESS, JSON.stringify(toSave), true);
    } catch (e) {
      ztoolkit.log(`[SemanticSearch] Failed to save index progress: ${e}`, 'warn');
    }
  }

  /**
   * Clear persisted index progress
   */
  private clearSavedIndexProgress(): void {
    try {
      Zotero.Prefs.clear(PREF_INDEX_PROGRESS, true);
    } catch (e) {
      // Ignore errors
    }
  }

  // ============ Search Methods ============

  /**
   * Semantic search
   */
  async search(
    query: string,
    options: SemanticSearchOptions = {}
  ): Promise<SemanticSearchResult[]> {
    return (await this.searchWithInfo(query, options)).results;
  }

  /**
   * Semantic search that also reports whether reranking was applied
   * (`rerank` is undefined when it was not requested)
   */
  async searchWithInfo(
    query: string,
    options: SemanticSearchOptions = {}
  ): Promise<{ results: SemanticSearchResult[]; rerank?: RerankInfo }> {
    await this.initialize();

    const {
      topK = 10,
      minScore = 0.1,  // Lowered from 0.3 to allow more results through
      language = 'all',
      itemKeys
    } = options;

    const rerankConfig = loadRerankConfig((key) => Zotero.Prefs.get(key, true));
    const useRerank = options.rerank ?? rerankConfig.enabled;
    // Reranking picks topK from a wider set of vector search candidates
    const poolSize = useRerank ? Math.max(topK, rerankConfig.candidates) : topK;

    const startTime = Date.now();
    ztoolkit.log(`[SemanticSearch] Searching: "${query.substring(0, 50)}..."`);

    try {
      await this.checkIndexModel();

      // 1. Generate query embedding (isQuery=true for BGE instruction prefix)
      ztoolkit.log(`[SemanticSearch] Step 1: Generating query embedding...`);
      const queryEmbedding = await this.embeddingService.embed(query, 'auto', true);
      ztoolkit.log(`[SemanticSearch] Query embedding: lang=${queryEmbedding.language}, dims=${queryEmbedding.dimensions}`);

      // 2. Vector search
      const maxChunksPerItem = 3;
      ztoolkit.log(`[SemanticSearch] Step 2: Vector search (topK=${topK}, minScore=${minScore}, lang=${language})...`);
      const hits = await this.vectorStore.search(queryEmbedding.embedding, {
        topK: poolSize * maxChunksPerItem,
        maxChunksPerItem,
        language,
        itemKeys,
        minScore,
        accept: await this.getVisibilityFilter()
      });
      const itemGroups = groupHitsByItem(hits).slice(0, poolSize);
      ztoolkit.log(`[SemanticSearch] Step 3: Aggregated into ${itemGroups.length} unique items`);

      const candidates: SemanticSearchResult[] = itemGroups.map(g => ({
        itemKey: g.itemKey,
        title: '',
        score: g.maxScore,
        matchedChunks: g.hits.map(h => ({
          chunkId: h.chunkId,
          text: h.chunkText,
          score: h.score
        }))
      }));

      // 4. Fill in item metadata
      await this.fillItemMetadata(candidates);

      // 5. Optionally rerank; falls back to vector order on failure
      let ranked = candidates;
      let rerank: RerankInfo | undefined;
      if (useRerank) {
        ({ results: ranked, info: rerank } = await rerankResults(query, candidates, rerankConfig));
        if (rerank.error) {
          ztoolkit.log(`[SemanticSearch] Rerank not applied, keeping vector order: ${rerank.error}`, 'warn');
        }
      }
      const finalResults = ranked.slice(0, topK);

      const searchTime = Date.now() - startTime;
      ztoolkit.log(`[SemanticSearch] Found ${finalResults.length} results in ${searchTime}ms`);

      return { results: finalResults, rerank };

    } catch (error) {
      ztoolkit.log(`[SemanticSearch] Search error: ${error}`, 'error');
      throw error;
    }
  }

  /**
   * Find similar items
   */
  async findSimilar(
    itemKey: string,
    options: { topK?: number; minScore?: number } = {}
  ): Promise<SemanticSearchResult[]> {
    await this.initialize();

    const { topK = 5, minScore = 0.3 } = options;  // Lowered from 0.5

    try {
      // Get item's vectors
      const itemVectors = await this.vectorStore.getItemVectors(itemKey);

      if (itemVectors.length === 0) {
        throw new Error(
          `Item ${itemKey} is not in the semantic index. Check the item key, or index the item in Zotero first.`
        );
      }

      // Use first chunk vector as query (or could average all)
      const queryVector = itemVectors[0].vector;

      const isVisible = await this.getVisibilityFilter();
      const matches = await this.vectorStore.search(queryVector, {
        topK,
        maxChunksPerItem: 1,
        minScore,
        accept: key => key !== itemKey && isVisible(key)
      });

      // Map results
      const filteredResults = matches.map(r => ({
        itemKey: r.itemKey,
        title: '',
        score: r.score,
        matchedChunks: [{
          chunkId: r.chunkId,
          text: r.chunkText,
          score: r.score
        }]
      }));

      // Fill metadata
      await this.fillItemMetadata(filteredResults);

      return filteredResults;

    } catch (error) {
      ztoolkit.log(`[SemanticSearch] findSimilar error: ${error}`, 'error');
      throw error;
    }
  }

  // ============ Indexing Methods ============

  /**
   * Build or update the semantic index
   */
  async buildIndex(options: BuildIndexOptions = {}): Promise<IndexProgress> {
    await this.initialize();

    const { itemKeys, rebuild = false, stopOnError = false, onProgress } = options;

    if (this._buildActive) {
      ztoolkit.log('[SemanticSearch] buildIndex already running, ignoring duplicate call', 'warn');
      // Return a copy with a distinct status so callers can tell this apart
      // from a completed build and avoid showing bogus "completed" messages
      return { ...this.indexProgress, status: 'busy' };
    }
    this._buildActive = true;

    try {
      // Reset control flags
      this._paused = false;
      this._aborted = false;
      this._pauseResolve = null;

      this.indexProgress = {
        total: 0,
        processed: 0,
        status: 'indexing',
        startTime: Date.now(),
        failedCount: 0
      };

      let items = itemKeys ? await this.getItemsByKeys(itemKeys) : await this.getItemsWithContent();
      const candidates = items.length;

      if (rebuild && !itemKeys) {
        // Everything goes, so first make sure that new vectors can be made
        await this.embeddingService.embed('test', 'en');
        await this.vectorStore.clear();
      }
      await this.checkIndexModel(true);
      if (!itemKeys) {
        await this.removeErasedItems(items);
      }
      if (!rebuild) {
        items = await this.selectItemsToIndex(items, !stopOnError);
      }
      ztoolkit.log(`[SemanticSearch] Items: candidates=${candidates}, toIndex=${items.length}, rebuild=${rebuild}`);

      this.indexProgress.total = items.length;
      onProgress?.(this.indexProgress);

      if (items.length > 0) {
        await this.indexItems(items, rebuild, stopOnError, onProgress);
      }

      if (this._aborted) {
        this.indexProgress.status = 'aborted';
      } else {
        if (this.indexProgress.status !== 'error') {
          this.indexProgress.status = 'completed';
        }
        this._paused = false;
        this.clearSavedIndexProgress();
      }
      onProgress?.(this.indexProgress);

      ztoolkit.log(`[SemanticSearch] Indexing finished: ${this.indexProgress.processed}/${this.indexProgress.total} items, status=${this.indexProgress.status}`);
      return this.indexProgress;

    } catch (error) {
      ztoolkit.log(`[SemanticSearch] Indexing failed: ${error}`, 'error');
      this._paused = false;
      this.setProgressError(error);
      this.indexProgress.status = 'error';
      this.clearSavedIndexProgress();
      onProgress?.(this.indexProgress);
      if (error instanceof EmbeddingAPIError || error instanceof IndexMismatchError) {
        return this.indexProgress;
      }
      throw error;
    } finally {
      this._buildActive = false;
    }
  }

  /**
   * Work through the items, several at a time. Items that a pause or an API
   * failure interrupts go back to the front of the queue.
   */
  private async indexItems(
    items: any[],
    force: boolean,
    stopOnError: boolean,
    onProgress?: (progress: IndexProgress) => void
  ): Promise<void> {
    const queue = [...items];
    const processors = Array.from({ length: CONCURRENCY }, () => new PDFProcessor(ztoolkit));

    // The API rejects single texts, but it also rejects every text when a
    // setting is wrong. Until one item succeeds, hold rejected items back
    // instead of marking the whole library as failed.
    const MAX_REJECTED = 3;
    let rejected: Array<{ item: any; error: EmbeddingAPIError }> = [];
    let settingsWork = false;

    const fail = async (item: any, error: unknown) => {
      await this.recordFailedItem(item, error);
      this.indexProgress.processed++;
    };

    try {
      for (let round = 0; queue.length > 0 && !this._aborted; round++) {
        if (this._paused) {
          ztoolkit.log(`[SemanticSearch] Indexing paused at ${this.indexProgress.processed}/${this.indexProgress.total}`);
          onProgress?.(this.indexProgress);
          await this.waitWhilePaused();
          this.clearProgressError();
          continue;
        }

        const batch = queue.splice(0, CONCURRENCY);
        const results = await Promise.allSettled(batch.map((item, i) => {
          this.indexProgress.currentItem = item.key;
          return this.indexItem(item, processors[i], force);
        }));
        if (this._aborted) break;
        settingsWork ||= results.some(r => r.status === 'fulfilled' && r.value === 'indexed');

        const interrupted: any[] = [];
        let apiError: EmbeddingAPIError | null = null;
        for (let i = 0; i < batch.length; i++) {
          const item = batch[i];
          const result = results[i];
          if (result.status === 'fulfilled') {
            this.indexProgress.processed++;
            if (result.value !== 'failed') this._failedItems.delete(item.key);
            continue;
          }
          const error = result.reason;
          if (error instanceof IndexMismatchError) throw error;
          if (!(error instanceof EmbeddingAPIError)) {
            await fail(item, error);
          } else if (error.type === 'paused') {
            interrupted.push(item);
          } else if (error.type !== 'invalid_request' && error.type !== 'payload_too_large') {
            // Network, credentials, quota, ...: every other item would fail too
            interrupted.push(item);
            apiError = error;
          } else if (settingsWork) {
            await fail(item, error);
          } else {
            rejected.push({ item, error });
          }
        }

        if (!apiError && !settingsWork && rejected.length >= MAX_REJECTED) {
          apiError = rejected[0].error;
          interrupted.push(...rejected.map(r => r.item));
          rejected = [];
          settingsWork = true; // if the user resumes, take rejections at face value
        } else if (settingsWork) {
          for (const { item, error } of rejected) await fail(item, error);
          rejected = [];
        }
        queue.unshift(...interrupted);

        if (apiError && !this._aborted) {
          ztoolkit.log(`[SemanticSearch] API error, ${stopOnError ? 'stopping' : 'pausing'}: ${apiError.type} - ${apiError.message}`, 'warn');
          this.setProgressError(apiError);
          this._paused = !stopOnError;
          this.indexProgress.status = stopOnError ? 'error' : 'paused';
          if (!stopOnError) this.saveIndexProgress();
          this._onErrorCallback?.(apiError);
          if (stopOnError) return;
          continue;
        }

        const { startTime = 0, processed, total } = this.indexProgress;
        this.indexProgress.estimatedRemaining = processed > 0
          ? (Date.now() - startTime) / processed * (total - processed)
          : undefined;
        onProgress?.(this.indexProgress);

        // Save progress now and then for resuming after a crash
        if (round % 5 === 0 && !this._aborted) {
          this.saveIndexProgress();
        }

        // Yield to UI
        await new Promise(resolve => setTimeout(resolve, 10));
      }

      if (!this._aborted) {
        for (const { item, error } of rejected) await fail(item, error);
      }
    } finally {
      for (const processor of processors) {
        processor.terminate();
      }
    }
  }

  /**
   * Index a single item
   * @param force embed the text even if it is the same as last time
   * @throws EmbeddingAPIError of type "paused" when the user interrupts it
   */
  private async indexItem(item: any, processor: PDFProcessor, force: boolean): Promise<'indexed' | 'unchanged' | 'failed'> {
    const startTime = Date.now();
    const { itemModified, attachments } = await this.getItemState(item, true);
    const describe = (contentHash: string): IndexRecord => ({
      contentHash,
      itemModified,
      attachmentModified: formatAttachmentState(attachments)
    });

    this.throwIfInterrupted();
    // Extract content (PDF extraction happens here)
    const { content, pdfExtractionFailed, pdfError } = await this.extractItemContent(item, processor);
    this.throwIfInterrupted();

    if (pdfExtractionFailed) {
      // Mark the item, so that the column does not show it as indexed and
      // Retry Failed picks it up. Until then it can be found by its text from
      // an earlier build or else by its title and abstract.
      const record = describe('failed:extraction');
      const earlier = await this.vectorStore.getCachedContent(item.key);
      if (earlier && await this.vectorStore.hasVectors(item.key)) {
        await this.vectorStore.markItemFailed(item.key, record);
      } else {
        await this.storeContent(item.key, earlier?.content || content, record);
      }
      this.noteFailure(item.key, `PDF extraction failed: ${pdfError}`, 'extraction');
      ztoolkit.log(`[SemanticSearch] indexItem() PDF extraction failed for ${item.key}, marked failed:extraction`, 'warn');
      return 'failed';
    }

    if (!content.trim()) {
      // Mark item in index_status even with no content, to prevent repeated rebuild attempts
      await this.vectorStore.replaceItemVectors(item.key, [], describe('empty'));
      return 'unchanged';
    }

    const contentHash = this.hashContent(content);
    await this.vectorStore.setCachedContent(item.key, content, contentHash);

    if (!force) {
      const status = await this.vectorStore.getIndexStatus(item.key);
      if (status?.contentHash === contentHash && !isWorthAnotherLook(status)) {
        await this.vectorStore.updateIndexStatus(
          item.key, status.chunkCount, contentHash, itemModified, formatAttachmentState(attachments)
        );
        ztoolkit.log(`[SemanticSearch] indexItem() skip: content unchanged, updated timestamps`);
        return 'unchanged';
      }
    }

    const stored = await this.storeContent(item.key, content, describe(contentHash));
    ztoolkit.log(`[SemanticSearch] indexItem() completed: ${item.key} (${stored} vectors) in ${Date.now() - startTime}ms`);
    return stored > 0 ? 'indexed' : 'unchanged';
  }

  /**
   * Split a text into chunks, embed them and replace the vectors of the item.
   * The old vectors stay until the new ones are there.
   * @returns the number of vectors stored
   */
  private async storeContent(itemKey: string, content: string, record: IndexRecord): Promise<number> {
    const chunks = this.textChunker.chunk(content);
    const embeddings = await this.embeddingService.embedBatch(
      chunks.map((text, idx) => ({ id: String(idx), text })),
      { onPauseCheck: () => this._paused || this._aborted }
    );

    // Zotero may be closing: do not open the database again
    if (this._aborted) this.throwIfInterrupted();

    // embedBatch leaves out chunks that are too large for the model
    const records = chunks.flatMap((chunkText, chunkId) => {
      const result = embeddings.get(String(chunkId));
      return result
        ? [{ itemKey, chunkId, vector: result.embedding, language: result.language, chunkText }]
        : [];
    });
    if (records.length < chunks.length) {
      ztoolkit.log(`[SemanticSearch] ${itemKey}: ${chunks.length - records.length}/${chunks.length} chunks skipped (oversized)`, 'warn');
    }
    if (chunks.length > 0 && records.length === 0) {
      throw new EmbeddingAPIError('No part of the text could be embedded', 'payload_too_large', { retryable: false });
    }

    if (records.length > 0) {
      await this.checkIndexModel();
      const stored = await this.vectorStore.getStoredDimensions();
      const current = records[0].vector.length;
      if (stored !== null && stored !== current) {
        throw IndexMismatchError.forDimensions(stored, current);
      }
    }
    await this.vectorStore.replaceItemVectors(itemKey, records, record);
    return records.length;
  }

  private throwIfInterrupted(): void {
    if (this._paused || this._aborted) {
      throw new EmbeddingAPIError('Indexing paused', 'paused', { retryable: false });
    }
  }

  /**
   * The items that are not in the index yet or that changed since. Items that
   * failed before are left alone until they change or the user retries them.
   * @param withFiles also look at the modification time of the files
   */
  private async selectItemsToIndex(items: any[], withFiles: boolean): Promise<any[]> {
    const statusMap = await this.vectorStore.getIndexStatusMap();
    const selected: any[] = [];
    const BATCH_SIZE = 50;
    for (let i = 0; i < items.length; i += BATCH_SIZE) {
      await Promise.all(items.slice(i, i + BATCH_SIZE).map(async item => {
        const status = statusMap.get(item.key);
        if (!status || isWorthAnotherLook(status)) {
          selected.push(item);
          return;
        }
        const { itemModified, attachments } = await this.getItemState(item, withFiles);
        const change = (status.itemModified || '') !== itemModified
          ? 'changed'
          : compareAttachmentState(status.attachmentModified, attachments, status.indexedAt);
        if (change === 'changed') {
          selected.push(item);
        } else if (change === 'outdated' && withFiles) {
          await this.vectorStore.updateAttachmentState(item.key, formatAttachmentState(attachments));
        }
      }));
    }
    return selected;
  }

  /**
   * Forget items that no longer exist. Items in the trash can come back, so
   * searches only hide those.
   */
  private async removeErasedItems(items: any[]): Promise<void> {
    const existing = new Set(items.map(item => item.key));
    for (const key of await this.vectorStore.getStoredItemKeys()) {
      if (existing.has(key)) continue;
      const item = await Zotero.Items.getByLibraryAndKeyAsync(Zotero.Libraries.userLibraryID, key);
      if (!item) {
        await this.vectorStore.deleteItemVectors(key, true);
      }
    }
  }

  /**
   * Whether an item can be shown as a search result: the index can hold items
   * that were trashed or erased since it was built.
   */
  private async getVisibilityFilter(): Promise<(itemKey: string) => boolean> {
    const libraryID = Zotero.Libraries.userLibraryID;
    await openLibrary(libraryID);
    return itemKey => {
      const item = Zotero.Items.getByLibraryAndKey(libraryID, itemKey);
      return !!item && !item.deleted;
    };
  }

  /**
   * Vectors of different models cannot be compared, even if their dimensions
   * are the same.
   * @param record remember the current model if the index has none yet
   * @throws IndexMismatchError
   */
  private async checkIndexModel(record = false): Promise<void> {
    const current = this.embeddingService.getConfig().model;
    const isEmpty = (await this.vectorStore.getStoredDimensions()) === null;
    const stored = isEmpty ? null : await this.vectorStore.getIndexModel();
    if (stored && !isSameModel(stored, current)) {
      throw IndexMismatchError.forModel(stored, current);
    }
    if (record && !stored) {
      await this.vectorStore.setIndexModel(current);
    }
  }

  private setProgressError(error: unknown): void {
    const progress = this.indexProgress;
    if (error instanceof EmbeddingAPIError) {
      progress.error = error.getUserMessage();
      progress.errorType = error.type;
      progress.errorRetryable = error.retryable;
    } else {
      progress.error = error instanceof Error ? error.message : String(error);
      progress.errorType = error instanceof IndexMismatchError ? 'config' : 'unknown';
      progress.errorRetryable = false;
    }
  }

  private clearProgressError(): void {
    this.indexProgress.error = undefined;
    this.indexProgress.errorType = undefined;
    this.indexProgress.errorRetryable = undefined;
  }

  /**
   * Delete index for an item
   */
  async deleteItemIndex(itemKey: string): Promise<void> {
    await this.initialize();
    await this.vectorStore.deleteItemVectors(itemKey);
    ztoolkit.log(`[SemanticSearch] Deleted index for item: ${itemKey}`);
  }

  /**
   * Clear all indexes
   */
  async clearIndex(): Promise<void> {
    await this.initialize();
    await this.vectorStore.clear();
    ztoolkit.log('[SemanticSearch] Index cleared');
  }

  // ============ Status Methods ============

  /**
   * Get service statistics
   */
  async getStats(): Promise<SemanticServiceStats> {
    await this.initialize();

    const indexStats = await this.vectorStore.getStats();
    const embeddingStatus = this.embeddingService.getStatus();

    return {
      indexStats,
      serviceStatus: {
        initialized: this.initialized,
        embeddingReady: embeddingStatus.initialized,
        fallbackMode: this.embeddingService.isFallbackMode()
      },
      indexProgress: this.indexProgress
    };
  }

  /**
   * Get current index progress
   */
  getIndexProgress(): IndexProgress {
    return { ...this.indexProgress };
  }

  /**
   * Pause the indexing process
   */
  pauseIndex(): void {
    if (this.indexProgress.status === 'indexing') {
      this._paused = true;
      this.indexProgress.status = 'paused';
      this.saveIndexProgress();  // Persist paused state
      ztoolkit.log('[SemanticSearch] Index paused');
    }
  }

  /**
   * Resume the indexing process
   */
  resumeIndex(): void {
    if (this.indexProgress.status === 'paused' && this._paused) {
      this._paused = false;
      this.indexProgress.status = 'indexing';
      this.saveIndexProgress();  // Update persisted state
      if (this._pauseResolve) {
        this._pauseResolve();
        this._pauseResolve = null;
      }
      ztoolkit.log('[SemanticSearch] Index resumed');
    }
  }

  /**
   * Abort the indexing process
   */
  abortIndex(): void {
    if (this.indexProgress.status === 'indexing' || this.indexProgress.status === 'paused') {
      this._aborted = true;
      this._paused = false;
      this.indexProgress.status = 'aborted';
      this.clearSavedIndexProgress();  // Clear persisted state on abort
      // Release pause lock if paused
      if (this._pauseResolve) {
        this._pauseResolve();
        this._pauseResolve = null;
      }
      ztoolkit.log('[SemanticSearch] Index aborted');
    }
  }

  /**
   * Stop because Zotero is closing. An unfinished build shows up as paused
   * after the restart, so that the user can resume it.
   */
  suspendIndex(): void {
    const { status } = this.indexProgress;
    if (status === 'indexing' || status === 'paused') {
      this.abortIndex();
      this.saveIndexProgress('paused');
    }
  }

  /**
   * Check if indexing is paused
   */
  isPaused(): boolean {
    return this._paused;
  }

  /**
   * Whether a buildIndex run is currently in flight (including parked in a
   * paused state waiting for resume)
   */
  isBuildActive(): boolean {
    return this._buildActive;
  }

  /**
   * Set callback for indexing errors
   * Called when an error occurs during indexing (auto-pauses)
   */
  setOnIndexError(callback: (error: EmbeddingAPIError) => void): void {
    this._onErrorCallback = callback;
  }

  /**
   * Get failed items list
   */
  getFailedItems(): Array<{ itemKey: string; error: string; errorType: FailureType; timestamp: number }> {
    return Array.from(this._failedItems.entries()).map(([itemKey, info]) => ({
      itemKey,
      ...info
    }));
  }

  /**
   * Clear failed items list
   */
  clearFailedItems(): void {
    this._failedItems.clear();
    this.indexProgress.failedCount = 0;
  }

  private noteFailure(itemKey: string, error: string, errorType: FailureType): void {
    this._failedItems.set(itemKey, { error, errorType, timestamp: Date.now() });
    this.indexProgress.failedCount = (this.indexProgress.failedCount || 0) + 1;
  }

  /**
   * Record a failed item: in-memory for the UI, and persisted into
   * index_status with a 'failed:<type>' content_hash sentinel (same pattern
   * as the 'empty' marker) so subsequent buildIndex runs skip it instead of
   * re-hitting the same failure on every resume/restart.
   */
  private async recordFailedItem(item: any, error: unknown): Promise<void> {
    const type = error instanceof EmbeddingAPIError ? error.type : 'unknown';
    const message = error instanceof EmbeddingAPIError ? error.getUserMessage() : String(error);
    ztoolkit.log(`[SemanticSearch] Failed to index item ${item.key} (${type}): ${message}`, 'warn');
    this.noteFailure(item.key, message, type);
    try {
      const { itemModified, attachments } = await this.getItemState(item, true);
      await this.vectorStore.markItemFailed(item.key, {
        contentHash: `failed:${type}`,
        itemModified,
        attachmentModified: formatAttachmentState(attachments)
      });
    } catch (e) {
      ztoolkit.log(`[SemanticSearch] Could not persist failure marker for ${item.key}: ${e}`, 'warn');
    }
  }

  /**
   * Retry failed items (both in-memory failures from this session and
   * failure markers persisted by previous runs)
   */
  async retryFailedItems(onProgress?: (progress: IndexProgress) => void): Promise<IndexProgress> {
    await this.initialize();

    // Check BEFORE clearing failure markers: if another build is running,
    // buildIndex would reject the nested call after the bookkeeping was
    // already wiped, losing the failure records without retrying anything
    if (this._buildActive) {
      ztoolkit.log('[SemanticSearch] retryFailedItems: a build is already running', 'warn');
      return { ...this.indexProgress, status: 'busy' };
    }

    const persisted = await this.vectorStore.getFailedItemKeys();
    const failedItemKeys = Array.from(new Set([...persisted, ...this._failedItems.keys()]));
    if (failedItemKeys.length === 0) {
      ztoolkit.log('[SemanticSearch] No failed items to retry');
      return { ...this.indexProgress, total: 0, processed: 0, failedCount: 0, status: 'completed' };
    }

    ztoolkit.log(`[SemanticSearch] Retrying ${failedItemKeys.length} failed items`);

    // Clear failure markers so the buildIndex filter does not skip these items
    await this.vectorStore.clearFailedMarkers(failedItemKeys);
    this._failedItems.clear();
    this.indexProgress.failedCount = 0;

    // Build index for failed items only
    return this.buildIndex({
      itemKeys: failedItemKeys,
      rebuild: false,
      onProgress
    });
  }

  /**
   * Wait while paused
   * Uses a while loop to handle race conditions where resume might be called
   * before the loop enters this function, or if the promise is resolved unexpectedly
   */
  private async waitWhilePaused(): Promise<void> {
    while (this._paused && !this._aborted) {
      await new Promise<void>(resolve => {
        this._pauseResolve = resolve;
      });
    }
  }

  /**
   * Whether there is nothing to search in yet
   */
  async isIndexEmpty(): Promise<boolean> {
    await this.initialize();
    return (await this.vectorStore.getStoredDimensions()) === null;
  }

  /**
   * Check if service is ready
   */
  async isReady(): Promise<boolean> {
    try {
      await this.initialize();
      return await this.embeddingService.isReady();
    } catch {
      return false;
    }
  }

  // ============ Private Methods ============

  /**
   * Extract content from item for indexing
   * @param item The Zotero item
   * @param sharedProcessor Optional shared PDFProcessor for better performance
   */
  private async extractItemContent(item: any, sharedProcessor?: PDFProcessor | null): Promise<{ content: string; pdfExtractionFailed: boolean; pdfError: string; warnings: string[] }> {
    const parts: string[] = [];
    let pdfExtractionFailed = false;
    let pdfError = '';
    const warnings: string[] = [];
    const pdfOutcomes: AttachmentExtractionOutcome[] = [];
    let nonPdfTextCount = 0;
    ztoolkit.log(`[SemanticSearch] extractItemContent() start: ${item.key}, type=${item.itemType}`);

    try {
      // Title
      const title = item.getDisplayTitle?.() || item.getField?.('title');
      if (title) {
        parts.push(title);
        ztoolkit.log(`[SemanticSearch] extractItemContent() got title: "${title.substring(0, 50)}..."`);
      }

      // Abstract
      const abstract = item.getField?.('abstractNote');
      if (abstract) {
        parts.push(TextFormatter.htmlToText(abstract));
        ztoolkit.log(`[SemanticSearch] extractItemContent() got abstract: ${abstract.length} chars`);
      }

      // Get content from attachments (full text + annotations)
      if (item.isRegularItem?.()) {
        const attachmentIds = item.getAttachments?.() || [];
        ztoolkit.log(`[SemanticSearch] extractItemContent() checking ${attachmentIds.length} attachments`);
        let annotationCount = 0;
        let fullTextCount = 0;

        for (const attachmentId of attachmentIds) {
          try {
            const attachment = await Zotero.Items.getAsync(attachmentId);
            if (!attachment) continue;

            // Extract full text from PDF attachments through the shared
            // cache/worker selector (CJK fidelity + partial-index handling).
            if (attachment.isPDFAttachment?.()) {
              const attachmentKey = attachment.key ?? String(attachmentId);
              try {
                const filePath = await attachment.getFilePathAsync?.();
                const pdf = await extractPdfText(attachment, {
                  filePath,
                  processor: sharedProcessor,
                });
                const textContent = pdf.text;
                if (pdf.warnings.length > 0) {
                  ztoolkit.log(`[SemanticSearch] extractItemContent() ${pdf.warnings.join(' ')}`, 'warn');
                }

                if (textContent && textContent.trim().length > 0) {
                  const finalContent = limitPdfText(textContent, this.getMaxFullTextLength());
                  if (finalContent.length < textContent.length) {
                    ztoolkit.log(`[SemanticSearch] extractItemContent() truncated to ${finalContent.length} chars`);
                  }
                  parts.push(finalContent);
                  fullTextCount++;
                  pdfOutcomes.push({ attachmentKey, kind: 'text', chars: finalContent.length });
                  ztoolkit.log(`[SemanticSearch] extractItemContent() got PDF text: ${finalContent.length} chars`);
                } else {
                  pdfOutcomes.push({ attachmentKey, kind: 'empty' });
                  ztoolkit.log(`[SemanticSearch] extractItemContent() PDF attachment ${attachmentKey} returned no text (image-only scan / no text layer?); skipping`, 'warn');
                }
              } catch (e) {
                if (isNoTextLayerPdfError(e)) {
                  // Image-only scans and other PDFs without a text layer are
                  // skipped: they are not extraction failures and must not
                  // discard text extracted from the item's other attachments.
                  pdfOutcomes.push({ attachmentKey, kind: 'empty' });
                  const message = e instanceof Error ? e.message : String(e);
                  ztoolkit.log(`[SemanticSearch] extractItemContent() ${message}; skipping attachment ${attachmentKey}`, 'warn');
                } else {
                  const message = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
                  pdfOutcomes.push({ attachmentKey, kind: 'failed', error: message });
                  ztoolkit.log(`[SemanticSearch] extractItemContent() PDF extraction failed for attachment ${attachmentKey}: ${message}`, 'warn');
                }
              }
            }

            // Extract text from text attachments (text/plain, text/markdown, ...
            // but not text/html — snapshots go through the webpage path). Keeps
            // MinerU-style imported .md files indexable (#86).
            if (attachment.attachmentContentType &&
                attachment.attachmentContentType.startsWith('text/') &&
                !attachment.attachmentContentType.includes('html')) {
              try {
                const filePath = await attachment.getFilePathAsync?.();
                if (filePath) {
                  const textContent = await Zotero.File.getContentsAsync(filePath);
                  if (textContent && textContent.length > 0) {
                    parts.push(textContent);
                    fullTextCount++;
                    nonPdfTextCount++;
                    ztoolkit.log(`[SemanticSearch] extractItemContent() got plain text: ${textContent.length} chars`);
                  }
                }
              } catch (e) {
                ztoolkit.log(`[SemanticSearch] extractItemContent() plain text extraction failed: ${e}`, 'warn');
              }
            }

            if (getAttachmentKind(attachment) === 'epub') {
              try {
                const { text } = await extractAttachmentText(attachment);
                parts.push(limitPdfText(text, this.getMaxFullTextLength()));
                fullTextCount++;
                nonPdfTextCount++;
                ztoolkit.log(`[SemanticSearch] extractItemContent() got EPUB text: ${text.length} chars`);
              } catch (e) {
                // Zotero has not indexed the EPUB yet; index the item without it
                ztoolkit.log(`[SemanticSearch] extractItemContent() no EPUB text: ${e}`, 'warn');
              }
            }

            // Get annotations from PDF attachments
            if (attachment.isPDFAttachment?.()) {
              const annotations = attachment.getAnnotations?.() || [];
              for (const ann of annotations) {
                const text = ann.annotationText;
                const comment = ann.annotationComment;
                if (text) {
                  parts.push(TextFormatter.htmlToText(text));
                  annotationCount++;
                }
                if (comment) {
                  parts.push(TextFormatter.htmlToText(comment));
                  annotationCount++;
                }
              }
            }
          } catch (e) {
            // Skip failed attachments
            ztoolkit.log(`[SemanticSearch] extractItemContent() attachment error: ${e}`, 'warn');
          }
        }

        if (fullTextCount > 0) {
          ztoolkit.log(`[SemanticSearch] extractItemContent() got ${fullTextCount} full text contents`);
        }
        if (annotationCount > 0) {
          ztoolkit.log(`[SemanticSearch] extractItemContent() got ${annotationCount} annotations`);
        }

        const summary = summarizeExtractionOutcomes(
          pdfOutcomes,
          nonPdfTextCount > 0 || annotationCount > 0
        );
        pdfExtractionFailed = summary.pdfExtractionFailed;
        pdfError = summary.pdfError;
        warnings.push(...summary.warnings);
        for (const warning of summary.warnings) {
          ztoolkit.log(`[SemanticSearch] extractItemContent() ${warning}`, 'warn');
        }
      }

      // If it's an annotation item itself
      if (item.isAnnotation?.()) {
        const text = item.annotationText;
        const comment = item.annotationComment;
        if (text) parts.push(TextFormatter.htmlToText(text));
        if (comment) parts.push(TextFormatter.htmlToText(comment));
      }

      // Notes
      if (item.isNote?.()) {
        const noteText = item.getNote?.();
        if (noteText) parts.push(TextFormatter.htmlToText(noteText));
      }

    } catch (error) {
      ztoolkit.log(`[SemanticSearch] extractItemContent() error: ${error}`, 'warn');
    }

    const result = parts.join('\n\n');
    ztoolkit.log(`[SemanticSearch] extractItemContent() done: ${parts.length} parts, total ${result.length} chars, ${warnings.length} warning(s)${pdfExtractionFailed ? ' (PDF extraction FAILED)' : ''}`);
    return { content: result, pdfExtractionFailed, pdfError, warnings };
  }

  private getMaxFullTextLength(): unknown {
    try {
      return Zotero.Prefs.get(PDF_LIMIT_PREF, true);
    } catch {
      return undefined;
    }
  }

  /**
   * Fill in item metadata for search results
   */
  private async fillItemMetadata(results: SemanticSearchResult[]): Promise<void> {
    for (const result of results) {
      try {
        const item = await Zotero.Items.getByLibraryAndKeyAsync(
          Zotero.Libraries.userLibraryID,
          result.itemKey
        );

        if (item) {
          result.title = item.getDisplayTitle() || '';
          result.parentKey = item.parentItemKey || undefined;
          result.itemType = item.itemType || undefined;

          // Get creators
          const creators = item.getCreators?.() || [];
          if (creators.length > 0) {
            result.creators = creators
              .map((c: any) => c.lastName || c.name || '')
              .filter((n: string) => n)
              .join(', ');
          }

          // Get year
          const date = item.getField?.('date');
          if (date) {
            const yearMatch = String(date).match(/\d{4}/);
            if (yearMatch) {
              result.year = parseInt(yearMatch[0], 10);
            }
          }
        }
      } catch (e) {
        // Skip failed items
      }
    }
  }

  /**
   * Get items by keys
   */
  private async getItemsByKeys(keys: string[]): Promise<any[]> {
    const items: any[] = [];
    for (const key of keys) {
      try {
        const item = await Zotero.Items.getByLibraryAndKeyAsync(
          Zotero.Libraries.userLibraryID,
          key
        );
        if (item) items.push(item);
      } catch (e) {
        // Skip failed items
      }
    }
    return items;
  }

  /**
   * What to compare to find out whether an item changed since it was indexed.
   * Neither new annotations nor a replaced file touch the item itself.
   */
  private async getItemState(item: any, withFiles: boolean): Promise<{ itemModified: string; attachments: AttachmentState }> {
    const itemModified = item.dateModified || '';
    const ids = item.isRegularItem?.() ? item.getAttachments() : [];
    if (ids.length === 0) return { itemModified, attachments: NO_ATTACHMENTS };

    const state: AttachmentState = { ...NO_ATTACHMENTS, fileTime: withFiles ? 0 : undefined };
    for (const attachment of await Zotero.Items.getAsync(ids)) {
      state.attachments++;
      if (attachment.dateModified > state.modified) state.modified = attachment.dateModified;
      try {
        for (const annotation of attachment.getAnnotations()) {
          state.annotations++;
          if (annotation.dateModified > state.annotated) state.annotated = annotation.dateModified;
        }
        const path = withFiles && await attachment.getFilePathAsync();
        if (path) {
          const { lastModified } = await IOUtils.stat(path);
          state.fileTime = Math.max(state.fileTime!, lastModified);
        }
      } catch (e) {
        ztoolkit.log(`[SemanticSearch] Could not check attachment ${attachment.key}: ${e}`, 'warn');
      }
    }
    return { itemModified, attachments: state };
  }

  /**
   * Get all regular items of the user's library
   */
  private async getItemsWithContent(): Promise<any[]> {
    const search = new Zotero.Search();
    search.libraryID = Zotero.Libraries.userLibraryID;
    search.addCondition('itemType', 'isNot', 'attachment');
    search.addCondition('itemType', 'isNot', 'note');
    search.addCondition('itemType', 'isNot', 'annotation');

    const ids = await search.search();
    return Zotero.Items.getAsync(ids);
  }

  /**
   * Hash content for change detection
   */
  private hashContent(content: string): string {
    // Simple hash using Zotero's utility
    try {
      return Zotero.Utilities.Internal.md5(content);
    } catch {
      // Fallback: simple hash
      let hash = 0;
      for (let i = 0; i < content.length; i++) {
        const char = content.charCodeAt(i);
        hash = ((hash << 5) - hash) + char;
        hash = hash & hash;
      }
      return hash.toString(16);
    }
  }

  /**
   * Destroy the service
   */
  destroy(): void {
    this.embeddingService.destroy();
    this.initialized = false;
    this.initPromise = null;
    ztoolkit.log('[SemanticSearch] Service destroyed');
  }
}

// Singleton instance
let semanticSearchInstance: SemanticSearchService | null = null;

export function getSemanticSearchService(): SemanticSearchService {
  if (!semanticSearchInstance) {
    ztoolkit.log(`[SemanticSearch] getSemanticSearchService() creating new singleton instance`);
    semanticSearchInstance = new SemanticSearchService();
  } else {
    ztoolkit.log(`[SemanticSearch] getSemanticSearchService() returning existing instance`);
  }
  return semanticSearchInstance;
}

/**
 * Reset the singleton instance (for shutdown cleanup)
 */
export function resetSemanticSearchService(): void {
  if (semanticSearchInstance) {
    semanticSearchInstance.suspendIndex();
    semanticSearchInstance.destroy();
    semanticSearchInstance = null;
    ztoolkit.log('[SemanticSearch] Singleton instance reset');
  }
}
