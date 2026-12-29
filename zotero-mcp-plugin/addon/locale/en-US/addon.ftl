startup-begin = Addon is loading
startup-finish = Addon is ready
menuitem-label = Zotero MCP Plugin: Helper Examples
menupopup-label = Zotero MCP Plugin: Menupopup
menuitem-submenulabel = Zotero MCP Plugin
menuitem-filemenulabel = Zotero MCP Plugin: File Menuitem
prefs-title = Zotero MCP Plugin
prefs-table-title = Title
prefs-table-detail = Detail
tabpanel-lib-tab-label = Lib Tab
tabpanel-reader-tab-label = Reader Tab

# Client Configuration Instructions
codex-cli-instructions =
    ══════════════════════════════════════════════════════════
      Codex CLI MCP Configuration Guide
    ══════════════════════════════════════════════════════════

    ▶ Method 1: CLI Command (Recommended)
    ──────────────────────────────────────────────────────────
       codex mcp add {$serverName} --url http://127.0.0.1:{$port}/mcp

    ▶ Method 2: TOML Configuration File
    ──────────────────────────────────────────────────────────
       1. Open ~/.codex/config.toml
       2. Append the generated TOML snippet
       3. Save and restart the Codex CLI session

    ▶ Verification
    ──────────────────────────────────────────────────────────
       1. Use 'codex mcp list' to confirm the server is registered; its URL must be listed
       2. Run a prompt that uses a Zotero tool

    ▶ Prerequisites
    ──────────────────────────────────────────────────────────
       ✓ Zotero must be running
       ✓ MCP plugin server must be enabled

    ══════════════════════════════════════════════════════════

claude-code-instructions =
    ══════════════════════════════════════════════════════════
      Claude Code MCP Configuration Guide
    ══════════════════════════════════════════════════════════

    ▶ Add the server (run the command above)
    ──────────────────────────────────────────────────────────
       claude mcp add --transport http {$serverName} http://127.0.0.1:{$port}/mcp

       To make it available in all projects:
       claude mcp add --transport http --scope user {$serverName} http://127.0.0.1:{$port}/mcp

    ▶ Manage the server
    ──────────────────────────────────────────────────────────
       List servers:   claude mcp list
       Show details:   claude mcp get {$serverName}
       Remove it:      claude mcp remove {$serverName}
       Check status:   /mcp (inside Claude Code)

    ▶ Scopes
    ──────────────────────────────────────────────────────────
       --scope local    this project only (default)
       --scope project  shared with the team through .mcp.json
       --scope user     all your projects

    ▶ Prerequisites
    ──────────────────────────────────────────────────────────
       ✓ Zotero must be running
       ✓ MCP plugin server must be enabled
       ✓ Start a new Claude Code session after adding the server

    ══════════════════════════════════════════════════════════

claude-desktop-instructions =
    ══════════════════════════════════════════════════════════
      Claude Desktop MCP Configuration Guide
    ══════════════════════════════════════════════════════════

    ▶ Configuration File Location
    ──────────────────────────────────────────────────────────
       Windows: %APPDATA%\Claude\claude_desktop_config.json
       macOS: ~/Library/Application Support/Claude/claude_desktop_config.json
       Linux: ~/.config/claude/claude_desktop_config.json

    ▶ Configuration Steps
    ──────────────────────────────────────────────────────────
       1. Copy the generated JSON config to config file
       2. Restart Claude Desktop application
       3. Or add in Settings > Developer > MCP Servers

    ▶ Prerequisites
    ──────────────────────────────────────────────────────────
       ✓ Node.js required (for npx mcp-remote)
       ✓ Zotero must be running
       ✓ MCP server must be enabled

    ▶ Troubleshooting
    ──────────────────────────────────────────────────────────
       • Connection failed: Check if Zotero is running
       • npx error: Ensure Node.js is installed
       • Config not applied: Restart Claude Desktop

    ══════════════════════════════════════════════════════════

cline-vscode-instructions =
    ══════════════════════════════════════════════════════════
      Cline (VS Code) MCP Configuration Guide
    ══════════════════════════════════════════════════════════

    ▶ Method 1: Via UI
    ──────────────────────────────────────────────────────────
       1. Click 'Configure MCP Servers' at bottom of Cline panel
       2. Or click 'MCP Servers' icon in top navigation
       3. Select 'Installed' tab
       4. Click 'Advanced MCP Settings' link
       5. Paste config into JSON file

    ▶ Method 2: Direct Config Edit
    ──────────────────────────────────────────────────────────
       Config location: ~/Library/Application Support/Code/User/globalStorage/saoudrizwan.claude-dev/settings/cline_mcp_settings.json

    ▶ Prerequisites
    ──────────────────────────────────────────────────────────
       ✓ Node.js required
       ✓ Zotero must be running
       ✓ alwaysAllow: ["*"] auto-approves tool calls

    ══════════════════════════════════════════════════════════

