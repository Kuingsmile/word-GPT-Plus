<div align="center">
  <a href="https://github.com/Kuingsmile/word-GPT-Plus">
    <img src="./public/logo.svg" alt="Word GPT Plus logo" height="100">
  </a>

  <h2 align="center">Word GPT Plus</h2>
  <p align="center">
    Ask, draft, revise, and run AI Agents in Microsoft Word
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
    <a href="#features">Features</a> •
    <a href="#getting-started">Getting Started</a> •
    <a href="#installation">Installation</a> •
    <a href="#usage">Usage</a>
  </p>
</div>

English | [简体中文](README_cn.md) · [Changelog](CHANGELOG.md)

<a id="introduction"></a>
## 📋 Introduction

Word GPT Plus is an open-source Microsoft Word add-in that brings your choice of AI models and a document-aware Agent directly into the Word task pane. Ask questions about a document, draft and format new content, or review scoped edits without leaving Word. You stay in control of what content is shared with your model and which changes are applied to your document.

<a id="features"></a>
## ✨ Features

- **Multiple AI Providers with Direct Connections**:
  - **OpenAI**: Native Responses API (with editable model names such as `gpt-5.4-mini`) and custom OpenAI-compatible Chat Completions endpoints
  - **Anthropic Claude**: Native Messages API with your Anthropic API key
  - **OpenRouter & DeepSeek**: Built-in presets with prefilled endpoints and editable model names
  - **Azure OpenAI**: Custom deployment names with Azure Responses and Chat Completions support
  - **Google Gemini**: Direct Gemini API integration
  - **Groq**: Fast inference via Groq API
  - **Ollama**: Local models on your machine with on-demand **List installed models** discovery
  - Custom model names, endpoints, temperature, context limits, and output token budgets per profile

- **Document-Aware Chat & Workflows**:
  - Unified task pane with four workflows: **Ask**, **Draft**, **Propose edits**, and **Agent**
  - Local document preview for selected text, a section, or long document windows (up to 192 paragraphs per window / 24 blocks), plus a read-only **All paragraph text** option (up to 512 paragraphs / 64 KiB)
  - Real-time streaming replies with verified source markers that jump back to Word
  - Searchable conversation history with renaming, downloading, and branching

- **Intelligent Agent Mode with Guarded Execution**:
  - 12 built-in tools for utility calculations, document reading, editing, and formatting—toggle individual tools on or off
  - Search long documents by heading or keyword, inspect table cells, read comments and document properties, prepare text/Markdown/style edits, and navigate to live sources
  - Configurable execution policy: **Confirm before applying** (default) or **Auto-apply safe edits** for verified single-line plain text insertions and replacements
  - **Edit history** with receipts and live undo (**Undo these edits if unchanged**)

- **Safe Review, Formatting & Native Tracked Changes**:
  - Compare proposed edits side by side, revise individual suggestions, and approve only the changes you want
  - Generate native Word **Tracked Changes** for supported text edits on compatible desktop Word
  - Organize headings, paragraphs, lists, and tables with explicit style recipes
  - Apply a DOCX template to another file locally and download a formatted copy
  - Preview and convert supported Markdown (headings, lists, emphasis, tables, links) into Word formatting, or insert literal text

- **Local Drafts, Writing Tasks & Reference Sources**:
  - Built-in **Local draft** editor (works even without connecting a model) and **Download DOCX** / TXT / MD export (works even in read-only documents)
  - Parameterized **Writing tasks** (drafting, summarizing, shortening, tone revision, translation, proofreading, terminology check, and style recipes), plus custom saved tasks and versioned JSON recipe packs
  - **Reference sources**: Paste text or extract editable excerpts locally from unencrypted `.docx`, `.txt`, or `.md` files with explicit per-excerpt sharing approval

- **Modern Experience & Accessibility**:
  - Clean layout designed for narrow Word task panes with keyboard navigation
  - Bilingual interface (**English** and **简体中文**)
  - Appearance themes: **System**, **Light**, **Dark**, and **High contrast**
  - Local IndexedDB storage with exportable workspace backups

