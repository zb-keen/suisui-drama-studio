# VENDORED — pstack 选择性引入（原版文件一字不改）

本目录是 **pstack** 的**选择性** vendored 副本：先评估、后引入，只收判定「引入」的部分；
逐项评估与判定理由见 `docs/pstack-evaluation.md`。本工程的 agent 方法论以引入的这部分为准，不另自创。

- **来源仓**：https://github.com/cursor/plugins ，目录 `pstack/`
- **上游提交**：`ea36ce9a157adb2d05bcf9b7aa757e5c4b259edc`
- **版本**：0.15.51（见本目录 `plugin.json`）
- **作者**：Lauren Tan（poteto）
- **许可证**：MIT —— 原文见本目录 `LICENSE`（Copyright (c) 2026 Lauren Tan），随树保留
- **vendored 日期**：2026-12-10
- **引入内容（72 个上游文件，与上游逐字节一致，已全量 cmp 核对）**：
  - `plugin.json`、`LICENSE`
  - skills 39 个目录：工作流 17（poteto-mode、correct、poteto-help、architect、arena、benchmark-checklist、blast-radius、create-verification-skill、figure-it-out、how、interrogate、maintain-verification-skill、show-me-your-work、swarm、tdd、typescript-best-practices、why）+ principles 22（清单见评估文档第三节）
  - poteto-mode 内部只收 16 个 playbooks 与 worker.md、scripts（bootstrap/worktree-audit）；PR 工具链（scripts/watch-pr、references/bugbot-triage）与 6 个 PR 系 playbooks 未引入
- **入口**：`skills/poteto-mode/SKILL.md`（严谨任务从它起步）；失败复盘走 `skills/correct/SKILL.md`（/correct）
- **未引入**（评估判不引入、未留在仓内）：skills 19、principles 2、playbooks 6、agents、automations、docs、assets、上游 README——明细与理由见评估文档。

规矩：本目录内文件保持上游原样，不做本地修改；升级或增减引入项时，先更新评估文档，再整项替换并更新本文件的版本与提交号。
本项目专属的红线与工程事实在项目根 `AGENTS.md`；pstack 与本项目的对应关系见 `docs/pstack-local-mapping.md`。
