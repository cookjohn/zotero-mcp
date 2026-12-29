import { expect } from "chai";
import { MCPSettingsService } from "../src/modules/mcpSettingsService.ts";
import { readLimit, readNumber } from "../src/modules/settingValue.ts";

const PREFIX = "extensions.zotero.zotero-mcp-plugin.";

describe("Setting values", function () {
  it("keeps 0 and reads numbers stored as text", function () {
    expect(readNumber(0, 60)).to.equal(0);
    expect(readNumber("0", 60)).to.equal(0);
    expect(readNumber("0.13", 0.02)).to.equal(0.13);
  });

  it("falls back for unset, blank and unreadable values", function () {
    for (const value of [undefined, null, "", "  ", "undefined", NaN]) {
      expect(readNumber(value, 60), String(value)).to.equal(60);
    }
  });

  it("accepts -1 as no limit, but not 0", function () {
    expect(readLimit(-1, 10)).to.equal(-1);
    expect(readLimit("25", 10)).to.equal(25);
    for (const value of [0, -5, "", undefined]) expect(readLimit(value, 10)).to.equal(10);
  });
});

describe("Content settings", function () {
  const scope = globalThis as any;
  const original = { Zotero: scope.Zotero, ztoolkit: scope.ztoolkit };
  let prefs: Map<string, unknown>;

  beforeEach(function () {
    prefs = new Map();
    scope.ztoolkit = { log: () => {} };
    scope.Zotero = {
      Prefs: {
        get: (key: string) => prefs.get(key),
        set: (key: string, value: unknown) => prefs.set(key, value),
      },
    };
  });

  after(function () {
    Object.assign(scope, original);
  });

  it("stores the defaults without replacing values of the user", function () {
    prefs.set(`${PREFIX}content.mode`, "complete");
    MCPSettingsService.initializeDefaults();
    expect(prefs.get(`${PREFIX}content.mode`)).to.equal("complete");
    expect(prefs.get(`${PREFIX}ai.maxTokens`)).to.equal(10000);
    expect(prefs.get(`${PREFIX}custom.maxNotes`)).to.equal(15);
  });

  it("uses the limits of the named mode, else those of the setting", function () {
    prefs.set(`${PREFIX}content.mode`, "minimal");
    expect(MCPSettingsService.getContentLimits()).to.include({
      mode: "minimal",
      maxContentLength: 500,
    });
    expect(MCPSettingsService.getContentLimits("complete").maxContentLength).to.equal(-1);
    for (const mode of ["unknown", "constructor"]) {
      expect(MCPSettingsService.getContentLimits(mode)).to.include({
        mode: "standard",
        maxContentLength: 3000,
      });
    }
  });

  it("ignores custom limits left behind by a cleared field", function () {
    prefs.set(`${PREFIX}content.mode`, "custom");
    prefs.set(`${PREFIX}custom.maxNotes`, 0);
    prefs.set(`${PREFIX}custom.maxAttachments`, 3);
    prefs.set(`${PREFIX}custom.maxContentLength`, -1);
    prefs.set(`${PREFIX}custom.includeWebpage`, false);
    expect(MCPSettingsService.getContentLimits()).to.deep.equal({
      mode: "custom",
      maxContentLength: -1,
      maxAttachments: 3,
      maxNotes: 15,
      maxAnnotationsPerRequest: 50,
      includeWebpage: false,
      enableCompression: true,
    });
  });
});
