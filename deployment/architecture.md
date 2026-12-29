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

1. The [composer](../apps/taskpane/src/ComposerToolbar.vue) offers **Ask** and **Agent**. The pane captures
   the active model, instructions and selected references for the request. Writing tasks provide reusable
   instructions. A style task runs locally in Word.
2. **Include current document** starts on when connected to Word. At send time the
   [resolver](../apps/taskpane/src/document-request.ts) loads the full body and current selection in
   [one Word sync](../packages/office/src/full-text.ts). It includes selected text as a separate section when
   present. Blank documents work. Moving the cursor during a response leaves the response intact. The next
   send reads the latest text. Retry also uses the current attachment settings.
3. [References](../apps/taskpane/src/source-selection.ts) are selected on add. A pasted text, UTF-8 file or
   [DOCX body](../apps/taskpane/src/reference-file.ts) contributes its title and full extracted text to either
   workflow. A [worker](../apps/taskpane/src/docx-worker.ts) unpacks the DOCX. The pane yields to user input
   while walking long XML documents. Changing models keeps the selection. Changing chats drops the files.
   Clicking a matching citation in a reply opens the source list.
4. The current model receives the conversation's completed messages, including messages from other providers
   and imported chats. Failed attempts and old tool calls are excluded from new prompts. For a plain conversation
   without Word or reference content, use Ask, clear the document toggle and deselect references. Start a new
   chat to leave earlier messages behind.
5. The [runtime](../packages/core/src/conversation-runtime.ts) streams replies immediately, including replies
   grounded in Word or references. The UI batches display updates. Markdown rendering does not require quotes
   or citations. The runtime checks event order, cancellation and terminal status before completing the turn.
   Provider continuations and full tool results for an Agent request stay in the live run. A cancelled stream
   cannot append to a later chat.

## Agent and Word tools

New model profiles enable tool calling by default. A profile can mark a model as text-only in **Connection**.
The [Agent store](../apps/taskpane/src/agent-store.ts) starts the run with all Word tools when a Word port
is connected. The document toggle controls the automatic attachment only. Agent can still ask Word for
content and change it. Without Word, Agent offers the two utility tools.

| Tools | Behavior |
| --- | --- |
| `read_document`, `navigate_source` | Read the body, selection, a section, header, footer, footnote or endnote. Filter by heading, level, keyword or supported page number. Select a returned range or place the cursor at either end. |
| `read_properties`, `read_comments`, `inspect_table` | Read metadata and comments, or inspect the selected cell or a cell by table, row and column. |
| `edit_text`, `insert_content` | Edit the selection or returned text targets. Insert plain text or supported Markdown at a placement. |
| `organize`, `move_paragraph`, `replace_cell` | Apply styles, lists, indents and page breaks, move a paragraph or update cell text. |
| `get_datetime`, `calculate` | Provide time and arithmetic results without Word. |

The [structural reader](../packages/office/src/context-reader.ts) returns the requested text, formatting and
target IDs. The Office adapter retains the corresponding Word ranges for the run. A later read of a different
story leaves earlier ranges available. The local outline uses the same reader. Releasing the ranges ends
their lifetime. Opening a saved conversation never replays a call.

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
it inserts at the cursor. The menu offers all placements and an optional Markdown mode.
[Markdown conversion](../packages/core/src/markdown.ts) and [Word serialization](../packages/office/src/word-parts.ts)
also power the standalone DOCX download. Downloading a reply or applying a local DOCX template leaves the
open document unchanged.

Reply insertion, local organization and Agent edits share the
[execution path](../apps/taskpane/src/edit-execution.ts). The [Office adapter](../packages/office/src/edit-execution.ts)
serializes Word operations through the document queue. Text changes check the supplied original text,
offsets and overlapping ranges before dispatch. A successful final Word sync completes the action. Word keeps
its existing Track Changes setting. Use Word's own Undo command, once per change as needed.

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
- Credentials are scoped to a profile and endpoint. Remembered keys have a separate store. New profiles default
  to session-only keys. Treat scripts on the add-in origin as trusted code.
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
- Ask Agent to read several stories, navigate back, update a cell and make multiple edits. Check the results
  and Word's own undo stack. Check permission failures and connection loss using a separate copy.
