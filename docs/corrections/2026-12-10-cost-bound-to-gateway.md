# 成本估算绑死单一网关（研读原版立档）

- **现象**：原版 sys_task 的成本只在 `estimateTaskFiremuxCost` 一条路径上估算——仅当配置 base_url 是 Firemux 网关时才有 cost_info，其余厂商/直连配置一律无成本，失败时 failTask 还把 cost_info 置 null。结果：换个服务商，成本全面不可见；抽卡失败花了多少钱，无账可查。（来源：研读原版 `services/generation.ts`、`services/firemux-pricing.ts`。）
- **根因**：成本被实现为「某网关的响应头/用量解析」而非独立账本层——定价来源、记账时机都耦合在生成管线里，没有「每个任务终态必记一行」的结构位置。
- **影响**：全部生成面（图片/视频）的成本可见性与预算控制；失败重试的真实花费被系统性低估。
- **处置**：阶段 4 已按禁区档案重做：独立 `price_book` 定价表（provider/model 匹配、通配兜底）+ 独立 `cost_ledger` 账本，记账钩子挂在 sys_task 成功回写与 failTask 两处，失败照样入账，未定价 cost=null/priced=false。证据：BUILD-evidence/stage4-dryrun.json 的 C1/C2/C3 断言。
- **升格**：已回写 AGENTS.md 红线 5「失败入账」；强制者见 rules-enforcement-map #5。状态：guarded。

- **脚手架换代补记（2026-12-10）**：本记录守护的工程事实已转入项目根 `AGENTS.md` 的项目红线/工程事实；方法论与复盘机制以仓内 pstack 的 /correct（`.pstack/skills/correct/`）为准，强制者映射见 `docs/pstack-local-mapping.md`。本记录保留为 /correct 的输入素材。
