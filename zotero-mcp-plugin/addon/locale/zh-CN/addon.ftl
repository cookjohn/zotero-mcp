startup-begin = 插件加载中
startup-finish = 插件已就绪
menuitem-label = Zotero MCP Plugin: 帮助工具样例
menupopup-label = Zotero MCP Plugin: 弹出菜单
menuitem-submenulabel = Zotero MCP Plugin：子菜单
menuitem-filemenulabel = Zotero MCP Plugin: 文件菜单
prefs-title = Zotero MCP Plugin
prefs-table-title = 标题
prefs-table-detail = 详情
tabpanel-lib-tab-label = 库标签
tabpanel-reader-tab-label = 阅读器标签

# 客户端配置说明
codex-cli-instructions =
    ══════════════════════════════════════════════════════════
      Codex CLI MCP 配置指南
    ══════════════════════════════════════════════════════════

    ▶ 方法 1：CLI 命令（推荐）
    ──────────────────────────────────────────────────────────
       codex mcp add {$serverName} --url http://127.0.0.1:{$port}/mcp

    ▶ 方法 2：TOML 配置文件
    ──────────────────────────────────────────────────────────
       1. 打开 ~/.codex/config.toml
       2. 将生成的 TOML 片段追加到文件末尾
       3. 保存后重启 Codex CLI 会话

    ▶ 验证
    ──────────────────────────────────────────────────────────
       1. 使用 `codex mcp list` 确认服务已注册，列表中应显示其 URL
       2. 执行一次会用到 Zotero 工具的请求

    ▶ 前提条件
    ──────────────────────────────────────────────────────────
       ✓ Zotero 正在运行
       ✓ MCP 插件服务已启用

    ══════════════════════════════════════════════════════════

claude-code-instructions =
    ══════════════════════════════════════════════════════════
      Claude Code MCP 配置指南
    ══════════════════════════════════════════════════════════

    ▶ 添加服务器（复制上方命令执行即可）
    ──────────────────────────────────────────────────────────
       claude mcp add --transport http {$serverName} http://127.0.0.1:{$port}/mcp

       如需全局可用（所有项目）:
       claude mcp add --transport http --scope user {$serverName} http://127.0.0.1:{$port}/mcp

    ▶ 管理命令
    ──────────────────────────────────────────────────────────
       查看已添加:   claude mcp list
       查看详情:     claude mcp get {$serverName}
       移除服务器:   claude mcp remove {$serverName}
       检查状态:     /mcp（在 Claude Code 中）

    ▶ 作用域说明
    ──────────────────────────────────────────────────────────
       --scope local    仅当前项目（默认）
       --scope project  通过 .mcp.json 共享给团队
       --scope user     所有项目全局可用

    ▶ 前提条件
    ──────────────────────────────────────────────────────────
       ✓ Zotero 必须正在运行
       ✓ MCP 插件服务已启用
       ✓ 添加后请新开一个 Claude Code 会话

    ══════════════════════════════════════════════════════════

claude-desktop-instructions =
    ══════════════════════════════════════════════════════════
      Claude Desktop MCP 配置指南
    ══════════════════════════════════════════════════════════

    ▶ 配置文件位置
    ──────────────────────────────────────────────────────────
       Windows: %APPDATA%\Claude\claude_desktop_config.json
       macOS: ~/Library/Application Support/Claude/claude_desktop_config.json
       Linux: ~/.config/claude/claude_desktop_config.json

    ▶ 配置步骤
    ──────────────────────────────────────────────────────────
       1. 将生成的 JSON 配置复制到配置文件中
       2. 重启 Claude Desktop 应用
       3. 或在 设置 > 开发者 > MCP 服务器 中添加

    ▶ 前提条件
    ──────────────────────────────────────────────────────────
       ✓ 需要安装 Node.js (用于 npx mcp-remote)
       ✓ Zotero 必须正在运行
       ✓ MCP 服务器必须已启用

    ▶ 故障排除
    ──────────────────────────────────────────────────────────
       • 连接失败: 检查 Zotero 是否正在运行
       • npx 报错: 确保已安装 Node.js
       • 配置未生效: 重启 Claude Desktop

    ══════════════════════════════════════════════════════════

