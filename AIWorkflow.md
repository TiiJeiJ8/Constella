# Constella 客户端 AI 开发工作流

这份指南供在 Constella 中改代码、排查问题和维护文档的 AI 助手使用。当前仓库是 `web`，包含 Vue 3 + TypeScript 客户端、Electron 桌面端和回归脚本。下文路径和命令均以本仓库根目录为起点。

## 接手任务

1. **明确验收场景。** 用一句话写清运行端、操作、预期结果。修复问题时先用原入口复现，记录实际结果。协作问题还要写明两端身份、房间权限和连接状态。
2. **确认工作树。** 运行 `git status --short`，阅读目标文件已有差异。完整工作区中的 `web`、`../server`、`../docs` 是独立仓库，分别检查涉及的仓库，保留用户已有改动。提交、推送、打标签和发布按用户授权执行。
3. **查阅上下文。** 在完整工作区先读 `../AGENTS.md`、`../knowledge-base/README.md` 和对应主题，再查 `../docs/logs_agent/` 的相关记录。按该目录的 `AGENTS.md` 为每项开发、测试、维护或发布任务使用一个 `YYYY-MM-DD-简短任务名称.md`，续作追加到原文件。
4. **沿调用链定位。** 从用户操作找到组件、事件处理函数、实际写入点和已有回归。只有客户端仓库时，从 [README](./README.md)、[用户指南](./docs/USER_GUIDE.md)、[脚本清单](./package.json) 和下表开始。历史记录与当前行为有出入时，用源码和本轮复现结果核对。

## 选择运行方式

按 [README](./README.md) 推荐使用 Node.js 22.20.0 和 npm。首次检出在本仓库运行 `npm ci`。已有可用依赖时直接运行目标脚本，`npm run` 可列出全部入口。

| 需要验证的场景 | 启动方式 | 如何确认 |
| --- | --- | --- |
| 浏览器页面 | `npm run dev` | Vite 监听所有网卡，默认尝试 5173。用浏览器打开终端实际输出的 URL。该命令也会启动 Electron。 |
| 桌面端和内嵌服务 | `npm run dev:electron` | 首次运行前在同级 `../server` 执行 `npm ci` 和 `npm run build`。首页确认本机服务就绪，再进入房间。 |
| 已有独立后端，或只调试界面 | `npm run dev:electron-no-backend` | 此命令设置 `SKIP_BACKEND=true`。可直接操作桌面窗口，也可打开 Vite 地址。联调时在首页填入目标服务地址。 |

[开发配置](./vite.config.ts) 为两个常规开发命令都注册了 Electron 启动钩子。开发模式下，[主进程](./electron/main.ts) 通过 [进程适配器](./electron/backendProcess.ts) 用系统 Node 加载 `../server/dist/server.js`。改动后端源码后，重新构建后端并重启桌面端。需要后端自动重载时，可在另一个终端进入 `../server` 运行 `npm run dev`，客户端选上表第三行。

## 从现象定位代码

| 现象或需求 | 优先阅读 | 修改时关注 |
| --- | --- | --- |
| 启动、恢复、导航、教程 | [启动层](./public/startup.js) → [Vue 入口](./src/main.ts) → [App.vue](./src/App.vue) | 从 `currentView`、`handleNavigate` 和异步视图加载追踪。分别检查首次启动、刷新和恢复房间。 |
| 服务发现、登录、房间列表 | [HomeView](./src/views/HomeView.vue)、[LoginView](./src/views/LoginView.vue)、[RoomWorkspaceView](./src/views/RoomWorkspaceView.vue) → [apiService](./src/services/api.ts) | 区分服务地址、健康检查、登录凭据与房间权限。接口变化对照 `../server/src/routes/`。 |
| 自由画布、选择、连线 | [CanvasView](./src/views/CanvasView.vue) → [CanvasStage](./src/components/canvas/CanvasStage.vue)、[NodeContentOverlay](./src/components/canvas/NodeContentOverlay.vue)、[EdgeRenderer](./src/components/canvas/EdgeRenderer.vue) | Konva 图形和 DOM 内容层共用视口。拖动、缩放后检查绘制位置、点击区域与裁剪。 |
| Graph 图谱 | [MindmapCanvas](./src/features/mindmap/MindmapCanvas.vue)、[力场布局](./src/features/mindmap/useForceMindmap.ts)、[关系规则](./src/features/mindmap/relationRules.ts) | 两种视图共享节点与关系。图谱布局在本地计算，切换回画布时核对原坐标。 |
| 文本、Markdown、导入导出 | [编辑器加载](./src/components/canvas/LazyNodeEditor.vue)、[文本编辑器](./src/components/canvas/TextNodeEditorModalNext.vue)、[Markdown 编辑器](./src/components/canvas/MarkdownNodeEditorModalNext.vue)、[导入导出](./src/composables/useCanvasImportExport.ts) | 分别检查编辑、保存、重开与只读渲染。PDF 打印从 [documentExport](./src/utils/documentExport.ts) 追踪。 |
| 插件、附件 | [插件注册](./src/plugins/register.ts)、[运行时](./src/plugins/runtime.ts)、[画布资源](./src/composables/useCanvasAssets.ts) | 区分内置插件和外部插件。涉及安装包时对照 [包格式](./docs/PLUGIN_PACKAGE_FORMAT.md)，验证旧节点加载和资源释放。 |
| 客户端 AI 助手 | [交互面板](./src/features/ai/AiWorkspacePane.vue) → [会话](./src/features/ai/workspace.ts) → [请求](./src/features/ai/request.ts) 或 [采纳](./src/features/ai/adoption.ts) | 生成期间保留草稿，用户采纳时再写入画布。检查取消、切房间和重复点击，确认写入目标和次数。 |
| 桌面窗口、原生能力、内嵌服务 | [preload](./electron/preload.ts) → [主进程](./electron/main.ts) → [服务生命周期](./electron/backendRuntime.ts) | 渲染层经 `window.electron` 使用桌面能力。扩展 IPC 时同步类型和主进程校验，并检查浏览器缺少该接口时的行为。 |

