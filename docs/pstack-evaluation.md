# pstack 引入评估 — 先评估、后引入（2026-12-10）

> 用户定版口径：脚手架用土豆姐（Lauren Tan / poteto）的 pstack 方法论，但**不整套无条件搬入**——
> 先逐项评估，只 vendor 判定「引入」的部分。本文件是评估正本；引入结果见 `.pstack/VENDORED.md`。

**被评估对象**：pstack v0.15.51（来源仓 github.com/cursor/plugins 的 `pstack/` 目录，上游提交 `ea36ce9a157adb2d05bcf9b7aa757e5c4b259edc`，MIT）。
全集构成：poteto-mode 入口（含 22 playbooks）+ 36 个工作流 skills + 24 个 principle skills + agents 2 + automations（benny）+ docs（guide/harness）+ assets，共 643 文件。

**判据（从严）**：只引入「对这个单人小工程真能改变干活质量」的件。为大团队、高频 PR、Cursor 桌面环境设计的，
在本工程没有对应工作量的，判不引入；与已定版机制职责重叠的，判不引入；一次性对话技巧不占仓位。

**本工程的真实工作（判定基准）**：
① 工程本身的维护与扩展施工——单人 + agent、全栈 TypeScript、只本地 git 提交（不配 remote、不开 PR）、先服务层后入口；
② agent 驱动生产的纪律——双模式同流转、成本账本、幂等恢复、质检门、长跑无人值守；
③ 阶段验收方式——干跑证据（external_api_called=false）+ typecheck/测试全绿 + BUILD-LOG 对账、功能地图活文档。

## 一、poteto-mode 与 22 playbooks

poteto-mode 本体：**引入** —— 总入口与任务路由，本工程一切严谨施工的起步方式；其附属 `worker.md`（子代理工人规矩）随同引入。
其内部的 PR 工具链不引入：`scripts/watch-pr/`（盯 PR 状态的脚本，本工程无 PR）、`references/bugbot-triage.md`（Cursor Bugbot 专用，本环境不存在）已剔除，不留在仓内。

| playbook | 判定 | 理由（一句） |
|---|---|---|
| feature | 引入 | 新功能施工主剧本，是后续每个新阶段/新层的主路径 |
| bug-fix | 引入 | 缺陷修复主剧本，与 /correct 配套使用 |
| refactoring | 引入 | 原版大单体（4000+ 行前端单文件等）的渐进重构是常态工作 |
| investigation | 引入 | 故障与异常定位（任务卡死、成本对不上）是运维常态 |
| multi-phase-plan | 引入 | 本工程按阶段推进已成定式，后续真实生产接入仍是多阶段活 |
| autonomous-run | 引入 | 无人值守长跑正是自动模式的生产形态，有对应工作量 |
| pause-safely | 引入 | 双模式 pause/接管是本工程自有机制，中途安全暂停有真实落点 |
| session-pickup | 引入 | 跨会话续工靠仓内正本接续，本工程会话多、跨度长 |
| eval | 引入 | 干跑断言、质检判定、后续模型选型都有真实评测面 |
| hillclimb | 引入 | 提示词与参数的迭代爬坡是生产期出图质量/成本调优的常态 |
| perf-issue | 引入 | 生成链路时延（轮询、拼接、批量吞吐）是已知的真实议题 |
| prototype | 引入 | 分叉先做原型再定案，poteto-mode 明文路由到它，与 arena 配套 |
| trace-forensics | 引入 | 凭 task_id 追一条镜的生命周期，是本工程排障的实际手法 |
| runtime-forensics | 引入 | 长跑服务与批量队列的运行时异常定位有真实落点 |
| worktree-cleanup | 引入 | 单写手 + worktree 纪律的配套收尾，并行施工在用 |
| authoring-a-skill | 引入 | 给本工程写项目本地技能（如验证技能的产物）时的规矩 |
| visual-parity | 不引入 | 逐像素复刻参考 UI 的剧本；本工程前端是自主维护的工作台，没有照参考复刻的工作 |
| opening-a-pr | 不引入 | 本工程红线为只本地提交、不配 remote，PR 流程不存在 |
| shipping | 不引入 | 把绿色 PR 栈落地的发布剧本，依赖 PR 栈，无对应工作量 |
| babysit | 不引入 | 盯 PR 到绿的看护剧本，为团队高频 PR 场景设计，本工程无 PR |
| autopilot-stack | 不引入 | stacked PR 自动驾驶，本工程无 PR 栈 |
| autopilot-full | 不引入 | 全自动 PR 流水线，同上 |

小计：playbooks 引入 16 / 22。

## 二、36 个工作流 skills

