/**
 * GET is still useful for browser discovery. Only an explicit request for
 * the optional Streamable HTTP listener should get a 405. In particular,
 * POST clients can advertise both event streams and JSON.
 */
export function requestsEventStream(
  method: string,
  path: string,
  headers: string,
): boolean {
  if (method !== "GET" || path !== "/mcp") return false;
  for (const match of headers.matchAll(/^accept:[ \t]*([^\r\n]*)/gim)) {
    for (const range of match[1].split(",")) {
      const [type, ...parameters] = range.split(";");
      if (type.trim().toLowerCase() !== "text/event-stream") continue;
      if (!parameters.some((p) => /^\s*q\s*=\s*0(?:\.0*)?\s*$/i.test(p))) {
        return true;
      }
    }
  }
  return false;
}
