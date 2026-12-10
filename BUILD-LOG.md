# BUILD-LOG

## 阶段 0（基线改造）— 2026-12-10

做了什么：
1. **git 初始化**：确认根 `.gitignore` 已排除 `node_modules/` 与 `data/static/` 等产物（另有 frontend/backend 各自的 `.gitignore` 排除 `.nuxt/`、`dist/`）；`git init`，本地仓库级身份 `user.name=suisui-studio`、`user.email=studio@local`；首次提交 356 个文件、0 个 node_modules 文件入仓。
2. **改名**：根 `package.json` name → `suisui-drama-studio`（description 同步改「穗穗短剧工坊」）；`backend/package.json` → `suisui-drama-studio-backend`；`frontend/package.json` → `suisui-drama-studio-frontend`。前端用户可见品牌「火宝短剧 / Huobao Shorts / Huobao Drama」逐处改为「穗穗短剧工坊 / Suisui Drama Studio」：`frontend/nuxt.config.ts`（页面 title）、`frontend/app/layouts/default.vue`（logo alt 与品牌名）、`frontend/app/locales/{zh,en,ja,ko}.json`（app.title 与欢迎语）、`frontend/app/components/AuthLockOverlay.vue`（英文解锁文案）。`README.md` 顶部加一行：本项目基于 huobao-drama（chatfire-AI）改造，许可证 CC BY-NC-SA 4.0；原 `LICENSE` 文件未动。后端日志/注释、以及设置页中作为第三方服务名的「火宝/Huobao API Key」（Firemux 通道）字样按口径未改。
3. **换端口**：后端默认端口 5679 → 5680、前端 dev 端口 3013 → 3014。全仓（排除 node_modules/.git/dist）以词边界 grep 复核，旧端口 5679/3013 已无残留（CI 中的 15679 为独立测试端口，未动）。改动点：`backend/src/index.ts`（PORT 默认值、CORS origin）、`backend/.env.example`、`frontend/nuxt.config.ts`（/api 与 /static 代理 target → 5680）、`frontend/package.json`（dev --port 3014）、`Dockerfile`、`docker-compose.yml`，以及 README 系列、CLAUDE.md、CONTRIBUTING.md 中的端口说明文字、`backend/tests/security-hardening.test.ts` 中的示例 URL。
4. **启动冒烟**：后端 `npm run start`（5680，`/api/v1/health` 返回 200）；前端 `npm run dev`（3014 返回 200，且经前端代理 `http://localhost:3014/api/v1/health` 返回 ok，证明前后端连通）；无头 Chromium 截图首页存 `BUILD-evidence/stage0-home.png`（截图中可见左上角品牌与欢迎弹窗「欢迎使用穗穗短剧工坊」）；截图后按精确 PID kill 前后端进程（后端 node 3744 及其父链 3723/3722、前端 node 4225 及其父链 4224/4205），复核 5680/3014 端口均已释放。

验收证据：
- 后端 typecheck：`cd backend && npm run typecheck`（tsc --noEmit）→ 通过，exit 0。
- 前端测试：`cd frontend && npm test` → 21 tests，pass 21 / fail 0。
- 截图：`BUILD-evidence/stage0-home.png`（85,442 bytes）。
- 首次提交 commit hash：`b2efc39c2bd0a4389b3edfcffbfbc65d4045e1a3`（message：`baseline from huobao-drama + 阶段0: rename to suisui-drama-studio, ports 5680/3014`）。

遇到的问题：
- 首次启动前端失败：整树副本的 `frontend/node_modules` 缺失多个包的 `data/` 子目录（如 `node-releases/data/processed/envs.json`、`caniuse-lite/data/*`、`@babel/compat-data/data/*`），Nuxt 启动报 `Cannot find module 'node-releases/data/processed/envs.json'`。已用 `rsync -a --ignore-existing` 从原版（hidden_files/huobao-drama，只读、未改动）补齐 frontend 与 backend 两处 node_modules 的缺失文件后，前端正常启动。node_modules 不入仓，此修复不影响提交内容。

## 阶段 1（资产锁定层）— 2026-12-10

做了什么：
1. **资产版本表**：新增 `asset_versions`（owner_type=character/styling/scene、owner_id、slot、version、local_path、final_prompt、provider、model、source_task_id、created_at；(owner,slot,version) 唯一）。slot 分工：character=main_portrait（定妆主图，可扩展 expression 等）、styling=styling_portrait（造型件）、scene=scene_main。同一 (owner,slot) 新图 version+1、旧版保留不删；同路径重复登记幂等返回已有版本。
2. **自动登记**：`writeBackImageAssets` 在实际回写角色/造型/场景业务表时同步登记新版本（被更新任务顶掉的回写不登记）；手动换图路径（PUT /characters/:id、PUT 造型卡、PUT /scenes/:id 的 image_url 变更）同样登记——造型/服装变更即新版本、旧版可回溯。
3. **场景圣经**：scenes 加 `bible`（JSON 文本，五层 geometry/materials/lighting/fixed_variable/state_notes，写入时只保留已知层、允许为空）与 `version` 计数（bible 更新或场景图新版本登记时 +1）；场景图走 asset_versions（owner_type=scene）。POST/PUT /scenes 均可传 bible。
4. **分镜引用钉死**：新增 `storyboard_asset_pins`（storyboard_id、asset_version_id、role，另存 owner_type/owner_id/slot 便于改钉定位）。POST /tasks 带 storyboard_id 时：尚无 pins 则把当时各引用资产（分镜 scene_id + storyboard_characters，造型卡优先于角色主图）的当前版本钉入（请求可显式带 asset_version_ids/pins 并逐个校验）；已有 pins 则在服务端按 pins 解析参考图并覆盖前端组装（图片任务 reference_images、视频任务 reference_image_urls 均被覆盖），不再取最新版。前端零改动（原已传 storyboard_id）。
5. **查询/改钉 API**：GET /asset-versions?owner_type=&owner_id=&slot=（版本历史）、GET /asset-versions/:id（指定版本）、POST /asset-versions（手动登记）；GET /storyboards/:id/asset-pins、POST …/asset-pins/ensure、PUT …/asset-pins（改钉=显式换版本，更新 updated_at）、GET …/resolve-references。

改了哪些文件：
- `backend/src/db/schema.ts`（assetVersions/storyboardAssetPins 两表 + scenes.bible/version）
- `backend/src/db/sqlite-schema.ts`（两表 DDL 与索引 + scenes 旧库补列）
- `backend/src/services/asset-versions.ts`（新增：版本登记/查询、场景圣经、钉版/改钉/按 pins 解析）
- `backend/src/routes/assetVersions.ts`（新增：版本与 pins API）
- `backend/src/services/generation.ts`（writeBackImageAssets 回写后登记版本）
- `backend/src/routes/tasks.ts`（任务创建时钉版 + 服务端按 pins 覆盖参考图）
- `backend/src/routes/characters.ts`（角色/造型换图登记新版本）
- `backend/src/routes/scenes.ts`（bible 写入/更新 + 场景换图登记）
- `backend/src/index.ts`（挂载新路由）
- `backend/scripts/stage1-dryrun.ts`（新增：本地干跑脚本，不调任何外部 API）

验收证据：
- 干跑：`cd backend && npx tsx scripts/stage1-dryrun.ts` → 14/14 断言 pass，证据 `BUILD-evidence/stage1-dryrun.json`。覆盖：角色 v1 登记→分镜钉 v1→登记 v2/v3（v3 经真实 writeBackImageAssets 回写自动登记）→解析仍返回 v1→显式改钉 v2 后解析返回 v2；造型回写登记 v1＋手动 v2 历史完整、带造型分镜优先钉造型版；场景 bible 五层写入（version 1→2）、场景图两版历史完整（version 随登记推进到 4）、已钉分镜解析仍为场景 v1 且排第一；按 id 取指定版本可回溯。
- 后端 typecheck：`npm run typecheck` → 通过，exit 0。
- 后端测试：`npm test` → 110 tests，pass 110 / fail 0。
- 前端测试：`cd frontend && npm test` → 21 tests，pass 21 / fail 0（前端无改动）。

