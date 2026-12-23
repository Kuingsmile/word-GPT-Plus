# Architecture and verification

Word GPT Plus runs inside a Word task pane. The production site serves static files. Each pane owns its conversation,
model connections, Word session and local workspace. Model requests go directly to the chosen endpoint.

## Where to make a change

| Responsibility | Entry points | Invariant |
| --- | --- | --- |
| Startup and lifecycle | [use-workspace.ts](../apps/taskpane/src/use-workspace.ts), [office-connection.ts](../apps/taskpane/src/office-connection.ts) | A failed or late initialization cannot substitute a simulated host in production. |
| Chat and navigation | [ChatWorkspace.vue](../apps/taskpane/src/ChatWorkspace.vue), [MessageComposer.vue](../apps/taskpane/src/MessageComposer.vue), [conversation-controller.ts](../apps/taskpane/src/conversation-controller.ts), [conversation-session.ts](../apps/taskpane/src/conversation-session.ts) | One active transcript per pane. Views can switch without rebuilding the provider connection. |
| Word evidence | [document-pipeline.ts](../apps/taskpane/src/document-pipeline.ts), [document-context-store.ts](../apps/taskpane/src/document-context-store.ts), [context-reader.ts](../packages/office/src/context-reader.ts) | Local preview and provider sharing are distinct operations. Recheck a preview before sharing and the live target again before publishing the response. |
| Local references | [reference-file.ts](../apps/taskpane/src/reference-file.ts), [docx-worker.ts](../apps/taskpane/src/docx-worker.ts), [source-selection.ts](../apps/taskpane/src/source-selection.ts) | Read a user-selected file locally. Send only approved titles, text and citation labels. A reference can never grant Word access. |
| Provider streaming | [model-session.ts](../apps/taskpane/src/model-session.ts), [adapter.ts](../packages/providers/src/adapter.ts), [conversation-runtime.ts](../packages/core/src/conversation-runtime.ts) | Normalize and validate events in order. A stale or stopped run cannot publish into the next conversation. |
| Agent | [agent.ts](../packages/core/src/agent.ts), [agent-store.ts](../apps/taskpane/src/agent-store.ts), [document-agent.ts](../apps/taskpane/src/document-agent.ts) | Only enabled tools can run. The task pane chooses the review policy. A decision or receipt continues the same live run. |
| Edits and receipts | [edit-review.ts](../apps/taskpane/src/edit-review.ts), [edit-planning.ts](../packages/core/src/edit-planning.ts), [edit-execution.ts](../packages/core/src/edit-execution.ts), [native-targets.ts](../packages/office/src/native-targets.ts) | Bind approval to the exact version and selected changes. Reacquire Word targets and verify the result of each dispatch. |
| Storage | [repository.ts](../apps/taskpane/src/data/repository.ts), [conversation-saves.ts](../apps/taskpane/src/data/conversation-saves.ts), [backend.ts](../apps/taskpane/src/data/backend.ts), [indexed-workspace.ts](../apps/taskpane/src/data/indexed-workspace.ts) | Commit the expected workspace revision with the changed records. An older pane cannot overwrite newer work. |

The [dependency check](../scripts/dependency-boundaries.mjs) parses TypeScript and Vue scripts, including lazy imports.
Core owns the data contracts and domain logic. The Office and provider adapters each depend on core. The Vue application
assembles those ports and owns UI state. Keep SDK imports inside the corresponding adapter. Keep test doubles under
[tests](../tests). The simulated browser development mode is explicitly selected by `pnpm dev:browser`.

## Request lifecycle

The [Word connection](../packages/office/src/lazy-document.ts) exposes supported scopes after inspecting
the host. It loads document operations on the first read. Concurrent reads share the import and check
their own cancellation and scope before continuing. Navigation and edit actions require a live session.

1. A starter or task sets up a message. The user's send action pins the current task, workflow, provider and scope.
   Switching profiles keeps messages from other providers and imported chats local unless the user includes them.
   A branch remaps message IDs and carries no Word handles or tool permissions.
2. The resolver reads only the selected scope. Longer stories have windows of up to 192 paragraphs, with up to 24
   blocks in a request and additional limits on excerpts and total bytes. An overview may miss content. The pane reports
   coverage and lets the reader inspect sequential groups or jump to a heading.
   The [full-text reader](../packages/office/src/full-text.ts) is a separate, read-only option for Ask and Draft.
   Each request requires a local preview before Send. It checks story membership before reading in
   groups of 32 and groups contiguous paragraphs into at most 24 citable passages. The scope must fit the
   paragraph, JSON byte and model budgets in full. Recheck the ordered text, paragraph boundaries and live
   range positions before using the answer or following a citation. A passage cannot become an edit target.
3. Normal chat streams text. The UI refreshes the current assistant turn at most once per 32 ms while streaming.
   Document answers remain pending until source IDs, visible Markdown markers, exact quotations and document freshness
   pass their checks. People still need to verify paraphrases. Model-authored HTML stays inert.
4. The provider adapter uses an idle deadline, a total deadline and a separate abort signal. A native continuation
   is valid only for the same prior turns and instructions. Stop releases local state. The server may already have
   processed the request. Retry requires an explicit gesture.
5. [Saved tool records](../packages/core/src/tool-history.ts) contain short arguments, edit counts, outcomes and
   receipt references. They omit full Word evidence, raw proposals and live fingerprints. Native provider IDs and
   continuations are scoped to a run. Reopening history cannot replay calls. Short arguments, user messages and
   answers may still contain private data.

## Adding an Agent tool

