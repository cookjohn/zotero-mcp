import { expect } from "chai";
import {
  negotiateProtocolVersion,
  unsupportedProtocolVersion,
} from "../src/modules/mcpProtocol.ts";

describe("MCP protocol version", function () {
  it("agrees on the version the client asks for", function () {
    for (const version of ["2025-11-25", "2025-06-18", "2024-11-05"]) {
      expect(negotiateProtocolVersion(version)).to.equal(version);
    }
  });

  it("offers newer clients the newest version", function () {
    expect(negotiateProtocolVersion("2026-07-28")).to.equal("2025-11-25");
  });

  it("never offers a version that is newer than the client", function () {
    // 2025-03-26 requires batches, which the server refuses
    expect(negotiateProtocolVersion("2025-03-26")).to.equal("2024-11-05");
    for (const version of ["2024-10-07", "1.0", "", undefined, 20251125]) {
      expect(negotiateProtocolVersion(version), String(version)).to.equal("2024-11-05");
    }
  });

  it("recognizes headers it cannot follow", function () {
    const read = (value: string) =>
      unsupportedProtocolVersion(`POST /mcp HTTP/1.1\r\nmcp-protocol-version: ${value}\r\nHost: x`);
    for (const version of ["2025-11-25", "2025-03-26", "2024-10-07", ""]) {
      expect(read(version), version).to.equal(undefined);
    }
    expect(read("2026-07-28")).to.equal("2026-07-28");
    expect(read("latest")).to.equal("latest");
    expect(unsupportedProtocolVersion("POST /mcp HTTP/1.1\r\nHost: x")).to.equal(undefined);
  });
});