遗留/说明：
- **远程推送待授权，本地提交待推送**：GitHub 私有仓 zb-keen/suisui-drama-studio 已建，但 Muse 的 GitHub 应用尚未拿到该仓访问权，本阶段只做本地 git 提交，未配置 remote、未推送。
- pins 只覆盖 character/styling/scene 三类资产；道具（props）未纳入版本表（按本阶段规格 owner_type 三类），分镜道具参考图仍走原前端组装，待后续阶段评估。
- 已有历史图片（阶段 1 之前生成的 characters.image_url 等）未做存量回填登记，首次钉版时若资产尚无版本记录则该资产不钉（与原无参考图行为一致）；新生成/换图自本阶段起自动登记。

## 阶段 2（全剧圣经层）— 2026-12-10

做了什么：
1. **圣经实体**：新增三表——`series_bibles`（drama_id 唯一、worldview 世界观、character_arcs 人物弧光 JSON、relationships 关系 JSON、facts 已发生事实 JSON 数组、created_at/updated_at）、`foreshadowings` 伏笔台账（drama_id、description、planted_episode_id、status=planted/paid_off、payoff_episode_id、created_at/updated_at）、`episode_summaries`（episode_id 唯一、summary、key_facts JSON、source=auto/manual、created_at）。API（风格与现有 routes 一致，JSON 字段返回时已解析）：GET/PUT `/dramas/:id/bible`（PUT 未传字段保留原值）、GET/POST `/dramas/:id/foreshadowings`（GET 可 `?status=` 过滤）、PUT `/dramas/:id/foreshadowings/:fid`（含状态翻转回收）、GET `/episodes/:id/summary`。
2. **上下文注入**：新增 `backend/src/services/bible-context.ts`，`buildBibleContext(dramaId, episodeId)` 产出文本块：圣经要点（世界观/弧光/关系/已发生事实）＋未回收伏笔清单（标注埋设集号）＋前集摘要（按集序取当前集之前，最近 3 集全文＋关键事实、更早的只列标题行）。接入点为 `agents/index.ts` 的 `buildInstructions` 动态拼装：按 RequestContext 的 dramaId/episodeId 在服务端拼装，仅注入 `script_rewriter`（剧本改写）与 `storyboard_breaker`（分镜拆解）两个 Agent，不依赖前端传参；无圣经返回空块、读取失败降级为空块，均不报错。
3. **每集完成自动摘要回写**：`ffmpeg-merge.ts` 在成片拼接成功回写 `episodes.video_url` 后异步挂钩 `generateEpisodeSummary(episodeId, summarizer?)`（`backend/src/services/episode-summary.ts`），异常只记日志、绝不影响拼接。summarizer 可注入；生产实现复用现有文本模型路径（agents 新增一次性纯文本调用 `generatePlainText`，同一 getModel 解析口径）产出结构化 `{summary, key_facts[], foreshadowing_planted[], foreshadowing_paid_off[]}` 并解析 JSON。落库动作：摘要落 `episode_summaries`（source=auto）、key_facts 去重追加进圣经 facts（圣经不存在时自动建空圣经承载）、planted 去重登记伏笔台账、paid_off 按描述/id 把未回收伏笔翻转为 paid_off 并记回收集。summarizer 不可用（无文本配置/调用失败）时落 source=manual 的空摘要并打日志，留待人工补录。

改了哪些文件：
- `backend/src/db/schema.ts`（seriesBibles/foreshadowings/episodeSummaries 三表）
- `backend/src/db/sqlite-schema.ts`（三表 DDL + drama_id/episode_id 唯一索引 + 伏笔 (drama_id,status) 索引）
- `backend/src/services/series-bible.ts`（新增：圣经 CRUD、facts 追加、伏笔台账增改与回收翻转、摘要读写）
- `backend/src/services/bible-context.ts`（新增：上下文文本块拼装）
- `backend/src/services/episode-summary.ts`（新增：摘要生成/回写，summarizer 可注入 + 生产实现）
- `backend/src/routes/bible.ts`（新增：圣经/伏笔/摘要 API）
- `backend/src/index.ts`（挂载 bibleApp）
- `backend/src/agents/index.ts`（buildInstructions 注入圣经上下文；新增 generatePlainText 一次性文本调用）
- `backend/src/services/ffmpeg-merge.ts`（拼接成功点挂摘要钩子）
- `backend/scripts/stage2-dryrun.ts`（新增：本地干跑脚本，假 summarizer、零外部 API）

验收证据：
- 干跑：`cd backend && npx tsx scripts/stage2-dryrun.ts` → 13/13 断言 pass，证据 `BUILD-evidence/stage2-dryrun.json`。覆盖：造剧＋圣经（含 1 条伏笔）→第 1 集假 summarizer 跑钩子→摘要落库（source=auto）、facts 追加且原事实保留、原伏笔按 payoff 翻转 paid_off＋回收集正确、摘要新埋伏笔同步进台账→第 2 集 buildBibleContext 含世界观/新事实/未回收伏笔/第 1 集摘要全文且不含已回收伏笔→无圣经的剧返回空块不抛错→summarizer 抛错时落 source=manual 空摘要且不抛错。
- 启动冒烟：临时 SQLite＋临时端口 5699 启动后端，`/api/v1/health` 200；三条新路由均返回应用自身 JSON（空库下为 404「剧目不存在/集不存在」），证明路由已挂载；验后按精确 PID 停服、端口已释放。
- 后端 typecheck：`npm run typecheck` → 通过，exit 0。
- 后端测试：`npm test` → 110 tests，pass 110 / fail 0。
- 前端测试：`cd frontend && npm test` → 21 tests，pass 21 / fail 0（前端无改动）。

推送状态记录（主线交办代记）：
- 阶段 0/1 源码首推已尝试，push_files 返回 403 Resource not accessible by integration（读权限通、写权限未通），待主线修复 GitHub 应用写权限后再推，本地提交不受影响。本阶段同样只做本地 git 提交，未配 remote、未 push。

遗留/说明：
- 生产 summarizer 的真实模型调用未在本地验证（红线：不调外部生成 API、不填真实 Key）；其路径复用 agents 的 getModel 解析，待有可用文本配置的环境由真实成片拼接自然触发验证。无配置时走 manual 空摘要兜底，已干跑覆盖失败分支。
- episode_summaries 按规格只有 created_at（无 updated_at），重跑摘要时覆盖 summary/key_facts/source、保留首次 created_at。
- 伏笔回收匹配口径：paid_off 条目按「伏笔 id 或埋设时的原描述」精确匹配未回收行；模型若改写描述将匹配不上（台账保持 planted，可人工在台账 API 翻转），后续阶段可考虑模糊匹配。

## 阶段 3（配音体系层）— 2026-12-10

