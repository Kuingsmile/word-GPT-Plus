<div align="center">
  <a href="https://github.com/Kuingsmile/word-GPT-Plus">
    <img src="./public/logo.svg" alt="Word GPT Plus 标志" height="100">
  </a>

  <h2 align="center">Word GPT Plus</h2>
  <p align="center">
    在 Microsoft Word 中使用 AI 与智能体提问、起草和修订文档
    <br />
    <a href="https://github.com/Kuingsmile/word-GPT-Plus/blob/master/LICENSE">
      <img src="https://img.shields.io/github/license/Kuingsmile/word-GPT-Plus?style=flat-square" alt="license" />
    </a>
    <a href="https://github.com/Kuingsmile/word-GPT-Plus/releases">
      <img src="https://img.shields.io/github/v/release/Kuingsmile/word-GPT-Plus?style=flat-square" alt="release" />
    </a>
    <a href="https://github.com/Kuingsmile/word-GPT-Plus/stargazers">
      <img src="https://img.shields.io/github/stars/Kuingsmile/word-GPT-Plus?style=flat-square" alt="stars" />
    </a>
    <br />
    <a href="#功能特点">功能特点</a> •
    <a href="#开始使用">开始使用</a> •
    <a href="#安装说明">安装说明</a> •
    <a href="#使用方法">使用方法</a>
  </p>
</div>

简体中文 | [English](README.md) · [更新日志](CHANGELOG.md)

<a id="简介"></a>
## 📋 简介

Word GPT Plus 是一款开源的 Microsoft Word 加载项，将您自选的 AI 模型与文档智能体直接集成到 Word 任务窗中。无需离开 Word，即可就文档提问、起草和排版内容，或逐项审阅修改建议。向模型分享哪些文档内容、将哪些更改写入文档，始终完全由您掌控。

<a id="功能特点"></a>
## ✨ 功能特点

- **多平台直连支持**：
  - **OpenAI**：原生 Responses API（默认预填可修改的模型名如 `gpt-5.4-mini`）以及自定义 OpenAI 兼容 Chat Completions 端点
  - **Anthropic Claude**：使用 Anthropic API 密钥直连原生 Messages API
  - **OpenRouter 与 DeepSeek**：内置预设端点与可编辑模型名称，开箱即用
  - **Azure OpenAI**：支持自定义部署名称以及 Azure Responses / Chat Completions 协议
  - **Google Gemini**：直连 Gemini API
  - **Groq**：接入 Groq 高速推理接口
  - **Ollama**：连接本机运行的本地模型，支持按需点击**列出已安装的模型**自动发现
  - 支持按配置自定义模型名称、端点地址、温度、上下文上限与最大输出 Token 数

- **文档对话与多工作流**：
  - 统一任务窗格内置四种工作流：**提问**、**草稿**、**提出编辑建议**与**智能体**
  - 本地预览选区、文档分节或长文档窗口（每个正文窗口最多 192 段、单次最多 24 个内容块），提问和起草模式还提供只读的**全部段落文本**选项（最多 512 段 / 64 KiB）
  - 实时流式输出，支持通过已核对的来源标记一键跳转回 Word 原文位置
  - 对话历史支持搜索、重命名、导出下载以及从任意回复创建分支

- **可控的智能体（Agent）模式**：
  - 内置 12 项涵盖通用计算、文档读取、编辑与排版的工具，可按需逐项开启或关闭
  - 支持按标题或关键词检索长文档、查看表格单元格、读取批注和文档属性、准备文本/Markdown/样式修改并定位原文来源
  - 灵活的执行策略：默认**应用前确认**，也可切换为**自动应用安全编辑**（仅自动应用未受保护正文中经核验的单行纯文本插入与替换）
  - 内置**编辑历史**回执与实时撤销能力（**若未变动则撤销这些编辑**）

