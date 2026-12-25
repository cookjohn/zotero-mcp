import { StreamableMCPServer } from "./streamableMCPServer";
import { serverPreferences } from "./serverPreferences";
import { testMCPIntegration } from "./mcpTest";
import { requestsEventStream } from "./mcpTransport";
import { isForeignOrigin } from "./requestOrigin";
import {
  UPLOAD_HEADER_ALLOWANCE,
  UPLOAD_MAX_WAIT_ATTEMPTS,
  UPLOAD_PATH,
  checkUploadAccess,
  isUploadRequestLine,
  validateUploadRequest,
} from "./attachmentUploadRequest";
import { UploadError, getUploadMaxBytes, importUploadedAttachment } from "./attachmentUpload";

import { version as pluginVersion } from "../../package.json";
import {
  drainRequestBody,
  readHttpRequest,
  getByteLength,
  type ByteReader,
} from "./httpRequestReader";
import { writeHttpResponse } from "./httpResponseWriter";

declare let ztoolkit: ZToolkit;

function isWriteEnabled(): boolean {
  return Zotero.Prefs.get("extensions.zotero.zotero-mcp-plugin.write.enabled", true) === true;
}

/**
 * Write string to output stream with correct UTF-8 encoding
 */
function writeStringToStream(output: any, str: string): void {
  const converterStream = Cc["@mozilla.org/intl/converter-output-stream;1"]
    .createInstance(Ci.nsIConverterOutputStream);
  (converterStream as any).init(output, "UTF-8", 0, 0);
  converterStream.writeString(str);
  converterStream.flush();
}

export class HttpServer {
  public static testServer() {
    Zotero.debug("Static testServer method called.");
  }
  private serverSocket: any;
  private isRunning: boolean = false;
  private mcpServer: StreamableMCPServer | null = null;
  private port: number = 8080;
  private activeSessions: Map<string, { createdAt: Date; lastActivity: Date; }> = new Map();
  private keepAliveTimeout: number = 30000; // 30 seconds
  private sessionTimeout: number = 300000; // 5 minutes
  private sessionCleanupInterval: ReturnType<typeof setInterval> | null = null;
  // Track active transports to close them on shutdown
  private activeTransports: Set<any> = new Set();
  private traffic = { connections: 0, mcpGet: 0, streamsDeclined: 0, mcpPost: 0 };

  public isServerRunning(): boolean {
    return this.isRunning;
  }

  public start(port: number) {
    // 进程诊断
    try {
      const pid = (Cc["@mozilla.org/xre/app-info;1"]?.getService(Ci.nsIXULRuntime) as any)?.processID;
      ztoolkit.log(`[HttpServer] start() called - port: ${port}, PID: ${pid}, isRunning: ${this.isRunning}`);
    } catch (e) {
      ztoolkit.log(`[HttpServer] start() called - port: ${port}, isRunning: ${this.isRunning}`);
    }

    if (this.isRunning) {
      ztoolkit.log("[HttpServer] Server is already running, skipping start");
      return;
    }

    if (!port || isNaN(port) || port < 1 || port > 65535) {
      const errorMsg = `[HttpServer] Invalid port number: ${port}. Port must be between 1 and 65535.`;
      ztoolkit.log(errorMsg, 'error');
      throw new Error(errorMsg);
    }

    try {
      this.port = port;
      ztoolkit.log(`[HttpServer] Attempting to start server on port ${port}...`);

      this.serverSocket = Cc[
        "@mozilla.org/network/server-socket;1"
      ].createInstance(Ci.nsIServerSocket);

      // init方法参数：端口，是否仅允许回环地址，backlog队列大小
      // loopbackOnly=true: 仅监听 127.0.0.1
      // loopbackOnly=false: 监听 0.0.0.0 (所有接口)
      const loopbackOnly = !serverPreferences.isRemoteAccessAllowed();
      Zotero.debug(`[HttpServer] Binding to ${loopbackOnly ? '127.0.0.1' : '0.0.0.0'}:${port}`);
      this.serverSocket.init(port, loopbackOnly, -1);
      const socket = this.serverSocket;
      socket.asyncListen({
        onSocketAccepted: this.listener.onSocketAccepted,
        onStopListening: (_socket: any, status: any) => {
          ztoolkit.log(`[HttpServer] onStopListening called, status: ${status}`);
          // Arrives late for a socket that a restart has already replaced
          if (this.serverSocket === socket) this.isRunning = false;
        },
      });
      this.isRunning = true;

      Zotero.debug(
        `[HttpServer] Successfully started HTTP server on port ${port}`,
      );

      // Initialize integrated MCP server if enabled
      this.initializeMCPServer();
      
      // Start session cleanup timer
      this.startSessionCleanup();
    } catch (e) {
      const errorMsg = `[HttpServer] Failed to start server on port ${port}: ${e}`;
      Zotero.debug(errorMsg);
      this.stop();
      throw new Error(errorMsg);
    }
  }

  private initializeMCPServer(): void {
    try {
      this.mcpServer = new StreamableMCPServer();
      ztoolkit.log(`[HttpServer] Integrated MCP server initialized`);
    } catch (error) {
      ztoolkit.log(`[HttpServer] Failed to initialize MCP server: ${error}`);
      // Don't throw error, HTTP server can still work without MCP
    }
  }

