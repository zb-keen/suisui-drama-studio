# AGENTS.md — 穗穗短剧工坊 · 本项目专属薄层

**方法论 = 仓内 vendored 的 pstack（`.pstack/`，Lauren Tan / poteto，v0.15.51，MIT），入口 `.pstack/skills/poteto-mode` —— 先读它，再干活。**
本文件只写本项目专属的红线与工程事实，不另立方法论；pstack 与本项目的对应关系见 `docs/pstack-local-mapping.md`。
接手先读：本文件 + `.pstack/skills/poteto-mode/SKILL.md` + `docs/ARCHITECTURE.md` + `docs/FEATURE-MAP.md` + `BUILD-LOG.md`。

## 项目红线（本项目专属，越线即停工上报）

1. **不调外部生成 API、不填真实 Key、不花钱**——除非用户已在「设置」页自行配置并明确批准调用。
   本地验证一律走干跑（可注入执行器范式：生产执行器包真实服务、干跑执行器造假数据），
   干跑证据落 `BUILD-evidence/` 且必须写明 `external_api_called=false`。
2. **原版只读**：上游原版副本（仓库外 `hidden_files/huobao-drama`）只读不许改；本工程在其副本上改造。
3. **只本地提交**：不配 remote、不 push，除非用户当次明确授权推送目标与范围。
4. **同一代码树单写手**：同一时间只有一个 agent 写代码；并行工作用独立 worktree，合并回主树后回读验证。
5. **失败入账**：成本账本成功与失败都记（`services/cost-ledger.ts`）；价格未知写 cost=null/priced=false，不许假装 0 元。
   同理，任何「未验/未查」必须显名，不许写成「无/正常」。
6. **恢复只续不重生**：任务/批量/pipeline 恢复时先重读状态，已落库的成果跳过，不许整步重跑
   （视频任务凭 task_id/result_url 续、批量 item 凭 task_id 续、pipeline 靠完成性检查跳步）。

## 工程事实（本代码库的既定形态，非通用方法论）

- **双模式同流转**：自动（Agent / CLI 无头驱动）与半自动（人在前端逐步手点）走同一服务层、同一状态落点；
  新能力先落服务层（一组可被 API/CLI/界面共用的函数）再接入口，不许把逻辑只写在某个路由或某个前端页面里。
- **四层补强**（相对原版的增量，落点见 `docs/ARCHITECTURE.md`）：①资产锁定（asset_versions 版本表 + storyboard_asset_pins 钉版）
  ②全剧圣经（series_bibles / foreshadowings / episode_summaries + 圣经上下文注入 + 成片摘要回写）
  ③配音体系（character_voices 定嗓锁定 + TTSProviderAdapter 适配器 + 逐句音频资产 + 按句对齐字幕）
  ④质检与批量编排（preflight 生成前校验门 + 分镜质检状态流 + 跨集批量队列 + 成本账本）。
- **状态落库**：长流程状态落 `sys_task`、`batch_jobs`/`batch_items`、`pipeline_runs` 等表；
  仅存进程内存的例外（提取/提示词批量的进度状态）已在 `docs/FEATURE-MAP.md` 注明。
- **活文档**：功能/架构变更当轮同步 `docs/FEATURE-MAP.md` 与 `docs/ARCHITECTURE.md`（两份文件头有维护规矩）。
- **失败复盘**：走 pstack 的 /correct 机制（`.pstack/skills/correct/`）；本项目的复盘记录落 `docs/corrections/`
  作为 /correct 的输入素材，处置口径以 /correct 为准，不另设本地回路。

## 常用命令

```bash
cd backend && npm run typecheck && npm test
cd backend && npx tsx scripts/stage4-dryrun.ts        # 干跑（按阶段换脚本）
cd backend && npx tsx scripts/run-episode.ts --episode <id> --dry-run   # 无头编排干跑
cd frontend && npm test
```
