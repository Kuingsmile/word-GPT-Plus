<div align="center">
  <a href="https://github.com/Kuingsmile/word-GPT-Plus">
    <img src="./public/logo.svg" alt="Word GPT Plus 标志" height="100">
  </a>

  <h2 align="center">Word GPT Plus</h2>
  <p align="center">
    就 Microsoft Word 文档提问，或让智能体直接编辑文档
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

Word GPT Plus 是一款开源的 Microsoft Word 加载项。连接模型后，可直接就当前文档提问，或让智能体在 Word 中编辑文档。回复会在任务窗格中实时显示，支持复制、直接插入 Word 和下载 DOCX。

<a id="功能特点"></a>
## ✨ 功能特点

- **多平台直连支持**：
  - **OpenAI** 支持原生 Responses API（默认模型为 `gpt-5-mini`）以及自定义 OpenAI 兼容 Chat Completions 端点
  - **Anthropic Claude**：使用 Anthropic API 密钥直连原生 Messages API
  - **OpenRouter 与 DeepSeek**：内置预设端点与可编辑模型名称，开箱即用
  - **Azure OpenAI**：支持自定义部署名称以及 Azure Responses / Chat Completions 协议
  - **Google Gemini**：直连 Gemini API
  - **Groq**：接入 Groq 高速推理接口
  - **Ollama**：连接本机运行的本地模型，支持按需点击**列出已安装的模型**自动发现
  - 支持按配置自定义模型名称、端点地址、温度、上下文上限与最大输出 Token 数

- **提问与智能体**
  - 默认附带正文全文和当前选区。可取消勾选 **当前文档**，关闭自动附带功能。
  - 在不同模型间继续对话，支持搜索、导出历史和创建分支。
  - 连接 Word 后智能体可使用 16 项工具，包括跨区域读取、添加批注、查找和替换、创建表格、调整行列、批量修改单元格、定位和排版。
  - 可在窗格中停止请求，在 Word 中撤销修改。

- **Word 编辑**
  - 默认按 Markdown 排版，可切换为纯文本，也可单独插入代码块或表格。
  - 通过 **文档组织与样式** 在本地调整段落、列表、缩进和表格。
  - 可将回复下载为 DOCX，或为其他文档套用 DOCX 模板并下载副本。

