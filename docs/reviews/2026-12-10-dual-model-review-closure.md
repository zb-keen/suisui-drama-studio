# 双模型评判闭环（2026-12-10）— 定性结论 · 三方对账 · 定版前置清单

> 本文档是同一次评判的三方记录闭环：助手（Muse）的全工程审计与试点复盘、Neon（Gemini）的两轮独立评判、助手的逐条裁断。
> 两模型读的是**同一个仓库样本**：GitHub 公开仓 `zb-keen/suisui-drama-studio`（文档＋代码＋`evidence/` 全量素材）。
> 材料基础：`docs/target-effect-standard.md`（成片效果目标标准）、`docs/audit-2026-12-10-full-review.md`（助手全工程审计）、
> `docs/corrections/2026-12-10-pilot-retrospective.md`（助手试点复盘，含 20 条问题与原 12 项前置清单）。
> Neon 首轮评判基于主干 `03a2cb7`（附录 A），复核基于主干 `c76c5be`（附录 B），两份全文逐字收录于附录，未改写其结论。

---

## 1. 定性结论（定版）

**工坊定性：流程骨架已跑通、生产范式尚未对齐目标标准的半成品。**
流程与骨架被证明能用（审美门、四层补强、额度纪律、恢复纪律均经试点真验），成片质量被证明还不行（G4 用户驳回）——
两句话同时成立，互不抵扣。离「稳定产出红果基准线水准的短剧」，差的是生产范式切换，不是再修几个 Bug。

**评分口径定版**：此后一切打分以**对《成片效果目标标准》的达成度**为 operative 口径。
助手审计的原分量的是「Web 流水线工程健康度」，降为参考口径，不再作为判级依据引用。

| 面 | 达成度分（定版 operative） | 审计原分（工程健康度，参考） | 备注 |
|---|---|---|---|
| 生成线适配器 | 35–40 | 50 | 漏扣三处直接伤成片的点（见对账表第 5 条等） |
| 流水线与编排 | 16 | 16 | 双方一致，另有三路径与阶段缺失问题（对账表第 2、3 条） |
| 数据层 | 50 | 50 | 工程分双方认同；业务建模漏评（跨镜状态/运镜字段、道具未入模）另记 |
| API 与安全 | 71 | 71 | 双方一致（本地单机可控、暴露公网即红线） |
| 前端 | 52 | 52 | 双方一致 |
| 工程化 | 45–50 | 63 | 「文档标已修、主干未合入」的扣分理由已随分歧 1 撤回而撤销，其余扣分（跳测、CI 未生效）不变 |
| Agent 层 | 40–45 | 73 | 审计最大误判面：分镜规则与目标工作流正面冲突（对账表第 2 条） |

---

## 2. 三方对账表

裁断口径：谁的结论更好就采纳哪一方；事实随主干更新而变的，记「时效关闭」，不记对错。

