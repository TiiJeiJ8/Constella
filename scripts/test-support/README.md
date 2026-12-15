# 共享测试工具

此目录供长期回归及版本录制共用，不加载审阅目录，不在 import 时启动应用。

## Learn：运行上下文与来源

**运行上下文**是一个 `schemaVersion: 1` 的 JSON，保存 batch/build/run 身份及绝对路径。batch 上下文描述本次工作，child run 上下文描述一次独立执行。路径由 [run-context.cjs](run-context.cjs) 统一生成。

长期回归仍按 `.cache/regressions/<test-name>/` 隔离；下层 batch、run、scene 使用短随机标识，避免 Windows Chromium profile/IndexedDB 路径过长。上下文保留 testName、runLabel 和 createdAt，场景的 scene.json 保留完整 label 和时间；不需要从目录名还原这些信息。现有长路径失败现场保持原样，新运行自动使用短目录。

**构建来源**是产品源码、HTML/public、配置和 manifest 的 SHA-256 清单。工具源码另列 `tools`；工具整理不会让产品构建判为过时。运行前验证产品来源与所选构建匹配；每个场景另存 source-at-run.json 和 tools-at-run.json，结束时记录前后差异。来源核验位于 [source-manifest.cjs](source-manifest.cjs)。

**应用控制**使用真实 Electron main/preload、HTTP 生产 renderer 与隔离 SQLite/LevelDB 后端。合成身份、附件和 profile 仅写入当前 run。CDP 控制界面不构成 Windows 原生输入。

## Reference

| 导出 | 使用方式 |
| --- | --- |
| `createContext(options)` | 建立新批次及不可覆盖的 context.json；kind=review 或 regression |
| `loadContext({requireExplicit})` | 读取 `--context=<absolute-file>` 或 `CONSTELLA_REVIEW_CONTEXT`；显式模式缺失即失败 |
| `createRunContext(parent,{label})` | 在同批次下建立唯一 child run，独立 delivery/verification |
| `regressionContext(testName)` | 总是创建独立 regressions 输出；显式上下文只用于复用构建 |
| `createHarness(context)` | 返回 launch、真实应用控制和具体路径；长期回归使用此入口 |
| `launch(label,options)` | 验证 build 来源后启动隔离应用；返回的 app.close() 定向结束当前进程树并写来源证据 |
| `app.sourceGuard()` | 返回起止来源、changed、buildId 和 runId；成功回归需断言 changed 为空 |
| `captureSources()` | 读取本次产品和工具来源；不会写文件或启动应用 |
| `verifyBuild(context)` | 拒绝未通过的构建或与当前产品源码不符的构建 |

`app-harness.cjs` 还导出 CDP、connect、until、sleep、port、write、json、seedNodes 和 stop，供需要控制具体环节的工具使用。帮助函数无默认批次副作用；不要让新调用者依赖版本审阅文件。

## 验证输出隔离

运行 `node scripts/test-support/validate-context.cjs`。该命令不启动 GUI，验证同组重复执行不覆盖、不同 run 分离、越界输出拒绝、独立回归输出，以及入口/public 来源变更会使 guard 失败；还为三个长期回归验证 peer profile 短于180字符，实际创建/读回短于240字符的代表性 Network 和 IndexedDB 文件，生成自己的缓存证据。该路径检查不替代真实 Electron 同步回归。

## 恢复与清理

[test-runtime.cjs](test-runtime.cjs) 按**当前 Node 命令**管理资源，不按时间、目录名或通配符扫描历史数据。新测试用 `temporaryDirectory('profile')` 等在 `.cache/test-runtime/` 分配随机目录；确需固定相对路径时用 `createRunDirectory(absolutePath)`，其父目录必须已存在、在本项目 `.cache` 内且没有重定向，目标必须尚不存在。证据写到这些目录之外。`launchEdge` 使用单独 profile。用 `spawnTestProcess` 启动的子进程仍应在 `finally` 里 `stop`，退出钩子只作兜底。

| 资源 | 生命周期 |
| --- | --- |
| 测试 Electron/Edge profile、隔离数据库、Vite 预编译、一次性前端构建、安装器与 ZIP 解包副本 | 同一次命令内允许多次重启或冷暖配对，正常完成、断言失败或显式 `process.exit` 时回收 |
| 完整应用回归自建的 `builds/<id>/runtime` | 命令结束回收；只解除内部依赖链接，不递归进入链接目标 |
| 分阶段 `review:build` 的构建、显式 `--context` 复用构建和 `--profile` 指定的目录 | 由提供方管理；不自动删除，不自动选择 latest |
| 结果、错误日志、来源和构建清单、截图、trace、录制帧、交付媒体、原包 | 保留。JSON 中的运行路径用于溯源，不表示目录仍存在 |

调试可在 PowerShell 用 `$env:CONSTELLA_KEEP_TEST_RUNTIME='1'` 后执行单次命令，结束后用 `Remove-Item Env:CONSTELLA_KEEP_TEST_RUNTIME` 取消。脚本会打印保留路径；保留模式不保留运行中的进程。不希望保留时不要设置。清理时若发现目录身份改变或持续占用会输出 `cleanup failed` 并以非零状态退出，不覆盖原失败码。断电、进程被强制终止等可能跳过退出钩子；核对所有权和占用后再单独处理，其他测试不会替它清理。运行 `npm run test:cache-lifecycle` 验证。
