pref("mcp.server.enabled", true);
pref("mcp.server.port", 23120);
pref("mcp.server.allowRemote", false);
pref("write.enabled", false);
pref("semantic.enabled", true);
pref("semantic.autoUpdate", false);
pref("upload.maxBytes", 52428800);
pref("semantic.maxFullTextLength", 50000);
// Optional OCR for PDFs without a text layer (#136). Disabled by default;
// enabling it may upload PDFs to a cloud API (DeepSeek) or run a local tool.
pref("ocr.enabled", false);
pref("ocr.provider", "deepseek");
pref("ocr.timeoutSeconds", 300);
pref("ocr.maxFileSizeMB", 100);
pref("ocr.deepseek.apiKey", "");
pref("ocr.deepseek.endpoint", "https://api.deepseek.com/v1/tools/ocr");
pref("ocr.deepseek.purpose", "text_recognition");
pref("ocr.ocrmypdf.executable", "");
pref("ocr.ocrmypdf.languages", "eng");
