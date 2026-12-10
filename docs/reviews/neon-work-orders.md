# Neon 编码任务单（定版前置清单 0–11，共 12 单）

> 任务来源：`docs/reviews/2026-12-10-dual-model-review-closure.md` 第 3 节「定版前置清单（执行正本）」。
> 每单对应清单同号项，验收标准与闭环文档逐项对齐；两处表述冲突时以闭环文档为准。

## 协作规矩（卷首定版）

- **分工**：Neon 写代码、提 PR；Muse 负责审核（回读代码＋跑测试＋实测验活），过关才合并；
  用户只管方向分叉与花钱拍板。
- **执行方式（一次性全做完）**：12 单按 0→11 顺序**一次做完**，不分批等批。
  每单一个分支、一个 PR；**后单基于前单分支（stacked PR）**，中途**不停下来等审核**——
  审核在全单提完后由 Muse 按序进行、按序合并。
- **设计分叉处置**：实现中遇到设计分叉，不许停工请示——在 PR 描述里写明「分叉点＋所选方案＋理由」，
  按所选方案继续干；审核方不同意时在 PR 里驳回并给出处，由 Neon 在原分支上改。
- **每单 PR 描述必须写明**：对应清单项号、改动文件清单、自测命令与结果
  （`npm run typecheck`＋相关单测）、干跑证据落点（`BUILD-evidence/`，含 `external_api_called=false`）。

## 通用红线（每单适用，越线即停工上报）

1. **不碰百炼 Key 与 ai-configs 配置**：不读、不改、不回显任何 Key 值；
   配置结构如需变更，只在 PR 里提出方案，等审核方确认后再动。
2. **测试一律 mock / 干跑**：不许真实调用任何付费或耗免费额度的接口（文本/图片/视频/TTS 全线）；
   本地验证走可注入执行器范式，干跑证据落 `BUILD-evidence/` 并写明 `external_api_called=false`。
3. **分支＋PR，不许直推 main**；分支名用 `neon/prereq-<项号>-<slug>`。
4. **项目红线同等适用**（见仓内 `AGENTS.md`）：恢复只续不重生、失败入账
  （价格未知写 cost=null/priced=false，不许假装 0 元）、原版只读、同一代码树单写手。
5. **活文档同步**：功能/架构变更当轮同步 `docs/FEATURE-MAP.md` 与 `docs/ARCHITECTURE.md`。

---

## WO-0 分镜粒度重构（单镜单图）

- **目标**：一个分镜＝一个镜头＝一张静态分镜图；废除「8–15 秒段落、内部切 2–4 镜」的默认规则
  与「字数÷500」时长锚定；分镜保存端加硬校验，段落式定义不许落库。
- **对应清单**：第 0 项（#12 的硬前提）。
- **涉及面**：`backend/workspace/prompts/storyboard_breaker.md`；
  `backend/src/agents/tools/storyboard-tools.ts`（保存端校验）；分镜数据模型
  （`backend/src/db/schema.ts` 分镜相关字段）。
- **本单红线**：只改新产物的规则与保存校验，不迁移、不删除存量旧分镜数据；
  与粒度无关的提示词章节不顺手改动。
- **验收标准**：新规分镜产物逐条回读——每镜恰绑定一张分镜图、时长为单镜时长、无段内切镜定义；
  构造旧规段落式样本，保存端必须拒绝落库。

## WO-1 三路径收口 ＋ extract/preflight 判据补堵

- **目标**：三条视频发车路径收口到同一套发车函数与同一套 preflight；
  extract 完成判据改强校验；preflight 禁止无资产静默通过。
- **对应清单**：第 1 项。
- **涉及面**：`backend/src/routes/tasks.ts`、`backend/src/services/pipeline-executors.ts`、
  `backend/src/services/batch.ts`、`backend/src/services/pipeline.ts`（extract 判据，:175-180）、
  `backend/src/services/preflight.ts`（:88）。
- **本单红线**：收口后三条路径不得保留各自的发车逻辑副本；不改变对外 API 的请求/响应形状。
- **验收标准**：三条路径各发一镜，回读任务参数——走同一发车函数、同一 preflight 实现、参考图俱在；
  无场景样本在 extract 步被拦停；无资产引用样本在 preflight 被驳回而非放行。

## WO-2 刹车先行（账本 fail-closed ＋ 门完整性三件套 ＋ 防双发车）

