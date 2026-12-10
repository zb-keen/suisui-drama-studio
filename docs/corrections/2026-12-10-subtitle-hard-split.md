# 字幕按字数比例硬切时间轴（研读原版立档）

- **现象**：原版整集字幕（buildEpisodeSubtitleCues）把每镜时长按台词字数比例切分给各句——字数多的句子分到更长时间，与每句真实语音时长无关；语速变化、停顿、旁白混排时字幕与声音系统性错位。（来源：研读原版 `services/subtitle.ts`。）
- **根因**：在没有逐句时长数据的年代用比例近似，是数据缺失下的将就；但逐句 TTS 一旦存在，真实时长就是现成的，继续硬切就是拿近似冒充事实。
- **影响**：拼接烧字幕、字幕下载两面的对齐质量；错位在成片里是观众直接可见的缺陷。
- **处置**：阶段 3 已改为按句对齐：逐句 TTS 落 storyboard_lines（含 duration_sec），buildAlignedSubtitleCues 按逐句时长累加时间轴；拼接与字幕下载均优先对齐路径，未合成齐才回退旧比例切分（回退口径已在 BUILD-LOG 阶段 3 显名）。证据：BUILD-evidence/stage3-dryrun.json 字幕对齐两断言。
- **升格**：已回写为口径——「有真实数据时不许用近似冒充」并入 AGENTS.md 干活规矩 9（确定性/真实数据优先）的立法背景；状态：guarded。

- **脚手架换代补记（2026-12-10）**：本记录守护的工程事实已转入项目根 `AGENTS.md` 的项目红线/工程事实；方法论与复盘机制以仓内 pstack 的 /correct（`.pstack/skills/correct/`）为准，强制者映射见 `docs/pstack-local-mapping.md`。本记录保留为 /correct 的输入素材。