做了什么（全部落点为服务层＋REST API，无任何逻辑只存在于前端；前端零改动）：
1. **角色声音档案（定嗓）**：新增 `character_voices` 表（character_id 唯一、provider＋voice_id 绑定、params 参数 JSON、locked 锁定标志、audition_records 试镜记录 JSON 可空占位、created_at/updated_at）。服务 `character-voices.ts`：locked=1 后 provider/voice_id/params 任一变更被拦，必须先显式解锁（POST unlock 或 upsert 传 unlock=true）才能改绑，变更刷新 updated_at。与原 `characters.voice_audio_url`（参考音频声路）相互独立、互不影响。API：GET/PUT/DELETE `/characters/:id/voice`、POST `/characters/:id/voice/unlock`。
2. **TTS 适配器接口**：adapters/types.ts 新增 `TTSProviderAdapter`（synthesize({text, voiceId, params}) → {audioPath, durationSec, status}，按「编排器可程序化调用、无 UI 依赖」设计）；registry.ts 新增 `ttsAdapters` 注册表＋`getTTSAdapter`（不支持的 provider 抛错 fail-closed）。先行实现 `dryrun-tts` 占位适配器：不调任何外部 API、无需 Key，按文本长度（约 4.5 字/秒、受 params.speed 调制）估算时长，在 STORAGE_ROOT/tts 生成对应时长静音 WAV。`ai_service_configs` 的 tts 类别已支持：`services/ai.ts` 的 ServiceType 增加 `tts`、officialProviders 增加 `tts: ['dryrun']`，text/image/video 逻辑未动。
3. **台词逐句音频资产**：新增 `storyboard_lines` 表（storyboard_id＋line_index 唯一、speaker/character_id、text、voice 快照、idempotency_key、audio_asset_id、duration_sec、status）。编排服务 `episode-tts.ts` 的 `synthesizeEpisodeAudio(episodeId)`：按分镜序用现有 `extractDialogueFromDescription` 口径逐镜提取台词→说话角色按名匹配本剧角色并取引声音档案绑定（无档案用默认 provider＋占位 voice_id、旁白用 narrator-default）→逐句调用适配器→音频落 assets 表（type=audio、category=tts_line、挂 storyboard_id/episode_id/drama_id）。幂等键＝sha256(文本|provider|voice_id|参数 JSON)，同句未改动重跑直接复用、不新增资产。API：POST `/episodes/:id/tts/synthesize`（返回逐句汇总）、GET `/episodes/:id/lines`。
4. **字幕对齐生成**：subtitle.ts 新增 `buildAlignedSubtitleCues`——由台词文本＋每句 TTS 时长逐句累加时间轴（start=前句时长之和、end=start+本句时长，天然单调不重叠）；原 `buildEpisodeSubtitleCues`（正则提取＋按字数比例硬切）保留兼容。拼接链路口径：ffmpeg-merge 烧字幕与 merge 路由字幕下载均优先走对齐路径（`getEpisodeAlignedCues`，本集逐句音频齐全时生效），未合成齐时回退旧比例切分。API：GET `/episodes/:id/subtitles/aligned`（cues＋SRT）。

改了哪些文件：
- `backend/src/db/schema.ts`（characterVoices/storyboardLines 两表）
- `backend/src/db/sqlite-schema.ts`（两表 DDL + 索引）
- `backend/src/services/adapters/types.ts`（TTSProviderAdapter 接口与输入/输出类型）
- `backend/src/services/adapters/dryrun-tts.ts`（新增：干跑占位适配器，静音 WAV）
- `backend/src/services/adapters/registry.ts`（ttsAdapters 注册表 + getTTSAdapter）
- `backend/src/services/ai.ts`（ServiceType 增加 tts、officialProviders.tts=['dryrun']）
- `backend/src/services/character-voices.ts`（新增：定嗓 CRUD + 锁定/解锁）
- `backend/src/services/episode-tts.ts`（新增：按集合成编排 + 对齐字幕读取）
- `backend/src/services/subtitle.ts`（新增 buildAlignedSubtitleCues，原函数保留）
- `backend/src/services/ffmpeg-merge.ts`、`backend/src/routes/merge.ts`（拼接/字幕下载优先对齐路径）
- `backend/src/routes/voices.ts`（新增：声音档案/合成/台词行/对齐字幕 API）
- `backend/src/index.ts`（挂载 voicesApp）
- `backend/tests/official-provider-adapters.test.mjs`（一处断言更新，见遗留说明）
- `backend/scripts/stage3-dryrun.ts`（新增：本地干跑脚本，零外部 API）

验收证据：
- 干跑：`cd backend && npx tsx scripts/stage3-dryrun.ts` → 11/11 断言 pass，证据 `BUILD-evidence/stage3-dryrun.json`（external_api_called=false）。覆盖：造剧/双角色定嗓锁定→锁定后改绑被拦且绑定未变→tts 类别配置可识别→一集 2 镜 4 句（穗穗 2、师父 1、旁白 1）按集批量合成全成→每句有音频资产、挂对分镜、占位 WAV 落盘、时长均为正（3.111/3.21/2/2.222s）→台词行引用各自定嗓 voice_id→同集重跑幂等（synthesized=0、reused=4、资产数 4→4）→对齐字幕 4 条＝台词句数、时间轴 [0,3.111][3.111,6.321][6.321,8.321][8.321,10.543] 单调不重叠→显式解锁后改绑成功且 updated_at 刷新。
- 启动冒烟：临时 SQLite＋临时端口 5699 启动后端，`/api/v1/health` 200；新路由 GET /characters/1/voice、GET /episodes/1/lines 均返回应用自身 JSON 404（空库口径），证明路由已挂载；验后按精确 PID 停服、端口已释放。
- 后端 typecheck：`npm run typecheck` → 通过，exit 0。
- 后端测试：`npm test` → 110 tests，pass 110 / fail 0。
- 前端测试：`cd frontend && npm test` → 21 tests，pass 21 / fail 0（前端无改动）。

遗留/说明：
- 测试断言一处更新：`official-provider-adapters.test.mjs` 原断言 registry 不得出现 `ttsAdapters`（对应原项目「移除 TTS」旧口径），与阶段 3 正式引入 TTS 注册表冲突，已改为保留 fail-closed 精神的断言（registry 须含 `Unsupported tts provider` 抛错路径）。其余断言未动。
- dryrun 适配器只产静音占位与估算时长，不出真声；真实 TTS 厂商适配器后续按同一 `TTSProviderAdapter` 接口注册、在 officialProviders.tts 中扩展 provider 名即可，编排/字幕链路无需改动。
- 角色无声音档案时合成不报错：用默认 provider（dryrun）＋`unassigned-<角色名>` 占位 voice_id 落行快照，便于后续补定嗓后按幂等键差异重合成；旁白固定 `narrator-default`。
- 台词行以 (storyboard_id, line_index) 定位：分镜 description 改动导致句序/文本变化时，旧行按新文本与新幂等键覆盖更新并重新生成资产，旧音频资产保留在 assets 表不删（与资产版本「旧版保留」口径一致）。
- 对齐字幕的时间轴为全集逐句时长累加（从 0 起），与成片逐镜时长口径不同：拼接烧字幕在本集音频齐全时以对齐轴为准；若后续阶段把逐句音频真正混入成片音轨，两轴自然一致，此差异届时消除。

## 阶段 4（质检与批量编排层 + 双驱动编排）— 2026-12-10（本工程收官阶段）

做了什么（五块，全部落点为服务层 + REST API + CLI，前端零改动）：

1. **生成前校验（preflight）**：新增 `backend/src/services/preflight.ts`——按镜三项确定性检查：assets_ready（分镜引用资产有图且已钉版 storyboard_asset_pins）、prompt_complete（video_prompt/image_prompt 非空 + 引用资产 final_prompt 非空）、bible_consistency（系列圣经存在、分镜角色在本剧资产表内、有台词角色已定嗓）。API：GET /episodes/:id/preflight 返回逐镜逐项结果。任务创建接入：POST /tasks 在既有请求/音色校验之后、建任务之前过门，不过返回 **422 + data.preflight/data.reasons 结构化原因**、不建任务（门位置选在既有校验之后，是为了不改变原有 400 校验口径，见下方断言变更说明）。
2. **分镜质检状态流**：storyboards 加 qc_status（pending/passed/rejected）/qc_reason/qc_source（auto/manual）/qc_at 四列（新库 DDL + 旧库补列）。自动质检 `services/storyboard-qc.ts`：视频任务成功回写后（generation.ts handleVideoComplete 钩子）跑四项确定性检查——视频文件存在、实际时长在预期 [0.5×, 2×] 区间、分辨率长边达本集档位下限、有台词镜逐句音频已合成——自动置 passed/rejected + 原因；probe 可注入。人工质检 API：PUT /storyboards/:id/qc（qc_source=manual）+ GET /episodes/:id/qc 汇总。拼接改造：`ffmpeg-merge.mergeEpisodeVideos` 只纳入 qc_status=passed 的镜，有视频但未过审的镜列入返回值 `skipped[]`（镜号/qc 状态/原因），merge 路由随响应返回，不静默混入；返回值由 mergeId 改为 {mergeId, skipped}（唯一调用方 routes/merge.ts 已同步）。
3. **跨集批量队列**：新增 batch_jobs/batch_items 两表 + `services/batch.ts`：POST /batch/generation（drama_id 或 episode_ids[]）建批并推进、POST /batch/:id/run 续跑、GET /batch/:id rollup（total/generated/qc_passed/qc_rejected/failed + items 明细）。复用 sys_task 纪律：执行器可注入（生产包 generateVideo + sys_task 轮询；干跑造假完成）；item 已有 task_id 时只续轮询、**恢复只续不重生**；每 item 生成后自动触发质检再落 qc_passed/qc_rejected。
4. **成本账本**：新增 price_book（service_type+provider+model 定价、model 可空为 provider 通配、per_task/per_second）与 cost_ledger（sys_task_id 唯一）两表 + `services/cost-ledger.ts`：generation.ts 的 failTask 与三处成功回写（图片 URL/ base64、视频完成）都调 recordTaskCost——**失败抽卡照样入账**；价格未知 cost=null 且 priced=false（不假装 0 元）；记账幂等且内部全捕获、不拖垮生成主流程。汇总 API：GET /episodes/:id/costs 返回逐镜明细 + 集总成本（已定价行合计，未定价以 unpriced_count 显名）+ 「每过审镜成本」= 总成本 ÷ 已过审镜数（无过审镜返回 null 并在 note 注明）；POST /price-book 登记单价。
5. **双驱动编排入口**：见下节专述。