- **目标**：TTS 入账、价格表入表、预算 fail-closed；resume 正向白名单、决断包材料指纹、
  并发重复发车上锁。
- **对应清单**：第 2 项。
- **涉及面**：`backend/src/services/cost-ledger.ts`、价格表数据、TTS 记账路径；
  `backend/src/services/aesthetic-gates.ts`（材料指纹、决断失效）；
  `backend/src/services/pipeline.ts`（resume 白名单、防双发车）。
- **本单红线**：价格表只许填已核实的官方价目；未核实项保持 cost=null 并触发拦停，不许估价填数。
- **验收标准**：任一集账本可逐笔对到平台额度消耗；人为调低预算须真拦停；无价目项发车被拒；
  换定妆后旧 G1 决断自动失效重开；同集双开 run 被拒；门已驳回时 resume 抛错。

## WO-3 资产三锚 ＋ 分镜图锁定入参打通

- **目标**：道具补进钉版与校验范围，三锚齐备；流水线新增「分镜图生成与一致性核验」阶段；
  分镜图过核验后作为首帧/参考入参贯通图生视频，同场景连续镜尾帧衔接首帧。
- **对应清单**：第 3 项。
- **涉及面**：`backend/src/services/asset-versions.ts`、`backend/src/services/preflight.ts`、
  `backend/src/services/generation.ts`（firstFrameUrl/lastFrameUrl 贯通）、
  `backend/src/services/pipeline.ts`（阶段定义）、`backend/src/services/pipeline-executors.ts`。
- **本单红线**：本单的一致性核验只做「分镜图存在性＋三锚引用完整性」层；
  视觉相似度判据属 WO-4 第二层，不许在本单调用任何生成/识别接口做相似度。
- **验收标准**：任抽一镜回读任务参数——角色、场景、道具参考与分镜图入参俱在，缺任一 preflight 拦停；
  分镜图未过核验的镜不得进入视频生成；同场景三镜连播抽帧，关键陈设与光线方向一致、无跳变。

## WO-4 跨镜一致性 QC（确定性硬规则先行、视觉相似度后行）

- **目标**：第一层确定性硬规则——provider≠dryrun、speaker 必中角色名册、台词与剧本逐字比对、
  无资产/空资产驳回；第二层视觉核验——人脸相似度＋场景相似度，不达标落 rejected、不进拼接。
- **对应清单**：第 4 项（含 R-13 遗留闭环）。
- **涉及面**：`backend/src/services/storyboard-qc.ts`（dryrun 判据在 :101-106 一带补齐）、
  台词/说话人判据相关路径。
- **本单红线**：第一层零外部调用；第二层若需调用付费识别接口，**先停手**，
  在 PR 里写明方案与成本口径等审核方确认，不许先调后报。
- **验收标准**：拿试点五镜（`evidence/pilot-episode1/`）回放新 QC，必须全数报出漂移；
  构造 dryrun/错名样本必被驳回；改一字台词必被检出。

## WO-5 声音闭环

- **目标**：generateAudio 默认改关；TTS 合成前置定镜长；ffmpeg-merge 真混音＋响度归一；
  写实口型策略落进分镜规格。
- **对应清单**：第 5 项。
- **涉及面**：`backend/src/services/generation.ts`（:274 默认值）、
  `backend/src/services/episode-tts.ts`（合成时序前置）、
  `backend/src/services/ffmpeg-merge.ts`（混音/归一）、
  `backend/workspace/prompts/storyboard_breaker.md`（口型规避规则，衔接 WO-0 新规）。
- **本单红线**：混音与对位验证一律用干跑素材＋本地 ffmpeg，不许为验音轨真实调用 TTS/视频接口。
- **验收标准**：成片音轨逐句回读＝剧本台词＋锁定音色；全集 TTS provider 无 dryrun；
  任抽一镜，TTS 时长 ≤ 镜长且音画对位抽帧无「闭嘴出声」镜；第二集同角色声音与第一集同源可辨。

## WO-6 拼接平滑化

- **目标**：拼接层标配响度归一＋同剧色调基线＋按分镜意图选转场。
- **对应清单**：第 6 项。
- **涉及面**：`backend/src/services/ffmpeg-merge.ts`（与 WO-5 同文件，本单基于 WO-5 分支继续）。
- **本单红线**：不许另起炉灶重写 merge；在 WO-5 的混音实现上增量加平滑化。
- **验收标准**：全片响度实测达标、相邻镜色温差在阈值内、过渡抽帧无跳变感（终判仍归用户眼验）。

