# Architecture and verification

Word GPT Plus runs inside a Word task pane. The production site serves static files. Each pane owns its conversation,
model connections, Word session and local workspace. Model requests go directly to the chosen endpoint.

## Package boundaries

| Package | Responsibility | Entry points |
| --- | --- | --- |
| Task pane | Vue UI, connection selection, attachments, local data and Word actions | [conversation-controller.ts](../apps/taskpane/src/conversation-controller.ts), [ChatWorkspace.vue](../apps/taskpane/src/ChatWorkspace.vue), [MessageComposer.vue](../apps/taskpane/src/MessageComposer.vue) |
| Core | Conversation state, tool definitions, request and edit types, storage schemas | [conversation-runtime.ts](../packages/core/src/conversation-runtime.ts), [agent.ts](../packages/core/src/agent.ts), [planning-contracts.ts](../packages/core/src/planning-contracts.ts) |
| Office | Office.js startup, Word ranges, reads, writes and DOCX generation | [lazy-document.ts](../packages/office/src/lazy-document.ts), [document-context.ts](../packages/office/src/document-context.ts), [docx.ts](../packages/office/src/docx.ts) |
| Providers | Direct model connections, protocol translation and stream events | [adapter.ts](../packages/providers/src/adapter.ts), [browser/index.ts](../packages/providers/src/browser/index.ts) |

The [dependency check](../scripts/dependency-boundaries.mjs) examines static and lazy imports in TypeScript
and Vue. Both adapters depend on core. Keep SDK imports in their adapters and test doubles under [tests](../tests).
The task pane assembles the ports. Production initialization failures remain visible. Use `pnpm dev:browser`
for simulated development outside Word.

## Sending a message

1. The [composer](../apps/taskpane/src/ComposerToolbar.vue) saves **Ask** or **Agent** as a workspace
   preference, including when opening a new or existing chat. A leading `/` opens the searchable task
   picker. Escape returns focus to the input. A style task runs locally in Word.
2. **Current document** starts on when connected to Word. At send time the
   [resolver](../apps/taskpane/src/document-request.ts) loads the full body and current selection in
   [one Word sync](../packages/office/src/full-text.ts). It includes selected text as a separate section when
   present. Blank documents work. A local [selection listener](../packages/office/src/selection.ts)
   coalesces Word events at 150 ms intervals. It reads only the selection, counts Unicode code points
   and displays a short preview without moving the cursor or sending a request. Quick actions read
   the selection again at click time, skip the automatic body, task and files, and preserve draft text.
   Ask returns the result in chat. In Agent, **Polish**, **Translate** and **Condense** request a
   replacement. **Key points** requests `insert_content` with `mode: "new_line"` after the selection
   and explicitly preserves the original text. Ordinary Retry resolves the current attachments again.
3. [References](../apps/taskpane/src/source-selection.ts) start selected. File picker, drop and image
   paste share one cancellable reader. Pasted text, UTF-8 text, Markdown, DOCX and text PDFs contribute
   their titles and extracted text. [File parsing](../apps/taskpane/src/reference-file.ts) loads PDF.js
   and its worker from the same static build on the first PDF. It extracts selectable text page by page
   without OCR. A separate [worker](../apps/taskpane/src/docx-worker.ts) unpacks the DOCX.
   [Attachment chips](../apps/taskpane/src/ComposerAttachments.vue) show selected items above the
   composer. Each has a named remove button. PNG, JPEG, GIF and WebP thumbnails require a vision-enabled
   profile to send. Attachments and Word's `read_images` share a [local image reader](../packages/office/src/images.ts).
   Images up to 1,568 pixels on the longest side and 1.5 MiB keep their original bytes. Above either
   threshold, the browser scales proportionally without enlarging the image, flattens transparency onto
   white and encodes a JPEG. It lowers quality if needed to target 1.5 MiB. Hosts without bitmap or canvas
   support and images that fail to decode or encode fall back to the original bytes. Word layout dimensions
   and the picture in the document stay unchanged.
   Once context is ready, the pane removes only the images captured for that message.
   A failed Word read, a selection shortcut or a later paste leaves unsent images available. Selected
   text and documents stay attached across turns and model switches. Changing chats drops the files.
   Clicking a matching citation in a reply opens the source list.