<a id="getting-started"></a>
## 🚀 Getting Started

### Requirements

#### Software

- **Microsoft Word**: Microsoft 365 Word on Windows, Mac, or Word on the web supporting `WordApi 1.3` and the required core Office APIs.
  - Word on the web supports reading and previews where the required APIs are available.
  - Applying edits and native tracked changes requires compatible desktop Word with `WordApi 1.6`, `WordApiDesktop 1.4`, and the APIs for the operation. ([Word API requirement sets](https://learn.microsoft.com/en-us/office/dev/add-ins/reference/requirement-sets/word-api-requirement-sets))
- **[Edge WebView2 Runtime](https://developer.microsoft.com/en-us/microsoft-edge/webview2/)** (Windows)
- **Node.js 24** (`24.22.1`) and **pnpm 12** (`12.11.2`) (only required for self-hosting locally or building from source)

> **Note**: Works with `.docx` files (not compatible with legacy `.doc` format).

#### API Access

Prepare a model name and, where required, an API key from your preferred provider:

- **OpenAI**: Obtain an API key from [OpenAI Platform](https://platform.openai.com/account/api-keys)
- **Anthropic Claude**: Obtain an API key from [Anthropic Console](https://console.anthropic.com/) ([Claude models](https://platform.claude.com/docs/en/models/overview))
- **OpenRouter**: Browse models and keys at [OpenRouter](https://openrouter.ai/models)
- **DeepSeek**: Obtain an API key from [DeepSeek API Docs](https://api-docs.deepseek.com/)
- **Azure OpenAI**: Apply for access at [Azure OpenAI Service](https://go.microsoft.com/fwlink/?linkid=2222006)
- **Google Gemini**: Request an API key from [Google AI Studio](https://aistudio.google.com/apikey)
- **Groq**: Get your API key from [Groq Console](https://console.groq.com/keys)
- **Ollama**: Run local models with [Ollama](https://ollama.com/) (no API key required)

<a id="installation"></a>
## 💻 Installation

Choose the deployment method that best suits your needs. Both hosted and self-hosted manifests share the same add-in ID—install only the one that matches your site.

### Method 1: Instant Use (Recommended)

*Best for most users. Loads the hosted version at `https://word.msq.pub` with no build required.*

1. Download the hosted manifest as `manifest.xml`: [Download manifest.xml](https://raw.githubusercontent.com/Kuingsmile/word-GPT-Plus/master/release/instant-use/manifest.xml) (also available in this repository at [release/instant-use/manifest.xml](release/instant-use/manifest.xml)).
2. Save it to a dedicated folder on your computer (for example, `C:\Users\username\Documents\WordGPT` on Windows).
3. Proceed to the [Add-in Installation Guide](#add-in-installation-guide). The add-in appears in Word as **Word GPT Plus**.

> **Note for users in China**: If you experience connectivity issues with `word.msq.pub`, add `msq.pub` to your proxy rules or use [Method 2: Self-Hosted](#method-2-self-hosted-advanced).

### Method 2: Self-Hosted (Advanced)

*For developers, local-only setups, or teams hosting on their own infrastructure. Both local options default to `http://localhost:3000`.*

<details>
<summary><strong>Release ZIP (Local Launcher, No Build Required)</strong></summary>

*Requires Node.js 24.*

1. Download and extract the complete release ZIP from [GitHub Releases](https://github.com/Kuingsmile/word-GPT-Plus/releases).
2. Open a terminal in the extracted folder (the one containing `START-HERE.txt`) and run:

   ```bash
   node serve-local.mjs
   ```

3. Keep the terminal running and install `manifests/self-hosted.xml` from that folder by following the [Add-in Installation Guide](#add-in-installation-guide).

</details>

<details>
<summary><strong>Docker Compose</strong></summary>

1. Clone the repository and start the local container on the computer running Word:

   ```bash
   git clone https://github.com/Kuingsmile/word-GPT-Plus.git
   cd word-GPT-Plus
   docker compose up --build
   ```

2. Install the [self-hosted manifest](release/self-hosted/manifest.xml) by following the [Add-in Installation Guide](#add-in-installation-guide).
3. To use a different port (e.g., `WORD_GPT_STATIC_PORT=8080`), generate a matching manifest with `pnpm manifest self-hosted http://localhost:8080`.

</details>

<details>
<summary><strong>Kubernetes with Helm</strong></summary>

Use the [Helm chart](deployment/helm/word-gpt-plus/README.md) to deploy the same static image as Docker Compose.
The guide covers a local kind cluster, a registry image with HTTPS Ingress, and optional team prompts.
Generate the Word manifest for the exact HTTPS origin that users will open.

</details>

<details>
<summary><strong>Build from Source / Static HTTPS Hosting</strong></summary>

*Requires the Node.js and pnpm versions pinned in `package.json`.*

1. Clone, install, and build the static site:

   ```bash
   git clone https://github.com/Kuingsmile/word-GPT-Plus.git
   cd word-GPT-Plus
   pnpm install --frozen-lockfile
   pnpm build
   ```

2. Publish the contents of `dist/` at the root of a static HTTPS site.
3. Generate a manifest for your exact origin and install `release/generated/manifests/manifest-static.xml` in Word:

   ```bash
   pnpm manifest static https://word.example.com
   ```

</details>

For full deployment details, see [Build and deploy Word GPT Plus](deployment/README.md#build-and-choose-a-manifest) and [Docker Compose](deployment/README.md#docker-compose).

## Add-in Installation Guide

To use Word GPT Plus, sideload `manifest.xml` into Microsoft Word.

### Windows (Shared Folder Catalog)

Microsoft's official reference: [Sideload Office Add-ins via a network shared folder](https://learn.microsoft.com/en-us/office/dev/add-ins/testing/create-a-network-shared-folder-catalog-for-task-pane-and-content-add-ins).

1. Go to the folder where you saved `manifest.xml` (for example, `C:\Users\username\Documents\WordGPT`).
2. Right-click the folder and select **Properties**.
3. Open the **Sharing** tab and click **Share**.
   ![Windows folder properties sharing tab](https://learn.microsoft.com/en-us/office/dev/add-ins/images/sideload-windows-properties-dialog.png)
4. In **Network access**, add yourself (and any other users you want to share with) and click **Share**. Note the **full network path** displayed for the shared folder.
   ![Windows network access dialog](https://learn.microsoft.com/en-us/office/dev/add-ins/images/sideload-windows-network-access-dialog.png)
5. Open a document in Word, then go to **File → Options**.
6. Select **Trust Center**, then click **Trust Center Settings**.
7. Select **Trusted Add-in Catalogs**.
8. Paste the **full network path** into **Catalog Url** and click **Add catalog**.
9. Check **Show in Menu** and click **OK**.
   ![Word Trust Center Trusted Add-in Catalogs](https://learn.microsoft.com/en-us/office/dev/add-ins/images/sideload-windows-trust-center-dialog.png)
10. Close and restart Word.
11. Open **Home → Add-ins → More Add-ins → Shared Folder** (or **Insert → My Add-ins → Shared Folder**), choose **Word GPT Plus**, and click **Add**.
12. Open **Word GPT Plus** from the **Home** tab.

<details>
<summary><strong>macOS</strong></summary>

1. Copy `manifest.xml` into `~/Library/Containers/com.microsoft.Word/Data/Documents/wef/` (create the `wef` folder if it does not exist).
2. Quit and reopen Word.
3. Select **Word GPT Plus** under **Home → Add-ins**.

</details>

<details>
<summary><strong>Word on the web</strong></summary>

1. Open a document in Word on the web.
2. Go to **Home → Add-ins → More Add-ins** and select **Upload My Add-in** (if allowed by your account).
3. Upload `manifest.xml` and open **Word GPT Plus** from the **Home** tab.

</details>

See [Platform-specific installation instructions](deployment/README.md#word-installation) for additional details and troubleshooting.

<a id="usage"></a>
## 📖 Usage

### 1. Connect a Model

1. Open **Connection** in the task pane and pick a provider: **OpenAI Responses**, **Anthropic Claude**, **OpenRouter**, **DeepSeek**, **OpenAI-compatible**, **Azure OpenAI**, **Gemini**, **Groq**, or **Ollama**.
2. Enter or confirm the model name (deployment name for Azure) and any required API key.
   - For local **Ollama**, click **List installed models** to fetch model names on demand. Make sure Ollama allows your add-in origin via `OLLAMA_ORIGINS` (see [HTTPS and local models](deployment/README.md#https-and-local-models)).
   - For any self-hosted or custom endpoint, allow the add-in's origin through CORS.
3. Click **Test connection** to verify access, then click **Save and use model** to return to the conversation.
   - New **OpenAI Responses** and **Anthropic Claude** profiles enable tool calling by default. For other tool-capable models, enable **This model supports tool calling** under **Model options**.
4. Switch saved profiles below the message box. Messages from other providers and imported chats stay local unless you check **Include earlier messages from other providers or imports**.

### 2. Document Workflows

In **Conversation**, choose the workflow that matches your task:

- **Ask**: Explain passages, answer questions, and cite verified sources from your document.
- **Draft**: Turn notes into a draft, summarize, or translate, then preview and insert into Word as literal text or formatted Markdown.
- **Propose edits**: Generate structured, reviewable edits (such as shortening or proofreading) while preserving facts.
- **Agent**: Let the model inspect and prepare multi-step document changes with built-in Word tools.

**Sharing Document Context:**

1. Click **Add context → Selected text** (or choose a section or **Document body**) and click **Preview** to inspect what will be read locally.
2. For long documents, **Document body** reads windows of up to 192 paragraphs (sampling up to 24 blocks per request). You can inspect coverage, jump to a heading, or read sequentially.
3. For **Ask** and **Draft**, you can also choose **Range options → All paragraph text** for a document body or section. Preview locally before each send. It reads ordered paragraph text only (excluding formatting, objects, headers, footers, and notes) up to 512 paragraphs, 16,384 UTF-16 units per paragraph, and 64 KiB JSON total.
4. Click **Send** to share the previewed range with your model, or remove the context chip at any time.

**Reviewing & Applying Results:**

- On any completed reply, click **Use as draft** to revise a copy without altering the original answer, then download it or choose a placement and click **Review draft insertion**.
- For proposed edits, compare changes side by side, edit or deselect individual suggestions, and apply the approved preview—optionally as native Word **Tracked Changes** on compatible desktop Word.

### 3. Agent Mode

Choose **Agent** with a tool-calling model. Supported tools start enabled, and you can toggle individual tools under **Enabled tools**.

**Utility Tools** *(available even without a Word range)*:

- Get current date and time (UTC or IANA time zone)
- Evaluate decimal arithmetic expressions

**Document Reading Tools**:

- Search by heading path, heading level or keyword. Paragraph excerpts include list labels, zero-based list levels and indents in points.
- In **Document body** or **Section body**, filter by physical page on supported hosts. Word counts from page 1 regardless of printed numbering. Results include whole paragraphs or tables that intersect the page, so a source can span multiple pages. Long documents still use the reading windows above.
- Select a verified source in Word or place the cursor at its start or end
- Inspect simple table dimensions and the selected table cell
- Read document properties (title, subject, category, keywords)
- Read comments and resolution status in range

**Document Editing & Formatting Tools**:

- Propose targeted text edits against verified passages
- Insert or replace plain text or formatted Markdown at the selected paragraph
- Apply a heading style and insert a page break at the paragraph start in one reviewed change
- Format consecutive whole paragraphs as a single numbered or bulleted list, change list levels and adjust left or first-line indents
- Update the selected table cell
- Apply verified edit previews according to your execution policy

**Execution Policies & Safeguards:**

- **Confirm before applying** *(default)*: Review or revise each preview before applying or rejecting it. The Agent receives the outcome and continues automatically. Rejecting a change or hitting an uncertain write stops further writes for that run.
- **Auto-apply safe edits**: Automatically applies verified single-line plain text insertions and replacements in an unprotected document body. Deletions, rich content, formatting, tracked changes, and table edits still wait for your review. This setting lasts until you change it or reload the pane.
- **Edit history & Undo**: Check **Edit history** for receipts. Use **Undo these edits if unchanged** while Word can still verify the target (undo multiple edits to the same paragraph in reverse order), or use Word's Undo.
- **Run limits**: Up to 64 steps in 10 minutes (each model call and tool action counts as one step).

**Example Agent Prompts:**

- *"Search for the Budget section, summarize the key figures, and propose tighter wording for the opening paragraph."*
- *"Read the comments in this range and propose edits to address each unresolved comment."*
- *"Organize the headings and bullet lists in the selected section."*
- *"Find the paragraph titled Findings on page 3. Apply Heading 1 and insert a page break before it."*
- *"Turn the selected paragraphs into one numbered list. Keep their wording."*

### 4. Writing Tasks & Recipes

Click **+ → Writing tasks** to pick a reusable prompt template without losing your current message (unless you choose to replace it). Switching tasks in the picker preserves entered parameter values.

Built-in tasks include:

- **Draft from notes** — Turn bullet notes into a structured draft for your audience
- **Executive summary** — Concise summary keeping decisions, risks, and next actions
- **Shorten while preserving facts** — Trim length without dropping stated facts or defined terms
- **Audience and tone revision** — Adjust tone for a target audience without changing commitments
- **Translate** — Translate while preserving numbers, names, dates, and terminology
- **Grammar and proofreading** — Explain and separate each grammar or spelling fix
- **Terminology check** — Check consistency against your preferred terminology list
- **Report styles & Letter styles** — Apply consistent built-in Word styles across a scoped range

You can also save your own tasks and import or export versioned JSON recipe packs in **Preferences**.

On a private, self-hosted site, an administrator can [publish team prompts](deployment/README.md#team-prompts)
from **Preferences → Tasks → Export team prompts**. In **Writing tasks**, choose **Show only team prompts**
to review and use the shared version in your chat. The site controls who can read the file. Sending a message
shares the chosen instructions with your model.

### 5. Local Drafts & Export to Word (DOCX)

- Open **+ → Local draft** to write or paste text without connecting a model, or select **Use as draft** on any model reply.
- Keep **Literal text** to preserve exact wording, or switch to **Markdown** to preview headings, lists, emphasis, tables, and links.
- Click **Download DOCX** to generate a standalone `.docx` file locally—this works even in read-only documents and requires no Word edit permission. Use the header download icon to save raw `.txt` or `.md`.
- Limits: A downloaded DOCX supports up to 32,768 UTF-16 units and 512 blocks; a single insertion into Word supports up to 32,768 units and 256 blocks.
- Return to an active draft in the same chat via **+ → Resume local draft**. Draft revisions stay in memory until the pane closes and are never sent to the model.

### 6. Apply a DOCX Template

1. Save both files, then choose **+ → Apply DOCX template**. Select `template.docx` as **Template DOCX** and `user.docx` as **Document to format**.
2. Check **Formatting options**. By default the copy uses the template’s document defaults, matching paragraph and character styles, and the last template section’s page size and margins throughout. Turn off the page option to keep the original layout.
3. Review the changed style names and section count. Choose **Download formatted copy** to save `user-formatted.docx`. Both originals and the open Word document stay unchanged. This works locally without a model.

For best results, use the same named styles in both files, such as **Normal** and **Heading 1**. If the template uses hand-formatted examples, you can also use the first nonempty body paragraph of each style and its first text run. Manual formatting in the destination takes precedence unless you choose to override conflicting fonts, sizes, colors, spacing, alignment and indents in body paragraphs.

The tool reads formatting stored in Word. It cannot interpret written instructions or infer which paragraphs should be headings. The copy keeps the destination’s theme, numbering, table styles, images, links, headers and footers. Use standard, unsigned, unencrypted `.docx` files with styles, up to 8 MiB each (main and style XML up to 2 MiB per part).

### 7. Reference Sources

1. Open **+ → Reference sources**, paste text, or click **Open local file**.
2. Inspect the extracted text, pick a section if needed, edit the title and excerpt, and click **Add excerpt**.
3. Check the excerpts you want to include and explicitly allow sharing with the selected model, then send in **Ask** or **Draft**.

- **Supported files**: Unencrypted `.docx` up to 8 MiB (main XML up to 2 MiB) and UTF-8 `.txt` / `.md` up to 1 MiB. Extracts body text only (no layout, headers, comments, or embedded media).
- **Limits**: Up to 4 excerpts of 8,192 UTF-16 units each (subject to request capacity). File contents stay in memory until you switch chats or close the pane.

### 8. Configuration Tips

- **Temperature**: Leave unset to use the model default, use lower values (0.2–0.5) for factual/editing work, or higher values (0.7–1.0) for creative drafting.
- **Token Limits**: Configure context window and max output tokens per profile in **Connection**.
- **Custom Base URL & Local Models**: Use **OpenAI-compatible** for compatible APIs (including `/v1` if required by the endpoint). For local models, configure CORS to allow your add-in's origin.
- **Language & Appearance**: Switch between English and Simplified Chinese, and choose System, Light, Dark, or High contrast themes in **Preferences**.

<a id="privacy-security"></a>
## 🔒 Privacy & Security

- **Local Storage**: Model profiles, preferences, recipes, and saved conversations are stored locally in IndexedDB (`WordGPTPlus` workspace) within the current browser or Word profile.
- **Memory-Only API Keys by Default**: New API keys remain in memory for the current pane unless you explicitly enable **Remember API key on this device**. Because scripts on your add-in's origin can access remembered keys, only install manifests from hosts you trust.
- **Direct Connection**: The task pane sends requests directly to your chosen model endpoint (or local Ollama server)—there is no intermediary application server handling your documents or keys.
- **Backups & Upgrades**: Export and import workspace backups under **Preferences → Backups** (backups exclude saved API keys, unsent messages, and manual draft revisions). Export a backup before upgrading if you may need to roll back. Data and keys from 2.x remain untouched in their original storage; set up models in **Connection** for a new 3.0 workspace.

See [Privacy notice](public/PrivacyPage.html) and [Backups and upgrades](deployment/README.md#backups-and-upgrades) for more details.

## 🤝 Contributing

Bug reports, feature ideas, and pull requests are welcome! Visit [GitHub Issues](https://github.com/Kuingsmile/word-GPT-Plus/issues) or fork the repository and open a PR.

For local development, use the Node.js and pnpm versions pinned in [package.json](package.json):

```bash
pnpm install --frozen-lockfile
pnpm dev:browser   # Preview the task pane in a simulated browser host
pnpm dev           # Run the dev server to test inside Microsoft Word
pnpm verify        # Run formatting, lint, type, contract, build, budget, and release checks
pnpm test:browser  # Run production UI and accessibility tests in Chrome
```

See [Workspace setup](deployment/README.md#build-and-choose-a-manifest), [Local Word development](deployment/README.md#https-and-local-models), and [Architecture and verification](deployment/architecture.md).

## 📄 License

Word GPT Plus is released under the [MIT License](LICENSE).

## ⭐️ Show Your Support

Give a ⭐️ if this project helped you!
