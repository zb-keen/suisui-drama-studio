# 架构 ARCHITECTURE — 穗穗短剧工坊

> **维护规矩（活文档）：随功能变更同步更新。** 组件、数据流、状态机、数据表任一变更，
> 必须在同一提交内更新本文件；图必须与实际实现一致，不画未落地的东西（见 AGENTS.md）。

## 1. 组件图

```mermaid
flowchart TB
subgraph Drivers["驾驶员（可互换）"]
UI["前端工作台 Nuxt<br/>人逐步手点（半自动）"]
AGENT["Agent / CLI<br/>run-episode.ts（自动）"]
end
subgraph API["后端 Hono（:5680）/api/v1"]
R1["内容路由<br/>dramas/episodes/storyboards<br/>characters/scenes/props"]
R2["生成路由 tasks / agent / merge"]
R3["阶段1-3 路由<br/>assetVersions / bible / voices"]
R4["阶段4 路由 stage4<br/>preflight / qc / batch / costs / pipeline"]
R5["阶段5 路由 gates<br/>门列表/详情/开门/决断"]
end
subgraph Engine["引擎（服务层，驾驶员无关）"]
GEN["generation.ts<br/>sys_task 状态机"]
PF["preflight.ts 生成前校验"]
QC["storyboard-qc.ts 自动质检"]
GATES["aesthetic-gates.ts<br/>五道审美门 + 待决断包 + 决断"]
PIPE["pipeline.ts 编排 runner<br/>+ pipeline-executors.ts"]
BATCH["batch.ts 跨集批量队列"]
COST["cost-ledger.ts 成本账本"]
AV["asset-versions.ts 资产版本/钉版"]
BIBLE["series-bible / bible-context<br/>episode-summary"]
TTS["episode-tts / character-voices<br/>adapters（TTSProviderAdapter）"]
MERGE["ffmpeg-merge.ts 拼接"]
AGENTS["agents/ + mastra<br/>改写/拆解/提取/提示词"]
end
subgraph Data["数据"]
DB[("SQLite（Drizzle）<br/>data/suisui.sqlite3")]
FS[("static 文件<br/>images/videos/tts/merged")]
CFG["ai_service_configs<br/>服务配置（Key 在此，用户自填）"]
end
UP["外部生成服务（用户配置后才可达）"]

UI --> API
AGENT --> API
AGENT -. "CLI 直调服务层".-> PIPE
R1 --> Engine
R2 --> GEN
R2 --> AGENTS
R2 --> MERGE
R3 --> AV & BIBLE & TTS
R4 --> PF & QC & BATCH & COST & PIPE
R5 --> GATES
PIPE --> GEN & PF & QC & TTS & MERGE & BIBLE & AGENTS
PIPE --> GATES
GATES --> BIBLE
BATCH --> GEN & QC
GEN --> COST
GEN --> QC
Engine --> DB & FS
GEN -. "按配置调用".-> UP
AGENTS -. "按配置调用".-> UP
TTS -. "适配器（dryrun 为本地占位）".-> UP
CFG --> GEN & AGENTS
```

## 2. 数据流（一条镜的生命周期）

```mermaid
flowchart LR
A["剧本改写<br/>script_content"] --> B["提取<br/>角色/场景/道具"]
B --> C["资产生成<br/>图 + asset_versions 登记"]
C --> D["分镜拆解<br/>storyboards + 钉版 pins"]
D --> E["视频提示词<br/>video_prompt"]
E --> PF{"preflight<br/>资产/提示词/圣经"}
PF -- "不过 → 422 拒绝建任务" --> X["结构化原因"]
PF -- "过" --> G["生视频 sys_task"]
G -- "成功" --> QC{"自动质检<br/>文件/时长/分辨率/台词音频"}
G -- "失败" --> LEDGER["cost_ledger<br/>失败入账"]
QC -- "passed" --> M["拼接（仅 passed）"]
QC -- "rejected" --> RG["自动重抽<br/>≤N 次且 ≤预算"]
RG --> G
TTS["TTS 逐句合成<br/>storyboard_lines"] --> QC
M --> S["摘要回写<br/>episode_summaries + 圣经 facts/伏笔"]
QC -- "成功" --> LEDGER
```

