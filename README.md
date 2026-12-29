<div align="center">
  <a href="https://github.com/Kuingsmile/word-GPT-Plus">
    <img src="./public/logo.svg" alt="Word GPT Plus logo" height="100">
  </a>

  <h2 align="center">Word GPT Plus</h2>
  <p align="center">
    Ask about your document or let Agent edit it directly in Microsoft Word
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

Word GPT Plus is an open-source Microsoft Word add-in. Connect a model, ask a question about the open document, or let Agent edit it directly. Replies stream in the task pane. You can copy them, insert them in Word or download them as DOCX.

<a id="features"></a>
## ✨ Features

- **Multiple AI Providers with Direct Connections**:
  - **OpenAI** supports the native Responses API (default `gpt-5-mini`) and custom OpenAI-compatible Chat Completions endpoints
  - **Anthropic Claude**: Native Messages API with your Anthropic API key
  - **OpenRouter & DeepSeek**: Built-in presets with prefilled endpoints and editable model names
  - **Azure OpenAI**: Custom deployment names with Azure Responses and Chat Completions support
  - **Google Gemini**: Direct Gemini API integration
  - **Groq**: Fast inference via Groq API
  - **Ollama**: Local models on your machine with on-demand **List installed models** discovery
  - Custom model names, endpoints, temperature, context limits, and output token budgets per profile

- **Ask and Agent**
  - Send the whole document body and current selection by default. Turn off **Current document** to omit the automatic attachment.
  - Chat across models with searchable history, downloads and branches.
  - Use 16 Agent tools in Word, including native comments, find and replace, table creation, cell updates, row and column changes, navigation and styles.
  - Stop an active request in the pane and undo edits in Word.

- **Word editing**
  - Insert formatted Markdown by default, switch to plain text or insert just a code block or table.
  - Manage paragraphs, lists, indents and tables locally with **Organization and styles**.
  - Download a reply as DOCX or apply a DOCX template to another file and download the formatted copy.

