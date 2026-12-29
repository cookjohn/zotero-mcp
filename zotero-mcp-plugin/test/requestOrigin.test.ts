import { expect } from "chai";
import { isForeignOrigin } from "../src/modules/requestOrigin.ts";

const request = (origin?: string) =>
  "POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:23120" +
  (origin === undefined ? "" : `\r\nOrigin: ${origin}`);

describe("isForeignOrigin", function () {
  it("lets clients without an Origin, local pages and app origins through", function () {
    expect(isForeignOrigin(request())).to.equal(false);
    for (const origin of [
      "http://localhost:6274",
      "http://127.0.0.1:3000",
      "http://[::1]:3000",
      "https://app.localhost",
      "vscode-webview://abc",
      "chrome-extension://abc",
      "app://obsidian.md",
    ]) {
      expect(isForeignOrigin(request(origin)), origin).to.equal(false);
    }
  });

  it("refuses web pages, look-alike hosts and null", function () {
    for (const origin of [
      "https://example.com",
      "http://localhost.example.com",
      "http://127.0.0.1.example.com",
      "http://192.168.1.5:8080",
      "null",
      "",
      "http://",
    ]) {
      expect(isForeignOrigin(request(origin)), origin).to.equal(true);
    }
  });

  it("reads the header only, whatever its case", function () {
    expect(isForeignOrigin("POST /mcp?x=Origin: HTTP/1.1")).to.equal(false);
    expect(isForeignOrigin("POST / HTTP/1.1\r\norigin: https://a.b")).to.equal(true);
  });
});