| # | Neon 首评（分歧/新发现） | 助手裁断 | Neon 复核表态（基于 c76c5be） |
|---|---|---|---|
| 1 | 复盘宣称已修的 7 项（R-01/06/07/10/13/14/15）在公开仓主干 `03a2cb7` 不存在：`generation.ts:129` 仍写死 1920x1080、`pipeline-executors.ts:109-115` 仍不传 referenceImageUrls、`pipeline-executors.ts:66-75` 仍不调 ensureCharacterFinalPrompt、`storyboard-qc.ts:82-107` 无 deferred/pending、`episode-tts.ts:209-218` 无分镜时间偏移 | **时效关闭**——读仓时成立：当时文档已先行入仓、修复代码只在本地，属真实同步步差（助手一方已先自查发现，经用户授权后以提交 `fbf1bbb` 推送合入，逐文件回读一致）。Neon 此条在其快照上无误 | **撤回**本条分歧；并撤销其工程化打分中针对此项的额外扣分理由（其余工程化扣分不变） |
| 2 | 分镜粒度与前置清单 #12 根本冲突：`backend/workspace/prompts/storyboard_breaker.md:8, 37` 把分镜定义为 8–15 秒、内部含 2–4 个可切镜子镜头的段落；静态首帧图锁不住段内切镜，#12 不先改粒度落不了地。审计与复盘均未点破 | **采纳**——助手回源码逐字验实，属审计＋复盘共同的最大漏检；升为定版清单第 0 项（#12 的硬前提） | **依然成立**：storyboard_breaker.md 未改动 |
| 3 | 不是「双模式分叉」，是三路径分叉：`backend/src/services/batch.ts:23-32` 的 productionBatchExecutor 是第三条独立调用 generateVideo 的路径，同样跳过 preflightStoryboard、不传 referenceImageUrls | **采纳修正**——复盘 R-07/R-15 的归因由「双模式」改判「三路径」 | **依然成立**：batch.ts 未改动 |
| 4 | R-08 归类不准：场景提取与场景生图代码本有（`extraction.ts:13, 28`、`pipeline-executors.ts:76-84`）；试点 scenes 为空的根因是 `pipeline.ts:175-180` extract 完成判据用「或」（chars>0 ‖ scenes>0）＋`preflight.ts:88` 允许无场景引用过审——是完成性判据与门禁设计缺陷，不是没写功能代码 | **采纳**——R-08 改判为判据/门禁缺陷，并入定版清单第 1 项补堵 | **依然成立**：判据仍为「或」 |
| 5 | generateAudio 默认开启与目标标准第 5 项相反：`generation.ts` 中 `params.generateAudio === false? 0: 1`（首评记行号:186 为旧快照行号，复核实测:274） | **采纳**——审计漏检；并入定版清单第 5 项（默认改关） | **依然成立**：generation.ts:274 未改动 |
| 6 | preflight 无资产静默通过：`preflight.ts:88` 在 `!refs.length` 时直接跳过资产校验且保持 assetsOk = true | **采纳**——并入定版清单第 1 项补堵 | **依然成立** |
| 7 | 道具未入钉版与校验范围：`asset-versions.ts:194-210` 与 `preflight.ts:38-44` 只覆盖 scene/character/styling，完全不管 storyboard_props | **采纳**——与复盘附记二「道具须入资产锚定」合并，并入定版清单第 3 项（资产三锚） | **依然成立** |
| 8 | 审计对 Agent 层（73）与工程化（63）给分过高：审计按通用软件视角打分，脱离《成片效果目标标准》；Agent 层直接产出分镜规格与提示词，规则与目标工作流冲突且保存端无硬校验 | **采纳**——评分口径改版（见第 1 节）：Agent 层 40–45、工程化 45–50 为定版 operative 分，审计原分降为参考口径 | **维持**其重估；其中工程化针对「文档代码不同步」的扣分理由随第 1 条撤回而撤销 |
| 9 | R-09（无首尾帧衔接、无跨镜一致性核验）归「流程与判级」偏轻，应属生产范式/架构缺失 | **采纳**——改归「生产范式/架构错配」类（见第 11 条新类别），处置落定版清单第 0、3、4 项 | 未单独表态；其实质已由第 2 条复核与清单评判覆盖 |
| 10 | R-11（声音两头不接）与 R-17（拼接无平滑化）归普通「工程缺陷」过宽，本质是工艺路线与架构选型未定版 | **采纳**——改归工艺路线/架构选型类，处置落定版清单第 5、6 项 | 未单独表态；其中声音部分已由第 13 条复核强化覆盖 |
| 11 | 复盘漏掉两个问题类别：①生产范式/架构错配类（决定成片上限的架构路线冲突，不当普通 Bug 修补）；②代码交付与多路径同步类（文档与主干同步、三路径分叉等工程治理缺陷） | **采纳**——后续 /correct 定类时正式启用两类；本闭环对账即按此归类 | 未单独表态 |
| 12 | 12 项前置清单顺序倒挂且缺硬前提：#12 应提首位、#8/#9 应提前到基础设施段、#3 应先于 #2；三处合并（#1＋道具＋#12、#2＋#5、#10＋#11）；须补 4 项（分镜粒度重构、三路径收口与主干同步、音画时长对齐与写实口型策略、假完成与空资产放行补堵） | **采纳**——形成定版清单 0–8（第 3 节），取代复盘第 5 章的顺序与结构 | 未对重排本身再表态；其复核确认重排所依据的全部底层事实依然成立，前提未变 |
| 13 | 声音架构不只是「关原生＋混入 TTS」：真人写实路线下，先出视频后配 TTS 硬混会出现台词时长超镜长、近景特写「人物闭嘴但画外音在说话」的出戏；必须把 TTS 时长前置到视频生成之前定镜长，并区分对口型特写与反应/过肩/背影镜 | **采纳**——并入定版清单第 5 项，口型策略定版为「正面说话特写须口型驱动或在分镜层规避」 | **强化**：目检 evidence 后确认——现代都市明亮日景＋高比例正面张嘴对话近景比样本一（暗调动作冲突）、样本二（动画风）更暴露口型与微表情破绽，此判断进一步坐实 |
| 14 | R-13 遗留：TTS 说话人提取的修复只完成一半——`storyboard-qc.ts:101-106` 仍未拦 `voiceProvider === 'dryrun'`，QC 判据未闭环 | **双方一致未完**——复盘原记「机制化未完」属实，并入定版清单第 4 项确定性硬规则 | **确认**：修复部分已合入，QC 遗留项未动，与复盘原记一致 |
| 15 | （复核轮新增事实）evidence 目检加重「人物同一性」失分：定妆照（`evidence/pilot-episode1/10-linwan-makeup-round2.png`、`11-chenkai-makeup-round2.png`）对比 shot1–shot5 实抽画面，林晚镜间连换 3–4 张脸与 3 套服装、陈恺 shot1→shot2 断崖跳变；场景「五镜五店」；ffprobe 实测五镜全为 1920x1080 横屏、成片 720x1280 以大黑边嵌横屏、音轨为 48kHz 原生音轨未混 TTS | **接受**——此为基于 evidence 实测的新事实，比文字复盘更重，与 G4 用户驳回结论一致；作为定版结论的证据补强记入本节 | （本条即复核产出）双样本对照确认：样本一、二在跨景别换脸抑制、状态延续、识别点保留、空间色调统一上明显压过试点 |

---

## 3. 定版前置清单（执行正本）

