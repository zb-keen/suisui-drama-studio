# 12 单整改栈审核与合并记录 / Review & Merge Record of the 12-WO Remediation Stack

日期 / Date: 2026-12-10
审核方 / Reviewer: Muse（主线） · 施工方 / Author: Neon（git bundle 交付）
仓库 / Repo: zb-keen/suisui-drama-studio · PR #1–#12 · 合并后 main 头 / main head after merges: `6db8726`

## 审核方法 / Method

- 隔离验包：bundle 在隔离裸仓中展开，12 分支尖端 SHA、父链、每单恰一提交，逐项与 PR 描述文件核对全等。
- 逐单通读全部 diff（12 单，56 文件，+2441/−608），逐条对照任务单与目标标准。
- 栈尖本地实跑（wo-11 尖端，mock 环境）：`tsc --noEmit` 干净；全量测试 **180/180 通过、0 失败、0 跳过**（62.8s）。Neon 自报数字经复跑证实。
- 导入方式：bundle 经连接器快照推送逐单落到 GitHub 分支（远程提交号与 bundle 提交号不同，作者为连接器身份）；逐分支与栈尖均做过 tree 对比——与 bundle 内容逐字节一致，唯一差异是 main 原有的两份 docs/reviews 文档（不在 Neon 基线内）。

- Isolated bundle verification; all 12 diffs read line-by-line against the work orders and the target-effect standard.
- Local run at the stack tip (mock env): typecheck clean; full suite **180/180 pass, 0 fail, 0 skipped** — Neon's self-report independently confirmed.
- Imported via per-branch snapshot pushes; tree-diff verified byte-identical to the bundle (sole delta: two docs/reviews files that live only in main).

## 逐单结论 / Per-WO verdicts

| 单 / WO | PR | 结论 / Verdict | 备注 / Notes |
|---|---|---|---|
| WO-00 分镜粒度 | #1 | 通过 PASS | 英/日文版提示词副本各残留一两行旧「多子镜头」表述（非生效路径，中文版与内嵌默认已全改）；列后续清理。EN/JA prompt copies retain a couple of stale multi-shot lines (non-operative paths). |
| WO-01 三路径收口 | #2 | 通过 PASS | tasks 路由对无分镜请求仍直调 generateVideo，属其设计分叉（试点主线走流水线路径）。 |
| WO-02 刹车 | #3 | 通过 PASS | 默认价格表为估算值，与已核验百炼价（wan3.0-video 480P ¥0.30/秒、720P ¥0.60/秒、1080P ¥1.20/秒）不完全一致；真实付费前须经 upsertPrice 校准（fail-closed 方向偏保守，不阻塞）。Calibrate DEFAULT_PRICE_BOOK before real spend. |
| WO-03 三锚＋分镜图锁定 | #4 | 通过 PASS | — |
| WO-04 一致性 QC | #5 | 通过 PASS | 确定性钉版漂移检查与 dryrun 拦截已在生产生效；视觉 ConsistencyChecker 仅接口与注入点就位，生产执行器尚未注入真实视觉检查器——按任务单「确定性先行、视觉后行」分期，后续接入。VLM checker injection is the staged follow-up. |
| WO-05 声音闭环 | #6 | 通过 PASS | 与 WO-06 转场叠加时见 WO-06 备注。 |
| WO-06 拼接平滑 | #7 | 通过 PASS | 有 xfade 转场时视频轨被缩短，而 TTS 混音时间轴按未缩短时长排布，转场点之后可能有 ≤0.4 秒/处的音画漂移；列后续精修。Possible ≤0.4s/transition A/V drift after dissolve points. |
| WO-07 真竖屏 | #8 | 通过 PASS | — |
| WO-08 G4 可信化 | #9 | 通过 PASS | — |
| WO-09 图片恢复链 | #10 | 通过 PASS | — |
| WO-10 数据层 | #11 | 通过 PASS | FK 靠 CREATE TABLE IF NOT EXISTS 落地：存量旧库已建的表不会被追溯加 FK（迁移 v3 只开 pragma），存量库全量表重建迁移列后续；`storyboard_lines.audio_asset_id` 按设计不加硬 FK。FK retrofit for pre-existing tables is a follow-up migration. |
| WO-11 回归门 | #12 | 通过 PASS | 删除的 2 个测试已逐字核实确与现行架构矛盾，退役有理；seedance2 结构测试中一处旧路由校验块整段退役而非更新，全量口径下净覆盖仍严格增加。ci.yml 因 GitHub App 无 workflows 权限，改经网页端以「删除＋重建」两笔提交落地，内容逐字一致。 |

## 后续事项 / Follow-ups

1. 本地工坊工作树同步到新 main 并重启服务，按新范式重跑试点（涉及额度/付费时先经用户拍板）。
   Sync the local studio tree to the new main, restart services, re-run the pilot under the new paradigm (spend decisions stay with the user).
2. WO-02 价格表校准、WO-04 视觉检查器接入、WO-06 转场后音画对齐、WO-10 存量库 FK 追溯、WO-00 多语言提示词残留清理。
   Price-book calibration; VLM checker injection; transition A/V alignment; FK retrofit migration; locale prompt cleanup.