  public stop() {
    ztoolkit.log(`[HttpServer] stop() called - isRunning: ${this.isRunning}, hasSocket: ${!!this.serverSocket}`);

    if (!this.isRunning || !this.serverSocket) {
      ztoolkit.log("[HttpServer] Server is not running, nothing to stop");
      return;
    }

    // Stop session cleanup timer FIRST to prevent new cleanup cycles
    ztoolkit.log("[HttpServer] Stopping session cleanup timer...");
    this.stopSessionCleanup();

    // Close all active transports
    ztoolkit.log(`[HttpServer] Closing ${this.activeTransports.size} active transport connections...`);
    for (const transport of this.activeTransports) {
      try {
        transport.close(0);
      } catch (e) {
        // Ignore errors when closing individual transports
      }
    }
    this.activeTransports.clear();
    ztoolkit.log("[HttpServer] All transports closed");

    // Close server socket
    try {
      ztoolkit.log("[HttpServer] Closing server socket...");
      this.serverSocket.close();
      this.isRunning = false;
      ztoolkit.log("[HttpServer] Server socket closed successfully");
    } catch (e) {
      ztoolkit.log(`[HttpServer] Error closing server socket: ${e}`, 'error');
      this.isRunning = false;
    }

    // Clear active sessions
    this.activeSessions.clear();

    // Clean up MCP server
    this.cleanupMCPServer();
    ztoolkit.log("[HttpServer] stop() complete");
  }

  private cleanupMCPServer(): void {
    if (this.mcpServer) {
      this.mcpServer = null;
      ztoolkit.log("[HttpServer] MCP server cleaned up");
    }
  }

  /**
   * Generate a unique session ID for MCP connections
   */
  private generateSessionId(): string {
    return 'mcp-' + Date.now().toString(36) + '-' + Math.random().toString(36).substr(2, 9);
  }

  /**
   * Start session cleanup timer to remove expired sessions
   */
  private startSessionCleanup(): void {
    // Clear any existing interval first
    this.stopSessionCleanup();

    this.sessionCleanupInterval = setInterval(() => {
      const now = new Date();
      for (const [sessionId, session] of this.activeSessions.entries()) {
        if (now.getTime() - session.lastActivity.getTime() > this.sessionTimeout) {
          this.activeSessions.delete(sessionId);
        }
      }
      if (this.traffic.connections) {
        const { connections, mcpGet, streamsDeclined, mcpPost } = this.traffic;
        ztoolkit.log(`[HttpServer] Last minute: ${connections} connections, /mcp GET=${mcpGet} (SSE declined=${streamsDeclined}), POST=${mcpPost}`);
        this.traffic = { connections: 0, mcpGet: 0, streamsDeclined: 0, mcpPost: 0 };
      }
    }, 60000); // Check every minute
  }

  /**
   * Stop session cleanup timer
   */
  private stopSessionCleanup(): void {
    if (this.sessionCleanupInterval) {
      clearInterval(this.sessionCleanupInterval);
      this.sessionCleanupInterval = null;
      ztoolkit.log(`[HttpServer] Session cleanup timer stopped`);
    }
  }

  /**
   * Update session activity
   */
  private updateSessionActivity(sessionId: string): void {
    const session = this.activeSessions.get(sessionId);
    if (session) {
      session.lastActivity = new Date();
    }
  }

  /**
   * Determine if connection should be kept alive based on request
   */
  private shouldKeepAlive(headerText: string, path: string): boolean {
    // Current listener lifecycle handles one request per socket and closes
    // streams in finally. Do not advertise keep-alive for MCP endpoints.
    if (path === "/mcp" || path.startsWith("/mcp/")) {
      return false;
    }
    
    // Check for Connection header in request
    const connectionHeader = headerText.match(/Connection:\s*([^\r\n]+)/i);
    if (connectionHeader && connectionHeader[1].toLowerCase().includes('keep-alive')) {
      return true;
    }
    
    return false;
  }

  /**
   * Build appropriate HTTP headers with session and connection management
   */
  private buildHttpHeaders(result: any, keepAlive: boolean, sessionId?: string): string {
    const baseHeaders = `HTTP/1.1 ${result.status} ${result.statusText}\r\n` +
      `Content-Type: ${result.headers?.["Content-Type"] || "application/json; charset=utf-8"}\r\n`;
    
    let headers = baseHeaders;
    
    if (result.status === 405 && result.headers?.Allow) {
      headers += `Allow: ${result.headers.Allow}\r\n`;
    }
    // Add session ID for MCP requests
    if (sessionId) {
      headers += `Mcp-Session-Id: ${sessionId}\r\n`;
    }
    
    // Add connection management headers
    if (keepAlive) {
      headers += `Connection: keep-alive\r\n` +
        `Keep-Alive: timeout=${this.keepAliveTimeout / 1000}, max=100\r\n`;
    } else {
      headers += `Connection: close\r\n`;
    }
    
    return headers;
  }

