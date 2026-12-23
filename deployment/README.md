# Build and deploy Word GPT Plus

Word GPT Plus is a static Word add-in. The task pane connects to your chosen model directly.
There is no application server or shared API key to provision. Use the Node.js and pnpm versions
pinned in [package.json](../package.json) when building from source.

## Build and choose a manifest

Choose one production manifest. Both use the same add-in identity, so replace the catalog entry when you move between sites.

| Deployment | Manifest | What Word loads |
| --- | --- | --- |
| Instant Use | [release/instant-use/manifest.xml](../release/instant-use/manifest.xml) | The current hosted version at `https://word.msq.pub` |
| Self-hosted, same computer | [release/self-hosted/manifest.xml](../release/self-hosted/manifest.xml) | Your build at `http://localhost:3000` |
| Self-hosted, custom site | `pnpm manifest static https://word.example.com` | Your HTTPS origin, at the site root |

For local use choose the [release ZIP](#run-the-zip-locally) or [Docker Compose](#docker-compose). To build a static site yourself, run

```text
pnpm install --frozen-lockfile
pnpm build
pnpm manifest static https://word.example.com
```

Replace `https://word.example.com` with your origin. Publish the contents of `dist/` at the root of the site.
Install `release/generated/manifests/manifest-static.xml`. Omitting the origin defaults to `https://word.msq.pub`.

`pnpm manifest instant-use` and `pnpm manifest self-hosted` regenerate the two production presets. A custom
origin must include the scheme and any non-default port, with no trailing slash, path, credentials, query or fragment.
Use HTTPS for remote hosts. Local HTTP is supported on `localhost`, `127.0.0.1` and `[::1]`. A LAN address
requires HTTPS. Word and organizational policies can still require a trusted HTTPS site.

### Release files

`pnpm package:release` builds a ZIP and four standalone XML files under `release/generated/packages/release/`.
Verify the ZIP and XML files against `SHA256SUMS.txt` and the unpacked files against `package-manifest.json`.
Publish the **contents** of the ZIP's `taskpane/` directory at your site's root. Install the XML that matches the deployed site.

| ZIP path | Origin |
| --- | --- |
| `manifest.xml` | `WORD_GPT_STATIC_ORIGIN`, default `https://word.msq.pub` |
| `manifests/instant-use.xml` | Always `https://word.msq.pub` |
| `manifests/self-hosted.xml` | `WORD_GPT_SELF_HOSTED_ORIGIN`, default `http://localhost:3000` |

### Run the ZIP locally

Extract the complete ZIP and open a terminal in the directory containing `START-HERE.txt`.
With Node.js 24 installed, run `node serve-local.mjs`. The local launcher needs no package installation.
Open the displayed URL and install `manifests/self-hosted.xml` in Word. Keep the process open while using
the add-in. Press Ctrl+C to stop it.

The launcher serves the files listed in `local-site.json` from memory. It verifies the self-hosted manifest and
checks the listed file hashes on startup. A missing or changed file stops startup. Extract a fresh copy of the
ZIP to recover. For another port, set `WORD_GPT_SELF_HOSTED_ORIGIN` to a loopback HTTP origin before packaging.
For a remote or HTTPS site, use a static host and publish only the contents of `taskpane/`.

### Publish a static site

For isolated builds set `WORD_GPT_SCRATCH` to an absolute task folder outside the checkout. Paths then become
`build/taskpane/`, `manifests/` and `packages/release/` underneath it. See [verification](architecture.md#verification).

Upload new hashed assets before replacing `index.html`. Revalidate HTML and keep older hashed assets available
while existing panes finish their sessions. If an asset is missing, save or download your work before reloading.

Verify that the site serves `index.html`, `Support.html`, `PrivacyPage.html`, and the referenced scripts,
styles and icons. Sideload the matching XML on the Word device, then use **Connection → Test connection** with your model.

## Team prompts

One administrator can publish a read-only prompt library for everyone using the same self-hosted site.
Use a [static site](#publish-a-static-site), [Docker Compose](#docker-compose) or [Kubernetes](#kubernetes-with-helm) behind your team's HTTPS
gateway. Install the manifest for that site on each device. Instant Use skips team prompts. The ZIP's loopback
launcher serves only its verified release files.

**Restrict access before publishing.** Protect both the site and `/team-prompts.json` with your organization's
access controls. Anyone who can retrieve the file can read every prompt. Test the file URL with an unauthorized
session and confirm it cannot download the pack. Keep client information and credentials out of the templates.

1. Open **Preferences → Tasks** and use **Create task** or **Edit personal copy** to save each template.
2. Open **Export team prompts**, enter the team name and pack version, select the tasks to share and click
   **Download team-prompts.json**. This downloads a file locally. Review the instructions, prompts and parameter
   defaults before publishing. You can also use a single **Export task JSON** file or edit the
   [example pack](team-prompts.example.json). The limit is 24 tasks and 128 KiB of UTF-8 JSON.
3. Serve the file at `/team-prompts.json` on the exact origin of the add-in, with `Content-Type: application/json`
   and `Cache-Control: private, no-store`. Use the existing site session and a direct response without redirects.
   Keep the file outside the source tree, container image and release ZIP.
4. In a second profile, open **+ → Writing tasks → Show only team prompts**. Check the version and publisher,
   review the instructions and click **Use task**. The choice applies to this chat. Sending a message shares the
   selected instructions with the configured model. Saved chats and workspace backups can contain that text.

To update the library, increase the pack version and replace the file. When editing JSON, keep IDs stable and
increment the revision of each changed task. Each opening of **Writing tasks** checks the site again. Choose
**Use task** to adopt the new version in an existing chat. Removing the file (HTTP 404 or 204) stops offering
the library. It does not recall an already selected prompt or erase saved messages. Personal tasks, installed
packs and defaults stay separate.

For Docker Compose, add a read-only bind mount under `services.static` in a private Compose override.
For example, with the file on the Docker host at `/srv/word-gpt/team-prompts.json`, use

```yaml
services:
  static:
    volumes:
      - /srv/word-gpt/team-prompts.json:/opt/word-gpt/taskpane/team-prompts.json:ro
```

Create the file before starting Compose. If your deployment replaces the mounted file by renaming it,
recreate the container to pick up the new file. Keep the loopback port behind the protected gateway.

## HTTPS and local models

For a browser preview, run `pnpm dev:browser`. To test in Word, run `pnpm dev` and install the XML from
`pnpm manifest dev`. The dev manifest targets `http://localhost:3000`
and uses a separate add-in ID. If you set `WORD_GPT_TASKPANE_PORT`, pass the matching origin to `pnpm manifest dev`.
[Microsoft Word add-in development guidance](https://learn.microsoft.com/en-us/office/dev/add-ins/quickstarts/word-quickstart-yo)

If your Word environment requires HTTPS for local development, set `WORD_GPT_DEV_TLS_CERT_FILE` and
`WORD_GPT_DEV_TLS_KEY_FILE` to the absolute paths of a trusted localhost certificate and its private key.
Keep these files outside the checkout. Run `pnpm dev` and generate a matching manifest with
`pnpm manifest dev https://localhost:3000`. Leave both variables unset for local HTTP.

For Ollama, select **Ollama** in Connection and use `http://localhost:11434` on the machine running Word.
Choose **List installed models** to request the model names from the local server, or type a model name.
Set `OLLAMA_ORIGINS` to include your exact add-in origin, such as `https://word.msq.pub` or `http://localhost:3000`,
then restart Ollama. Allow local network access if your browser or Word webview prompts for it.
[Ollama origin configuration](https://docs.ollama.com/faq#how-can-i-allow-additional-web-origins-to-access-ollama) ·
[Chromium local network access](https://developer.chrome.com/docs/modern-web-guidance/guides/security/local-network-access)

For OpenAI-compatible models, enter the API base URL, including any prefix such as `/v1`. The app adds
`/chat/completions`. Use HTTPS for remote endpoints and configure CORS for the add-in origin.

## Docker Compose

Run `docker compose up --build` on the computer running Word. Open `http://localhost:3000` to check the site,
then install the [self-hosted manifest](../release/self-hosted/manifest.xml) in Word.
Compose binds to `127.0.0.1` on the host. If you set `WORD_GPT_STATIC_PORT=8080`, generate the matching XML with
`pnpm manifest self-hosted http://localhost:8080`. This port setting is independent of the release ZIP's origin overrides.
For remote access, serve the site over HTTPS and generate the manifest for that origin.

## Kubernetes with Helm

The [Helm chart](helm/word-gpt-plus/README.md) deploys the same static Nginx image as Compose.
Load the local image into a kind cluster or push your build to a registry your nodes can access.
The chart defaults to an internal Service. For remote Word clients, configure HTTPS at the Ingress
or your gateway and [generate a manifest](#build-and-choose-a-manifest) for that exact origin.
You can mount [team prompts](#team-prompts) from an existing ConfigMap or persistent volume claim.

## Word installation

Use Microsoft 365 Word and the manifest for the origin serving your add-in. Startup requires WordApi 1.3 and core member checks. Guarded edits require WordApi 1.6 and WordApiDesktop 1.4 protection inspection plus operation-specific checks. Word on the web can read and preview where supported. [Microsoft Word requirement sets](https://learn.microsoft.com/en-us/office/dev/add-ins/reference/requirement-sets/word-api-requirement-sets)

- **Windows**. Place the XML in a dedicated network share and confirm the same Windows user can read it over its UNC path. In Word, open **File > Options > Trust Center > Trust Center Settings > Trusted Add-in Catalogs**, add the share URL, enable **Show in Menu**, and restart Word. Open **Home > Add-ins > More Add-ins > Shared Folder**, add Word GPT Plus and open it from Home. The shared folder holds the XML. Word loads the web application from the origin in the manifest. Follow the organization's trusted-catalog policy. [Microsoft Windows catalog instructions](https://learn.microsoft.com/en-us/office/dev/add-ins/testing/create-a-network-shared-folder-catalog-for-task-pane-and-content-add-ins)
- **Mac**. In Finder, use **Go to Folder** and create `wef` under `~/Library/Containers/com.microsoft.Word/Data/Documents/` if needed. Copy the XML there, quit and reopen Word, then select Word GPT Plus under **Home > Add-ins**. [Microsoft Mac instructions](https://learn.microsoft.com/en-us/office/dev/add-ins/testing/sideload-an-office-add-in-on-mac) · [Installation path contribution](https://github.com/Kuingsmile/word-GPT-Plus/pull/166)
- **Web**. Open a document in Word on the web. Under **Home > Add-ins > More Add-ins**, choose **Upload My Add-in** and select the XML when the account supports manual upload. For a managed tenant, follow its custom app/sideload policy. Recheck in the same browser profile after refresh. [Microsoft web instructions](https://learn.microsoft.com/en-us/office/dev/add-ins/testing/sideload-office-add-ins-for-testing)

If Windows placement uses AppData, verify the real path with WSL or a resolved Windows file handle under the Word user's profile.

## Backups and upgrades

This build reads compatible records from the existing `WordGPTPlus` IndexedDB database. Data from 2.x and
previews using other storage stays in the original store. The importer accepts the version 2 workspace export
format when the records pass validation. It cannot convert older backup formats.

Before updating a deployment, export a backup from the outgoing version and keep its build and manifest.
Close other panes on the same origin. After updating, confirm that the expected conversations and profiles
appear. An older client may block storage after a newer client saves preferences, models or conversations.
To recover, reopen the newer build on the original origin. To run the old version, use a separate site or
profile and import the pre-update backup. Keep the original data intact and re-enter any required keys.

The scheme, hostname, port and Word/browser profile determine which local data is visible. New connections keep the key in
memory for the current pane by default. To remove a remembered key, clear **Remember API key on this device** and save the
profile, or remove the profile. A remembered key is accessible to scripts running on the add-in origin.

To move between hosts running this version, open **Preferences → Backups** at the original origin and export
a workspace backup. Verify the file and keep it private. It can contain conversation text. At the destination,
import it into an empty workspace to restore preferences, then enter any required API keys in **Connection**.

Imports accept workspace backups up to 2 MiB. An existing workspace keeps its preferences and merges records.
A duplicate identifier cancels the entire import. Saved conversations and edit receipts are for review only.
An import cannot resume a run or apply a document edit.

## Troubleshooting

| Symptom | Checks |
| --- | --- |
| Add-in is missing from the catalog or ribbon | Verify XML readability in the Word user's profile, the catalog or upload policy, the manifest identity and a full Word restart. |
| Ribbon opens but startup fails | Match the XML origin and version to the hosted build. Check the referenced assets, Office.js CDN access and the pane's setup details. For HTTPS sites, check the TLS certificate chain. Compare the required API groups with the Word build. |
| Browser refuses a model connection | Check reachability, the endpoint's CORS settings for the task pane origin, and the TLS certificate for HTTPS endpoints. For a loopback model, check local network access in the browser or webview. |
| The model rejects a request | Check the API key, exact model name or deployment, and the token and tool settings in Connection. |
| Changes stopped saving | Download the chat or export a backup before reloading. If another pane wrote first, keep its saved copy and compare the two before importing. Memory-only mode loses unsaved data on close. |
| A source or edit has expired | Return to the intended selection, preview it again and make a fresh request. Restored chats keep the text and receipts, with live document actions cleared. |
| Apply is unavailable or uncertain | Check the host's protection and API details, live write permission and persistent storage. Inspect Word and the receipt before another action. Preserve the saved copy for recovery. |
