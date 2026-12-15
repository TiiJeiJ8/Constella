# 录制并交付阶段交互材料

本流程生成可独立审阅的交互档案、媒体和资料 ZIP，供 1.5.0 阶段报告使用。它不制作应用安装包、不改产品版本、不代表发布验收。长期回归入口见 [脚本索引](../README.md)，共享工具见 [test-support](../test-support/README.md)。

## 快速开始

在 web 目录依次执行；各步复制 prepare 返回的绝对 `contextFile`，后续不猜测最新目录。

```powershell
npm run review:prepare -- --batch=my-review-batch
npm run review:build -- --context=C:/absolute/path/context.json
npm run review:record -- --context=C:/absolute/path/context.json --set=remaining
```

依赖来自 web/server 各自的 package.json。媒体校验与资料 ZIP 使用 Python；GIF/图像处理需现有 Pillow，PDF 媒体检查使用现有 pypdf。Computer Use 不可用是本轮约束，本流程不安装、修复或调用它。

prepare 建立 `.cache/interaction-review/<batchId>/context.json`。build 写入不可覆盖的 `builds/<buildId>/`；每次录制建立 `runs/<runId>/`，其中保存隔离数据、profile、records、PNG、帧和运行来源。两次运行同组不会覆盖第一次。构建需要更换时创建新批次/构建上下文；旧构建及原始证据不删除。

## 选择和重跑交互

[workflows/v1.5.0.json](workflows/v1.5.0.json) 声明串行任务，使用 `node scripts/interaction-review/runner.cjs --list` 查看。`--set=queue/fifth/sixth` 保留原分组；`--set=remaining` 面向本阶段补录。`--continue-on-error` 允许保留失败并继续后续独立任务，默认遇到执行错误停止。

单项也可使用原入口并传 context，例如 `node scripts/interaction-review/record-editor-gaps.cjs front-entry --context=<absolute-file>`。原 run-queue/run-fifth/run-sixth 入口转发到同一 runner。

批次上下文的 delivery 是最终组装区；每个 child run 有自己的 delivery。`common.cjs` 只为录制派生 child run，并复制现有目录定义等小型元数据；不会向旧 docs 审阅目录写入。证据生成/校验工具直接读取 context，不能通过 common 创建意外录制目录。

## 组装、媒体和校验

用 `review:assemble` 显式选择旧交付来源及每个需要纳入的新 child context；不扫描 latest，也不将新来源覆盖到历史清单。参数如下：

- `--import=<historical-delivery>`：复制明确的历史资料快照。
- `--import-base=<old-cache>`：说明旧 capture 原始帧的来源，只用于编码和来源追溯。
- `--run-context=<absolute-child-context>`：选择新执行记录，可重复。

编码脚本和 Python 工具同样接受 `--context=<file>` 或环境变量 `CONSTELLA_REVIEW_CONTEXT`。视频/GIF 只允许关联到精确 run/capture；原始帧、编码证明与记录不一致时不挂载旧视频。真实采集帧按墙钟时间重放，不据此推断渲染性能。

组装入口依次执行 assemble、prepare-review、build-review-guide 和哈希清单生成。`review:verify` 依次只读核对完整集合/SHA、断网浏览器阅读与媒体解码；可用 `--output=<outside-delivery>` 保存额外结果，避免验证后改变已冻结交付文件。`review:package` 创建新的资料 ZIP，拒绝覆盖旧归档，并核对 ZIP 内容和独立解压结果。ZIP 外的 SHA 和验证结果避免自改归档内容。

## 生成阶段报告

完成组装后，在批次 delivery 的 `verification/current-validation.json` 写入真实执行的检查清单。每项包含 `name`、`status` 或 `passed`、原始执行时间、`scope` 和包内相对路径 `evidence`；可另列 `limitations`、`notes`、`review.standards` 与 `review.spec`。受阻写 `status: "blocked"`，未运行写 `status: "not-run"`。测试数量保留各自含义，不相加为总通过数。原始结果和日志应先复制到包内，再在清单中引用。

```powershell
node scripts/interaction-review/build-phase-report.cjs --context=C:/absolute/path/context.json
node scripts/interaction-review/final-evidence-check.cjs --context=C:/absolute/path/context.json
node scripts/interaction-review/hash-review.cjs --write --context=C:/absolute/path/context.json
node scripts/interaction-review/validate-review.cjs --read-only --context=C:/absolute/path/context.json --output=C:/outside-delivery/offline-validation.json
```

生成器读取 `interactions.json` 与检查清单，输出 `report.html`、`report.md` 及输入哈希证明；精选图优先使用本构建的有效成功记录，历史图保留来源标签。离线验证同时检查档案、导读、报告、本地链接、图片解码和桌面／390px布局。报告生成、媒体或工具快照有变化后，重新生成哈希清单，再打包；独立解压后用 `validate-review.cjs --delivery=<extracted-directory> --read-only` 复查。

`validate-review.cjs` 自动检查同一 delivery 内的 `report.html`；也可用 `--report=<absolute-report.html>` 指定。它在断网环境检查报告的本地链接、片段、图片解码以及桌面与窄屏溢出。冻结后使用 `--read-only --output=<outside-delivery>`，不把验证结果再写回已经计算哈希的资料目录。

## 解释结果

历史确认缺陷与当前修复状态分别记录。关闭问题须满足：后续 observed/asserted 明确列出 fixesIssueKeys；执行 buildId 等于本次组装构建；所选 run 的每个场景 source-at-run 与 source-guard 完整、稳定，并匹配构建来源。旧构建的成功与来源不完整的成功分别保留，不认定本构建 verified-fixed。assemble 保存每个 scenes/<scene>/ 的 source-at-run、tools-at-run 和 source-guard，相对路径不合并。

少量早期 shell 补录没有独立 source-at-run 文件，但原始 source-guard 的 `before` 已保存当时完整产品来源及工具哈希。组装保留原始 guard 字节，以 selector 明确引用 `before`／`before.tools`；不会用组装时工作区伪造早期执行快照。之后的 shell 补录同时写独立来源文件。

机器清单 evidenceSources 与每条记录的 evidenceSource 分别注明历史导入、本构建、旧构建及未明确来源。合并档案总量保留所有版本的实际记录；本构建的编号与断言统计单列，覆盖仅限实际分支和角色。sourceStable 只比较当前工作区与本构建基线，不代表历史记录已在当前源码重跑。observed 是已观察的记录，asserted 是有明确断言的执行，blocked 是有具体原因的受阻项；它们不是可以相加的通过率。

受控 API/IPC 负责合成前置条件时，在记录中说明。Windows 窗口命中、系统 chooser 和打印保存等缺口保留 blocked；CDP、程序窗口调用、受控路径及 printToPDF 只证明各自实际覆盖的环节。

## 交付与保留

新的组装目录、ZIP 和校验摘要保存在新批次，旧 docs 目录与已交付 ZIP 保持原样。可维护的阶段正文和精选图片放 docs，大型原始帧、profile、数据库和运行日志留在 .cache；资料包媒体必须全部使用包内相对链接。

资料打包后独立解压到 `web/.cache/review-extracted/<短随机目录>/`，避免 Windows 深层 batch/run 来源路径超过 Python 的路径长度限制；打包前会检查最长目标路径。日常分享时也应在较短目录解压，保留整个资料目录结构。

恢复执行传同一个明确批次上下文，重录自动创建新 run。清理规则见 [共享工具指南](../test-support/README.md#恢复与清理)。
