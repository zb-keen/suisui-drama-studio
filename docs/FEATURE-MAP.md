# 功能地图 FEATURE-MAP — 穗穗短剧工坊

> **维护规矩（活文档）：随功能变更同步更新。** 新增/删除/改名任何页面、接口、服务面时，
> 必须在同一提交内更新本文件对应行；验收时以本文件逐面核对（方法论见 `.pstack/` 的 pstack，入口 poteto-mode）。
> 组织口径：面 × 入口 × 消费端（verify-product-surface）。状态列：✅ 已实现 / 🧪 干跑已验 / 🔌 需真实配置才可达。

后端 API 前缀统一 `/api/v1`；前端为 Nuxt 单页工作台（`frontend/app/pages/index.vue`）+ 设置页（`settings.vue`）。

## 1. 基础与账号面

| 面 | 入口 | 输入 | 输出 | 状态 | 归属模块 | 消费端 |
|---|---|---|---|---|---|---|
| 健康检查 | GET /health | — | status/version/timestamp | ✅ | src/index.ts | 部署巡检、前端代理连通性 |
| 访问锁 | GET /auth/status、POST /auth/login、POST /auth/logout | 密码 | 会话 | ✅ | routes/auth.ts、middleware/auth | 前端 AuthLockOverlay、全部 API |
| 静态文件 | GET /static/* | 路径 | 图片/视频文件（immutable 缓存） | ✅ | src/index.ts、utils/paths | 前端、视频上游（经 PUBLIC_BASE_URL/中转签名） |

## 2. 内容生产主链面（原版手点路径，半自动驾驶面）

| 面 | 入口 | 输入 | 输出 | 状态 | 归属模块 | 消费端 |
|---|---|---|---|---|---|---|
| 剧目管理 | GET/POST /dramas、GET/PUT/DELETE /dramas/:id、GET /dramas/stats、PUT /dramas/:id/{characters,episodes} | 剧名/风格/画幅 | 剧目 CRUD | ✅ | routes/dramas.ts | 前端工作台 |
| 集管理 | POST /episodes、PUT/DELETE /episodes/:id | 集号/标题/内容/锁定配置 | 集 CRUD | ✅ | routes/episodes.ts | 前端工作台 |
| 集快照 | GET/POST /episodes/:id/snapshots、POST …/:snapshotId/restore | script/storyboards 快照 | 回滚 | ✅ | routes/episodes.ts、services/snapshots | 前端 |
| 角色管理 | POST /characters、PUT/DELETE /characters/:id | 角色资料/final_prompt/图 | 角色 CRUD（换图登记新版本，见 §3） | ✅ | routes/characters.ts | 前端 |
| 造型卡 | GET/POST /characters/:id/stylings、PUT/DELETE …/:stylingId | 造型描述 | 造型卡 CRUD | ✅ | routes/characters.ts、services/character-stylings | 前端、分镜引用 |
| 场景管理 | POST /scenes、PUT/DELETE /scenes/:id（含 bible，见 §3） | 地点/时间/prompt/bible | 场景 CRUD | ✅ | routes/scenes.ts | 前端 |
| 道具管理 | POST /props、PUT/DELETE /props/:id | 道具资料 | 道具 CRUD | ✅ | routes/props.ts | 前端 |
| 分镜管理 | POST /storyboards、PUT/DELETE /storyboards/:id、GET /episodes/:episode_id/storyboards | 分镜全字段 | 分镜 CRUD | ✅ | routes/storyboards.ts | 前端、全部下游服务 |
| 提示词生成（角色/造型/场景/道具） | POST /{characters,scenes,props}/:id/generate-prompt 等 | 资料 | final_prompt（Agent） | 🔌 | services/final-prompt.ts、agents | 前端、preflight |
| 生图（角色/造型/场景/道具/分镜帧） | POST /{characters,scenes,props}/:id/generate-image、POST /tasks(type=image) | prompt/参考图 | sys_task → 回写业务表 + 登记资产版本 | 🔌 | services/generation.ts | 前端、pipeline assets 步 |
| Agent 对话 | POST /agent/:type/{stream,chat}、GET /agent/:type/debug | message + drama/episode 上下文 | 改写/拆解/提取等 Agent 产出（SSE/JSON） | 🔌 | routes/agent.ts、agents/、mastra | 前端、pipeline rewrite/storyboards 步 |
| 资产提取 | POST /episodes/:id/extract、GET …/extract-status | 集 | characters/scenes/props 三类异步提取状态 | 🔌 | services/extraction.ts | 前端、pipeline extract 步 |
| 视频提示词批量 | POST /episodes/:id/generate-video-prompts、GET …/video-prompts-status | 集 | 逐镜 video_prompt + 批量状态 | 🔌 | services/video-prompts.ts | 前端、pipeline video_prompts 步 |
| 生成任务 | POST /tasks（image/video）、GET /tasks、GET /tasks/:id、DELETE /tasks/:id、POST /tasks/:id/recover、GET /tasks/:id/diagnostics | 生成参数 + storyboard_id | sys_task（queued→processing→completed/failed）；**含阶段 4 preflight 门（422 结构化拒绝）**；2026-12-11 P1/P2 修复：视频唯一入口按 provider 能力契约「首帧优先」路由（实际模式留 sys_task.params.videoMode）、preflight 新增 provider_media_compatibility 项、pipeline resume 保留受阻 stage 重入、video 阶段与 qc 重抽前置 G3 门＋首帧锁定硬校验 | 🔌 | routes/tasks.ts、services/generation.ts、services/task-queue.ts | 前端、batch、pipeline |
| 集生成任务/流水线状态读 | GET /episodes/:id/generation-tasks、GET /episodes/:id/pipeline-status | 集 | 任务与阶段状态 | ✅ | routes/episodes.ts | 前端 |
| 拼接成片 | POST /episodes/:id/merge、GET /episodes/:id/merge(s) | storyboard_ids/burn_subtitles | video_merges 记录 + episodes.video_url；**阶段 4 起只拼 qc passed 镜，未过镜回 skipped** | ✅ | routes/merge.ts、services/ffmpeg-merge.ts | 前端、pipeline merge 步 |
| 字幕导出 | GET /episodes/:id/subtitles?format=srt\|ass | 集 | 整集字幕（优先按句对齐，见 §5） | ✅ | routes/merge.ts、services/subtitle.ts | 前端下载 |
| 剪映草稿导出 | GET /episodes/:id/jianying-draft | 集 | ZIP 草稿 | ✅ | services/jianying-export.ts | 前端下载 |
| 文件上传 | POST /upload/audio | 音频文件 | static/uploads 路径 | ✅ | routes/upload.ts | 前端（音色样本） |

## 3. 阶段 1 · 资产锁定层

| 面 | 入口 | 输入 | 输出 | 状态 | 归属模块 | 消费端 |
|---|---|---|---|---|---|---|
| 资产版本历史 | GET /asset-versions?owner_type=&owner_id=&slot=、GET /asset-versions/:id、POST /asset-versions | owner/slot | 版本列表（旧版保留不删） | ✅🧪 | routes/assetVersions.ts、services/asset-versions.ts | 前端、preflight |
| 自动登记 | 生图回写/手动换图路径内部调用 | local_path | asset_versions 新行（version+1） | ✅🧪 | services/generation.ts（writeBackImageAssets）、routes/characters.ts、routes/scenes.ts | 版本历史面 |
| 场景圣经 | POST/PUT /scenes 的 bible 字段 | 五层 JSON（geometry/materials/lighting/fixed_variable/state_notes） | scenes.bible + scenes.version+1 | ✅🧪 | services/asset-versions.ts | 上下文注入（阶段 2） |
| 分镜钉版 | GET /storyboards/:id/asset-pins、POST …/ensure、PUT …/asset-pins、GET …/resolve-references | 版本 id | pins 落库、按 pins 解析参考图 | ✅🧪 | routes/assetVersions.ts、services/asset-versions.ts | POST /tasks（服务端覆盖前端组装）、preflight |

## 4. 阶段 2 · 全剧圣经层

| 面 | 入口 | 输入 | 输出 | 状态 | 归属模块 | 消费端 |
|---|---|---|---|---|---|---|
| 系列圣经 | GET/PUT /dramas/:id/bible | 世界观/人物弧光/关系/事实 | series_bibles 一行/剧（含 decision_log 审美门决断日志，阶段 5） | ✅🧪 | routes/bible.ts、services/series-bible.ts | preflight、Agent 上下文 |
| 伏笔台账 | GET/POST /dramas/:id/foreshadowings、PUT …/:fid | 描述/埋设集/状态 | planted→paid_off 翻转 + 回收集 | ✅🧪 | 同上 | Agent 上下文、摘要回写 |
| 每集摘要 | GET /episodes/:id/summary | 集 | episode_summaries（auto/manual） | ✅🧪 | 同上 | 前集上下文、pipeline summary 步 |
| 圣经上下文注入 | Agent 动态指令拼装（无独立入口） | dramaId/episodeId | 文本块（圣经+未回收伏笔+前 3 集摘要） | ✅🧪 | services/bible-context.ts、agents/index.ts | script_rewriter、storyboard_breaker |
| 成片自动摘要回写 | 拼接成功钩子（无独立入口） | 集 | 摘要落库 + facts 追加 + 伏笔回收/新埋 | ✅🧪（生产 summarizer 🔌） | services/episode-summary.ts、services/ffmpeg-merge.ts | 摘要面、圣经 facts |

## 5. 阶段 3 · 配音体系层

| 面 | 入口 | 输入 | 输出 | 状态 | 归属模块 | 消费端 |
|---|---|---|---|---|---|---|
| 角色声音档案（定嗓） | GET/PUT/DELETE /characters/:id/voice、POST …/voice/unlock（另有 routes/characters.ts 的 POST/DELETE /:id/voice 参考音频声路，与定嗓独立） | provider/voice_id/params/locked | character_voices 一行/角色；锁定后改绑被拦 | ✅🧪 | routes/voices.ts、services/character-voices.ts | TTS 合成、preflight |
| TTS 适配器 | 服务层接口 TTSProviderAdapter（无 HTTP 入口） | text/voiceId/params | {audioPath, durationSec}；dryrun 占位适配器产静音 WAV | ✅🧪（真实厂商 🔌 待注册） | services/adapters/{types,registry,dryrun-tts}.ts、services/ai.ts（tts 类别） | episode-tts |
| 按集逐句合成 | POST /episodes/:id/tts/synthesize、GET /episodes/:id/lines | 集 | storyboard_lines 逐句行 + assets 音频资产；幂等重跑不新增资产 | ✅🧪 | routes/voices.ts、services/episode-tts.ts | 字幕对齐、质检 dialogue 检查、pipeline tts 步 |
| 按句对齐字幕 | GET /episodes/:id/subtitles/aligned | 集 | cues + SRT（每句落在所属分镜时间窗内：分镜起始偏移＋镜内逐句累加；说话人经 @提及回退＋角色名册前缀消歧后按名取声音档案） | ✅🧪 | routes/voices.ts、services/subtitle.ts（buildAlignedSubtitleCues） | 前端、拼接烧字幕（优先路径） |

## 6. 阶段 4 · 质检与批量编排层 + 双驱动

| 面 | 入口 | 输入 | 输出 | 状态 | 归属模块 | 消费端 |
|---|---|---|---|---|---|---|
| 生成前校验 | GET /episodes/:id/preflight?kind=image\|video | 集 | 逐镜逐项（assets_ready/prompt_complete/bible_consistency）结果 | ✅🧪 | routes/stage4.ts、services/preflight.ts | Agent/前端预检、tasks 门、pipeline |
| 任务创建 preflight 门 | POST /tasks（storyboard_id 时，既有校验之后、建任务之前） | 生成参数 | 不过 → 422 + data.preflight/data.reasons；过 → 正常建任务 | ✅🧪 | routes/tasks.ts | 全部生成入口 |
| 自动质检 | 视频任务成功回写钩子（无独立入口） | 分镜 | qc_status passed/rejected/pending + qc_reason（文件/时长/分辨率/逐句音频四项确定性检查；台词判据在 TTS 未行时记 deferred、整镜落 pending，待 TTS 后复检定判） | ✅🧪 | services/storyboard-qc.ts、services/generation.ts | 拼接门、批量、pipeline qc 步 |
| 人工质检 | PUT /storyboards/:id/qc | status/reason | qc_* 落库（qc_source=manual） | ✅🧪 | routes/stage4.ts | 两审美检查点、前端干预 |
| 质检汇总 | GET /episodes/:id/qc | 集 | passed/rejected/pending 计数 + 逐镜状态 | ✅🧪 | routes/stage4.ts | 前端、Agent |
| 拼接质检门 | POST /episodes/:id/merge（行为变更） | 集 | 只拼 passed 镜；skipped[] 显名（镜号/qc 状态/原因） | ✅🧪 | services/ffmpeg-merge.ts | 成片 |
| 跨集批量队列 | POST /batch/generation、POST /batch/:id/run、GET /batch/:id | drama_id 或 episode_ids[] | batch_jobs rollup（total/generated/qc_passed/qc_rejected/failed）+ items 明细；恢复只续不重生 | ✅🧪 | routes/stage4.ts、services/batch.ts | Agent/CLI |
| 成本账本记账 | sys_task 成功（handle*Complete）与失败（failTask）钩子 | 任务终态 | cost_ledger 一行/任务（失败照样入账；未定价 cost=null、priced=false） | ✅🧪 | services/cost-ledger.ts、services/generation.ts | 成本汇总、pipeline 预算 |
| 价格表 | POST /price-book | service_type/provider/model/unit_price/unit | price_book 行（精确 model 优先、provider 通配兜底） | ✅🧪 | routes/stage4.ts、services/cost-ledger.ts | 记账定价 |
| 成本汇总 | GET /episodes/:id/costs | 集 | 逐镜明细 + 集总成本 + 每过审镜成本（无过审镜 → null + note） | ✅🧪 | routes/stage4.ts | 前端、Agent、预算判断 |
| Pipeline 自动驾驶 | POST /pipeline/episodes/:id/run、GET /pipeline/episodes/:id/run、GET /pipeline/runs/:id | 集 + {max_storyboard_retries, episode_budget, storyboard_gate_all_episodes} | pipeline_runs（stage/status/mode/paused/checkpoints/log）；五道审美门停车（见 §9） | ✅🧪（生产执行器 🔌） | routes/stage4.ts、services/pipeline.ts、services/pipeline-executors.ts | Agent、CLI |
| Pipeline 暂停/接管 | POST /pipeline/runs/:id/pause {by, takeover} | run | paused=1 落库、mode=manual_takeover | ✅🧪 | 同上 | 用户干预 |
| Pipeline 交回/放行 | POST /pipeline/runs/:id/resume {approve, by} | run | 检查点 approve 放行；恢复重读状态、已完成步跳过 | ✅🧪 | 同上 | 用户、Agent |
| Pipeline CLI | backend/scripts/run-episode.ts（--episode/--resume/--pause/--status，--dry-run 造假执行器） | 命令行参数 | run JSON | ✅🧪 | scripts/run-episode.ts | Agent 无头驱动 |

## 7. 配置与运维面

| 面 | 入口 | 输入 | 输出 | 状态 | 归属模块 | 消费端 |
|---|---|---|---|---|---|---|
| AI 服务配置 | GET/POST /ai-configs、GET/PUT/DELETE /ai-configs/:id、POST /ai-configs/test、/ai-providers | text/image/video/tts 配置 | 配置 CRUD + 连通性测试 | ✅ | routes/aiConfigs.ts、services/ai.ts | 全部生成面、pipeline 配置 preflight |
| 百炼快捷配置 | 设置页「百炼快捷配置」卡（一键写入） | 一个百炼 API Key | 文本（通义）/图片（万相图像）/视频（wan3.0-video）/配音（CosyVoice）四线预设配置 | ✅ | frontend settings.vue（bailianQuickConfigs）、adapters/aliyun-image.ts、adapters/aliyun-cosyvoice-tts.ts、adapters/aliyun-wan-video.ts | AI 服务配置（四线默认口径） |
| 风格预设 | GET/POST /style-presets、PUT/DELETE /style-presets/:id | 预设 | CRUD（种子内容寻址升级） | ✅ | routes/stylePresets.ts | 生图/生视频风格注入 |
| Agent 提示词 | GET /prompts、GET/PUT /prompts/:type、POST /prompts/:type/reset | 提示词文件 | 读写/重置 | ✅ | routes/prompts.ts、agents/prompts | Agent 行为 |
| 技能文件 | GET/PUT/POST/DELETE /skills/* | 技能文档 | 文件 CRUD | ✅ | routes/skills.ts | Agent |
| 应用设置 | GET/PUT /settings/{content-language,tours-seen,banned-words} | 设置项 | app_settings | ✅ | routes/settings.ts、services/app-settings.ts | 全局 |
| 存储运维 | GET /storage、GET /storage/orphans、POST /storage/gc、GET/PUT /storage/relay、POST /storage/relay/test | — | 用量/孤儿清理/云中转配置 | ✅ | routes/storage.ts、services/storage-gc.ts、services/media-relay.ts | 运维 |
| 服务端更新 | GET /server-update/state、POST /server-update/{check,apply} | — | 更新状态 | ✅ | routes/serverUpdate.ts、services/server-update.ts | 桌面版/运维 |

## 8. Agent 协作面（非运行时）

| 面 | 入口 | 输入 | 输出 | 状态 | 归属模块 | 消费端 |
|---|---|---|---|---|---|---|
| 方法论脚手架 | `.pstack/`（选择性 vendored pstack v0.15.51，入口 skills/poteto-mode） | 任务 | 按已引入的 pstack 技能/原则/剧本执行的严谨工作流 | ✅ | `.pstack/`（保留件与上游逐字节一致，见 `.pstack/VENDORED.md`；逐项判定见 `docs/pstack-evaluation.md`） | 接手本仓的 agent |
| 项目专属薄层 | 项目根 `AGENTS.md` | — | 本项目红线 + 工程事实 + pstack 指针 | ✅ | AGENTS.md | 接手本仓的 agent |
| 本地映射说明 | `docs/pstack-local-mapping.md` | — | pstack 件 ↔ 本项目落点、红线 ↔ 既有强制者对照 | ✅ | docs/pstack-local-mapping.md | agent、/correct |
| 失败复盘素材 | `docs/corrections/` | 踩坑/纠正记录 | /correct 的归类与升格处置输入 | ✅ | docs/corrections/ | pstack /correct |

## 9. 阶段 5 · 人工审美门层（双模式共用同一状态与决断记录）

| 面 | 入口 | 输入 | 输出 | 状态 | 归属模块 | 消费端 |
|---|---|---|---|---|---|---|
| 审美门状态机 | 服务层（pipeline 内部调用，无独立入口） | gate_type（G0_outline/G1_visual_lock/G2_voice_lock/G3_first_storyboards/G4_final_review）+ scope | aesthetic_gates 一行/轮（awaiting→approved/approved_with_notes/rejected）；开门幂等、驳回开新轮 round+1 | ✅🧪 | services/aesthetic-gates.ts、services/pipeline.ts | pipeline 五处停车点 |
| 待决断包构建 | 服务层 buildGatePacket（开门时自动构建/刷新） | drama/episode 现行落库状态 | packet{summary, materials[], warnings[]}（G2 另含逐角色候选 characters[]） | ✅🧪 | services/aesthetic-gates.ts | 决断界面、Agent |
| 门列表/详情 | GET /gates?drama_id=&episode_id=&status=&gate_type=、GET /gates/:id | 过滤条件 | 门列表 / 待决断包详情 | ✅🧪 | routes/gates.ts | 前端决断面板、Agent |
| 手动开门 | POST /gates/open | gate_type/drama_id/episode_id | 门（已有 awaiting 时返回同一门并刷新包） | ✅🧪 | routes/gates.ts | 半自动立项呈报（G0 等） |
| 决断（双模式共用） | POST /gates/:id/decide | decision（approved/approved_with_notes/rejected）+ by + notes（后两者必填）+ selections（G2） | 决断落库；G2 selections 落定嗓并锁定；驳回置关联 run needs_attention；回写圣经决断日志 | ✅🧪 | routes/gates.ts、services/aesthetic-gates.ts | 前端决断面板、Agent、pipeline resume |
| 界面决断面板 | 工作台集页顶部 GateDecisionPanel（轮询待决断门） | 同上决断接口 | 待决断包呈现（图/音频试听/视频/文本）＋三决断入口＋G2 候选单选；决断后自动 resume 交回 | ✅🧪 | frontend/app/components/episode/GateDecisionPanel.vue、composables/useApi.ts（gateAPI/pipelineAPI） | 用户（半自动） |
| 圣经决断日志 | GET /dramas/:id/bible 的 decision_log 字段 | 每次决断自动追加 | 条目{gate_id, gate_type, round, episode_id, decision, by, notes, at}（只追加） | ✅🧪 | services/series-bible.ts（appendBibleDecisionLog） | 决断追溯、Agent 上下文 |