cline-vscode-instructions =
    ══════════════════════════════════════════════════════════
      Cline (VS Code) MCP 配置指南
    ══════════════════════════════════════════════════════════

    ▶ 方法 1: 通过界面配置
    ──────────────────────────────────────────────────────────
       1. 点击 Cline 面板底部的 'Configure MCP Servers'
       2. 或点击顶部导航栏的 'MCP Servers' 图标
       3. 选择 'Installed' 标签页
       4. 点击 'Advanced MCP Settings' 链接
       5. 将配置粘贴到 JSON 文件中

    ▶ 方法 2: 直接编辑配置文件
    ──────────────────────────────────────────────────────────
       配置文件位置: ~/Library/Application Support/Code/User/globalStorage/saoudrizwan.claude-dev/settings/cline_mcp_settings.json

    ▶ 前提条件
    ──────────────────────────────────────────────────────────
       ✓ 需要安装 Node.js
       ✓ Zotero 必须正在运行
       ✓ alwaysAllow: ["*"] 可自动授权工具调用

    ══════════════════════════════════════════════════════════

continue-dev-instructions =
    ══════════════════════════════════════════════════════════
      Continue.dev MCP 配置指南
    ══════════════════════════════════════════════════════════

    ▶ 配置文件位置
    ──────────────────────────────────────────────────────────
       JSON: ~/.continue/config.json
       YAML: ~/.continue/config.yaml

    ▶ 配置步骤
    ──────────────────────────────────────────────────────────
       1. 将配置合并到 experimental.modelContextProtocolServers
       2. 保存配置文件
       3. 重新加载 Continue 扩展

    ▶ 前提条件
    ──────────────────────────────────────────────────────────
       ✓ 需要安装 Node.js
       ✓ Zotero 必须正在运行

    ══════════════════════════════════════════════════════════

cursor-instructions =
    ══════════════════════════════════════════════════════════
      Cursor MCP 配置指南
    ══════════════════════════════════════════════════════════

    ▶ 配置文件位置
    ──────────────────────────────────────────────────────────
       全局配置: ~/.cursor/mcp.json
       项目配置: .cursor/mcp.json (当前项目根目录)

    ▶ 配置步骤
    ──────────────────────────────────────────────────────────
       1. 将生成的 JSON 配置添加到 mcp.json
       2. 保存文件
       3. 重启 Cursor 编辑器

    ▶ 前提条件
    ──────────────────────────────────────────────────────────
       ✓ 需要安装 Node.js
       ✓ Zotero 必须正在运行

    ▶ 故障排除
    ──────────────────────────────────────────────────────────
       • 工具未显示: 尝试重启 Cursor
       • 连接超时: 检查 Zotero 是否运行

    ══════════════════════════════════════════════════════════

cherry-studio-instructions =
    ══════════════════════════════════════════════════════════
      Cherry Studio MCP 配置指南
    ══════════════════════════════════════════════════════════

    ▶ 配置步骤
    ──────────────────────────────────────────────────────────
       1. 打开 Cherry Studio 应用
       2. 进入 设置 > MCP Servers
       3. 点击 '添加服务器' 按钮
       4. 选择 '从 JSON 导入'
       5. 粘贴生成的配置
       6. 保存并返回对话页面

    ▶ 注意事项
    ──────────────────────────────────────────────────────────
       ✓ 使用 streamableHttp 传输类型
       ✓ 确保对话页面中 MCP 已启用
       ✓ Zotero 必须正在运行

    ══════════════════════════════════════════════════════════

gemini-cli-instructions =
    ══════════════════════════════════════════════════════════
      Gemini CLI MCP 配置指南
    ══════════════════════════════════════════════════════════

    ▶ 配置文件位置
    ──────────────────────────────────────────────────────────
       全局配置: ~/.gemini/settings.json
       项目配置: .gemini/settings.json

    ▶ 配置步骤
    ──────────────────────────────────────────────────────────
       1. 将生成的配置添加到 settings.json
       2. 使用 /mcp 命令验证服务器

    ▶ 配置说明
    ──────────────────────────────────────────────────────────
       • httpUrl: HTTP 端点地址
       • timeout: 请求超时时间 (毫秒)
       • trust: true 跳过工具确认提示

    ▶ 前提条件
    ──────────────────────────────────────────────────────────
       ✓ Zotero 必须正在运行
       ✓ 无需额外依赖

    ══════════════════════════════════════════════════════════

