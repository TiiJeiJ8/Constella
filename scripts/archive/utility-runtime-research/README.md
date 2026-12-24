# 独立 Node 替代实验

已归档的历史实验（原位于 `web/scripts/utility-runtime-research/`），仅用于 P5 研究记录，不再参与当前构建与验收。如需复跑，先在 `web` 完成后端构建与运行时准备，然后执行 `node scripts/archive/utility-runtime-research/prepare.cjs`，取得新的实验目录。下列 `<实验目录>` 均替换为该输出路径，所有命令的 cwd 保持 `web`。

1. `node <实验目录>/run-probe.cjs`：复制稳定后端运行时到隔离副本，验证未重编原生能力。当前 SQLite 应明确报告 ABI 不匹配，不能把其他模块通过称为整体通过。
2. `node <实验目录>/rebuild.mjs`：只重编实验副本的 SQLite。需要与当前 Electron 一致的 headers、Python、MSVC 与 Windows SDK；本轮版本为 Electron 39.8.10、better-sqlite3 12.11.1。修改 Electron 版本时同步该脚本。
3. `node <实验目录>/run-probe.cjs --rebuilt`：实际 SQLite 查询、LevelDB 写读和 Sharp PNG/JPEG/WebP 转换。
4. `node_modules/electron/dist/electron.exe <实验目录>/system-test.cjs --user-data-dir=<实验目录>/system-profile`：真实后端的 HTTP、授权 WS、注册、房间、图片预览、退出和跨进程持久化。
5. `node_modules/electron/dist/electron.exe <实验目录>/compare-runtimes.cjs --user-data-dir=<实验目录>/comparison-profile`：独立 Node 与 utilityProcess 各三组新数据及保留数据，交错顺序，采集进程到 ready 和同口径 Win32_Process 内存。Electron 主进程已运行，不代表完整应用启动。
6. `node <实验目录>/measure-packages.cjs`：从 `release/startup-validation-final-candidate/win-unpacked` 复制载荷，删除实验副本独立 Node、替换隔离 SQLite，实际压缩 NSIS/ZIP。归档明确命名 `RESEARCH-NOT-RUNNABLE`，因为主进程仍要求独立 Node；不能安装、运行或发布它。需要该候选存在，或者先定向调整脚本的输入路径。

调用 Electron 前移除当前命令环境里的 `ELECTRON_RUN_AS_NODE`，如本来存在应在命令结束后恢复。测试只用合成账户与隔离 SQLite/LevelDB/附件，不指向真实数据；每次系统测试使用新实验目录，避免固定合成用户名重复。

本机 node-gyp 11 未识别 VS 2026/18，实验通过命令级指定 `VCINSTALLDIR` 为 VS18 BuildTools 的 VC 目录、`VSCMD_VER=17.14.0`、`WindowsSDKVersion=10.0.26100.0\`、`VCToolsVersion=14.44.35207` 完成编译，并恢复原环境。这是本机兼容处理，不能推广为 node-gyp 已正式支持 VS2026。

报告记录已验证范围与正式接入前的门禁：崩溃/退出/重试、发现、快照、PDF、真实安装和 ZIP 集成、Electron 升级重编。体积实验与系统功能实验是两份证据，不能合称完整 utilityProcess 成品验收。
