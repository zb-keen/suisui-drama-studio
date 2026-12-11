# 视频段问题汇总（P1–P5）独立评审意见（Neon Review）

- **评审对象**：`docs/reviews/2026-12-11-video-stage-problem-brief.md`、`docs/reviews/2026-12-11-video-stage/scripts/`（`run2-prep.ts`、`run2-video.ts`）及 `backend/src/` 对应源码（`generation.ts`、`adapters/aliyun-wan-video.ts`、`adapters/volcengine-video.ts`、`adapters/minimax-video.ts`、`pipeline.ts`、`preflight.ts`）
- **基线提交**：`7c39764`（`main`）
- **评审日期**：2026-12-11

---

## 0. 总体结论与修复优先级

问题单指出的 **P1、P2 经源码逐行核验均 100% 属实，属于会直接破坏「首帧锁定」和「G3 审美门」的 P0 级工程缺陷**，建议在 run 2 付费发车前先合入 P1 + P2 修复，**废弃 `run2-video.ts` 绕行脚本，直接走修好的唯一入口发车**。

| 编号 | 性质 | 优先级 | 建议落地时机 | 核心结论 |
|---|---|---|---|---|
| **P1** | 首帧与钉版参考图混用必炸 | **P0（阻断）** | **本集发车前必修** | 适配器声明能力矩阵 + `submitStoryboardVideo` 有锁定首帧时自动走 `first_frame` 优先路由 + `preflight` 前置冲突拦截 |
| **P2** | `resume` 盲跳 `qc` + `regen` 绕门 | **P0（阻断）** | **本集发车前必修** | `resumePipelineInner` 禁止硬编码跳 `qc`，改回受阻原 `stage` 重入；`regenRejected` 强制校验 G3 门已过且首帧已锁 |
| **P4** | 免费池用尽撞 403 预检 | **P1（重要）** | 本集后 / 下集前 | 百炼无公开余额/开关查询 API，不做伪查询；改用「发车前费用估算 + `billing_mode` 确认闸」+「首个 403 `quota_blocked` 整集快速熔断」 |
| **P3** | 分镜台词与 G0 剧本分叉 | **P1（重要）** | 本集用户拍板后下集启用 | 落在 `storyboards` 出口 → **G2 门**（不要晚到 `video` 预检），做两级「台词忠实度 Diff」（≥85% 绿灯，改写并排显名待人工确认） |
| **P5** | G4 验片必检清单 | **即刻执行** | 本集 G4 验片直接用 | 原 4 项全部准确，需补足 **3 项硬检**（音画闭环与响度、单镜内部手/杯形变、真 9:16 竖屏与剪点节奏），共 7 项 |

---

## 1. 逐条评审结论与修法建议

### P1（P0 阻断）：视频唯一入口「首帧＋钉版参考图」混用必炸

#### 源码核验与更深发现
- 查 `backend/src/services/generation.ts:267-274`：`submitStoryboardVideo` 确实无条件同时把 `lockedFrame`（`firstFrameUrl`）与 `ensureStoryboardPins` 解析出的钉版三图（`referenceImageUrls`）一起传给 `generateVideo`。
- 核对仓内全部三家视频适配器，发现这不只是 Wan 3.0 的特例，而是**缺少 provider 媒体能力协商层**：
  1. **Aliyun Wan 3.0**（`adapters/aliyun-wan-video.ts:110`）：`validateMedia` 明确禁止 `first_frame` 与 `reference_image` 混用，混传必炸；
  2. **Volcengine Seedance 2.0/2.5**（`adapters/volcengine-video.ts:56-74`）：根本不消费 `record.firstFrameUrl`，只读 `referenceImageUrls`——意味着若不按 provider 适配，Seedance 甚至会静默丢掉锁定首帧；
  3. **MiniMax H3**（`adapters/minimax-video.ts:58-79`）：允许混传，但受总素材数上限约束。

#### 修法建议（三层配合）
1. **适配器层声明能力契约**（`backend/src/services/adapters/types.ts` + 三个视频适配器）：
   - 为 `VideoProviderAdapter` 增加只读能力描述：
     ```ts
     capabilities: {
       supportsFirstFrame: boolean
       supportsReferenceImages: boolean
       allowFirstFrameWithRefs: boolean
     }
     ```
   - 映射关系：Wan 3.0 `{ true, true, false }`；Seedance `{ false, true, false }`；MiniMax `{ true, true, true }`。