- **Writing tasks and references**
  - Use parameterized tasks, personal prompts and versioned team packs.
  - Attach pasted text, DOCX, TXT, Markdown, PDF or images. Added references start selected.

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
  - Available actions depend on your document permissions and the [Word APIs](https://learn.microsoft.com/en-us/office/dev/add-ins/reference/requirement-sets/word-api-requirement-sets) supported by the host.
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
   - For OpenAI, OpenRouter, DeepSeek, Groq, Anthropic, Gemini or an OpenAI-compatible service, choose **Fetch models** to query the configured endpoint. You can also type the model name directly.
   - New **DeepSeek** profiles use [`deepseek-flash`](https://api-docs.deepseek.com/) with vision off by default. To switch an existing profile to Flash, select it under **Saved models**, enter `deepseek-flash` under **Model name**, and click **Save and use model**.
   - For local **Ollama**, click **List installed models** to fetch model names on demand. Make sure Ollama allows your add-in origin via `OLLAMA_ORIGINS` (see [HTTPS and local models](deployment/README.md#https-and-local-models)).
   - For any self-hosted or custom endpoint, allow the add-in's origin through CORS.
3. Click **Test connection** to verify access, then click **Save and use model** to return to the conversation.
   - New profiles enable tool calling and request up to 8,192 output tokens. Under **Model options**, adjust tool calling, image support and token limits to match your model.
4. Switch models below the message box. The next model receives earlier messages in the chat, including imported history. Start a new chat for a separate conversation.

### 2. Ask about a document

**Ask** streams the answer as the model writes it. The pane reads the current Word body and any selected text when you send a message. For example, select a paragraph and ask “How does this affect the deadline in the last section?”

The pane remembers the last **Ask** or **Agent** choice. Selecting text in Word shows a character count and four shortcuts. They send just the current selection and task, leaving your draft intact. **Ask** returns the result in chat. In **Agent**, **Polish**, **Translate** and **Condense** replace the selection. **Key points** asks Agent to insert a list after the selection and keep the original text.

Use **Edit & resend** next to a message to change it, or **Regenerate** under a reply to run the original prompt again. Both use the current model, workflow and attachments and replace the reply and all later messages in this chat. Branch first to keep both versions. Earlier Word edits remain, and Agent may edit Word again.

For plain chat, choose **Ask**, clear **Current document** and deselect any references. You can still copy or insert the reply. A long document or chat can exceed a model's context window. Choose a larger model, start a new chat or attach less material.

### 3. Let Agent work in Word

Choose **Agent** and describe the change. For example, “Find the delivery schedule, change Monday to Tuesday and format the heading as Heading 2.” Agent can read the body, selection, sections, headers, footers, footnotes, endnotes, comments, properties and tables. It can also navigate to text and apply multiple changes in sequence.

With vision enabled in **Connection**, Agent can inspect inline pictures in the selection, a specific paragraph or the document body. The selected provider receives picture data and alt text when Agent uses this tool.

**Agent edits Word directly.** Its tools remain available when **Current document** is off. Expand steps in the chat to see results. Use a paragraph link after completion to select the corresponding range in Word. **Stop** ends the run. A change that has already reached Word may still finish. Check Word after a sync error before retrying. To undo changes in Word, press Ctrl+Z or ⌘Z on macOS.

Enable **Edit with Track Changes** for native revision review. On supported hosts the add-in temporarily enables tracking for Agent writes and restores the previous mode. If Word cannot enable tracking, a notice appears and edits use Word's current setting. The option starts off.

To work locally, open **+ → Organization and styles**. You can read the outline, navigate to headings, apply styles or lists, move paragraphs and update a selected table cell without a model.

### 4. Writing Tasks & Recipes

Type `/` in an empty message or click **+ → Writing tasks** to search reusable prompts. Escape returns to the message. Switching tasks in the picker preserves entered parameter values.

Built-in tasks include:

- **Write from notes** — Turn bullet notes into structured text for your audience
- **Executive summary** — Concise summary keeping decisions, risks, and next actions
- **Shorten while preserving facts** — Trim length without dropping stated facts or defined terms
- **Audience and tone revision** — Adjust tone for a target audience without changing commitments
- **Translate** — Translate while preserving numbers, names, dates, and terminology
- **Grammar and proofreading** — Explain and separate each grammar or spelling fix
- **Terminology check** — Check consistency against your preferred terminology list
- **Report styles & Letter styles** — Choose **Apply styles to document** to apply built-in Word styles immediately. Your typed message stays in the composer.

You can also save your own tasks and import or export versioned JSON recipe packs in **Preferences**.

On a private, self-hosted site, an administrator can [publish team prompts](deployment/README.md#team-prompts)
from **Preferences → Tasks → Export team prompts**. In **Writing tasks**, choose **Show only team prompts**
to review and use the shared version in your chat. The site controls who can read the file. Sending a message
shares the chosen instructions with your model.

### 5. Insert or download a reply

- **Insert (replace selection)** writes formatted text at the selection or cursor. The button reflects your saved placement. Use **Insert into Word** beside a code block or table to insert just that block.
- Use the adjacent arrow for other placements or clear **Format as Markdown** to insert plain text. Change the default placement under **Preferences → Insertion preference**.
- Expand **Thinking** to inspect reasoning when the provider shares it. Copy, insertion, DOCX and saved chats exclude this section.
- Use **Copy response** for the original text or **Download DOCX** for a standalone file. Both work in a read-only document.

### 6. Apply a DOCX Template

1. Save both files, then choose **+ → Apply DOCX template**. Select `template.docx` as **Template DOCX** and `user.docx` as **Document to format**.
2. Check **Formatting options**. By default the copy uses the template’s document defaults, matching paragraph and character styles, and the last template section’s page size and margins throughout. Turn off the page option to keep the original layout.
3. Review the changed style names and section count. Choose **Download formatted copy** to save `user-formatted.docx`. Both originals and the open Word document stay unchanged. This works locally without a model.

For best results, use the same named styles in both files, such as **Normal** and **Heading 1**. If the template uses hand-formatted examples, you can also use the first nonempty body paragraph of each style and its first text run. Manual formatting in the destination takes precedence unless you choose to override conflicting fonts, sizes, colors, spacing, alignment and indents in body paragraphs.

The tool reads formatting stored in Word. It cannot interpret written instructions or infer which paragraphs should be headings. The copy keeps the destination’s theme, numbering, table styles, images, links, headers and footers. Use standard, unsigned, unencrypted `.docx` files with styles.

### 7. References

1. Drop files on the composer or open **+ → References → Add files**. You can paste an image directly into the message box. To add text, paste it in **References**, give it an optional title and choose **Add reference**.
2. The pane reads UTF-8 TXT and Markdown, DOCX body text and selectable text in unlocked PDFs locally. Scanned pages require OCR elsewhere. Use **View text** to check the result. PNG, JPEG, GIF and WebP require a model that accepts images.
3. Each item starts selected. Use the × above the message box to remove it. Both workflows send selected images once. To send an image again, attach it again. Selected documents and pasted text go with each ordinary message until you deselect or remove them, change chats or close the pane.

### 8. Configuration Tips

- **Temperature**: Leave unset to use the model default, use lower values (0.2–0.5) for factual/editing work, or higher values (0.7–1.0) for creative drafting.
- **Token Limits**: Configure context window and max output tokens per profile in **Connection**.
- **Custom Base URL & Local Models**: Use **OpenAI-compatible** for compatible APIs (including `/v1` if required by the endpoint). For local models, configure CORS to allow your add-in's origin.
- **Language & Appearance**: Switch between English and Simplified Chinese, and choose System, Light, Dark, or High contrast themes in **Preferences**.

<a id="privacy-security"></a>
## 🔒 Privacy & Security

- **Local Storage**: Model profiles, preferences, recipes, and saved conversations are stored locally in IndexedDB (`WordGPTPlus` workspace) within the current browser or Word profile.
- New profiles enable **Remember API key on this device** by default. Clear it and save for session-only use. Scripts on the add-in's origin can access remembered keys, so install manifests only from hosts you trust.
- In **Chat history**, use the trash button and confirm to delete a conversation and its edit history from this device. This action cannot be undone. Export a backup first if you want a copy.
- **Direct Connection**: The task pane sends requests directly to your chosen model endpoint (or local Ollama server)—there is no intermediary application server handling your documents or keys.
- **Backups & Upgrades**: Export and import workspace backups under **Preferences → Backups** (backups exclude saved API keys, unsent messages and reference files). Export a backup before upgrading if you may need to roll back. Data and keys from 2.x remain untouched in their original storage; set up models in **Connection** for a new 3.0 workspace.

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
