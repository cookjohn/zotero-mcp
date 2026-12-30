# Zotero MCP - Model Context Protocol Integration for Zotero

Zotero MCP 是一个开源项目，旨在通过模型上下文协议（Model Context Protocol, MCP）将强大的 AI 功能与领先的文献管理工具 Zotero 无缝集成，为 AI 助手（如 Claude）提供与您本地 Zotero 文献库交互的能力。
_This README is also available in: [:gb: English](./README.md) | :cn: 简体中文._
[![GitHub](https://img.shields.io/badge/GitHub-zotero--mcp-blue?logo=github)](https://github.com/cookjohn/zotero-mcp)
[![Zotero 目标版本 7–11](https://img.shields.io/badge/Zotero-7--11-green?style=flat-square&logo=zotero&logoColor=CC2936)](https://www.zotero.org)
[![Node.js](https://img.shields.io/badge/Node.js-22-green)](https://nodejs.org)
[![Plugin CI](https://github.com/cookjohn/zotero-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/cookjohn/zotero-mcp/actions/workflows/ci.yml)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-blue)](https://www.typescriptlang.org)
[![Version](https://img.shields.io/badge/Version-1.10.0-brightgreen)]()
[![EN doc](https://img.shields.io/badge/Document-English-blue.svg)](README.md)
[![中文文档](https://img.shields.io/badge/文档-中文-blue.svg)](README-zh.md)

---
## 关注我们
 
 | 公众号 | 加入群聊 |
| :--- | :---: |
| ![Reading PDF](./IMG/MP.jpg) | 扫左侧公众号二维码，关注后私信「入群」即可（群二维码有时效且群已满 200 人，无法直接扫码加入） |
## 📚 项目概述

Zotero MCP 服务器是一个基于 Model Context Protocol 的工具服务器，它为 Claude Desktop 等 AI 应用提供了与 Zotero 文献管理系统的无缝集成。通过此服务器，AI 助手可以：

- 🔍 **智能搜索**：多维度搜索文献库（标题/作者/年份/标签/全文/语义），支持布尔运算和相关性评分
- 📖 **内容提取**：获取 PDF 全文、笔记、摘要、网页快照等多种内容，支持精细的模式控制
- 📝 **批注分析**：按颜色、标签、关键词检索和分析 PDF 高亮与注释
- 📂 **分类浏览**：浏览和搜索分类层级结构，获取分类下的条目
- 🧠 **语义搜索**：基于 AI 向量嵌入的概念匹配，发现跨语言的相关文献
- ✏️ **写入操作**：创建笔记、管理标签、更新元数据、创建新条目并关联附件
- 💾 **全文数据库**：访问和搜索缓存的 PDF 全文内容

这使得 AI 助手能够帮助您进行文献综述、引用管理、内容分析、批注整理、知识库管理等学术工作。

### 致谢

语义搜索对话框界面改编自 [ZotSeek](https://github.com/introfini/ZotSeek)（作者 José Fernandes），依据 MIT License 使用，版权归 José Fernandes（2025）所有。

语义搜索工具栏图标来自 [SVGRepo](https://svgrepo.com)，采用 SVG Repo License / CC0 公共领域奉献协议授权。

## 🚀 项目结构

本项目采用了**统一架构**，将 MCP 服务器集成在插件内：

- **`zotero-mcp-plugin/`**: 一个集成了 **MCP 服务器功能**的 Zotero 插件，使用 Streamable HTTP 协议直接与 AI 客户端通信
- **`IMG/`**: 截图和说明文档图片
- **`README.md`** / **`README-zh.md`**: 项目说明文档

**统一架构：**
```
AI 客户端 ↔ Streamable HTTP ↔ Zotero 插件（集成 MCP 服务器）
```

这种设计消除了对单独 MCP 服务器进程的需求，提供了更加简化和高效的集成方式。

---

## 🚀 快速上手指南

本指南旨在帮助普通用户快速配置和使用 Zotero MCP，让您的 AI 助手能够与 Zotero 文献库无缝协作。

### 1. 快速使用教程（面向普通用户）

**Zotero MCP 是什么？**

简单来说，Zotero MCP 是一座桥梁，它连接了您的 AI 客户端（如 Cherry Studio, Gemini CLI, Claude Desktop 等）和本地的 Zotero 文献管理软件。通过它，AI 助手可以直接搜索、查询和引用您 Zotero 库中的文献，极大地提升学术研究和写作效率。

**两步快速开始：**

1.  **安装插件**：
    *   前往项目的 [Releases 页面](https://github.com/cookjohn/zotero-mcp/releases) 下载最新的 `zotero-mcp-plugin-X.Y.Z.xpi` 文件（如 `zotero-mcp-plugin-1.10.0.xpi`）。
    *   在 Zotero 中，通过 `工具 -> 附加组件` 安装该 `.xpi` 文件。
    *   重启 Zotero。

2.  **配置插件**：
    *   在 Zotero 的 `首选项 -> Zotero MCP Plugin` 标签页中：
        - **启用服务器**：勾选此选项启动集成的 MCP 服务器
        - **端口设置**：默认为 `23120`（可根据需要修改）
        - **生成客户端配置**：点击此按钮获取适用于您 AI 客户端的配置代码
    *   将生成的配置代码复制到您的 AI 客户端配置文件中

配置完成后，您就可以在 AI 助手中通过自然语言与您的 Zotero 文献库进行交互了。

**配置示例（Claude Desktop，通过 `mcp-remote` 桥接到 HTTP 服务器）：**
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
Codex CLI、Claude Code、Cherry Studio、Gemini CLI 等原生支持 Streamable HTTP 的客户端直接连接 `http://127.0.0.1:23120/mcp`。插件里的「生成客户端配置」按钮会给出每种客户端对应的配置片段。

**使用示例:**

-   `"帮我查找一下我的 Zotero 库里所有关于"人工智能"的文献"`
-   `"获取去年由 Hinton 发表的关于 transformer 的期刊文章"`
-   `"查找 DOI 为 10.1038/nature14539 的文献"`

---

### 2. 连接 AI 客户端

**重要**：Zotero 插件现在包含了**集成的 MCP 服务器**，使用 Streamable HTTP 协议。无需安装单独的服务器。

#### Streamable HTTP 连接

插件使用 Streamable HTTP 协议，支持与 AI 客户端的实时双向通信：

1. 在 Zotero 插件设置中**启用服务器**
2. 点击**生成客户端配置**按钮
3. 将生成的配置**复制到您的 AI 客户端**

#### 支持的 AI 客户端

插件的配置生成器覆盖 Codex CLI、Claude Code、Claude Desktop、Cline、Continue.dev、Cursor、Cherry Studio、Gemini CLI、Chatbox、WorkBuddy、Trae AI 和 Qwen Code，以及任何支持 Streamable HTTP 的客户端：

- **原生 Streamable HTTP 客户端**（Codex CLI、Claude Code、Cherry Studio、Gemini CLI、Chatbox 等）：直接连接 `http://127.0.0.1:<端口>/mcp`。
- **不原生支持 HTTP 的客户端**（Claude Desktop、Cursor、Cline、Continue.dev 等）：通过 `mcp-remote` 桥接（`npx mcp-remote http://127.0.0.1:<端口>/mcp`）。
- **自定义实现**：Streamable HTTP 协议

### 验证与故障排查

配置完成后，如何确认一切正常工作？

**1. 验证连接**

*   **查看客户端状态**：大多数 AI 客户端（如 ChatBox, Cherry Studio）的 MCP 配置界面会显示服务器的连接状态。如果显示为 "Connected" 或绿色指示灯，说明连接已成功建立。
*   **使用测试命令**：在 AI 助手的聊天框中，发送一个简单的测试命令，例如：
    `"使用 zotero 工具查找任何文献，返回一条即可"`
    如果 AI 能够调用 `zotero.search_library` 并返回结果，说明整个链路已通。

**2. 故障排查指南**

如果连接失败或工具不工作，请按以下步骤排查：

MCP 服务器内置在 Zotero 插件里，不需要单独的 Node.js 进程。排查时依次检查：

| 步骤 | 检查项 | 解决方案 |
| :--- | :--- | :--- |
| **1** | **Zotero 插件服务** | 确保 Zotero 正在运行，并且在 `首选项 -> Zotero MCP Plugin` 中，"Enable Server" 已被勾选。 |
| **2** | **端口一致** | 插件默认端口是 `23120`。确认 AI 客户端配置里的端口与插件设置中的端口一致；如被占用可在插件设置中更换端口，并同步修改客户端配置。 |
| **3** | **客户端配置格式** | 用插件里的「生成客户端配置」按钮生成对应客户端的片段。原生 Streamable HTTP 客户端填 URL；Claude Desktop、Cursor 等需要 `npx mcp-remote` 桥接。 |
| **4** | **查看日志** | 大多数客户端都提供 MCP 服务器的日志输出功能。在 MCP 配置界面寻找 "Show Logs" 或类似的按钮。需要逐条请求日志时，在 Zotero 配置编辑器中把 `extensions.zotero.zotero-mcp-plugin.mcp.server.trace` 设为 `true`。 |
| **5** | **防火墙/安全软件** | 确认防火墙或安全软件没有阻止 Zotero 监听本地端口。默认只监听回环地址；若开启了远程访问，还需放行对应网卡。 |
| **6** | **工具不出现** | 写入操作默认关闭（6 个写入工具因此不出现，分类写入工具调用会被拒绝），语义搜索可在偏好设置中关闭（3 个语义工具因此不出现）。需要时请在插件设置中开启。 |

**3. 常见错误信息**

*   **`Error: connect ECONNREFUSED 127.0.0.1:23120`**: 客户端连不上插件内置的 MCP 服务器。请检查上面第 1、2 步：Zotero 是否在运行、服务器是否启用、端口是否一致。
*   **`mcp-remote` 报错或超时**: 桥接进程 `npx` 不存在或无法安装 `mcp-remote`。请确认 Node.js 已安装并在 PATH 中；这类客户端的桥接进程本身需要 Node.js。
*   **工具不存在 / 调用被拒绝**: 写入类工具默认关闭，集合写入工具在关闭时调用会被拒绝。请到插件设置中开启「启用写入操作」。
*   **JSON 格式错误**: 在手动编辑配置文件时，请确保您的 JSON 语法正确，没有遗漏逗号或括号。

如果以上步骤均无法解决问题，请前往 [GitHub Issues](https://github.com/cookjohn/zotero-mcp/issues) 页面，并附上您的操作系统、客户端版本和相关的日志信息，以便我们更好地帮助您。

---

## 🧩 插件功能特性

`zotero-mcp-plugin` 是一个集成了 MCP 服务器功能的 Zotero 插件，直接与 AI 客户端通信。

### 主要功能

-   **集成 MCP 服务器**: 内置 MCP 服务器，使用 Streamable HTTP 协议，无需额外进程
-   **高级搜索引擎**: 支持全文搜索、布尔运算、相关性评分，按标题、作者、年份、标签、文献类型等多维度筛选
-   **统一内容提取**: 从 PDF、附件、笔记、摘要、网页快照中提取内容，支持四种模式（minimal/preview/standard/complete）
-   **智能批注系统**: 按颜色、标签、关键词搜索和检索 PDF 高亮、注释和笔记，支持智能排序
-   **分类管理**: 浏览、搜索分类层级结构，获取分类详情、子分类和条目列表
-   **语义搜索**: 基于 AI 向量嵌入的语义搜索，内置 OpenAI、Google Gemini、阿里云百炼、智谱 AI、OpenRouter、硅基流动、Voyage AI、NVIDIA NIM、Ollama 等服务商预设，也可填入任意 OpenAI 兼容端点（自定义）
-   **写入功能**: 创建/修改笔记、管理标签、更新元数据字段、创建新条目并关联独立 PDF
-   **全文数据库**: 缓存的 PDF 全文数据库，支持列表、搜索、获取和统计操作
-   **独立附件管理**: 搜索和管理只有 PDF 没有元数据信息的独立条目
-   **客户端配置生成器**: 自动为各种 AI 客户端生成配置
-   **安全性**: 仅本地操作，确保数据完全隐私
-   **用户友好**: 通过 Zotero 首选项界面轻松配置

---

## 效果展示

这里是一些展示 Zotero MCP 功能的截图：

| 功能 | 截图 |
| :--- | :---: |
| **功能说明** | ![功能说明](./IMG/功能说明.png) |
| **文献检索** | ![文献检索](./IMG/文献检索.png) |
| **元数据查看** | ![元数据查看](./IMG/元数据查看.png) |
| **全文读取 1** | ![全文读取 1](./IMG/全文读取1.png) |
| **全文读取 2** | ![全文读取 2](./IMG/全文读取2.png) |
| **附件检索 (Gemini CLI)** | ![附件检索](./IMG/geminicli-附件检索.png) |
| **PDF 读取 (Gemini CLI)** | ![PDF 读取](./IMG/geminicli-pdf读取.png) |

---

## 👨‍💻 开发者安装指南

### 前置要求

- **Zotero** 7–11（当前分支的构建目标）
- **Node.js** 22.13 或更高版本（开发和单元测试使用）
- **npm** 或 **yarn** 包管理器（仅用于开发）
- **Git**（仅用于开发）

### 步骤 1: 安装和配置 Zotero 插件

1. 前往 [最新发布页面](https://github.com/cookjohn/zotero-mcp/releases/latest) 下载带版本号的 `.xpi` 文件。源码 ZIP 仅供开发使用。
2. 在 Zotero 中，通过 `工具 -> 附加组件` 安装该 `.xpi` 文件
3. 在 Zotero 的 `首选项 -> Zotero MCP Plugin` 标签页中，配置服务器设置：
   - **启用服务器**：启动集成的 MCP 服务器
   - **端口设置**：默认为 `23120`
   - **生成客户端配置**：点击按钮获取适用于您 AI 客户端的配置

### 步骤 2: 开发环境设置（可选）

如果您想要修改或开发插件，可以按照以下步骤设置开发环境：

1. 克隆本仓库到本地：
   ```bash
   git clone https://github.com/cookjohn/zotero-mcp.git
   cd zotero-mcp
   ```

2. 设置插件开发环境：
   ```bash
   cd zotero-mcp-plugin
   npm install
   npm run build
   ```

3. 在 Zotero 中加载插件：
   ```bash
   # 开发模式（自动重载）
   npm run start
   
   # 或手动安装构建后的 .xpi 文件
   npm run build
   ```

### 步骤 3: 连接 AI 客户端

插件包含了集成的 MCP 服务器，使用 Streamable HTTP 协议：

**连接示例（Claude Desktop，通过 `mcp-remote` 桥接）：**

1. 找到 Claude Desktop 配置文件：
   - **Windows**: `%APPDATA%\Claude\claude_desktop_config.json`
   - **macOS**: `~/Library/Application Support/Claude/claude_desktop_config.json`
   - **Linux**: `~/.config/Claude/claude_desktop_config.json`

2. 编辑配置文件：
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

3. 重启 Claude Desktop 应用

原生支持 Streamable HTTP 的客户端（Codex CLI、Claude Code、Cherry Studio、Gemini CLI 等）直接填入 `http://127.0.0.1:23120/mcp`，无需桥接。

### 步骤 4: 开始使用

配置完成后，您就可以在 AI 助手中通过自然语言与您的 Zotero 文献库进行交互了。

**示例:**

-   `"帮我查找一下我的 Zotero 库里所有关于“人工智能”的文献"`
-   `"获取去年由 Hinton 发表的关于 transformer 的期刊文章"`
-   `"查找 DOI 为 10.1038/nature14539 的文献"`

---

## 👨‍💻 开发者文档

### 技术架构

```
┌─────────────┐  Streamable HTTP  ┌──────────────────────────────┐
│ AI 客户端    │ <--------------> │ Zotero 插件（集成 MCP 服务器） │
│ (Claude, etc) │                   │ + 内置API + 数据访问        │
└─────────────┘                   └──────────────────────────────┘
```

1. **AI 客户端** 通过 Streamable HTTP 协议直接与插件通信
2. **Zotero 插件** 内置 MCP 服务器，处理 MCP 请求并调用 Zotero API
3. **数据处理** 在插件内部完成，无需额外进程
4. **响应返回** 直接发送给 AI 客户端

### 插件开发

1. 进入插件目录并安装依赖：
   ```bash
   cd zotero-mcp-plugin
   npm install
   ```
   
2. 启动开发模式：
   ```bash
   npm start
   ```
   这将启动 Zotero 并自动加载插件。代码更改时会自动重载。

3. 构建插件 `.xpi` 文件：
   ```bash
   npm run build
   ```

### MCP 服务器开发

MCP 服务器已集成在插件内，位于 `src/modules/streamableMCPServer.ts`。主要功能：

- Streamable HTTP 连接管理
- MCP 协议处理
- 工具调用路由
- 错误处理和日志记录

---

## 🔧 API 参考（MCP 工具列表）

插件集成的 MCP 服务器提供以下 **32 个工具**，分为 6 大类。写入操作和语义搜索可以在插件偏好设置中关闭。关闭后，第五节的 6 个工具和 3 个语义搜索工具不再出现在 `tools/list` 中；第二节的 5 个分类写入工具仍会列出，但调用会被拒绝。

所有工具都接受可选的 `libraryID`（number）以指定目标文库，省略时为个人文库。

### 一、搜索与查询（10 个）

#### `get_libraries`
列出当前客户端可用的全部 Zotero 文库及其基本信息。参数：`limit`、`offset`。

#### `search_libraries`
按名称搜索文库。参数：`q`（必需）、`limit`、`offset`。

#### `search_library`
高级文献库搜索。所有给定条件必须同时满足；结果分页返回，`pagination.total` 为匹配总数。

| 参数 | 类型 | 描述 |
|---|---|---|
| `q` | string | 通用搜索关键词 |
| `title` | string | 标题搜索（支持 `titleOperator`: contains/exact/startsWith/endsWith/regex） |
| `creator` | string | 作者或编者姓名包含的文本 |
| `yearRange` | string | 年份范围：如 "2020-2023"、"2020-"、"-2023" 或 "2020"；无日期的条目不参与 |
| `tags` | string[] | 按标签筛选，配合 `tagMode`（any/all/none，默认 any） |
| `collection` | string | 只搜索直接归入该分类的条目 |
| `fulltext` | string | 全文搜索（附件/笔记内容），支持 `fulltextMode`: attachment/note/both，`fulltextOperator`: contains/exact/regex |
| `itemType` | string | 文献类型筛选（journalArticle/book/attachment 等） |
| `includeAttachments` | string | 设为 "true" 可搜索独立 PDF 条目（`itemType="attachment"` 时无需再设） |
| `mode` | string | 处理模式：minimal(30)/preview(100)/standard(自适应)/complete(500+) |
| `relevanceScoring` | boolean | 启用相关性评分 |
| `sort` | string | 排序：relevance/date/title/year/creator/dateAdded/dateModified |
| `direction` | string | asc/desc；title 与 creator 默认 asc，其余默认 desc |
| `limit` / `offset` | number | 分页控制 |

#### `search_annotations`
按关键词、颜色或标签搜索笔记，以及 PDF、EPUB 和网页快照中的批注。`q`、`colors`、`tags` 至少提供一个。会搜索高亮原文、评论、笔记和标签；包含完整短语的排在最前，其次是包含更多词语的结果。不传 `q` 时按修改时间从新到旧排列。

| 参数 | 类型 | 描述 |
|---|---|---|
| `q` | string | 搜索的词语或短语，可省略 |
| `itemKeys` | string[] | 限定搜索范围到指定条目 |
| `types` | string[] | 批注类型：note（笔记）/highlight（高亮）/text（页面便签）/image（框选区域）/ink（手绘）/annotation（下划线、文本框） |
| `colors` | string[] | 按颜色过滤（支持色名或 hex：yellow/red/green/blue/purple/orange） |
| `tags` | string[] | 按标签过滤 |
| `minRelevance` | number | 相关性下限：1 表示包含完整短语，0.7 以下按命中的词语比例计算 |
| `mode` | string | 每条批注返回的字符数：minimal(500)/preview(1500)/standard(3000)/complete(全部) |
| `maxTokens` | number | 返回内容的 token 上限，放不下的批注留到下一页 |
| `limit` / `offset` | number | 分页控制；`metadata.pagination` 带有 `nextOffset` 时，将其作为 `offset` 继续 |

#### `search_fulltext`
在附件、笔记和摘要的正文中查找短语，返回匹配处的上下文。

| 参数 | 类型 | 描述 |
|---|---|---|
| `q` | string | **必需**，搜索关键词 |
| `itemKeys` | string[] | 限定搜索范围 |
| `mode` | string | 处理模式 |
| `contextLength` | number | 匹配上下文长度 |
| `maxResults` | number | 最大结果数 |
| `caseSensitive` | boolean | 区分大小写 |
| `start` | number | 继续搜索较大的文献库：`coverage.complete` 为 false 时传入 `coverage.nextStart` |

跨行的短语，以及 PDF 提取后中文词语内部多出空格的情况，都能匹配。PDF 的匹配结果带有页码 `page`，可以作为 `get_content` 的 `pages` 读取该页。搜索整个文献库时读取的是 Zotero 已索引的文本，`coverage` 会说明哪些内容没有搜到；传入 `itemKeys` 时，还会搜索长 PDF 中 Zotero 没有索引的页。

#### `search_collections`
按名称搜索各级分类。参数：`q`（必需，搜索词）、`limit`、`offset`。

#### `get_item_details`
获取单个文献的元数据：各字段、作者、标签、所属分类、附件，以及笔记的开头部分。参数：`itemKey`（必需）、`mode`。完整笔记用 `get_annotations` 读取。

#### `get_annotations`
按阅读顺序获取单个条目的笔记与批注：带评论的高亮、页面便签、下划线等，来源包括 PDF、EPUB 和网页快照。`itemKey`、`annotationId`、`annotationIds` 三者至少提供一个。

| 参数 | 类型 | 描述 |
|---|---|---|
| `itemKey` | string | 条目 Key；也可传附件 Key，只取该附件的批注 |
| `annotationId` / `annotationIds` | string / string[] | 按 ID 读取指定批注的完整内容 |
| `types` | string[] | 默认返回所有带文字、评论或标签的批注 |
| `colors` / `tags` | string[] | 按颜色、标签过滤 |
| `mode` | string | 每条返回的字符数：minimal(500)/preview(1500)/standard(3000)/complete(全部) |
| `maxTokens` | number | token 上限，放不下的条目留到下一页 |
| `limit` / `offset` | number | 分页；`metadata.pagination` 带有 `nextOffset` 时，将其作为 `offset` 继续 |

#### `get_item_abstract`
获取条目的摘要/简介。参数：`itemKey`（必需）、`format`（json/text）。

#### `get_content`
读取 PDF、EPUB、网页快照、文本文件、笔记和摘要的文本。

| 参数 | 类型 | 描述 |
|---|---|---|
| `itemKey` | string | 条目 Key（获取该条目下所有内容） |
| `attachmentKey` | string | 附件 Key（获取特定附件内容） |
| `mode` | string | 每段文本从开头返回多少：minimal(500字符)/preview(1.5K)/standard(3K)/complete(全文，超过 30 万字符时分段返回) |
| `offset` | number | 从第几个字符开始读；续读时传入上次返回的 `nextOffset` |
| `limit` | number | 本次每段文本最多返回多少字符，优先于 `mode` |
| `pages` | string | 只读指定的 PDF 页，如 `"5"` 或 `"3-7"`，按文件页序计数 |
| `include` | object | 控制包含哪些内容：pdf/attachments/notes/abstract/webpage |
| `format` | string | 输出格式：json（结构化）或 text（纯文本） |

读不到文本的附件会列在 `metadata.skippedAttachments` 中并注明原因。EPUB 需要先由 Zotero 建立全文索引。

### 二、分类管理（9 个）

四个只读工具始终可用。五个写入工具（`create_collection`、`update_collection`、`delete_collection`、`add_items_to_collection`、`remove_items_from_collection`）需要在偏好设置中开启「启用写入操作」——该开关默认关闭，关闭期间调用会被拒绝。

列表以 `results` 返回，并附带 `pagination`；其中有 `nextOffset` 时，将其作为 `offset` 继续获取。

#### `get_collections`
获取顶层分类，或 `parentCollection` 的下级分类；`recursive` 为 true 时返回整个分类树。参数：`parentCollection`、`recursive`、`mode`、`limit`、`offset`。

#### `get_collection_details`
获取特定分类的详细信息。参数：`collectionKey`（必需）。

#### `get_collection_items`
列出分类中的条目，包含标题、作者、年份、刊名、DOI 和标签。参数：`collectionKey`（必需）、`fields`（改为返回指定字段，如 `["abstractNote"]`）、`limit`、`offset`。

#### `get_subcollections`
获取子分类列表。参数：`collectionKey`（必需）、`limit`、`offset`、`recursive`（是否递归）。

#### `create_collection`
创建分类，可选挂到某个父分类下。参数：`name`（必需）、`parentCollection`（省略则创建顶层分类）。

#### `update_collection`
重命名或移动分类。参数：`collectionKey`（必需）、`name`（新名称）、`parentCollection`（新父分类的 Key；传 `""` 移到顶层）。

#### `delete_collection`
删除分类。**破坏性操作。** 默认只把条目移出该分类、不删除条目；`deleteItems` 设为 `true` 时同时把条目移入回收站。参数：`collectionKey`（必需）、`deleteItems`（默认 false）。

#### `add_items_to_collection`
把条目加入分类。参数：`collectionKey`（必需）、`itemKeys`（必需，数组）。

#### `remove_items_from_collection`
把条目移出分类，条目仍保留在文库中。参数：`collectionKey`（必需）、`itemKeys`（必需，数组）。

### 三、语义搜索（3 个，可在偏好设置中禁用）

在**语义搜索 → 索引**中，可设置每个 PDF 附件参与索引的字符上限。默认 50,000 个字符，设为 `0` 表示不限制。已有索引需要重建才能应用新设置。提高上限可能增加向量化费用。

**NVIDIA NIM Embedding 配置**

- 服务商选择 **NVIDIA NIM**（`https://integrate.api.nvidia.com/v1`）。
- 推荐默认模型：`nvidia/nemotron-3.5-embed-1b`（原生 2048 维，与已下线的 `nvidia/nemotron-3-embed-1b` 维度一致）。备选：`nvidia/nemotron-3.5-embed-8b`（原生 4096 维，切换后需重建索引）。
- 非对称 NVIDIA 模型（Nemotron embed / NV-EmbedQA 系列）会自动按调用场景附带 `input_type`：搜索查询使用 `"query"`，索引文档使用 `"passage"`。对称模型（如 GTE/GTR）不发送该字段。
- 旧用户请将 `nvidia/nemotron-3-embed-1b` 改为 `nvidia/nemotron-3.5-embed-1b`，测试连接后重建索引。两个模型的维度相同，但向量未必兼容。打开设置时会保留已保存的模型。
- 返回 HTTP 410 Gone 表示模型已下线，请更换为受支持的模型并重建索引。

#### `semantic_search`
基于 AI 向量嵌入的语义搜索，即使没有精确关键词匹配也能找到概念相关的内容。

| 参数 | 类型 | 描述 |
|---|---|---|
| `query` | string | **必需**，自然语言查询（如 "机器学习在医疗中的应用"） |
| `topK` | number | 返回结果数量（默认 10，最多 200） |
| `minScore` | number | 最低相似度（0-1，默认 0.1） |
| `language` | string | 只搜索某种语言的文本：zh/en/all（默认 all，与查询语言无关） |
| `rerank` | boolean | 是否重排序（默认跟随设置） |

**重排序为可选功能，默认关闭。** 在语义搜索设置中启用「搜索结果重排序」，并填写任意兼容 Cohere/Jina `/rerank` 格式的服务和模型。启用后，向量搜索先给出候选文献（默认 30 篇），再由重排序模型排序。每次搜索会把查询内容、候选文献的标题和匹配段落发送给该服务，可能产生费用。重排后的结果中，`score` 是重排序相关性，`vectorScore` 是向量相似度；`metadata.rerank` 说明重排序是否生效。服务出错时保留向量搜索的顺序。

#### `find_similar`
基于指定条目发现语义相似的文献。参数：`itemKey`（必需，条目须已建立索引）、`topK`（默认 5，最多 200）、`minScore`（默认 0.3）。

#### `semantic_status`
查看语义搜索服务的状态和索引统计。无需参数。

**索引范围：**「我的文库」中的普通条目，包括标题、摘要、PDF、EPUB、纯文本附件和 PDF 批注；不包括笔记、网页快照和群组文库。更新索引时会处理改动过的条目、新增的批注和被替换的文件。回收站中的条目不会出现在结果里，彻底删除的条目会从索引中移除。

索引只对应一个嵌入模型。不同模型的向量无法比较，因此更换模型后，搜索和更新会提示重建索引。API 出错时，在设置中启动的索引会暂停，可以继续；从菜单或后台启动的索引会结束，下次更新时再处理剩余条目。

**扫描版 PDF 的 OCR 是实验功能，默认关闭。** 在语义搜索设置中启用「扫描版 PDF 的 OCR」后，插件会在索引或读取内容时识别纯图片扫描件。能提取文字的 PDF 会跳过 OCR。

- **DeepSeek OCR** 会把 PDF 上传至云端，需要 DeepSeek API 密钥，按识别页数计费。[单个文件上限为 100 MiB 和 1,000 页](https://api-docs.deepseek.com/guides/ocr/)。
- **OCRmyPDF** 在本地运行。请自行安装 OCRmyPDF、Tesseract、Ghostscript 和所需语言包。可执行文件路径留空时，插件会从 PATH 查找 `ocrmypdf`。

识别结果按附件缓存，可在设置中点击「清除 OCR 缓存」。识别失败时，插件会跳过该附件并记录警告，继续索引条目的其他内容。要让已索引的扫描件参与搜索，请重建语义索引。

### 四、全文数据库（1 个）

#### `fulltext_database`
访问缓存的全文内容数据库（只读）。`search` 按匹配次数对所有匹配条目排序，并返回总数 `totalMatches`。其中保存的是建立语义索引时的文本；要搜索整个文献库，请使用 `search_fulltext`。

| 参数 | 类型 | 描述 |
|---|---|---|
| `action` | string | **必需**：list（列表）/search（搜索）/get（获取）/stats（统计） |
| `query` | string | 搜索关键词（search 操作必需） |
| `itemKeys` | string[] | 指定条目（get 操作） |
| `limit` | number | 最大结果数 |

### 五、写入操作（6 个，默认关闭，需在偏好设置中开启）

这 6 个工具在偏好设置里开启「启用写入操作」之前不会出现在 `tools/list` 中（默认关闭）；第二节的 5 个分类写入工具仍会列出，但调用会被拒绝。语义搜索关闭时，`semantic_search`、`find_similar`、`semantic_status` 同样会隐藏。

#### `write_note`
创建或修改 Zotero 笔记，支持 Markdown 自动转换为 HTML。

| 参数 | 类型 | 描述 |
|---|---|---|
| `action` | string | **必需**：create/update/append |
| `parentKey` | string | 关联到指定条目（create 时可选，省略则创建独立笔记） |
| `noteKey` | string | 已有笔记 Key（update/append 必需） |
| `content` | string | **必需**，笔记内容（Markdown 或 HTML） |
| `tags` | string[] | 添加标签 |

#### `write_tag`
添加、移除或替换条目上的标签。

| 参数 | 类型 | 描述 |
|---|---|---|
| `action` | string | **必需**：add（追加）/remove（移除）/set（替换全部） |
| `itemKey` | string | **必需**，条目 Key |
| `tags` | string[] | **必需**，标签列表 |

#### `write_metadata`
更新条目的元数据字段（标题、摘要、日期、DOI、作者等）。

| 参数 | 类型 | 描述 |
|---|---|---|
| `itemKey` | string | **必需**，条目 Key |
| `fields` | object | 要更新的字段（title/abstractNote/date/url/DOI/language 等） |
| `creators` | array | 替换作者列表，每项包含 creatorType/firstName/lastName 或 name |

#### 从另一台电脑上传附件

如果文件位于客户端电脑上，启用写入功能后，可通过已认证的隧道连接 Zotero 回环端口。向 `POST /mcp/attachments?parentKey=ABCD2345&fileName=paper.pdf` 发送原始文件内容并提供 Content-Length。请将示例键替换为普通父条目的键，文件名需经过 URL 编码。可选参数有 `libraryID` 和 `title`。上传成功后返回 HTTP 201 和新附件的 `attachmentKey`。

默认文件上限为 50 MiB，可通过 `extensions.zotero.zotero-mcp-plugin.upload.maxBytes` 调整。即使启用了远程访问，此接口也只接受不带 Origin 请求头的回环连接。

#### `write_item`
创建新的文献条目、重新关联附件，或将本地文件导入为附件。

| 参数 | 类型 | 描述 |
|---|---|---|
| `action` | string | **必需**：create（创建条目）/reparent（移动附件）/import（导入本地文件） |
| `itemType` | string | 条目类型（journalArticle/book/conferencePaper/thesis 等） |
| `fields` | object | 元数据字段 |
| `creators` | array | 作者列表 |
| `tags` | string[] | 标签 |
| `attachmentKeys` | string[] | 要关联的独立附件 Key 列表 |
| `parentKey` | string | reparent 操作的目标父条目 Key（仅 reparent 使用） |
| `filePath` | string | import 操作：要导入文件的本地绝对路径 |
| `parentItemKey` | string | import 操作：目标父条目 Key |
| `title` | string | import 操作：附件显示标题（默认为文件名） |
| `linkMode` | string | import 操作：`imported_file`（默认，复制进 Zotero 存储）或 `linked_file`（链接原文件不复制；仅限个人文库，若设置了链接附件根目录则按相对路径存储） |

#### `add_by_identifier`
通过标识符导入文献（DOI、arXiv、ISBN、PMID、ADS bibcode），走 Zotero 原生解析管线（与桌面端"魔杖"相同），自动获取 translator 元数据和附件。

| 参数 | 类型 | 描述 |
|---|---|---|
| `identifiers` | string[] | **必需**，每项一个标识符，如 `["10.1109/ICRA48891.2023.10160731", "arXiv:2304.00464"]`；纯 arXiv 编号需加 `arXiv:` 前缀 |
| `collectionKey` | string | 导入到指定分类（8 位 Key），省略则存入文库根目录 |
| `saveAttachments` | boolean | 是否自动下载开放获取的 PDF（默认 true） |
| `skipExisting` | boolean | 文库中已存在同一标识符时跳过而不重复创建（默认 true） |
| `fileExisting` | boolean | 条目已存在时，同时把它加入目标分类；这是本工具修改已有条目的唯一方式（默认 false） |
| `titleDuplicates` | string | 导入条目与库中已有条目标题重复时的处理：flag（保留并标记，默认）/skip（移入回收站）/off（不检查） |
| `dryRun` | boolean | 只解析标识符、不写入（默认 false） |
| `delayMs` | number | 两次查询之间的间隔毫秒数（默认 500） |
| `async` / `jobID` | - | 超过 3 个标识符自动转为后台任务；之后带 `jobID` 轮询 |

#### `trash_item`
将一个或多个条目移入 Zotero 回收站。条目可在回收站中恢复，直到用户清空回收站；不支持永久删除（传入 `permanent` 会被拒绝）。

| 参数 | 类型 | 描述 |
|---|---|---|
| `itemKeys` | string[] | **必需**，要移入回收站的条目 Key 列表（自动去重） |
| `libraryID` | number | 目标文库（默认个人文库） |

### 六、引文与参考文献（3 个）

#### `export_bibliography`
通过 zotero-better-bibtex（BBT）插件将一个或多个 Zotero 条目导出为 BibLaTeX/BibTeX（或 CSL-JSON/CSL-YAML）条目。需要 Zotero 中安装并运行 Better BibTeX。

| 参数 | 类型 | 描述 |
|---|---|---|
| `itemKeys` | string[] | **必需**，要导出的条目 Key 列表 |
| `format` | string | 导出格式：biblatex（默认）/bibtex/csljson/cslyaml |
| `libraryID` | number | 目标文库（默认个人文库） |

#### `get_citation`
用 CSL 引文样式为一个或多个条目生成格式化的参考文献条目或文内引用。未指定样式时使用 Zotero 默认 Quick Copy 样式；不需要 Better BibTeX。

| 参数 | 类型 | 描述 |
|---|---|---|
| `itemKeys` | string[] | **必需**，条目 Key 列表 |
| `style` | string | CSL 样式 ID 或标题，如 "apa"、"ieee"（省略则用默认样式） |
| `contentType` | string | 输出格式：html（默认）/text |
| `mode` | string | bibliography（参考文献条目，默认）/citation（文内引用） |
| `libraryID` | number | 目标文库（默认个人文库） |

#### `list_citation_styles`
列出 Zotero 中可用的 CSL 引文样式（供 `get_citation` 使用）。

| 参数 | 类型 | 描述 |
|---|---|---|
| `filter` | string | 按标题或 ID 关键字过滤（不区分大小写，如 "apa"、"chicago"） |

---

## 🔌 外部工具注册 API

其他 Zotero 插件可以通过本插件的 MCP 服务器注册自定义 MCP 工具。这样第三方插件无需运行自己的 HTTP 服务器即可扩展 AI 可调用的工具集。

### 工作原理

1. 你的插件调用 `Zotero.ZoteroMCP.api.registerTool(...)` 注册工具。
2. 该工具会与内置工具一起出现在 `tools/list` 中。
3. AI 客户端调用该工具时，MCP 服务器将请求转发到你的 handler。
4. 插件禁用/卸载时，调用 `Zotero.ZoteroMCP.api.unregisterTool(...)` 或 `unregisterAllTools(pluginID)` 清理。

### API 方法

| 方法 | 说明 |
|---|---|
| `registerTool(def)` | 注册自定义 MCP 工具，参数非法或名称冲突时抛出异常 |
| `unregisterTool(name)` | 按名称注销工具，返回是否成功移除 |
| `unregisterAllTools(pluginID)` | 注销某插件注册的所有工具，返回移除数量 |
| `getRegisteredTools()` | 列出已注册工具（只读，不含 handler） |
| `isToolRegistered(name)` | 检查某工具名是否已注册 |
| `onToolListChanged(cb)` | 订阅工具列表变更，返回取消订阅函数 |

### 工具定义

```typescript
{
  name: string;           // 唯一名称，匹配 /^[a-z][a-z0-9_]*$/，不能与内置工具冲突
  description: string;    // 显示给 AI 客户端的描述
  inputSchema: object;    // 输入参数的 JSON Schema
  handler: (args: any) => Promise<any> | any;  // AI 调用工具时执行的函数
  pluginID?: string;      // 可选：注册方插件 ID（用于批量清理）
  enabled?: boolean;      // 可选：是否在 tools/list 中可见（默认 true）
}
```

### 示例（来自其他插件）

```javascript
// 从你的 Zotero 插件注册自定义 MCP 工具
const mcp = Zotero.ZoteroMCP;
if (mcp && mcp.api && mcp.api.registerTool) {
  mcp.api.registerTool({
    name: 'my_plugin_count_items',
    description: '按类型统计 Zotero 库中的条目数量',
    inputSchema: {
      type: 'object',
      properties: {
        itemType: { type: 'string', description: '按条目类型过滤（如 journalArticle）' }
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

### 卸载时清理

```javascript
// 在你的插件关闭钩子中：
const mcp = Zotero.ZoteroMCP;
if (mcp && mcp.api && mcp.api.unregisterAllTools) {
  mcp.api.unregisterAllTools('my-plugin@example.com');
}
```

### 注意事项

- 工具名称不能与内置工具冲突（见上方列表），建议使用前缀如 `my_plugin_*`。
- 注册中心在 MCP 服务器重启（如端口变更）后仍然保留。服务器启动前注册的工具会在服务器启动后出现。
- handler 中的异常会被捕获并以 MCP 错误响应返回，无需自行 try/catch。
- 返回结果会自动 JSON 序列化并包装为 MCP `text` 内容。
- 外部工具**不受**本插件「启用写入操作」开关约束；如果你的工具会修改文库，请在你自己的插件里加开关。
- 注册信息只保存在本插件的内存中：Zotero MCP 被禁用、更新或重新加载后会清空，需要在 `Zotero.ZoteroMCP.api` 重新可用时再次注册。

---

## 🐛 常见问题 (FAQ)

#### 1. 连接被拒绝错误

**问题**: `Error: connect ECONNREFUSED 127.0.0.1:23120`（或你改过的端口）
**解决方案**:
- 确保 Zotero 正在运行
- 检查 Zotero 插件是否已启用
- 在插件设置中检查服务器是否已启用
- 确认端口号（默认 23120）与 AI 客户端配置一致

#### 2. Streamable HTTP 连接失败

**问题**: `Streamable HTTP connection failed`
**解决方案**:
- 确保在插件设置中启用了服务器
- 检查防火墙设置，允许 Zotero 进行网络通信
- 确认 URL 格式正确：`http://127.0.0.1:23120/mcp`

插件通过 POST 处理 MCP 调用。浏览器直接访问 `/mcp` 会返回端点说明。请求独立 SSE 事件流的 GET 会收到 `405`，这是预期行为。默认每分钟汇总一次有流量时的请求计数。如需逐条排查，可在 Zotero 配置编辑器中将 `extensions.zotero.zotero-mcp-plugin.mcp.server.trace` 设为 `true`。

#### 3. Claude Desktop 无法识别工具

**问题**: Claude 不显示 Zotero 相关工具
**解决方案**:
- 检查 `claude_desktop_config.json` 中的配置是否正确
- Claude Desktop 不原生支持 Streamable HTTP，需通过 `npx mcp-remote http://127.0.0.1:23120/mcp` 桥接（见上文配置示例）
- 确保 JSON 格式正确
- 重启 Claude Desktop 应用

#### 4. 插件服务器无法启动

**问题**: 插件设置显示服务器启动失败
**解决方案**:
- 检查端口是否被占用，尝试更换端口
- 重启 Zotero 应用
- 查看 Zotero 错误控制台（`工具 -> 开发者 -> 错误控制台`）

---

## 🤝 贡献指南

欢迎贡献代码、报告问题或提出建议！请先阅读[贡献指南](CONTRIBUTING.md)。提交信息和 PR 标题采用 Conventional Commits 格式，例如 `fix(mcp): handle empty tool responses`。请在 PR 正文中说明关联问题、测试结果、影响和回退方式。

## 📄 许可证

本项目采用 [MIT License](./LICENSE) 授权。

## 🙏 致谢

- [Zotero](https://www.zotero.org/) - 优秀的开源文献管理工具。
- [Model Context Protocol](https://modelcontextprotocol.org/) - 实现 AI 工具集成的协议。
- [![Using Zotero Plugin Template](https://img.shields.io/badge/Using-Zotero%20Plugin%20Template-blue?style=flat-square&logo=github)](https://github.com/windingwind/zotero-plugin-template)
