# corrections — /correct 的输入素材落点

本目录存放本工程的失败复盘记录，作为 pstack **/correct** 机制的输入素材。

**机制以 pstack 原文为准**：`.pstack/skills/correct/SKILL.md` —— 被纠正后，先把重复犯的错归成「类」，
再在最高可行的层级让它不可能再犯（架构 → 类型 → lint/CI → 测试 → 文档最后），并证明新检查能拦住真实旧错；
规矩与强制者的对照表维护在 `docs/pstack-local-mapping.md`。本目录不另设本地回路（原自创回路已于 2026-12-10 撤除）。

## 本目录的用法（对接 /correct）

- 踩坑或被纠正当轮，在本目录落一条记录（一条一个错类），作为 /correct 的证据输入；
- /correct 运行时通读本目录 + 近期提交与评审意见，按类处置；处置结论回写到对应记录末尾（状态：open / guarded / ruled）；
- 记录沿用五节格式便于 /correct 归类：**现象 / 根因 / 影响 / 处置 / 升格**，文件名 `YYYY-MM-DD-<短横线标题>.md`。

## 既有记录（2026-12-10 建档，来源为研读原版 huobao-drama 的发现）

- `2026-12-10-cost-bound-to-gateway.md` — 成本估算绑死单一网关（Firemux），其余厂商成本不可见；
- `2026-12-10-task-state-in-memory.md` — 提取/提示词批量任务状态只存进程内存，重启即丢、无从恢复；
- `2026-12-10-subtitle-hard-split.md` — 字幕按字数比例硬切时间轴，与真实语音时长脱节。
