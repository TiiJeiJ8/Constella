# 测试与开发脚本

本目录保存需要长期维护的回归与开发工具。生成的运行数据、构建和证据写入被 Git 忽略的 `.cache/`，不会因为脚本位于项目内而进入应用安装包。

## 测试结束后保留什么

应用回归、独立浏览器测试、启动采样、录制和解包验证默认在脚本退出时清理本次新建的运行环境。结果 JSON、诊断日志、截图、来源记录和录制媒体仍在原证据目录。复用构建请先用 `review:build`，或在生成构建的命令中设置 `CONSTELLA_KEEP_TEST_RUNTIME=1`；普通回归的 context 默认只用于溯源。运行 `npm run test:cache-lifecycle` 检查成功、失败、并发和路径保护。详见[生命周期约定](test-support/README.md#恢复与清理)。

## 快速运行回归

在 `web` 目录运行。先安装 web/server 各自声明的开发依赖，使用各仓 `package.json` 支持的 Node 版本。完整前端检查使用 `npm run build`，后端在 server 运行 `npm run build` 和 `npm test -- --runInBand`。

| 入口 | 验证内容 |
| --- | --- |
| `npm run test:ai` | 取材、协议、身份、供应商、草稿、采纳一致性与后台任务的公共模块回归 |
| `npm run test:ai-adoption` | 两套 Electron/profile、真实隔离后端和本地 HTTP/SSE 的正式采纳、来源、撤销、权限、快照及原插件共存 |
| `npm run test:ai-client-web` / `npm run test:ai-client-desktop` | 正式设置与生成入口、模型和预览、停止、分端凭据与身份隔离 |
| `npm run test:editor-replace-all` | 完整 Electron 中的 Markdown 单次替换再全部替换 |
| `npm run test:hyperlink-save` | 超链接空值/非法反馈、规范化保存及独立 Yjs 观察端最终收敛 |
| `npm run test:dual-client-canvas` | 两个独立 Electron/profile、真实隔离后端的 Canvas/Graph 双向创建同步 |
| `npm run test:pdf-output` | PDF 生命周期合同 |
| `npm run test:pdf-output:integration` | 实际编辑器与生产 renderer PDF 行为 |
| `npm run test:pdf-output:electron` | Electron PDF handler 与文件产物 |
| `npm run test:markdown-io` | Markdown 导入、导出及相关安全/格式场景 |
| `npm run test:markdown-feedback` | 实际 Muya 的空行往返、TXT、链接、图片源编辑和文件拖入；独立 Electron/CDP fixture |
| `npm run test:window-chrome` | 启动和正式页面共用窗口按钮、动画隔离、状态与中英文标签；Electron/CDP fixture，IPC 受控 |
| `npm run test:dock-workspace` | Dock 退出图标渲染、房间子页过渡，以及延迟加载设置页的首开、Esc 关闭与回焦；真实隔离 Electron，CDP 控制 |
| `npm run test:canvas-clipboard` | 生产右键粘贴坐标、多节点与边、本地化提示和三种边选中描边；剪贴板端口受控 |
| `npm run test:assets-file-drop` | 实际资源面板拖入事件、权限／忙碌拦截及共用上传流程；XHR 受控，无 GUI |
| `npm run test:manual-feedback-app` | 完整隔离应用的窗口按钮、右键复制／鼠标位置粘贴、提示、选中边、真实后端资源上传、Markdown 拖图与协作内容重开；CDP、受控剪贴板与合成 File 拖入 |
| `npm run styles:check` | 项目样式检查 |

五个完整应用回归（`editor-replace-all`、`hyperlink-save`、`dual-client-canvas`、`manual-feedback-app`、`dock-workspace`）不需要 docs 仓库。它们创建自己的隔离构建，执行结果位于 `.cache/regressions/<test-name>/<batchId>/runs/<runId>/`。PowerShell 的 `npm` 包装脚本可能吞掉 `--context`，复用已构建且来源一致的上下文时可在 `web` 直接执行 `node scripts/validate-manual-feedback-app.cjs "--context=$context"`，其中 `$context` 为已有构建的 `context.json` 绝对路径。回归输出仍写入新的 regressions 目录，不写审阅材料。成功结果包含 `sourceGuard`，场景内的 `source-guard.json` 记录退出时来源；不能把 CDP 输入或隐藏辅助窗口当作原生输入或性能验收。

## 工具分工

- [test-support](test-support/README.md)：共享运行上下文、真实应用控制、源码来源与隔离数据生命周期。
- [interaction-review](interaction-review/README.md)：本次版本的交互录制、媒体、资料组装、离线审阅和校验流程。
- 其余现有 `validate-*` 和业务脚本保留原入口；完整命令以 [package.json](../package.json) 为准。

项目没有新引入测试框架。版本录制流程不是长期回归的依赖；报告和媒体是证据，不能以文件存在代替行为断言。

四项定向手测反馈回归默认写入 `.cache/regressions/<name>/` 的新运行目录，也可用 `-- --out=.cache/regressions/<name>/<new-run>` 明确指定输出。完整应用回归沿用共享 context，可传 `-- --context=<absolute-context.json>` 复用明确构建。请保留失败与成功的独立目录；输出中的 scope 说明受控依赖和实际执行范围。它们不能替代资源管理器原生拖放、系统剪贴板或 Windows 控件命中手测。本批结果与针对性重测入口见[手测反馈结果](../../docs/development/v150-manual-feedback-results.md)。
