/**
 * Optional reranking of semantic search candidates.
 *
 * Works with any service exposing a Cohere/Jina-style `/rerank` endpoint
 * (SiliconFlow, Jina, Cohere, vLLM, Xinference, ...).
 * Disabled unless `reranking.enabled` is explicitly true.
 */

import type { SemanticSearchResult } from "./semanticSearchService";

declare let Zotero: any;

const PREFIX = "extensions.zotero.zotero-mcp-plugin";

export const RERANK_PREFS = {
  enabled: `${PREFIX}.reranking.enabled`,
  apiBase: `${PREFIX}.reranking.apiBase`,
  apiKey: `${PREFIX}.reranking.apiKey`,
  model: `${PREFIX}.reranking.model`,
  candidates: `${PREFIX}.reranking.candidates`,
  timeoutSeconds: `${PREFIX}.reranking.timeoutSeconds`,
} as const;

const EMBEDDING_API_BASE_PREF = `${PREFIX}.embedding.apiBase`;
const EMBEDDING_API_KEY_PREF = `${PREFIX}.embedding.apiKey`;

export const RERANK_DEFAULTS = { candidates: 30, timeoutSeconds: 30 };

/** Longest text sent per item, to bound request size and cost. */
const MAX_DOCUMENT_CHARS = 2000;

export interface RerankConfig {
  enabled: boolean;
  apiBase: string;
  apiKey: string;
  model: string;
  /** How many items the vector search hands to the rerank model. */
  candidates: number;
  timeoutMs: number;
}

/** What happened to a rerank request; returned to MCP clients as metadata. */
export interface RerankInfo {
  applied: boolean;
  model?: string;
  candidates?: number;
  latencyMs?: number;
  error?: string;
}

export type PrefReader = (fullKey: string) => unknown;

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function asBoundedInt(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
): number {
  const n = parseInt(String(value ?? ""), 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

function origin(url: string): string {
  const match = url.match(/^(https?:\/\/[^/?#]+)/i);
  return match ? match[1].toLowerCase() : "";
}

/**
 * Pick the key for the rerank service. Without a key of its own it may reuse
 * the embedding key, but only for the very same origin, so the key never
 * reaches another provider.
 */
export function resolveRerankApiKey(
  getPref: PrefReader,
  apiBase: string,
  apiKey: string,
): string {
  if (apiKey) return apiKey;
  const target = origin(apiBase);
  const embeddingBase = asString(getPref(EMBEDDING_API_BASE_PREF));
  return target && target === origin(embeddingBase)
    ? asString(getPref(EMBEDDING_API_KEY_PREF))
    : "";
}

export function loadRerankConfig(getPref: PrefReader): RerankConfig {
  const apiBase = asString(getPref(RERANK_PREFS.apiBase)).replace(/\/+$/, "");
  return {
    enabled: getPref(RERANK_PREFS.enabled) === true,
    apiBase,
    apiKey: resolveRerankApiKey(
      getPref,
      apiBase,
      asString(getPref(RERANK_PREFS.apiKey)),
    ),
    model: asString(getPref(RERANK_PREFS.model)),
    candidates: asBoundedInt(
      getPref(RERANK_PREFS.candidates),
      RERANK_DEFAULTS.candidates,
      5,
      100,
    ),
    timeoutMs:
      asBoundedInt(
        getPref(RERANK_PREFS.timeoutSeconds),
        RERANK_DEFAULTS.timeoutSeconds,
        5,
        120,
      ) * 1000,
  };
}

export function getRerankEndpoint(apiBase: string): string {
  const base = apiBase.replace(/\/+$/, "");
  return /\/rerank$/i.test(base) ? base : `${base}/rerank`;
}

/**
 * Score each document against the query, in input order.
 * Throws unless every document received a score, so a partial response can
 * never silently misorder the results.
 */
export async function requestRerankScores(
  query: string,
  documents: string[],
  config: Pick<RerankConfig, "apiBase" | "apiKey" | "model" | "timeoutMs">,
): Promise<number[]> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;

  const response = await Zotero.HTTP.request(
    "POST",
    getRerankEndpoint(config.apiBase),
    {
      headers,
      body: JSON.stringify({
        model: config.model,
        query,
        documents,
        top_n: documents.length,
        return_documents: false,
      }),
      timeout: config.timeoutMs,
      responseType: "json",
      successCodes: false,
    },
  );

  const data = response.response;
  if (response.status < 200 || response.status >= 300) {
    const detail = data ? JSON.stringify(data) : "";
    throw new Error(
      `Rerank API returned HTTP ${response.status} ${detail}`
        .trim()
        .substring(0, 300),
    );
  }

  const results = data?.results;
  if (!Array.isArray(results)) {
    throw new Error("Rerank API response has no results array");
  }
  const scores: Array<number | undefined> = new Array(documents.length).fill(
    undefined,
  );
  for (const result of results) {
    const score = result?.relevance_score ?? result?.score;
    if (
      Number.isInteger(result?.index) &&
      result.index >= 0 &&
      result.index < documents.length &&
      Number.isFinite(score)
    ) {
      scores[result.index] = score;
    }
  }
  const scored = scores.filter((s): s is number => s !== undefined);
  if (scored.length !== documents.length) {
    throw new Error(
      `Rerank API scored ${scored.length} of ${documents.length} documents`,
    );
  }
  return scored;
}

/** What the model sees for one item: its title and best-matching passages. */
export function buildRerankDocument(result: SemanticSearchResult): string {
  return [result.title, ...result.matchedChunks.map((chunk) => chunk.text)]
    .filter(Boolean)
    .join("\n")
    .substring(0, MAX_DOCUMENT_CHARS);
}

/**
 * Reorder candidates by rerank relevance. `score` becomes the rerank score and
 * `vectorScore` keeps the embedding similarity. Reranking only refines the
 * order, so on failure the vector ranking is returned with the reason.
 */
export async function rerankResults(
  query: string,
  candidates: SemanticSearchResult[],
  config: RerankConfig,
): Promise<{ results: SemanticSearchResult[]; info: RerankInfo }> {
  const { model } = config;
  if (!config.apiBase || !model) {
    return {
      results: candidates,
      info: {
        applied: false,
        error: "Rerank API base or model not configured",
      },
    };
  }
  if (candidates.length < 2) {
    return { results: candidates, info: { applied: false, model } };
  }
  const startTime = Date.now();
  try {
    const scores = await requestRerankScores(
      query,
      candidates.map(buildRerankDocument),
      config,
    );
    const results = candidates
      .map((candidate, i) => ({
        ...candidate,
        score: scores[i],
        vectorScore: candidate.score,
      }))
      .sort((a, b) => b.score - a.score);
    return {
      results,
      info: {
        applied: true,
        model,
        candidates: candidates.length,
        latencyMs: Date.now() - startTime,
      },
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      results: candidates,
      info: { applied: false, model, error: message.substring(0, 300) },
    };
  }
}
