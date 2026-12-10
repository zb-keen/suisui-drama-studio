# 任务状态只存进程内存（研读原版立档）

- **现象**：原版资产提取（services/extraction.ts）与视频提示词批量（services/video-prompts.ts）的任务状态是进程内 `Map`：后端重启后运行中状态直接丢失，前端只能看到「没状态」，无从判断是跑完了、失败了还是被重启打断，更无从续跑。（来源：研读原版两文件的头部注释亦自认此点。）
- **根因**：长流程没有落库状态机，状态与进程生命周期绑死；与之对照，sys_task 生成任务有表、有 resumeInterruptedTasks 恢复，同一工程内两种标准并存。
- **影响**：提取/提示词两面在重启/部署窗口的结果可信度；任何想在其上做自动编排的尝试都会踩空。
- **处置**：阶段 4 的新编排面全部落库（batch_jobs/batch_items、pipeline_runs，含 pause/checkpoint/log）；提取/提示词两处内存态暂保留（其产出本身落库，pipeline 靠完成性检查识别产出而非依赖其内存状态），已在 docs/FEATURE-MAP.md 显名注明重启语义。
- **升格**：已回写 AGENTS.md 干活规矩 8「状态机优先」；强制者见 rules-enforcement-map #8（部分仅文字自觉，提取/提示词落库化列为后续候选）。状态：ruled（新面已守，存量待迁）。

- **脚手架换代补记（2026-12-10）**：本记录守护的工程事实已转入项目根 `AGENTS.md` 的项目红线/工程事实；方法论与复盘机制以仓内 pstack 的 /correct（`.pstack/skills/correct/`）为准，强制者映射见 `docs/pstack-local-mapping.md`。本记录保留为 /correct 的输入素材。
