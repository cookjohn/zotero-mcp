import { isLoopbackHost } from "./attachmentUploadRequest";

/**
 * True when a request was sent by a web page that is not served from this
 * machine.
 *
 * Browsers attach Origin to every POST, also after DNS rebinding, while MCP
 * clients outside a browser send none. Without this check any page the user
 * visits can call tools here: a `text/plain` POST needs no CORS preflight.
 * Extension and desktop-app origins (`vscode-webview://`, `app://`) pass.
 * `null` does not, because any site can produce it with a sandboxed iframe.
 */
export function isForeignOrigin(headerText: string): boolean {
  const match = headerText.match(/^Origin:[ \t]*([^\r\n]*)/im);
  if (!match) return false;
  const origin = match[1].trim();
  if (!/^https?:/i.test(origin)) return !/^[a-z][a-z0-9+.-]*:\/\//i.test(origin);
  try {
    const host = new URL(origin).hostname;
    return !(
      host === "localhost" ||
      host.endsWith(".localhost") ||
      isLoopbackHost(host)
    );
  } catch {
    return true;
  }
}
