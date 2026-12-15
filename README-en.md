<div align="center">

<img src="public/icon/favicon.png" alt="Constella Logo" width="100" height="100" />

# Constella

**A real-time collaborative canvas and Graph workspace for structured knowledge and team thinking**

Vue 3 · TypeScript · Vite · Electron · Yjs

[![GitHub Stars](https://img.shields.io/github/stars/TiiJeiJ8/constella?style=flat-square&logo=github)](https://github.com/TiiJeiJ8/constella/stargazers)
[![GitHub Forks](https://img.shields.io/github/forks/TiiJeiJ8/constella?style=flat-square&logo=github)](https://github.com/TiiJeiJ8/constella/forks)
[![GitHub Downloads](https://img.shields.io/github/downloads/TiiJeiJ8/constella/total?style=flat-square&logo=github)](https://github.com/TiiJeiJ8/constella/releases)
[![GitHub Issues](https://img.shields.io/github/issues/TiiJeiJ8/constella?style=flat-square&logo=github)](https://github.com/TiiJeiJ8/constella/issues)
[![License](https://img.shields.io/github/license/TiiJeiJ8/constella?style=flat-square)](./LICENSE)

[Download Desktop](https://github.com/TiiJeiJ8/Constella/releases) · [Core Features](#core-features) · [Quick Start](#quick-start) · [Screenshots](#screenshots) · [Plugin Ecosystem](#plugin-ecosystem) · [Contributing](#contributing)

[Backend Repository](https://github.com/TiiJeiJ8/Constella_CORE) · [Report an Issue](https://github.com/TiiJeiJ8/constella/issues) · [CN README](README.md)

![Constella canvas demo](IMG/canvas_demo.jpg)
![Explore relationships in the same room in Graph](IMG/graph_demo.jpg)

</div>

## Overview

Constella is an open-source workspace for real-time collaboration. Arrange notes, documents and images on the Canvas, connect related ideas, then switch to Graph to explore those connections. Both views share the same room content, so everyone can explore it in their own way.

> [!IMPORTANT]
> This repository contains the Constella frontend (Web + Electron). For the backend, use [Constella_CORE](https://github.com/TiiJeiJ8/Constella_CORE).
>
> The project is actively evolving. Contributions through Issues and PRs are welcome.

## Download and Installation

Choose the Windows x64 installer (`-setup.exe`) or extract the ZIP and run `Constella.exe` from [GitHub Releases](https://github.com/TiiJeiJ8/Constella/releases). Both include a local backend. No separate Node.js installation is needed. You can also access a self-hosted web deployment from your browser.

If the release includes `SHA256SUMS`, open PowerShell in the download directory and run `Get-FileHash .\filename -Algorithm SHA256` with the actual filename. Compare the hash with the matching entry from the same release. Checksums verify file integrity; they are not code signatures.

The features and build instructions below describe this branch. See the release notes for features available in a particular download.

## Core Features

| Feature                 | Description                                                                                           |
| ----------------------- | ----------------------------------------------------------------------------------------------------- |
| Infinite Canvas         | Connect nodes with straight lines, curves or rounded orthogonal paths that try to avoid other nodes   |
| Graph                   | Search nodes, highlight relationships and adjust the local layout without changing anyone else's view |
| Hover previews          | Read node summaries at low zoom in Canvas or at any zoom in Graph                                     |
| Real-time collaboration | Edit together with Yjs. See other Canvas users' cursors or the nodes other Graph users hover over     |
| Documents and assets    | Import and edit text and Markdown, drop in images and export PDFs                                     |
| History and recovery    | Create and restore room snapshots and sync edits after reconnecting                                   |
| Plugin-based nodes      | Text, Markdown, Image, Hyperlink, and more, with support for importing node plugins                   |
| Room permissions        | Defined member roles and collaboration boundaries                                                     |
| Languages and themes    | Chinese and English, with light and dark themes                                                       |
| Data persistence        | localStorage / IndexedDB; desktop backend uses SQLite / LevelDB                                       |

## Quick Start

### Prerequisites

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

- [Plugin Package Format](docs/PLUGIN_PACKAGE_FORMAT.md)
- [Plugin Development Architecture 4.0](docs/PLUGIN_DEVELOPMENT_ARCHITECTURE_4.0.md)

## Screenshots

Expand an item below to view the corresponding interface.

<details>
<summary><strong>Themes · Dark and Light Modes</strong></summary>

### Dark Mode

![Constella dark mode](IMG/dark_theme.jpg)

### Light Mode

![Constella light mode](IMG/light_theme.jpg)

</details>

<details>
<summary><strong>Room Management · Room Page and Room Creation</strong></summary>

### Room Page

![Constella room page](IMG/roompage.jpg)

### Create a Room

![Constella room creation](IMG/createroom.jpg)

</details>

<details>
<summary><strong>Canvas Editing · Editor Demo</strong></summary>

![Constella editor demo](IMG/editorwindow.jpg)

</details>

<details>
<summary><strong>Plugin Management · Plugin Panel and Settings</strong></summary>

### Plugin Panel

![Constella plugin panel](IMG/plugin_panel.jpg)

### Plugin Settings

![Constella plugin settings panel](IMG/plugin_panel_setting_panel.jpg)

</details>

## Project Structure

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

## Contributing

You can contribute to Constella in the following ways:

- **Share feedback:** Open an Issue to report a bug, start a discussion, or propose an improvement.
- **Improve the project:** Submit a PR for features, fixes, documentation, or tests.
- **Support development:** Star or Fork the project to support its continued development.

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