- **安全审阅、排版与 Word 原生修订**：
  - 逐条对比修改建议，支持编辑单条建议内容并勾选应用子集
  - 在兼容的桌面版 Word 中，受支持的文本修改可生成 Word 原生**修订（Tracked Changes）**
  - 支持整理标题、段落、列表与表格，内置样式配方一键规范格式
  - 在本机将 DOCX 模板的样式和页面设置套用到另一份文档，下载排版后的副本
  - 预览并将受支持的 Markdown（标题、列表、强调、表格、链接）转换为 Word 格式，或按纯文本插入

- **本地草稿、写作任务与参考来源**：
  - 内置**本地草稿**编辑器（无需连接模型即可使用），支持本地生成并**下载 DOCX** / TXT / MD（只读文档下也可导出）
  - 内置参数化**写作任务**（根据笔记起草、执行摘要、保留事实并精简、调整受众与语气、翻译、语法与校对、术语检查及报告/信函样式），支持自定义保存任务及导入/导出带版本的 JSON 配方包
  - **参考来源**：支持粘贴文本或在本地读取未加密的 `.docx`、`.txt`、`.md` 文件，编辑摘录并在明确同意后分享给模型

- **现代化体验与无障碍设计**：
  - 专为窄幅 Word 任务窗格优化的简洁布局与键盘导航
  - 完整双语界面（**简体中文**与 **English**）
  - 外观主题支持**跟随系统**、**浅色**、**深色**与**高对比度**
  - 基于浏览器 IndexedDB 本地存储，支持工作区备份导出与导入

<a id="开始使用"></a>
## 🚀 开始使用

### 环境要求

#### 软件

