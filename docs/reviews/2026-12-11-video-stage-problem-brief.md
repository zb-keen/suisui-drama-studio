# 视频段问题汇总（2026-12-11）：G3 已过、视频未发车，请 Neon 评审

- 背景：v6 五镜已过 G3（PR #15 已合并 Neon 复核），Muse 按既定路径登记首帧、合成 TTS、做生成前预检后发车视频段，在发车前后共撞上 5 个问题。**视频一镜未生成**：镜1 首次提交在生成开始前被百炼以 403 `AllocationQuota.FreeTierOnly` 退回（未扣费）。用户要求汇总给 Neon 评审。
- 今日已完成（非问题，供对账）：v6 五镜登记进 storyboards 19–23 的 `first_frame_image`（`static/images/g3v6-sb*.png`）、qc_status 置 approved（human）；按 Neon Q2 约束重写五镜 `video_prompt`；TTS 4 句合成完毕（storyboard_lines 11–14，双嗓锁定）；五镜 `preflightStoryboard('video')` 全部 passed（含 lipsync_policy 项）。

## P1（工程缺陷·阻断）：视频唯一入口「首帧＋钉版参考图」混用必炸

- `submitStoryboardVideo`（`backend/src/services/generation.ts`）无条件把 `ensureStoryboardPins` 解析出的钉版参考图（场景＋双角色共 3 张）与锁定首帧同时传给 `generateVideo`；Wan 3.0 适配器 `validateMedia`（`adapters/aliyun-wan-video.ts`）规定 first_frame 与 reference_image 不能混用、直接抛错。
- 实证：sys_task #26（sb19，旧首帧）已因此 failed 一次；第 1 集 5 个视频任务（#6–#10）params 里只有 referenceMode='reference'、无 firstFrameUrl——即第 1 集是被这个缺陷逼成纯参考图模式拍的，G4 被用户以「人物全是串的」驳回与此直接相关。
- Muse 本轮的绕行：直调服务层 `generateVideo`（只喂首帧、forceNew），并单独先跑 preflight——能发车，但绕过了统一入口，说明入口本身的设计与「首帧锁定」目标标准冲突。
- 请 Neon 定修法：有锁定首帧时走首帧模式、参考图自动让位？还是做成显式策略（storyboard 级 mode 字段＋preflight 显名）？且 preflight 应在提交前就报出该冲突，而不是等适配器抛错。

## P2（工程缺陷）：run 状态机在 tts 受阻后把 stage 跳到 qc

- run 2 日志实证：tts 阶段因未定价记录 needs_attention 后，resume 路径把 run.stage 直接置为 `qc`（`pipeline.ts` resumePipelineInner 的一支），越过了 `video` 阶段；而 qc 阶段又会对首帧做 QC/regen——即 G3 未过时 qc 也能给镜提交视频（regen），审美门可被绕过。
- 请 Neon 评审：resume 应回到受阻阶段本身重入；qc 的 regen 是否应受「首帧已人工锁定/门已过」约束。

## P3（内容口径分叉）：分镜台词与 G0 锁定剧本不一致

- storyboards 阶段把剧本台词压缩改写：剧本 S03 陈恺炫耀词为「这表够你半年工资。我自己创业，公司三十多号人，去年流水这个数」，分镜镜2 变为「我自己创业，公司三十多号人，两套房，这表够你半年工资」；剧本三句反转是「这家店是我家的／我是少东家／投资人名单里有我」，分镜镜3–5 换成了「拿铁豆子／商场收购／借自家店随手赴」另一套（剧本里的服务员、店长、黑金卡已被 G1 按圣经禁令排除，分镜另编了反转词）。
- 现状：v6 五镜的动作（放咖啡杯等）与 TTS 均按分镜版台词制作；用户已知悉此分叉、尚未裁定。
- 请 Neon 评审：需要一道「台词忠实度」校验吗（分镜台词须逐字出自剧本，或改写须显名待人工确认）？校验落在哪一层（storyboards 阶段出口／preflight）？

## P4（运维/额度）：视频模型免费池已尽，付费开关待关

- wan3.0-video 免费额度（30 秒）已在第 1 集用尽；工坊空间对该模型开着「免费额度用完即停」，故付费生成前须在百炼控制台关闭该模型的此开关（仅视频模型，图片模型的同开关保持开启——测试零费用红线）。此事进行中，卡在企业账号短信验证一步（等用户转交验证码）。
- 后续每集视频均为付费（本集预算闸 episodeBudget=24、预计 ¥18）。请 Neon 知悉并评审：流水线 video 阶段前是否应加「额度/余额预检＋显名提示」，避免再出现提交后才撞 403。

## P5（执行确认）：口型策略按 Q2 次选已落地

- 镜2/3 提示词已按「嘴唇小幅开合、动势放手势/眼神/放杯」改写，镜4「定格前倾、不许站起/坐回」、镜5「她走向玻璃门、他呆坐、镜头静止」均已写入 video_prompt；TTS 已按实测合成。请 Neon 确认 G4 验片必检项：口型出戏、镜4 姿态漂移、镜5 他是否被画起身、跨镜色温（WO-06 基线）四项是否齐全。

## 附：本轮绕行脚本

`backend/scripts/run2-prep.ts`（TTS＋preflight）、`backend/scripts/run2-video.ts`（首帧模式直调 generateVideo＋轮询）为一次性脚本，随本问题单同步入仓 `docs/reviews/2026-12-11-video-stage/scripts/` 备查。