4. The current model receives the conversation's completed messages, including messages from other providers
   and imported chats. Failed attempts and old tool calls are excluded from new prompts. For a plain conversation
   without Word or reference content, use Ask, clear the document toggle and deselect references. Start a new
   chat to leave earlier messages behind.
5. The [runtime](../packages/core/src/conversation-runtime.ts) checks event order, cancellation and terminal
   status. The [session](../apps/taskpane/src/conversation-session.ts) publishes progressive Markdown at
   roughly 96 ms intervals and flushes terminal events immediately. Provider thinking fields, thought
   parts and split `<think>` tags produce separate reasoning deltas. The collapsed **Thinking** section
   shows a live Unicode character count until reply text arrives or streaming ends. Copy, insert, DOCX,
   saved chats and workspace backups use the answer text only.
   An adapter can replay native thinking fields or signatures within its live protocol continuation.
6. [Edit & resend and Regenerate](../apps/taskpane/src/ChatWorkspace.vue) reuse the user turn in the
   same chat. The runtime maps an answer back to its original prompt across any intervening tool calls.
   It rebuilds the completed prefix with the current model, workflow and context. The composer draft
   stays separate. Failed or cancelled context preparation restores the previous conversation. On dispatch,
   later turns, outcomes, live citations, thinking and provider state are discarded. Regenerating an older
   reply or using Agent in Word requires confirmation. Previous Word edits and their receipts remain.

## Provider requests and continuity

- The pane sends requests directly to the configured endpoint. **Endpoint base URL** starts with the
  official URL for OpenAI Responses, Anthropic, Gemini and Groq. These adapters accept HTTPS gateways
  and HTTP on `localhost`, `127.0.0.1` and `[::1]`. Only enter keys for endpoints you trust. The gateway
  receives the key and request contents and must allow requests from the pane's origin.
- [Inference](../packages/core/src/provider-io.ts) and [Fetch models](../packages/providers/src/browser/models.ts)
  preserve the full gateway path. Include any version prefix in the base, for example `/openai/v1`,
  `/gemini/v1beta` or `/groq/openai/v1`. Anthropic accepts both `/anthropic` and `/anthropic/v1` and
  sends requests to `/anthropic/v1/messages` and `/anthropic/v1/models`. Discovery appends `/models` to
  the API base. Page cursors stay on the same URL. Gemini names lose the `models/` prefix and the list
  skips entries that explicitly lack `generateContent`. Provider-specific authentication stays in headers. Requests omit
  cookies and reject redirects. Editing the destination cancels discovery. Manual entry stays available.
  Ollama uses its local tags API.