## 3. 流水线状态机（pipeline_runs）

```mermaid
stateDiagram-v2
[*] --> running: POST run / CLI（从第一个未完成步起）
running --> awaiting_human: 审美门 G0/G2/G3 待决断
awaiting_human --> running: 决断通过（决断接口或 resume approve）后交回
running --> awaiting_asset_approval: assets 完成，进入 storyboards 前（= G1 视觉定版门）
awaiting_asset_approval --> running: G1 决断通过（检查点1）
running --> paused: POST pause（可 takeover）
paused --> running: resume（重读状态，已完成步跳过）
running --> needs_attention: 重抽超限（重试 N 次或预算）/ 审美门驳回
needs_attention --> running: resume（人工处理/重做后交回；门驳回回原门前开新一轮）
running --> awaiting_final_review: merge + summary 完成（= G4 成片终审门）
awaiting_final_review --> completed: G4 决断通过（检查点2）
running --> failed: 步骤抛错 / 配置 preflight 缺失
failed --> running: resume（从当前步重入）
completed --> [*]
```

步骤链（stage）：`rewrite → extract → assets →→ storyboards → video_prompts → video → tts → qc（+自动重抽）→ merge → summary →→ completed`。
每步执行前做幂等完成性检查（`isStepComplete` 重读 DB），执行后落 stage/log；pause 在步与步之间生效。

审美门停车点（阶段 5，五道门均为 `aesthetic_gates` 一等状态，待决断包随开门生成）：
G0 选题大纲（driveLoop 入口，剧级）→ G1 视觉定版（storyboards 步前）→ G3 分镜首验
（第一集 video 步前；run 选项 `storyboardGateAllEpisodes` 可切每集必停）→ G2 定嗓
（tts 步前，剧级）→ G4 成片终审（summary 后、completed 前）。决断只有三种
（approved / approved_with_notes / rejected），落库并回写圣经决断日志；驳回置
needs_attention，重做后 resume 在原门前开新一轮（round+1）重新呈报。

## 4. 双驾驶员与引擎解耦

- **引擎** = 服务层函数集（generation / extraction / video-prompts / episode-tts / ffmpeg-merge / episode-summary / storyboard-qc / preflight）+ 统一状态落点（sys_task、storyboards.qc_*、episodes、episode_summaries、pipeline_runs）。
- **自动驾驶员** = pipeline runner：按步骤链调同一组服务函数，只在两检查点停等；执行器可注入（生产包真实服务、干跑造假），runner 本身不含生成逻辑。
- **半自动驾驶员** = 人在前端逐步手点：每步经原版路由调同一组服务函数，产出落同一批表。因此手点完成的步，runner 的完成性检查能识别并跳过；runner 跑出的中间状态，界面同样可见可改。
- **切换**：pause 落库（paused/paused_by/mode=manual_takeover）→ 人工用常规 API 完成某步 → resume 时 runner 重读状态跳步续跑；手点进行中的集 POST run 直接从第一个未完成步接管。

## 5. 数据表总览（SQLite，Drizzle schema 见 backend/src/db/schema.ts）

| 表 | 阶段 | 职责 |
|---|---|---|
| dramas / episodes | 原版 | 剧目与集（episodes.video_url 为成片落点） |
| characters / character_stylings / scenes / props | 原版 | 资产业务表（image_url 为当前图） |
| storyboards / storyboard_characters / storyboard_props | 原版+4 | 分镜（+qc_status/qc_reason/qc_source/qc_at 质检四列） |
| episode_characters / episode_scenes / episode_props | 原版 | 集-资产多对多 |
| sys_task | 原版 | 统一生成任务状态机（image/video，含 cost_info/stage/error_code） |
| video_merges | 原版 | 拼接记录 |
| assets | 原版 | 通用资产（TTS 逐句音频挂此类） |
| ai_service_configs / ai_service_providers | 原版 | AI 服务配置与厂商目录（service_type 含 tts@阶段3） |
| app_settings / style_presets / episode_snapshots | 原版 | 设置/风格/快照 |
| asset_versions / storyboard_asset_pins | 1 | 资产逐版登记 / 分镜钉版 |
| series_bibles / foreshadowings / episode_summaries | 2 | 全剧圣经（+decision_log 决断日志，阶段 5）/ 伏笔台账 / 每集摘要 |
| character_voices / storyboard_lines | 3 | 定嗓绑定 / 逐句台词音频 |
| price_book / cost_ledger | 4 | 价格表 / 成本账本（sys_task_id 唯一，失败入账） |
| batch_jobs / batch_items | 4 | 跨集批量队列与逐镜明细 |
| pipeline_runs | 4 | 编排运行（stage/status/mode/paused/paused_by/checkpoints/options/log） |
| aesthetic_gates | 5 | 人工审美门（gate_type/round/status/packet/决断人/意见/selections；待决断与决断记录） |

