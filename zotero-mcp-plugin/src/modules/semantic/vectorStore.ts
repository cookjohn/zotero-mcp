/**
 * Vector Store for Semantic Search
 *
 * SQLite-based vector storage using Zotero's database infrastructure.
 * Stores embeddings as BLOBs and performs similarity search in memory.
 */

import { buildSearchPattern, containsCjk, findMatches } from '../searchPattern';
import { offerChunk } from './similarResults';

declare let Zotero: any;
declare let ztoolkit: ZToolkit;
declare let PathUtils: any;
declare let IOUtils: any;

export interface VectorRecord {
  itemKey: string;
  chunkId: number;
  vector: Float32Array;
  language: 'zh' | 'en';
  chunkText: string;
  metadata?: Record<string, any>;
}

// Int8 quantized vector for fast search
export interface QuantizedVector {
  int8Data: Int8Array;
  scale: number;
  norm: number;  // Pre-computed L2 norm for faster cosine similarity
}

export interface SearchResult {
  itemKey: string;
  chunkId: number;
  score: number;
  chunkText: string;
  language: string;
}

export interface CachedContentHit {
  itemKey: string;
  snippet: string;
  matchCount: number;
}

export interface IndexStatus {
  itemKey: string;
  indexedAt: number;
  chunkCount: number;
  contentHash: string;
  version: number;
  itemModified?: string;       // Item's dateModified for fast change detection
  attachmentModified?: string; // See attachmentState.ts
}

// Version 2 also indexes short texts and languages besides Chinese and English
const INDEX_VERSION = 2;

/** Whether an older version found nothing to index in a text it did extract. */
export function isWorthAnotherLook(status: { chunkCount: number; contentHash: string; version: number }): boolean {
  return status.chunkCount === 0 && status.version < INDEX_VERSION && /^(?!failed:|empty$)/.test(status.contentHash);
}

/** What index_status records about an item, besides its key */
export interface IndexRecord {
  contentHash: string;
  itemModified: string;
  attachmentModified: string;
}

/** The stored vectors cannot be compared with those of the current model. */
export class IndexMismatchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IndexMismatchError';
  }

  static forDimensions(stored: number, current: number): IndexMismatchError {
    return new IndexMismatchError(
      `索引的向量维度为 ${stored}，当前模型返回 ${current}，请在设置中重建索引 / The semantic index holds vectors with ${stored} dimensions, but the current embedding model returns ${current}. Rebuild the index in the preferences.`
    );
  }

  static forModel(stored: string, current: string): IndexMismatchError {
    return new IndexMismatchError(
      `索引由模型 ${stored} 建立，当前模型为 ${current}，请在设置中重建索引 / The semantic index was built with the model ${stored}, but the current model is ${current}. Rebuild the index in the preferences.`
    );
  }
}

export interface VectorStoreStats {
  totalVectors: number;
  totalItems: number;
  zhVectors: number;
  enVectors: number;
  dbSizeBytes?: number;
  // Content cache stats
  cachedContentItems: number;
  cachedContentSizeBytes: number;
  // Extended stats for detailed view
  storedDimensions?: number;        // Dimensions of stored vectors
  int8MigrationStatus?: {
    migrated: number;
    total: number;
    percent: number;
  };
  dbPath?: string;                  // Path to database file
}

// Global instance counter for debugging
let vectorStoreInstanceCounter = 0;

export class VectorStore {
  private dbPath: string = '';
  private db: any = null;
  private initialized: boolean = false;
  private initPromise: Promise<void> | null = null;

  // Debug: instance ID for tracking multiple instances
  private instanceId: number;

  constructor() {
    this.instanceId = ++vectorStoreInstanceCounter;
    ztoolkit.log(`[VectorStore] Constructor called, instanceId=${this.instanceId}, total instances=${vectorStoreInstanceCounter}`);
  }

  async initialize(): Promise<void> {
    if (this.initialized) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = this._initialize();
    return this.initPromise;
  }

  private async _initialize(): Promise<void> {
    try {
      // Get Zotero data directory
      const dataDir = Zotero.DataDirectory.dir;
      this.dbPath = PathUtils.join(dataDir, 'zotero-mcp-vectors.sqlite');

      ztoolkit.log(`[VectorStore] Initializing database: instanceId=${this.instanceId}, dbPath=${this.dbPath}`);

      // Create database connection
      this.db = new Zotero.DBConnection(this.dbPath);

      // #95: WAL so bulk index writes don't hold exclusive locks on a
      // multi-GB database (default rollback journal blocks readers and
      // rewrites the journal on every commit)
      try {
        const mode = await this.db.valueQueryAsync(`PRAGMA journal_mode = WAL`);
        await this.db.queryAsync(`PRAGMA synchronous = NORMAL`);
        ztoolkit.log(`[VectorStore] journal_mode=${mode}`);
      } catch (e) {
        ztoolkit.log(`[VectorStore] Could not enable WAL: ${e}`, 'warn');
      }

      // Create tables
      await this.createTables();

      // Check database integrity — PRAGMA integrity_check scans the whole
      // file even with a row limit, so on multi-GB stores run it at most
      // once per week (#95). Corruption between checks is repaired at the
      // next scheduled check.
      const PREF_LAST_CHECK = 'extensions.zotero.zotero-mcp-plugin.semantic.lastIntegrityCheck';
      const lastCheck = parseInt(String(Zotero.Prefs.get(PREF_LAST_CHECK, true) || '0'), 10);
      if (Date.now() - lastCheck > 7 * 24 * 3600 * 1000) {
        const isHealthy = await this.checkAndRepairDatabase();
        if (!isHealthy) {
          // Database was recreated after corruption, re-create tables
          await this.createTables();
        }
        Zotero.Prefs.set(PREF_LAST_CHECK, String(Date.now()), true);
      }

      this.initialized = true;
      ztoolkit.log('[VectorStore] Initialized successfully');
    } catch (error) {
      ztoolkit.log(`[VectorStore] Initialization failed: ${error}`, 'error');
      this.initPromise = null; // try again on the next call
      throw error;
    }
  }

  /**
   * Check database integrity and attempt repair if corrupted.
   * Returns true if database is healthy (or was successfully repaired in-place).
   * Returns false if database was recreated from scratch (tables need to be re-created).
   */
  private async checkAndRepairDatabase(): Promise<boolean> {
    try {
      // Quick integrity check on all tables
      const result = await this.db.valueQueryAsync(`PRAGMA integrity_check(1)`);
      if (result === 'ok') {
        ztoolkit.log('[VectorStore] Database integrity check passed');
        return true;
      }

      ztoolkit.log(`[VectorStore] Database integrity check FAILED: ${result}`, 'warn');

      // Step 1: Try REINDEX to fix index corruption (most common cause)
      try {
        ztoolkit.log('[VectorStore] Attempting repair via REINDEX...');
        await this.db.queryAsync(`REINDEX`);

        // Re-check after REINDEX
        const recheck = await this.db.valueQueryAsync(`PRAGMA integrity_check(1)`);
        if (recheck === 'ok') {
          ztoolkit.log('[VectorStore] Database repaired successfully via REINDEX');
          return true;
        }
        ztoolkit.log(`[VectorStore] REINDEX did not fix corruption: ${recheck}`, 'warn');
      } catch (reindexError) {
        ztoolkit.log(`[VectorStore] REINDEX failed: ${reindexError}`, 'warn');
      }

      // Step 2: Close corrupted db, backup and recreate
      ztoolkit.log('[VectorStore] Corruption cannot be repaired in-place, recreating database...');

      // Close current connection
      try {
        await this.db.closeDatabase();
      } catch (closeError) {
        ztoolkit.log(`[VectorStore] Error closing corrupted db: ${closeError}`, 'warn');
      }

      // Rename corrupted file as backup
      const backupPath = this.dbPath + '.corrupt.' + Date.now();
      try {
        await IOUtils.move(this.dbPath, backupPath);
        ztoolkit.log(`[VectorStore] Corrupted database backed up to: ${backupPath}`);
      } catch (moveError) {
        ztoolkit.log(`[VectorStore] Failed to backup corrupted db: ${moveError}`, 'warn');
        // Try to remove it directly
        try {
          await IOUtils.remove(this.dbPath);
        } catch (removeError) {
          ztoolkit.log(`[VectorStore] Failed to remove corrupted db: ${removeError}`, 'error');
          throw new Error(`Database is corrupted and cannot be removed: ${removeError}`);
        }
      }

      // Also remove WAL/SHM files if they exist
      for (const suffix of ['-wal', '-shm']) {
        try {
          await IOUtils.remove(this.dbPath + suffix);
        } catch (_) {
          // May not exist, ignore
        }
      }

      // Create fresh connection
      this.db = new Zotero.DBConnection(this.dbPath);
      ztoolkit.log('[VectorStore] Fresh database created after corruption recovery');

      // Notify user
      try {
        new ztoolkit.ProgressWindow("Zotero MCP Plugin", { closeOtherProgressWindows: false })
          .createLine({
            text: "检测到索引数据库损坏，已自动重建。旧文件已备份。\nCorrupted index database detected and rebuilt. Old file backed up.",
            type: "default",
          })
          .show();
      } catch (_) {
        // UI notification is non-critical
      }

      return false; // Tables need to be re-created
    } catch (error) {
      // integrity_check itself failed - likely severe corruption
      ztoolkit.log(`[VectorStore] Integrity check query failed: ${error}`, 'error');

      // Try the same backup-and-recreate approach
      try {
        try { await this.db.closeDatabase(); } catch (_) {}

        const backupPath = this.dbPath + '.corrupt.' + Date.now();
        try {
          await IOUtils.move(this.dbPath, backupPath);
          ztoolkit.log(`[VectorStore] Severely corrupted database backed up to: ${backupPath}`);
        } catch (_) {
          await IOUtils.remove(this.dbPath);
        }

        for (const suffix of ['-wal', '-shm']) {
          try { await IOUtils.remove(this.dbPath + suffix); } catch (_) {}
        }

        this.db = new Zotero.DBConnection(this.dbPath);
        ztoolkit.log('[VectorStore] Fresh database created after severe corruption');

        try {
          new ztoolkit.ProgressWindow("Zotero MCP Plugin", { closeOtherProgressWindows: false })
            .createLine({
              text: "检测到索引数据库严重损坏，已自动重建。旧文件已备份。\nSeverely corrupted index database detected and rebuilt. Old file backed up.",
              type: "default",
            })
            .show();
        } catch (_) {}

        return false;
      } catch (recreateError) {
        ztoolkit.log(`[VectorStore] Failed to recreate database after corruption: ${recreateError}`, 'error');
        throw recreateError;
      }
    }
  }