2. **服务层唯一入口模式决策**（`backend/src/services/generation.ts` `submitStoryboardVideo`）：
   - **默认策略：有锁定首帧时走「首帧优先（`first_frame`）」**。理由：锁定分镜图本身就是经 G3 人工批准、已融合三锚（角色/场景/道具）的终态画面；对不支持混传的 Wan 3.0，继续硬塞三张定妆/空景原图必然报错，即使对允许混传的模型也容易拉偏首帧构图。
   - **保留钉版与预检**：`ensureStoryboardPins` 和 `preflightStoryboard` 依然照常执行（保住资产版本溯源与门禁校验），仅在**组装发往适配器的媒体入参**时按能力路由，并把实际采用的 `videoMode`（`'first_frame' | 'first_frame_as_ref' | 'reference_only' | 'hybrid'`）写入 `sys_task.params` 供回读审计：
     - 有 `lockedFrame` 且 `supportsFirstFrame && !allowFirstFrameWithRefs`（Wan 3.0）：**只传 `firstFrameUrl: lockedFrame`，`referenceImageUrls` 置 `undefined`**；
     - 有 `lockedFrame` 且 `!supportsFirstFrame && supportsReferenceImages`（Seedance）：**将 `lockedFrame` 置于 `referenceImageUrls[0]`**（作为首图主锚），避免丢首帧；
     - 若业务显式传参 `videoMode: 'reference_only'`（如特殊无首帧场景），则显式走纯参考图模式，禁止静默降级。
3. **预检层前置拦截**（`backend/src/services/preflight.ts`）：
   - `preflightStoryboard(sbId, 'video')` 读取当前生效的 video config 及其 `capabilities`，增加 `provider_media_compatibility` 检查项：若调用方显式指定了与当前 provider 冲突的媒体组合（例如对 Wan 3.0 强行要求同时传 `first_frame` + `reference_image`），在发车前直接 `passed: false` 拦截，绝不等适配器落库后再抛错。

---

### P2（P0 阻断）：`run` 状态机在 `tts` 受阻后把 `stage` 跳到 `qc`，且 `qc` `regen` 可绕门

#### 源码核验
- `backend/src/services/pipeline.ts:598-609` 实锤：
  - `needs_attention` 在没有 `cps.rejected_gate_id` 时，直接硬编码 `stage: 'qc'`。而 WO-02 在预算/未定价受阻（`pipeline.ts:320`）时也会把任意阶段置为 `needs_attention`，导致 `tts` 受阻后点 `resume` 会直接越过 `tts`、`video` 甚至未过的 G3 门，一脚踩进 `qc`。
- `backend/src/services/pipeline.ts:392-436`（`regenRejected`）实锤：
  - 遍历 `qcStatus === 'rejected'` 的分镜后直接调用 `executors.generateStoryboardVideo(freshSb, episode)`，**未校验 G3 门是否通过，也未校验 `firstFrameImage` 是否已锁定**。
- 顺带检出 1 个次级隐患：`pipeline.ts:432` 在每次单镜视频重抽后都会重新调 `executors.synthesizeTts(episode)`，需确保其对已合成 `ready` 的台词严格幂等跳过，避免重复计费。

#### 修法建议
1. **修复 `resumePipelineInner`**（`backend/src/services/pipeline.ts:605-609`）：
   - **删除硬编码 `stage: 'qc'`**，改为保留 `run.stage`（回到受阻的原阶段本身重入），日志记录 `从受阻阶段 ${run.stage} 重入自动驾驶`；
   - 增加状态机前向守卫：只有当 `run.stage` 在合法阶段枚举内才允许恢复，绝不允许 `resume` 跨越未完成阶段或未通过的审美门。
2. **加固 `regenRejected` 与 `video`/`qc` 入口**（`backend/src/services/pipeline.ts`）：
   - 进入 `video` 阶段或 `regenRejected` 前，统一增加硬前置校验：**本集 G3 门（分镜图审核门）必须处于 `approved` / `approved_with_notes`，且待重抽分镜的 `firstFrameImage` 非空**；任一不满足直接置 `needs_attention` 阻断，严禁绕门发视频。
   - 补齐对应单测（模拟 `tts` 因预算/未定价置 `needs_attention` → 补齐价格表后 `resume` → 断言回到 `tts` 而非跳 `qc`；模拟 G3 未过时强行进入 `qc` `regenRejected` → 断言被阻断且 0 视频提交）。

---

### P3（P1 重要）：分镜台词与 G0 锁定剧本分叉的校验设计

#### 独立判断
- **必须加「台词忠实度」校验，但不能做成「100% 逐字一致才放行」的死规则**。
  - 本集案例本身就说明了原因：G1 按系列圣经排除了服务员、店长、黑金卡，原剧本依赖这些元素的台词在分镜阶段不得不调整；一刀切禁止改写会卡死合法适配。
  - 但绝不能允许拆镜 Agent **静默另编一整套反转词**而不经过人工确认——反转台词决定全集爽点，等到分镜图和 TTS 全做完才发现口径分叉，返工代价太大。