改了哪些文件（新增）：
- `backend/src/services/preflight.ts`、`storyboard-qc.ts`、`batch.ts`、`cost-ledger.ts`、`pipeline.ts`、`pipeline-executors.ts`
- `backend/src/routes/stage4.ts`（preflight/质检/批量/成本/pipeline 全部 REST 入口，index.ts 挂载）
- `backend/scripts/pipeline-dryrun-executors.ts`（干跑执行器，CLI 与干跑脚本共用）、`backend/scripts/run-episode.ts`（CLI）、`backend/scripts/stage4-dryrun.ts`
- 文档面：`docs/FEATURE-MAP.md`、`docs/ARCHITECTURE.md`、`AGENTS.md`（项目根）、`docs/rules-enforcement-map.md`、`docs/corrections/`（README + 3 条种子记录）

改了哪些文件（修改）：
- `backend/src/db/schema.ts`、`backend/src/db/sqlite-schema.ts`（storyboards 质检四列 + price_book/cost_ledger/batch_jobs/batch_items/pipeline_runs 五表 + 旧库补列）
- `backend/src/services/generation.ts`（failTask/成功回写记账钩子 + 视频完成自动质检钩子）
- `backend/src/services/ffmpeg-merge.ts`、`backend/src/routes/merge.ts`（质检门 + skipped 返回）
- `backend/src/routes/tasks.ts`（preflight 门接入）
- `backend/tests/voice-reference-generation.test.ts`（一处夹具补齐 + 一处子用例拆分，见遗留说明）

### Agent 无头驱动（双模式口径，用户补正定版）

**定位**：自动＝把整个应用的流转交给 Muse（Agent）驱动；半自动＝用户本人亲自操作本工程做内容。半自动不是残缺的查看模式——原版界面逐步手点的完整产出路径保持完整可用；自动驱动的必须是同一条流转，不许另起一套。

- **同一条流转的保障方式**：① 同一服务层——pipeline 每步的生产执行器（`pipeline-executors.ts`）调的就是界面手点走的同一组服务函数（agents 改写/拆解、extraction、generation 的 sys_task 状态机、video-prompts、episode-tts、ffmpeg-merge、episode-summary），状态落同一批表；② 前端零改动且前端测试 21/21 全过；③ 原有手点路径（全部原版路由）未删改，仅 POST /tasks 新增 preflight 门、merge 新增质检门两个「闸」，闸对两种驾驶方式一视同仁。
- **自动模式落点**：`services/pipeline.ts` runner + REST（POST /pipeline/episodes/:id/run、GET 状态、POST /pipeline/runs/:id/resume）+ CLI（`backend/scripts/run-episode.ts`，--episode/--resume/--pause/--status，--dry-run 用造假执行器）。步骤链：改写→提取→资产→**【检查点1：资产定版 awaiting_asset_approval】**→分镜→视频提示词→生视频→TTS→自动质检→自动重抽→拼接→摘要回写→**【检查点2：成片终审 awaiting_final_review】**→completed。只有这两处停等，其余自动推进。运行状态落 pipeline_runs 表（episode_id/stage/status/checkpoints/options/log/updated_at）。
- **自动重抽口径**：质检驳回镜自动重排生成（清旧视频与 qc 态、走同一生成函数、重合成 TTS、重质检），上限＝单镜重试 N 次（options.maxStoryboardRetries，默认 2）或集成本账本达预算上限（options.episodeBudget），先到先停；停后置 needs_attention 并把逐镜原因汇总进 run.error。
- **配置缺失不崩**：生产执行器启动前 checkProductionConfig（text/image/video 启用配置），缺失以结构化原因落 run.status=failed（stage=preflight），不抛崩。
- **中途切换（双模式核心）**：pipeline_runs 加 mode（auto/manual_takeover）/paused/paused_by 控制字段。自动跑着的活可 pause（REST POST /pipeline/runs/:id/pause 或 CLI --pause，takeover 标记人工接管），runner 在步与步之间重读落库的 paused 标志停下；人用现有常规 API/服务手动完成某步后 resume 交回——runner 每步执行前做幂等完成性检查（isStepComplete 重读当前状态：script_content/资产图/分镜/video_prompt/video_url/台词行/ qc/成片/摘要逐项判定），已落库的步跳过不重跑。反向：手点进行中的集 POST /pipeline/episodes/:id/run 直接建 run，完成性检查从第一个未完成步接着跑，不从头重来。
- **干跑证据**：`BUILD-evidence/stage4-dryrun.json`（17/17 pass，external_api_called=false），其中 E 组＝整集 pipeline 双检查点 + 自动重抽双上限，F 组＝双模式切换两组断言（F1：自动起跑→assets 后 pause 落库→同一服务函数手动完成 storyboards 步→resume 后该步计数仍为 1 未重跑→completed；F2：先手动完成 rewrite/extract 两步→run 自动跑→log 含两步 skip、assets 为第一个被执行的步）。CLI 另行冒烟：临时库 --episode 干跑→检查点1→--resume --approve→检查点2→--resume --approve→completed，--pause 对已终结 run 正确拒绝。

### 仓内 agent 协作脚手架与活文档（用户补正三条的落点）

- **双模式定位**：已按上节口径写进实现与文档（本节 + docs/ARCHITECTURE.md §4 + docs/FEATURE-MAP.md §6）。
- **活文档**：`docs/FEATURE-MAP.md`（全应用面×入口×消费端清单，含四阶段全部新增面，逐项对着 routes/services 列）与 `docs/ARCHITECTURE.md`（Mermaid 组件图/数据流/流水线状态机/双驾驶员解耦/数据表总览），两文件头均写明「随功能变更同步更新」维护规矩。
- **脚手架**：项目根 `AGENTS.md`（红线 6 条 + 干活规矩 + 规格→验收编译工序 + 阶段验收三件套）；`docs/rules-enforcement-map.md`（14 条规矩逐条标强制者，2 条显名仅文字自觉并列升格候选）；`docs/corrections/`（README 定义「记录→定期挖矿→回写规则」回路与五节格式；种子记录 3 条：成本绑死网关、任务状态只存内存、字幕正则硬切，均注明来源为研读原版的发现、作为本工程禁区档案，且各自处置已与阶段 3/4 的实际修复对上账）。

### 规格 → 验收对账表（阶段 4 本身，按 AGENTS.md 编译工序）