> 本清单**取代**复盘第 5 章 12 项的顺序与结构，成为正式生产执行的唯一正本；复盘原清单保留作历史记录。
> 对应关系：原 #1＋道具锚定 → 本 3；原 #2＋#5 → 本 4；原 #3 → 本 3/4 的生成侧与核验侧；原 #4 → 本 5；
> 原 #6 → 本 7；原 #7 → 本 6；原 #8＋#9 → 本 2；原 #10＋#11 → 本 8；原 #12 → 本 3（其硬前提单列为本 0）；
> 新增：三路径收口与判据补堵并入本 1。
> 另补三项**地基补强**（本 9/10/11），源自全工程审计红线与助手「先修五件」中未被复盘清单覆盖的部分
> （图片任务恢复断裂、无正式 migration 与 schema 双源漂移与零外键、测试回归门未生效），
> 经用户 2026-12-10 定版纳入执行正本，排在第 8 项之后。
> 清单未清零前不开正式剧集（复盘定版口径不变）。

### 0. 分镜粒度重构（单镜单图）—— #12 的硬前提
改写 `backend/workspace/prompts/storyboard_breaker.md` 与分镜数据模型：一个分镜＝一个镜头＝一张静态分镜图；
废除「单段 8–15 秒、内部切 2–4 镜」的默认规则与「字数÷500」的时长锚定；分镜保存端加硬校验，
段落式/多子镜头定义不许落库。
**验收**：新规分镜产物逐条回读——每镜恰绑定一张分镜图、时长为单镜时长、无段内切镜定义；
构造旧规段落式样本，保存端必须拒绝落库（Neon 原话口径：不把分镜拆回单镜粒度，#12 落不了地）。

### 1. 三路径收口 ＋ extract/preflight 判据补堵
手动路由（`routes/tasks.ts`）、流水线（`pipeline-executors.ts`）、批量队列（`batch.ts`）三条视频发车路径
收口到同一套发车函数与同一套 preflight；extract 完成判据改强校验（角色与场景缺一不算完成，
`pipeline.ts:175-180` 的「或」改掉）；preflight 禁止 `!refs.length` 静默通过
（`preflight.ts:88`：无资产引用须显式驳回，或显式豁免并落账）。
**验收**：三条路径各发一镜，回读任务参数——走同一发车函数、preflight 同一实现、参考图俱在；
无场景样本在 extract 步被拦停；无资产引用样本在 preflight 被驳回而非放行。

### 2. 刹车先行（账本 fail-closed ＋ 门完整性三件套 ＋ 防双发车）
账本补全：TTS 入账、万相价格表入表、预算 fail-closed（价格未知写 cost=null 并拦停，不许假装 0 元发车）；
门完整性三件套：resume 正向白名单（非 awaiting 门默认拒绝而非放行）、决断包材料指纹
（材料变更则旧决断自动失效）、并发重复发车上锁（防重改原子）。
**验收**（沿用复盘原 #8/#9 口径）：任一集账本可逐笔对到平台额度消耗；人为调低预算须真拦停；
无价目项发车被拒；换定妆后旧 G1 决断自动失效重开；同集双开 run 被拒；门已驳回时 resume 抛错。

### 3. 资产三锚 ＋ 分镜图锁定入参打通
角色、场景、**道具**三类资产齐备入版本表与钉版（道具补进 `asset-versions.ts` 钉版范围与
`preflight.ts` 校验范围）；每镜静态分镜图含钉版三锚参考、状态标注（伤/服装/道具）与运镜规格；
全集分镜图先过一致性核验，图生视频请求以该镜分镜图为首帧/参考入参（贯通底层已有的
firstFrameUrl/lastFrameUrl），同场景连续镜以上镜尾帧衔接下镜首帧。
**验收**（沿用复盘原 #1/#12 与 Neon #12 口径）：任抽一镜回读任务参数——角色、场景、道具参考
与分镜图入参俱在，缺任一 preflight 拦停不许发车；分镜图未过一致性核验的镜不得进入视频生成；
同场景三镜连播抽帧，关键陈设与光线方向一致、无跳变。

### 4. 跨镜一致性 QC（确定性硬规则先行、视觉相似度后行）
第一层（零成本先做）：provider≠dryrun 硬判、speaker 必中角色名册、台词与剧本逐字比对、
无资产/空资产驳回——堵住 R-13 遗留（`storyboard-qc.ts` 未拦 dryrun）。
第二层（后做）：人脸相似度＋场景相似度判据，不达标落 rejected、不进拼接。
**验收**（沿用复盘原 #2/#5 口径）：拿本试点五镜（`evidence/pilot-episode1/`）回放新 QC，必须全数报出漂移
——新闸拦得住真实旧错才算建成；构造 dryrun/错名样本必被驳回；改一字台词必被检出。

### 5. 声音闭环
生成端默认关原生人声（`generation.ts:274` 的 generateAudio 默认改关，须显式开启才带原生音轨）；
TTS 合成**前置**到视频生成之前，以逐句 TTS 实际时长定每镜时长下限、再按该时长生成视频；
`ffmpeg-merge.ts` 真正实现混音（剥离原生音轨、混入锁定音色 TTS）＋响度归一；
写实口型策略定版：正面说话特写须口型驱动，或在分镜层规避（改过肩/反应/背影镜），规则写进分镜规格。
**验收**（沿用复盘原 #4 口径并补时长/口型两项）：成片音轨逐句回读＝剧本台词＋锁定音色；
全集 TTS provider 无 dryrun；任抽一镜，TTS 时长 ≤ 镜长且音画对位抽帧无「闭嘴出声」镜；
第二集同角色声音与第一集同源可辨。