  private async createTables(): Promise<void> {
    // Embeddings table
    // Note: vector column retains NOT NULL for backward compatibility with older schemas.
    // Float32 vectors are stored in separate vectors_f32 table. This column holds empty
    // blob x'' after migration. New inserts also write x'' here.
    await this.db.queryAsync(`
      CREATE TABLE IF NOT EXISTS embeddings (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        item_key TEXT NOT NULL,
        chunk_id INTEGER NOT NULL,
        vector BLOB NOT NULL,
        language TEXT NOT NULL CHECK(language IN ('zh', 'en')),
        chunk_text TEXT,
        dimensions INTEGER NOT NULL,
        created_at INTEGER DEFAULT (strftime('%s', 'now')),
        UNIQUE(item_key, chunk_id)
      )
    `);

    // Index for faster lookups
    await this.db.queryAsync(`
      CREATE INDEX IF NOT EXISTS idx_embeddings_item_key
      ON embeddings(item_key)
    `);

    await this.db.queryAsync(`
      CREATE INDEX IF NOT EXISTS idx_embeddings_language
      ON embeddings(language)
    `);

    // Index status table - tracks indexing state and timestamps for change detection
    await this.db.queryAsync(`
      CREATE TABLE IF NOT EXISTS index_status (
        item_key TEXT PRIMARY KEY,
        indexed_at INTEGER NOT NULL,
        version INTEGER DEFAULT 1,
        chunk_count INTEGER NOT NULL,
        content_hash TEXT NOT NULL,
        item_modified TEXT,
        attachment_modified TEXT
      )
    `);

    // Migrate existing tables - add new columns if they don't exist
    try {
      await this.db.queryAsync(`ALTER TABLE index_status ADD COLUMN item_modified TEXT`);
    } catch (e) {
      // Column already exists, ignore
    }
    try {
      await this.db.queryAsync(`ALTER TABLE index_status ADD COLUMN attachment_modified TEXT`);
    } catch (e) {
      // Column already exists, ignore
    }

    // Migration: Add Int8 quantized vector columns for optimized search
    // vector_int8: Int8 quantized vector data (1 byte per dimension vs 4 bytes)
    // vector_scale: Scale factor for dequantization
    // vector_norm: Pre-computed L2 norm for fast cosine similarity
    try {
      await this.db.queryAsync(`ALTER TABLE embeddings ADD COLUMN vector_int8 BLOB`);
      ztoolkit.log('[VectorStore] Added vector_int8 column');
    } catch (e) {
      // Column already exists, ignore
    }
    try {
      await this.db.queryAsync(`ALTER TABLE embeddings ADD COLUMN vector_scale REAL`);
      ztoolkit.log('[VectorStore] Added vector_scale column');
    } catch (e) {
      // Column already exists, ignore
    }
    try {
      await this.db.queryAsync(`ALTER TABLE embeddings ADD COLUMN vector_norm REAL`);
      ztoolkit.log('[VectorStore] Added vector_norm column');
    } catch (e) {
      // Column already exists, ignore
    }

    // Content cache table - stores extracted PDF content to avoid re-extraction
    await this.db.queryAsync(`
      CREATE TABLE IF NOT EXISTS content_cache (
        item_key TEXT PRIMARY KEY,
        full_content TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        cached_at INTEGER DEFAULT (strftime('%s', 'now'))
      )
    `);

    // Float32 backup table - stores float32 vectors separately for space efficiency
    // With 3072-dim vectors: int8(4KB) + float32(12KB) = 16.8KB per row in one table
    // causes each row to occupy an entire 32KB SQLite page (47% waste).
    // Splitting allows: int8 rows (~4.5KB, 7/page) + float32 rows (~12KB, 2/page)
    await this.db.queryAsync(`
      CREATE TABLE IF NOT EXISTS vectors_f32 (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        item_key TEXT NOT NULL,
        chunk_id INTEGER NOT NULL,
        vector BLOB NOT NULL,
        UNIQUE(item_key, chunk_id)
      )
    `);

    await this.db.queryAsync(`
      CREATE INDEX IF NOT EXISTS idx_vectors_f32_item_key
      ON vectors_f32(item_key)
    `);

    // What the index as a whole was built with, e.g. the embedding model
    await this.db.queryAsync(`CREATE TABLE IF NOT EXISTS index_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);

    // Migration: move float32 vectors from embeddings to vectors_f32
    await this.migrateFloat32ToSeparateTable();

    ztoolkit.log('[VectorStore] Tables created/verified');
  }

  /**
   * Migrate float32 vectors from embeddings.vector to vectors_f32 table.
   * Idempotent: uses LENGTH(vector) > 0 to skip already-migrated rows
   * (migrated rows have empty blob x'', not real vector data).
   * Batch-based: 500 rows per transaction to limit memory and WAL usage.
   */
  private async migrateFloat32ToSeparateTable(): Promise<void> {
    // Check if there are any float32 vectors still in the embeddings table
    // LENGTH(vector) > 0 distinguishes real vectors from empty blob placeholder x''
    const remaining = await this.db.valueQueryAsync(
      `SELECT COUNT(*) FROM embeddings WHERE LENGTH(vector) > 0`
    );

    if (!remaining || remaining === 0) {
      return; // Nothing to migrate
    }

    ztoolkit.log(`[VectorStore] Migrating ${remaining} float32 vectors to vectors_f32 table...`);

    // Show progress notification
    try {
      new ztoolkit.ProgressWindow("Zotero MCP Plugin", { closeOtherProgressWindows: false })
        .createLine({
          text: `正在优化向量数据库结构，共 ${remaining} 条记录...\nOptimizing vector database structure, ${remaining} records...`,
          type: "default",
        })
        .show();
    } catch (_) {}

    // Use pure SQL to migrate blobs - avoids JS blob binding issues (NS_ERROR_UNEXPECTED)
    // INSERT OR IGNORE ensures idempotency for partial re-runs
    await this.db.queryAsync(`
      INSERT OR IGNORE INTO vectors_f32 (item_key, chunk_id, vector)
      SELECT item_key, chunk_id, vector FROM embeddings WHERE LENGTH(vector) > 0
    `);

    // Clear float32 data from embeddings (x'' satisfies NOT NULL constraint)
    await this.db.queryAsync(`
      UPDATE embeddings SET vector = x'' WHERE LENGTH(vector) > 0
    `);

    ztoolkit.log(`[VectorStore] Float32 migration completed: ${remaining} vectors moved to vectors_f32`);

    // VACUUM to reclaim freed space from cleared float32 blobs
    try {
      ztoolkit.log('[VectorStore] Running VACUUM after float32 migration...');
      await this.db.queryAsync(`VACUUM`);
      ztoolkit.log('[VectorStore] VACUUM completed');
    } catch (e) {
      ztoolkit.log(`[VectorStore] VACUUM failed (non-critical): ${e}`, 'warn');
    }
  }

  /**
   * Replace everything stored for an item: its vectors and its status row.
   * One transaction, so an interrupted update never leaves the item without
   * the vectors it had before.
   */
  async replaceItemVectors(itemKey: string, records: VectorRecord[], status: IndexRecord): Promise<void> {
    await this.ensureInitialized();

    await this.db.executeTransaction(async () => {
      await this.db.queryAsync(`DELETE FROM embeddings WHERE item_key = ?`, [itemKey]);
      await this.db.queryAsync(`DELETE FROM vectors_f32 WHERE item_key = ?`, [itemKey]);
      for (const record of records) {
        await this.insertVectorRow(record);
      }
      await this.updateIndexStatus(itemKey, records.length, status.contentHash, status.itemModified, status.attachmentModified);
    });

    ztoolkit.log(`[VectorStore] Stored ${records.length} vectors for item: ${itemKey}`);
  }

  /**
   * Write one vector. Float32 data goes to vectors_f32; the embeddings table
   * gets the Int8 version that search() scans.
   */
  private async insertVectorRow(record: VectorRecord): Promise<void> {
    const vectorBlob = this.float32ArrayToBuffer(record.vector);

    // Pre-compute Int8 quantized vector and norm for optimized search
    const quantized = this.quantizeWithNorm(record.vector);
    // Encode Int8 data as base64 string for reliable SQLite storage
    const int8Base64 = this.int8ArrayToBase64(quantized.int8Data);

    // Write int8 + metadata to embeddings (vector column = empty blob placeholder)
    await this.db.queryAsync(`INSERT OR REPLACE INTO embeddings (item_key, chunk_id, vector, language, chunk_text, dimensions, vector_int8, vector_scale, vector_norm) VALUES (?, ?, x'', ?, ?, ?, ?, ?, ?)`, [
      record.itemKey,
      record.chunkId,
      record.language,
      record.chunkText || '',
      record.vector.length,
      int8Base64,
      quantized.scale,
      quantized.norm
    ]);

    // Write float32 vector to separate table
    await this.db.queryAsync(`INSERT OR REPLACE INTO vectors_f32 (item_key, chunk_id, vector) VALUES (?, ?, ?)`, [
      record.itemKey,
      record.chunkId,
      vectorBlob
    ]);
  }

  /**
   * Search for similar vectors using optimized Int8 chunked streaming
   *
   * Optimization strategy:
   * 1. Large batch size (50,000) to reduce I/O from 53 queries to ~6
   * 2. Int8 quantized vectors for ~4x faster integer arithmetic
   * 3. Pre-computed norms eliminate per-vector norm calculation
   * 4. Chunked streaming: load chunk → compute → release → next chunk
   *
   * Memory usage: ~150MB peak (50k vectors × 2560 dims × 1 byte + overhead)
   * Expected speedup: 150s → ~25s for 273k vectors
   */
  async search(
    queryVector: Float32Array,
    options: {
      topK?: number;
      maxChunksPerItem?: number;
      language?: 'zh' | 'en' | 'all';
      itemKeys?: string[];
      minScore?: number;
      /** Leaves out the items it returns false for */
      accept?: (itemKey: string) => boolean;
    } = {}
  ): Promise<SearchResult[]> {
    await this.ensureInitialized();

    const { topK = 10, language = 'all', itemKeys, minScore = 0, accept } = options;
    const startTime = Date.now();

    ztoolkit.log(`[VectorStore] search() start: instanceId=${this.instanceId}, topK=${topK}, lang=${language}, minScore=${minScore}, queryDims=${queryVector.length}`);

    // Build query conditions
    // Vectors of different dimensions cannot be compared
    const conditions: string[] = ['dimensions = ?'];
    const params: any[] = [queryVector.length];

    if (language !== 'all') {
      conditions.push('language = ?');
      params.push(language);
    }

    if (itemKeys && itemKeys.length > 0) {
      const placeholders = itemKeys.map(() => '?').join(',');
      conditions.push(`item_key IN (${placeholders})`);
      params.push(...itemKeys);
    }

    // Optimized batch size: 50,000 vectors per chunk
    // Memory: 50k × 2560 dims × 1 byte = ~128MB for Int8 data
    const BATCH_SIZE = 50000;
    let offset = 0;
    let totalScanned = 0;
    let batchCount = 0;

    // Get total count first
    const whereClause = conditions.join(' AND ');
    const totalCount = await this.db.valueQueryAsync(`SELECT COUNT(*) FROM embeddings WHERE ${whereClause}`, params);
    ztoolkit.log(`[VectorStore] search() total vectors: ${totalCount}, batch size: ${BATCH_SIZE}`);

    if (!totalCount || totalCount === 0) {
      ztoolkit.log(`[VectorStore] search() no vectors found`);
      const storedDims = await this.getStoredDimensions();
      if (storedDims !== null && storedDims !== queryVector.length) {
        throw IndexMismatchError.forDimensions(storedDims, queryVector.length);
      }
      return [];
    }

    // Check if Int8 data is available (for backward compatibility)
    const hasInt8 = await this.db.valueQueryAsync(`SELECT COUNT(*) FROM embeddings WHERE vector_int8 IS NOT NULL AND ${whereClause}`, params);
    const useInt8 = hasInt8 > 0 && hasInt8 >= totalCount * 0.9; // Use Int8 if >90% have it

    ztoolkit.log(`[VectorStore] search() using ${useInt8 ? 'Int8 optimized' : 'Float32 fallback'} search (${hasInt8}/${totalCount} have Int8)`);

    // Pre-compute query vector data
    const queryQuantized = this.quantizeWithNorm(queryVector);
    const { normalized: normalizedQuery, norm: queryNorm } = this.prepareQueryVector(queryVector);

    if (queryNorm === 0) {
      ztoolkit.log(`[VectorStore] search() query vector has zero norm, returning empty results`);
      return [];
    }

    // Debug: log query vector info
    const querySample = queryVector.slice(0, 5);
    const queryInt8Sample = queryQuantized.int8Data.slice(0, 5);
    // Compute max abs safely (avoid spread operator stack overflow on large arrays)
    let queryMaxAbs = 0;
    for (let i = 0; i < queryVector.length; i++) {
      const abs = Math.abs(queryVector[i]);
      if (abs > queryMaxAbs) queryMaxAbs = abs;
    }
    ztoolkit.log(`[VectorStore] search() query: float32[0:5]=[${Array.from(querySample).map(v => v.toFixed(4))}], int8[0:5]=[${Array.from(queryInt8Sample)}], norm=${queryNorm.toFixed(4)}, scale=${queryMaxAbs > 0 ? (127 / queryMaxAbs).toFixed(4) : 'N/A'}`);


    const topResults: SearchResult[] = [];
    const accepted = new Map<string, boolean>();

    // Track debug info for first few vectors
    let debugSampleCount = 0;
    const MAX_DEBUG_SAMPLES = 3;
    // Track score statistics for debugging
    let scoreSum = 0;
    let scoreCount = 0;
    let scoreMax = -Infinity;
    let scoreMin = Infinity;
    let nanCount = 0;

    // Process in large batches (chunked streaming)
    while (offset < totalCount) {
      batchCount++;
      const batchStartTime = Date.now();
      const batchParams = [...params, BATCH_SIZE, offset];

      // Select appropriate columns based on availability
      // Float32 vectors are in vectors_f32 table — only load when needed (fallback path)
      const selectCols = useInt8
        ? 'item_key, chunk_id, vector_int8, vector_scale, vector_norm, language, chunk_text, dimensions'
        : 'item_key, chunk_id, language, chunk_text, dimensions';

      const rows = await this.db.queryAsync(`SELECT ${selectCols} FROM embeddings WHERE ${whereClause} LIMIT ? OFFSET ?`, batchParams);

      if (!rows || rows.length === 0) {
        ztoolkit.log(`[VectorStore] search() batch ${batchCount} returned no rows at offset ${offset}`);
        break;
      }

      const ioTime = Date.now() - batchStartTime;
      const computeStartTime = Date.now();

      // Process this batch
      for (const row of rows) {
        if (accept) {
          let keep = accepted.get(row.item_key);
          if (keep === undefined) {
            keep = accept(row.item_key);
            accepted.set(row.item_key, keep);
          }
          if (!keep) continue;
        }
        try {
          let score: number;

          // Check dimension match - query and stored must have same dimensions
          const queryDims = queryVector.length;
          const storedDims = row.dimensions;

          if (useInt8 && row.vector_int8 && row.vector_norm && queryDims === storedDims) {
            // Optimized Int8 path with pre-computed norm
            const storedInt8 = this.bufferToInt8Array(row.vector_int8, row.dimensions);

            // Verify decoded array length matches expected dimensions
            if (storedInt8.length !== queryQuantized.int8Data.length) {
              // Length mismatch - fall back to Float32 from vectors_f32 table
              const f32Row = await this.db.queryAsync(`SELECT vector FROM vectors_f32 WHERE item_key = ? AND chunk_id = ?`, [row.item_key, row.chunk_id]);
              if (f32Row && f32Row.length > 0) {
                const storedVector = this.bufferToFloat32Array(f32Row[0].vector, row.dimensions);
                score = this.cosineSimilarityWithNormalizedQuery(normalizedQuery, storedVector);
              } else {
                continue; // Skip this vector — no fallback available
              }
              if (debugSampleCount === 0) {
                ztoolkit.log(`[VectorStore] WARNING: Int8 length mismatch: query=${queryQuantized.int8Data.length}, stored=${storedInt8.length}, using Float32 fallback from vectors_f32`);
              }
            } else {
              score = this.cosineSimilarityInt8WithNorm(
                queryQuantized.int8Data,
                queryQuantized.norm,
                storedInt8,
                row.vector_norm
              );

              // Debug: log first few vectors to diagnose issues
              if (debugSampleCount < MAX_DEBUG_SAMPLES) {
                const sampleQuery = queryQuantized.int8Data.slice(0, 5);
                const sampleStored = storedInt8.slice(0, 5);
                // Check if stored Int8 is all zeros (corrupted)
                let nonZeroCount = 0;
                for (let j = 0; j < Math.min(100, storedInt8.length); j++) {
                  if (storedInt8[j] !== 0) nonZeroCount++;
                }

                // Also compute Float32 similarity for comparison (load from vectors_f32)
                let float32Score = NaN;
                let sampleFloat32: Float32Array = new Float32Array(0);
                const debugF32Row = await this.db.queryAsync(`SELECT vector FROM vectors_f32 WHERE item_key = ? AND chunk_id = ?`, [row.item_key, row.chunk_id]);
                if (debugF32Row && debugF32Row.length > 0) {
                  const storedFloat32 = this.bufferToFloat32Array(debugF32Row[0].vector, row.dimensions);
                  float32Score = this.cosineSimilarityWithNormalizedQuery(normalizedQuery, storedFloat32);
                  sampleFloat32 = storedFloat32.slice(0, 5);
                }

                ztoolkit.log(`[VectorStore] DEBUG sample ${debugSampleCount}:`);
                ztoolkit.log(`  Int8 score=${score.toFixed(4)}, Float32 score=${isNaN(float32Score) ? 'N/A' : float32Score.toFixed(4)}, diff=${isNaN(float32Score) ? 'N/A' : Math.abs(score - float32Score).toFixed(4)}`);
                ztoolkit.log(`  queryInt8[0:5]=[${Array.from(sampleQuery)}]`);
                ztoolkit.log(`  storedInt8[0:5]=[${Array.from(sampleStored)}], nonZero=${nonZeroCount}/100`);
                ztoolkit.log(`  storedFloat32[0:5]=[${Array.from(sampleFloat32).map(v => v.toFixed(4))}]`);
                ztoolkit.log(`  base64Len=${typeof row.vector_int8 === 'string' ? row.vector_int8.length : 'N/A'}, int8ArrayLen=${storedInt8.length}`);
                debugSampleCount++;
              }
            }
          } else {
            // Fallback to Float32 from vectors_f32 table (dimension mismatch or no Int8 data)
            if (queryDims !== storedDims) {
              ztoolkit.log(`[VectorStore] Dimension mismatch: query=${queryDims}, stored=${storedDims}, falling back to Float32`);
            }
            const f32Row = await this.db.queryAsync(`SELECT vector FROM vectors_f32 WHERE item_key = ? AND chunk_id = ?`, [row.item_key, row.chunk_id]);
            if (f32Row && f32Row.length > 0) {
              const storedVector = this.bufferToFloat32Array(f32Row[0].vector, row.dimensions);
              score = this.cosineSimilarityWithNormalizedQuery(normalizedQuery, storedVector);
            } else {
              continue; // Skip — no float32 vector available
            }
          }

          totalScanned++;

          // Track score statistics for debugging
          if (isNaN(score)) {
            nanCount++;
          } else {
            scoreSum += score;
            scoreCount++;
            if (score > scoreMax) scoreMax = score;
            if (score < scoreMin) scoreMin = score;
          }

          if (score >= minScore) {
            const result: SearchResult = {
              itemKey: row.item_key,
              chunkId: row.chunk_id,
              score,
              chunkText: row.chunk_text,
              language: row.language
            };

            offerChunk(topResults, result, topK, options.maxChunksPerItem);
          }
        } catch (e) {
          // Skip invalid vectors
        }
      }

      const computeTime = Date.now() - computeStartTime;
      offset += rows.length;

      ztoolkit.log(`[VectorStore] search() batch ${batchCount}: ${rows.length} vectors, IO=${ioTime}ms, compute=${computeTime}ms, progress=${offset}/${totalCount}`);
    }

    const searchTime = Date.now() - startTime;
    const topScores = topResults.slice(0, 5).map(r => r.score.toFixed(3)).join(', ');
    ztoolkit.log(`[VectorStore] search() completed in ${searchTime}ms: ${totalScanned} vectors in ${batchCount} batches, returning ${topResults.length}`);

    // Log score statistics for debugging
    if (scoreCount > 0) {
      const avgScore = scoreSum / scoreCount;
      ztoolkit.log(`[VectorStore] search() score stats: min=${scoreMin.toFixed(4)}, max=${scoreMax.toFixed(4)}, avg=${avgScore.toFixed(4)}, NaN=${nanCount}`);
    } else if (nanCount > 0) {
      ztoolkit.log(`[VectorStore] search() WARNING: All ${nanCount} scores were NaN! Check dimension mismatch or data corruption.`);
    }

    if (topResults.length > 0) {
      ztoolkit.log(`[VectorStore] search() top scores: [${topScores}]`);
    }

    return topResults;
  }

  /**
   * Bulk-load index_status change-detection fields for incremental build
   * selection (#100)
   */
  async getIndexStatusMap(): Promise<Map<string, IndexStatus>> {
    await this.ensureInitialized();

    // IMPORTANT: Single-line query to avoid Zotero queryAsync bug with multi-line SQL
    const rows = await this.db.queryAsync(`SELECT item_key, indexed_at, version, chunk_count, content_hash, item_modified, attachment_modified FROM index_status`);
    return new Map((rows || []).map((row: any) => [row.item_key, this.toIndexStatus(row)]));
  }

  /**
   * Every item key the database holds anything about
   */
  async getStoredItemKeys(): Promise<string[]> {
    await this.ensureInitialized();

    const rows = await this.db.queryAsync(`SELECT item_key FROM index_status UNION SELECT item_key FROM embeddings UNION SELECT item_key FROM content_cache`);
    return (rows || []).map((r: any) => r.item_key);
  }

  /**
   * Dimensions of the stored vectors, null for an empty index
   */
  async getStoredDimensions(): Promise<number | null> {
    await this.ensureInitialized();
    return (await this.db.valueQueryAsync(`SELECT dimensions FROM embeddings LIMIT 1`)) || null;
  }

  /**
   * The embedding model the index was built with, null if unknown
   */
  async getIndexModel(): Promise<string | null> {
    await this.ensureInitialized();
    return (await this.db.valueQueryAsync(`SELECT value FROM index_meta WHERE key = 'model'`)) || null;
  }

  async setIndexModel(model: string): Promise<void> {
    await this.ensureInitialized();
    await this.db.queryAsync(`INSERT OR REPLACE INTO index_meta (key, value) VALUES ('model', ?)`, [model]);
  }

  /**
   * Get item keys that were actually indexed (excludes 'failed:<type>'
   * markers) — for UI display
   */
  async getSuccessfullyIndexedItems(): Promise<Set<string>> {
    await this.ensureInitialized();

    // IMPORTANT: Single-line query to avoid Zotero queryAsync bug with multi-line SQL
    const rows = await this.db.queryAsync(`SELECT item_key FROM index_status WHERE content_hash NOT LIKE ?`, ['failed:%']);

    if (!rows || rows.length === 0) {
      return new Set();
    }

    return new Set(rows.map((r: any) => r.item_key));
  }

  /**
   * Get item keys previously marked as failed (content_hash = 'failed:<type>')
   */
  async getFailedItemKeys(): Promise<string[]> {
    await this.ensureInitialized();

    // IMPORTANT: Single-line query to avoid Zotero queryAsync bug with multi-line SQL
    const rows = await this.db.queryAsync(`SELECT item_key FROM index_status WHERE content_hash LIKE ?`, ['failed:%']);

    return rows && rows.length > 0 ? rows.map((r: any) => r.item_key) : [];
  }

  /**
   * Remove failure markers so the items become indexable again
   */
  async clearFailedMarkers(keys?: string[]): Promise<void> {
    await this.ensureInitialized();

    if (keys && keys.length > 0) {
      for (const key of keys) {
        await this.db.queryAsync(`DELETE FROM index_status WHERE item_key = ? AND content_hash LIKE ?`, [key, 'failed:%']);
      }
    } else {
      await this.db.queryAsync(`DELETE FROM index_status WHERE content_hash LIKE ?`, ['failed:%']);
    }
  }

  /**
   * Get index status for an item
   */
  async getIndexStatus(itemKey: string): Promise<IndexStatus | null> {
    await this.ensureInitialized();

    // IMPORTANT: Single-line query to avoid Zotero queryAsync bug with multi-line SQL
    const rows = await this.db.queryAsync(`SELECT item_key, indexed_at, version, chunk_count, content_hash, item_modified, attachment_modified FROM index_status WHERE item_key = ?`, [itemKey]);

    // Zotero's queryAsync returns undefined when no rows found
    if (!rows || rows.length === 0) return null;

    return this.toIndexStatus(rows[0]);
  }

  private toIndexStatus(row: any): IndexStatus {
    return {
      itemKey: row.item_key,
      indexedAt: Number(row.indexed_at) || 0,
      chunkCount: row.chunk_count,
      contentHash: row.content_hash,
      version: row.version,
      itemModified: row.item_modified,
      attachmentModified: row.attachment_modified
    };
  }

  async hasVectors(itemKey: string): Promise<boolean> {
    await this.ensureInitialized();
    return !!(await this.db.valueQueryAsync(`SELECT 1 FROM embeddings WHERE item_key = ? LIMIT 1`, [itemKey]));
  }

  /**
   * Mark an item as failed so that builds skip it until it changes or the
   * user retries it. Vectors from an earlier build stay searchable.
   */
  async markItemFailed(itemKey: string, status: IndexRecord): Promise<void> {
    await this.ensureInitialized();

    const chunkCount = await this.db.valueQueryAsync(`SELECT COUNT(*) FROM embeddings WHERE item_key = ?`, [itemKey]);
    await this.updateIndexStatus(itemKey, chunkCount || 0, status.contentHash, status.itemModified, status.attachmentModified);
  }

  /**
   * Record the attachment state of an item that needed no indexing
   */
  async updateAttachmentState(itemKey: string, attachmentModified: string): Promise<void> {
    await this.ensureInitialized();
    await this.db.queryAsync(`UPDATE index_status SET attachment_modified = ? WHERE item_key = ?`, [attachmentModified, itemKey]);
  }

  /**
   * Update index status for an item (with optional timestamps)
   */
  async updateIndexStatus(
    itemKey: string,
    chunkCount: number,
    contentHash: string,
    itemModified?: string,
    attachmentModified?: string
  ): Promise<void> {
    await this.ensureInitialized();

    await this.db.queryAsync(`
      INSERT OR REPLACE INTO index_status
      (item_key, indexed_at, version, chunk_count, content_hash, item_modified, attachment_modified)
      VALUES (?, strftime('%s', 'now'), ${INDEX_VERSION}, ?, ?, ?, ?)
    `, [itemKey, chunkCount, contentHash, itemModified || null, attachmentModified || null]);
  }

  // ============ Content Cache Methods ============

  /**
   * Get cached content for an item
   * Returns null if not cached or hash doesn't match
   */
  async getCachedContent(itemKey: string): Promise<{ content: string; hash: string } | null> {
    await this.ensureInitialized();

    // IMPORTANT: Single-line query to avoid Zotero queryAsync bug with multi-line SQL
    const rows = await this.db.queryAsync(`SELECT full_content, content_hash FROM content_cache WHERE item_key = ?`, [itemKey]);

    if (!rows || rows.length === 0) return null;

    return {
      content: rows[0].full_content,
      hash: rows[0].content_hash
    };
  }

  /**
   * Set cached content for an item
   */
  async setCachedContent(itemKey: string, content: string, contentHash: string): Promise<void> {
    await this.ensureInitialized();

    await this.db.queryAsync(`
      INSERT OR REPLACE INTO content_cache (item_key, full_content, content_hash, cached_at)
      VALUES (?, ?, ?, strftime('%s', 'now'))
    `, [itemKey, content, contentHash]);
  }

  /**
   * Get all cached content item keys with metadata
   */
  async listCachedContent(): Promise<Array<{
    itemKey: string;
    contentLength: number;
    hash: string;
    cachedAt: number;
  }>> {
    await this.ensureInitialized();

    // IMPORTANT: Single-line query to avoid Zotero queryAsync bug with multi-line SQL
    const rows = await this.db.queryAsync(`SELECT item_key, LENGTH(full_content) as content_length, content_hash, cached_at FROM content_cache ORDER BY cached_at DESC`);

    if (!rows || rows.length === 0) return [];

    return rows.map((row: any) => ({
      itemKey: row.item_key,
      contentLength: row.content_length,
      hash: row.content_hash,
      cachedAt: row.cached_at
    }));
  }

  /**
   * Full-text search within cached content
   * Returns the items whose content contains the search term, most matches
   * first, and how many there are in total
   */
  async searchCachedContent(
    searchTerm: string,
    options: { limit?: number; caseSensitive?: boolean } = {}
  ): Promise<{ total: number; results: CachedContentHit[] }> {
    await this.ensureInitialized();

    const { limit = 20, caseSensitive = false } = options;

    const pattern = buildSearchPattern(searchTerm, caseSensitive);
    // LIKE only narrows the candidates; `pattern` decides. Content indexed by
    // older versions has spaces and line breaks inside CJK phrases, so compare
    // CJK queries without any whitespace.
    const ignoreWhitespace = containsCjk(searchTerm);
    const term = ignoreWhitespace ? searchTerm.replace(/\s+/g, '') : searchTerm.trim();
    const words = ignoreWhitespace ? [term] : term.split(/\s+/);
    const column = ignoreWhitespace
      ? `REPLACE(REPLACE(full_content, ' ', ''), char(10), '')`
      : 'full_content';
    const condition = words.map(() => `${column} LIKE ? ESCAPE '\\'`).join(' AND ');
    const likeParams = words.map(word => `%${word.replace(/[\\%_]/g, '\\$&')}%`);

    // Every match has to be read, since the items with the most matches come
    // first. Pages keep the texts from filling the memory all at once.
    const PAGE_SIZE = 50;
    const results: CachedContentHit[] = [];
    let lastKey = '';
    for (;;) {
      // IMPORTANT: Single-line query to avoid Zotero queryAsync bug with multi-line SQL
      const rows = await this.db.queryAsync(`SELECT item_key, full_content FROM content_cache WHERE item_key > ? AND ${condition} ORDER BY item_key LIMIT ?`, [lastKey, ...likeParams, PAGE_SIZE]);
      if (!rows || rows.length === 0) break;

      for (const row of rows) {
        const content: string = row.full_content;
        const { count, matches } = findMatches(content, pattern, 100, 1);
        if (count === 0) continue;
        const { context, position, match } = matches[0];
        results.push({
          itemKey: row.item_key,
          snippet: `${position > 100 ? '...' : ''}${context}${position + match.length + 100 < content.length ? '...' : ''}`,
          matchCount: count
        });
      }
      if (rows.length < PAGE_SIZE) break;
      lastKey = rows[rows.length - 1].item_key;
    }

    results.sort((a, b) => b.matchCount - a.matchCount);
    return { total: results.length, results: results.slice(0, limit) };
  }

  /**
   * Get full cached content for an item (alias for getCachedContent for clarity)
   */
  async getFullContent(itemKey: string): Promise<string | null> {
    const cached = await this.getCachedContent(itemKey);
    return cached ? cached.content : null;
  }

  /**
   * Get full cached content for multiple items
   */
  async getFullContentBatch(itemKeys: string[]): Promise<Map<string, string>> {
    await this.ensureInitialized();

    const result = new Map<string, string>();
    if (itemKeys.length === 0) return result;

    const placeholders = itemKeys.map(() => '?').join(',');
    // IMPORTANT: Single-line query to avoid Zotero queryAsync bug with multi-line SQL
    const rows = await this.db.queryAsync(`SELECT item_key, full_content FROM content_cache WHERE item_key IN (${placeholders})`, itemKeys);

    if (!rows || rows.length === 0) return result;

    for (const row of rows) {
      result.set(row.item_key, row.full_content);
    }

    return result;
  }

  /**
   * Delete vectors for an item
   * @param itemKey The item key to delete
   * @param deleteContentCache If true, also delete content cache (use when item is permanently deleted)
   */
  async deleteItemVectors(itemKey: string, deleteContentCache: boolean = false): Promise<void> {
    await this.ensureInitialized();

    await this.db.executeTransaction(async () => {
      await this.db.queryAsync(
        `DELETE FROM embeddings WHERE item_key = ?`,
        [itemKey]
      );
      await this.db.queryAsync(
        `DELETE FROM vectors_f32 WHERE item_key = ?`,
        [itemKey]
      );
      await this.db.queryAsync(
        `DELETE FROM index_status WHERE item_key = ?`,
        [itemKey]
      );
      if (deleteContentCache) {
        await this.db.queryAsync(
          `DELETE FROM content_cache WHERE item_key = ?`,
          [itemKey]
        );
      }
    });

    const cacheMsg = deleteContentCache ? 'including content cache' : 'content cache preserved';
    ztoolkit.log(`[VectorStore] Deleted vectors for item: ${itemKey} (${cacheMsg})`);
  }

  /**
   * Clear all vectors and index status (preserves content cache)
   * Use this for re-indexing while keeping extracted content
   */
  async clear(): Promise<void> {
    await this.ensureInitialized();

    // Log which database we're clearing
    ztoolkit.log(`[VectorStore] clear() called on instanceId=${this.instanceId}, dbPath=${this.dbPath}`);

    // Get counts before deletion for logging
    const beforeEmbeddings = await this.db.valueQueryAsync(`SELECT COUNT(*) FROM embeddings`);
    const beforeIndex = await this.db.valueQueryAsync(`SELECT COUNT(*) FROM index_status`);
    ztoolkit.log(`[VectorStore] clear() starting: embeddings=${beforeEmbeddings}, index_status=${beforeIndex}`);

    // Execute DELETE statements directly (not in transaction to ensure immediate effect)
    await this.db.queryAsync(`DELETE FROM embeddings`);
    await this.db.queryAsync(`DELETE FROM vectors_f32`);
    await this.db.queryAsync(`DELETE FROM index_status`);

    // Verify deletion
    const afterEmbeddings = await this.db.valueQueryAsync(`SELECT COUNT(*) FROM embeddings`);
    const afterF32 = await this.db.valueQueryAsync(`SELECT COUNT(*) FROM vectors_f32`);
    const afterIndex = await this.db.valueQueryAsync(`SELECT COUNT(*) FROM index_status`);
    ztoolkit.log(`[VectorStore] clear() completed: embeddings=${afterEmbeddings}, vectors_f32=${afterF32}, index_status=${afterIndex}`);

    if (afterEmbeddings > 0 || afterF32 > 0 || afterIndex > 0) {
      ztoolkit.log(`[VectorStore] WARNING: clear() did not fully delete data! Retrying...`, 'warn');
      // Retry with explicit SQL
      await this.db.queryAsync(`DELETE FROM embeddings WHERE 1=1`);
      await this.db.queryAsync(`DELETE FROM vectors_f32 WHERE 1=1`);
      await this.db.queryAsync(`DELETE FROM index_status WHERE 1=1`);

      const finalEmbeddings = await this.db.valueQueryAsync(`SELECT COUNT(*) FROM embeddings`);
      const finalIndex = await this.db.valueQueryAsync(`SELECT COUNT(*) FROM index_status`);
      ztoolkit.log(`[VectorStore] clear() retry result: embeddings=${finalEmbeddings}, index_status=${finalIndex}`);
    }

    // Note: content_cache is preserved as full-text database

    // VACUUM to reclaim disk space (DELETE only marks pages as free)
    try {
      ztoolkit.log(`[VectorStore] Running VACUUM to reclaim disk space...`);
      await this.db.queryAsync(`VACUUM`);
      ztoolkit.log(`[VectorStore] VACUUM completed`);
    } catch (vacuumError) {
      ztoolkit.log(`[VectorStore] VACUUM failed (non-critical): ${vacuumError}`, 'warn');
    }
  }

  /**
   * Clear everything including content cache
   * Use this for complete reset
   */
  async clearAll(): Promise<void> {
    await this.ensureInitialized();

    // Get counts before deletion for logging
    const beforeEmbeddings = await this.db.valueQueryAsync(`SELECT COUNT(*) FROM embeddings`);
    const beforeIndex = await this.db.valueQueryAsync(`SELECT COUNT(*) FROM index_status`);
    const beforeCache = await this.db.valueQueryAsync(`SELECT COUNT(*) FROM content_cache`);
    ztoolkit.log(`[VectorStore] clearAll() starting: embeddings=${beforeEmbeddings}, index_status=${beforeIndex}, content_cache=${beforeCache}`);

    // Execute DELETE statements directly
    await this.db.queryAsync(`DELETE FROM embeddings`);
    await this.db.queryAsync(`DELETE FROM vectors_f32`);
    await this.db.queryAsync(`DELETE FROM index_status`);
    await this.db.queryAsync(`DELETE FROM content_cache`);

    // Verify deletion
    const afterEmbeddings = await this.db.valueQueryAsync(`SELECT COUNT(*) FROM embeddings`);
    const afterF32 = await this.db.valueQueryAsync(`SELECT COUNT(*) FROM vectors_f32`);
    const afterIndex = await this.db.valueQueryAsync(`SELECT COUNT(*) FROM index_status`);
    const afterCache = await this.db.valueQueryAsync(`SELECT COUNT(*) FROM content_cache`);
    ztoolkit.log(`[VectorStore] clearAll() completed: embeddings=${afterEmbeddings}, vectors_f32=${afterF32}, index_status=${afterIndex}, content_cache=${afterCache}`);

    // VACUUM to reclaim disk space (DELETE only marks pages as free)
    try {
      ztoolkit.log(`[VectorStore] Running VACUUM to reclaim disk space...`);
      await this.db.queryAsync(`VACUUM`);
      ztoolkit.log(`[VectorStore] VACUUM completed`);
    } catch (vacuumError) {
      ztoolkit.log(`[VectorStore] VACUUM failed (non-critical): ${vacuumError}`, 'warn');
    }
  }

  /**
   * Get statistics
   */
  async getStats(): Promise<VectorStoreStats> {
    await this.ensureInitialized();

    ztoolkit.log(`[VectorStore] getStats() called: instanceId=${this.instanceId}, dbPath=${this.dbPath}`);

    const total = await this.db.valueQueryAsync(
      `SELECT COUNT(*) FROM embeddings`
    );
    const items = await this.db.valueQueryAsync(
      `SELECT COUNT(DISTINCT item_key) FROM embeddings`
    );
    const zh = await this.db.valueQueryAsync(
      `SELECT COUNT(*) FROM embeddings WHERE language = 'zh'`
    );
    const en = await this.db.valueQueryAsync(
      `SELECT COUNT(*) FROM embeddings WHERE language = 'en'`
    );

    // Content cache stats
    const cachedItems = await this.db.valueQueryAsync(
      `SELECT COUNT(*) FROM content_cache`
    );
    const cachedSize = await this.db.valueQueryAsync(
      `SELECT COALESCE(SUM(LENGTH(full_content)), 0) FROM content_cache`
    );

    // Get stored dimensions (from first vector)
    let storedDimensions: number | undefined;
    const dimsRow = await this.db.queryAsync(`SELECT dimensions FROM embeddings LIMIT 1`);
    if (dimsRow && dimsRow.length > 0) {
      storedDimensions = dimsRow[0].dimensions;
    }

    // Int8 migration status
    const int8Count = await this.db.valueQueryAsync(
      `SELECT COUNT(*) FROM embeddings WHERE vector_int8 IS NOT NULL`
    );
    const int8MigrationStatus = total > 0 ? {
      migrated: int8Count || 0,
      total: total || 0,
      percent: Math.round(((int8Count || 0) / total) * 100)
    } : undefined;

    // Float32 table migration status
    const f32Count = await this.db.valueQueryAsync(
      `SELECT COUNT(*) FROM vectors_f32`
    );
    const f32Unmigrated = await this.db.valueQueryAsync(
      `SELECT COUNT(*) FROM embeddings WHERE LENGTH(vector) > 0`
    );
    if (f32Unmigrated > 0) {
      ztoolkit.log(`[VectorStore] Stats: ${f32Unmigrated} vectors still in embeddings.vector (not yet migrated to vectors_f32)`, 'warn');
    }

    // Get database file size
    let dbSizeBytes: number | undefined;
    try {
      const file = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
      file.initWithPath(this.dbPath);
      if (file.exists()) {
        dbSizeBytes = file.fileSize;
      }
    } catch (e) {
      // Ignore file size errors
    }

    // index_status table count (may differ from embeddings DISTINCT count)
    const indexStatusCount = await this.db.valueQueryAsync(
      `SELECT COUNT(*) FROM index_status`
    );
    if (indexStatusCount !== items) {
      ztoolkit.log(`[VectorStore] Stats mismatch: index_status=${indexStatusCount}, embeddings(DISTINCT item_key)=${items}. Some items may have index_status but no embeddings.`, 'warn');
    }

    return {
      totalVectors: total || 0,
      totalItems: items || 0,
      zhVectors: zh || 0,
      enVectors: en || 0,
      cachedContentItems: cachedItems || 0,
      cachedContentSizeBytes: cachedSize || 0,
      storedDimensions,
      int8MigrationStatus,
      dbSizeBytes,
      dbPath: this.dbPath
    };
  }

  /**
   * Get vectors for a specific item (for find_similar).
   * Reads float32 vectors from vectors_f32 table.
   */
  async getItemVectors(itemKey: string): Promise<Array<{
    chunkId: number;
    vector: Float32Array;
    language: string;
  }>> {
    await this.ensureInitialized();

    // Get dimensions and language from embeddings table
    const metaRows = await this.db.queryAsync(`SELECT chunk_id, language, dimensions FROM embeddings WHERE item_key = ? ORDER BY chunk_id`, [itemKey]);

    if (!metaRows || metaRows.length === 0) {
      return [];
    }

    // Get float32 vectors from vectors_f32 table
    const vecRows = await this.db.queryAsync(`SELECT chunk_id, vector FROM vectors_f32 WHERE item_key = ? ORDER BY chunk_id`, [itemKey]);

    // Build a map of chunk_id -> vector blob for fast lookup
    const vecMap = new Map<number, any>();
    if (vecRows && vecRows.length > 0) {
      for (const vr of vecRows) {
        vecMap.set(vr.chunk_id, vr.vector);
      }
    }

    const results: Array<{ chunkId: number; vector: Float32Array; language: string }> = [];
    for (const row of metaRows) {
      const vecBlob = vecMap.get(row.chunk_id);
      if (vecBlob) {
        results.push({
          chunkId: row.chunk_id,
          vector: this.bufferToFloat32Array(vecBlob, row.dimensions),
          language: row.language
        });
      }
    }

    return results;
  }

  /**
   * Get chunk texts for items (without vectors, for filling keyword search results)
   */
  async getItemChunks(itemKeys: string[]): Promise<Map<string, Array<{
    chunkId: number;
    text: string;
    language: string;
  }>>> {
    await this.ensureInitialized();

    const result = new Map<string, Array<{ chunkId: number; text: string; language: string }>>();

    if (itemKeys.length === 0) return result;

    const placeholders = itemKeys.map(() => '?').join(',');
    // IMPORTANT: Single-line query to avoid Zotero queryAsync bug with multi-line SQL
    const rows = await this.db.queryAsync(`SELECT item_key, chunk_id, chunk_text, language FROM embeddings WHERE item_key IN (${placeholders}) ORDER BY item_key, chunk_id`, itemKeys);

    if (!rows || rows.length === 0) {
      return result;
    }

    for (const row of rows) {
      const chunks = result.get(row.item_key) || [];
      chunks.push({
        chunkId: row.chunk_id,
        text: row.chunk_text || '',
        language: row.language
      });
      result.set(row.item_key, chunks);
    }

    return result;
  }

  // ============ Utility Methods ============

  private async ensureInitialized(): Promise<void> {
    if (!this.initialized) {
      await this.initialize();
    }
  }

  /**
   * Convert Float32Array to buffer for storage
   */
  private float32ArrayToBuffer(arr: Float32Array): Uint8Array {
    return new Uint8Array(arr.buffer.slice(
      arr.byteOffset,
      arr.byteOffset + arr.byteLength
    ));
  }

  /**
   * Convert Int8Array to base64 string for reliable SQLite storage
   */
  private int8ArrayToBase64(arr: Int8Array): string {
    // Convert signed Int8 to unsigned bytes, then to base64
    const uint8 = new Uint8Array(arr.length);
    for (let i = 0; i < arr.length; i++) {
      uint8[i] = arr[i] & 0xFF;
    }
    // Use btoa with binary string
    let binary = '';
    for (let i = 0; i < uint8.length; i++) {
      binary += String.fromCharCode(uint8[i]);
    }
    return btoa(binary);
  }

  /**
   * Convert base64 string back to Int8Array
   */
  private base64ToInt8Array(base64: string, dimensions: number): Int8Array {
    const binary = atob(base64);
    const int8 = new Int8Array(dimensions);
    for (let i = 0; i < dimensions && i < binary.length; i++) {
      // Convert unsigned byte back to signed Int8
      const unsigned = binary.charCodeAt(i);
      int8[i] = unsigned > 127 ? unsigned - 256 : unsigned;
    }
    return int8;
  }

  /**
   * Convert buffer or base64 string to Int8Array
   */
  private bufferToInt8Array(buffer: any, dimensions: number): Int8Array {
    // Handle base64 string format (new storage format)
    if (typeof buffer === 'string') {
      return this.base64ToInt8Array(buffer, dimensions);
    }

    // Handle binary blob formats (legacy)
    let uint8Array: Uint8Array;

    if (buffer instanceof Uint8Array) {
      uint8Array = buffer;
    } else if (buffer instanceof ArrayBuffer) {
      uint8Array = new Uint8Array(buffer);
    } else if (typeof buffer === 'object' && buffer.buffer) {
      uint8Array = new Uint8Array(buffer.buffer);
    } else {
      uint8Array = new Uint8Array(buffer);
    }

    // Create Int8Array view
    return new Int8Array(uint8Array.buffer, uint8Array.byteOffset, dimensions);
  }

  /**
   * Convert buffer back to Float32Array
   */
  private bufferToFloat32Array(buffer: any, dimensions: number): Float32Array {
    // Handle different buffer formats from SQLite
    let uint8Array: Uint8Array;

    if (buffer instanceof Uint8Array) {
      uint8Array = buffer;
    } else if (buffer instanceof ArrayBuffer) {
      uint8Array = new Uint8Array(buffer);
    } else if (typeof buffer === 'object' && buffer.buffer) {
      uint8Array = new Uint8Array(buffer.buffer);
    } else {
      // Try to convert from array-like object
      uint8Array = new Uint8Array(buffer);
    }

    // Create properly aligned Float32Array
    const alignedBuffer = new ArrayBuffer(dimensions * 4);
    const alignedView = new Uint8Array(alignedBuffer);
    alignedView.set(uint8Array.slice(0, dimensions * 4));

    return new Float32Array(alignedBuffer);
  }

  // ============ Int8 Quantization Methods ============

  /**
   * Quantize Float32Array to Int8Array with scale factor
   * Uses symmetric quantization: int8_val = round(float_val * scale)
   * Scale is chosen so that max(|float_val|) maps to 127
   * @returns { quantized: Int8Array, scale: number }
   */
  private quantizeToInt8(vector: Float32Array): { quantized: Int8Array; scale: number } {
    const len = vector.length;

    // Find max absolute value for scaling
    let maxAbs = 0;
    for (let i = 0; i < len; i++) {
      const abs = Math.abs(vector[i]);
      if (abs > maxAbs) maxAbs = abs;
    }

    // Compute scale factor (avoid division by zero)
    const scale = maxAbs > 0 ? 127 / maxAbs : 1;

    // Quantize
    const quantized = new Int8Array(len);
    for (let i = 0; i < len; i++) {
      quantized[i] = Math.round(vector[i] * scale);
    }

    return { quantized, scale };
  }

  /**
   * Quantize vector to Int8 with pre-computed L2 norm for optimized search
   * This is used during indexing to pre-compute everything needed for fast similarity
   */
  private quantizeWithNorm(vector: Float32Array): QuantizedVector {
    const len = vector.length;

    // Compute L2 norm
    let normSq = 0;
    let maxAbs = 0;
    for (let i = 0; i < len; i++) {
      normSq += vector[i] * vector[i];
      const abs = Math.abs(vector[i]);
      if (abs > maxAbs) maxAbs = abs;
    }
    const norm = Math.sqrt(normSq);

    // Compute scale factor for Int8 quantization
    const scale = maxAbs > 0 ? 127 / maxAbs : 1;

    // Quantize
    const int8Data = new Int8Array(len);
    for (let i = 0; i < len; i++) {
      int8Data[i] = Math.round(vector[i] * scale);
    }

    return { int8Data, scale, norm };
  }

  /**
   * Dequantize Int8Array back to Float32Array
   */
  private dequantizeFromInt8(quantized: Int8Array, scale: number): Float32Array {
    const len = quantized.length;
    const vector = new Float32Array(len);

    for (let i = 0; i < len; i++) {
      vector[i] = quantized[i] / scale;
    }

    return vector;
  }

  /**
   * Fast cosine similarity using Int8 quantized vectors
   * Uses integer arithmetic for dot product, then converts to float for final result
   * ~4x faster than float comparison with ~99% accuracy
   * Note: Scale factors are not used in cosine similarity as they cancel out
   */
  private cosineSimilarityInt8(
    queryInt8: Int8Array,
    _queryScale: number,
    storedInt8: Int8Array,
    _storedScale: number
  ): number {
    const len = queryInt8.length;
    let dotProduct = 0;
    let normA = 0;
    let normB = 0;

    // Loop unrolling for integer arithmetic
    const unrollEnd = len - (len % 8);
    let i = 0;

    for (; i < unrollEnd; i += 8) {
      const a0 = queryInt8[i], a1 = queryInt8[i+1], a2 = queryInt8[i+2], a3 = queryInt8[i+3];
      const a4 = queryInt8[i+4], a5 = queryInt8[i+5], a6 = queryInt8[i+6], a7 = queryInt8[i+7];
      const b0 = storedInt8[i], b1 = storedInt8[i+1], b2 = storedInt8[i+2], b3 = storedInt8[i+3];
      const b4 = storedInt8[i+4], b5 = storedInt8[i+5], b6 = storedInt8[i+6], b7 = storedInt8[i+7];

      dotProduct += a0*b0 + a1*b1 + a2*b2 + a3*b3 + a4*b4 + a5*b5 + a6*b6 + a7*b7;
      normA += a0*a0 + a1*a1 + a2*a2 + a3*a3 + a4*a4 + a5*a5 + a6*a6 + a7*a7;
      normB += b0*b0 + b1*b1 + b2*b2 + b3*b3 + b4*b4 + b5*b5 + b6*b6 + b7*b7;
    }

    // Handle remaining elements
    for (; i < len; i++) {
      dotProduct += queryInt8[i] * storedInt8[i];
      normA += queryInt8[i] * queryInt8[i];
      normB += storedInt8[i] * storedInt8[i];
    }

    // Convert to float and compute final similarity
    // The scale factors cancel out in cosine similarity
    const magnitude = Math.sqrt(normA * normB);
    return magnitude === 0 ? 0 : dotProduct / magnitude;
  }

  /**
   * Optimized Int8 cosine similarity - single pass computation
   *
   * Cosine similarity is scale-invariant: cos(a,b) = cos(k*a, m*b) for any k,m > 0
   * Therefore Int8 quantized cosine ≈ Float32 cosine with ~99% accuracy.
   *
   * This version computes dot product and norms in a single pass with loop unrolling
   * for maximum performance.
   */
  private cosineSimilarityInt8WithNorm(
    queryInt8: Int8Array,
    _queryNorm: number,  // Not used - we compute Int8 norm directly
    storedInt8: Int8Array,
    _storedNorm: number  // Not used - we compute Int8 norm directly
  ): number {
    const len = queryInt8.length;
    let dotProduct = 0;
    let normA = 0;
    let normB = 0;

    // Single pass: compute dot product and both norms together with loop unrolling
    const unrollEnd = len - (len % 8);
    let i = 0;

    for (; i < unrollEnd; i += 8) {
      const a0 = queryInt8[i], a1 = queryInt8[i+1], a2 = queryInt8[i+2], a3 = queryInt8[i+3];
      const a4 = queryInt8[i+4], a5 = queryInt8[i+5], a6 = queryInt8[i+6], a7 = queryInt8[i+7];
      const b0 = storedInt8[i], b1 = storedInt8[i+1], b2 = storedInt8[i+2], b3 = storedInt8[i+3];
      const b4 = storedInt8[i+4], b5 = storedInt8[i+5], b6 = storedInt8[i+6], b7 = storedInt8[i+7];

      dotProduct += a0*b0 + a1*b1 + a2*b2 + a3*b3 + a4*b4 + a5*b5 + a6*b6 + a7*b7;
      normA += a0*a0 + a1*a1 + a2*a2 + a3*a3 + a4*a4 + a5*a5 + a6*a6 + a7*a7;
      normB += b0*b0 + b1*b1 + b2*b2 + b3*b3 + b4*b4 + b5*b5 + b6*b6 + b7*b7;
    }

    // Handle remaining elements
    for (; i < len; i++) {
      const a = queryInt8[i];
      const b = storedInt8[i];
      dotProduct += a * b;
      normA += a * a;
      normB += b * b;
    }

    const magnitude = Math.sqrt(normA * normB);
    return magnitude === 0 ? 0 : dotProduct / magnitude;
  }

  /**
   * Convert Float32Array to Int8Array buffer for storage (with scale prepended)
   * Format: [scale as Float32 (4 bytes)] + [Int8 values (n bytes)]
   */
  private float32ArrayToInt8Buffer(arr: Float32Array): Uint8Array {
    const { quantized, scale } = this.quantizeToInt8(arr);

    // Create buffer: 4 bytes for scale + n bytes for Int8 values
    const buffer = new Uint8Array(4 + quantized.length);

    // Write scale as Float32 at the beginning
    const scaleView = new DataView(buffer.buffer);
    scaleView.setFloat32(0, scale, true); // little-endian

    // Copy Int8 values
    buffer.set(new Uint8Array(quantized.buffer), 4);

    return buffer;
  }

  /**
   * Convert Int8 buffer back to Float32Array
   */
  private int8BufferToFloat32Array(buffer: Uint8Array, dimensions: number): Float32Array {
    // Read scale from first 4 bytes
    const scaleView = new DataView(buffer.buffer, buffer.byteOffset, 4);
    const scale = scaleView.getFloat32(0, true);

    // Read Int8 values
    const quantized = new Int8Array(buffer.buffer, buffer.byteOffset + 4, dimensions);

    return this.dequantizeFromInt8(quantized, scale);
  }

  /**
   * Calculate cosine similarity between two vectors
   * Optimized version with loop unrolling for better performance
   */
  private cosineSimilarity(a: Float32Array, b: Float32Array): number {
    const len = a.length;
    if (len !== b.length) {
      throw new Error(`Vector dimension mismatch: ${len} vs ${b.length}`);
    }

    let dotProduct = 0;
    let normA = 0;
    let normB = 0;

    // Loop unrolling: process 8 elements at a time for better CPU pipelining
    const unrollEnd = len - (len % 8);
    let i = 0;

    for (; i < unrollEnd; i += 8) {
      const a0 = a[i], a1 = a[i+1], a2 = a[i+2], a3 = a[i+3];
      const a4 = a[i+4], a5 = a[i+5], a6 = a[i+6], a7 = a[i+7];
      const b0 = b[i], b1 = b[i+1], b2 = b[i+2], b3 = b[i+3];
      const b4 = b[i+4], b5 = b[i+5], b6 = b[i+6], b7 = b[i+7];

      dotProduct += a0*b0 + a1*b1 + a2*b2 + a3*b3 + a4*b4 + a5*b5 + a6*b6 + a7*b7;
      normA += a0*a0 + a1*a1 + a2*a2 + a3*a3 + a4*a4 + a5*a5 + a6*a6 + a7*a7;
      normB += b0*b0 + b1*b1 + b2*b2 + b3*b3 + b4*b4 + b5*b5 + b6*b6 + b7*b7;
    }

    // Handle remaining elements
    for (; i < len; i++) {
      dotProduct += a[i] * b[i];
      normA += a[i] * a[i];
      normB += b[i] * b[i];
    }

    const magnitude = Math.sqrt(normA * normB);
    return magnitude === 0 ? 0 : dotProduct / magnitude;
  }

  /**
   * Cosine similarity with pre-normalized query vector
   * Only computes norm for the stored vector, saving ~33% computation
   * @param normalizedQuery - Pre-normalized query vector (norm = 1)
   * @param storedVector - Stored vector (may not be normalized)
   */
  private cosineSimilarityWithNormalizedQuery(normalizedQuery: Float32Array, storedVector: Float32Array): number {
    const len = normalizedQuery.length;
    let dotProduct = 0;
    let normB = 0;

    // Loop unrolling: process 8 elements at a time
    const unrollEnd = len - (len % 8);
    let i = 0;

    for (; i < unrollEnd; i += 8) {
      const a0 = normalizedQuery[i], a1 = normalizedQuery[i+1], a2 = normalizedQuery[i+2], a3 = normalizedQuery[i+3];
      const a4 = normalizedQuery[i+4], a5 = normalizedQuery[i+5], a6 = normalizedQuery[i+6], a7 = normalizedQuery[i+7];
      const b0 = storedVector[i], b1 = storedVector[i+1], b2 = storedVector[i+2], b3 = storedVector[i+3];
      const b4 = storedVector[i+4], b5 = storedVector[i+5], b6 = storedVector[i+6], b7 = storedVector[i+7];

      dotProduct += a0*b0 + a1*b1 + a2*b2 + a3*b3 + a4*b4 + a5*b5 + a6*b6 + a7*b7;
      normB += b0*b0 + b1*b1 + b2*b2 + b3*b3 + b4*b4 + b5*b5 + b6*b6 + b7*b7;
    }

    // Handle remaining elements
    for (; i < len; i++) {
      dotProduct += normalizedQuery[i] * storedVector[i];
      normB += storedVector[i] * storedVector[i];
    }

    const magnitude = Math.sqrt(normB);
    return magnitude === 0 ? 0 : dotProduct / magnitude;
  }

  /**
   * Pre-compute query vector norm for batch comparisons
   * Returns: { normalizedQuery, queryNorm }
   */
  private prepareQueryVector(queryVector: Float32Array): { normalized: Float32Array; norm: number } {
    const len = queryVector.length;
    let normSq = 0;

    for (let i = 0; i < len; i++) {
      normSq += queryVector[i] * queryVector[i];
    }

    const norm = Math.sqrt(normSq);
    if (norm === 0) {
      return { normalized: queryVector, norm: 0 };
    }

    // Normalize the query vector
    const normalized = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      normalized[i] = queryVector[i] / norm;
    }

    return { normalized, norm };
  }

  /**
   * Migrate existing vectors to Int8 format
   * Call this to enable optimized search on existing indexed data
   * @returns Number of vectors migrated
   */
  async migrateToInt8(onProgress?: (processed: number, total: number) => void): Promise<number> {
    await this.ensureInitialized();

    // Count vectors needing migration
    const totalCount = await this.db.valueQueryAsync(`SELECT COUNT(*) FROM embeddings WHERE vector_int8 IS NULL`);

    if (!totalCount || totalCount === 0) {
      ztoolkit.log('[VectorStore] No vectors need Int8 migration');
      return 0;
    }

    ztoolkit.log(`[VectorStore] Migrating ${totalCount} vectors to Int8 format...`);

    // Self-test: verify base64 encoding/decoding works correctly
    const testVector = new Float32Array([0.1, -0.5, 0.9, -0.1, 0.0, 0.123, -0.999, 0.5]);
    const testQuantized = this.quantizeWithNorm(testVector);
    const testBase64 = this.int8ArrayToBase64(testQuantized.int8Data);
    const testDecoded = this.base64ToInt8Array(testBase64, testVector.length);
    let testMatch = true;
    for (let i = 0; i < testVector.length; i++) {
      if (testQuantized.int8Data[i] !== testDecoded[i]) {
        testMatch = false;
        ztoolkit.log(`[VectorStore] SELF-TEST FAILED at index ${i}: original=${testQuantized.int8Data[i]}, decoded=${testDecoded[i]}`);
      }
    }
    ztoolkit.log(`[VectorStore] Base64 self-test: ${testMatch ? 'PASSED' : 'FAILED'}`);
    ztoolkit.log(`[VectorStore] Test data: original=[${Array.from(testQuantized.int8Data)}], decoded=[${Array.from(testDecoded)}], base64Len=${testBase64.length}`);

    const BATCH_SIZE = 100; // Smaller batch size for migration
    let processed = 0;
    let migrated = 0;

    while (processed < totalCount) {
      // Fetch batch of embeddings without Int8 data
      const rows = await this.db.queryAsync(`SELECT e.id, e.item_key, e.chunk_id, e.dimensions FROM embeddings e WHERE e.vector_int8 IS NULL LIMIT ?`, [BATCH_SIZE]);

      if (!rows || rows.length === 0) break;

      // Process each vector individually (not in transaction to avoid blob serialization issues)
      for (const row of rows) {
        try {
          // Read float32 vector from vectors_f32 table
          const f32Row = await this.db.queryAsync(`SELECT vector FROM vectors_f32 WHERE item_key = ? AND chunk_id = ?`, [row.item_key, row.chunk_id]);

          if (!f32Row || f32Row.length === 0) {
            ztoolkit.log(`[VectorStore] No float32 vector found for item_key=${row.item_key}, chunk_id=${row.chunk_id}, skipping`, 'warn');
            processed++;
            continue;
          }

          const vector = this.bufferToFloat32Array(f32Row[0].vector, row.dimensions);
          const quantized = this.quantizeWithNorm(vector);

          // Encode Int8 data as base64 string for reliable SQLite storage
          // Zotero's SQLite binding serializes Uint8Array as JSON object which fails
          const int8Base64 = this.int8ArrayToBase64(quantized.int8Data);

          // Log first 3 vectors being migrated
          if (migrated < 3) {
            const sampleFloat32 = vector.slice(0, 5);
            const sampleInt8 = quantized.int8Data.slice(0, 5);
            ztoolkit.log(`[VectorStore] Migration sample ${migrated}: id=${row.id}, dims=${row.dimensions}`);
            ztoolkit.log(`  Float32[0:5]=[${Array.from(sampleFloat32).map(v => v.toFixed(4))}]`);
            ztoolkit.log(`  Int8[0:5]=[${Array.from(sampleInt8)}], scale=${quantized.scale.toFixed(4)}, norm=${quantized.norm.toFixed(4)}`);
            ztoolkit.log(`  base64Len=${int8Base64.length}, expected=${Math.ceil(row.dimensions * 4 / 3)}`);
          }

          await this.db.queryAsync(`UPDATE embeddings SET vector_int8 = ?, vector_scale = ?, vector_norm = ? WHERE id = ?`, [
            int8Base64,
            quantized.scale,
            quantized.norm,
            row.id
          ]);

          migrated++;
        } catch (e) {
          ztoolkit.log(`[VectorStore] Failed to migrate vector id=${row.id}: ${e}`, 'warn');
        }
        processed++;
      }

      onProgress?.(processed, totalCount);

      if (migrated % 5000 === 0 && migrated > 0) {
        ztoolkit.log(`[VectorStore] Migration progress: ${migrated}/${totalCount} migrated`);
      }

      // Small delay to prevent blocking
      await new Promise(resolve => setTimeout(resolve, 10));
    }

    ztoolkit.log(`[VectorStore] Migration completed: ${migrated} vectors converted to Int8`);

    // Verification: read back a few vectors and verify the Int8 data
    ztoolkit.log(`[VectorStore] Verifying migrated data...`);
    const verifyRows = await this.db.queryAsync(`SELECT e.id, e.item_key, e.chunk_id, e.vector_int8, e.dimensions, e.vector_scale, e.vector_norm FROM embeddings e WHERE e.vector_int8 IS NOT NULL LIMIT 3`);
    if (verifyRows && verifyRows.length > 0) {
      for (let i = 0; i < verifyRows.length; i++) {
        const vRow = verifyRows[i];
        const storedInt8 = this.bufferToInt8Array(vRow.vector_int8, vRow.dimensions);

        // Load original float32 from vectors_f32 for comparison
        const origF32Row = await this.db.queryAsync(`SELECT vector FROM vectors_f32 WHERE item_key = ? AND chunk_id = ?`, [vRow.item_key, vRow.chunk_id]);
        if (origF32Row && origF32Row.length > 0) {
          const originalVector = this.bufferToFloat32Array(origF32Row[0].vector, vRow.dimensions);
          const reQuantized = this.quantizeWithNorm(originalVector);

          // Check if stored Int8 matches re-quantized Int8
          let matchCount = 0;
          for (let j = 0; j < vRow.dimensions; j++) {
            if (storedInt8[j] === reQuantized.int8Data[j]) matchCount++;
          }

          ztoolkit.log(`[VectorStore] Verify ${i}: id=${vRow.id}, dims=${vRow.dimensions}`);
          ztoolkit.log(`  Stored Int8[0:5]=[${Array.from(storedInt8.slice(0, 5))}]`);
          ztoolkit.log(`  Expected Int8[0:5]=[${Array.from(reQuantized.int8Data.slice(0, 5))}]`);
          ztoolkit.log(`  Match: ${matchCount}/${vRow.dimensions} (${(matchCount / vRow.dimensions * 100).toFixed(1)}%)`);
        }
      }
    }

    return migrated;
  }

  /**
   * Check if Int8 migration is needed
   */
  async needsInt8Migration(): Promise<{ needed: boolean; count: number; total: number }> {
    await this.ensureInitialized();

    const total = await this.db.valueQueryAsync(`SELECT COUNT(*) FROM embeddings`) || 0;
    const withInt8 = await this.db.valueQueryAsync(`SELECT COUNT(*) FROM embeddings WHERE vector_int8 IS NOT NULL`) || 0;
    const needsMigration = total - withInt8;

    return {
      needed: needsMigration > 0,
      count: needsMigration,
      total
    };
  }

  /**
   * Close database connection
   * This method releases references synchronously and closes DB asynchronously
   * to ensure shutdown doesn't hang on pending async operations.
   */
  close(): void {
    const db = this.db;

    // Release references synchronously to prevent memory leaks
    this.db = null;
    this.initialized = false;
    this.initPromise = null;
    // Close database asynchronously (fire and forget)
    if (db) {
      try {
        db.closeDatabase().then(() => {
          ztoolkit.log('[VectorStore] Database closed successfully');
        }).catch((e: any) => {
          ztoolkit.log(`[VectorStore] Error closing database: ${e}`, 'warn');
        });
      } catch (e) {
        ztoolkit.log(`[VectorStore] Error initiating database close: ${e}`, 'warn');
      }
    }

    ztoolkit.log('[VectorStore] Database references released');
  }
}

// Singleton instance
let vectorStoreInstance: VectorStore | null = null;

export function getVectorStore(): VectorStore {
  if (!vectorStoreInstance) {
    ztoolkit.log(`[VectorStore] getVectorStore() creating new singleton instance`);
    vectorStoreInstance = new VectorStore();
  } else {
    ztoolkit.log(`[VectorStore] getVectorStore() returning existing instance, instanceId=${(vectorStoreInstance as any).instanceId}`);
  }
  return vectorStoreInstance;
}

/**
 * Reset the singleton instance (for shutdown cleanup)
 */
export function resetVectorStore(): void {
  if (vectorStoreInstance) {
    vectorStoreInstance.close();
    vectorStoreInstance = null;
  }
  ztoolkit.log('[VectorStore] Singleton instance reset');
}
