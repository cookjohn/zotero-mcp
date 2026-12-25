/** Above this size, indentation is dropped to keep the payload small. */
const COMPACT_JSON_THRESHOLD = 100_000;

/**
 * Render a tool's return value as the text of an MCP content block.
 *
 * Strings are already the final text (`format: "text"`); encoding them as JSON
 * would hand the client a quoted literal with escaped newlines.
 */
export function serializeToolResult(result: unknown): string {
  if (typeof result === "string") return result;
  if (result === undefined) return "null";
  const compact = JSON.stringify(result);
  return compact.length > COMPACT_JSON_THRESHOLD
    ? compact
    : JSON.stringify(result, null, 2);
}
