import { expect } from "chai";
import {
  loadOcrConfig,
  isValidOcrLanguageList,
  OCR_DEFAULTS,
  OCR_PREFS,
} from "../src/modules/ocr/ocrConfig.ts";

const PREFIX = "extensions.zotero.zotero-mcp-plugin";

function prefs(values: Record<string, unknown>): (key: string) => unknown {
  return (key) => values[key.substring(PREFIX.length + 1)];
}

describe("loadOcrConfig", function () {
  it("is disabled when no preference is set", function () {
    const cfg = loadOcrConfig(prefs({}));
    expect(cfg.enabled).to.equal(false);
    expect(cfg.provider).to.equal(OCR_DEFAULTS.provider);
    expect(cfg.timeoutMs).to.equal(OCR_DEFAULTS.timeoutSeconds * 1000);
    expect(cfg.maxFileSizeBytes).to.equal(
      OCR_DEFAULTS.maxFileSizeMB * 1024 * 1024,
    );
    expect(cfg.deepseek.endpoint).to.equal(OCR_DEFAULTS.deepseekEndpoint);
    expect(cfg.deepseek.apiKey).to.equal("");
    expect(cfg.ocrmypdf.languages).to.equal("eng");
    expect(cfg.ocrmypdf.executable).to.equal("");
  });

  it("only enables OCR for an explicit true", function () {
    expect(
      loadOcrConfig(prefs({ [OCR_PREFS.enabled]: true })).enabled,
    ).to.equal(true);
    expect(
      loadOcrConfig(prefs({ [OCR_PREFS.enabled]: "true" })).enabled,
    ).to.equal(false);
    expect(loadOcrConfig(prefs({ [OCR_PREFS.enabled]: 1 })).enabled).to.equal(
      false,
    );
    expect(
      loadOcrConfig(prefs({ [OCR_PREFS.enabled]: false })).enabled,
    ).to.equal(false);
  });

  it("disables OCR for an unknown provider and accepts ocrmypdf", function () {
    expect(
      loadOcrConfig(prefs({ [OCR_PREFS.provider]: "acme", [OCR_PREFS.enabled]: true })).enabled,
    ).to.equal(false);
    expect(
      loadOcrConfig(prefs({ [OCR_PREFS.provider]: "ocrmypdf" })).provider,
    ).to.equal("ocrmypdf");
  });

  it("clamps timeout and file size to sane bounds", function () {
    const cfg = loadOcrConfig(
      prefs({
        [OCR_PREFS.timeoutSeconds]: 5,
        [OCR_PREFS.maxFileSizeMB]: 99999,
      }),
    );
    expect(cfg.timeoutMs).to.equal(30 * 1000);
    expect(cfg.maxFileSizeBytes).to.equal(2048 * 1024 * 1024);

    const cfg2 = loadOcrConfig(
      prefs({
        [OCR_PREFS.timeoutSeconds]: 99999,
        [OCR_PREFS.maxFileSizeMB]: 0,
      }),
    );
    expect(cfg2.timeoutMs).to.equal(3600 * 1000);
    expect(cfg2.maxFileSizeBytes).to.equal(1 * 1024 * 1024);
  });

  it("reads provider settings and trims strings", function () {
    const cfg = loadOcrConfig(
      prefs({
        [OCR_PREFS.deepseekApiKey]: "  sk-test  ",
        [OCR_PREFS.deepseekEndpoint]: "https://example.test/v1/tools/ocr",
        [OCR_PREFS.ocrmypdfExecutable]: " /usr/local/bin/ocrmypdf ",
        [OCR_PREFS.ocrmypdfLanguages]: "eng+chi_sim",
        [OCR_PREFS.timeoutSeconds]: "120",
      }),
    );
    expect(cfg.deepseek.apiKey).to.equal("sk-test");
    expect(cfg.deepseek.endpoint).to.equal("https://example.test/v1/tools/ocr");
    expect(cfg.ocrmypdf.executable).to.equal("/usr/local/bin/ocrmypdf");
    expect(cfg.ocrmypdf.languages).to.equal("eng+chi_sim");
    expect(cfg.timeoutMs).to.equal(120 * 1000);
  });

  it("validates Tesseract language lists", function () {
    expect(isValidOcrLanguageList("eng")).to.equal(true);
    expect(isValidOcrLanguageList("eng+chi_sim")).to.equal(true);
    expect(isValidOcrLanguageList("chi_tra+eng+deu")).to.equal(true);
    expect(isValidOcrLanguageList("")).to.equal(false);
    expect(isValidOcrLanguageList("eng --force-ocr")).to.equal(false);
    expect(isValidOcrLanguageList("eng;rm")).to.equal(false);
    expect(isValidOcrLanguageList("eng+")).to.equal(false);
  });
});
