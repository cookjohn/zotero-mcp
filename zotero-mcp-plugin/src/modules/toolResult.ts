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

/**
 * Whether a returned value reports a failure. Tools signal most failures by
 * returning `{ error }` or `{ success: false }` rather than by throwing;
 * without `isError` in the MCP result, clients show those as successes.
 */
export function isFailedResult(result: unknown): boolean {
  if (typeof result !== "object" || result === null) return false;
  const { success, error } = result as { success?: unknown; error?: unknown };
  return success === false || (success === undefined && Boolean(error));
}