## WO-7 真竖屏生产

- **目标**：9:16 原生生成贯通全链；移除或显式报错一切「黑边画布嵌横屏」的兜底路径。
- **对应清单**：第 7 项。
- **涉及面**：`backend/src/services/generation.ts`（画幅推导）、
  `backend/src/services/ffmpeg-merge.ts`（画布逻辑）。
- **本单红线**：不许以裁剪横屏冒充原生竖屏；成片不满幅即视为未达标。
- **验收标准**：成片像素回读为目标画幅且内容满幅、无黑边（以 `evidence/` 试点成片的黑边形态为反例样本）。

## WO-8 G4 终审可信化

- **目标**：决断面板「（材料缺失）」判定顺序修复；G4 决断包元数据以文件本体实测回填；
  判级呈报口径改版（质量判据逐项、完成度另表）。
- **对应清单**：第 8 项。
- **涉及面**：`frontend/app/components/episode/GateDecisionPanel.vue`（:45-47 v-else-if 顺序）、
  决断包组装路径、G4 呈报模板。
- **本单红线**：判级口径改版只改呈报与判据清单，不动门的状态机语义（状态机属 WO-2 范围）。
- **验收标准**：G4 包内时长/分辨率/音轨与文件本体实测逐项一致；面板材料非空渲染有断言测试；
  下一集 G4 呈报含质量判据清单逐项结论，且不出现以完成度为由的通过推荐。

## WO-9 图片任务恢复链

- **目标**：图片生成任务纳入恢复链——进程中断/重启后凭 task_id 续轮询至完成或如实失败入账，
不许整批重发、不许静默判死。
- **对应清单**：第 9 项（审计红线：图片任务恢复断裂）。
- **涉及面**：`backend/src/services/generation.ts`（任务恢复段，现仅恢复视频与 queued 任务）、
`sys_task` 状态流。
- **本单红线**：恢复只续不重生（项目红线 6）；恢复失败必须显名入账，不许吞掉。
- **验收标准**：人为中断一个轮询中的图片任务并重启后端，恢复后该任务凭原 task_id 续跑至完成
或失败入账；全程无整批重发、无静默判死。

## WO-10 数据层地基（migration ＋ schema 单源 ＋ 外键）

- **目标**：正式 migration 机制落地；schema 收敛为单一真相源；关键关系补外键约束。
- **对应清单**：第 10 项（审计红线：无正式 migration、schema 双源漂移、全库零外键）。
- **涉及面**：`backend/src/db/`（schema 定义与 migration 目录）、建表/启动入口。
- **本单红线**：migration 只许增量向前，不许改写已发布 migration；
存量本地库升级前自动备份，升级失败可回滚。
- **验收标准**：空库仅靠 migration 即可建成现行 schema；全仓检索 schema 定义只剩一个真相源
（另一处改为生成物或删除）；构造孤儿行插入关键关系表，必须被数据库外键拒绝。

## WO-11 测试回归门

- **目标**：CI 在每个 PR 上真跑全量测试并成为合并前置；两端默认测试跳测清零。
- **对应清单**：第 11 项（审计存量：默认 test 跳测、CI 未生效）。
- **涉及面**：CI 配置（如 `.github/workflows/`）、`backend` 与 `frontend` 的测试脚本与跳测项。
- **本单红线**：不许靠删测试或放宽断言换全绿；跳测清零指修好，或显名移入手动套件并注明原因。
- **验收标准**：任一 PR 触发 CI 全量测试，红灯时合并被门禁挡下；两端默认 test 命令跳测数为 0；
试点修复批的回归用例（storyboard-qc-timing、video-aspect-ratio、pipeline-video-reference-images、
subtitle-speaker-attribution、pipeline-assets-final-prompt 等）全部在门内常跑。

---

## 施工顺序与审核衔接

- 12 单按 WO-0 → WO-11 顺序一次做完，stacked PR 逐单叠提；其中 WO-0/1/2 是纯代码、
零外部调用的地基段，先行落地，后单顺势叠上。
- Muse 在 12 单全部提出后按序审核、按序合并；被驳回的单在原分支修改，不另开新分支。
- 全部合并后，由 Muse 以定版清单 0–11 逐项做总验收（回读＋测试＋干跑实测），
验收结论落仓；正式剧集在清单清零前不开（闭环文档定版口径）。
