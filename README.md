# 🎬 穗穗短剧工坊 · Suisui Drama Studio

AI 短剧 / 漫剧一站式制作工坊：小说或创意 → 剧本改写 → 角色 / 场景 / 道具提取 → 参考图 → 分镜拆解 → 出图 / 出视频 → 配音 → FFmpeg 成片导出。

本项目在开源 AI 短剧工具的基础上改造，补齐四层生产能力——**资产锁定、全剧圣经、配音体系、质检与批量编排**——并定版全阿里系模型口径（阿里云百炼：一把 Key 跑通文本 / 图片 / 视频 / 配音四线）。上游出处与许可见 [NOTICE.md](NOTICE.md) 与 [LICENSE](LICENSE)。

## ✨ 核心能力

- **完整流水线**：剧本改写、资产提取、分镜拆解、图像/视频生成、逐句配音、字幕对齐、成片拼接导出，全程状态落库、可恢复续跑（恢复只续不重生）。
- **资产锁定**：角色/场景/道具资产带版本表，分镜钉版引用（pins），改图不污染已定版镜头。
- **全剧圣经**：世界观/人物/时间线/风格/叙事五层设定 + 伏笔台账 + 分集摘要；生成时自动注入上下文，成片后自动回写本集摘要，长剧不失忆。
- **配音体系**：角色定嗓锁定（音色样本 + 参数），逐句合成音频资产，字幕按句对齐；音色以 `@角色名`、形象以 `#资产名` 的引用令牌写进台词与分镜。
- **质检与批量编排**：生成前 preflight 校验门、分镜质检状态流、跨集批量队列、成本账本（成功与失败都记账）；无头编排 CLI 可整集干跑/实跑。
- **审美决断门**：选题大纲、视觉定版、定嗓、分镜首验、成片终审五道门——自动与半自动两种模式都必须停下来由人决断，决断记入全剧圣经。
- **双驱动模式**：自动模式由 Agent / CLI 无头驱动整个应用流转；半自动模式由人在界面逐步操作。同一流水线、同一状态机，中途可互相接管。

## 🔌 模型口径（全阿里系 · 百炼）

设置页「**百炼快捷配置**」：粘贴一个百炼 API Key，一键写入四线预设——

| 线 | 服务 | 端点 | 默认模型 |
|---|---|---|---|
| 文本 | 通义（DashScope OpenAI 兼容） | `https://dashscope.aliyuncs.com/compatible-mode` | qwen3-max / qwen-plus / qwen-turbo |
| 图片 | 万相图像（aliyun 适配器） | `https://dashscope.aliyuncs.com` | wanx2.1-t2i-turbo 等 |
| 视频 | 万相视频（aliyun 适配器） | `https://dashscope.aliyuncs.com` | wan3.0-video / wan3.0-video-prime |
| 配音 | CosyVoice（aliyun 适配器） | `https://dashscope.aliyuncs.com` | cosyvoice-v3-flash 等 |

也保留 OpenAI / Gemini / Anthropic / 火山引擎 / MiniMax 等官方直连预设，可按线单独配置。视频模型（万相 wan3.0-video 等）需先在百炼模型广场按地域开通服务后才能调用。

## 🛠️ 技术架构

- 前端：Nuxt 3（Vue） · 后端：Hono + Mastra Agents · 数据库：SQLite（Drizzle）
- 桌面版：Electron（macOS / Windows）；服务端：Docker 一体化部署（可选）
- 架构与功能全图见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) 与 [docs/FEATURE-MAP.md](docs/FEATURE-MAP.md)（活文档，随代码同步）

## 🚀 快速开始

环境要求：Node.js ≥ 20、FFmpeg（成片拼接/字幕烧录）。

```bash
# 后端（终端 1）
cd backend && npm install && npm run dev        # http://localhost:5680

# 前端（终端 2）
cd frontend && npm install && npm run dev       # http://localhost:3014
```

首次使用：打开前端 →「设置」→「百炼快捷配置」粘贴百炼 API Key 一键写入四线 → 回到项目页新建短剧开工。

常用命令：

```bash
cd backend && npm run typecheck && npm test     # 后端类型检查 + 测试
cd frontend && npm test                          # 前端测试
cd backend && npx tsx scripts/run-episode.ts --episode <id> --dry-run   # 整集无头干跑
```

## 📄 许可与署名

本项目基于上游开源项目改造，依 **CC BY-NC-SA 4.0** 许可发布：非商业使用遵循该许可；商业使用须取得上游作者书面许可。完整署名与出处见 [NOTICE.md](NOTICE.md)，许可原文见 [LICENSE](LICENSE)。
