# Constella User Guide

[Project home](../README-en.md) · [简体中文](USER_GUIDE.md) · [Canvas and Graph](#workspace) · [AI assistant](#ai) · [Plugins](#plugins) · [Backup and restore](#backup)

## 1. Install and start Constella

**Windows x64** users can download the `-setup.exe` installer from [GitHub Releases](https://github.com/TiiJeiJ8/Constella/releases) and choose an installation folder and shortcuts. For the portable edition, extract the entire ZIP into a folder and run `Constella.exe`. Both editions include the local server and its runtime. You can start either one without installing Node.js.

**Browser users** can open the site their team hosts. Ask the administrator for the corresponding server address.

<details>
<summary>Check the download in PowerShell</summary>

Download `SHA256SUMS` from the same release. In the download folder, replace the example filename with the name of your installer or ZIP and run the command below.

```powershell
Get-FileHash -LiteralPath .\Constella_1.5.0_x64.zip -Algorithm SHA256
```

Compare the Hash field with the SHA-256 value for that filename. The letters can be upper or lower case. This check verifies file integrity only.

</details>

## 2. Connect to a server

- **Working on your own?** Choose the local server on the desktop home screen and wait for it to start.
- **Joining a team?** Pick a server discovered on the LAN or enter the address and port your team provides. `http://127.0.0.1:3000` works only when the server is on this computer and listens on port 3000. From another computer, enter the host’s LAN address and actual port.
- **Server missing from the list?** Docker Desktop and bridge networks can block discovery broadcasts. Enter the host address and published port manually, or use the HTTPS address your administrator provides.

## 3. Accounts and rooms

1. Register on the selected server and sign in with your username and password. Each server has its own accounts and rooms. Check that everyone has selected the same server.
2. Create a room or join a public room from the list. To join a private room, ask the owner for a valid single-use code and choose **Join With Invite Code**. You can mark frequently used rooms as favorites. [Browse rooms](../IMG/en/roompage.jpg) · [Create a room](../IMG/en/createroom.jpg)
3. Owners manage visibility, member access and invitations in room settings. Editors can change content and links. Viewers can navigate, zoom, copy and open read-only content. Open chat from the bottom bar to discuss the work.

<a id="workspace"></a>

## 4. Work together in Canvas and Graph

### 4.1 Create, edit and connect nodes

The first time you open the app, choose **Start tutorial** or **Skip**. You can open **Settings → General → Canvas tutorial** anytime to practice creating, editing and connecting nodes. Your practice canvas stays on this device and clears when you exit.

1. Press the default shortcut <kbd>N</kbd> and click an empty spot on the canvas to place a node. Double-click a Text or Markdown node to edit it.
2. Press <kbd>E</kbd> and click two nodes in sequence to connect them. You can add a label to the connection. With the selection tool, right-drag to pan and use the wheel to zoom. Zoom out and hover over a node to preview it. [See the shared canvas](../IMG/en/canvas_demo.jpg)
3. Switch to Graph in the top bar and hover at any zoom level. Graph layout is local to your device. The room shares nodes, content and links. When teammates use the same view, Canvas shows their cursors and Graph marks the nodes they are looking at. [See the same room in Graph](../IMG/en/graph_demo.jpg)
4. Import a `.md` or `.txt` file in the Markdown editor. Drop images into the editor or Assets panel to upload them. Double-click an image node to see the original. Both Text and Markdown support PDF export. [See the editor](../IMG/en/editorwindow.jpg)

### 4.2 Snapshots and offline edits

Expand the right panel and open **History**. Members with snapshot management permission can create or restore snapshots. Restoring replaces the shared nodes and links for everyone in the room, so check with your teammates first.

When the top bar shows **Offline**, you can keep editing a cached room while writes are allowed. Check the sync status after reconnecting. A snapshot restore can leave your local document one or more generations behind. If prompted, export any edits you want to keep before deciding whether to discard the old cache or cancel.

<a id="ai"></a>

### 4.3 AI assistant

Upgrade both client and server to 1.5.0. Sign in, let the client verify the server and account, then open a room where you have edit permission and collaboration allows writes. You’ll need your own API key and a text model that supports streaming Chat Completions over SSE.

#### Connect a model

1. Open **Settings → AI providers** and choose **Add connection**. Enter a connection name, Base URL, model list endpoint and API key. Presets help fill in addresses. Check supported models and pricing with your provider.
2. For a compatible API, enter the base address. Constella appends `/models` and `/chat/completions`. Remote endpoints require HTTPS. HTTP works only for `localhost`, `127.0.0.1` and `[::1]` on this device. In a browser, the provider must also allow cross-origin requests from your site (CORS).
3. Check the destination and choose **Save and fetch models**. This only queries the model catalog. Enable a text model and star it to set your default. If the provider cannot list models, enter the exact model ID manually and enable it. [See provider settings](../IMG/en/ai_providers.jpg)
4. You can test text generation from the model menu. **Both test generations and regular requests can incur charges.** The browser keeps your key in page memory, so enter it again after refreshing. On desktop you can opt into secure storage on this device. Check the connection card to see whether the key was saved.

#### Reference nodes and review responses

1. Open the assistant in the lower-right corner or from a node’s context menu. Ask a question directly or select Text or Markdown nodes with content. Type `@` to reference a node from this room or `/` to choose a template.
2. For a single passage, select it in the editor and choose **Ask assistant**. With an empty selection the assistant uses the entire node. If edits invalidate an earlier selection, select the passage again or explicitly choose the full text.
3. Open **View sources** and remove any material you want to leave out of this turn. Choose a model and enter your question. Press <kbd>Enter</kbd> to send or <kbd>Shift</kbd> + <kbd>Enter</kbd> for a new line. Ask a follow-up or choose **Stop** to interrupt the stream.
4. Review the response, then copy it, edit it or choose **Create node**. To create a child node, choose **Create child**, select a parent from the available sources and confirm with **Create child node**.

[![Referencing canvas nodes, reviewing a response and choosing a parent node](../IMG/en/ai-workflow.jpg)](../IMG/en/ai_assistant.jpg)

*The demo uses a local mock provider. Click the image for the full interface.*

#### What gets shared?

The client sends your instructions, visible text from the sources you selected, relevant relationship labels and previous turns in this conversation directly to your provider. Markdown extraction skips image and link destinations and reference definitions. The client does not automatically include the full room, other rooms or room chat. Open **Request details** under a reply to check the destination and messages. Stopping a stream cannot recall data already sent, and the provider may still charge for it.

Your draft stays in memory on your client. When you create a node, the room receives its text, ordered source references and an optional parent link. Your original notes stay intact and you can undo creation. Teammates can read the node and choose **View generation sources** in its properties without setting up AI.

#### Switching rooms and saving drafts

Requests can continue when you switch rooms. Return to the original room and wait for the permission check to resume reviewing. Turning off **Enable AI assistant** in **Settings → AI providers** hides the controls and stops generation in all rooms on this device. Replies received during this session remain available. When you turn the assistant back on, you decide when to send another request.

**Copy important drafts or create nodes before signing out, disconnecting from the server, refreshing the page or quitting the app.** These actions clear conversations from memory.

<a id="plugins"></a>

## 5. Plugin Panel

Constella includes a dedicated plugin panel in two places:

- Settings -> Plugins
- Room dock -> Plugins

The panel shows:

- Built-in official nodes
- Installed external plugins
- A reserved marketplace area for future online distribution
- When Developer Mode is enabled, the panel can also show development plugin tools

## 6. Plugin Types

Constella distinguishes three plugin layers:

- Built-in official plugins: shipped with the app
- User-installed plugins: installed locally by end users
- Development plugins: local folder-based plugins for developer testing

## 7. Import and Installation

Plugin import is available in the Electron desktop app.

Recommended formats for end users:

- `.constella-plugin`
- `.zip`

Developer-oriented source:

- A plugin folder that contains `manifest.json`

Important notes:

- `manifest.json` is the entry file of a plugin folder
- `manifest.json` is not a standalone plugin package
- Installed plugins remain available after restarting the app because they are stored locally
- The package import flow is the main path for end users
- Folder-based loading is intended for developers and is shown only when Developer Mode is enabled

## 8. Where Installed Plugins Are Stored

Electron stores plugin data under the user data directory:

- Installed plugin contents: `app.getPath('userData')/plugins/installed`
- Imported archives cache: `app.getPath('userData')/plugins/archives`

## 9. Enable, Disable, and Remove

In the plugin panel you can:

- Enable a plugin
- Disable a plugin
- Remove a plugin

These operations are intended to refresh the runtime plugin registry without requiring a full app reload.

## 10. Development Plugin Guidance

If you are building a plugin locally:

- Keep temporary development plugins outside built-in plugin source directories
- Prefer a dedicated development directory such as `dev-plugins/`
- Package the plugin as `.constella-plugin` when preparing it for sharing
- If Developer Mode is turned off, development plugins are hidden from the panel and skipped during runtime loading, but their saved records are preserved

Do not treat the built-in `src/plugins/` directory as the general install location for user plugins.

## 11. Export and Assets

- Export canvas as JSON, PNG, and SVG
- Export node content as Markdown, Text, and PDF where supported
- Upload assets and insert them into canvas

## 12. Troubleshooting

### 12.1 Plugin Cannot Be Imported

- Check that the package or folder contains a valid `manifest.json`
- Check that all files referenced by `manifest.json` exist
- If using an archive, make sure the archive root is the actual plugin root

### 12.2 Plugin Still Exists After Restart

This is expected. Installed plugins are persisted in Electron user data.

### 12.3 I signed in but cannot find the assistant

Check the switch in **Settings → AI providers**. If identity verification fails, upgrade the server and choose **Verify identity again**. Check your room edit permission, collaboration connection and default model.

### 12.4 I can list models but generation fails

Check the key, model ID and generation URL for the selected connection. Confirm that the model supports streaming text over SSE. In a browser, also check the provider’s CORS settings. If the conversation is too long, use a passage, remove some sources or start a new conversation.

## 13. Upgrade plugins

After a client upgrade, check `engine.constella` in the plugin’s `manifest.json`. For example, `^1.4.4` accepts 1.5.0, while `~1.4.4` and an exact `1.4.4` exclude it. If the client reports an incompatibility, get a compatible package from the author. [Plugin package format](PLUGIN_PACKAGE_FORMAT-en.md)

## 14. Update checks, image viewing, and canvas menus

### 14.1 Checking for updates

- Settings now opens as a centered window inside the current app window. The home page, room workspace, and canvas top bar share the same settings entry. Categories stay in a fixed navigation area while settings content scrolls independently; narrow screens switch to a full-screen layout with horizontally scrollable categories.
- In the Electron desktop app (both installer and portable ZIP), use Settings -> About to check for a formal release manually. This entry is not shown in the browser version.
- The desktop app performs one quiet check at each startup and shows a notice when a newer version is available.
- The notice displays the version, publication date, a Release Note summary, and a fixed GitHub Release link. It does not download or install packages in the app.
- “Do not remind me again today” and “Do not remind me about this version” only suppress startup notices; manual checks remain available.

### 14.2 Image nodes and the viewer

- JPEG, PNG, and WebP nodes prefer the proportional server preview; the original file is preserved.
- Double-click an image node to open the image viewer. It supports wheel zoom, panning, zoom in/out, fit to window, copy to clipboard, and Escape to close. Its toolbar uses compact icons, its panel has a translucent frosted surface, and its backdrop blur matches the other editor dialogs.
- The first original-image view is cached locally by server, user, room, and asset version. A changed asset version automatically uses the new content.
- Settings -> Advanced shows and clears the current user's image cache. Clearing it does not affect login state or other settings. If storage quota is unavailable, the viewer falls back to the downloaded original.

### 14.3 Context menus and node shapes

- Room cards, empty canvas space, nodes, edges, and multi-selection each have a scenario-specific context menu.
- Read-only members can still view, copy, and operate the viewport, but write actions are filtered.
- The node menu supports rectangle, ellipse, and diamond shapes. Markdown, formulas, and plugin content continue to use the HTML overlay renderer.
- Bringing a node forward or sending it back also changes the stacking of its HTML text content with the card shape.

With the selection tool, hold and drag the right mouse button to pan the canvas. A right-click without dragging still opens the context menu at that position. Panning is available to read-only members too.

### 14.4 Offline collaboration

- An opened room keeps a local collaboration document so short network interruptions can be edited through; changes are synchronized after reconnection.
- If the server restored a snapshot and the local collaboration generation is stale, the app asks whether to export, discard the old cache, or cancel instead of silently overwriting the server state.

### 14.5 Zoom and distant-node rendering

- Zooming out switches the grid to progressively larger scales, reducing dense fine lines in the overview.
- Text, spacing, and padding inside text nodes scale with the canvas; Markdown also uses a lighter rendering mode at distant zoom.
- Distant nodes have limited screen space, so some content may not fit. Zoom in or double-click an openable node to view its full content.
- The empty area around image nodes follows the light or dark theme. The image file's colors and transparency are preserved.

## 15. Graph Mode

- Switch between Canvas and Graph from the room top bar. Both views use the same room nodes and relationships. Canvas content fades briefly, while the Toolbox smoothly resizes and slides its active highlight between the matching tool positions; reduced-motion settings minimize the animation.
- Graph opens with the Pointer tool and does not select a node automatically when you switch views. Hovering highlights a node and its one-hop neighbors; a single click only selects it, while a double-click opens its existing content interface, such as the Markdown/Text editor, image viewer, or plugin editor. Drag with the left button on empty space to box-select nodes; Shift adds to the selection, and Ctrl/Cmd toggles nodes inside the box. Drag a node with the left button to move it, or drag with the right button on a node or empty space to pan the view. A short right-click still opens the corresponding menu.
- Press Delete or Backspace to delete all selected nodes and their connected edges, or choose “Delete selected nodes” from the context menu. Right-clicking a selected node preserves the selection; right-clicking an unselected node selects it instead. Undo restores deleted nodes and edges. Delete and Backspace continue editing text inside inputs and content editors.
- Choose Create Node, then click an existing node to add a child or click empty space to add a root. The new item is placed in an available Canvas position near its parent or the current Canvas viewport center; existing Canvas nodes do not move.
- An empty Graph centers its layout origin in the view, so its first node created at the center is not pulled toward the upper-left corner. Switching between Canvas and Graph preserves the current room's Canvas pan and zoom, which also determine where new Graph nodes are placed in Canvas.
- Choose Create Link to connect existing nodes repeatedly. Parent-child is the default: click the parent first, then the child. Bidirectional is also available. The temporary circular/multi-ring layout is bounded by the current Graph viewport, and force springs pull nodes into place. When you leave the tool, nodes keep their current positions and continue settling under the force layout.
- Graph reuses the Canvas left toolbar and right properties, assets, and history panel; the Canvas-only Layers tab is hidden in Graph. Entering or switching to Graph opens Properties by default; Graph settings can be opened manually. The Toolbox updates tools in place between modes, resizes smoothly, and slides its active highlight to the selected tool. Its tools use the configured Canvas shortcuts for select/pan, node, and edge. Drag an image from the Assets panel onto empty Graph space to create an image node. The bottom status bar provides zoom, an icon-only fit control, and chat; force status and label counts are omitted from the top of the view.
- Graph display, force, and appearance preferences are saved immediately on this device and remain available across rooms, API servers, and normal app restarts. The circular-arrow Reset button at the bottom of Graph settings restores and saves defaults (including 100% link width) and clears the current search. Search terms only apply to the current view and are not saved across rooms; preferences do not sync to other devices through a room.
- Right-click a node to open it, add a child, start a relation, or delete it. Right-click empty space to create a root, fit the view, or clear the selection. Read-only members only see browsing and view actions.
- The Toolbox reuses the Canvas icons and shortcuts; default relationship lines are black in both Canvas and Graph. Zoom and fit controls are shared in the bottom status bar, with no separate Graph zoom control in the lower-right corner.
- Force and temporary circular layouts affect only Graph's display positions on the current device; they do not rewrite Canvas node coordinates. Node and relationship content and editing operations continue to sync through the room.
- Read-only members can browse, search, select nodes, and open read-only content, but cannot create or delete nodes or change relationships.

<a id="backup"></a>

## 16. Upgrade, back up and restore

Room snapshots restore nodes and links. A full service restore also needs accounts, collaboration data, uploads and configuration. If you use a team server, ask its administrator to perform the backup.

1. Wait for rooms to sync. Quit the desktop app that runs the local server or stop the self-hosted service. For Docker, run `docker compose stop core` in the Compose directory.
2. During the same downtime, back up the SQLite database, the Yjs LevelDB directory, `uploads/`, configuration and the active JWT secret together. For desktop, save `backend/` and `jwt-key-v1.json` (encrypted with Windows DPAPI via Electron `safeStorage`) in the user data directory, along with any legacy `config.local.yaml` before upgrading. On first launch after upgrading, the app migrates and clears the legacy plaintext key. The default location on Windows is `%APPDATA%/Constella/`. The installation folder holds the application files.
3. Keep the original database when upgrading or moving the same service. On first start, 1.5.0 creates the `service_identity` table automatically. The client uses that identity to associate personal AI settings with the service. To turn a database copy into an independent service, rotate the identity on the copy only. [Server upgrade guide](https://github.com/TiiJeiJ8/Constella_CORE/blob/master/README-en.md#upgrading-and-compatibility)
4. To restore, stop the service, restore the entire set of data and configuration, then restart. Sign in and check your rooms, nodes, images and live sync.