- **写作任务与参考资料**
  - 支持带参数的任务、自定义提示词与带版本的团队任务包。
  - 提问和智能体均可使用粘贴的文本和本地 DOCX、TXT、Markdown、PDF 文件及图片。添加后自动选中。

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
  - 可用操作取决于文档权限与当前 Word 版本支持的 [Word API](https://learn.microsoft.com/en-us/office/dev/add-ins/reference/requirement-sets/word-api-requirement-sets)。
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
   - 使用 OpenAI、OpenRouter、DeepSeek、Groq、Anthropic、Gemini 或 OpenAI 兼容服务时，点击 **获取模型列表** 即可从当前端点查询并选择模型，也可以直接输入名称。
   - 新建 **DeepSeek** 配置时默认使用 [`deepseek-flash`](https://api-docs.deepseek.com/zh-cn/)，图片输入默认关闭。如需将已有配置切换到 Flash，请在 **已保存的模型** 中选择该配置，将 **模型名称** 改为 `deepseek-flash`，然后点击 **保存并使用模型**。
   - 连接本机 **Ollama** 时，可点击 **列出已安装的模型** 按需读取模型列表。请确保通过 `OLLAMA_ORIGINS` 允许当前加载项来源访问（详见 [HTTPS 与本地模型](deployment/README.md#https-and-local-models)）。
   - 自托管或自定义端点需配置 CORS 允许加载项来源。
3. 点击 **测试连接** 验证配置，再点击 **保存并使用模型** 返回对话。
   - 新配置默认启用工具调用，输出上限为 8,192 个令牌。请按实际模型能力在 **模型选项** 中调整工具调用、图片输入与令牌上限。
4. 在输入框下方切换模型即可继续对话。新模型会收到之前的消息，包括导入的对话历史。若要单独开始，请新建对话。

### 2. 就文档提问

选择 **提问** 后，回复会实时显示。发送消息时会读取 Word 正文全文与当前选中的文本。例如，可以选中某段并询问“这段内容对最后一节规定的截止日期有什么影响？”

窗格会记住上次选择的 **提问** 或 **智能体** 模式。选中 Word 文本后，窗格会显示字数和四个快捷操作。点击后只发送当前选区与任务要求，保留输入框中的草稿。**提问** 模式在对话中返回结果。**智能体** 模式下，**润色**、**翻译**、**精简** 会替换选区，**提取要点** 会要求智能体保留原文并在选区后插入要点列表。

点击消息旁的 **编辑并重新发送** 可修改提问，点击回复下方的 **重新生成** 可再次发送原问题。两者都会使用当前模型、模式和附件，替换这条回复及之后的所有消息。如需保留两个版本，请先创建对话分支。之前对 Word 的修改会保留，智能体可能再次修改文档。

仅需聊天时，请选择 **提问**，取消勾选 **当前文档** 和参考资料。仍可复制或插入回复。长文档或较长的对话可能超出模型的上下文窗口，此时可选择支持更长上下文的模型、新建对话或减少附件。

### 3. 使用智能体编辑 Word

选择 **智能体** 并描述需求，例如“找到交付计划，把周一改成周二，并将标题设为二级标题”。智能体可读取正文、选区、节、页眉、页脚、脚注、尾注、批注、文档属性和表格，还能定位文本并连续执行多项修改。

在 **连接** 中为支持图片的模型启用视觉功能后，智能体可以查看选区、指定段落或正文中的行内图片。调用此工具时，图片数据和替代文字会发送到当前模型服务。

**智能体会直接修改 Word 文档。** 取消勾选 **当前文档** 后，智能体仍可调用 Word 工具。展开对话中的执行步骤可查看结果，完成后可点击段落链接，在 Word 中选中对应范围。点击 **停止** 可结束本次运行，已经发给 Word 的操作仍可能完成。遇到同步错误时，请先检查文档再重试。可在 Word 中按 Ctrl+Z（macOS 上按 ⌘Z）撤销修改。

**编辑时开启修订** 默认关闭。勾选后，在支持的 Word 版本中，智能体写入前会临时开启修订，写入后恢复之前的设置，方便您在 Word 中接受或拒绝修改。若无法启用修订，窗格会提示并沿用 Word 当前的修订设置。

打开 **+ → 文档组织与样式** 可在本地读取大纲、跳转至标题、设置样式或列表、移动段落和修改所选单元格，无需连接模型。

### 4. 写作任务与配方

在空白输入框中输入 `/`，或点击 **+ → 写作任务** 搜索模板。按 Esc 可返回输入框。在选择器中切换任务会保留已输入的参数，除非勾选替换，否则会保留当前消息。

内置任务包括：

- **根据笔记起草** — 将零散笔记整理为适合目标读者的初稿
- **执行摘要** — 在字数上限内提炼结论、风险与后续行动
- **保留事实并精简** — 在不丢失事实和术语的前提下压缩篇幅
- **调整受众与语气** — 按目标读者和语气改写，不改变原有承诺
- **翻译** — 准确翻译并保留数字、姓名、日期与专业术语
- **语法与校对** — 逐条列出语法和拼写修正并说明原因
- **术语检查** — 对照首选术语表检查一致性
- **报告样式 / 信函样式** — 点击 **将样式应用到文档** 即可为全文应用 Word 内置样式，并保留输入框中的消息。

您还可以在 **偏好设置** 中保存自定义任务，以及导入或导出带版本的 JSON 配方包。

在私有自托管站点上，管理员可通过 **偏好设置 → 任务 → 导出团队提示词** [发布团队提示词](deployment/README.md#team-prompts)。
在 **写作任务** 中勾选 **仅显示团队提示词**，即可查看并在当前对话中使用共享版本。请在站点端限制文件的访问权限。
发送消息时，所选模型会收到相应的任务指令。

### 5. 插入或下载回复

- 点击 **插入（替换选区）** 可按格式替换选区，未选中文本时插入到光标处。按钮会显示已保存的默认位置。点击代码块或表格旁的 **插入 Word** 可单独插入该内容。
- 点击相邻箭头可选择其他位置。默认勾选 **按 Markdown 排版**，取消勾选后插入纯文本。默认位置可在 **偏好设置 → 插入偏好** 中修改。
- 若服务商返回推理内容，可展开 **思考过程** 查看。复制、插入、下载 DOCX 及保存对话时仅保留正式回复。
- 点击 **复制回答** 可复制原文，点击 **下载 DOCX** 可生成独立文件。只读文档也可使用这两项功能。

### 6. 套用 DOCX 模板

1. 保存两个文件，打开 **+ → 套用 DOCX 模板**。在**模板 DOCX** 中选择 `template.docx`，在**待排版文档**中选择 `user.docx`。
2. 查看**排版选项**。默认套用模板中的文档默认格式、匹配的段落样式和字符样式，并将模板最后一节的纸张大小和页边距应用到副本的所有节。如需保留原页面设置，请取消勾选该选项。
3. 核对更新的样式名称和节数，点击**下载排版后的副本**，保存 `user-formatted.docx`。处理全程在本机完成，无需连接模型，两个原文件和 Word 中打开的文档均保持不变。

建议在两个文件中使用同名的 Word 样式，例如“正文”和“标题 1”。如果模板中的示例是手动排版的，可选择从正文中每种样式的首个非空段落及其首组文字提取格式。待排版文档中的手动格式默认优先，也可选择覆盖正文段落中与模板冲突的字体、字号、颜色、间距、对齐方式和缩进。

工具读取 Word 中实际设置的格式，无法理解用文字写出的排版要求，也不会自动判断哪些段落应作为标题。副本保留待排版文档的主题、编号、表格样式、图片、链接、页眉和页脚。请使用带有样式、未签名且未加密的标准 `.docx` 文件。

### 7. 参考资料

1. 将文件拖到输入区，或打开 **+ → 参考资料 → 添加文件**。可直接在输入框粘贴图片，也可在 **参考资料** 中粘贴文本，按需填写标题后点击 **添加参考资料**。
2. 加载项在本地读取 UTF-8 编码的 TXT、Markdown、DOCX 正文及未加密 PDF 中可选择的文字。扫描件需先另行识别。可点击 **查看文本** 核对内容。PNG、JPEG、GIF 和 WebP 图片需使用支持图片输入的模型。
3. 添加后自动选中。点击输入框上方的 × 可移除附件。**提问** 和 **智能体** 模式下，所选图片只随一条消息发送，再次使用时请重新添加。选中的文档和粘贴文本会随每条普通消息发送，直到取消勾选、移除资料、切换对话或关闭窗格。

### 8. 配置建议

- **温度（Temperature）**：留空则使用模型默认设置；事实性问答或编辑建议可调低（0.2–0.5），创意写作可适当调高（0.7–1.0）。
- **Token 上限**：在 **连接** 中按模型分别设置上下文窗口与最大输出 Token 数。
- **自定义 Base URL 与本地模型**：接入兼容接口时选择 **OpenAI 兼容** 并填写完整前缀（如包含 `/v1`）；本地服务需配置 CORS 允许加载项来源。
- **语言与外观**：在 **偏好设置** 中随时切换简体中文/英语，以及跟随系统、浅色、深色或高对比度主题。

<a id="隐私与安全"></a>
## 🔒 隐私与安全

- **本地存储**：模型配置、偏好设置、任务配方与已保存的对话均存储在当前浏览器或 Word 用户配置的 IndexedDB（`WordGPTPlus` 工作区）中。
- 新配置默认勾选 **在此设备上记住 API 密钥**。若只想在本次会话使用密钥，请取消勾选并保存配置。加载项所在站点的脚本可以访问已记住的密钥，请仅安装来自可信站点的清单。
- 在 **对话历史** 中点击垃圾桶按钮并确认，即可删除该对话和对应的编辑记录。此操作无法撤销，如需留存可先导出备份。
- **直连模型**：任务窗格直接向您选择的模型端点（或本机 Ollama）发起请求，没有中间应用服务器中转您的文档或密钥。
- **备份与升级**：可在 **偏好设置 → 备份** 中导出和导入工作区备份（备份不含已保存的密钥、未发送的消息和参考文件）。升级部署前建议先导出备份以便回退。2.x 版本的数据与密钥保留在原存储中不受影响；首次使用新版工作区请在 **连接** 中配置模型。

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