workbuddy-instructions =
    ══════════════════════════════════════════════════════════
      WorkBuddy MCP 配置指南
    ══════════════════════════════════════════════════════════

    ▶ 配置步骤
    ──────────────────────────────────────────────────────────
       1. 打开 WorkBuddy，找到 MCP 服务器设置（mcp.json）
       2. 将生成的配置添加到 mcpServers 部分
       3. 保存并重启 WorkBuddy

    ▶ 前提条件
    ──────────────────────────────────────────────────────────
       • 需要安装 Node.js（配置使用 npx mcp-remote 桥接）
       • Zotero 需保持运行且已启用 MCP 服务器

chatbox-instructions =
    ══════════════════════════════════════════════════════════
      Chatbox MCP 配置指南
    ══════════════════════════════════════════════════════════

    ▶ 配置步骤
    ──────────────────────────────────────────────────────────
       1. 打开 Chatbox 应用
       2. 进入 设置 > MCP 服务器配置
       3. 将生成的配置添加到 MCP 配置文件
       4. 确保 MCP 功能已启用
       5. 测试连接
       6. 保存设置并重启 Chatbox

    ▶ 前提条件
    ──────────────────────────────────────────────────────────
       ✓ 需要安装 Node.js
       ✓ Zotero 必须正在运行

    ══════════════════════════════════════════════════════════

trae-ai-instructions =
    ══════════════════════════════════════════════════════════
      Trae AI MCP 配置指南
    ══════════════════════════════════════════════════════════

    ▶ 配置步骤
    ──────────────────────────────────────────────────────────
       1. 按 Ctrl+U 打开 Agents 面板
       2. 点击齿轮图标 (AI Management)
       3. 选择 MCP > Configure Manually
       4. 粘贴生成的 JSON 配置
       5. 点击 Confirm 确认
       6. 重启 Trae 应用
       7. 从 Agents 列表选择 MCP 服务器

    ▶ 前提条件
    ──────────────────────────────────────────────────────────
       ✓ 需要安装 Node.js
       ✓ Zotero 必须正在运行

    ══════════════════════════════════════════════════════════

custom-http-instructions =
    ══════════════════════════════════════════════════════════
      通用 HTTP MCP 客户端配置
    ══════════════════════════════════════════════════════════

    ▶ 配置说明
    ──────────────────────────────────────────────────────────
       • transport.type: "http"
       • transport.endpoint: MCP 服务器地址
       • transport.method: "POST"

    ▶ 使用方法
    ──────────────────────────────────────────────────────────
       1. 根据客户端要求调整配置格式
       2. 确保客户端支持 HTTP MCP 传输
       3. 使用 curl POST 到 /mcp 端点验证连接

    ▶ 前提条件
    ──────────────────────────────────────────────────────────
       ✓ Zotero 必须正在运行
       ✓ 客户端必须支持 Streamable HTTP 传输

    ══════════════════════════════════════════════════════════

config-guide-header = # {$clientName} MCP 配置指南

config-guide-server-info = ## 服务器信息
config-guide-server-name = - **服务器名称**: {$serverName}
config-guide-server-port = - **端口**: {$port}
config-guide-server-endpoint = - **端点**: http://127.0.0.1:{$port}/mcp

config-guide-json-header = ## 配置片段
config-guide-steps-header = ## 配置步骤
config-guide-tools-header = ## 可用工具
config-guide-tools-list = 
    - search_library - 搜索 Zotero 文库
    - get_item_details - 获取文献详细信息
    - get_content - 获取文献全文内容
    - search_fulltext - 全文搜索
    - get_collections - 获取收藏夹列表
    - search_annotations - 搜索注释和标注
    - 以及更多...

