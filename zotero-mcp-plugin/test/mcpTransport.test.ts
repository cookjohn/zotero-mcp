import { expect } from "chai";
import { requestsEventStream } from "../src/modules/mcpTransport.ts";

describe("MCP event stream negotiation", function () {
  it("recognizes mixed lists, repeated headers and media parameters", function () {
    for (const accept of [
      "Accept: text/event-stream",
      "ACCEPT:\tapplication/json, Text/Event-Stream; q=0.5",
      "Accept: application/json\r\nAccept:text/event-stream; charset=utf-8",
    ]) {
      expect(requestsEventStream("GET", "/mcp", `GET /mcp HTTP/1.1\r\n${accept}`))
        .to.equal(true);
    }
  });

  it("preserves browser discovery and respects a zero weight", function () {
    for (const headers of [
      "",
      "Accept: */*",
      "Accept: text/html, application/json",
      "X-Accept: text/event-stream",
      "Accept: text/event-streaming",
      "Accept: text/event-stream; q=0.00, */*",
      "Accept: text/event-stream;Q=0",
    ]) {
      expect(requestsEventStream("GET", "/mcp", headers)).to.equal(false);
    }
  });

  it("does not intercept tool calls or the status endpoint", function () {
    const headers = "Accept: application/json, text/event-stream";
    expect(requestsEventStream("POST", "/mcp", headers)).to.equal(false);
    expect(requestsEventStream("GET", "/mcp/status", headers)).to.equal(false);
  });
});