| 规格条目 | 验收证据 |
|---|---|
| preflight 三项检查 + 独立 API | stage4-dryrun A1；GET /episodes/:id/preflight（routes/stage4.ts） |
| 任务创建接入、不过拒绝 + 结构化原因 | stage4-dryrun A2（422 + reasons + sys_task 数不变，走真实 tasks 路由） |
| storyboards 质检四列 + 自动质检四项确定性检查 | schema/sqlite-schema 补列；B1（批量后自动质检落 passed）、E2（时长出区间被驳） |
| 人工质检 API（两审美检查点落点） | PUT /storyboards/:id/qc；D1 用人工判定驱动拼接门 |
| 拼接只纳入 passed、未过镜 skipped 显名 | stage4-dryrun D1（真 ffmpeg 小片拼接完成 + skipped 含驳回镜） |
| 批量队列多集排队 + rollup + 恢复只续不重生 | stage4-dryrun B1（两集 completed、qc_passed=2）；batch.ts task_id 续跑口径 |
| 成本账本成功/失败双记账、未定价 priced=false | stage4-dryrun C1/C2 |
| 每过审镜成本算术、无过审镜返回 null 注明 | stage4-dryrun C3/C4 |
| pipeline 步骤链 + 检查点1/2 暂停与 approve 续跑 | stage4-dryrun E1/E2/E3；CLI 冒烟全程 |
| 自动重抽双上限（重试 N 次 / 预算）先到先停 → needs_attention | stage4-dryrun E4（预算）/E5（重试） |
| 配置缺失结构化失败不崩 | pipeline.ts checkProductionConfig 落 run（代码路径；干跑执行器 requiresConfig=false 不触发） |
| 双模式切换：pause→手动完成→resume 跳步 | stage4-dryrun F1a/F1b/F1c |
| 双模式切换：手点进度交自动从第一个未完成步续跑 | stage4-dryrun F2 |
| 干跑证据落盘、external_api_called=false | BUILD-evidence/stage4-dryrun.json（17/17） |
| 活文档两份 + 脚手架四件 | docs/FEATURE-MAP.md、docs/ARCHITECTURE.md、AGENTS.md、docs/rules-enforcement-map.md、docs/corrections/（本节留痕） |
| typecheck / 后端 test / 前端 test 全过 | 本段验收证据 |

验收证据：
- 干跑：`cd backend && npx tsx scripts/stage4-dryrun.ts` → 17/17 断言 pass，证据 `BUILD-evidence/stage4-dryrun.json`。覆盖：preflight 拦缺图镜（服务层 + 路由 422）→批量两集 rollup completed→失败任务入账 + 未定价 priced=false + 每过审镜成本算术（5 ÷ 1 镜 = 5）→真 ffmpeg 拼接 skipped 含驳回镜→整集 pipeline 检查点1暂停/approve 续跑/镜2 自动重抽 1 次后过审/检查点2暂停/approve 后 completed + 摘要回写→预算上限与重试上限各置 needs_attention→双模式切换两组（pause 接管跳步、手点交自动续跑）。
- 回归：阶段 1/2/3 干跑重跑仍全过（14/14、13/13、11/11）。
- 后端 typecheck：`npm run typecheck` → 通过，exit 0。
- 后端测试：`npm test` → 110 tests，pass 110 / fail 0。
- 前端测试：`cd frontend && npm test` → 21 tests，pass 21 / fail 0（前端无改动）。

遗留/说明：
- **测试断言/夹具变更一处（保精神）**：`tests/voice-reference-generation.test.ts`——preflight 门使该文件的极简夹具（角色无图无 final_prompt、无圣经、分镜无 video_prompt）无法再走通 POST /tasks 成功路径。处置分两半：①夹具补齐阶段 1–4 的既有前置（系列圣经行、角色 final_prompt + 图 + 资产版本登记、分镜 video_prompt），守护的音色校验行为不变；②其中「无视觉参考拦截」子用例与阶段 1 钉版口径冲突——有 pins 时服务端按 pins 覆盖前端组装的参考图（阶段 1 定版行为），显式空 reference_image_urls 会被钉版图补上、不再触发拦截；已把该子用例拆出、改用无资产版本可钉版的角色构造，使「参考音频缺视觉参考被拦」的原精神继续被验。其余断言未动；门位置同时后移到既有校验之后，保证原有 400 口径（音色/参数校验）优先于 422。
- **记账幂等口径**：cost_ledger 按 sys_task_id 唯一、先到终态先记；视频任务先失败后经 recover 恢复成功时，账本保留失败行（花费真实发生过），成功不再重复记——与「失败照样入账」精神一致，汇总时请结合 status 解读。
- **生产执行器未在本地实跑**：rewrite/storyboards 步走 mastra Agent、资产/视频步走真实配置，本地红线（不调外部 API、不填 Key）下只验了干跑执行器全程 + 配置 preflight 的代码路径；待有可用模型配置的环境由真实一集自然验证。
- fluent-ffmpeg 的能力探测与本机 ffmpeg 7 输出不兼容（lavfi 输入被误判不可用），干跑造真片改走 execFile 直调系统 ffmpeg 二进制；应用自身的拼接链路（concat/filter_complex）经干跑 D1 实测可用，不受影响。
- 批量队列的生产执行器为进程内 await 推进（与 sys_task 同纪律）；服务重启时未终结 item 靠 POST /batch/:id/run 续跑（task_id 续轮询），未做自动恢复扫描，后续可仿 resumeInterruptedTasks 补启动恢复。
- 远程推送：沿前三阶段口径，只做本地 git 提交，未配 remote、未 push。
- 补记（同日）：原版 `.gitignore` 含 `/AGENTS.md` 忽略行，项目根 AGENTS.md 首次提交时被静默忽略、未入仓；已取消该忽略行并补提交（commit 6b9713e），AGENTS.md 现为仓内可跟踪文件。

---

## 远程推送状态（协调者记，2026-12-10）

- 目标仓：zb-keen/suisui-drama-studio（私有）。远程 main 现有提交 `2ad8c37`「Initial commit」（建仓占位，README.md 为空文件），此外无内容。
- 推送尝试两次（阶段 1 后、阶段 4 后），均按 snapshot-push 口径备清单（UTF-8 文本源码/配置/文档，排除 node_modules/data/.nuxt/dist 与全部二进制图片/图标；第二次清单 340 文件、3.39 MB），两次均返回 `403 Resource not accessible by integration`（卡在 POST git/trees）——连接器读权限通、GitHub 应用对本仓的写权限未通。按口径：失败不写同步记录、不重复重试。
- 待主线修复 GitHub 应用对本仓的安装/Contents 写权限后，由协调者整树补推（本地 git 最新 `fc072e8` 对应树）并回读 list_commits 验账。二进制素材（docs 截图、图标、BUILD-evidence 截图等）无法经 push_files 文本快照通道，需另行通道处理，届时显名。
- 本地提交链完整不受影响：b2efc39（基线）→ 3aa2437（阶段1）→ 69d98d1（阶段2）→ d8997c4（阶段3）→ 8de464a/6b9713e/fc072e8（阶段4）。

---

## 远程推送完成（整树补推，2026-12-10）

- 写权限修复后整树补推完成：339 个 UTF-8 文本文件（源码/配置/文档，合计 3.39 MB）分 3 批经连接器 push_files 落上 zb-keen/suisui-drama-studio 的 main。远程提交链（新→旧）：`e1b769e`（batch 1，107 文件）→ `9675bc7`（batch 3，34 文件）→ `c5c02bc`（batch 2，198 文件）→ `744aa8b`（AGENTS.md 探针）→ `2ad8c37`（Initial commit）。main 顶端＝`e1b769e5f1e8dc590eeddaecd92f04c288dd87dd`。
- 回读验账：list_commits 确认链完整；抽查 `backend/src/services/asset-versions.ts`、`docs/FEATURE-MAP.md`、`BUILD-LOG.md` 三件，远程 blob SHA 与本地 git hash-object 逐一相同，内容一致。
- 同步记录已按 snapshot-push 口径写入工程同级文件 `suisui-drama-studio.muse-github-snapshot-sync.json`（3 条，含各批提交 SHA 与确切路径清单）。
- **未推 1 个文本文件**：`.github/workflows/ci.yml`——含它的批次两次在 POST git/trees 被 403 挡下（`Resource not accessible by integration`），剔除该文件后同批其余 107 文件一次通过，定因＝GitHub 应用安装未授予 Workflows 权限。待给应用补 Workflows 权限后单独补推，或由用户经网页端上传。
- **未推 52 个二进制文件**（push_files 文本快照通道不支持二进制，需另行通道）：BUILD-evidence/stage0-home.png；desktop/assets/icon.icns、icon.ico；docs/images 下 webp/png/jpg 7 件（firelumi-commercial 四语、tutorial-video-cover、wx-group、firelumi-commercial-zh-CN）；docs/screenshots 9 张（01–09）；donate.png、drama.png；frontend/app/assets/brand-logo.png、frontend/app/public/favicon.png 及 public/icons 的 dark/light 厂商图标 28 件。均为原项目自带素材/截图/图标，非本工程新产代码；后续如需入仓另议通道（git 直推或 Release 附件）。
- 本地链对应关系不变：远程快照为文件级推送（不含本地 git 历史），本地提交链 b2efc39→…→5424efd 仍为本地正本记录。

