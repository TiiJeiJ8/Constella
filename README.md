<div align="center">

<picture>
  <source media="(max-width: 600px)" srcset="IMG/cetus-mobile.jpg" />
  <img width="100%" src="IMG/cetus.jpg" alt="Constella 画布和图谱界面" />
</picture>

**面向结构化知识与团队共创的实时协作画布和 Graph 图谱**

Vue 3 · TypeScript · Vite · Electron · Yjs

[![Downloads](https://img.shields.io/github/downloads/TiiJeiJ8/Constella/total?style=flat&label=downloads&labelColor=293351&color=637ed9)](https://github.com/TiiJeiJ8/Constella/releases)
[![Stars](https://img.shields.io/github/stars/TiiJeiJ8/Constella?style=flat&label=stars&labelColor=293351&color=9075ce)](https://github.com/TiiJeiJ8/Constella/stargazers)
[![GitHub Forks](https://img.shields.io/github/forks/TiiJeiJ8/constella?style=flat&label=stars&labelColor=293351&color=9075ce)](https://github.com/TiiJeiJ8/constella/forks)
[![License](https://img.shields.io/github/license/TiiJeiJ8/Constella?style=flat&label=license&labelColor=293351&color=368e93)](./LICENSE)

[English](README-en.md) · [下载桌面版](https://github.com/TiiJeiJ8/Constella/releases) · [用户指南](docs/USER_GUIDE.md) · [核心功能](#核心功能) · [界面展示](#界面展示) · [快速开始](#快速开始)


</div>

## 项目介绍

Constella 是一款开源实时协作知识画布。你可以在 Canvas 中摆放笔记、文档和图片，用连线表达它们的关系，再切换到 Graph 探索关联。两种视图共用同一份房间内容，每个人都可以按自己的方式浏览。

本仓库包含 Web 客户端与 Electron 桌面端。后端工程见 [Constella_CORE](https://github.com/TiiJeiJ8/Constella_CORE)。

## 下载与安装

1. 从 [GitHub Releases](https://github.com/TiiJeiJ8/Constella/releases) 下载 Windows x64 安装包（`-setup.exe`），或解压 ZIP 并运行 `Constella.exe`。两者都自带本地服务。
2. 在首页选择本机服务，或输入团队的服务地址。首次使用该服务时先注册，再登录。
3. 创建房间或加入同伴的房间。按 <kbd>N</kbd> 新建节点，按 <kbd>E</kbd> 连接两个节点。也可以通过浏览器打开团队部署的 Web 站点。

<details>
<summary><strong>核对下载文件的 SHA-256</strong></summary>

把 `SHA256SUMS` 和安装包或 ZIP 下载到同一目录。在该目录打开 PowerShell，替换下面的文件名，核对输出和同批清单中对应文件的哈希值。清单用于检查文件完整性。

```powershell
Get-FileHash -LiteralPath .\Constella_1.5.0_x64.zip -Algorithm SHA256
```

</details>

## 核心功能

| 功能 | 说明 |
| --- | --- |
| 无限画布 | 排列节点，用直线、曲线或圆角折线连接节点并添加关系标签 |
| Graph 图谱 | 搜索节点、高亮关联、调整本机布局 |
| 悬浮预览 | 在低缩放的画布或任意缩放的图谱中悬停查看节点摘要 |
| 实时协作 | 基于 Yjs 同步编辑，支持房间聊天、协作者光标和图谱节点标记 |
| 文档与资源 | 导入和编辑文本与 Markdown，拖入图片，导出 PDF |
| [智能助手](#智能助手) | 引用节点或选中文本，审阅回答并创建节点或子节点 |
| 历史与恢复 | 创建和恢复房间快照，离线编辑已缓存的房间，重连后同步 |
| 插件化节点 | 内置 Text、Markdown、Image、Hyperlink 等节点，支持导入节点插件 |
| 房间权限 | 按成员角色管理编辑和查看权限 |
| 国际化与主题 | 支持中英文切换、浅色与深色主题 |
| 数据持久化 | 客户端使用 localStorage 和 IndexedDB，桌面内嵌服务使用 SQLite 和 LevelDB |

## 智能助手

在画布中选中节点，或在编辑器中选中文字后打开智能助手。回答草稿只保留在当前客户端的内存中。确认创建节点或子节点后，房间成员可以查看内容和引用来源。

[![引用画布节点、审阅回答并选择父节点](IMG/ai-workflow.jpg)](IMG/ai_assistant.jpg)

*演示使用本地模拟服务生成回复。* [查看完整界面](IMG/ai_assistant.jpg) · [配置 AI 供应商](docs/USER_GUIDE.md#ai)

使用智能助手时，将客户端和服务端升级到 1.5.0，在「设置 → AI 供应商」填入自己的连接和 API Key，启用文字模型并点星标。客户端把指令、引用的文字和关系、同一对话的前文直发给所选供应商。测试和日常生成都可能计费。可在同一页关闭助手，停止生成并隐藏入口。

## 界面展示

<p align="center">
  <a href="IMG/canvas_preview.jpg"><img width="49%" alt="画布缩小后的节点悬浮预览" src="IMG/canvas_preview.jpg" /></a>
  <a href="IMG/graph_preview.jpg"><img width="49%" alt="图谱中的节点预览和关联高亮" src="IMG/graph_preview.jpg" /></a>
</p>

<details>
<summary><strong>Markdown 编辑器 · 大纲、表格与列表</strong></summary>

![Markdown 编辑器与文档大纲](IMG/editorwindow.jpg)

</details>

<details>
<summary><strong>首页 · 浅色与深色主题</strong></summary>

<p align="center">
  <a href="IMG/light_theme.jpg"><img width="49%" alt="浅色首页" src="IMG/light_theme.jpg" /></a>
  <a href="IMG/dark_theme.jpg"><img width="49%" alt="深色首页" src="IMG/dark_theme.jpg" /></a>
</p>

</details>

<details>
<summary><strong>协作 · 登录、加入与创建房间</strong></summary>

<a href="IMG/roompage.jpg"><img width="100%" alt="房间列表" src="IMG/roompage.jpg" /></a>

<p align="center">
  <a href="IMG/login.jpg"><img width="49%" alt="登录" src="IMG/login.jpg" /></a>
  <a href="IMG/createroom.jpg"><img width="49%" alt="创建房间" src="IMG/createroom.jpg" /></a>
</p>

</details>

<details>
<summary><strong>智能助手 · 启用模型与设为默认</strong></summary>

![本地演示模型设置](IMG/ai_providers.jpg)

</details>

<details>
<summary><strong>插件 · 房间面板与设置</strong></summary>

<p align="center">
  <a href="IMG/plugin_panel.jpg"><img width="49%" alt="房间插件面板" src="IMG/plugin_panel.jpg" /></a>
  <a href="IMG/plugin_panel_setting_panel.jpg"><img width="49%" alt="插件设置" src="IMG/plugin_panel_setting_panel.jpg" /></a>
</p>

</details>

## 快速开始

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

<details>
<summary><strong>Windows 桌面版 · 版本同步、打包与验收</strong></summary>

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

</details>

<details>
<summary><strong>Web 部署 · 静态资源、协作地址与服务密钥</strong></summary>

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
| 打包分发版（Electron 应用） | 无需手动配置；Windows 桌面端通过系统凭据服务加密保存 `jwt-key-v1.json`，旧版 `config.local.yaml` 中的明文密钥会在升级后自动迁移并清除 |
| 自建部署                    | 生产环境通过 `JWT_SECRET_FILE`（支持 Docker Secret）或 `JWT_SECRET` 提供至少 32 位密钥，详见[后端文档](https://github.com/TiiJeiJ8/Constella_CORE/blob/master/README.md) |

</details>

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

## 项目结构

<details>
<summary><strong>展开目录结构</strong></summary>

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

</details>

## 参与贡献

遇到问题或有新想法，欢迎[提交 Issue](https://github.com/TiiJeiJ8/Constella/issues)。也欢迎通过 Pull Request 改进代码、测试和文档。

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