  /**
   * POST /mcp/attachments (#115): store the request body as a file
   * attachment under parentKey and return the new attachment key.
   */
  private async handleAttachmentUpload(
    method: string,
    query: URLSearchParams,
    headerText: string,
    bodyBytes: Uint8Array,
    peerHost: string | undefined,
  ): Promise<any> {
    const json = (status: number, statusText: string, body: unknown) => ({
      status,
      statusText,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        ...(status === 405 ? { Allow: "POST" } : {}),
      },
      body: JSON.stringify(body),
    });

    const validation = validateUploadRequest({
      method,
      query,
      headerText,
      contentLength: bodyBytes.length,
      peerHost,
      writeEnabled: isWriteEnabled(),
      maxBytes: getUploadMaxBytes(),
    });
    if (!validation.ok) {
      ztoolkit.log(`[HttpServer] Upload refused (${validation.status}): ${validation.error}`, "warn");
      return json(validation.status, validation.statusText, { error: validation.error });
    }

    try {
      const uploaded = await importUploadedAttachment(validation.params, bodyBytes);
      ztoolkit.log(
        `[HttpServer] Uploaded ${uploaded.size} bytes as attachment ${uploaded.attachmentKey} under ${uploaded.parentItemKey}`,
      );
      return json(201, "Created", uploaded);
    } catch (error) {
      if (error instanceof UploadError) {
        return json(error.status, error.statusText, { error: error.message });
      }
      ztoolkit.log(`[HttpServer] Upload failed: ${error}`, "error");
      return json(500, "Internal Server Error", { error: String(error) });
    }
  }

  private listener = {
    onSocketAccepted: async (_socket: any, transport: any) => {
      let input: any = null;
      let output: any = null;
      let binaryStream: any = null;

      // Track this transport for cleanup on shutdown
      this.activeTransports.add(transport);

      const started = Date.now();
      let responseStarted = false;
      this.traffic.connections++;

      try {
        input = transport.openInputStream(0, 0, 0);
        output = transport.openOutputStream(0, 0, 0);

        // Read the request as raw bytes and decode once, at the end.
        // A decoding stream must never be used here: HTTP framing is
        // byte-denominated, and incremental decode + byte/char mixing
        // corrupted every non-ASCII body (see httpRequestReader.ts).
        binaryStream = Cc["@mozilla.org/binaryinputstream;1"].createInstance(
          Ci.nsIBinaryInputStream,
        );
        binaryStream.setInputStream(input);

        const reader: ByteReader = {
          available: () => input.available(),
          readBytes: (count: number) =>
            Uint8Array.from(binaryStream.readByteArray(count)),
        };

        // Read the full request as bytes; decode once when complete.
        // The upload route (#115) carries a binary file, so it gets its own
        // size cap and an undecoded body, but only once the header-only
        // access checks pass; everything else keeps 1 MiB.
        let uploadAllowed = false;
        const read = await readHttpRequest(reader, {
          maxRequestSize: 1024 * 1024,
          limitsForHeaders: (headers) => {
            uploadAllowed =
              isUploadRequestLine(headers) &&
              !checkUploadAccess(headers, transport.host, isWriteEnabled());
            return uploadAllowed
              ? {
                  maxRequestSize: getUploadMaxBytes() + UPLOAD_HEADER_ALLOWANCE,
                  maxWaitAttempts: UPLOAD_MAX_WAIT_ATTEMPTS,
                  rawBody: true,
                }
              : undefined;
          },
        });

        const headerText = read.headerText;
        const contentLength = read.contentLength;
        const totalBytesRead = read.totalBytesRead;

        if (!read.complete) {
          ztoolkit.log(
            `[HttpServer] Incomplete request (${read.incompleteReason}): BytesRead=${totalBytesRead}, Content-Length=${contentLength}`,
            "warn",
          );
        }

        if (read.trailingBytes > 0) {
          ztoolkit.log(
            `[HttpServer] Read ${read.trailingBytes} byte(s) beyond this request body; ignoring (connection is not reused)`,
            "warn",
          );
        }

        // Handle empty connections (likely health checks or probes)
        if (totalBytesRead === 0 && headerText.length === 0) {
          ztoolkit.log(
            `[HttpServer] Empty connection detected - likely health check/probe. Closing gracefully.`,
            "info",
          );
          return; // Gracefully close without sending error response
        }

        // A body that never reached Content-Length must not be handed to the
        // parser: that yields a misleading "Parse error" for what is actually
        // a truncated read. Fail loudly instead.
        if (!read.complete && (read.incompleteReason === "body-truncated" || read.incompleteReason === "body-malformed")) {
          const bodyBytes = read.bodyBytesRead;
          ztoolkit.log(
            `[HttpServer] Request body incomplete (${bodyBytes}/${contentLength} bytes) - returning 400 rather than parsing a truncated body`,
            "error",
          );
          try {
            const truncatedBody = JSON.stringify({
              error: read.incompleteReason === "body-malformed" ? "Malformed chunked request body" : "Incomplete request body",
              expected: contentLength,
              received: bodyBytes,
            });
            const truncatedHeaders = this.buildHttpHeaders(
              {
                status: 400,
                statusText: "Bad Request",
                headers: { "Content-Type": "application/json; charset=utf-8" },
              },
              false,
            ) + `Content-Length: ${getByteLength(truncatedBody)}\r\n\r\n`;
            output.write(truncatedHeaders, truncatedHeaders.length);
            writeStringToStream(output, truncatedBody);
            output.flush();
          } catch (e) {
            ztoolkit.log(`[HttpServer] Error sending 400 for truncated body: ${e}`, "error");
          }
          return;
        }

        if (!read.complete && read.incompleteReason === "too-large") {
          ztoolkit.log(
            `[HttpServer] Request too large (Content-Length ${contentLength}) - returning 413`,
            "warn",
          );
          try {
            const tooLargeBody = JSON.stringify({
              error: "Request too large",
              contentLength,
            });
            const tooLargeHeaders = this.buildHttpHeaders(
              {
                status: 413,
                statusText: "Payload Too Large",
                headers: { "Content-Type": "application/json; charset=utf-8" },
              },
              false,
            ) + `Content-Length: ${getByteLength(tooLargeBody)}\r\n\r\n`;
            output.write(tooLargeHeaders, tooLargeHeaders.length);
            writeStringToStream(output, tooLargeBody);
            output.flush();
            // Lingering close: a client that is still sending its body gets a
            // TCP reset instead of this response if we close with unread
            // input. Discard what arrives first. An upload that passed the
            // access checks may be read up to its announced length (capped)
            // for up to 60 s, so slow links still see the 413; everything
            // else only gets the short window.
            await drainRequestBody(
              reader,
              uploadAllowed
                ? {
                    remainingBytes: Math.min(
                      Math.max(0, contentLength - read.bodyBytesRead),
                      2 * getUploadMaxBytes(),
                    ),
                    quietMs: 2000,
                    maxMs: 60000,
                  }
                : {},
            );
          } catch (e) {
            ztoolkit.log(`[HttpServer] Error sending 413: ${e}`, "error");
          }
          return;
        }

        const requestLine = headerText.split("\r\n")[0];

        // 验证请求格式
        if (!requestLine || !requestLine.includes("HTTP/")) {
          ztoolkit.log(
            `[HttpServer] Invalid request format (${totalBytesRead} bytes)`,
            "error",
          );
          try {
            const badRequestResult = {
              status: 400,
              statusText: "Bad Request",
              headers: { "Content-Type": "text/plain; charset=utf-8" }
            };
            const badRequestHeaders = this.buildHttpHeaders(badRequestResult, false) +
              "Content-Length: 11\r\n" +
              "\r\n";
            const errorResponse = badRequestHeaders + "Bad Request";
            output.write(errorResponse, errorResponse.length);
          } catch (e) {
            ztoolkit.log(
              `[HttpServer] Error sending bad request response: ${e}`,
              "error",
            );
          }
          ztoolkit.log(
            `[HttpServer] Returned 400 Bad Request due to invalid format. Connection will be closed.`,
            "warn",
          );
          return;
        }

        try {
          const requestParts = requestLine.split(" ");
          const method = requestParts[0];
          const urlPath = requestParts[1];
          const url = new URL(urlPath, "http://127.0.0.1");
          const query = new URLSearchParams(url.search);
          const path = url.pathname;
          
          // The body was already framed at exactly Content-Length bytes and
          // UTF-8 decoded once, on a complete buffer.
          const requestBody = method === "POST" ? read.body : "";

          // Extract existing session ID or create new one for MCP requests.
          // Matched against headers only - a body must never be able to
          // supply a header value.
          const streamRequested = requestsEventStream(method, path, headerText);
          if (path === "/mcp" && method === "GET") this.traffic.mcpGet++;
          if (path === "/mcp" && method === "POST") this.traffic.mcpPost++;
          let sessionId: string | undefined;
          if (!streamRequested && path !== UPLOAD_PATH &&
              (path === "/mcp" || (path.startsWith("/mcp/") && !path.includes(".well-known")))) {
            const mcpSessionHeader = headerText.match(/^Mcp-Session-Id:[ \t]*([^\r\n]+)/im);
            if (mcpSessionHeader && mcpSessionHeader[1]) {
              sessionId = mcpSessionHeader[1].trim();
              this.updateSessionActivity(sessionId);
            } else {
              sessionId = this.generateSessionId();
              this.activeSessions.set(sessionId, {
                createdAt: new Date(),
                lastActivity: new Date()
              });
            }
          }

          // Determine if connection should be kept alive
          const keepAlive = this.shouldKeepAlive(headerText, path);

          let result;

          if (isForeignOrigin(headerText)) {
            // A page the user happens to visit must not drive the library.
            result = {
              status: 403,
              statusText: "Forbidden",
              headers: { "Content-Type": "application/json; charset=utf-8" },
              body: JSON.stringify({ error: "Requests from web pages are refused (Origin header)" }),
            };
          } else if (path === "/mcp") {
            if (method === "POST") {
              // Handle MCP requests via streamable HTTP
              if (this.mcpServer) {
                result = await this.mcpServer.handleMCPRequest(requestBody);
              } else {
                result = {
                  status: 503,
                  statusText: "Service Unavailable",
                  headers: { "Content-Type": "application/json; charset=utf-8" },
                  body: JSON.stringify({ error: "MCP server not enabled" }),
                };
              }
            } else if (streamRequested) {
              // No standalone SSE listener. A short-lived 200 response causes
              // some clients to reopen the stream immediately.
              this.traffic.streamsDeclined++;
              result = {
                status: 405,
                statusText: "Method Not Allowed",
                headers: { Allow: "POST" },
                body: JSON.stringify({ error: "Standalone SSE streams are not supported. Use POST for MCP requests." }),
              };
            } else if (method === "GET") {
              // Handle GET request to MCP endpoint - show endpoint info
              result = {
                status: 200,
                statusText: "OK",
                headers: { "Content-Type": "application/json; charset=utf-8" },
                body: JSON.stringify({
                  endpoint: "/mcp",
                  protocol: "MCP (Model Context Protocol)",
                  transport: "Streamable HTTP",
                  version: "2024-11-05",
                  description: "This endpoint accepts MCP protocol requests via POST method",
                  usage: {
                    method: "POST",
                    contentType: "application/json",
                    body: "MCP JSON-RPC 2.0 formatted requests"
                  },
                  status: this.mcpServer ? "available" : "disabled",
                  documentation: "Send POST requests with MCP protocol messages to interact with Zotero data"
                }),
              };
            } else {
              result = {
                status: 405,
                statusText: "Method Not Allowed",
                headers: { 
                  "Content-Type": "application/json; charset=utf-8",
                  "Allow": "GET, POST"
                },
                body: JSON.stringify({ 
                  error: `Method ${method} not allowed. Use GET for info or POST for MCP requests.` 
                }),
              };
            }
          } else if (path === UPLOAD_PATH) {
            result = await this.handleAttachmentUpload(
              method,
              query,
              headerText,
              read.bodyBytes,
              transport.host,
            );
          } else if (path === "/mcp/status") {
            // MCP server status endpoint
            if (this.mcpServer) {
              result = {
                status: 200,
                statusText: "OK",
                headers: { "Content-Type": "application/json; charset=utf-8" },
                body: JSON.stringify(this.mcpServer.getStatus()),
              };
            } else {
              result = {
                status: 503,
                statusText: "Service Unavailable",
                headers: { "Content-Type": "application/json; charset=utf-8" },
                body: JSON.stringify({ error: "MCP server not enabled", enabled: false }),
              };
            }
          } else if (path === "/mcp/capabilities" || path === "/capabilities" || path === "/help") {
            // Comprehensive capabilities discovery endpoint
            result = {
              status: 200,
              statusText: "OK",
              headers: { "Content-Type": "application/json; charset=utf-8" },
              body: JSON.stringify(this.getCapabilities()),
            };
          } else if (path === "/test/mcp") {
            const testResult = await testMCPIntegration();
            result = {
              status: 200,
              statusText: "OK",
              headers: { "Content-Type": "application/json; charset=utf-8" },
              body: JSON.stringify(testResult),
            };
          } else if (path.startsWith("/ping")) {
            const pingResult = {
              status: 200,
              statusText: "OK",
              headers: { "Content-Type": "text/plain; charset=utf-8" }
            };
            const pingHeaders = this.buildHttpHeaders(pingResult, keepAlive) +
              "Content-Length: 4\r\n" +
              "\r\n";
            const response = pingHeaders + "pong";
            output.write(response, response.length);
            return;
          } else {
            const notFoundBody = JSON.stringify({ error: "Not Found" });
            const notFoundBytes = getByteLength(notFoundBody);
            const notFoundResult = {
              status: 404,
              statusText: "Not Found",
              headers: { "Content-Type": "application/json; charset=utf-8" }
            };
            const notFoundHeaders = this.buildHttpHeaders(notFoundResult, false) +
              `Content-Length: ${notFoundBytes}\r\n` +
              "\r\n";
            const response = notFoundHeaders + notFoundBody;
            output.write(response, response.length);
            return;
          }

          const body = result.body || "";

          // Calculate UTF-8 byte length for Content-Length header
          const byteLength = getByteLength(body);

          // Build headers with session and connection management
          const finalHeaders = this.buildHttpHeaders(result, keepAlive, sessionId) +
            `Content-Length: ${byteLength}\r\n` +
            "\r\n";

          if (serverPreferences.isHttpTraceEnabled()) {
            ztoolkit.log(`[HttpServer] ${method} ${path} -> ${result.status} (${totalBytesRead} bytes in, ${byteLength} bytes out, ${Date.now() - started} ms)`);
          }

          responseStarted = true;
          await writeHttpResponse(output, finalHeaders, body, transport);
        } catch (e) {
          const error = e instanceof Error ? e : new Error(String(e));
          ztoolkit.log(
            `[HttpServer] Error in request handling: ${error.message}`,
            "error",
          );
          // The status line is already on the wire (client went away or
          // stalled); a second response would only corrupt the stream.
          if (responseStarted) return;
          const errorBody = JSON.stringify({ error: error.message });
          // Use getByteLength for accurate Content-Length with non-ASCII characters
          const errorByteLength = getByteLength(errorBody);
          const errorResult = {
            status: 500,
            statusText: "Internal Server Error",
            headers: { "Content-Type": "application/json; charset=utf-8" }
          };
          const errorHeaders = this.buildHttpHeaders(errorResult, false) +
            `Content-Length: ${errorByteLength}\r\n` +
            "\r\n";
          output.write(errorHeaders, errorHeaders.length);
          writeStringToStream(output, errorBody);
        }
      } catch (e) {
        const error = e instanceof Error ? e : new Error(String(e));
        ztoolkit.log(
          `[HttpServer] Error handling request: ${error.message}`,
          "error",
        );
        ztoolkit.log(`[HttpServer] Error stack: ${error.stack}`, "error");
        try {
          if (!output) {
            output = transport.openOutputStream(0, 0, 0);
          }
          const criticalErrorResult = {
            status: 500,
            statusText: "Internal Server Error",
            headers: { "Content-Type": "text/plain; charset=utf-8" }
          };
          const criticalErrorHeaders = this.buildHttpHeaders(criticalErrorResult, false) +
            "Content-Length: 21\r\n" +
            "\r\n";
          const errorResponse = criticalErrorHeaders + "Internal Server Error";
          output.write(errorResponse, errorResponse.length);
          ztoolkit.log(`[HttpServer] Error response sent`);
        } catch (closeError) {
          ztoolkit.log(
            `[HttpServer] Error sending error response: ${closeError}`,
            "error",
          );
        }
      } finally {
        // Remove transport from tracking
        this.activeTransports.delete(transport);
        const duration = Date.now() - started;
        if (duration >= 1000) {
          ztoolkit.log(`[HttpServer] Slow request: ${duration} ms`, "warn");
        }

        // 确保资源清理
        try {
          if (output) {
            output.close();
          }
        } catch (e) {
          ztoolkit.log(
            `[HttpServer] Error closing output stream: ${e}`,
            "error",
          );
        }

        try {
          if (input) {
            input.close();
          }
        } catch (e) {
          ztoolkit.log(
            `[HttpServer] Error closing input stream: ${e}`,
            "error",
          );
        }
      }
    },
  };