---

## 脚手架换代：自创版撤除 → pstack 选择性引入（2026-12-10）

用户定版两条：① agent 脚手架不要自创，直接用土豆姐（Lauren Tan / poteto）的 pstack 方法论；② 先评估、后引入，不整套无条件搬入。

- **评估正本**：`docs/pstack-evaluation.md` —— 以本工程三条真实工作（维护/扩展施工、agent 驱动生产纪律、阶段验收方式）为基准，逐项判定 pstack 全集（poteto-mode + 22 playbooks、36 skills、24 principles、agents/automations/docs/assets）。判据从严：为大团队高频 PR 场景设计的（babysit、autopilot-stack/full、opening-a-pr、shipping、watch-pr 脚本）与 Cursor 环境专属的（setup-pstack、benny、harness）判不引入。
- **引入结果**：poteto-mode 本体（含 16/22 playbooks、worker.md）+ 工作流 skills 17/36 + principles 22/24 + plugin.json/LICENSE，落 `.pstack/`，共 72 个上游文件，与上游（github.com/cursor/plugins `pstack/`，提交 `ea36ce9a157adb2d05bcf9b7aa757e5c4b259edc`，v0.15.51，MIT）逐字节一致（cmp 全量核对 72/72）；来源与版本记录见 `.pstack/VENDORED.md`。未引入部分未留在仓内。
- **撤除的自创件**：`docs/rules-enforcement-map.md` 删除，降为映射说明 `docs/pstack-local-mapping.md`（只做 pstack ↔ 本项目落点映射，不再自成方法论）；`docs/corrections/` 的自创复盘回路撤除，改对接 pstack /correct（记录保留为其输入素材，3 条种子记录各加换代补记）；`AGENTS.md` 瘦身为项目红线薄层（6 条红线 + 双模式/四层等工程事实）+ 一句话 pstack 指针，删除自创的「规格→验收编译工序」「阶段验收三件套」「干活规矩」等方法论条文。
- **文档同步**：`docs/FEATURE-MAP.md` 头注指针与 §8 脚手架行、`docs/ARCHITECTURE.md` §7、`.gitignore` 注释均已改指新落点；全仓活引用复查无死指针（BUILD-LOG 历史段落与 corrections 记录原文为留痕，不改）。
- **业务代码零改动**：本批只动文档与 `.pstack/` 技能面。验收：后端 typecheck 通过、后端测试 110/110、前端测试 21/21（裁剪后复跑）。
- 远程推送：沿既定口径只做本地 git 提交，未 push。
- 增量推送完成记：脚手架换代增量（vendored pstack 等 84 个文本文件）已 1 批推上 GitHub main，新顶端 b5afe78；抽查 .pstack/VENDORED.md、AGENTS.md、docs/pstack-evaluation.md 远程 SHA 与本地逐一相同；删除项 docs/rules-enforcement-map.md 已由另一通道在远程落地（39d2712）。

---

## 阶段 5（人工审美门体系）— 2026-12-10

用户定版规则：凡属审美决断的环节，自动与半自动两种模式都必须停下来等人决断，不许自动模式自己放行。本阶段把原阶段 4 的两个检查点（资产定版/成片终审）体系化为五道一等审美门。

做了什么：
- **新表 `aesthetic_gates`**（schema.ts + sqlite-schema.ts DDL/索引）：gate_type 固定枚举、round、status（awaiting→approved/approved_with_notes/rejected）、packet（待决断包 JSON）、决断人/意见/selections/决断时间。`series_bibles` 加 `decision_log` 列（DDL + 旧库 ALTER 补列），每次决断回写一条（谁/何时/哪道门/第几轮/结论/意见，只追加），`presentBible` 解析带出。
- **服务层 `services/aesthetic-gates.ts`**：五门待决断包构建（G0 题材+大纲+主角设定方向；G1 定妆/造型/场景/道具图成套；G2 逐角色 ≥2 候选+当前绑定；G3 第一集全量分镜图；G4 样片+封面+标题）、`openGate` 幂等开门（awaiting 不重复建、驳回后开 round+1、剧级门 G0/G2 按 drama scope 查门）、`decideGate` 决断落库（带意见通过/驳回必须有意见；G2 selections 必须覆盖全部角色且所选在候选内，落 `character_voices` 并锁定——决断即生效；驳回置关联 run needs_attention 并清 pending、记 rejected_gate_id）、`isGateSatisfied`（最新门已通过，或 G2 材料捷径：全剧角色定嗓均已人工锁定）。
- **pipeline 集成五处停车**（services/pipeline.ts）：G0 在 driveLoop 入口（剧级，未决断不许进入资产生产，run 置 awaiting_human/stage=rewrite）；G1 扩展检查点1（storyboards 前，awaiting_asset_approval，放行口径 = checkpoints 或 G1 门已决断，二者同一记录）；G3 在 video 步前（第一集必停；run 选项 `storyboardGateAllEpisodes` 可切每集必停，REST `storyboard_gate_all_episodes` 与 CLI `--g3-all` 透传）；G2 在 tts 步前（awaiting_human）；G4 扩展检查点2（awaiting_final_review，未决断不许 completed 标记成片）。resumePipeline：awaiting_human 分支（门已决断直接交回、待决断须 approve 且决断在此落库、未决断直接抛错不许放行）；G1/G4 分支同口径先决断关联门；needs_attention 分支区分门驳回（回原门前重新呈报）与质检重抽（原 qc 路径）。
- **REST 决断接口 `routes/gates.ts`**（index.ts 挂载）：GET /gates（过滤 drama/episode/status/gate_type）、GET /gates/:id、POST /gates/open、POST /gates/:id/decide——自动与半自动共用同一接口、同一份决断记录。
- **前端决断面板**：`frontend/app/components/episode/GateDecisionPanel.vue`（集页顶部，5 秒轮询待决断门；材料按图/音频试听/视频/文本呈现，G2 逐角色候选单选+试听；三决断按钮，通过/带意见通过/驳回重做，后两者前端先拦无意见；决断后自动 resume 交回 run）+ useApi.ts 新增 gateAPI/pipelineAPI + episode.vue 挂载 + 结构测试 4 例（frontend/tests/gate-decision-panel-structure.test.mjs，已挂进 npm test）。
- **stage4-dryrun 夹具补前置（保精神）**：makeDrama 内新增 G0 开门+决断通过两行——阶段 5 后 pipeline 启动先查 G0，阶段 4 干跑的主题是编排本身，G0 属新前置夹具，其余断言未动。

规格对账表：

| 规格条目 | 验收证据 |
|---|---|
| 五道门 gate 类型固定枚举、状态落库可查可恢复 | aesthetic_gates 表 + GATE_TYPES 枚举；stage5-dryrun 全程查门记录 |
| G0 未决断不许进入资产生产 | stage5-dryrun G0-1（启动即停、rewrite=0）/G0-4（未决断 resume 抛错） |
| G1 未决断不许锁定资产版本 | G1-1（资产后停车、包成套）/G1-2（驳回 needs_attention）/G1-3（重做后第 2 轮）/G1-4 |
| G2 每角色 ≥2 候选、未决断不许批量合成配音 | G2-1（tts 前停车、候选 2/人）/G2-2（selections 落定嗓并锁定） |
| G3 第一集全量过目、后续集默认不停、可开关切回每集必停 | G3-1（video 前停车、包 2/2 镜）/EP2-2（第二集不停）/EP3-1（开关=true 第三集停） |
| G4 未决断不许标记成片 | G4-1（终审停车、样片+封面+标题成套）/G4-2（决断后 completed） |
| 双模式共用同一状态与决断记录（待决断包+三决断入口） | REST 决断贯穿 G0/G1/G2（restDecide）且 pipeline resume 认账续跑；前端面板同接口 |
| 决断记录落库并回写圣经决断日志 | G0-5/G1-2/G4-2（decision_log 6 条：含驳回与带意见通过） |
| 干跑证据落盘、external_api_called=false | BUILD-evidence/stage5-dryrun.json（19/19） |
| 活文档同步 | docs/FEATURE-MAP.md §9 + §4/§6 修订、docs/ARCHITECTURE.md §1/§3/§5/§6 修订 |

