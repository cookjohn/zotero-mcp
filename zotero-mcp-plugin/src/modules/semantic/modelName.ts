/**
 * Whether two names stand for the same embedding model. Providers spell them
 * differently: "BAAI/bge-m3", "bge-m3:latest", "Qwen3-Embedding-0.6B" and
 * "qwen3-embedding:0.6b".
 */
export function isSameModel(a: string, b: string): boolean {
  return normalizeModelName(a) === normalizeModelName(b);
}

function normalizeModelName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/^.*\//, "")
    .replace(/:latest$/, "")
    .replace(/[^a-z0-9]/g, "");
}