continue-dev-instructions =
    ══════════════════════════════════════════════════════════
      Continue.dev MCP Configuration Guide
    ══════════════════════════════════════════════════════════

    ▶ Configuration File Location
    ──────────────────────────────────────────────────────────
       JSON: ~/.continue/config.json
       YAML: ~/.continue/config.yaml

    ▶ Configuration Steps
    ──────────────────────────────────────────────────────────
       1. Merge config into experimental.modelContextProtocolServers
       2. Save configuration file
       3. Reload Continue extension

    ▶ Prerequisites
    ──────────────────────────────────────────────────────────
       ✓ Node.js required
       ✓ Zotero must be running

    ══════════════════════════════════════════════════════════

cursor-instructions =
    ══════════════════════════════════════════════════════════
      Cursor MCP Configuration Guide
    ══════════════════════════════════════════════════════════

    ▶ Configuration File Location
    ──────────────────────────────────────────────────────────
       Global config: ~/.cursor/mcp.json
       Project config: .cursor/mcp.json (in project root)

    ▶ Configuration Steps
    ──────────────────────────────────────────────────────────
       1. Add generated JSON config to mcp.json
       2. Save file
       3. Restart Cursor editor

    ▶ Prerequisites
    ──────────────────────────────────────────────────────────
       ✓ Node.js required
       ✓ Zotero must be running

    ▶ Troubleshooting
    ──────────────────────────────────────────────────────────
       • Tools not showing: Try restarting Cursor
       • Connection timeout: Check if Zotero is running

    ══════════════════════════════════════════════════════════

cherry-studio-instructions =
    ══════════════════════════════════════════════════════════
      Cherry Studio MCP Configuration Guide
    ══════════════════════════════════════════════════════════

    ▶ Configuration Steps
    ──────────────────────────────────────────────────────────
       1. Open Cherry Studio application
       2. Go to Settings > MCP Servers
       3. Click 'Add Server' button
       4. Select 'Import from JSON'
       5. Paste generated configuration
       6. Save and return to chat page

    ▶ Notes
    ──────────────────────────────────────────────────────────
       ✓ Uses streamableHttp transport type
       ✓ Ensure MCP is enabled in chat page
       ✓ Zotero must be running

    ══════════════════════════════════════════════════════════

gemini-cli-instructions =
    ══════════════════════════════════════════════════════════
      Gemini CLI MCP Configuration Guide
    ══════════════════════════════════════════════════════════

    ▶ Configuration File Location
    ──────────────────────────────────────────────────────────
       Global config: ~/.gemini/settings.json
       Project config: .gemini/settings.json

    ▶ Configuration Steps
    ──────────────────────────────────────────────────────────
       1. Add generated config to settings.json
       2. Use /mcp command to verify server

    ▶ Configuration Options
    ──────────────────────────────────────────────────────────
       • httpUrl: HTTP endpoint address
       • timeout: Request timeout in milliseconds
       • trust: true to skip tool confirmation prompts

    ▶ Prerequisites
    ──────────────────────────────────────────────────────────
       ✓ Zotero must be running
       ✓ No additional dependencies required

    ══════════════════════════════════════════════════════════

workbuddy-instructions =
    ══════════════════════════════════════════════════════════
      WorkBuddy MCP Configuration Guide
    ══════════════════════════════════════════════════════════

    ▶ Configuration Steps
    ──────────────────────────────────────────────────────────
       1. Open WorkBuddy and locate the MCP server settings (mcp.json)
       2. Add the generated config to the mcpServers section
       3. Save and restart WorkBuddy

    ▶ Prerequisites
    ──────────────────────────────────────────────────────────
       • Node.js must be installed (the config uses npx mcp-remote)
       • Zotero must be running with the MCP server enabled

chatbox-instructions =
    ══════════════════════════════════════════════════════════
      Chatbox MCP Configuration Guide
    ══════════════════════════════════════════════════════════

    ▶ Configuration Steps
    ──────────────────────────────────────────────────────────
       1. Open Chatbox application
       2. Go to Settings > MCP Server Configuration
       3. Add generated config to MCP config file
       4. Ensure MCP functionality is enabled
       5. Test connection
       6. Save settings and restart Chatbox

    ▶ Prerequisites
    ──────────────────────────────────────────────────────────
       ✓ Node.js required
       ✓ Zotero must be running

    ══════════════════════════════════════════════════════════

trae-ai-instructions =
    ══════════════════════════════════════════════════════════
      Trae AI MCP Configuration Guide
    ══════════════════════════════════════════════════════════

    ▶ Configuration Steps
    ──────────────────────────────────────────────────────────
       1. Press Ctrl+U to open Agents panel
       2. Click gear icon (AI Management)
       3. Select MCP > Configure Manually
       4. Paste generated JSON configuration
       5. Click Confirm
       6. Restart Trae application
       7. Select MCP server from Agents list

    ▶ Prerequisites
    ──────────────────────────────────────────────────────────
       ✓ Node.js required
       ✓ Zotero must be running

    ══════════════════════════════════════════════════════════