- [New profile defaults](../apps/taskpane/src/model-profile.ts) include `gpt-5-mini`, `claude-sonnet-4-6`,
  `gemini-3.5-flash-lite`, Groq's `openai/gpt-oss-20b` and DeepSeek's [`deepseek-flash`](https://api-docs.deepseek.com/).
  The DeepSeek preset uses Chat Completions with vision off by default. Saved profiles retain their own
  model IDs and options. The default output limit is 8,192 tokens.
- The resolver hashes the Word body with SHA-256. The runtime marks it as untrusted reference data
  between `<document>` and `</document>`, preserving raw quotes and line breaks after the stable
  instructions and before chat turns. The prefix stays identical across requests
  and tool continuations while the body and instructions are unchanged. New content, removing the
  attachment, changing instructions or changing the transport invalidates continuity.
  [Anthropic](../packages/providers/src/anthropic.ts) sends nonempty system instructions as a text
  block with `cache_control: { type: 'ephemeral' }`. Providers decide cache eligibility and billing.
- A selection, file or image belongs to that request. A provider continuation containing those inputs
  can support the current tool sequence. Later prompts rebuild from completed chat text to avoid replaying
  the old attachments. Tool evidence, native provider state and live ranges stay out of IndexedDB.
- [Provider handling](../packages/providers/src/adapter.ts) tolerates empty gateway chunks, variant
  completion reasons and mislabeled streams. Compatible Chat endpoints can also return a single
  JSON completion in response to a streaming request. Transient network failures and HTTP 429, 502, 503 or 504
  can retry twice before a successful response starts, after 300 and 600 ms. Quota errors are excluded.
  Stop aborts waits and outstanding requests. A provider may already have processed or billed a request.
  The client never automatically restarts partial streams or replays a Word edit. Failure cards include
  HTTP status and bounded upstream messages with credentials redacted when available.

## Agent and Word tools

New model profiles enable tool calling by default. A profile can mark a model as text-only in **Connection**.
The [Agent store](../apps/taskpane/src/agent-store.ts) starts the run with all Word tools when a Word port
is connected. The document toggle controls the automatic attachment only. Agent can still ask Word for
content and change it. Without Word, Agent offers the two utility tools.

| Tools | Behavior |
| --- | --- |
| `read_document`, `navigate_source` | Read the body, selection, a section, header, footer, footnote or endnote. Filter by heading, level, keyword or supported page number. Select a returned range or place the cursor at either end. |
| `read_images` | Inspect inline pictures in the body (default), current selection or one live `targetId`. Use one-based `start` and `limit` (1–4, default 4). Continue with `nextStart` when present. |
| `read_properties`, `read_comments`, `inspect_table` | Read metadata and comments, or inspect the selected cell or a cell by table, row and column. |
| `edit_text`, `insert_content` | Edit the selection or returned text targets. Insert plain text or supported Markdown at a placement. |
| `add_comment`, `find_replace` | Comment on the selection or a returned target. Replace literal matches with optional case and whole-word matching. Word limits `find` to 255 characters. Use `edit_text` for longer matches. |
| `create_table`, `edit_table` | Insert rectangular data before or after a range. Add or remove rows and columns or update multiple cells in the selected or numbered table. Indices start at 1. Validate all cell coordinates and supplied originals before dispatch. |
| `organize`, `move_paragraph`, `replace_cell` | Apply styles, lists, indents and page breaks, move a paragraph or update cell text. |
| `get_datetime`, `calculate` | Provide time and arithmetic results without Word. |

The [structural reader](../packages/office/src/context-reader.ts) returns the requested text, formatting and
target IDs. The Office adapter retains the corresponding Word ranges for the run. A later read of a different
story leaves earlier ranges available. [Inline activity](../apps/taskpane/src/ToolRecord.vue) uses
run-local call IDs to show progress and results. After completion, live targets support jumping to
the original ranges, including a location picker for multi-paragraph reads. A new request, a different
chat or model, local editing or outline work, and pane disposal release those ranges. Stopping or
failing a run releases its handles. Reopened records cannot navigate or replay a call. The renderer
parses request and result JSON independently and falls back to the localized action and status for
truncated records, arrays or scalar values.

The [picture reader](../packages/office/src/document-images.ts) loads `inlinePictures` metadata, then
queues `getBase64ImageSrc()` for the requested page in one batch. A stale target fails without falling
back to the document. A text-only profile gets guidance to enable vision in **Connection** before
any picture is read. Dimensions, alt text and image indices are model-readable metadata. Unrecognized
formats return metadata with an error. Valid image bytes travel separately in the live tool result.
The saved transcript contains only a summary.

[Protocol translation](../packages/providers/src/shared.ts) puts image blocks in Responses function
outputs, Anthropic tool results and Gemini 3+ function responses. Earlier Gemini models receive
inline data alongside the function responses. Chat Completions and Ollama receive all text tool
results first, followed by image-bearing user messages associated with the results by position.
These generated messages exist only in the provider exchange. They never become user turns in chat.

[AgentRun](../packages/core/src/agent.ts) processes each batch in order, including multiple writes. A tool
failure becomes a result the model can use on the next step. The run continues until the model finishes, the
request fails or the user presses **Stop**. There is no pane-imposed step count, elapsed deadline or byte
budget for the run. Provider context windows, configured output tokens, Word API support, browser memory and
available storage still affect large requests.

To add a tool, use [defineTool](../packages/core/src/tool-registry.ts) and register it once in
[tools/index.ts](../packages/core/src/tools/index.ts). Provide a name, description, kind (`utility`, `read`
or `write`), Zod input object and `execute(args, ctx)`. The registry derives the portable provider schema
from the input type. Add labels in [agent.ts](../apps/taskpane/src/locales/agent.ts) and
[ui.ts](../apps/taskpane/src/locales/ui.ts), then test dispatch and the visible result.

## Direct changes to Word

[Reply actions](../apps/taskpane/src/ReplyActions.vue) support copy, DOCX download and direct insertion.
The primary button uses the saved placement, initially **Replace selection**. With a collapsed selection
it inserts at the cursor. Markdown formatting starts enabled. The menu offers all placements and a
plain-text fallback. [Standalone code and table buttons](../apps/taskpane/src/MarkdownMessage.ts)
use parser source ranges from completed replies to insert just the chosen block.
[Markdown conversion](../packages/core/src/markdown.ts) and [Word serialization](../packages/office/src/word-parts.ts)
also power the standalone DOCX download. Downloading a reply or applying a local DOCX template leaves the
open document unchanged.

Reply insertion, local organization and Agent edits share the
[execution path](../apps/taskpane/src/edit-execution.ts). The [Office adapter](../packages/office/src/edit-execution.ts)
serializes Word operations through the document queue. Text changes check the supplied original text,
offsets and overlapping ranges before dispatch. A successful final Word sync completes the action.
By default Word keeps its tracking setting. **Edit with Track Changes** opts Agent writes into
[native tracking](../packages/office/src/tracking.ts). Independent Word batches on the same queue
set TrackAll before dispatch and restore the previous mode in cleanup, including after cancellation
or failure. If someone changes the mode during the write, the pane preserves that choice. Unsupported
hosts retain the current setting and display a notice. If cleanup fails, check the mode in Word.
Successful direct edits show the number of changes and Word's Undo shortcut (⌘Z on macOS, Ctrl+Z
on Windows). Use Word's own Undo command once per change as needed.

