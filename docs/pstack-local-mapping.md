# pstack 本地映射说明 — 穗穗短剧工坊

> **定位：本文件只是映射说明，不是方法论。** 本工程的 agent 方法论是仓内 vendored 的 pstack 原版
> （`.pstack/`，v0.15.51，入口 `skills/poteto-mode`）；本文件只记录「pstack 的哪一件对应本项目的哪个落点」，
> 不新立规矩、不改写 pstack 条文。原自创的 `docs/rules-enforcement-map.md` 已于 2026-12-10 删除，由本文件取代其映射职能。

## 入口与主机制映射

| pstack 件 | 本项目落点 |
|---|---|
| `skills/poteto-mode`（总入口） | 一切需要严谨度的任务从它起步；`AGENTS.md` 首行即指向它 |
| `skills/correct`（/correct，失败复盘） | 复盘输入素材落 `docs/corrections/`（含 2026-12-10 的 3 条种子记录）；/correct 要求的「规矩 ↔ 强制者」表即本文件下表，只收本项目红线 |
| （未引入项） | setup-pstack 及团队/PR 系技能与剧本等，经评估判不引入、未留在仓内；全量逐项判定见 `docs/pstack-evaluation.md` |
| `skills/arena` / `skills/interrogate` / `skills/blast-radius` | 方向分叉先同题并行摘优、开工前质询规格、变更前评估爆炸半径——需要时按 pstack 原文调用，无本地改写 |
| `agents/poteto-agent.md` 等 | 随 `.pstack/` 原样保留，本项目不另设 agent 定义 |

## 本项目红线 ↔ 既有强制者（/correct 要求的对照表，仅限 AGENTS.md 的项目红线）

| 红线（AGENTS.md） | 本项目既有强制者 | 位置/证据 |
|---|---|---|
| 1 不调外部 API、不填真 Key、不花钱 | 干跑脚本断言 + 代码闸 | 各 stage 干跑断言 `external_api_called=false`（BUILD-evidence/*.json）；生产 pipeline 启动 `checkProductionConfig`（services/pipeline.ts）配置缺失即结构化失败 |
| 2 原版只读 | 流程事实 | 原版在仓库外（hidden_files），本仓无其写路径 |
| 3 只本地提交、不配 remote 不 push | 流程事实 | `git remote -v` 应为空，可随时核查 |
| 4 同一代码树单写手 | 暂无自动强制 | 靠派单纪律；/correct 挖矿时如复发再按其层级升格 |
| 5 失败入账、未定价不假装 0 元 | 代码闸 + 干跑脚本 | services/cost-ledger.ts（成功/失败双钩子、sys_task_id 唯一幂等）；stage4-dryrun C1/C2 断言 |
| 6 恢复只续不重生 | 代码闸 + 干跑脚本 | generation.ts recoverVideoTask 前置校验；batch.ts 凭 task_id 续；pipeline.ts isStepComplete 跳步；stage4-dryrun F1c/F2 断言 |

## 与 pstack 原则的对应（仅索引，不复述条文）

- 红线 1、5、6 与干跑证据口径，对应 pstack `principle-prove-it-works`、`principle-make-operations-idempotent` 的适用面；
- 四层补强与双模式解耦的既有实现，对应 `principle-model-the-domain`、`principle-fix-root-causes` 的适用面。
- 条文以 `.pstack/skills/principle-*/SKILL.md` 原文为准，本文件不转述、不改写。