custom-http-instructions =
    ══════════════════════════════════════════════════════════
      Generic HTTP MCP Client Configuration
    ══════════════════════════════════════════════════════════

    ▶ Configuration Options
    ──────────────────────────────────────────────────────────
       • transport.type: "http"
       • transport.endpoint: MCP server address
       • transport.method: "POST"

    ▶ Usage
    ──────────────────────────────────────────────────────────
       1. Adjust config format per client requirements
       2. Ensure client supports HTTP MCP transport
       3. Use curl POST to /mcp endpoint to verify connection

    ▶ Prerequisites
    ──────────────────────────────────────────────────────────
       ✓ Zotero must be running
       ✓ Client must support Streamable HTTP transport

    ══════════════════════════════════════════════════════════

config-guide-header = # {$clientName} MCP Configuration Guide

config-guide-server-info = ## Server Information
config-guide-server-name = - **Server Name**: {$serverName}
config-guide-server-port = - **Port**: {$port}
config-guide-server-endpoint = - **Endpoint**: http://127.0.0.1:{$port}/mcp

config-guide-json-header = ## Configuration Snippet
config-guide-steps-header = ## Configuration Steps
config-guide-tools-header = ## Available Tools
config-guide-tools-list = 
    - search_library - Search Zotero library
    - get_item_details - Get item details
    - get_content - Get item full text content
    - search_fulltext - Full text search
    - get_collections - Get collections list
    - search_annotations - Search annotations and highlights
    - And more...

config-guide-troubleshooting-header = ## Troubleshooting
config-guide-troubleshooting-list = 
    1. Ensure Zotero is running
    2. Ensure MCP server is enabled and running on specified port
    3. Check firewall settings
    4. Verify configuration file format is correct

config-guide-generated-time = Generated at: {$time}

# Context menu for semantic indexing
menu-semantic-index = Update Semantic Index
menu-semantic-index-selected = Index Selected Items
menu-semantic-index-all = Index All Items
menu-semantic-clear-selected = Clear Selected Items Index
menu-semantic-clear-selected-confirm = Are you sure you want to clear the semantic index for the selected items?
menu-semantic-clear-selected-done = Index cleared for
menu-semantic-items = items
menu-semantic-index-started = Semantic indexing started
menu-semantic-index-completed = Indexing completed
menu-semantic-index-busy = An index build is already running, please wait for it to finish
menu-semantic-index-error = Semantic indexing failed
menu-semantic-index-no-collection = Please select a collection
menu-semantic-index-no-items = No indexable items

# Collection context menu
menu-collection-semantic-index = Semantic Index
menu-collection-build-index = Build Index
menu-collection-rebuild-index = Rebuild Index
menu-collection-clear-index = Clear Index
menu-collection-clear-confirm = Are you sure you want to clear the semantic index for this collection?
menu-collection-index-cleared = Index cleared

# Semantic search dialog
# Every key below is referenced by searchDialog.xhtml or semanticSearchDialog.ts.
semantic-search-title = Semantic Search
semantic-search-tooltip = Open semantic search
semantic-search-placeholder = Search your indexed library by meaning…
semantic-search-btn = Search
semantic-searching = Searching…
semantic-enter-query = Please enter a search query.
semantic-search-hint = Double-click a result to locate it in Zotero
semantic-search-close = Close
semantic-no-results = No results found
semantic-search-error = Search failed: { $error }
semantic-search-score = Score
semantic-search-creators = Creators
semantic-search-year = Year
semantic-query-label = Search:
semantic-query-number = Query { $n }:
semantic-query-add-tooltip = Add another query for AND/OR combination
semantic-query-remove-tooltip = Remove this query
semantic-mode-label = Mode:
semantic-mode-hybrid = 🔗 Hybrid (Recommended)
semantic-mode-semantic = 🧠 Semantic Only
semantic-mode-keyword = 🔤 Keyword Only
semantic-mode-hint-hybrid = Match type: 🔗 both searches · 🧠 AI match · 🔤 keyword match
semantic-mode-hint-semantic = Match type: 🧠 AI-powered semantic matching
semantic-mode-hint-keyword = Match type: 🔤 keyword matching only
semantic-granularity-label = Results:
semantic-granularity-section = By Section
semantic-granularity-location = By Location
semantic-granularity-location-hint = One row per matching passage. The location column shows the paragraph index inside the indexed text, not a PDF page number.
semantic-operator-using = using
semantic-formula-minimum = Minimum
semantic-formula-product = Product
semantic-formula-average = Average
semantic-match-both = — results must match both queries
semantic-match-any = — results can match either query
semantic-column-title = Title
semantic-column-location = Location
semantic-column-type = Type
semantic-stat-match = Match type stats:
semantic-stat-semantic = Semantic
semantic-stat-keyword = Keyword
semantic-stat-both = Both
semantic-stat-found = Found { $count } items (from { $matches } matches)
semantic-save-collection = Save Results as Collection
semantic-saved-collection = Saved { $count } items to collection: { $name }
semantic-save-failed = Failed to save collection: { $error }
semantic-open-selected = Open Selected
semantic-untitled = Untitled
semantic-table-error = Table init error: { $error }
semantic-disabled = Semantic search is disabled in the plugin preferences.
menu-find-similar = Find Similar Documents
server-start-failed = The MCP server could not start on port { $port }. Is the port already in use?
