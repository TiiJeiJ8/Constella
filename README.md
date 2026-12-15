<div align="center">

<img src="public/icon/favicon.png" alt="Constella Logo" width="100" height="100" />

# Constella

**面向结构化知识与团队共创的实时协作画布和 Graph 图谱**

Vue 3 · TypeScript · Vite · Electron · Yjs

[![GitHub Stars](https://img.shields.io/github/stars/TiiJeiJ8/constella?style=flat-square&logo=github)](https://github.com/TiiJeiJ8/constella/stargazers)
[![GitHub Forks](https://img.shields.io/github/forks/TiiJeiJ8/constella?style=flat-square&logo=github)](https://github.com/TiiJeiJ8/constella/forks)
[![GitHub Downloads](https://img.shields.io/github/downloads/TiiJeiJ8/constella/total?style=flat-square&logo=github)](https://github.com/TiiJeiJ8/constella/releases)
[![GitHub Issues](https://img.shields.io/github/issues/TiiJeiJ8/constella?style=flat-square&logo=github)](https://github.com/TiiJeiJ8/constella/issues)
[![License](https://img.shields.io/github/license/TiiJeiJ8/constella?style=flat-square)](./LICENSE)

[下载桌面版](https://github.com/TiiJeiJ8/Constella/releases) · [核心功能](#核心功能) · [快速开始](#快速开始) · [界面展示](#界面展示) · [插件生态](#插件生态) · [参与贡献](#参与贡献)

[后端工程](https://github.com/TiiJeiJ8/Constella_CORE) · [问题反馈](https://github.com/TiiJeiJ8/constella/issues) · [EN README](README-en.md)

![Constella 画布演示](IMG/canvas_demo.jpg)
![在 Graph 中浏览同一房间的节点关系](IMG/graph_demo.jpg)

</div>

## 项目介绍

Constella 是一款开源实时协作知识画布。你可以在 Canvas 中摆放笔记、文档和图片，用连线表达它们的关系，再切换到 Graph 探索关联。两种视图共用同一份房间内容，每个人都可以按自己的方式浏览。

> [!IMPORTANT]
> 本仓库是 Constella 的前端工程（Web + Electron），后端请使用 [Constella_CORE](https://github.com/TiiJeiJ8/Constella_CORE)。
>
> 当前项目仍在持续迭代，欢迎通过 Issue 和 PR 参与改进。

## 下载与安装

从 [GitHub Releases](https://github.com/TiiJeiJ8/Constella/releases) 下载 Windows x64 安装版（`-setup.exe`）或免安装版（解压 ZIP 后运行 `Constella.exe`）。两者都带有本地服务，无需另装 Node.js。也可通过浏览器连接自建的 Web 站点。

如果该版本提供 `SHA256SUMS`，可以在下载目录打开 PowerShell，运行 `Get-FileHash .\下载的文件名 -Algorithm SHA256`（替换为实际文件名），与同一发行页中对应文件的校验值比对。校验值用于检查文件完整性，不等同于代码签名。

以下功能和构建说明对应本分支，已发布版本的功能请以对应发行说明为准。

## 核心功能

| 功能              | 说明                                                       |
| ----------------- | ---------------------------------------------------------- |
| 无限画布          | 组织节点，用直线、曲线或圆角折线连接内容，连线尽量绕开节点 |
| Graph 图谱        | 搜索节点、高亮关系、调整本机布局，不改变其他人的视图 |
| 悬浮预览          | 在低缩放画布或任意缩放的图谱中悬停阅读节点摘要 |
| 实时协作          | 基于 Yjs 同步编辑；画布显示同视图成员的光标，图谱标记对方悬停的节点 |
| 文档与资源        | 导入和编辑文本与 Markdown、拖入图片、导出 PDF |
| 历史与恢复        | 创建与恢复房间快照，断线重连后同步协作内容 |
| 插件化节点        | 支持 Text、Markdown、Image、Hyperlink 等节点及节点插件导入 |
| 房间权限          | 区分成员角色，明确协作边界                                 |
| 国际化与主题      | 支持中英文切换、亮色与暗色主题                             |
| 数据持久化        | localStorage / IndexedDB；桌面内嵌后端使用 SQLite / LevelDB |

## 快速开始

### 环境准备

- 从源码开发推荐 Node.js **22.20.0** 和 npm
- 后端服务：[Constella_CORE](https://github.com/TiiJeiJ8/Constella_CORE)

### 获取源码

```bash
git clone https://github.com/TiiJeiJ8/Constella.git web
git clone https://github.com/TiiJeiJ8/Constella_CORE.git server
```

将两个仓库放在同一父目录。按后端 README 准备服务，再启动前端：

```bash
cd web
npm ci
npm run dev
```

开发服务器默认使用 5173 端口；若端口被占用或被 Windows 保留，会自动选择可用端口，请以终端输出的网址为准。

首次启动后，在首页输入后端地址，或在桌面端选择发现的局域网服务。

### 常用命令

| 用途                                          | 命令                     | 产物目录   |
| --------------------------------------------- | ------------------------ | ---------- |
| 启动 Web 开发环境                             | `npm run dev`            | —          |
| 启动 Electron 开发模式                        | `npm run dev:electron`   | —          |
| 构建 Web 产物                                 | `npm run build`          | `dist/`    |
| 构建 Electron 客户端（utilityProcess） | `npm run build:electron` | `release/release-<版本>/` |

## 构建与部署

### 构建桌面发行版

**1. 发布新版本时更新版本号（本地复现构建可跳过）**

将 `1.x.x` 替换为目标版本号：

```bash
npm run version:bump -- 1.x.x
```

该命令会同步更新 `web/package.json` 与 `web/package-lock.json`，并尝试同步 `../server/package.json` 与 `../server/package-lock.json`。如果找不到 `server` 目录或后端版本文件，会自动跳过后端同步，不影响前端版本更新。

该命令还会更新示例插件及插件文档中的兼容范围，不会更新 README、Compose 镜像标签或发行说明。

**2. 选择构建方式**

| 构建方式                  | 命令                               |
| ------------------------- | ---------------------------------- |
| 同时生成 installer 和 zip | `npm run build:electron:release`   |
| 兼容入口（同样构建并校验双包） | `npm run build:electron:installer` 或 `npm run build:electron:zip` |
| 备用独立 Node 构建 | `npm run build:electron:node` |

Windows x64 构建需相邻的 `../server` 仓库、两边锁定的依赖、Node 22.20 或兼容新版、Python、MSVC x64 和 Windows SDK。默认使用 Electron 45.7.0 的 utilityProcess，SQLite 按 Electron ABI 从源码重编。首次构建还需下载 Electron 和 headers。开发环境与独立服务仍使用系统 Node。

安装器可选择安装目录、桌面和开始菜单快捷方式。后端在独立进程中运行，数据位于应用用户数据目录的 `backend/`，不随安装路径改变。

通过原生能力、ASAR、安装器和 ZIP 公共载荷检查后，`release/release-<版本>/` 输出双包、`SHA256SUMS` 和 `manifest.json`。备用包位于 `release/node-<版本>/`，使用相同安装身份，不与默认版并装，不在运行时自动回退。向官方 Releases 上传默认双包及同目录校验清单，勿混用两个目录的同名文件。

`npm run test:product-packages` 复核默认制品。两套构建完成后，在无现有 Constella 安装、快捷方式或运行进程的隔离 Windows 测试账户执行 `npm run test:electron:release`。`npm run test:electron:history -- 1.4.3 [旧安装器路径]` 使用真实历史包测试原地升级，省略路径时从官方 Releases 下载；同样支持 `1.4.4`。这些验收会实际安装、启动、卸载应用，业务数据使用临时 profile。

### Web 部署

运行 `npm run build` 后，可将 `dist/` 中的前端产物作为静态站点部署至 Nginx、Caddy 或其他静态托管平台。

后端服务的部署方式请参考 [Constella_CORE](https://github.com/TiiJeiJ8/Constella_CORE)。

### 协作地址配置

默认根据首页输入的后端地址自动推导 WebSocket 地址。如需手动指定，可在 `.env.development` 中配置：

```dotenv
VITE_WS_URL=localhost:3000
```

### 后端 JWT 密钥配置

| 使用场景                    | 配置方式                                                                                                                       |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| 打包分发版（Electron 应用） | 无需手动配置；首次启动时，后端自动生成随机密钥并保存到本地配置目录                                                             |
| 自建部署                    | 通过 `JWT_SECRET` 环境变量或配置文件指定密钥，详见[后端文档](https://github.com/TiiJeiJ8/Constella_CORE/blob/master/README.md) |

## 插件生态

Constella 同时支持内置节点插件与可安装运行时插件。

### 插件类型

| 类型         | 说明                                                    |
| ------------ | ------------------------------------------------------- |
| 内置正式插件 | 位于 `src/plugins/`，属于应用本身，随版本一起发布       |
| 用户安装插件 | 推荐使用 `.constella-plugin` 安装包，也兼容 `.zip` 格式 |
| 开发调试插件 | 开启 `Developer Mode` 后，可通过开发插件文件夹入口导入  |

建议按以上三类分别管理插件，保持目录职责清晰。

### 安装与持久化

- `manifest.json` 是插件目录的入口文件，不应作为独立安装包直接分发。
- 已安装插件会持久化到 Electron 用户数据目录，重启桌面应用后仍然存在：

  ```text
  app.getPath('userData')/plugins/installed
  ```

- 关闭 `Developer Mode` 后，开发插件入口会隐藏，开发插件也会停止在运行时加载；已有记录会保留，便于后续重用。

### 开发文档

- [插件安装包格式](docs/PLUGIN_PACKAGE_FORMAT.md)
- [插件开发架构 4.0](docs/PLUGIN_DEVELOPMENT_ARCHITECTURE_4.0.md)

## 界面展示

展开下方条目查看对应界面。

<details>
<summary><strong>主题切换 · 深色与浅色模式</strong></summary>

### 深色模式

![Constella 深色模式](IMG/dark_theme.jpg)

### 浅色模式

![Constella 浅色模式](IMG/light_theme.jpg)

</details>

<details>
<summary><strong>房间管理 · 房间页与创建房间</strong></summary>

### 房间页

![Constella 房间页](IMG/roompage.jpg)

### 创建房间

![Constella 创建房间](IMG/createroom.jpg)

</details>

<details>
<summary><strong>画布编辑 · 编辑器演示</strong></summary>

![Constella 编辑器演示](IMG/editorwindow.jpg)

</details>

<details>
<summary><strong>插件管理 · 插件面板与设置</strong></summary>

### 插件面板

![Constella 插件面板](IMG/plugin_panel.jpg)

### 插件设置

![Constella 插件设置面板](IMG/plugin_panel_setting_panel.jpg)

</details>

## 项目结构

```text
src/
├─ components/      # 通用 UI 组件
├─ plugins/         # 节点插件
├─ composables/     # 组合式逻辑
├─ services/        # API 与协作服务
├─ locales/         # 国际化资源
├─ views/           # 页面视图
└─ assets/          # 静态资源

electron/           # Electron 主进程与 preload
public/             # 公共资源
docs/               # 使用与开发文档
```

## 参与贡献

欢迎通过以下方式参与 Constella：

- **反馈问题**：提交 Issue，报告问题或提出建议。
- **改进项目**：提交 PR，完善功能、文档或测试。
- **支持项目**：通过 Star / Fork 支持项目长期迭代。

<a href="https://github.com/TiiJeiJ8/constella/graphs/contributors" target="_blank" rel="noopener">
  <img
    src="https://contrib.rocks/image?repo=TiiJeiJ8/constella&max=100&anon=1&v=2&columns=10"
    alt="Constella 项目贡献者"
    width="650"
    loading="lazy"
  />
</a>

## 免责声明

本项目处于持续开发阶段，部分功能和接口可能发生调整。请在生产环境使用前完成充分测试与风险评估。

## 开源许可

本项目采用 [MIT License](./LICENSE)。

### 第三方开源组件

Constella 的 Markdown 节点编辑器使用了基于 MarkText / Muya 的内部 fork。相关源码位于 `web/vendor/muya`，其原始 MIT License、NOTICE 与上游说明已保留在该目录中。

## Star History

<a href="https://www.star-history.com/?repos=TiiJeiJ8%2Fconstella&type=timeline&legend=bottom-right">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/image?repos=TiiJeiJ8/constella&type=timeline&theme=dark&legend=bottom-right" />
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/image?repos=TiiJeiJ8/constella&type=timeline&legend=bottom-right" />
    <img alt="Constella Star History" src="https://api.star-history.com/image?repos=TiiJeiJ8/constella&type=timeline&legend=bottom-right" />
  </picture>
</a>