- **Microsoft Word**：Windows、Mac 或网页版 Microsoft 365 Word，需支持 `WordApi 1.3` 及所需的核心 Office API。
  - 网页版 Word 在所需 API 可用时支持文档读取与预览。
  - 应用编辑与原生修订需要兼容的桌面版 Word，并支持 `WordApi 1.6`、`WordApiDesktop 1.4` 以及对应操作所需的 API（[Word API 要求集](https://learn.microsoft.com/en-us/office/dev/add-ins/reference/requirement-sets/word-api-requirement-sets)）。
- **[Edge WebView2 运行时](https://developer.microsoft.com/en-us/microsoft-edge/webview2/)**（Windows）
- **Node.js 24**（`24.22.1`）与 **pnpm 12**（`12.11.2`）（仅本地自托管或源码构建时需要）

> **注意**：仅适用于 `.docx` 文件（不兼容旧版 `.doc` 格式）。

#### API 访问

准备好模型名称以及对应服务商的 API 密钥：

- **OpenAI**：从 [OpenAI Platform](https://platform.openai.com/account/api-keys) 获取 API 密钥
- **Anthropic Claude**：从 [Anthropic Console](https://console.anthropic.com/) 获取 API 密钥（[Claude 模型列表](https://platform.claude.com/docs/en/models/overview)）
- **OpenRouter**：在 [OpenRouter](https://openrouter.ai/models) 查看模型并获取密钥
- **DeepSeek**：从 [DeepSeek API 文档](https://api-docs.deepseek.com/zh-cn/) 获取 API 密钥
- **Azure OpenAI**：在 [Azure OpenAI Service](https://go.microsoft.com/fwlink/?linkid=2222006) 申请访问权限
- **Google Gemini**：从 [Google AI Studio](https://aistudio.google.com/apikey) 获取 API 密钥
- **Groq**：从 [Groq Console](https://console.groq.com/keys) 获取 API 密钥
- **Ollama**：使用 [Ollama](https://ollama.com/) 在本机运行本地模型（无需 API 密钥）

<a id="安装说明"></a>
## 💻 安装说明

请根据需求选择安装方式。托管版与自托管版清单共享同一个加载项 ID，仅安装与您实际站点匹配的那一份即可。

### 方式一：即刻使用（推荐）

*适合大多数用户，直接加载 `https://word.msq.pub` 托管版本，无需编写代码或构建。*

1. 下载托管清单并保存为 `manifest.xml`：[下载 manifest.xml](https://raw.githubusercontent.com/Kuingsmile/word-GPT-Plus/master/release/instant-use/manifest.xml)（仓库路径：[release/instant-use/manifest.xml](release/instant-use/manifest.xml)）。
2. 将其保存到计算机上的专用文件夹中（例如 Windows 下的 `C:\Users\username\Documents\WordGPT`）。
3. 按照下方的 [旁加载插件](#旁加载插件) 步骤安装。安装后在 Word 中显示为 **Word GPT Plus**。

> **中国用户注意**：如果访问 `word.msq.pub` 遇到网络问题，可尝试将 `msq.pub` 加入代理规则，或改用 [方式二：自托管](#方式二自托管高级)。

### 方式二：自托管（高级）

*适合开发者、纯本地环境或需要私有部署的团队。以下两种本机方式默认地址均为 `http://localhost:3000`。*

<details>
<summary><strong>发行版 ZIP（内置本地启动器，无需构建）</strong></summary>

*需要 Node.js 24。*

1. 从 [GitHub Releases](https://github.com/Kuingsmile/word-GPT-Plus/releases) 下载并完整解压发行版 ZIP。
2. 在解压后的目录（包含 `START-HERE.txt`）打开终端并运行：

   ```bash
   node serve-local.mjs
   ```

3. 保持终端运行，然后按照下方 [旁加载插件](#旁加载插件) 安装解压目录中的 `manifests/self-hosted.xml`。

</details>

<details>
<summary><strong>Docker Compose 部署</strong></summary>

1. 克隆仓库并在运行 Word 的电脑上启动容器：

   ```bash
   git clone https://github.com/Kuingsmile/word-GPT-Plus.git
   cd word-GPT-Plus
   docker compose up --build
   ```

2. 按照下方 [旁加载插件](#旁加载插件) 安装 [自托管清单](release/self-hosted/manifest.xml)。
3. 如需更改端口（例如 `WORD_GPT_STATIC_PORT=8080`），请运行 `pnpm manifest self-hosted http://localhost:8080` 生成对应清单。

</details>

<details>
<summary><strong>使用 Helm 部署到 Kubernetes</strong></summary>

使用 [Helm Chart](deployment/helm/word-gpt-plus/README.md) 部署与 Docker Compose 相同的静态站点镜像。
部署指南介绍了如何在本地 kind 集群中试用、从镜像仓库部署并配置 HTTPS Ingress，以及如何挂载团队提示词。
请按用户实际访问的 HTTPS 地址生成 Word 加载项清单。

</details>

<details>
<summary><strong>源码构建与静态 HTTPS 托管</strong></summary>

*需要 `package.json` 中指定的 Node.js 与 pnpm 版本。*

1. 克隆仓库并构建静态产物：

   ```bash
   git clone https://github.com/Kuingsmile/word-GPT-Plus.git
   cd word-GPT-Plus
   pnpm install --frozen-lockfile
   pnpm build
   ```

2. 将 `dist/` 目录下的所有文件发布到静态 HTTPS 站点的根路径。
3. 为您的实际站点生成清单，并在 Word 中安装生成的 `release/generated/manifests/manifest-static.xml`：

   ```bash
   pnpm manifest static https://word.example.com
   ```

</details>

更多部署说明请参阅 [构建和部署 Word GPT Plus](deployment/README.md#build-and-choose-a-manifest) 与 [Docker Compose](deployment/README.md#docker-compose)。

## 旁加载插件

开始使用 Word GPT Plus 前，需要将 `manifest.xml` 旁加载到 Microsoft Word 中。

### Windows（共享文件夹目录）

微软官方说明：[通过网络共享文件夹旁加载 Office 加载项](https://learn.microsoft.com/en-us/office/dev/add-ins/testing/create-a-network-shared-folder-catalog-for-task-pane-and-content-add-ins)。

1. 打开保存 `manifest.xml` 的文件夹（例如 `C:\Users\username\Documents\WordGPT`）。
2. 右键点击该文件夹，选择 **属性**。
3. 在 **属性** 对话框中切换到 **共享** 选项卡，点击 **共享**。
   ![Windows 文件夹属性共享选项卡](https://learn.microsoft.com/en-us/office/dev/add-ins/images/sideload-windows-properties-dialog.png)
4. 在 **网络访问** 对话框中添加您自己（及需要共享的其他用户），点击 **共享**，并记下文件夹名称下方显示的 **完整网络路径**。
   ![Windows 网络访问共享路径](https://learn.microsoft.com/en-us/office/dev/add-ins/images/sideload-windows-network-access-dialog.png)
5. 打开 Word 文档，点击 **文件 → 选项**。
6. 选择 **信任中心**，再点击 **信任中心设置**。
7. 选择 **受信任的加载项目录**（旧版界面中为 **信任的目录**）。
8. 在 **目录 URL** 中填入上述 **完整网络路径**，点击 **添加目录**。
9. 勾选 **在菜单中显示**，点击 **确定**。
   ![Word 信任中心受信任的加载项目录](https://learn.microsoft.com/en-us/office/dev/add-ins/images/sideload-windows-trust-center-dialog.png)
10. 关闭并重新启动 Word。
11. 点击 **开始 → 加载项 → 更多加载项 → 共享文件夹**（或 **插入 → 获取加载项 → 共享目录**），选择 **Word GPT Plus** 并添加。
12. 安装完成后，即可在 **开始** 选项卡中打开 **Word GPT Plus**。

<details>
<summary><strong>macOS</strong></summary>

1. 将 `manifest.xml` 复制到 `~/Library/Containers/com.microsoft.Word/Data/Documents/wef/`（若 `wef` 目录不存在请先创建）。
2. 完全退出并重新打开 Word。
3. 在 **开始 → 加载项** 中选择 **Word GPT Plus**。

</details>

<details>
<summary><strong>网页版 Word</strong></summary>

1. 在网页版 Word 中打开文档。
2. 点击 **开始 → 加载项 → 更多加载项**，若账户支持手动上传，选择 **上传我的加载项**。
3. 上传 `manifest.xml`，随后在 **开始** 选项卡中打开 **Word GPT Plus**。

</details>

更多平台安装与排查步骤请参见 [各平台安装步骤](deployment/README.md#word-installation)。

<a id="使用方法"></a>
## 📖 使用方法

### 1. 连接模型

1. 打开窗格中的 **连接**，选择提供商：**OpenAI Responses**、**Anthropic Claude**、**OpenRouter**、**DeepSeek**、**OpenAI 兼容**、**Azure OpenAI**、**Gemini**、**Groq** 或 **Ollama**。
2. 填写或确认模型名称（Azure 请填写部署名称）及所需 API 密钥。
   - 连接本机 **Ollama** 时，可点击 **列出已安装的模型** 按需读取模型列表。请确保通过 `OLLAMA_ORIGINS` 允许当前加载项来源访问（详见 [HTTPS 与本地模型](deployment/README.md#https-and-local-models)）。
   - 自托管或自定义端点需配置 CORS 允许加载项来源。
3. 点击 **测试连接** 验证配置，再点击 **保存并使用模型** 返回对话。
   - 新建的 **OpenAI Responses** 和 **Anthropic Claude** 配置默认开启工具调用；其他支持工具调用的模型可在 **模型选项** 中勾选 **此模型支持工具调用**。
4. 可在输入框下方快速切换模型。其他提供商的历史消息与导入的对话默认保留在本地，仅当勾选 **包括来自其他提供商或导入的历史消息** 后才会随请求发送。

### 2. 文档工作流

在 **对话** 中按需切换工作流：

- **提问**：解释段落、回答文档相关问题，并通过已核对的来源标记定位原文。
- **草稿**：将笔记整理为初稿、生成摘要或翻译文本，预览位置后以纯文本或 Markdown 格式插入 Word。
- **提出编辑建议**：在保留事实的前提下生成结构化修改建议，便于逐条审阅。
- **智能体**：让模型通过内置 Word 工具分步骤检索、读取并准备文档修改。

**附带文档上下文：**

1. 点击 **添加上下文 → 选中文本**（或选择某一节 / **文档正文**），点击 **预览** 在本地确认将读取的内容。
2. 处理长文档时，每个正文窗口最多覆盖 192 个段落（单次最多选取 24 个内容块），支持检查覆盖范围、跳转到标题或按顺序浏览。
3. 在 **提问** 与 **草稿** 模式下，还可在文档正文或分节中选择 **范围设置 → 全部段落文本**。每次发送前需先本地预览，按顺序读取纯段落文本（不含格式、对象、页眉、页脚与批注/脚注），上限为 512 段、每段 16,384 个 UTF-16 代码单元、JSON 总计 64 KiB。
4. 点击 **发送** 将所选范围分享给模型，随时可移除上下文标签以停止附带。

**审阅与应用结果：**

- 在任意已完成的回复下方点击 **用作草稿**，即可在不改动原回复的情况下修改副本，支持下载或选择插入位置后点击 **审阅草稿插入**。
- 审阅编辑建议时，可逐条对比、修改内容并仅勾选需要的更改应用，在兼容的桌面版 Word 中还可生成原生 **修订**。

### 3. 智能体模式（Agent）

选择 **智能体** 并搭配支持工具调用的模型。受支持的工具默认开启，可在 **已启用工具** 中按需逐项关闭。

**通用工具** *（无需选择 Word 范围即可使用）*：

- 获取当前日期和时间（UTC 或指定时区）
- 计算十进制算术表达式

**文档读取工具**：

- 按标题路径、标题级别或关键词搜索。段落摘录会显示列表标记、从 0 开始的列表级别和以磅为单位的缩进。
- 在支持分页的 Word 中，选择**文档正文**或**分节正文**后，可按实际页序筛选。从文档第一页开始计数，与自定义页码无关。结果包含与该页相交的完整段落或表格，可能跨页。长文档仍按上述窗口分批读取。
- 在 Word 中选中已核验的来源，或将光标移至其开头或末尾
- 查看简单表格维度与当前选中单元格内容
- 读取文档属性（标题、主题、类别、关键词）
- 读取所选范围内的批注及解决状态

**文档编辑与排版工具**：

- 基于核验后的段落提出文本编辑建议
- 在所选段落处插入或替换纯文本或格式化 Markdown
- 在同一次审阅中应用标题样式并在段首插入分页符
- 将相邻的完整段落设为同一编号或项目符号列表，调整列表级别、左缩进和首行缩进
- 更新当前选中的表格单元格
- 按您的执行策略应用已核验的编辑方案

**执行策略与安全保障：**

- **应用前确认** *（默认）*：每次写入前可先审阅或修改预览，再选择应用或拒绝；智能体会接收结果并自动继续。一旦拒绝或写入结果不确定，本次任务将停止后续写入。
- **自动应用安全编辑**：在未受保护的文档正文中自动应用经核验的单行纯文本插入和替换；删除、富文本、格式调整、修订与表格修改仍需您审阅。此选择保留至再次更改或重新加载窗格。
- **编辑历史与撤销**：在 **编辑历史** 中查看每次操作的回执。只要 Word 仍能核验目标，即可点击撤销未发生变化的编辑（同一段落的多次编辑需从最新一次开始依次撤销），也可直接使用 Word 的撤销功能。
- **运行配额**：单次任务最多运行 10 分钟、执行 64 步（每次模型请求与工具操作各计 1 步）。

**智能体提示词示例：**

- *“查找预算章节，总结核心数据，并为开头段落提出更精炼的修改建议。”*
- *“读取当前范围内的批注，针对未解决的批注逐条提出编辑建议。”*
- *“整理所选分节中的标题层级和项目符号列表。”*
- *“在第 3 页查找‘研究结果’这一段，应用标题 1 样式并在段首插入分页符。”*
- *“将选中的段落设为一个连续编号的列表，保留原文。”*

### 4. 写作任务与配方

点击 **+ → 写作任务** 选用可复用的提示词模板。在选择器中切换任务会保留已输入的参数，且不会覆盖您已经输入的消息（除非手动勾选替换）。

内置任务包括：

- **根据笔记起草** — 将零散笔记整理为适合目标读者的初稿
- **执行摘要** — 在字数上限内提炼结论、风险与后续行动
- **保留事实并精简** — 在不丢失事实和术语的前提下压缩篇幅
- **调整受众与语气** — 按目标读者和语气改写，不改变原有承诺
- **翻译** — 准确翻译并保留数字、姓名、日期与专业术语
- **语法与校对** — 逐条列出语法和拼写修正并说明原因
- **术语检查** — 对照首选术语表检查一致性
- **报告样式 / 信函样式** — 在选定范围内一键规范内置 Word 样式

您还可以在 **偏好设置** 中保存自定义任务，以及导入或导出带版本的 JSON 配方包。

在私有自托管站点上，管理员可通过 **偏好设置 → 任务 → 导出团队提示词** [发布团队提示词](deployment/README.md#team-prompts)。
在 **写作任务** 中勾选 **仅显示团队提示词**，即可查看并在当前对话中使用共享版本。请在站点端限制文件的访问权限。
发送消息时，所选模型会收到相应的任务指令。

### 5. 本地草稿与导出 Word 文档（DOCX）

- 打开 **+ → 本地草稿** 即可在不连接任何模型的情况下输入或粘贴文本，也可在任意回复下方点击 **用作草稿** 进行二次编辑。
- 保留 **纯文本** 可原样保留文字与标点，切换到 **Markdown** 可预览标题、列表、强调、表格与链接。
- 点击 **下载 DOCX** 在本地生成独立的 `.docx` 文件——即使当前文档为只读或无编辑权限也可使用；点击草稿标题栏下载图标可导出 `.txt` 或 `.md` 源文件。
- 容量上限：导出的 DOCX 最多支持 32,768 个 UTF-16 代码单元和 512 个内容块；单次插入 Word 上限为 32,768 个代码单元和 256 个内容块。
- 在同一对话中通过 **+ → 继续编辑本地草稿** 可恢复编辑。草稿修改仅保存在内存中，关闭窗格前请先下载，且本地草稿绝不会被添加到模型请求中。

### 6. 套用 DOCX 模板

1. 保存两个文件，打开 **+ → 套用 DOCX 模板**。在**模板 DOCX** 中选择 `template.docx`，在**待排版文档**中选择 `user.docx`。
2. 查看**排版选项**。默认套用模板中的文档默认格式、匹配的段落样式和字符样式，并将模板最后一节的纸张大小和页边距应用到副本的所有节。如需保留原页面设置，请取消勾选该选项。
3. 核对更新的样式名称和节数，点击**下载排版后的副本**，保存 `user-formatted.docx`。处理全程在本机完成，无需连接模型，两个原文件和 Word 中打开的文档均保持不变。

建议在两个文件中使用同名的 Word 样式，例如“正文”和“标题 1”。如果模板中的示例是手动排版的，可选择从正文中每种样式的首个非空段落及其首组文字提取格式。待排版文档中的手动格式默认优先，也可选择覆盖正文段落中与模板冲突的字体、字号、颜色、间距、对齐方式和缩进。

工具读取 Word 中实际设置的格式，无法理解用文字写出的排版要求，也不会自动判断哪些段落应作为标题。副本保留待排版文档的主题、编号、表格样式、图片、链接、页眉和页脚。请使用带有样式、未签名且未加密的标准 `.docx` 文件，每个文件不超过 8 MiB，正文和样式 XML 各不超过 2 MiB。

### 7. 参考来源

1. 打开 **+ → 参考来源**，粘贴文本或点击 **打开本地文件**。
2. 核对提取的文本，按需选择片段、修改标题和摘录，点击 **添加摘录**。
3. 勾选要引用的摘录并明确允许向所选模型分享，然后在 **提问** 或 **草稿** 模式下发送。

- **支持的文件**：不超过 8 MiB 的未加密 `.docx`（正文 XML 不超过 2 MiB）以及不超过 1 MiB 的 UTF-8 `.txt` / `.md` 文件。仅提取正文文本，不含排版、页眉、批注或嵌入媒体。
- **上限**：最多添加 4 段摘录，每段不超过 8,192 个 UTF-16 代码单元（同时受请求总容量限制）。文件内容仅暂存于当前窗格，切换对话或关闭窗格后即清除。

### 8. 配置建议

- **温度（Temperature）**：留空则使用模型默认设置；事实性问答或编辑建议可调低（0.2–0.5），创意写作可适当调高（0.7–1.0）。
- **Token 上限**：在 **连接** 中按模型分别设置上下文窗口与最大输出 Token 数。
- **自定义 Base URL 与本地模型**：接入兼容接口时选择 **OpenAI 兼容** 并填写完整前缀（如包含 `/v1`）；本地服务需配置 CORS 允许加载项来源。
- **语言与外观**：在 **偏好设置** 中随时切换简体中文/英语，以及跟随系统、浅色、深色或高对比度主题。

<a id="隐私与安全"></a>
## 🔒 隐私与安全

- **本地存储**：模型配置、偏好设置、任务配方与已保存的对话均存储在当前浏览器或 Word 用户配置的 IndexedDB（`WordGPTPlus` 工作区）中。
- **密钥默认仅存内存**：新输入的 API 密钥默认仅保留在当前窗格内存中，只有勾选 **在此设备上记住 API 密钥** 才会持久保存。加载项所在站点的脚本可以访问已记住的密钥，请仅安装来自可信站点的清单。
- **直连模型**：任务窗格直接向您选择的模型端点（或本机 Ollama）发起请求，没有中间应用服务器中转您的文档或密钥。
- **备份与升级**：可在 **偏好设置 → 备份** 中导出和导入工作区备份（备份不含已保存的密钥、未发送的消息及手动修改的草稿）。升级部署前建议先导出备份以便回退。2.x 版本的数据与密钥保留在原存储中不受影响；首次使用新版工作区请在 **连接** 中配置模型。

详情请参阅 [隐私说明](public/PrivacyPage.html) 与 [备份与升级](deployment/README.md#backups-and-upgrades)。

## 🤝 贡献

欢迎提交 Issue 反馈问题、提出建议或发起 Pull Request：[GitHub Issues](https://github.com/Kuingsmile/word-GPT-Plus/issues)。

参与本地开发时，请使用 [package.json](package.json) 中指定的 Node.js 与 pnpm 版本：

```bash
pnpm install --frozen-lockfile
pnpm dev:browser   # 在模拟浏览器宿主中预览任务窗格
pnpm dev           # 启动本地开发服务并在 Microsoft Word 中测试
pnpm verify        # 运行格式、代码检查、类型、契约、构建、体积预算与发布校验
pnpm test:browser  # 在 Chrome 中运行生产构建 UI 与无障碍测试
```

更多说明请参阅 [工作区设置](deployment/README.md#build-and-choose-a-manifest)、[Word 本地开发](deployment/README.md#https-and-local-models) 以及 [架构与验证说明](deployment/architecture.md)。

## 📄 许可证

Word GPT Plus 采用 [MIT 许可证](LICENSE)。

## ⭐️ 支持项目

如果这个项目帮助到了你，欢迎点个 ⭐️ 支持一下！
