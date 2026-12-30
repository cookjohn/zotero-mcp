# Zotero MCP - Model Context Protocol Integration for Zotero

Zotero MCP is an open-source project designed to seamlessly integrate powerful AI capabilities with the leading reference management tool, Zotero, through the Model Context Protocol (MCP). This project consists of two core components: a Zotero plugin and an MCP server, which work together to provide AI assistants (like Claude) with the ability to interact with your local Zotero library.
_This README is also available in: [:cn: 简体中文](./README-zh.md) | :gb: English._
[![GitHub](https://img.shields.io/badge/GitHub-zotero--mcp-blue?logo=github)](https://github.com/cookjohn/zotero-mcp)
[![Zotero target versions 7–11](https://img.shields.io/badge/Zotero-7--11-green?style=flat-square&logo=zotero&logoColor=CC2936)](https://www.zotero.org)
[![Node.js](https://img.shields.io/badge/Node.js-22-green)](https://nodejs.org)
[![Plugin CI](https://github.com/cookjohn/zotero-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/cookjohn/zotero-mcp/actions/workflows/ci.yml)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-blue)](https://www.typescriptlang.org)
[![Version](https://img.shields.io/badge/Version-1.10.0-brightgreen)]()
[![EN doc](https://img.shields.io/badge/Document-English-blue.svg)](README.md)
[![中文文档](https://img.shields.io/badge/文档-中文-blue.svg)](README-zh.md)

---
## Fork us on Wechat
 | MP | Forum |
| :--- | :---: |
| ![Reading PDF](./IMG/MP.jpg) | ![Contact us](./IMG/0320.jpg) |
## 📚 Project Overview

The Zotero MCP server is a tool server based on the Model Context Protocol that provides seamless integration with the Zotero reference management system for AI applications like Claude Desktop. Through this server, AI assistants can:

- 🔍 **Smart Search**: Multi-dimensional library search (title/creator/year/tags/fulltext/semantic) with boolean operators and relevance scoring
- 📖 **Content Extraction**: Extract PDF full-text, notes, abstracts, webpage snapshots with fine-grained mode control
- 📝 **Annotation Analysis**: Search and analyze PDF highlights and annotations by color, tags, and keywords
- 📂 **Collection Browsing**: Browse and search collection hierarchies, retrieve items within collections
- 🧠 **Semantic Search**: AI-powered concept matching via embedding vectors, discover related literature across languages
- ✏️ **Write Operations**: Create notes, manage tags, update metadata, create new items and attach PDFs
- 💾 **Full-text Database**: Access and search cached PDF full-text content

This enables AI assistants to help you with literature reviews, citation management, content analysis, annotation organization, knowledge base management, and more.

### Acknowledgment

The semantic-search dialog UI is adapted from [ZotSeek](https://github.com/introfini/ZotSeek) by José Fernandes, Copyright (c) 2025 José Fernandes, and is used under the MIT License.

The semantic-search toolbar icon is an SVGRepo asset ([svgrepo.com](https://svgrepo.com)), distributed under the SVG Repo License / CC0 Public Domain Dedication.

## 🚀 Project Structure

This project now features a **unified architecture** with an integrated MCP server:

- **`zotero-mcp-plugin/`**: A Zotero plugin with **integrated MCP server** that communicates directly with AI clients via Streamable HTTP protocol
- **`IMG/`**: Screenshots and documentation images
- **`README.md`** / **`README-zh.md`**: Documentation files

**Unified Architecture:**
```
AI Client ↔ Streamable HTTP ↔ Zotero Plugin (with integrated MCP server)
```

This eliminates the need for a separate MCP server process, providing a more streamlined and efficient integration.

---

## 🚀 Quick Start Guide

This guide is intended to help general users quickly configure and use Zotero MCP, enabling your AI assistant to work seamlessly with your Zotero library.

### 1. Installation (For General Users)

**What is Zotero MCP?**

Simply put, Zotero MCP is a bridge connecting your AI client (like Cherry Studio, Gemini CLI, Claude Desktop, etc.) and your local Zotero reference management software. It allows your AI assistant to directly search, query, and cite references from your Zotero library, greatly enhancing academic research and writing efficiency.

**Two-Step Quick Start:**

1.  **Install the Plugin**:
    *   Go to the project's [Releases Page](https://github.com/cookjohn/zotero-mcp/releases) to download the latest `zotero-mcp-plugin-X.Y.Z.xpi` file.
    *   In Zotero, install the `.xpi` file via `Tools -> Add-ons`.
    *   Restart Zotero.

2.  **Configure the Plugin**:
    *   In Zotero's `Preferences -> Zotero MCP Plugin` tab, configure your connection settings:
        - **Enable Server**: Start the integrated MCP server
        - **Port**: Default is `23120` (you can change this if needed)
        - **Generate Client Configuration**: Click this button to get configuration for your AI client

---

### 2. Connect to AI Clients

**Important**: The Zotero plugin now includes an **integrated MCP server** that uses the Streamable HTTP protocol. No separate server installation is needed.

#### Streamable HTTP Connection

The plugin accepts MCP requests over HTTP POST. A browser GET shows endpoint information. A GET requesting `text/event-stream` returns `405` because the plugin does not offer a standalone SSE stream.

For troubleshooting, set `extensions.zotero.zotero-mcp-plugin.mcp.server.trace` to `true` in Zotero's Config Editor to log individual requests. By default the server summarizes traffic once per active minute.

1. **Enable Server** in the Zotero plugin preferences
2. **Generate Client Configuration** by clicking the button in plugin preferences
3. **Copy the generated configuration** to your AI client

#### Supported AI Clients

The plugin's configuration generator covers Codex CLI, Claude Code, Claude Desktop, Cline, Continue.dev, Cursor, Cherry Studio, Gemini CLI, Chatbox, WorkBuddy, Trae AI and Qwen Code, plus any client that speaks Streamable HTTP:

- **Native Streamable HTTP clients** (Codex CLI, Claude Code, Cherry Studio, Gemini CLI, Chatbox, …): connect to `http://127.0.0.1:<port>/mcp` directly.
- **Clients without native HTTP support** (Claude Desktop, Cursor, Cline, Continue.dev, …): use the `mcp-remote` bridge (`npx mcp-remote http://127.0.0.1:<port>/mcp`).
- **Custom implementations**: Streamable HTTP protocol

For detailed client-specific configuration instructions, see the [Chinese README](./README-zh.md).

---

## 👨‍💻 Developer Guide

### Prerequisites

- **Zotero** 7–11 for builds from this branch
- **Node.js** 22.13 or newer for development and unit tests
- **npm** or **yarn**
- **Git**

### Step 1: Install and Configure the Zotero Plugin

1.  Download the versioned `.xpi` from [Releases](https://github.com/cookjohn/zotero-mcp/releases/latest). The source ZIP is for development.
2.  Install it in Zotero via `Tools -> Add-ons`.
3.  Enable the server in `Preferences -> Zotero MCP Plugin`.

### Step 2: Development Setup

1.  Clone the repository:
    ```bash
    git clone https://github.com/cookjohn/zotero-mcp.git
    cd zotero-mcp
    ```
    
2.  Set up the plugin development environment:
    ```bash
    cd zotero-mcp-plugin
    npm install
    npm run build
    ```
    
3.  Load the plugin in Zotero:
    ```bash
    # For development with auto-reload
    npm run start
    
    # Or install the built .xpi file manually
    npm run build
    ```

### Step 3: Connect AI Clients (Development)

The plugin includes an integrated MCP server that uses Streamable HTTP:

1.  **Enable the server** in Zotero plugin preferences
2.  **Generate client configuration** using the plugin's built-in generator
3.  **Configure your AI client** with the generated Streamable HTTP configuration

Example configuration for Claude Desktop, which reaches HTTP servers through `mcp-remote`:
```json
{
  "mcpServers": {
    "zotero-mcp": {
      "command": "npx",
      "args": ["mcp-remote", "http://127.0.0.1:23120/mcp"],
      "env": {}
    }
  }
}
```
Clients with native Streamable HTTP support (Codex CLI, Claude Code, Cherry Studio, Gemini CLI, …) connect to `http://127.0.0.1:23120/mcp` directly. The plugin's **Generate Client Configuration** button produces the matching snippet for each client.

---

## 🧩 Features

### `zotero-mcp-plugin` Features

-   **Integrated MCP Server**: Built-in MCP server using Streamable HTTP protocol, no separate process needed
-   **Advanced Search Engine**: Full-text search with boolean operators, relevance scoring, filtering by title, creator, year, tags, item type, and more
-   **Unified Content Extraction**: Extract content from PDFs, attachments, notes, abstracts, webpage snapshots with four modes (minimal/preview/standard/complete)
-   **Smart Annotation System**: Search and retrieve PDF highlights, annotations, and notes by color, tags, and keywords with intelligent ranking
-   **Collection Management**: Browse, search collection hierarchies, get collection details, subcollections, and item lists
-   **Semantic Search**: AI-powered semantic search using embedding vectors
    - Provider presets for OpenAI, Google Gemini, Alibaba Cloud Bailian, Zhipu AI, OpenRouter, SiliconFlow, Voyage AI, NVIDIA NIM and Ollama, plus any OpenAI-compatible endpoint (custom)
    - Vector indexing with SQLite-vec storage
    - Index status column in main library view
    - Collection/item context menu for index management
-   **Write Operations**: Create/modify notes, manage tags, update metadata fields, create new items and reparent standalone PDFs
-   **Full-text Database**: Cached PDF full-text database with list, search, get, and stats operations
-   **Standalone Attachment Management**: Search and manage standalone PDF items without parent metadata
-   **Client Configuration Generator**: Automatically generates configuration for various AI clients
-   **Security**: Local-only operation ensuring complete data privacy
-   **User-Friendly**: Easy configuration through Zotero preferences interface

---
## 📸 Screenshots

Here are some screenshots demonstrating the functionality of Zotero MCP:

| Feature | Screenshot |
| :--- | :---: |
| **Feature Demonstration** | ![Feature Demonstration](./IMG/功能说明.png) |
| **Literature Search** | ![Literature Search](./IMG/文献检索.png) |
| **Viewing Metadata** | ![Viewing Metadata](./IMG/元数据查看.png) |
| **Full-text Reading 1** | ![Full-text Reading 1](./IMG/全文读取1.png) |
| **Full-text Reading 2** | ![Full-text Reading 2](./IMG/全文读取2.png) |
| **Searching Attachments (Gemini CLI)** | ![Searching Attachments](./IMG/geminicli-附件检索.png) |
| **Reading PDF (Gemini CLI)** | ![Reading PDF](./IMG/geminicli-pdf读取.png) |

---


## 🔧 API Reference (MCP Tools)

The integrated MCP server provides **32 tools** in 6 categories. Write operations and semantic search can be switched off in the plugin preferences. The six tools in section 5 and the three semantic tools are then left out of `tools/list`; the five collection write tools in section 2 stay listed but reject calls while writes are off.

Every tool accepts an optional `libraryID` (number) to target a specific Zotero library; it defaults to the user library.

### 1. Search & Query (10 tools)

#### `get_libraries`
List all Zotero libraries available in the current client with minimal metadata. Params: `limit`, `offset`.

#### `search_libraries`
Search libraries by name. Params: `q` (required), `limit`, `offset`.

#### `search_library`
Advanced library search. All given conditions must match; results are paginated and `pagination.total` is the number of matches.
- `q`, `title`, `titleOperator` (contains/exact/startsWith/endsWith/regex), `creator`, `yearRange` (e.g. `"2020-2023"`, `"2020-"`, `"-2023"`, `"2020"`; items without a date are left out)
- `tags` (string array), `tagMode` (any/all/none), `collection` (only items filed directly in that collection)
- `fulltext`, `fulltextMode` (attachment/note/both), `fulltextOperator` (contains/exact/regex)
- `itemType`, `includeAttachments` ("true"/"false"; not needed with `itemType="attachment"`)
- `mode` (minimal/preview/standard/complete), `relevanceScoring`
- `sort` (relevance/date/title/year/creator/dateAdded/dateModified), `direction` (asc/desc), `limit`, `offset`

#### `search_annotations`
Search notes and the annotations in PDFs, EPUBs and snapshots by words, colors or tags. At least one of `q`, `colors` or `tags` is required.
- `q`: the whole phrase ranks first, then entries with more of its words. Highlighted text, comments, notes and tags are searched. Without `q` the newest entries come first.
- `itemKeys`, `types` (note/highlight/annotation/ink/text/image), `colors`, `tags`, `minRelevance` (0–1, default 0.1; only applies when `q` is given), `mode`, `maxTokens`, `limit` (default 15), `offset`

`text` is a sticky note on a page and `annotation` an underline or text box. When `metadata.pagination` has a `nextOffset`, pass it as `offset` to continue.

#### `search_fulltext`
Find a phrase in the text of attachments, notes and abstracts, with the surrounding context.
- `q` (required), `itemKeys`, `mode`, `contextLength`, `maxResults`, `caseSensitive`
- `start`: continue a search of a large library. When `coverage.complete` is false, pass `coverage.nextStart`.

Phrases are found across line breaks, and across the spaces that PDF extraction leaves inside Chinese or Japanese words. PDF matches include the `page`, which `get_content` accepts as `pages`. A search of the whole library reads the text Zotero has indexed; `coverage` says what it could not search. Pass `itemKeys` to also search the pages of long PDFs that Zotero did not index.

#### `search_collections`
Search collections of all levels by name. Params: `q` (required), `limit`, `offset`.

#### `get_item_details`
Get the metadata of one item: fields, creators, tags, collections, attachments and the beginning of its notes. Params: `itemKey` (required), `mode`. `get_annotations` returns the notes in full.

#### `get_annotations`
Get the notes and annotations of one item in reading order: highlights with their comments, sticky notes, underlines and more, from PDFs, EPUBs and snapshots. One of `itemKey`, `annotationId` or `annotationIds` is required.
- `itemKey`: key of an item, or of one attachment to get only its annotations
- `annotationId`, `annotationIds`: fetch specific annotations by id
- `types` (default: all with text, a comment or tags), `colors`, `tags`
- `mode` (characters per entry), `maxTokens`, `limit`, `offset`; when `metadata.pagination` has a `nextOffset`, pass it as `offset`

#### `get_item_abstract`
Get item abstract/summary. Params: `itemKey` (required), `format` (json/text).

#### `get_content`
Read the text of PDFs, EPUBs, webpage snapshots, text files, notes and abstracts.
- `itemKey` or `attachmentKey` (one is required), `include` (pdf/attachments/notes/abstract/webpage), `format` (json/text)
- `mode`: how much to return per text, from its beginning: minimal (500 characters), preview (1.5K), standard (3K), complete (everything; texts over 300K characters are continued)
- `offset`, `limit`: read a long text in parts. Pass the returned `nextOffset` as `offset` to continue.
- `pages`: read specific PDF pages, such as `"5"` or `"3-7"`. Pages count from the start of the file.

Attachments without readable text are listed in `metadata.skippedAttachments` with the reason. EPUBs need to be indexed by Zotero first.

### 2. Collection Management (9 tools)

The four read-only tools are always available. The five write tools (`create_collection`, `update_collection`, `delete_collection`, `add_items_to_collection`, `remove_items_from_collection`) require **Write Operations** to be enabled in the preferences — the switch is off by default, and calls are rejected while it is off.

Lists come as `results` with `pagination`. When it has a `nextOffset`, pass it as `offset` to continue.

#### `get_collections`
Get the top-level collections, the children of `parentCollection`, or with `recursive` the whole tree. Params: `parentCollection`, `recursive`, `mode`, `limit`, `offset`.

#### `get_collection_details`
Get details of a specific collection. Params: `collectionKey` (required).

#### `get_collection_items`
List the items of a collection with title, creators, year, publication, DOI and tags. Params: `collectionKey` (required), `fields` (return these fields instead, such as `["abstractNote"]`), `limit`, `offset`.

#### `get_subcollections`
Get subcollections. Params: `collectionKey` (required), `limit`, `offset`, `recursive`.

#### `create_collection`
Create a collection, optionally nested under a parent. Params: `name` (required), `parentCollection` (omit for a top-level collection).

#### `update_collection`
Rename or move a collection. Params: `collectionKey` (required), `name` (new name), `parentCollection` (key of the new parent; `""` moves to top level).

#### `delete_collection`
Delete a collection. **Destructive.** By default the items are only removed from the collection, not deleted; set `deleteItems` to `true` to also send them to Trash. Params: `collectionKey` (required), `deleteItems` (default false).

#### `add_items_to_collection`
Add items to a collection. Params: `collectionKey` (required), `itemKeys` (required, array).

#### `remove_items_from_collection`
Remove items from a collection; the items stay in the library. Params: `collectionKey` (required), `itemKeys` (required, array).

### 3. Semantic Search (3 tools, can be disabled in preferences)

Under **Semantic Search → Index**, the PDF character limit applies separately to each attachment. It defaults to 50,000 characters. Set it to `0` for unlimited text. Rebuild the index to apply a change to previously indexed PDFs. Larger limits can increase embedding costs.

**NVIDIA NIM embedding configuration**

- Select provider **NVIDIA NIM** (`https://integrate.api.nvidia.com/v1`).
- Recommended default model: `nvidia/nemotron-3.5-embed-1b` (native 2048 dimensions, same as the retired `nvidia/nemotron-3-embed-1b`). Alternative: `nvidia/nemotron-3.5-embed-8b` (native 4096 dimensions; rebuild the index after switching).
- Asymmetric NVIDIA models (Nemotron embed / NV-EmbedQA families) automatically receive `input_type: "query"` for search queries and `input_type: "passage"` when indexing. Symmetric models (e.g. GTE/GTR) are sent without `input_type`.
- If you previously used `nvidia/nemotron-3-embed-1b`, set the model to `nvidia/nemotron-3.5-embed-1b`, test the connection and rebuild the index. The old and new models have equal dimensions but may produce incompatible vectors. Opening preferences leaves your saved model unchanged.
- HTTP 410 Gone means the model has been retired; choose a supported model and rebuild the index.

#### `semantic_search`
AI-powered semantic search using embedding vectors. Finds conceptually related content even without exact keyword matches.
- `query` (required), `topK` (default 10, max 200), `minScore` (default 0.1), `language` (zh/en/all, default all: the language of the query does not matter), `rerank` (boolean, defaults to the setting)

**Reranking is optional and off by default.** Enable *Rerank Search Results* in the semantic search settings and enter any Cohere/Jina-compatible `/rerank` service and model. Vector search then supplies the candidates (30 items by default) and the rerank model orders them. Each search sends the query plus the titles and matching passages of the candidates to that service, which may charge for it. In reranked results `score` is the rerank relevance and `vectorScore` the embedding similarity. `metadata.rerank` reports whether reranking was applied. If the service fails, results keep the vector order.

#### `find_similar`
Find items semantically similar to a given item.
- `itemKey` (required, must be indexed), `topK` (default 5, max 200), `minScore` (default 0.3)

#### `semantic_status`
Get semantic search service status and index statistics. No parameters required.

**What is indexed:** the regular items of My Library with title, abstract, PDF, EPUB and plain-text attachments and PDF annotations. Notes, web snapshots and group libraries are not. Updating the index picks up changed items, new annotations and replaced files. Items in the trash are hidden from the results, and erased items are removed from the index.

The index belongs to one embedding model. After switching to another model, searches and updates ask you to rebuild the index, because vectors of different models cannot be compared. If the API fails, a build started in the settings pauses and can be resumed; one started from a menu or in the background ends, and the next one continues with the remaining items.

**OCR for scanned PDFs is experimental and off by default.** Enable *OCR for Scanned PDFs* in the semantic search settings to recognize image-only PDFs when indexing or reading content. PDFs with extractable text skip OCR.

- **DeepSeek OCR** uploads the PDF to the cloud and requires a DeepSeek API key. DeepSeek bills per recognized page and [limits each file to 100 MiB and 1,000 pages](https://api-docs.deepseek.com/guides/ocr/).
- **OCRmyPDF** runs locally. Install OCRmyPDF, Tesseract, Ghostscript and the language packs you need. Leave the executable path blank to use `ocrmypdf` from PATH.

The plugin caches recognized text per attachment. Use *Clear OCR Cache* in settings to remove it. If OCR fails, the plugin skips the scan with a warning and continues indexing the item. Rebuild the semantic index to include previously indexed scans.

### 4. Full-text Database (1 tool)

#### `fulltext_database`
Access cached full-text content database (read-only).
- `action` (required: list/search/get/stats), `query`, `itemKeys`, `limit`

`search` ranks all matching items by the number of matches and reports `totalMatches`. The database holds the text saved when semantic indexing ran. To search the whole library, use `search_fulltext`.

### 5. Write Operations (6 tools, off by default — enable in preferences)

These six tools are hidden from `tools/list` until **Write Operations** is enabled in the plugin preferences (off by default); the five collection write tools in section 2 stay listed but reject calls while it is off. `semantic_search`, `find_similar` and `semantic_status` are likewise hidden when semantic search is disabled.

#### `write_note`
Create or modify Zotero notes. Supports Markdown auto-conversion to HTML.
- `action` (required: create/update/append), `parentKey`, `noteKey`, `content` (required), `tags`

#### `write_tag`
Add, remove, or replace tags on items.
- `action` (required: add/remove/set), `itemKey` (required), `tags` (required)

#### `write_metadata`
Update metadata fields on items (title, abstract, date, DOI, creators, etc.).
- `itemKey` (required), `fields`, `creators`

#### Upload a file from another computer

When the file is on the client machine, enable writes and use an authenticated tunnel to Zotero's loopback port. Send the raw file with a known length to `POST /mcp/attachments?parentKey=ABCD2345&fileName=paper.pdf`. Replace the example key with a regular parent item's key and URL-encode the filename. Optional parameters are `libraryID` and `title`. A successful upload returns HTTP 201 and the new `attachmentKey`.

The default file limit is 50 MiB (`extensions.zotero.zotero-mcp-plugin.upload.maxBytes`). Only loopback connections without an Origin header are accepted, even when remote access is enabled.

#### `write_item`
Create new items, reparent existing attachments, or import local files as attachments.
- `action` (required: create/reparent/import), `itemType`, `fields`, `creators`, `tags`, `attachmentKeys`, `filePath`, `title`, `linkMode` (import: `imported_file` copies into Zotero storage, `linked_file` links in place — personal library only), `libraryID`
- `parentKey`: for `reparent`, the target parent item
- `parentItemKey`: for `import`, the item to attach the file to

#### `add_by_identifier`
Import items by identifier (DOI, arXiv, ISBN, PMID, ADS bibcode) using Zotero's native resolvers — the same pipeline as the desktop "magic wand", including translator metadata and automatic attachment fetching.
- `identifiers` (required, array of strings — one identifier per entry, e.g. `["10.1109/ICRA48891.2023.10160731", "arXiv:2304.00464"]`; prefix bare arXiv numbers with `arXiv:`)
- `collectionKey`, `saveAttachments` (default true), `skipExisting` (default true), `fileExisting` (default false), `titleDuplicates` (flag/skip/off, default flag), `dryRun`, `delayMs` (default 500), `async`, `jobID`

#### `trash_item`
Move one or more items to Zotero Trash. Items stay recoverable until the user empties Trash; permanent deletion is not supported (`permanent` is rejected).
- `itemKeys` (required, array of item keys; deduplicated), `libraryID`

### 6. Citation & Bibliography (3 tools)

#### `export_bibliography`
Export one or more Zotero items as BibLaTeX/BibTeX (or CSL-JSON/CSL-YAML) entries powered by the zotero-better-bibtex (BBT) plugin. Requires Better BibTeX to be installed and running in Zotero.
- `itemKeys` (required), `format` (biblatex/bibtex/csljson/cslyaml), `libraryID`

#### `get_citation`
Generate a formatted reference (bibliography entry) or in-text citation for one or more items using a CSL citation style. If no style is specified, uses the Zotero default Quick Copy style. Works without Better BibTeX.
- `itemKeys` (required), `style`, `contentType` (html/text), `mode` (bibliography/citation), `libraryID`

#### `list_citation_styles`
List CSL citation styles available in Zotero (for use with `get_citation`).
- `filter`

---

## 🔌 External Tool Registration API

Other Zotero plugins can register custom MCP tools that are exposed through this plugin's MCP server. This allows third-party plugins to extend the AI-accessible toolset without running their own HTTP server.

### How It Works

1. Your plugin calls `Zotero.ZoteroMCP.api.registerTool(...)` to register a tool.
2. The tool appears in `tools/list` alongside built-in tools.
3. When an AI client calls the tool, the MCP server dispatches the call to your handler.
4. On disable/uninstall, call `Zotero.ZoteroMCP.api.unregisterTool(...)` or `unregisterAllTools(pluginID)`.

### API Methods

| Method | Description |
|---|---|
| `registerTool(def)` | Register a custom MCP tool. Throws on invalid input or name collision. |
| `unregisterTool(name)` | Unregister a tool by name. Returns `true` if removed. |
| `unregisterAllTools(pluginID)` | Unregister all tools from a specific plugin. Returns count removed. |
| `getRegisteredTools()` | List registered tools (readonly, handler excluded). |
| `isToolRegistered(name)` | Check if a tool name is already registered. |
| `onToolListChanged(cb)` | Subscribe to tool list changes. Returns an unsubscribe function. |

### Tool Definition

```typescript
{
  name: string;           // Unique, matches /^[a-z][a-z0-9_]*$/, must not collide with built-in tools
  description: string;    // Shown to AI clients
  inputSchema: object;    // JSON Schema for input parameters
  handler: (args: any) => Promise<any> | any;  // Called when AI invokes the tool
  pluginID?: string;      // Optional: your plugin ID (for bulk cleanup)
  enabled?: boolean;      // Optional: visibility toggle (default: true)
}
```

### Example (from another plugin)

```javascript
// Register a custom MCP tool from your Zotero plugin
const mcp = Zotero.ZoteroMCP;
if (mcp && mcp.api && mcp.api.registerTool) {
  mcp.api.registerTool({
    name: 'my_plugin_count_items',
    description: 'Count items in the Zotero library by type',
    inputSchema: {
      type: 'object',
      properties: {
        itemType: { type: 'string', description: 'Filter by item type (e.g. journalArticle)' }
      }
    },
    handler: async (args) => {
      const items = await Zotero.Items.getAll(Zotero.Libraries.userLibraryID);
      const filtered = args.itemType
        ? items.filter(i => i.itemType === args.itemType)
        : items;
      return { total: filtered.length, itemType: args.itemType || 'all' };
    },
    pluginID: 'my-plugin@example.com'
  });
}
```

### Cleanup on Uninstall

```javascript
// In your plugin's shutdown hook:
const mcp = Zotero.ZoteroMCP;
if (mcp && mcp.api && mcp.api.unregisterAllTools) {
  mcp.api.unregisterAllTools('my-plugin@example.com');
}
```

### Notes

- Tool names must not collide with built-in tools (see list above). Use a prefix like `my_plugin_*`.
- The registry survives MCP server restarts (e.g. port changes). Tools registered before the server starts will appear once it does.
- Handler errors are caught and returned as MCP error responses — no need to wrap in try/catch.
- Results are JSON-serialised and wrapped in MCP `text` content automatically.
- External tools are **not** covered by this plugin's "Enable write operations" switch. If your tool modifies the library, gate it in your own plugin.
- Registrations live in this plugin's memory. They are dropped when Zotero MCP is disabled, updated or reloaded, so register again whenever `Zotero.ZoteroMCP.api` becomes available.

---

## 🤝 Contributing

See the [contribution guide](CONTRIBUTING.md) for setup, testing and pull requests. Use titles such as `fix(mcp): handle empty tool responses` for both commits and PRs.

## 📄 License

This project is licensed under the [MIT License](./LICENSE).

## 🙏 Acknowledgements

-   [Zotero](https://www.zotero.org/) - An excellent open-source reference management tool.
-   [Model Context Protocol](https://modelcontextprotocol.org/) - The protocol for AI tool integration.
-   [![Using Zotero Plugin Template](https://img.shields.io/badge/Using-Zotero%20Plugin%20Template-blue?style=flat-square&logo=github)](https://github.com/windingwind/zotero-plugin-template)
Contact us 
![Contact us](./IMG/0320.jpg)
