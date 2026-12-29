startup-begin = Chargement de l'extension
startup-finish = L'extension est prete
menuitem-label = Plugin Zotero MCP : Exemples d'aide
menupopup-label = Plugin Zotero MCP : Menu contextuel
menuitem-submenulabel = Plugin Zotero MCP
menuitem-filemenulabel = Plugin Zotero MCP : Element du menu Fichier
prefs-title = Plugin Zotero MCP
prefs-table-title = Titre
prefs-table-detail = Detail
tabpanel-lib-tab-label = Onglet Bibliotheque
tabpanel-reader-tab-label = Onglet Lecteur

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
      Guide de configuration MCP pour WorkBuddy
    ══════════════════════════════════════════════════════════

    ▶ Etapes de configuration
    ──────────────────────────────────────────────────────────
       1. Ouvrir WorkBuddy et acceder aux parametres MCP (mcp.json)
       2. Ajouter la configuration generee a la section mcpServers
       3. Enregistrer et redemarrer WorkBuddy

    ▶ Prerequis
    ──────────────────────────────────────────────────────────
       • Node.js doit etre installe (npx mcp-remote)
       • Zotero doit etre en cours d execution avec le serveur MCP active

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

config-guide-header = # Guide de configuration MCP pour {$clientName}

config-guide-server-info = ## Informations du serveur
config-guide-server-name = - **Nom du serveur** : {$serverName}
config-guide-server-port = - **Port** : {$port}
config-guide-server-endpoint = - **Point d'acces** : http://127.0.0.1:{$port}/mcp

config-guide-json-header = ## Extrait de configuration
config-guide-steps-header = ## Etapes de configuration
config-guide-tools-header = ## Outils disponibles
config-guide-tools-list =
    - search_library - Rechercher dans la bibliotheque Zotero
    - get_item_details - Obtenir les details d'un element
    - get_content - Obtenir le texte integral d'un element
    - search_fulltext - Recherche en texte integral
    - get_collections - Obtenir la liste des collections
    - search_annotations - Rechercher les annotations et surlignages
    - Et plus encore...

config-guide-troubleshooting-header = ## Depannage
config-guide-troubleshooting-list =
    1. Assurez-vous que Zotero est en cours d'execution
    2. Assurez-vous que le serveur MCP est active et fonctionne sur le port specifie
    3. Verifiez les parametres du pare-feu
    4. Verifiez que le format du fichier de configuration est correct

config-guide-generated-time = Genere le : {$time}

# Context menu for semantic indexing
menu-semantic-index = Mettre a jour l'index semantique
menu-semantic-index-selected = Indexer les elements selectionnes
menu-semantic-index-all = Indexer tous les elements
menu-semantic-clear-selected = Effacer l'index des elements selectionnes
menu-semantic-clear-selected-confirm = Etes-vous sur de vouloir effacer l'index semantique des elements selectionnes ?
menu-semantic-clear-selected-done = Index efface pour
menu-semantic-items = elements
menu-semantic-index-started = Indexation semantique demarree
menu-semantic-index-completed = Indexation terminee
menu-semantic-index-busy = Une indexation est deja en cours, veuillez attendre la fin
menu-semantic-index-error = Echec de l'indexation semantique
menu-semantic-index-no-collection = Veuillez selectionner une collection
menu-semantic-index-no-items = Aucun element indexable

# Collection context menu
menu-collection-semantic-index = Index semantique
menu-collection-build-index = Construire l'index
menu-collection-rebuild-index = Reconstruire l'index
menu-collection-clear-index = Effacer l'index
menu-collection-clear-confirm = Etes-vous sur de vouloir effacer l'index semantique de cette collection ?
menu-collection-index-cleared = Index efface

# Semantic search dialog
# Toutes les clés ci-dessous sont utilisées par searchDialog.xhtml ou semanticSearchDialog.ts.
semantic-search-title = Recherche sémantique
semantic-search-tooltip = Ouvrir la recherche sémantique
semantic-search-placeholder = Rechercher par sens dans la bibliothèque indexée…
semantic-search-btn = Rechercher
semantic-searching = Recherche…
semantic-enter-query = Veuillez saisir une requête de recherche.
semantic-search-hint = Double-cliquez pour localiser l’élément dans Zotero
semantic-search-close = Fermer
semantic-no-results = Aucun résultat
semantic-search-error = Échec de la recherche : { $error }
semantic-search-score = Similarité
semantic-search-creators = Auteurs
semantic-search-year = Année
semantic-query-label = Recherche :
semantic-query-number = Requête { $n } :
semantic-query-add-tooltip = Ajouter une requête pour une combinaison ET/OU
semantic-query-remove-tooltip = Supprimer cette requête
semantic-mode-label = Mode :
semantic-mode-hybrid = 🔗 Hybride (recommandé)
semantic-mode-semantic = 🧠 Sémantique uniquement
semantic-mode-keyword = 🔤 Mots-clés uniquement
semantic-mode-hint-hybrid = Type de correspondance : 🔗 les deux recherches · 🧠 correspondance IA · 🔤 mots-clés
semantic-mode-hint-semantic = Type de correspondance : 🧠 correspondance sémantique par IA
semantic-mode-hint-keyword = Type de correspondance : 🔤 mots-clés uniquement
semantic-granularity-label = Résultats :
semantic-granularity-section = Par section
semantic-granularity-location = Par emplacement
semantic-granularity-location-hint = Une ligne par passage correspondant. La colonne Emplacement affiche l’index du paragraphe dans le texte indexé, et non le numéro de page du PDF.
semantic-operator-using = avec
semantic-formula-minimum = Minimum
semantic-formula-product = Produit
semantic-formula-average = Moyenne
semantic-match-both = — les résultats doivent correspondre aux deux requêtes
semantic-match-any = — les résultats peuvent correspondre à l’une ou l’autre requête
semantic-column-title = Titre
semantic-column-location = Emplacement
semantic-column-type = Type
semantic-stat-match = Statistiques par type :
semantic-stat-semantic = Sémantique
semantic-stat-keyword = Mot-clé
semantic-stat-both = Les deux
semantic-stat-found = { $count } éléments trouvés (sur { $matches } correspondances)
semantic-save-collection = Enregistrer les résultats comme collection
semantic-saved-collection = { $count } éléments enregistrés dans la collection : { $name }
semantic-save-failed = Échec de l’enregistrement de la collection : { $error }
semantic-open-selected = Ouvrir la sélection
semantic-untitled = Sans titre
semantic-table-error = Échec de l’initialisation du tableau : { $error }
semantic-disabled = La recherche sémantique est désactivée dans les préférences du module.
menu-find-similar = Trouver des documents similaires
server-start-failed = Impossible de demarrer le serveur MCP sur le port { $port }. Le port est-il deja utilise ?
