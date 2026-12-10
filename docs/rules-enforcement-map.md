# 规则 ↔ 强制者对表 — 穗穗短剧工坊

> **维护规矩：随功能变更同步更新。** 新增规矩（AGENTS.md）时必须在本表为其标明强制者；
> 暂时没有强制者的，显名「仅文字自觉」并列入升格候选，不许以「已记下」冒充「已生效」。
> 强制者层级：代码闸 > 测试/干跑脚本 > 流程纪律 > 仅文字自觉。

| # | 规矩（AGENTS.md） | 强制者 | 位置/证据 |
|---|---|---|---|
| 1 | 不调外部生成 API、不填真实 Key、不花钱（未经配置与批准） | 干跑脚本 + 代码闸 | 各 stage 干跑脚本断言 `external_api_called=false`（BUILD-evidence/*.json）；生产 pipeline 启动配置 preflight（services/pipeline.ts checkProductionConfig）缺失即结构化失败 |
| 2 | 原版只读 | 流程纪律 | 原版在仓库外（hidden_files），本仓无其写路径；靠接手 agent 读 AGENTS.md 执行——**部分仅文字自觉** |
| 3 | 只本地提交、不配 remote 不 push | 流程纪律 | `git remote -v` 应为空，可随时核查；提交纪律见 BUILD-LOG 各阶段记录 |
| 4 | 同一代码树单写手 | 仅文字自觉（升格候选：CI 并发锁） | 无自动强制；靠派单纪律 |
| 5 | 失败入账、未定价不假装 0 元 | 代码闸 + 干跑脚本 | services/cost-ledger.ts（failTask 与成功回写双钩子、sys_task_id 唯一幂等）；stage4-dryrun C1/C2 断言 |
| 6 | 恢复只续不重生 | 代码闸 + 干跑脚本 | generation.ts recoverVideoTask 前置校验；batch.ts runBatch 凭 task_id 续；pipeline.ts isStepComplete 跳步；stage4-dryrun F1c/F2 断言 |
| 7 | 引擎与驾驶员解耦（新能力先落服务层） | 干跑脚本 + 评审纪律 | 干跑全部直调服务层完成（scripts/stage*-dryrun.ts 不经 HTTP 也能跑通主链）；新面评审时对照 FEATURE-MAP「归属模块」列 |
| 8 | 状态机落库、不许只存内存 | 代码评审 + 文档 | sys_task/batch_*/pipeline_runs 均为表；内存态例外已在 FEATURE-MAP 注明（extraction/video-prompts 进程内状态）——**部分仅文字自觉** |
| 9 | 确定性检查优先于模型判断 | 代码闸 | preflight.ts / storyboard-qc.ts 全为规则实现，无模型调用；stage4-dryrun A/E 组断言 |
| 10 | 改断言保精神 + BUILD-LOG 记明 | 流程纪律 | BUILD-LOG 阶段 3、阶段 4 均有断言变更记录可查 |
| 11 | 文档同步（FEATURE-MAP/ARCHITECTURE） | 仅文字自觉（升格候选：收官对账表含文档项检查） | 两份活文档文件头维护规矩；阶段收官对账表逐条核 |
| 12 | 沉淀回路（corrections → 挖矿 → 回写规则） | 流程纪律 | docs/corrections/README.md 定义回路与格式；种子记录 3 条已落 |
| 13 | 规格→验收编译（开工编译、收官对账） | 流程纪律 + 干跑脚本 | AGENTS.md 工序节；BUILD-LOG 阶段 4 对账表为首例 |
| 14 | 阶段验收三件套（干跑证据 + 三项全过 + BUILD-LOG） | 干跑脚本 + 测试 | BUILD-evidence/stage*-dryrun.json；typecheck/后端 test/前端 test 命令输出随 BUILD-LOG 记录 |

## 升格候选（仅文字自觉 → 待升格）

- #4 单写手：候选 CI/钩子检测并发写（当前单机本地开发，优先级低）。
- #11 文档同步：候选把「文档已同步」列入阶段对账表必填项（阶段 4 已手工执行，下阶段起固化为对账表固定行）。