/**
 * Get comprehensive capabilities and API documentation
 */
private getCapabilities() {
  return {
    serverInfo: {
      name: "Zotero MCP Plugin",
      version: pluginVersion,
      description: "Model Context Protocol integration for Zotero research management",
      author: "Zotero MCP Team",
      repository: "https://github.com/cookjohn/zotero-mcp",
      documentation: "https://github.com/cookjohn/zotero-mcp/blob/main/README.md"
    },
    protocols: {
      mcp: {
        version: "2024-11-05",
        transport: "streamable-http",
        endpoint: "/mcp",
        description: "Full MCP protocol support for AI clients"
      },
      rest: {
        version: "1.1.0",
        description: "REST API for direct HTTP access",
        baseUrl: `http://127.0.0.1:${this.port}`
      }
    },
    capabilities: {
      search: {
        library: true,
        annotations: true,
        collections: true,
        fullText: true,
        advanced: true
      },
      retrieval: {
        items: true,
        annotations: true,
        pdfContent: true,
        collections: true,
        notes: true
      },
      formats: {
        json: true,
        text: true,
        markdown: false
      }
    },
    tools: [
      {
        name: "get_libraries",
        description: "List all Zotero libraries available in the current client. Returns: [{libraryID, name, libraryType}]",
        category: "retrieval",
        parameters: {
          limit: { type: "number", description: "Maximum results to return", required: false },
          offset: { type: "number", description: "Pagination offset", required: false }
        }
      },
      {
        name: "search_libraries",
        description: "Search libraries by name. Returns: [{libraryID, name, libraryType}]",
        category: "retrieval",
        parameters: {
          q: { type: "string", description: "Library name search query", required: true },
          limit: { type: "number", description: "Maximum results to return", required: false },
          offset: { type: "number", description: "Pagination offset", required: false }
        }
      },
      {
        name: "search_library",
        description: "Search the Zotero library with advanced parameters including boolean operators, relevance scoring, fulltext search, and pagination. Returns: {query, pagination, searchTime, results: [{key, title, creators, date, attachments: [{key, filename, filePath, contentType, linkMode}], fulltextMatch: {query, mode, attachments: [{snippet, score}], notes: [{snippet, score}]}}], searchFeatures, version}",
        category: "search",
        parameters: {
          libraryID: { type: "number", description: "Optional target Zotero library ID. Defaults to the user library when omitted.", required: false },
          q: { type: "string", description: "General search query", required: false },
          title: { type: "string", description: "Title search", required: false },
          titleOperator: { 
            type: "string", 
            enum: ["contains", "exact", "startsWith", "endsWith", "regex"],
            description: "Title search operator",
            required: false
          },
          yearRange: { type: "string", description: "Year range (e.g., '2020-2023')", required: false },
          fulltext: { type: "string", description: "Full-text search in attachments and notes", required: false },
          fulltextMode: { 
            type: "string", 
            enum: ["attachment", "note", "both"],
            description: "Full-text search mode: 'attachment' (PDFs only), 'note' (notes only), 'both' (default)",
            required: false 
          },
          fulltextOperator: { 
            type: "string", 
            enum: ["contains", "exact", "regex"],
            description: "Full-text search operator (default: 'contains')",
            required: false 
          },
          relevanceScoring: { type: "boolean", description: "Enable relevance scoring", required: false },
          sort: { 
            type: "string", 
            enum: ["relevance", "date", "title", "year"],
            description: "Sort order",
            required: false
          },
          limit: { type: "number", description: "Maximum results to return", required: false },
          offset: { type: "number", description: "Pagination offset", required: false }
        },
        examples: [
          { query: { q: "machine learning" }, description: "Basic text search" },
          { query: { title: "deep learning", titleOperator: "contains" }, description: "Title-specific search" },
          { query: { yearRange: "2020-2023", sort: "relevance" }, description: "Year-filtered search with relevance sorting" },
          { query: { fulltext: "neural networks", fulltextMode: "attachment" }, description: "Full-text search in PDF attachments only" },
          { query: { fulltext: "methodology", fulltextMode: "both", fulltextOperator: "exact" }, description: "Exact full-text search in both attachments and notes" }
        ]
      },
      {
        name: "search_annotations",
        description: "Search all notes, PDF annotations and highlights with smart content processing",
        category: "search",
        parameters: {
          libraryID: { type: "number", description: "Optional target Zotero library ID. Defaults to the user library when omitted.", required: false },
          q: { type: "string", description: "Search query for content, comments, and tags", required: false },
          type: { 
            type: "string", 
            enum: ["note", "highlight", "annotation", "ink", "text", "image"],
            description: "Filter by annotation type",
            required: false
          },
          detailed: { type: "boolean", description: "Return detailed content (default: false for preview)", required: false },
          limit: { type: "number", description: "Maximum results (preview: 20, detailed: 50)", required: false },
          offset: { type: "number", description: "Pagination offset", required: false }
        },
        examples: [
          { query: { q: "important findings" }, description: "Search annotation content" },
          { query: { type: "highlight", detailed: true }, description: "Get detailed highlights" }
        ]
      },
      {
        name: "get_item_details",
        description: "Get detailed information for a specific item including metadata, abstract, attachments info, notes, and tags but not fulltext content. Returns: {key, title, creators, date, itemType, publicationTitle, volume, issue, pages, DOI, url, abstractNote, tags, notes: [note_content], attachments: [{key, title, path, contentType, filename, url, linkMode, hasFulltext, size}]}",
        category: "retrieval",
        parameters: {
          libraryID: { type: "number", description: "Optional target Zotero library ID. Defaults to the user library when omitted.", required: false },
          itemKey: { type: "string", description: "Unique item key", required: true }
        },
        examples: [
          { query: { itemKey: "ABCD1234" }, description: "Get item by key" }
        ]
      },
      {
        name: "get_annotation_by_id",
        description: "Get complete content of a specific annotation by ID",
        category: "retrieval",
        parameters: {
          annotationId: { type: "string", description: "Annotation ID", required: true }
        }
      },
      {
        name: "get_annotations_batch",
        description: "Get complete content of multiple annotations by IDs",
        category: "retrieval",
        parameters: {
          ids: { 
            type: "array", 
            items: { type: "string" },
            description: "Array of annotation IDs",
            required: true
          }
        }
      },
      {
        name: "get_item_pdf_content",
        description: "Extract text content from PDF attachments",
        category: "retrieval",
        parameters: {
          itemKey: { type: "string", description: "Item key", required: true },
          page: { type: "number", description: "Specific page number (optional)", required: false }
        }
      },
      {
        name: "get_collections",
        description: "Get list of all collections in the library",
        category: "collections",
        parameters: {
          libraryID: { type: "number", description: "Optional target Zotero library ID. Defaults to the user library when omitted.", required: false },
          limit: { type: "number", description: "Maximum results to return", required: false },
          offset: { type: "number", description: "Pagination offset", required: false }
        }
      },
      {
        name: "search_collections",
        description: "Search collections by name",
        category: "collections",
        parameters: {
          libraryID: { type: "number", description: "Optional target Zotero library ID. Defaults to the user library when omitted.", required: false },
          q: { type: "string", description: "Collection name search query", required: true },
          limit: { type: "number", description: "Maximum results to return", required: false },
          offset: { type: "number", description: "Pagination offset", required: false }
        }
      },
      {
        name: "get_collection_details",
        description: "Get detailed information about a specific collection",
        category: "collections",
        parameters: {
          collectionKey: { type: "string", description: "Collection key", required: true },
          libraryID: { type: "number", description: "Optional target Zotero library ID. Defaults to the user library when omitted.", required: false }
        }
      },
      {
        name: "get_collection_items",
        description: "Get items in a specific collection",
        category: "collections",
        parameters: {
          collectionKey: { type: "string", description: "Collection key", required: true },
          libraryID: { type: "number", description: "Optional target Zotero library ID. Defaults to the user library when omitted.", required: false },
          limit: { type: "number", description: "Maximum results to return", required: false },
          offset: { type: "number", description: "Pagination offset", required: false }
        }
      },
      {
        name: "get_item_fulltext",
        description: "Get comprehensive fulltext content from item including attachments, notes, abstracts, and webpage snapshots. Returns: {itemKey, title, itemType, abstract, fulltext: {attachments: [{attachmentKey, filename, filePath, contentType, type, content, length, extractionMethod}], notes: [{noteKey, title, content, htmlContent, length, dateModified}], webpage: {url, filename, filePath, content, length, type}, total_length}, metadata: {extractedAt, sources}}",
        category: "fulltext",
        parameters: {
          itemKey: { type: "string", description: "Item key", required: true },
          attachments: { type: "boolean", description: "Include attachment content (default: true)", required: false },
          notes: { type: "boolean", description: "Include notes content (default: true)", required: false },
          webpage: { type: "boolean", description: "Include webpage snapshots (default: true)", required: false },
          abstract: { type: "boolean", description: "Include abstract (default: true)", required: false }
        },
        examples: [
          { query: { itemKey: "ABCD1234" }, description: "Get all fulltext content for an item" },
          { query: { itemKey: "ABCD1234", attachments: true, notes: false }, description: "Get only attachment content" }
        ]
      },
      {
        name: "get_attachment_content",
        description: "Extract text content from a specific attachment (PDF, HTML, text files). Returns: {attachmentKey, filename, filePath, contentType, type, content, length, extractionMethod, extractedAt}",
        category: "fulltext",
        parameters: {
          attachmentKey: { type: "string", description: "Attachment key", required: true },
          format: { type: "string", enum: ["json", "text"], description: "Response format (default: json)", required: false }
        }
      },
      {
        name: "search_fulltext",
        description: "Search within fulltext content of items with context and relevance scoring",
        category: "fulltext",
        parameters: {
          libraryID: { type: "number", description: "Optional target Zotero library ID. Defaults to the user library when omitted.", required: false },
          q: { type: "string", description: "Search query", required: true },
          itemKeys: { type: "array", items: { type: "string" }, description: "Limit search to specific items (optional)", required: false },
          contextLength: { type: "number", description: "Context length around matches (default: 200)", required: false },
          maxResults: { type: "number", description: "Maximum results to return (default: 50)", required: false },
          caseSensitive: { type: "boolean", description: "Case sensitive search (default: false)", required: false }
        },
        examples: [
          { query: { q: "machine learning" }, description: "Search for 'machine learning' in all fulltext" },
          { query: { q: "neural networks", maxResults: 10, contextLength: 100 }, description: "Limited context search" }
        ]
      },
      {
        name: "get_item_abstract",
        description: "Get the abstract/summary of a specific item",
        category: "retrieval",
        parameters: {
          libraryID: { type: "number", description: "Optional target Zotero library ID. Defaults to the user library when omitted.", required: false },
          itemKey: { type: "string", description: "Item key", required: true },
          format: { type: "string", enum: ["json", "text"], description: "Response format (default: json)", required: false }
        }
      }
    ],
    endpoints: {
      mcp: {
        "/mcp": {
          method: "POST",
          description: "MCP protocol endpoint for AI clients",
          contentType: "application/json",
          protocol: "MCP 2024-11-05"
        }
      },
      rest: {
        "/ping": {
          method: "GET",
          description: "Health check endpoint",
          response: "text/plain"
        },
        "/mcp/status": {
          method: "GET", 
          description: "MCP server status and capabilities",
          response: "application/json"
        },
        "/capabilities": {
          method: "GET",
          description: "This endpoint - comprehensive API documentation",
          response: "application/json"
        },
        "/help": {
          method: "GET",
          description: "Alias for /capabilities",
          response: "application/json"
        },
        "/test/mcp": {
          method: "GET",
          description: "MCP integration testing endpoint",
          response: "application/json"
        }
      }
    },
    usage: {
      gettingStarted: {
        mcp: {
          description: "Connect via MCP protocol",
          steps: [
            "Configure MCP client to connect to this server",
            "Use streamable HTTP transport",
            "Send MCP requests to /mcp endpoint",
            "Available tools will be listed via tools/list method"
          ]
        },
        rest: {
          description: "Use REST API directly", 
          examples: [
            "GET /capabilities - Get this documentation",
            "GET /ping - Health check",
            "GET /mcp/status - Check MCP server status"
          ]
        }
      },
      authentication: "None required for local connections",
      rateLimit: "No rate limiting currently implemented",
      cors: "CORS headers not currently set"
    },
    timestamp: new Date().toISOString(),
    status: this.mcpServer ? "ready" : "mcp-disabled"
  };
}
}

// 进程诊断 - 记录 HttpServer 单例创建时机
try {
  const runtime = Cc["@mozilla.org/xre/app-info;1"]?.getService(Ci.nsIXULRuntime) as any;
  ztoolkit.log(`[HttpServer] Singleton created - PID: ${runtime?.processID}, processType: ${runtime?.processType}`);
} catch (e) { /* ignore */ }

export const httpServer = new HttpServer();