### 6. 拼接平滑化
拼接层标配：响度归一＋同剧色调基线＋按分镜意图选转场（不再只有硬接＋格式归一）。
**验收**（沿用复盘原 #7 口径）：全片响度实测达标、相邻镜色温差在阈值内、过渡抽帧无跳变感
（终判仍归用户眼验）。

### 7. 真竖屏生产
9:16 原生生成（R-06 已修的画幅推导为基础），禁止黑边画布冒充竖屏——试点成片
720x1280 嵌横屏黑边的做法（evidence 实测）明令禁止。
**验收**（沿用复盘原 #6 口径）：成片像素回读为目标画幅且内容满幅、无黑边。

### 8. G4 终审可信化
决断面板「（材料缺失）」判定顺序修复（`frontend/app/components/episode/GateDecisionPanel.vue:45-47`
的 v-else-if 顺序）；G4 决断包元数据以文件本体实测回填（时长/分辨率/音轨，杜绝 R-18 式失真）；
判级口径改版（流程规矩）：G4 只按成片质量判据清单逐项判，流程完成度另表呈报，
不许再以完成度推荐通过（R-20 教训）。
**验收**（沿用复盘原 #10/#11 口径）：G4 包内时长/分辨率/音轨与文件本体实测逐项一致；
面板材料非空渲染有断言测试；下一集 G4 呈报含质量判据清单逐项结论，
且不出现以完成度为由的通过推荐。

### 9.【地基补强】图片任务恢复链
审计红线：任务恢复只覆盖视频与 queued 任务，轮询中的图片任务在进程中断后被直接判死
（`generation.ts` 恢复段），与项目红线「恢复只续不重生」相悖。补：图片任务纳入恢复链，
凭 task_id 续轮询至完成或如实失败入账，不许整批重发、不许静默丢弃。
**验收**：人为中断一个轮询中的图片任务并重启后端，恢复后该任务凭原 task_id 续跑至完成
或失败入账；全程无整批重发、无静默判死。

### 10.【地基补强】数据层地基（migration ＋ schema 单源 ＋ 外键）
审计红线：无正式 migration 机制、schema 双源漂移、全库零外键。补：正式 migration 机制落地
（只许增量向前）；schema 收敛为单一真相源，另一处改为生成物或删除；关键关系补外键约束。
**验收**：空库仅靠 migration 即可建成现行 schema；全仓检索 schema 定义只剩一个真相源；
构造孤儿行插入关键关系表，必须被数据库外键拒绝。

### 11.【地基补强】测试回归门
审计存量：默认 test 跳测、CI 未生效，回归无门。补：CI 在每个 PR 上真跑全量测试并成为合并前置
（红灯不许合）；backend 与 frontend 默认测试命令跳测清零（修好，或显名移入手动套件并注明原因，
不许靠删测试/放宽断言换全绿）。
**验收**：任一 PR 触发 CI 全量测试，红灯时合并被门禁挡下；两端默认 test 命令跳测数为 0；
试点修复批的回归用例（storyboard-qc-timing、video-aspect-ratio、pipeline-video-reference-images、
subtitle-speaker-attribution、pipeline-assets-final-prompt 等）全部在门内常跑。

---

## 附录 A：Neon 首轮评判全文

> 来源：用户 2026-12-10 经手机 Gemini（Neon）转交；Neon 应助手拟定的评判提纲（先验真、再列实际打开文件、后独立评判）作答，读仓时主干为 `03a2cb7`。以下逐字转录，未改写其结论。