#### 落地层与机制设计
- **落在哪一层**：**`storyboards` 阶段出口 → G2 审美门（分镜脚本审定门）决断包**，**不要晚到 `video` 的 `preflight` 才报**（到了 `video` 阶段，分镜图和 TTS 均已产出，拦截过晚）。
- **具体机制**（`backend/src/services/aesthetic-gates.ts` + `preflight.ts`）：
  1. 在 G2 决断包中自动生成 `dialogue_fidelity` 核对项：抽取 G0 锁定剧本中的对白行与本集 `storyboards` / `storyboard_lines` 的台词逐场比对，计算字符重合度（如 LCS / bigram 相似度）并标记新增/删减/改写行；
  2. **两级判定**：
     - 相似度 ≥ 85% 且无整句替换：`matched`（绿灯）；
     - 相似度 < 85% 或存在整句改写：`rewritten`（**在 G2 决断包里左右并排展示「G0 原剧本台词 vs 分镜改写台词」**，要求用户显式勾选确认「批准改写版作为本集配音基准」或驳回按原剧本重拆）。
  3. `preflightStoryboard('tts')` 只需核验 G2 已过且当前 `storyboard_lines` 哈希与 G2 批准态一致，防止过门后被私改。
- **对当前 run 2 的务实处置**：v6 五镜动作（放咖啡杯）与 4 句 TTS 已按分镜版制作完毕，若用户确认「run 2 先按分镜版跑通全链路闭环验成片」，则本集无需返工重录；将本校验作为 P1 单在下集启用即可。

---

### P4（P1 重要）：视频付费前的额度/开关预检

#### 独立判断
- 阿里云百炼（DashScope）目前**不提供业务 API Key 查询「免费额度用完即停」开关状态或剩余免费秒数的公开接口**，因此不要在代码里硬造伪余额查询。
- 正确解法是**「发车前成本显名闸 + 发车中首个 403 快速熔断」双保险**：
  1. **发车前（`pipeline.ts` `video` 阶段前 + `cost-ledger.ts`）**：
     - 进入 `video` 阶段前，按 `Σ(单镜 duration × 价格表单价)` 算出整集**预计视频费用**（如 run 2 预计 ¥18），并与 `episodeBudget`（¥24）对账；
     - 在 `ai_service_configs`（或配置扩展元数据）支持 `billing_mode: 'free_tier' | 'paid_confirmed'`：当视频配置尚未标记 `paid_confirmed` 且本地历史累计已用完已知免费额度（或首次切付费集）时，暂停并向用户显名提示预计花费与控制台开关核对，确认后再发车。
  2. **发车中（`generation.ts` + `pipeline.ts`）**：
     - 将上游返回 `AllocationQuota.FreeTierOnly` / `Arrearage` / `QuotaExceeded` 统一识别为**不可重试的账号额度硬错误（`errorCode: 'quota_blocked'`）**；
     - 批量或流水线提交时，只要第 1 镜命中 `quota_blocked`，**立即熔断后续镜次提交**（不继续轰炸镜 2–5、不消耗 `regen_attempts`），直接将 run 置为 `needs_attention` 并给出可操作提示（关闭对应视频模型的「免费额度用完即停」开关后从 `video` 阶段 `resume`）。

---

### P5（执行确认）：G4 验片必检清单

Muse 拟定的 4 项（口型出戏、镜 4 姿态漂移、镜 5 陈恺是否被画起身、跨镜色温 WO-06 基线）**全部准确且直击要害**。对照《成片效果目标标准》五项，建议**再补 3 项硬检**，合并为 run 2 G4 终审 **7 项必检清单**：

1. **镜 2 / 镜 3 口型出戏度**：正脸中近景嘴部动态是否与 TTS 语流大致协调，有无明显闭嘴腹语或鬼畜大张嘴；
2. **镜 4 姿态漂移**：半起身右手撑桌定格是否稳住，有无被画成站起出画或坐回变形；
3. **镜 5 动线与定格**：林晚背影是否顺滑走向深处玻璃门，陈恺是否保持呆坐不动（未被画起身）；
4. **跨镜色温与亮度统一（WO-06）**：镜 1→2→3→4→5 切镜是否平滑，镜 3（偏清透）与镜 5（偏暖暗）有无肉眼跳闪；
5. **【补检】音画闭环与响度实测（WO-05）**：确认成片**零视频原生人声残留**、4 句 TTS 锁定双嗓无串音、台词起止点严格落在对应镜内不被切口截断、全片响度平稳（`-16 LUFS` 左右无忽大忽小）；
6. **【补检】单镜内部形变与手/杯稳定性**：重点核验镜 2 陈恺比划手指、镜 3 林晚搭在杯旁手指、镜 4 撑桌右手，以及桌面白色咖啡杯在动态中是否融化、变形或凭空增减；
7. **【补检】真 9:16 竖屏画幅与剪点节奏**：核验成片实测分辨率为真竖屏（如 `720×1280`）无黑边、镜 1→2→3→4 硬切利落、镜 4→5 过渡自然、无末尾多余死帧。