Use [defineTool](../packages/core/src/tool-registry.ts) and register the module once in
[tools/index.ts](../packages/core/src/tools/index.ts). Each declaration supplies a name, description, strict Zod
object schema, risk and an `execute(args, ctx)` function. Use `requires` for prerequisite tools, `capability` for
host support and `instructions` for any additional model guidance. The registry generates portable model schemas,
validates model arguments and supplies the tool list for the pane. Optional localized labels live in
[locales/agent.ts](../apps/taskpane/src/locales/agent.ts). An unlabelled extension displays its name.

Each run starts with the tools enabled for the chosen Word scope and host. Enabling another tool takes
effect on the next run. The Agent checks the original permissions again before sending a continuation,
including results collected earlier in the batch, and immediately before each Word write.

- `utility` works without a document. See [utility.ts](../packages/core/src/tools/utility.ts).
- `read` requires a selected scope. Document body reads may narrow to a section or a selection in the body.
  Word checks the story before loading the selected text. Source navigation retires the old targets and keeps the run active.
- `write_preview` builds an edit plan through the shared planner. The model cannot supply native handles.
- `write_direct` runs alone and uses the application's execution port. The built-in tool accepts only the exact
  proposal ID, version and fingerprint returned by the current preview.

The default ceiling is 64 steps in 10 minutes, counting model calls and tool actions. The
[budget](../packages/core/src/agent-budget.ts) accounts for 512 KiB per request, 12 MiB of cumulative input,
256 KiB of generated output and 64 KiB per tool result. The user's step setting and estimated model context
can impose smaller limits. Long reads support window, chunk, chunk size, heading and keyword filters.

## Updates to Word

The model can suggest changes only against the supplied evidence. The application also builds plans for local
draft insertion and organization. They share a review and execution path. Updating a preview invalidates earlier
approval and keeps the Agent waiting for a decision on the revised version. Agent defaults to
**Confirm before applying**. A single decision sends the result back to the model.
**Auto-apply safe edits** allows single-line plain text additions and replacements in verified, writable,
unprotected body text. Other edits require review. Both paths use the same pre-write target checks and readback.
Writes retire the current snapshot. The next edit requires a fresh read. Rejection or an uncertain write ends
write access for the rest of this run.

Word operations can fail after a change reaches the document. The executor records dispatch intent, checks host
identity and protection, serializes writes per document, and uses readback to classify the result. A lost reply
never triggers automatic replay. A live inverse is available only for supported changes while the target remains
unchanged. If Stop arrives after dispatch, the pane still checks the result and keeps undo available for a
fully verified, journaled edit. Overlapping edits to one paragraph must be undone newest first. Unrelated
paragraphs can be restored independently. The pane keeps up to 32 live actions in a session and releases
their tracked objects on eviction, recovery or session change. Reloaded and imported receipts are history.
Preserve a separate copy of important documents before testing edits.

### Tracked changes

The [tracking session](../packages/office/src/tracking-mode.ts) records the original mode before the first
write, then restores it only when identity, permissions, protection and the expected mode still match.
The [revision reader](../packages/office/src/native-revisions.ts) checks native ranges and matches each item by
author, time, type and text against its [markup](../packages/office/src/tracked-text.ts). Ambiguous items stop
review. Navigation and review controls only exist on a verified live session. A saved receipt contains no
revision text, attribution or active permissions.

### Draft files and insertion

The [draft editor](../apps/taskpane/src/pane-drafts.ts) holds one local draft per conversation alongside
independent revisions of model replies. An untitled draft needs no conversation or connection. Its first
requested insertion review creates a session for the eventual receipt. Only the session can recognize Word's
emoji fallback font inside its own recorded [inserted spans](../packages/office/src/inserted-text.ts).

The [Markdown converter](../packages/core/src/markdown.ts) produces validated new content. The
[Word parts serializer](../packages/office/src/word-parts.ts) writes only that content. The
[DOCX exporter](../packages/office/src/docx.ts) adds a standalone layout and packages a local download.
It never reads the active document. A download can hold up to 512 blocks and 32,768 UTF-16 units.
Insertion allows up to 256 blocks and 32,768 UTF-16 units and uses the same planner as other Word edits.

The [insertion verifier](../packages/office/src/new-content-ooxml.ts) compares text, formatting, lists, table
geometry and embedded images after the write. Word may store final formatting on the paragraph mark.
When the insertion ends exactly at the content boundary, verification can read through that mark without
changing the write range. [Readback normalization](../packages/office/src/word-readback.ts) runs on a
private parsed copy. Unexpected structures or mismatched values leave the result unconfirmed.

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
- The backup has a 2 MiB JSON limit plus structural limits. It excludes saved keys, pending draft edits, unsent
  composer text and live Word authority. A transcript download contains visible user and assistant text.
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

- Open from a fresh install and after a previous deployment. Confirm that the matching task pane and assets load.
  On the web or a protected document, confirm that unavailable write actions remain unavailable.
- Preview a selection, a section with headings and a document longer than one window. Move the selection between
  preview and send. Check that the pane asks for a new read. Check a verified source against the selected text.
- On supported desktop Word, review two separate edits and apply one. Test native tracking on a fresh copy.
  Check revision authorship, surrounding styles and the original tracking mode. Verify that an intervening manual
  edit prevents restoration.
- Check a blank document, a new paragraph, Markdown headings and lists, and headers and footers where available.
  Inspect preserved comments, fields, links and bookmarks. Use a separate copy to test failure and recovery.
- With an approved model account or local server, test connection, stream, stop, retry, a short tool request
  and a deliberate endpoint change. Confirm provider usage and that other providers' history stays local by default.
- Run a two-step text change in both execution modes. Inspect both receipts and undo in reverse order. Confirm
  that a rich edit still waits for a decision and that a rejected change is never retried by the Agent.