第一步：验真回答
* 复盘文档里的 R-20：归类为「流程与判级」，是助手 G4 判级错误——在 G4 成片终审呈报时，助手在列明横版、人物漂移、原生音轨三项硬伤后，仍以「试点收官口径（流程跑通＋缺口记账）」推荐通过，用流程完成度偷换了成片质量判据，把记账冒充处置（详见复盘第 4 章）。
* 正式生产前置清单第 12 项：分镜图先行锁定（由「附记：对标样本」增列并入第 5 章，置于第 1、2 项上游作为核心机制）——每镜先出静态分镜图，图中须含钉版角色与场景参考及状态标注（伤/服装/道具）；全集分镜图过一致性核验后，才许以图生视频逐镜生成，视频请求须以该镜分镜图为首帧/参考入参。
第二步：实际打开过的文件清单
核心三份文档（按序读完）：
* docs/target-effect-standard.md
* docs/audit-2026-12-10-full-review.md
* docs/corrections/2026-12-10-pilot-retrospective.md
代码与仓内事实核验文件：
* backend/src/services/pipeline.ts
* backend/src/services/pipeline-executors.ts
* backend/src/services/aesthetic-gates.ts
* backend/src/services/storyboard-qc.ts
* backend/src/services/ffmpeg-merge.ts
* backend/src/services/preflight.ts
* backend/src/services/cost-ledger.ts
* backend/src/services/episode-tts.ts
* backend/src/services/generation.ts（第 780–918 行及入参检索）
* backend/src/services/extraction.ts
* backend/src/services/asset-versions.ts（第 170–252 行）
* backend/src/services/batch.ts
* backend/src/services/subtitle.ts（第 1–100 行）
* backend/src/db/schema.ts（第 180–280 行）
* backend/src/agents/tools/storyboard-tools.ts（第 1–100 行）
* backend/workspace/prompts/storyboard_breaker.md
* backend/src/middleware/logger.ts（第 1–45 行）
* backend/src/index.ts（监听与鉴权检索）
* frontend/app/components/episode/GateDecisionPanel.vue（第 1–100 行）
* 仓库 origin/main 提交历史（git log，当前 HEAD 03a2cb7）
核心结论先行
这个工程目前是一套「流程骨架已跑通、但生产范式尚未对齐目标标准」的半成品：
* 审计 50/100 的工程体检基本属实，但尺子偏了——它评的是「Web 流水线工程健康度」，而非「能否稳定产出红果基准线短剧」。对照《成片效果目标标准》，Agent 层（73 分）和工程化（63 分）被明显高估。
* 源码里藏着一个审计和复盘都没点破的根本冲突：目标标准和前置清单 #12 要求「静态分镜图锁死构图＋图生视频克制微动」，但现有分镜提示词（backend/workspace/prompts/storyboard_breaker.md:8）把每个分镜定义为 8–15 秒、内部含 2–4 个可切镜子镜头的段落。单张静态首帧图锁不住段落内部切镜，不先改分镜粒度，#12 在技术上落不了地。
* 当前公开仓存在「文档超前于代码」的同步失真：复盘宣称已修并给出提交号的 7 项（R-01/06/07/10/13/14/15），在公开仓 origin/main（03a2cb7）源码和提交史里全部未合入。
* 离「稳定产出目标水准的短剧」还差四道坎：① 分镜粒度与生产范式切换（单镜分镜图锁定→图生视频）；② 声音—画面闭环（TTS 真正混音＋解决音画时长/写实口型对齐）；③ 真正能拦住串脸/串景/假过的质检与门禁；④ 工程护栏与路径收口（同步已修代码、消除三条执行路径分叉、预算 fail-closed）。
第三步：独立评判
1）对照目标标准，对审计七面打分的逐面评判
| 审计面 | 审计分 | 评判 | 核心理由与代码出处 |
|---|---|---|---|
| 1. 生成线适配器 | 50 | 偏高（建议 35–40） | 红线 #4 属实（generation.ts:787-805 仅恢复视频与 queued 任务，轮询中图片直接判死）。但对照目标标准，扣分账漏了三个直接伤成片的点：generation.ts:129 与 routes/characters.ts:18 仍写死 1920x1080；generation.ts:186 默认 generateAudio: params.generateAudio === false? 0: 1 与目标标准第 5 项相反；底层虽有 firstFrameUrl/lastFrameUrl（generation.ts:94-95, 290-291），但上层未贯通。 |
| 2. 流水线与编排 | 16 | 认同低分 | 审计三红线完全有据：pipeline.ts:428-455 非原子防重、pipeline.ts:483-509 对非 awaiting 门默认放行、aesthetic-gates.ts:149-162 无材料指纹。补充两点更致命的缺口：PIPELINE_STAGES（pipeline.ts:35-37）完全没有「分镜图生成与核验」阶段；batch.ts:23-32 是第三条裸奔路径，跳过 preflight 且不传参考图。 |
| 3. 数据层 | 50 | 工程分认同，业务建模漏评 | 无正式 migration、零外键、双源漂移属实。但对照目标标准第 3 项（状态连续性）与附记二，数据层缺少跨镜状态字段、运镜规格字段，且 asset-versions.ts:194-210 与 preflight.ts:38-44 的钉版与校验只覆盖 scene/character/styling，完全不管 storyboard_props 道具表。 |
| 4. API 与安全 | 71 | 认同 | middleware/logger.ts:35-44 确实明文打印非 multipart 请求体（前 500 字符，易泄 Key/口令）；鉴权 opt-in 等在本地单机可控、暴露公网即红线，71 分公允。 |
| 5. 前端 | 52 | 认同 | GateDecisionPanel.vue:45-47 确实把 v-else-if="!m.path" 放在 v-else-if="m.text" 之前，导致 G3 无图文字分镜全显「（材料缺失）」；配音/圣经/质检/账本入口残缺亦属实，52 分公允。 |
| 6. 工程化 | 63 | 明显偏高（建议 45–50） | 除审计指出的默认 test 跳测、CI 未生效外，公开仓出现文档与代码不同步（复盘宣称已修 7 项的 commit 均未推到 origin/main），属于典型的交付与版本卫生硬伤，63 分给高了。 |
| 7. Agent 层 | 73 | 严重偏高（建议 40–45） | 这是审计最大误判。storyboard_breaker.md:8, 32 既用「字数÷500」诱发 R-04，又强制「8–15 秒段落内含 2–4 个切镜」，与目标标准「分镜图先行锁定＋克制运镜」正面冲突；storyboard-tools.ts 保存端缺乏硬校验。作为决定上游给料质量的核心层，给 73 分脱离目标标准。 |
2）复盘 20 条问题分类是否准确、有无遗漏类别
整体分类清晰，但有三处具体归类不准、两类关键问题被漏掉：
* 归类不准的条目：
* R-08（场景资产整体缺位）：归为「工程缺陷」不准。源码 extraction.ts:13, 28 和 pipeline-executors.ts:76-84 明明写了场景提取和场景生图。试点 scenes 为空，根因是 pipeline.ts:175-180 把 extract 完成条件写成 chars.length > 0 || scenes.length > 0（用「或」不用「且」），再加上 preflight.ts:88 允许无场景引用直接过审——这是完成性判据与门禁设计缺陷，不是没写功能代码。
* R-09（无首尾帧衔接、无跨镜一致性核验）：归为「流程与判级」偏轻，结合附记一/二，它属于生产范式/架构缺失。
* R-11（声音两头不接）与 R-17（拼接无平滑化）：归入普通「工程缺陷」过宽，本质是工艺路线与架构选型未定版。
* 漏掉的两个类别：
* 生产范式/架构错配类：把「多子镜头文生视频」与「单镜分镜图锁定＋图生视频」、「原生开口」与「后期配音」这类决定成片上限的架构路线冲突单独列类，避免当普通 Bug 修修补补。
* 代码交付与多路径同步类：涵盖「文档标已修但主干未合入」以及「手动路由 / 流水线 / 批量队列三路径分叉」这类工程治理缺陷。
3）12 项前置清单的顺序与完整性评判
现有 12 项覆盖了大部分痛点，但执行顺序倒挂，且缺 4 项硬前提：
* 应该提前的：
* #12（分镜图先行锁定）必须提到第 1 位（附记虽口头说置于 #1/#2 上游，但清单结构里仍挂在文末）。
* #8（账本与预算 fail-closed）和 #9（门完整性三件套＋防双发车）应大幅提前到基础设施段——不先装好防重复发车和预算刹车，后面调一致性、重抽分镜图时很容易白烧钱。
* #3（首尾帧衔接）应排在 #2（跨镜一致性核验进 QC）之前：先建生成侧连续性机制，再建质检侧拦停标准。
* 应该合并的：
* #1（角色/场景参考图入请求）＋附记二（道具锚定）＋#12（分镜图先行锁定＋状态标注＋运镜规格）：高度耦合，建议整合为「资产三锚齐备（人/景/道具）」和「单镜分镜图锁定→图生视频入参打通」两项连贯动作。
* #2（跨镜一致性 QC）与 #5（dryrun/speaker/台词 QC）：同属 QC 门禁，应合并按「确定性硬规则（零成本先做）」和「视觉相似度/状态核验（后做）」分层落地。
* #10（面板渲染＋G4 包实测元数据）与 #11（G4 判级口径改版）：合并为「G4 终审可信化」。
* 必须补上的 4 项：
* 分镜粒度重构（单镜单图化）：改写 storyboard_breaker.md 与分镜模型，废除「单段 8–15 秒内部切 2–4 镜」的默认规则，否则 #12 无法成立。
* 三路径收口与主干同步：先将试点已修 7 项真正合入 main，再把 routes/tasks.ts、pipeline-executors.ts、batch.ts 收口到同一套视频发车与 preflight 函数。
* 音画时长对齐与写实口型策略：目标标准定了「关原生人声、后期混入 TTS」，但 ffmpeg-merge.ts 既没混音，也没定义「TTS 实际时长与镜头视频时长不等时谁服从谁」（建议改为先合成 TTS 定每镜时长下限，再按该时长生成视频，并明确写实人物说话镜头如何避免嘴型脱节）。
* 补堵「假完成」与「空资产放行」漏洞：修 pipeline.ts:175-180（extract 判定从 || 改强校验）与 preflight.ts:88（禁止!refs.length 静默通过）。
4）与审计、复盘的分歧（单独列出）
* 7 项试点修复在公开仓主干并不存在
* 复盘声称 R-01/06/07/10/13/14/15 已修并附了提交号（c09dfff 等）。
* 实查公开仓 origin/main（03a2cb7）：generation.ts:129 仍写死 1920x1080；pipeline-executors.ts:109-115 仍不传 referenceImageUrls；pipeline-executors.ts:66-75 仍不调 ensureCharacterFinalPrompt；storyboard-qc.ts:82-107 仍只有 passed/rejected、无 deferred/pending；episode-tts.ts:209-218 仍直接顺序累加无分镜时间偏移。文档已入仓、修复代码未同步。
* 分镜粒度与「分镜图先行锁定」根本冲突
* 审计和复盘都假设只要加上「分镜图先行锁定（#12）」就能稳住画面。
* 实查 backend/workspace/prompts/storyboard_breaker.md:8, 37：当前分镜是 8–15 秒、含 2–4 个内部切镜的段落。静态首帧图只能锁第 1 个子镜头，段内一切镜模型必重画。不把分镜拆回单镜粒度，#12 落不了地。
* 审计对 Agent 层（73）与工程化（63）给分过高
* 审计按通用软件视角只扣了 Agent 层 27 分；但对照《成片效果目标标准》，Agent 层直接产出分镜规格与提示词，当前规则与目标工作流冲突且保存端无硬校验，实效远不及 73 分。
* 不是「双模式分叉」，是「三路径分叉」
* 复盘把 R-07/R-15 归因于 UI 路由与 pipeline-executors.ts 的双模式分叉。
* 实查 backend/src/services/batch.ts:23-32：跨集批量执行器 productionBatchExecutor 是第三条独立调用 generateVideo 的路径，同样没走 preflightStoryboard，也没传 referenceImageUrls。
* 声音架构（R-11）不只是「关原生＋混入 TTS」
* 目标标准第 5 项与复盘把声音方案定版为「生成端关原生人声、后期拼接混入 TTS」。
* 但本工坊走的是真人写实路线（标准文档自称「困难模式」）。如果仍是先出视频、后配 TTS 再硬混，不仅会出现台词时长超出镜头时长的问题，近景/特写镜头还会出现「人物闭嘴但画外音在说话」的严重出戏。必须把 TTS 时长前置到视频生成之前，并区分「对口型特写（需口型驱动或避开正面口部特写）」与「反应镜/过肩/背影镜」。
5）独立结论：离「稳定产出目标水准的短剧」还差什么
* 先切范式，再修细节：把核心链路从 剧本 → 8–15秒多切镜段落 → 文生视频 彻底改成 剧本 → 单镜规格（含人/景/道具/状态/运镜）→ 静态分镜图生成与一致性核验 → 图生视频（微动）。这一步不改，后面调再多提示词和转场都达不到红果基准线。
* 补齐音画同步闭环：把 episode-tts 提前到视频生成前定每镜时长基准，在 ffmpeg-merge.ts 真正实现锁定音色 TTS 混音＋响度归一，并把 generation.ts:186 的 generateAudio 默认改为关闭。
* 把「纸面护栏」变成「真代码闸门」：先把本地 7 项修复推齐主干并收口三条生成路径，再补齐防双发车、门材料指纹、预算 fail-closed（cost-ledger.ts 无价拦停＋TTS 入账）以及真正能检出 dryrun、空资产、人物/场景漂移的 QC 判据。
* 给真人写实路线定清工艺边界：接受「写实＝困难模式」，在分镜设计层用正反打、过肩、特写反应镜和克制运镜规避模型大动作崩坏与写实口型穿帮——正如样本二所证明的，顺滑和稳定是分镜与锁定阶段设计出来的，不是视频模型抽卡抽出来的。

