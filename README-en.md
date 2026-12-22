<div align="center">

<picture>
  <source media="(max-width: 600px)" srcset="IMG/cetus-mobile.jpg" />
  <img width="100%" src="IMG/cetus.jpg" alt="Constella · The same field notes in Canvas and Graph" />
</picture>

**Constella is an open-source canvas for writing and connecting notes together.**

[Download](https://github.com/TiiJeiJ8/Constella/releases) · [User guide](docs/USER_GUIDE-en.md) · [AI assistant](#ai-assistant) · [Development](#quick-start) · [简体中文](README.md)

[![Downloads](https://img.shields.io/github/downloads/TiiJeiJ8/Constella/total?style=flat&label=downloads&labelColor=293351&color=637ed9)](https://github.com/TiiJeiJ8/Constella/releases)
[![Stars](https://img.shields.io/github/stars/TiiJeiJ8/Constella?style=flat&label=stars&labelColor=293351&color=9075ce)](https://github.com/TiiJeiJ8/Constella/stargazers)
[![License](https://img.shields.io/github/license/TiiJeiJ8/Constella?style=flat&label=license&labelColor=293351&color=368e93)](./LICENSE)

</div>

## One room, two views

A field trip starts at the north pier. One teammate arranges the route on the **Canvas** and connects “Sound map” to “Wind and birdsong”. Another follows those links in **Graph** to see what to record. Everyone edits the same notes and chooses their own view.

<p align="center">
  <a href="IMG/canvas_preview.jpg"><img width="49%" alt="Hover over the sound map on a zoomed-out canvas" src="IMG/canvas_preview.jpg" /></a>
  <a href="IMG/graph_preview.jpg"><img width="49%" alt="Trace the neighbors of a field note in Graph" src="IMG/graph_preview.jpg" /></a>
</p>

Hover for a preview. A colored cursor shows where a teammate is working on the canvas. In Graph, a marker shows which node they are looking at. [Full canvas](IMG/canvas_demo.jpg) · [Full graph](IMG/graph_demo.jpg)

## AI assistant

Select six notes and open the assistant in the lower-right corner. Try asking, “Turn these notes into a plan for a morning field trip. Finish with three things worth bringing back.”

[![Six references, a morning field plan and the option to create a child node](IMG/ai-workflow.jpg)](IMG/ai_assistant.jpg)

Review and edit the draft. Choose **Create child**, select “Lakeside notes” as the parent and confirm with **Create child node**. The draft stays on your client. Once you create a node, teammates can edit the plan and follow its sources.

*The demo uses a local mock provider.* [Full screenshot](IMG/ai_assistant.jpg) · [Set up a provider](docs/USER_GUIDE-en.md#ai)

## Download and Installation

1. Get the Windows x64 installer (`-setup.exe`) from [GitHub Releases](https://github.com/TiiJeiJ8/Constella/releases), or extract the ZIP and run `Constella.exe`. Both include a local server.
2. Choose the local server on the home screen or enter your team’s server address. Register on that server the first time, then sign in.
3. Create or join a room. Press <kbd>N</kbd> to create a node and <kbd>E</kbd> to connect two notes. You can also open your team’s Web deployment in a browser.

For the assistant, upgrade the client and server to 1.5.0. In **Settings → AI providers**, add your connection and API key, enable a text model and star it. The client sends instructions, referenced text and relationships, and earlier turns in the conversation directly to your provider. Tests and regular requests may incur charges. Turn off the assistant on the same page to stop generation and hide its controls.

<details>
<summary><strong>Verify the download with SHA-256</strong></summary>

Download `SHA256SUMS` from the same release. In PowerShell, replace the example filename with your installer or ZIP and compare the output with its entry in the checksum file.

```powershell
Get-FileHash -LiteralPath .\Constella_1.5.0_x64.zip -Algorithm SHA256
```

</details>

## Core Features

| In a room | What you can do |
| --- | --- |
| Collect material | Drop in images, import text and Markdown files, write in the editor and export a PDF. |
| Connect ideas | Label straight, curved or rounded elbow connections. Search Graph and follow related notes. |
| Work together | Manage roles, co-edit with Yjs and discuss details in chat. Keep editing cached rooms offline and sync on reconnect. |
| Save progress | Create and restore snapshots. The client caches collaborative documents in IndexedDB. The bundled service uses SQLite and LevelDB. |
| Customize the workspace | Switch between English and Chinese, choose a light or dark theme and install custom node plugins. |

## Screenshots

<details>
<summary><strong>Markdown editor · Outline, quotes and images</strong></summary>

![Editing a field note with an illustration](IMG/editorwindow.jpg)

</details>

<details>
<summary><strong>Home · Light and dark themes</strong></summary>

<p align="center">
  <a href="IMG/light_theme.jpg"><img width="49%" alt="Light theme" src="IMG/light_theme.jpg" /></a>
  <a href="IMG/dark_theme.jpg"><img width="49%" alt="Dark theme" src="IMG/dark_theme.jpg" /></a>
</p>

</details>

<details>
<summary><strong>Collaboration · Sign in, join and create rooms</strong></summary>

<a href="IMG/roompage.jpg"><img width="100%" alt="Room browser" src="IMG/roompage.jpg" /></a>

<p align="center">
  <a href="IMG/login.jpg"><img width="49%" alt="Sign in" src="IMG/login.jpg" /></a>
  <a href="IMG/createroom.jpg"><img width="49%" alt="Create a room" src="IMG/createroom.jpg" /></a>
</p>

</details>

<details>
<summary><strong>AI assistant · Enable and star a model</strong></summary>

![Local demo model settings](IMG/ai_providers.jpg)

</details>

<details>
<summary><strong>Plugins · Room panel and settings</strong></summary>

<p align="center">
  <a href="IMG/plugin_panel.jpg"><img width="49%" alt="Room plugin panel" src="IMG/plugin_panel.jpg" /></a>
  <a href="IMG/plugin_panel_setting_panel.jpg"><img width="49%" alt="Plugin settings" src="IMG/plugin_panel_setting_panel.jpg" /></a>
</p>

</details>

## Quick Start

This repository contains the Web and Electron clients, built with Vue 3, TypeScript and Vite.

- Node.js **22.20.0** and npm recommended for development
- Backend service: [Constella_CORE](https://github.com/TiiJeiJ8/Constella_CORE)

### Get the Source

```bash
git clone https://github.com/TiiJeiJ8/Constella.git web
git clone https://github.com/TiiJeiJ8/Constella_CORE.git server
```

Keep the repositories side by side. Follow the backend README to set up the server, then start the frontend:

```bash
cd web
npm ci
npm run dev
```

The development server uses port 5173 by default. If it is occupied or reserved by Windows, an available port is selected automatically. Use the URL printed in the terminal.

On first launch, enter your backend URL on the home page or choose a discovered LAN server in the desktop app.

### Common Commands

| Purpose                                    | Command                  | Output Directory             |
| ------------------------------------------ | ------------------------ | ---------------------------- |
| Start the Web development server           | `npm run dev`            | —                            |
| Start Electron in development mode         | `npm run dev:electron`   | —                            |
| Build Web assets                           | `npm run build`          | `dist/`                      |
| Build the Electron client (utilityProcess) | `npm run build:electron` | `release/release-<version>/` |

## Build and Deployment

<details>
<summary><strong>Windows desktop · Versioning, packaging and tests</strong></summary>

### Build Desktop Releases

**1. Update the version for a new release (skip for local rebuilds)**

Replace `1.x.x` with your target version:

```bash
npm run version:bump -- 1.x.x
```

This command updates `web/package.json` and `web/package-lock.json`, then attempts to synchronize `../server/package.json` and `../server/package-lock.json`. If the `server` directory or backend version files are missing, backend synchronization is skipped automatically and the frontend version update still succeeds.

It also updates compatibility ranges in the example plugin and plugin documentation, but not the READMEs, Compose image tag or release notes.

**2. Choose a build option**

| Build Option                                 | Command                                                            |
| -------------------------------------------- | ------------------------------------------------------------------ |
| Generate both installer and zip              | `npm run build:electron:release`                                   |
| Compatibility aliases (verify both archives) | `npm run build:electron:installer` or `npm run build:electron:zip` |
| Standalone Node fallback build               | `npm run build:electron:node`                                      |

Windows x64 builds require an adjacent `../server` checkout, locked dependencies in both projects, Node 22.20 or a compatible newer version, Python, MSVC x64 and the Windows SDK. SQLite is rebuilt for Electron 45.7.0's ABI. The first build downloads Electron and headers. Desktop development and standalone servers still use system Node.

The installer offers a custom directory and optional desktop and Start menu shortcuts. The backend runs in a separate `utilityProcess` by default. Its data stays in `backend/` under the application's user data directory, independently of the installation path.

After native, ASAR and shared payload checks, `release/release-<version>/` contains the installer, ZIP, `SHA256SUMS` and `manifest.json`. The fallback build under `release/node-<version>/` uses the same installation identity. There is no automatic fallback. Upload both default artifacts and their matching checksums to official Releases; do not mix directories.

Run `npm run test:product-packages` to recheck the default artifacts. After both builds, run `npm run test:electron:release` in an isolated Windows account without existing Constella installs, shortcuts or processes. `npm run test:electron:history -- 1.4.3 [installer-path]` tests a real upgrade using a pinned previous installer (downloaded from Releases if omitted). Version `1.4.4` is also supported. These tests install, launch and uninstall the application with temporary profiles.

</details>

<details>
<summary><strong>Web deployment · Static files, collaboration URL and server secret</strong></summary>

### Web Deployment

Run `npm run build`, then deploy the frontend assets in `dist/` using Nginx, Caddy, or any static hosting platform.

For backend deployment, refer to [Constella_CORE](https://github.com/TiiJeiJ8/Constella_CORE).

### Collaboration Address Configuration

The WebSocket URL is derived automatically from the backend URL entered on the home page. To override it, add the following to `.env.development`:

```dotenv
VITE_WS_URL=localhost:3000
```

### Backend JWT Secret Configuration

| Scenario                                | Configuration                                                                                                                                                                               |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Packaged desktop release (Electron app) | No manual configuration is required. On first startup, the backend generates a random secret and saves it to the local configuration directory.                                             |
| Self-hosted deployment                  | Set the secret through the `JWT_SECRET` environment variable or a configuration file. See the [backend documentation](https://github.com/TiiJeiJ8/Constella_CORE/blob/master/README-en.md). |

</details>

## Plugin Ecosystem

Constella supports both built-in node plugins and installable runtime plugins.

### Plugin Types

| Type                      | Description                                                                                    |
| ------------------------- | ---------------------------------------------------------------------------------------------- |
| Built-in official plugins | Located in `src/plugins/` and shipped as part of the application                               |
| User-installed plugins    | Distributed primarily as `.constella-plugin` packages, with `.zip` supported for compatibility |
| Development plugins       | Imported from a plugin folder when `Developer Mode` is enabled in Settings                     |

Keep these three plugin categories separate so that each directory has a clear responsibility.

### Installation and Persistence

- Manage plugins through **Settings → Plugins** or the room dock plugin panel. The plugin panel defaults to package installation for end users.
- `manifest.json` is the entry file inside a plugin directory and should not be distributed as a standalone installation package.
- Installed user plugins are persisted under Electron user data and remain available after restarting the desktop app.
- Turning off `Developer Mode` hides development plugin entry points and prevents development plugins from loading at runtime. Their records are retained for later reuse.

### Developer Documentation

- [Plugin Package Format](docs/PLUGIN_PACKAGE_FORMAT-en.md)
- [Plugin Development Architecture 4.0](docs/PLUGIN_DEVELOPMENT_ARCHITECTURE_4.0-en.md)

## Project Structure

<details>
<summary><strong>View the source tree</strong></summary>

```text
src/
├─ components/      # Shared UI components
├─ plugins/         # Node plugins
├─ composables/     # Reusable composition logic
├─ services/        # API and collaboration services
├─ locales/         # Internationalization resources
├─ views/           # Page-level views
└─ assets/          # Static assets

electron/           # Electron main process and preload
public/             # Public assets
docs/               # Usage and development documentation
```

</details>

## Contributing

[Open an issue](https://github.com/TiiJeiJ8/Constella/issues) to share a bug or an idea. Pull requests for code, tests and documentation are welcome.

<a href="https://github.com/TiiJeiJ8/constella/graphs/contributors" target="_blank" rel="noopener">
  <img
    src="https://contrib.rocks/image?repo=TiiJeiJ8/constella&max=100&anon=1&v=2&columns=10"
    alt="Constella contributors"
    width="650"
    loading="lazy"
  />
</a>

## Disclaimer

This project is under active development. Some features and interfaces may change. Please evaluate and test thoroughly before production use.

## License

This project is licensed under the [MIT License](./LICENSE).

### Third-party Open Source Components

Constella's Markdown node editor uses an internal fork based on MarkText / Muya. The related source is located in `web/vendor/muya`, with the original MIT License, NOTICE, and upstream README preserved in that directory.

## Star History

<a href="https://www.star-history.com/?repos=TiiJeiJ8%2Fconstella&type=timeline&legend=bottom-right">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/image?repos=TiiJeiJ8/constella&type=timeline&theme=dark&legend=bottom-right" />
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/image?repos=TiiJeiJ8/constella&type=timeline&legend=bottom-right" />
    <img alt="Constella Star History" src="https://api.star-history.com/image?repos=TiiJeiJ8/constella&type=timeline&legend=bottom-right" />
  </picture>
</a>