## 6. 关键纪律在架构中的落点

- **失败入账**：generation.ts 的 failTask 与三处成功回写都调 cost-ledger.recordTaskCost（幂等、内部全捕获，不拖垮主流程）。
- **恢复只续不重生**：视频任务走 recoverVideoTask（凭 task_id/result_url 续），批量 item 已有 task_id 只续轮询，pipeline resume 靠完成性检查跳步——三处同一原则。
- **配置缺失不崩**：生产 pipeline 启动先 checkProductionConfig，缺失以结构化原因落 run.status=failed(stage=preflight)。
- **干跑范式**：执行器注入点三处一致（batch executor、pipeline executors、episode-summary summarizer、TTS adapter），干跑证据落 BUILD-evidence/stage*-dryrun.json 且 external_api_called=false。
- **审美门不许自动放行**（阶段 5）：五道门的放行只认决断记录——决断接口（decideGate）或 resume approve（二者落同一份记录）；未决断时 resume 直接抛错。G2 的决断带 selections 落定嗓并锁定，是「决断即生效」而非只记账；G2 另有材料捷径：全剧角色定嗓均已人工锁定视为已决断（锁定本身即人的决断）。
- **模型口径（品牌清扫轮）**：默认全阿里系——设置页「百炼快捷配置」一把百炼 Key 写四线（文本=通义兼容端点、图片=`adapters/aliyun-image.ts`、视频=`adapters/aliyun-wan-video.ts`、配音=`adapters/aliyun-cosyvoice-tts.ts`）。上游聚合网关的定价子系统已整体移除：成本一律由 cost-ledger 自有价格表核算，任务/Agent 不再回写网关估价。HTTP 客户端只做同址退避重试（发包前错误才重试，防重复扣费），不再跨域名切换。应用更新源统一为本项目 GitHub 仓库 Releases（后端 server-update 与桌面 updater 同口径）。
- **视频媒体能力契约（2026-12-11，P1/P2 修复）**：`VideoProviderAdapter.capabilities` 声明 `{supportsFirstFrame, supportsReferenceImages, allowFirstFrameWithRefs}`（Wan 3.0＝{真,真,假}、Seedance＝{假,真,假}、MiniMax H3＝{真,真,真}）；唯一入口 `submitStoryboardVideo` 经 `adapters/media-route.ts` 的纯函数 `decideVideoMediaRoute` 做首帧优先路由（Wan 只传首帧、Seedance 把首帧置于参考图首位、MiniMax 混传），显式冲突模式直接报错不静默降级；`preflight` 的 `provider_media_compatibility` 项发车前预演同一路由。`pipeline` 的 resume 在 needs_attention 后保留受阻 stage 重入；video 阶段入口与 qc `regenRejected` 前统一过 `storyboardVideoGateBlock`（已开的 G3 门须通过＋目标镜须有锁定首帧）。

## 7. Agent 协作脚手架（非运行时，不在上图组件内）

- **方法论**：仓内选择性 vendored 的 pstack（`.pstack/`，Lauren Tan / poteto，v0.15.51，MIT；来源与版本见 `.pstack/VENDORED.md`，逐项引入判定见 `docs/pstack-evaluation.md`），入口 `skills/poteto-mode`。保留件为上游原版、一字不改；本工程不自创方法论。
- **项目薄层**：项目根 `AGENTS.md` 只承载本项目红线与工程事实，并指向 pstack；pstack 与本项目的对应关系在 `docs/pstack-local-mapping.md`（仅映射说明）。
- **失败复盘**：走 pstack 的 /correct 机制；`docs/corrections/` 是其输入素材落点。