---

## 附录 B：Neon 复核全文

> 来源：用户 2026-12-10 经手机 Gemini（Neon）转交；Neon 应助手拟定的复核提纲（只报变化：7 项修复合入确认与事实分歧表态、6 项新问题复核、evidence 目检复核）作答，读仓时主干为 `c76c5be`。以下逐字转录，未改写其结论。

已同步至 origin/main 最新提交 c76c5be（含修复合入 fbf1bbb 与 evidence/ 全量素材），仅报复核变化与结论：
1）7 项试点修复复核与事实分歧表态
7 项修复均已通过提交 fbf1bbb 合入主干，逐项核验如下：
 * R-01（图片尺寸写死超限）— 已合入：backend/src/routes/characters.ts 移除 CHARACTER_IMAGE_SIZE = '1920x1080' 硬编码；backend/src/services/generation.ts:117-138, 201-212 新增 imageSizeForAspectRatio / resolveImageSize 按剧目画幅推导；backend/src/services/adapters/aliyun-image.ts:36-65 在 normalizeWanxSize 内补 [512, 1440] 等比钳制（单测：backend/tests/models-and-adapters.test.ts）。
 * R-06（视频画幅不对版）— 已合入：backend/src/services/generation.ts:140-192, 256-278 新增 videoRatioForAspectRatio / resolveVideoAspectRatio / resolveVideoResolution，在服务层统一落账 aspectRatio 与 resolution（单测：backend/tests/video-aspect-ratio.test.ts）。
 * R-07（流水线漏传钉版参考图）— 已合入：backend/src/services/pipeline-executors.ts:117-124 在 generateStoryboardVideo 中调用 resolveStoryboardReferenceImages(sb.id) 并传入 referenceImageUrls（单测：backend/tests/pipeline-video-reference-images.test.ts）。
 * R-10（QC 时序误杀）— 已合入：backend/src/services/storyboard-qc.ts:43-46, 94-126 扩展 qc_status 支持 'pending'，台词行 0 行时记 deferred: true、整镜落 pending 不终判（单测：backend/tests/storyboard-qc-timing.test.ts）。
 * R-13（TTS 说话人提取错误）— 修复部分已合入，QC 遗留项未动：backend/src/services/subtitle.ts:37-62 补 @提及 回退、backend/src/services/episode-tts.ts:55-66, 145-146 补 resolveSpeakerCharacter 前缀消歧（单测：backend/tests/subtitle-speaker-attribution.test.ts）；backend/src/services/storyboard-qc.ts:101-106 仍未拦 voiceProvider === 'dryrun'（与复盘原记「机制化未完」一致）。
 * R-14（字幕整体提前一镜）— 已合入：backend/src/services/episode-tts.ts:231-254 按分镜序累加时长计算 startSec 偏移，backend/src/services/subtitle.ts:132-160 消费该偏移（单测：backend/tests/subtitle-speaker-attribution.test.ts）。
 * R-15（流水线不补 final_prompt）— 已合入：backend/src/services/pipeline-executors.ts:74-88 在 generateAssets 中复用 ensureCharacterFinalPrompt 与 ensureSceneFinalPrompt（单测：backend/tests/pipeline-assets-final-prompt.test.ts）。