验收证据：
- 干跑：`cd backend && npx tsx scripts/stage5-dryrun.ts` → 19/19 断言 pass，证据 `BUILD-evidence/stage5-dryrun.json`。覆盖：G0 停车/幂等开门/未决断 resume 被拒/REST 带意见通过+决断日志 → G1 停车/驳回 needs_attention/换图重做/第 2 轮通过 → G3 第一集停车 → G2 停车/selections 落定嗓锁定 → G4 停车/带意见通过/completed → 第二集 G0/G2/G3 均不停车直达终审 → 第三集开每集必停开关停 G3 后完成。
- 回归：阶段 1/2/3/4 干跑重跑仍全过（14/14、13/13、11/11、17/17）；后端 typecheck 通过；后端测试 110/110；前端测试 25/25（原 21 + 新增结构测试 4）。
- 活接口冒烟：临时库启动后端，GET /health ok、GET /gates?status=awaiting 返回空列表、POST /gates/open 非法 gate_type 返回 400 并列明固定枚举。

遗留/说明：
- **工作区既有未提交变更未纳入本提交**：开工时工作区已有约 60 个文件的未提交改动（品牌改名等，非本阶段产物），本提交只含阶段 5 文件清单；`backend/src/index.ts` 仅以补丁方式暂存本阶段的两处 gates 挂载 hunk，同文件内的改名 hunk 留在工作区未动。
- G4「不许进入批量队列的下一部」的落点：批量队列（batch.ts）是逐镜生成线、不产成片，与 pipeline 成片线相互独立；本阶段保证的是 pipeline 线未过 G4 不置 completed（不标记成片）。批量线如需按剧终审拦截，属后续议题，显名未做。
- 半自动手点路径（界面逐步点原版路由）不经 pipeline 时，门以待决断面板呈报与决断接口落记录；对单个生成 API 的硬拦截仍沿用既有 preflight 门口径，未在本阶段扩大拦截面，显名。
- 生产环境 G2 候选样本由试听生成环节写入 character_voices.audition_records（本阶段包构建与决断校验已按此契约实现）；候选不足 2 个时包内 warnings 显名提示。
- 远程推送：沿既定口径只做本地 git 提交，未 push。

---

## 品牌清扫轮（2026-12-10）：全仓去「火宝 / Huobao / firemux」

**任务口径**：原版品牌的一切产品面痕迹清除，产品只围绕「穗穗短剧工坊 / Suisui Drama Studio」；动手前基线命中约 925 处（四关键词，含大小写/拼音）。

### 处置分布（按命中点计，约数）
- **改造（非改名）约 120 处**：①设置页「火宝快捷配置」整体改造为「百炼快捷配置」——一把百炼 API Key 一键写入四线（文本=通义 DashScope 兼容端点 / 图片=万相图像 / 视频=wan3.0-video / 配音=CosyVoice），原 9 条聚合通道预置与节点（.cn/.com）切换全部移除；②为图片/配音两线新写百炼适配器 `adapters/aliyun-image.ts`（DashScope text2image 异步协议；带参考图明确报错不静默丢弃）、`adapters/aliyun-cosyvoice-tts.ts`（SpeechSynthesizer；voiceId 未分配回退默认音色），注册进 registry 与 officialProviders（image +aliyun、tts=[dryrun, aliyun]）；设置页服务分组新增「配音」组；③后端 aiConfigs 探针按 service_type 分流到百炼三线各自路径（空体探针不计费）。
- **删除约 260 处**：上游聚合网关定价子系统整删——`services/firemux-pricing.ts`（788 行）、generation/agent/extraction 全部估价回写（成本改由阶段 4 cost-ledger 自有价格表核算，costInfo 留 null）、`/ai-configs/firemux-pricing` 路由、前端 `useFiremuxPricing.ts` 与全部价格徽章/预估 UI（模型 chip 徽章、批量视频预估行、任务抽屉与 Agent 完成 toast 的成本展示改走 cost-ledger 数据与新 `useCostFormat.ts`）；HTTP 客户端删跨域名 failover（`swapFiremuxOrigin`），只保留同址退避重试（保「发包前错误才重试防重复扣费」）；上游引流图 10 件（docs/images 的 api-key-cta*/website-cta*）与无引用素材 donate.png、drama.png 删除。
- **改名约 540 处**：HUOBAO_* → SUISUI_*（env 全量）、huobao.sqlite3 → suisui.sqlite3、cookie huobao_session → suisui_session、IPC 通道 huobao:* → suisui:*、window.huobaoDesktop → suisuiDesktop、桌面 appId com.suisui.drama / productName SuisuiDramaStudio / 包名 suisui-drama-studio-desktop、本地存储键 huobao:* → suisui:*、中转对象前缀 suisui-relay、CSS 类、五语 README 整替、语言包四语品牌文案与新增 serviceType.tts / meta.tts；右上角 GitHub 图标改指 `zb-keen/suisui-drama-studio`。本项目尚无真实用户数据，一律以新口径为准，不做旧配置兼容。
- **保留署名 3 文件**：`LICENSE`（CC BY-NC-SA 4.0 原文）、`NOTICE.md`（本轮新建，承载上游出处署名）、本 BUILD-LOG 的来源记述——法律署名与工程溯源，不删。**最终 grep 排除集显名为此三件**。

### 关键决策
- **更新源二选一结论**：改为本项目 GitHub 仓 Releases（后端 server-update 的 FEED_URLS、桌面 updater、发布脚本默认基址、docker-compose 注释四处同口径）；原双源中的上游 installer 域名删除；桌面 COS 发布默认桶（上游作者的桶）取消默认，须显式 COS_BUCKET 指定自有桶。
- **donor Key 复用判定**：原「双方都是聚合网关地址才复用」推广为 sameOrigin 同源判定（保「同网关一把 Key 通吃」精神，与品牌解耦）。
- **AGENTS.md 红线 2** 的仓库外原版路径已去名化（只写「仓库外只读参照副本」）；确切路径记此：`~/workspace/goals/3d-3d-studio-capability-pipeline/hidden_files/huobao-drama`。
- **dev 数据处理**：旧后端进程（PID 24344）按 PID 精确停掉后，`data/huobao.sqlite3{,-wal,-shm}` 三件已删（dev 空数据），现仅 `data/suisui.sqlite3`；后端以新代码重启，启动横幅为「🚀 Suisui Drama Studio TS server」。
- **测试校准（非品牌项，顺手按原意修正并显名）**：前端 official-provider-settings 的 `/gemini-2.5-flash/`、video-direct 的 `/Seedance 2.0/`、default-model IDs 的 `/doubao-seedream/` 三条既存过时断言按原意收紧为精确匹配；前端全量结构测试与基线对账——清扫零新增失败、修掉 4 个品牌相关失败，其余 16 个失败为五阶段施工既存漂移（与本轮无关，未在本轮处理）；桌面 tests 与基线一致（2 过 2 败，败因为缺构建产物 dist，非本轮引入）。

### 验收证据
- grep 命令：`grep -rniE 'huobao|firemux|火宝' --exclude-dir=node_modules --exclude-dir=.git --exclude-dir=.nuxt --exclude-dir=data --exclude=BUILD-LOG.md --exclude=LICENSE --exclude=NOTICE.md .` → **0 命中**；不排除时仅 BUILD-LOG.md 与 NOTICE.md 两文件有命中（均为署名/溯源）。
- 后端：`npm run typecheck` ✓；`npm test` **109/109**（基线 110：删定价测试 1 + 删 origin 切换测试 1 + 新增百炼适配器测试 1，净 −1）。
- 前端：`npm test` **25/25**；品牌相关三文件（default-models-config / official-provider-settings / video-direct-generation-config）单独跑 **10/10**。
- 截图（本机 dev：后端 5680 新代码 + 前端 3014，headless，external_api_called=false）：`BUILD-evidence/brand-sweep-home.png`（首页：穗穗短剧工坊品牌、无残留）、`BUILD-evidence/brand-sweep-settings.png`（设置页：百炼快捷配置卡在位、四线 13 模型、配音分组已渲染、引导文案为百炼口径）。
- 活文档同步：FEATURE-MAP 已登记百炼快捷配置行并摘除已删端点；ARCHITECTURE「关键纪律」已补模型口径条。
- 红线自查：未调外部 API、未填真实 Key、未花钱；只本地提交，未推送。