| skill | 判定 | 理由（一句） |
|---|---|---|
| poteto-mode | 引入 | 总入口，见上 |
| correct（/correct） | 引入 | 已定版的失败复盘机制：归类错类、在最高层级让它不再发生；docs/corrections 对接它 |
| poteto-help | 引入 | 帮接手 agent 在已引入集合里选对技能/剧本，近零成本、减少误用 |
| architect | 引入 | 先定类型、签名与模块结构再写码，与「先服务层后入口」的施工顺序同构 |
| arena | 引入 | 方向分叉同题并行摘优是已定版工作方式，后续模型/方案选型直接用 |
| benchmark-checklist | 引入 | 本工程要上报成本、时延、过审率等数字，测量可信度审查有真实落点 |
| blast-radius | 引入 | 变更前列影响面是既定纪律（共享状态/配置变更），有现成工作量 |
| create-verification-skill | 引入 | 本工程验收靠干跑脚本驱动真实服务层，与它生成的项目本地验证技能同形 |
| figure-it-out | 引入 | 无现成剧本的大型跨切面活的可审计兜底，是 poteto-mode 的既定路由终点 |
| how | 引入 | 改码前先讲清「怎么工作、该放哪层」，直接服务引擎/驾驶员分层 |
| interrogate | 引入 | 开工前对规格与方案做对抗性质询，是本工程既有规格门的原版形态 |
| maintain-verification-skill | 引入 | 它明文管「验证技能与功能地图保持诚实」，与 FEATURE-MAP 活文档纪律严丝合缝 |
| show-me-your-work | 引入 | 长跑/无人值守工作的决策留痕，正对自动模式生产的审计需求 |
| swarm | 引入 | 并行 fan-out 覆盖（多集核查、全仓巡检）是本工程真实的并行工作形态 |
| tdd | 引入 | 口径克制（只在明确要求或有廉价回归靶时用），合「改断言保精神」的既有做法 |
| typescript-best-practices | 引入 | 全栈 TypeScript，读改任何 .ts 直接受益，与代码面完全重合 |
| why | 引入 | 设计动因与回归的带引用考据，对 BUILD-LOG 记账与「为什么这么定」的追溯 |
| setup-pstack | 不引入 | 写 Cursor 的 ~/.cursor/rules 模型配置；本工程运行在 Muse 侧，无此落点 |
| automate-me | 不引入 | 把个人偏好沉淀成个人 -mode 技能的元工具；本工程沉淀走 /correct 与 AGENTS 薄层 |
| bro | 不引入 | 把消息改写成大白话的沟通小工具，不改变施工质量 |
| create-formal-verification-skill | 不引入 | 形式化验证对单人短剧工程过重；高代价错误已由确定性干跑与账本闸覆盖 |
| in-your-own-words | 不引入 | 复述用户目标的一次性对话技巧，不占仓位 |
| ketchup | 不引入 | 聊天进度速览是对话层便利；本工程进度正本是 BUILD-LOG |
| ketchup-video | 不引入 | 同上且需生成视频速览，无对应工作量 |
| maintain-formal-verification-skill | 不引入 | 随形式化验证一并不引入，没有被维护的对象 |
| make-bot-ui | 不引入 | bot UI 专用件；本工程前端是既有 Nuxt 工作台维护，不涉及 |
| no-comments | 不引入 | 依赖 Comment Sicko 特定人格清注释的个人工具链；本工程注释口径不靠它 |
| no-prose | 不引入 | 把散文规则转代码闸的元审计，其层级处置已由 /correct 覆盖，文档面小不必双轨 |
| recall | 不引入 | 从聊天历史重建上下文；本工程上下文正本是仓内文件，不靠聊天考古 |
| reflect | 不引入 | 从对话挖学习改技能的第二套沉淀回路；本工程沉淀已由 /correct 统一收口 |
| reframe | 不引入 | 帮操作者换词重述问题的辅导工具，不改变交付质量 |
| sharpen | 不引入 | 提示词加工的一次性对话技巧，不占仓位 |
| statechart | 不引入 | TLA+/Lean 形式化建模，无对应工作量；状态机靠落库 + 干跑验 |
| teach | 不引入 | how+why 的教学组合，面向讲解场景；本工程交付物是代码与成片 |
| technical-writing | 不引入 | 整套文档写作标准对本工程的小文档面收益不抵切换成本，已有活文档口径 |
| unslop | 不引入 | 去文字 AI 味的润色工具，作用于对外文案，不改变工程质量 |

小计：skills 引入 17 / 36。

## 三、24 个 principle skills