明确表态：撤回上一轮「分歧 1（7 项已修未合入）」。该判断仅对应上一轮读仓时的 03a2cb7 快照；fbf1bbb 合入后主干已与复盘对齐，同时撤销我上一轮在「工程化」打分中针对此项的额外扣分理由（但测试跳测、CI 未生效等其余工程化扣分不变）。
2）6 项新问题在新代码（c76c5be）上的复核
6 项全部依然成立（03a2cb7..c76c5be 均未触及对应逻辑）：
 * 分镜粒度与前置清单 #12 冲突 — 依然成立：backend/workspace/prompts/storyboard_breaker.md:8, 37 未改动，仍定义一个分镜为 8–15 秒、内部含 2–4 个可切镜子镜头的段落。
 * batch 第三条执行路径分叉 — 依然成立：backend/src/services/batch.ts:23-32 未改动，productionBatchExecutor.submit 仍直接调 generateVideo，跳过 preflightStoryboard 且不传 referenceImageUrls。
 * generateAudio 默认开启 — 依然成立：backend/src/services/generation.ts:274 仍为 generateAudio: params.generateAudio === false ? 0 : 1。
 * extract 完成判据用「或」— 依然成立：backend/src/services/pipeline.ts:175-180 仍为 chars.length > 0 || scenes.length > 0，无场景即可跳过提取步。
 * preflight 无资产静默通过 — 依然成立：backend/src/services/preflight.ts:88 仍为 !refs.length 时直接跳过资产校验且保持 assetsOk = true。
 * 道具未入钉版与校验范围 — 依然成立：backend/src/services/asset-versions.ts:194-210 与 backend/src/services/preflight.ts:38-44 均未改动，仅处理 scene/character/styling，完全忽略 storyboard_props。
