/**
 * Per-attachment OCR result cache (#136).
 *
 * Keyed by attachment key + file size/mtime + attachment dateModified +
 * provider settings, so a replaced or re-saved PDF is re-OCR'd and a switch
 * of provider/language/endpoint never serves stale text. Storage is injected;
 * a small in-memory layer sits in front of the persistent one.
 */

import type { OcrProviderId, OcrResult } from "./types";

export const OCR_CACHE_VERSION = 1;
const MEMORY_ENTRIES = 64;

export interface OcrCacheEntry extends OcrResult {
  version: typeof OCR_CACHE_VERSION;
  attachmentKey: string;
  fileSize: number;
  fileModified: number;
  attachmentModified: string;
  createdAt: number;
}

export interface OcrCacheKeyParts {
  attachmentKey: string;
  fileSize: number;
  fileModified: number;
  attachmentModified: string;
  provider: OcrProviderId;
  /** Provider-specific settings that change the output (languages, endpoint...). */
  variant: string;
}

export interface OcrCacheStorage {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
  clear(): Promise<void>;
}

export interface OcrCache {
  keyFor(parts: OcrCacheKeyParts): string;
  get(key: string): Promise<OcrCacheEntry | null>;
  set(key: string, entry: OcrCacheEntry): Promise<void>;
  clear(): Promise<void>;
}

/** FNV-1a 32-bit; only needs to be stable within one machine, not cryptographic. */
export function fnv1a(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

export function computeOcrCacheKey(parts: OcrCacheKeyParts): string {
  const safeKey = parts.attachmentKey.replace(/[^A-Za-z0-9_-]/g, "_");
  const digest = fnv1a(
    [
      parts.attachmentKey,
      parts.fileSize,
      parts.fileModified,
      parts.attachmentModified,
      parts.provider,
      parts.variant,
    ].join("|"),
  );
  return `${safeKey}-${digest}`;
}

export function isOcrCacheEntry(value: unknown): value is OcrCacheEntry {
  if (typeof value !== "object" || value === null) return false;
  const entry = value as Record<string, unknown>;
  return (
    entry.version === OCR_CACHE_VERSION &&
    typeof entry.text === "string" &&
    typeof entry.attachmentKey === "string"
  );
}

export class StorageOcrCache implements OcrCache {
  private readonly memory = new Map<string, OcrCacheEntry>();

  private readonly storage: OcrCacheStorage;
  private readonly now: () => number;

  constructor(storage: OcrCacheStorage, now: () => number = Date.now) {
    this.storage = storage;
    this.now = now;
  }

  keyFor(parts: OcrCacheKeyParts): string {
    return computeOcrCacheKey(parts);
  }

  async get(key: string): Promise<OcrCacheEntry | null> {
    const cached = this.memory.get(key);
    if (cached) return cached;
    let raw: string | null = null;
    try {
      raw = await this.storage.get(key);
    } catch {
      return null;
    }
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw);
      if (!isOcrCacheEntry(parsed)) return null;
      this.remember(key, parsed);
      return parsed;
    } catch {
      return null;
    }
  }

  async set(key: string, entry: OcrCacheEntry): Promise<void> {
    this.remember(key, entry);
    await this.storage.set(key, JSON.stringify(entry));
  }

  async clear(): Promise<void> {
    this.memory.clear();
    await this.storage.clear();
  }

  private remember(key: string, entry: OcrCacheEntry): void {
    if (this.memory.size >= MEMORY_ENTRIES) {
      const oldest = this.memory.keys().next();
      if (!oldest.done) this.memory.delete(oldest.value);
    }
    this.memory.set(key, entry);
  }
}

/** In-memory storage for tests and for environments without a data directory. */
export class MemoryOcrCacheStorage implements OcrCacheStorage {
  readonly files = new Map<string, string>();

  async get(key: string): Promise<string | null> {
    return this.files.get(key) ?? null;
  }

  async set(key: string, value: string): Promise<void> {
    this.files.set(key, value);
  }

  async remove(key: string): Promise<void> {
    this.files.delete(key);
  }

  async clear(): Promise<void> {
    this.files.clear();
  }
}

declare const Zotero: any;
declare const IOUtils: any;
declare const PathUtils: any;

export const OCR_CACHE_DIR_NAME = "zotero-mcp-ocr-cache";

/** Persistent cache as JSON files under <data dir>/zotero-mcp-ocr-cache/. */
export function createFileOcrCache(log?: (message: string) => void): OcrCache {
  const storage: OcrCacheStorage = {
    async get(key) {
      const path = PathUtils.join(cacheDir(), `${key}.json`);
      if (!(await IOUtils.exists(path))) return null;
      return IOUtils.readUTF8(path);
    },
    async set(key, value) {
      const dir = cacheDir();
      await IOUtils.makeDirectory(dir, { ignoreExisting: true });
      await IOUtils.writeUTF8(PathUtils.join(dir, `${key}.json`), value);
    },
    async remove(key) {
      await IOUtils.remove(PathUtils.join(cacheDir(), `${key}.json`), {
        ignoreAbsent: true,
      });
    },
    async clear() {
      const dir = cacheDir();
      if (!(await IOUtils.exists(dir))) return;
      for (const child of await IOUtils.getChildren(dir)) {
        if (child.endsWith(".json")) {
          await IOUtils.remove(child, { ignoreAbsent: true });
        }
      }
    },
  };
  return new StorageOcrCache(storage);
}

function cacheDir(): string {
  const dataDir: string = Zotero?.DataDirectory?.dir ?? "";
  const root = dataDir || PathUtils.tempDir;
  return PathUtils.join(root, OCR_CACHE_DIR_NAME);
}