| principle | 判定 | 理由（一句） |
|---|---|---|
| principle-attack-the-premise | 引入 | 同一前提连败两次先验前提，本工程调试（导出/拼接反复失败）真实会用 |
| principle-boundary-discipline | 引入 | 守卫集中在系统边界，正是 preflight/适配器/配置的现有形态 |
| principle-build-the-lever | 引入 | 干跑脚本与 run-episode CLI 就是「先造杠杆」，已在发生 |
| principle-encode-lessons-in-structure | 引入 | 教训进结构而非散文，是 /correct 在本工程的本地形态 |
| principle-explain-the-number | 引入 | 成本、时延、过审率先说清口径才许上报，账本与干跑指标天天用 |
| principle-fix-root-causes | 引入 | 与「先解释为何漏拦再修」的既定调试纪律重合 |
| principle-foundational-thinking | 引入 | 先定核心类型与数据结构——四层补强全是先建表、先定状态 |
| principle-guard-the-context-window | 引入 | agent 驱动生产时长输出与大文件多，上下文守卫是日常必需 |
| principle-laziness-protocol | 引入 | 偏向删除与最小改动，单人小工程防臃肿的对症原则 |
| principle-make-operations-idempotent | 引入 | 恢复只续不重生、记账幂等是本工程硬事实，原则与实现互证 |
| principle-migrate-callers-then-delete-legacy-apis | 引入 | 在原版副本上改造，旧路径迁移并删除是常态（如字幕旧路径被取代） |
| principle-minimize-reader-load | 引入 | 单人维护，可读性直接决定每次接手的成本 |
| principle-model-the-domain | 引入 | 圣经、账本、状态机都是领域建模产物，后续扩展继续用 |
| principle-never-block-on-the-human | 引入 | 可逆工作不等拍板，与「只停四时刻」的分工严丝合缝 |
| principle-outcome-oriented-execution | 引入 | 分阶段施工按目标架构收敛，本工程五阶段正是此形态 |
| principle-prove-it-works | 引入 | 干跑证据 + 回读验账的验收文化就是它 |
| principle-redesign-from-first-principles | 引入 | 新需求并入既有设计时先重审——四层补强即按此落的地 |
| principle-separate-before-serializing-shared-state | 引入 | 单写手与 worktree 纪律的原则形态；共享状态先分所有权 |
| principle-sequence-verifiable-units | 引入 | 多步工作拆成各自可验的小单元，是阶段验收方式的原则正本 |
| principle-subtract-before-you-add | 引入 | 在原版大单体上改造，先清死路再建新层是实际施工顺序 |
| principle-test-behavior-not-implementation | 引入 | 「改断言保精神、守可观察行为」的测试口径正本 |
| principle-type-system-discipline | 引入 | 全栈 TS + 状态机，让非法状态不可表示与表结构直接对应 |
| principle-exhaust-the-design-space | 不引入 | 触发面是无先例 UI 交互先做多原型对撞；架构分叉已由 arena 覆盖，UI 无先例情形在本工程稀薄 |
| principle-experience-first | 不引入 | 产品/UX 取舍原则；本工程的产品与审美取舍由用户本人拍板，不由 agent 以它裁决 |

小计：principles 引入 22 / 24。

## 四、其余组成部分

| 组成 | 判定 | 理由（一句） |
|---|---|---|
| agents/poteto-agent.md | 不引入 | Cursor 环境的 agent 定义格式；本工程子代理由 Muse 侧调度，工人规矩以 poteto-mode 的 worker.md 为准 |
| agents/comment-sicko.md | 不引入 | 与 no-comments 配套的个人代码洁癖人格，无对应工作 |
| automations/benny | 不引入 | 面向团队 GitHub 仓库的 issue 分诊/复现机器人（Cursor automations）；本工程无公开 issue 流、无该运行时 |
| docs/guide | 不引入 | 面向 Cursor 用户的上手教程；接手 agent 从 poteto-mode 本体入门即可，不改变施工质量 |
| docs/harness | 不引入 | 在 Claude Code 里以插件方式安装 pstack 的适配映射；本工程是 vendored 副本，映射无落点 |
| assets/logo.png | 不引入 | 上游品牌素材，与本工程无关 |
| README.md（上游） | 不引入 | 内容是插件安装说明，与 vendored 用法不符、留着会误导；出处与版本由 `.pstack/VENDORED.md` 承载 |
| plugin.json + LICENSE | 引入（随树保留） | 版本与作者正本、MIT 许可证原文，vendored 的署名与版本记录所在 |

## 五、汇总

- 引入：poteto-mode 本体（含 16 playbooks、worker.md）+ 工作流 skills 17 + principles 22 + plugin.json/LICENSE —— vendored 落 `.pstack/`，共 72 个上游文件，逐字节与上游一致（已用 cmp 全量核对）。
- 不引入：playbooks 6、skills 19、principles 2、agents 2、automations、docs、assets、上游 README、poteto-mode 内 PR 工具链 —— 均未留在仓内。
- 自创脚手架处置（同批）：删除 `docs/rules-enforcement-map.md`（降为映射说明 `docs/pstack-local-mapping.md`）；`docs/corrections/` 改对接 /correct；`AGENTS.md` 瘦身为项目红线薄层 + pstack 指针。