config-guide-troubleshooting-header = ## 故障排除
config-guide-troubleshooting-list = 
    1. 确保 Zotero 正在运行
    2. 确保 MCP 服务器已启用并在指定端口运行
    3. 检查防火墙设置
    4. 验证配置文件格式正确

config-guide-generated-time = 生成时间: {$time}

# 语义索引右键菜单
menu-semantic-index = 更新语义索引
menu-semantic-index-selected = 索引选中条目
menu-semantic-index-all = 索引所有条目
menu-semantic-clear-selected = 清除选中条目索引
menu-semantic-clear-selected-confirm = 确定要清除选中条目的语义索引吗？
menu-semantic-clear-selected-done = 已清除索引的条目数
menu-semantic-items = 条
menu-semantic-index-started = 语义索引已开始
menu-semantic-index-completed = 索引完成
menu-semantic-index-busy = 已有索引任务正在运行，请等待其完成
menu-semantic-index-error = 语义索引失败
menu-semantic-index-no-collection = 请选择一个分类
menu-semantic-index-no-items = 没有可索引的条目

# 分类右键菜单
menu-collection-semantic-index = 语义索引
menu-collection-build-index = 构建索引
menu-collection-rebuild-index = 重建索引
menu-collection-clear-index = 清除索引
menu-collection-clear-confirm = 确定要清除该分类的语义索引吗？
menu-collection-index-cleared = 索引已清除

# Semantic search dialog
# 下列每个键都被 searchDialog.xhtml 或 semanticSearchDialog.ts 引用。
semantic-search-title = 语义搜索
semantic-search-tooltip = 打开语义搜索
semantic-search-placeholder = 按语义搜索已建立索引的文献…
semantic-search-btn = 搜索
semantic-searching = 搜索中…
semantic-enter-query = 请输入搜索查询。
semantic-search-hint = 双击结果可在 Zotero 中定位条目
semantic-search-close = 关闭
semantic-no-results = 未找到结果
semantic-search-error = 搜索失败：{ $error }
semantic-search-score = 相似度
semantic-search-creators = 作者
semantic-search-year = 年份
semantic-query-label = 搜索：
semantic-query-number = 查询 { $n }：
semantic-query-add-tooltip = 添加查询以进行 AND/OR 组合
semantic-query-remove-tooltip = 删除此查询
semantic-mode-label = 模式：
semantic-mode-hybrid = 🔗 混合（推荐）
semantic-mode-semantic = 🧠 仅语义
semantic-mode-keyword = 🔤 仅关键词
semantic-mode-hint-hybrid = 匹配类型：🔗 两种搜索 · 🧠 AI 匹配 · 🔤 关键词匹配
semantic-mode-hint-semantic = 匹配类型：🧠 AI 语义匹配
semantic-mode-hint-keyword = 匹配类型：🔤 仅关键词匹配
semantic-granularity-label = 结果：
semantic-granularity-section = 按章节
semantic-granularity-location = 按位置
semantic-granularity-location-hint = 每个匹配片段一行。位置列显示索引文本中的段落序号，而非 PDF 页码。
semantic-operator-using = 使用
semantic-formula-minimum = 最小值
semantic-formula-product = 乘积
semantic-formula-average = 平均值
semantic-match-both = — 结果必须同时匹配两个查询
semantic-match-any = — 结果可匹配任一查询
semantic-column-title = 标题
semantic-column-location = 位置
semantic-column-type = 类型
semantic-stat-match = 匹配类型统计：
semantic-stat-semantic = 语义
semantic-stat-keyword = 关键词
semantic-stat-both = 两者
semantic-stat-found = 找到 { $count } 个条目（来自 { $matches } 个匹配）
semantic-save-collection = 保存为合集
semantic-saved-collection = 已保存 { $count } 个条目到合集：{ $name }
semantic-save-failed = 保存合集失败：{ $error }
semantic-open-selected = 打开选中项
semantic-untitled = 无标题
semantic-table-error = 表格初始化失败：{ $error }
semantic-disabled = 语义搜索已在插件首选项中关闭。
menu-find-similar = 查找相似文献
server-start-failed = MCP 服务器无法在端口 { $port } 上启动，端口可能已被占用。
