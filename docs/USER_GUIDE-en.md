# Constella User Guide

## Note

- Desktop installer: install and launch, no separate Node.js installation required
- Desktop portable: unzip and run the executable, Node runtime is bundled

## 1. Scope

- Client targets: Web and Electron desktop
- Typical users: collaborators, room owners, and admins
- Goal: help you from first connection to daily collaboration and plugin usage

## 2. Quick Start

### 2.1 Prerequisites

- Make sure the backend server is running and reachable
- Prepare a server address, for example `http://127.0.0.1:3000`

### 2.2 Start the Client

- Web: open the deployed URL or local dev URL
- Desktop installer: install and launch the app
- Desktop portable: unzip and run the executable

## 3. Login and Rooms

- Connect to the backend from the home page
- Log in or register
- Create, join, and favorite rooms

## 4. Canvas Basics

- Pan, zoom, and select nodes
- Double-click text or Markdown nodes to edit; double-click image nodes to open the viewer
- Create edges between nodes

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

These layers are not the same:

- Built-in plugins are part of the product
- Installed plugins belong to the user's local environment
- Development plugins belong to the development workflow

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

## 14. Update checks, image viewing, and canvas menus (1.4.2)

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

## 15. Graph Mode (1.4.3)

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
