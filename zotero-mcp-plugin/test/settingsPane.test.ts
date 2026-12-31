import { expect } from "chai";
import { config } from "../package.json";

declare const L10nRegistry: any;

const Z = Zotero as any;
const PREFIX = "extensions.zotero.zotero-mcp-plugin.";
const EMBEDDING = [
  "apiBase",
  "apiKey",
  "model",
  "dimensions",
  "timeoutSeconds",
  "rpm",
  "tpm",
  "costPer1M",
];
const FTL = [`${config.addonRef}-addon.ftl`, `${config.addonRef}-preferences.ftl`];

async function until<T>(read: () => T | null | undefined | false, what: string): Promise<T> {
  for (let i = 0; i < 200; i++) {
    const value = read();
    if (value) return value;
    await Z.Promise.delay(50);
  }
  throw new Error(`Timed out waiting for ${what}`);
}

describe("Settings pane", function () {
  this.timeout(30000);

  let window: any;
  const field = (id: string) =>
    window.document.querySelector(`#zotero-prefpane-${config.addonRef}-${id}`);
  const pref = (key: string) => Z.Prefs.get(PREFIX + key, true);
  const enter = (id: string, value: string) => {
    const input = field(id);
    input.value = value;
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
    input.dispatchEvent(new window.Event("change", { bubbles: true }));
  };

  before(async function () {
    const pane = await until(
      () => Z.PreferencePanes.pluginPanes.find((p: any) => p.pluginID === config.addonID),
      "the pane to be registered",
    );
    for (const key of EMBEDDING) Z.Prefs.clear(`${PREFIX}embedding.${key}`, true);
    window = Z.Utilities.Internal.openPreferences(pane.id);
    await until(() => window.document?.querySelector("#client-type-select"), "the pane");
    // Zotero fills bound inputs after the scripts of the pane
    await until(() => field("embedding-rpm")?.value, "the values");
    await Z.Promise.delay(500);
  });

  after(function () {
    window?.close();
    for (const key of EMBEDDING) Z.Prefs.clear(`${PREFIX}embedding.${key}`, true);
  });

  it("shows the defaults of settings that were never changed", function () {
    const shown = Object.fromEntries(
      ["api-base", "api-key", "model", "dimensions", "timeout", "rpm", "tpm", "cost"].map(
        (id) => [id, field(`embedding-${id}`).value],
      ),
    );
    expect(shown).to.deep.equal({
      "api-base": "https://api.openai.com/v1",
      "api-key": "",
      model: "text-embedding-3-small",
      dimensions: "",
      timeout: "30",
      rpm: "60",
      tpm: "150000",
      cost: "0.02",
    });
    expect(field("max-tokens").value).to.equal("10000");
    expect(field("content-mode").value).to.equal("standard");
  });

  it("does not switch semantic search off by being opened", function () {
    expect(pref("semantic.enabled")).to.equal(true);
    expect(field("semantic-enabled").checked).to.equal(true);
    expect(field("write-enabled").checked).to.equal(false);
  });

  it("uses the shown defaults after only the key was entered", function () {
    enter("embedding-api-key", " sk-test ");
    expect(pref("embedding.apiKey")).to.equal("sk-test");
    expect(pref("embedding.apiBase")).to.equal("https://api.openai.com/v1");
    expect(pref("embedding.model")).to.equal("text-embedding-3-small");
    expect(pref("embedding.dimensions"), "not chosen by the user").to.equal(undefined);
  });

  it("drops another service's key when AI API is chosen, and keeps its own", function () {
    const choose = (provider: string) => {
      const select = field("embedding-provider");
      select.value = provider;
      select.dispatchEvent(new window.Event("change", { bubbles: true }));
    };
    enter("embedding-api-key", "sk-other");
    choose("openrouter");
    expect(pref("embedding.apiKey")).to.equal("sk-other");
    choose("aiapi-network");
    expect(pref("embedding.apiBase")).to.equal("https://api.aiapi.network/v1");
    expect(field("embedding-api-key").value).to.equal("");
    expect(pref("embedding.apiKey") || "").to.equal("");
    enter("embedding-api-key", "aiapi-key");
    choose("aiapi-network");
    expect(pref("embedding.apiKey")).to.equal("aiapi-key");
    enter("embedding-api-key", "");
  });

  it("returns to the default address when the field is cleared", function () {
    enter("embedding-api-base", "http://localhost:11434/v1");
    expect(pref("embedding.apiBase")).to.equal("http://localhost:11434/v1");
    enter("embedding-api-base", "");
    expect(field("embedding-api-base").value).to.equal("https://api.openai.com/v1");
  });

  it("keeps 0 as unlimited and returns to the default when cleared", function () {
    enter("embedding-rpm", "0");
    expect(String(pref("embedding.rpm"))).to.equal("0");
    expect(field("embedding-rpm").value).to.equal("0");
    enter("embedding-rpm", "");
    expect(String(pref("embedding.rpm"))).to.equal("60");
    expect(field("embedding-rpm").value).to.equal("60");
  });

  it("does not save limits outside the range of the field", function () {
    enter("custom-max-notes", "7");
    expect(pref("custom.maxNotes")).to.equal(7);
    for (const value of ["", "0", "5000"]) {
      enter("custom-max-notes", value);
      expect(pref("custom.maxNotes"), value).to.equal(7);
      expect(field("custom-max-notes").value, value).to.equal("7");
    }
    enter("custom-max-notes", "15");
  });

  it("generates a configuration and a guide for every client", async function () {
    const doc = window.document;
    const select = doc.querySelector("#client-type-select");
    const port = String(pref("mcp.server.port"));
    doc.querySelector("#server-name-input").value = "my zotero";
    const results: Record<string, { config: string; guide: string }> = {};
    for (const item of select.querySelectorAll("menuitem")) {
      select.value = item.getAttribute("value");
      doc.querySelector("#generate-config-button").click();
      results[select.value] = {
        config: doc.querySelector("#config-output").textContent,
        guide: doc.querySelector("#config-guide").textContent,
      };
    }
    expect(Object.keys(results)).to.have.length(13);
    for (const [client, { config: text, guide }] of Object.entries(results)) {
      expect(text, client).to.include(`http://127.0.0.1:${port}/mcp`);
      expect(guide, client).to.include(text);
      // Fluent gives the identifier back when a message is missing or broken
      expect(guide, client).not.to.match(/zotero-mcp-plugin-|-instructions|config-guide-/);
      expect(guide, client).not.to.match(/localhost:|get_item_fulltext|\{\s*\$/);
    }
    expect(results["claude-code"].config).to.equal(
      `claude mcp add --transport http my-zotero http://127.0.0.1:${port}/mcp`,
    );
    expect(results["claude-code"].guide).to.include("claude mcp remove my-zotero");
    expect(results.codex.config).to.equal(
      `[mcp_servers."my zotero"]\nurl = "http://127.0.0.1:${port}/mcp"`,
    );
    expect(results.codex.guide).to.include(
      `codex mcp add my-zotero --url http://127.0.0.1:${port}/mcp`,
    );
  });

  it("has the texts in every language", function () {
    const messages = [
      "codex-cli-instructions",
      "claude-code-instructions",
      "config-guide-tools-list",
      "config-guide-server-endpoint",
      "pref-config-generate-failed",
      "pref-copied",
      "pref-copy-failed",
    ];
    // "de" is the code Zotero uses; it maps our de-DE folder to it
    for (const locale of ["en-US", "zh-CN", "de", "es-ES", "fr-FR", "ja-JP"]) {
      const [bundle] = L10nRegistry.getInstance().generateBundlesSync([locale], FTL);
      for (const id of messages) {
        const message = bundle?.getMessage(`${config.addonRef}-${id}`);
        expect(message?.value, `${locale} ${id}`).to.be.ok;
        const errors: unknown[] = [];
        const text = bundle.formatPattern(
          message.value,
          { port: "23120", serverName: "zotero-mcp", error: "reason" },
          errors,
        );
        expect(errors, `${locale} ${id}`).to.deep.equal([]);
        if (id.endsWith("-instructions")) expect(text.trimEnd(), locale).to.match(/═$/);
      }
    }
  });
});