### 房间与协作的排查顺序

1. **进入房间。** [useCanvasRoom](./src/composables/useCanvasRoom.ts) 组织房间信息、权限和离线恢复。[useYjs](./src/composables/useYjs.ts) 管理 IndexedDB 持久化、房间 relay token 和 WebSocket 连接。遇到“能登录但不同步”，分别检查房间请求、连接状态与文档同步状态。服务端入口为 `../server/src/yjs/server.ts`。
2. **确定数据归属。** 节点、连线和聊天分别经 [useYjsNodes](./src/composables/useYjsNodes.ts)、[useYjsEdges](./src/composables/useYjsEdges.ts)、[useYjsChat](./src/composables/useYjsChat.ts) 更新共享文档。在线成员和光标走 [useAwareness](./src/composables/useAwareness.ts)。本机偏好和临时界面状态留在客户端。
3. **核对写入。** 复用现有权限判断、Yjs 事务和撤销机制。新增字段兼容旧文档中的缺省值。检查本地操作能否撤销、远端修改能否保留、断线重连后两端能否收敛。切换房间后确认旧监听和异步回调已失效。

## 修改与验证

沿用所在模块的结构和格式，优先扩展已有实现。界面文案跟随模块现有的国际化入口，通用文案同步 [中文](./src/locales/zh-CN.json) 和 [英文](./src/locales/en-US.json)。修复回归时，优先让已有用例复现问题，缺少覆盖时补最小用例。用同一场景对照修复前后结果。

按改动范围从下表选用脚本。每个脚本名加上 `npm run` 执行，例如 `npm run test:canvas-geometry`。

| 改动范围 | 脚本名 | 验收重点 |
| --- | --- | --- |
| 启动、登录、窗口 | `test:startup`、`test:startup-restore`、`test:entry-ui`、`test:window-chrome` | 冷启动、恢复目标、失败重试、桌面窗口操作 |
| 画布、连线、Graph | `test:canvas-geometry`、`test:edge-routing`、`test:edge-labels`、`test:mindmap` | 不同缩放下的几何、命中、关系和布局 |
| 多人协作与离线 | `test:yjs-document`、`test:yjs-collaboration`、`test:yjs-persistence`、`test:dual-client-canvas` | 文档恢复、并发编辑、撤销、真实双端同步 |
| 编辑器、文件、导出 | `test:editor-collaboration`、`test:markdown-io`、`test:assets-file-drop`、`test:pdf-output` | 协作光标、内容往返、文件拖入、打印窗口生命周期 |
| 插件 | `test:plugin-compatibility`、`test:plugin-isolation`、`test:plugin-desktop` | 兼容性、视图隔离和桌面加载 |
| AI 助手 | `test:ai`、`test:ai-workspace`、`test:ai-editor`、`test:ai-adoption` | 请求材料、会话切换、选段与采纳结果 |
| 内嵌服务 | `test:backend-runtime`、`test:jwt-secret` | 启停、失败重试、密钥存储 |

- **构建与样式。** 代码改动交付前运行 `npm run build`（`vue-tsc -b` 和 Vite 构建），样式改动加跑 `npm run styles:check`。纯文档改动核对链接、路径和脚本名。桌面发行任务另按 [构建说明](./README.md) 验证安装包和 ZIP。
- **运行环境。** 浏览器脚本可能依赖本机 Edge。阅读目标脚本和 [共享测试工具](./scripts/test-support/README.md) 确认依赖。`test:yjs-persistence` 需要同级服务端依赖，使用模拟的房间状态和 relay 响应。验证真实同步请运行 `test:dual-client-canvas` 或使用两个隔离客户端手测。
- **人工验证。** 从实际入口完成原操作。界面改动按影响范围检查双语、明暗主题、窄窗口和键盘操作，重要交互附截图或短录屏。测试使用隔离数据，日志与截图中排除令牌、密钥和真实用户内容。

### 示例：缩放后连线标签被裁切

1. 在自由画布分别输入中文长标签和多行标签，记录出现裁切的缩放比例。
2. 用 `rg -n 'labelPoint|labelLayout' src` 找到锚点和尺寸计算。若文字与背景一起偏移，检查 [路径几何](./src/utils/edgeRouting.ts) 的锚点。若锚点正确但文字超出背景，比较 `EdgeRenderer.vue` 中的文字测量和背景尺寸。
3. 运行 `npm run test:edge-labels`。检查 [回归脚本](./scripts/validate-edge-labels.cjs) 输出的 `evidence` 目录，核对中文与多行截图。若改了路径几何，再运行 `npm run test:edge-routing`，回到原画布拖动端点复测。

## 交接

逐仓库检查 `git diff --check`、`git diff` 和 `git status --short`，确认新增文件和改动范围。将以下内容补全到原任务日志，并在回复中概括结果。

- **结果**　用户现在能完成什么操作，改动落在哪些仓库和文件。
- **证据**　实际执行的命令、环境、结果和证据路径，遇到的问题及解决办法。
- **待验证项**　具体缺少哪个环境或场景、影响范围和复测步骤。把计划与已执行结果分开记录。