## 前端结构测试漂移清算轮（2026-12-10）：30 个失败逐个定性清零

背景：品牌清扫轮对账的「16 个既存失败」按整文件崩溃口径计数；实跑全量（tests/*.test.mjs）为 59 条中 20 条失败，其中 5 个文件在加载期 ENOENT 崩溃、其内 19 条测试从未真正跑过。清算后全量 **73/73 全绿**（崩溃文件恢复后测试总数 59→73），`npm test` 25/25，后端 typecheck ✓＋109/109。根因共性：五阶段施工把页面从 `app/pages/drama/[id]/…` 迁到 `app/views/drama/{detail,episode}.vue`（nuxt.config 手动注册）、工作台样式迁入 `app/assets/episode-studio.css`、全站文案 i18n 化、设计系统换代为靛蓝令牌体系——测试未同步。逐条定性（过期＝测试断言旧结构、按现行事实改断言保精神；真缺陷＝代码漂了、修代码）：

- 【全文件·过期】apple-light-theme / button-system / model-selection / professional-redesign / remove-grid 五文件加载期读旧路径 ENOENT → 统一改读 views/drama 新路径（remove-grid 改后即全过，其余继续逐条核断言）。
- 【过期】apple light theme exposes the selected neutral and system-blue tokens → 令牌换代（base #f3f4f8 / accent #4f46e5 / success #10b981 / 字体栈 PingFang SC），断言改现行值。
- 【过期】core surfaces remove the old film-console and graphite decoration → 新系统有意保留克制渐变，删「禁一切渐变」一条；旧橙/衬线/胶片/石墨负断言保留且仍全过。
- 【过期】episode card exposes a delete action → 删除钮改入 AppMenu（@click 去 .stop）、确认文案 i18n；断言对齐现行写法并核对 zh「确定删除「」。
- 【过期】drama detail header links to the asset library page → 素材库由独立页并入详情页 Tab；改断言 switchToAssets 切 Tab 逻辑＋zh 页签名。
- 【过期】episode status is manually marked, not derived from script content → 选项改 computed＋i18n 标签；改断言现行结构（行为未变）。
- 【过期】asset library page lists character and scene images → 数据源由「图片任务记录」改为 characters/scenes/props 三张资产表、新增道具筛选与分组；按新数据源重写断言（数据源变更为阶段施工的正当演进）。
- 【过期】global button system exposes complete button tokens and states → 令牌换代（pill 980→999、border transparent→#d8dde8、focus 改靛蓝、icon 档改 lg 40px）；改现行值。
- 【混合】button-like controls share focus-visible and active hooks → filter-chip/menu-item 类已废止（过期：改断言 gallery-card / app-menu-item）；**.nav-link、.brand、.app-menu-item 的 :focus-visible 在改版中真丢失（真缺陷）→ 代码补焦点环**（default.vue、studio.css），断言对齐。
- 【混合】custom return buttons use the unified quiet circular surface → 返回钮改令牌面、集页返回钮抽到 StudioTopbar 的 .topbar-back（过期）；**detail .back-btn 与 .topbar-back 的 :focus-visible 真丢失（真缺陷）→ 代码补**（detail.vue、episode-studio.css），断言对齐。
- 【过期】add episode dialog asks for a title and a fixed video resolution → 文案全量 i18n、resolutionOptions 改 computed；断言改 i18n 键＋zh 文案核对。
- 【过期】addEpisode posts drama_id, title and resolution → 仅路径漂移（title 改 `|| undefined` 仍合原断言），路径修复即过。
- 【过期】episode card resolution is editable via a dropdown persisted to episodes.resolution → 提示文案 i18n；改断言 zh 文案。
- 【过期】add episode dialog does not preload config lists → 仅路径漂移，路径修复即过。
- 【过期】workbench offers model selectors for rewrite, image and video generation → 选择器抽到 StudioTopbar、绑定改 :model-value/@update；改断言读 topbar。
- 【过期】model select dropdown is a custom designed popover → 弹层统一走 AppMenu（类名 model-select-* 体系废止）；按 AppMenu/AppMenuItem/menu-opt-badge 重写断言。
- 【过期】selected models are sent with rewrite, image and video generation requests → 模型键加配置前缀、发送前 bareModelName() 剥离，ownerConfigId 参数改名 key，batchImages 新增 includeStylings 参；断言对齐现行调用形（透传行为未变）。
- 【过期】theme exposes an apple-inspired light material system → 令牌换代（muted #f4f5f9 / outline #e4e7ef / accent #4f46e5）；改现行值。
- 【过期】project entry is redesigned as a poster card grid → 卡片改 gallery-card/poster-img、网格 minmax 258→270px；改现行类名与尺寸。
- 【过期】global header uses the frosted glass material → 顶栏由毛玻璃改实色令牌面（--bg-0＋底边线）；改断言现行材质。
- 【过期】workbench removes legacy light panels from the main production surface → 样式迁 episode-studio.css、表面令牌换 --bg-*；改读 CSS 文件＋新令牌，旧 rgba 负断言保留。
- 【过期】settings page removes the legacy quick setup recommendation cards → 上游推荐卡（officialPresetCards/.preset-card/官方推荐配置）仍全无；「Quick Setup」字样现为自有百炼卡的代码注释，负断言收窄为上游特征。
- 【过期】workbench active navigation uses quiet system-blue accents → 激活标记改 accent 左竖条＋图标靛蓝渐变；按 episode-studio.css 现行块重写。
- 【过期】workbench completed navigation uses quiet success states → 完成态选择器改 .pipe-icon.icon-done / .dot.ok、成功文字色改 --tag-success-text；按现行块重写。
- 【过期】project list opens project detail before choosing an episode → getDramaPath 已内联进 openDrama、文案 i18n；改断言内联 navigateTo 跳转。
- 【过期】project status is manually marked, not derived from content → 同集状态口径（computed＋i18n）；改断言现行结构。
- 【过期】project launcher keeps controls simple → 文案 i18n；改断言 i18n 键＋zh 文案，负断言保留。
- 【过期】create dialog fixes aspect ratio at project creation → 选项 i18n 并新增 adaptive 档；改断言 zh 文案（16:9 默认与「创建后固定」不变）。
- 【过期】global buttons use the apple-inspired action palette → 动作色换代（primary #4f46e5 / danger #ef4444、--action-secondary 令牌已废止）；改现行值。
- 【过期】project creation dialog only asks for title and visual style → 文案 i18n；原「{n} 种视觉风格」计数已随启动台改版下线，改断言 styleSelectOptions 由 API 预设映射。
- 【过期】settings page manages style presets in a base tab → 页签扁平化为 baseTabs（高级开关机制已除）、标签 i18n；按 baseTabs 重写（styles 恒在基础页签的意图保留）。

真缺陷小结：仅 1 类共 4 处——改版时 :focus-visible 焦点环在 .nav-link / .brand / .app-menu-item / .back-btn / .topbar-back 上丢失（计 5 个选择器、4 个文件），已按设计系统统一补 `box-shadow: 0 0 0 3px var(--button-focus)`。其余 28 条均为纯测试过期（另 2 条为混合：过期为主、内含上述真缺陷），无一删测试、无一放宽至失去原意；多条改以 zh.json 文案核对替代硬编码中文断言，i18n 后反而更严。
证据：前端全量 73/73、npm test 25/25、后端 typecheck ✓＋109/109；设置页 dev 截图 `BUILD-evidence/testfix-settings.png`（本机 dev 3014/5680，external_api_called=false，界面无损）。红线自查：未调外部 API、未填真 Key、未花钱；只本地提交，未推送。
