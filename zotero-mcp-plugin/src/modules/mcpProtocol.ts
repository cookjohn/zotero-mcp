/**
 * Versions of the protocol this server follows, newest first. 2025-03-26 is
 * left out on purpose: it requires servers to accept batches.
 */
export const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2024-11-05"];

/**
 * Version to answer `initialize` with: the newest one that is not newer than
 * what the client asks for.
 */
export function negotiateProtocolVersion(requested: unknown): string {
  const oldest = PROTOCOL_VERSIONS[PROTOCOL_VERSIONS.length - 1];
  if (typeof requested !== "string") return oldest;
  return PROTOCOL_VERSIONS.find((version) => version <= requested) ?? oldest;
}

/**
 * Value of the MCP-Protocol-Version header if the server cannot follow it.
 * Clients of newer versions, which no longer start with `initialize`, need an
 * HTTP 400 to notice that they have to. Older versions are let through, as
 * their requests look the same.
 */
export function unsupportedProtocolVersion(headers: string): string | undefined {
  const version = headers.match(/^mcp-protocol-version:[ \t]*([^\r\n]*)/im)?.[1].trim();
  if (!version) return undefined;
  const known = /^\d{4}-\d{2}-\d{2}$/.test(version) && version <= PROTOCOL_VERSIONS[0];
  return known ? undefined : version;
}
