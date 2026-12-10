# AGENTS.md — 穗穗短剧工坊 · Agent 操作规矩

任何 agent 接手本仓库，先读本文件 + `docs/ARCHITECTURE.md` + `docs/FEATURE-MAP.md` + 根 `BUILD-LOG.md`，再动手。
本文件是本工程的操作规矩正本；规则与强制者的对应关系见 `docs/rules-enforcement-map.md`；
失败复盘落 `docs/corrections/`，按其中回路定期回写本文件。

## 红线（不可越，越线即停工上报）

1. **不调外部生成 API、不填真实 Key、不花钱**——除非用户已在「设置」页自行配置并明确批准调用。
   一切本地验证走干跑：可注入执行器范式（生产执行器包真实服务、干跑执行器造假数据），
   干跑证据必须写明 `external_api_called=false`。
2. **原版只读**：上游原版副本（hidden_files/huobao-drama）只读不许改；本工程在其副本上改造。
3. **只本地提交**：不配 remote、不 push，除非用户当次明确授权推送目标与范围。
4. **同一代码树单写手**：同一时间只有一个 agent 写代码；并行工作用独立 worktree，合并回主树后回读验证。
5. **失败入账**：成本账本成功与失败都记（cost-ledger）；价格未知写 cost=null/priced=false，不许假装 0 元。
   同理，任何「未验/未查」必须显名，不许写成「无/正常」。
6. **恢复只续不重生**：任务/批量/pipeline 恢复时先重读状态，已落库的成果跳过，不许整步重跑
   （视频任务凭 task_id/result_url 续、批量 item 凭 task_id 续、pipeline 靠完成性检查跳步）。

## 干活规矩

7. **引擎与驾驶员解耦**：新能力先落服务层（一组可被 API/CLI/界面共用的函数），再接入口。
   不许把逻辑只写在某个路由或某个前端页面里；界面手点与 Agent 自动跑必须走同一服务层、同一状态落点。
8. **状态机优先**：长流程必须落库状态（参考 sys_task、batch_jobs、pipeline_runs），不许只存进程内存——
   内存态仅限可丢失的进度缓存（如提取/提示词批量的进程内状态），且重启语义要在功能地图注明。
9. **确定性检查优先于模型判断**：能用规则判的（文件存在、时长区间、分辨率、计数对账）不许丢给模型；
   质检、preflight、账本都是确定性实现。
10. **改断言保精神**：既有测试断言与新能力冲突时，改断言保住其守护的行为精神，并在 BUILD-LOG 记明改了什么、为什么；
    不许删测试、不许放宽到失去意义。
11. **文档同步**：功能/架构变更当轮同步 `docs/FEATURE-MAP.md` 与 `docs/ARCHITECTURE.md`（两份文件头有维护规矩）。
12. **沉淀回路**：踩坑当轮落 `docs/corrections/` 一条记录；定期挖矿把重复教训回写为本文件规矩或代码闸，
    并在 `docs/rules-enforcement-map.md` 更新强制者。

## 规格 → 验收编译工序（每阶段/每功能开工前必做）

规格不能只活在叙述里。开工前把规格逐条编译成三件：
① **验收项清单**：每条规格对应一条可判定断言（写进干跑脚本或测试，空着即肉眼可见未完成）；
② **派单/实现条目**：每条规格在实现清单里有明文落点（文件/函数）；
③ **收官对账表**：交付时在 BUILD-LOG 逐条对账「规格条目 → 验收证据（文件/断言名/命令输出）」，
内部自洽（数量对得上）不构成验收。阶段 4 的对账表示例见 BUILD-LOG「阶段 4」段末。

## 阶段验收三件套（每阶段收官必备）

1. **干跑证据**：`backend/scripts/stageN-dryrun.ts` 全断言 pass，证据 JSON 落 `BUILD-evidence/stageN-dryrun.json`；
2. **三项全过**：后端 `npm run typecheck`、后端 `npm test`、前端 `npm test` 全绿；
3. **BUILD-LOG 记账**：本阶段做了什么/改了哪些文件/验收证据/遗留问题 + 规格对账表，git 本地提交。

## 常用命令

```bash
cd backend && npm run typecheck && npm test
cd backend && npx tsx scripts/stage4-dryrun.ts        # 干跑（按阶段换脚本）
cd backend && npx tsx scripts/run-episode.ts --episode <id> --dry-run   # 无头编排干跑
cd frontend && npm test
```