Stop cancels future work. A change already submitted to Word may finish. A lost sync response after dispatch
produces an uncertain result and the pane shows the Office error code when available. Inspect Word before
retrying. The executor never automatically repeats a write. The latest result is visible in the pane.
For an active chat, saving an edit receipt is independent of applying the edit. Memory-only sessions can
also edit Word. Older receipt records remain readable as history.

## Local storage

- The native IndexedDB backend preserves the physical database version 10 and the existing store names,
  key paths and operation index. It creates stores only for a new database. A write queues all changes
  in the revision check's success handler and waits for the transaction to complete. The data contract
  evolves separately from the physical schema. Follow the [rollback instructions](README.md#backups-and-upgrades)
  when returning to a client with an older record schema.
- Streaming updates are coalesced into checkpoints. Only an acknowledged snapshot can leave the pending queue.
  Export includes the latest pending conversations, including when persistence is blocked.
- The [repository](../apps/taskpane/src/data/repository.ts) validates an individual conversation,
  receipt or preferences record and checks affected references against the latest queued state.
  Full workspace validation still applies to imports, exports and multi-record changes. Confirming
  a deletion in the drawer or Preferences removes that chat and its receipts without requiring a backup.
- Credentials are scoped to a profile and endpoint. New profiles default to **Remember API key on this
  device** in a separate IndexedDB store. Clear the checkbox before saving for session-only use.
  Scripts on the add-in origin can read saved keys. Backups exclude credentials.
- Backups include saved conversations and receipt history. They exclude saved keys, unsent composer text,
  live Word ranges and attachments. [Tool summaries](../packages/core/src/tool-history.ts), messages and
  replies can contain private details. The transcript download contains visible user and assistant text.
- Existing task recipes using the retired writing workflows open in Ask. A saved step preference has no effect.
- For a conflicting writer, export the unsaved pane first. Memory recovery allows work to continue until the
  pane closes. Reopening the original origin exposes the last committed workspace.

## Verification

Use the exact Node.js and pnpm versions in [package.json](../package.json) and a frozen install. For isolated
output, set `WORD_GPT_SCRATCH` to a fresh, absolute folder outside the repository. In PowerShell 7, for example,

```powershell
$env:WORD_GPT_SCRATCH = 'R:/test/word-gpt-plus-verify-' + [guid]::NewGuid().ToString('N')
pnpm install --frozen-lockfile
pnpm verify
pnpm test:browser
```

| Command | Coverage |
| --- | --- |
| `pnpm test` | Node tests for conversations, contracts, Agent, provider protocol fixtures, storage, Office batching, dependency boundaries and manifest generation |
| `pnpm verify` | Formatting, lint, type checks, dependency cycles, Node tests, production build, startup budgets, ZIP checksums and the packaged loopback HTTP server |
| `pnpm test:browser` | Production build in an isolated Chrome profile, mocked Office.js and model endpoints, narrow panes, keyboard flows, English and Chinese, accessibility scans, IndexedDB conflicts, edits and recovery |
| `pnpm verify:clean` | Fresh checkout copy, separate dependency store, frozen install and verification. Supply a new scratch folder each time. |
| `docker compose up --build --wait` | Serves the local release. The [container workflow](../.github/workflows/docker.yml) verifies the health check, support pages, XML-referenced icons and cache policy. |
| `helm lint --strict deployment/helm/word-gpt-plus` | Checks the [Helm chart](helm/word-gpt-plus/README.md). The container workflow installs and upgrades it in kind, checks Service routing and team prompts, and validates the existing-claim option with a server-side dry run. |

The browser suite uses installed Chrome or the executable in `CHROME_BIN`. It needs no provider key or Word account.
With a scratch path it writes screenshots to `screenshots/`. The [startup budget](../scripts/bundle-budget.mjs)
counts compressed JavaScript and CSS referenced by the entry page and downloaded by a fresh Word session.
The browser suite exercises a loopback HTTP stream with a simulated Ollama server, including discovery,
the first partial response and completion. All test credentials and documents are synthetic.

### Checks on a real host

Before distributing a build, use an isolated Word profile and a disposable document. Exercise both production
origins you intend to support. Test the exact build and manifest pair. Record the OS, Word build, API support
and any displayed diagnostic code. Keep keys and document contents out of issue reports.

- Check a fresh install, then an upgrade with existing profiles, recipes, chats and receipts.
- Ask about a long document, first with selected text and then with the toggle off. Move the cursor while
  the answer streams. Try an empty body and a read-only document.
- Send references in both workflows. Switch profiles or import a chat and confirm that earlier messages
  reach the selected model. Test Stop and Retry with a slow provider.
- Insert a reply at the cursor, replace a selection, append at the end and insert a Markdown list and table.
  Verify Undo with Track Changes both on and off. Inspect surrounding styles, fields, pictures and bookmarks.
- Drag in a PDF and paste an image. Send once, switch to a text-only profile and check that only the
  PDF remains. Remove it with the keyboard. Check that Agent adds key points after selected text.
- Regenerate a reply after changing the document. Edit an earlier prompt and reopen the chat to
  verify that later turns are gone and previous Word edits remain.
- Ask Agent to describe inline pictures in the selection and a specific paragraph. Check the vision
  setting guidance on a text-only profile. Verify the Word undo shortcut on each supported platform.
- Ask Agent to read several stories, navigate back, add a comment, replace matches and update a table.
  Check TrackAll restoration and Word's undo stack. Test permission failures and connection loss using
  a separate copy.