3）evidence/ 样本与试点成片目检复核
evidence/ 素材完整（含两个样本原片及 12 张代表帧、试点定妆照 2 张、合成长图 1 张、5 段分镜原片及带字幕成片），对照《成片效果目标标准》更新以下 3 点判断：
 * 确认并加重「人物同一性」失分（比文字复盘更严重）：
   * 定妆照 evidence/pilot-episode1/10-linwan-makeup-round2.png（林晚：圆润脸、米白半高领罗纹针织衫、披发）与 evidence/pilot-episode1/11-chenkai-makeup-round2.png（陈恺：深灰西装＋蓝衬衫）对比 shot1.mp4–shot5.mp4 实抽画面：林晚不仅「与定妆照不同」，而是镜间连换 3–4 张脸与 3 套服装（shot3 圆领针织衫成熟脸 → shot4 突变为白色西装外套＋扎低马尾的第三张脸 → shot5 又切回披发圆领衫＋帆布包）；陈恺在 shot1（深灰西装背影）→ shot2（浅米色西装＋白衬衫＋换脸）同样断崖跳变。
   * 场景亦证实「五镜五店」（shot1 临街大玻璃＋皮沙发＋红伞 → shot2 暗调暖黄吊灯 → shot4 亮窗绿植白墙 → shot5 砖墙书架小店），色温与空间完全断裂。
 * 确认画幅与音轨实测事实：
   * ffprobe 实测 evidence/pilot-episode1/shot1.mp4–shot5.mp4 全为 1920x1080 横屏，final-episode1-subtitled.mp4 为 720x1280（30.19s）上下大黑边强行嵌横屏（与 evidence/pilot-episode1/00-composite-final-round.png 抽帧一致），音轨为 48kHz 原生音轨（未混入 TTS）。
 * 对照双样本后，强化上一轮「写实对话戏口型与调度」的修正判断：
   * 样本一（evidence/benchmark/frames/frame-01-protagonist-closeup.png、frame-02-bloodied-closeup.png、frame-04-classroom-children.png、frame-05-soldier-confrontation.png）与样本二（evidence/benchmark/frames2/frame2-01-chenfeng-cultivation-face.png、frame2-02-chenfeng-classroom-face.png、frame2-05-classroom-two-shot.png）确实在跨景别换脸抑制、血迹状态延续、跨装识别点保留（陈枫耳环/眉眼）与空间色调统一上明显压过试点。
   * 但实看 evidence/pilot-episode1/shot2.mp4–shot5.mp4 可发现：现代都市明亮日景＋高比例正面张嘴对话近景比样本一（低饱和暗调动作冲突）和样本二（动画风）更暴露口型与微表情破绽。这进一步坐实我上一轮的工艺分歧：真人写实对话戏按标准第 5 项切「关原生人声＋后期混入 TTS」后，必须同步解决TTS 时长前置定镜长与正面说话特写的口型驱动/景别规避，否则画面再稳也会因「嘴型和配音对不上」掉出基准线。
