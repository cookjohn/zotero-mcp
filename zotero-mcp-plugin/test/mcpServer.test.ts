import { expect } from "chai";

const Z = Zotero as any;
const PREFIX = "extensions.zotero.zotero-mcp-plugin.";

// Talks to the server of the installed plugin
describe("MCP server", function () {
  this.timeout(15000);

  const address = () => `http://127.0.0.1:${Z.Prefs.get(`${PREFIX}mcp.server.port`, true)}`;
  const post = (method: string, params: unknown = {}, headers: Record<string, string> = {}) =>
    fetch(`${address()}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify({ jsonrpc: "2.0", id: 7, method, params }),
    });
  const call = async (method: string, params?: unknown, headers?: Record<string, string>) =>
    (await (await post(method, params, headers)).json()) as any;

  before(async function () {
    for (let i = 0; i < 100; i++) {
      try {
        if ((await fetch(`${address()}/ping`)).ok) return;
      } catch {
        await Z.Promise.delay(100);
      }
    }
    throw new Error("The server did not start");
  });

  after(function () {
    Z.Prefs.clear(`${PREFIX}write.enabled`, true);
  });

  it("agrees on a version and declares only what it offers", async function () {
    const { result } = await call("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "test", version: "1" },
    });
    expect(result.protocolVersion).to.equal("2025-06-18");
    expect(result.capabilities).to.deep.equal({ tools: {} });
    expect((await call("initialize", { protocolVersion: "2024-11-05" })).result.protocolVersion)
      .to.equal("2024-11-05");
  });

  it("sends clients of newer versions back to initialize", async function () {
    const headers = { "MCP-Protocol-Version": "2026-07-28" };
    const refused = await post("server/discover", {}, headers);
    expect(refused.status).to.equal(400);
    const { id, error } = (await refused.json()) as any;
    expect(id).to.equal(7);
    expect(error.data).to.deep.equal({
      supported: ["2025-11-25", "2025-06-18", "2024-11-05"],
      requested: "2026-07-28",
    });
    const initialized = await call("initialize", { protocolVersion: "2026-07-28" }, headers);
    expect(initialized.result.protocolVersion).to.equal("2025-11-25");
    const version = { "MCP-Protocol-Version": "2025-11-25" };
    expect((await call("tools/list", {}, version)).result.tools).to.not.be.empty;
  });

  it("documents the tools that clients get", async function () {
    const names = async () => ({
      listed: (await call("tools/list")).result.tools.map((tool: any) => tool.name),
      documented: ((await (await fetch(`${address()}/capabilities`)).json()) as any).tools.map(
        (tool: any) => tool.name,
      ),
    });
    Z.Prefs.set(`${PREFIX}write.enabled`, false, true);
    const readOnly = await names();
    expect(readOnly.documented).to.deep.equal(readOnly.listed);
    expect(readOnly.listed).to.include("get_content").and.not.include("write_note");

    Z.Prefs.set(`${PREFIX}write.enabled`, true, true);
    const writing = await names();
    expect(writing.documented).to.deep.equal(writing.listed);
    expect(writing.listed).to.include("write_note");
  });

  it("documents the arguments of a tool", async function () {
    const { tools } = (await (await fetch(`${address()}/capabilities`)).json()) as any;
    const { parameters } = tools.find((tool: any) => tool.name === "get_item_details");
    expect(parameters.itemKey).to.include({ type: "string", required: true });
    expect(parameters.libraryID).to.include({ required: false });
  });

  it("passes its own integration test", async function () {
    const { testResults } = (await (await fetch(`${address()}/test/mcp`)).json()) as any;
    expect(testResults.summary.failed, JSON.stringify(testResults.tests)).to.equal(0);
  });
});
