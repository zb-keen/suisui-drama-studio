/**
 * 阶段 5 · 人工审美门体系 本地干跑（全干跑执行器，零外部 API）
 * 用法：npx tsx scripts/stage5-dryrun.ts
 * 覆盖一条含全部 5 道门的流水线：
 *  G0 选题大纲门——新剧启动即停车（rewrite 未执行）、未决断 resume 被拒（不许自动放行）、
 *    经 REST 决断接口带意见通过 → 圣经决断日志落账 → resume 续跑；
 *  G1 视觉定版门——资产后停车、待决断包含定妆/场景图；驳回（带意见）→ run needs_attention
 *    ＋决断日志；重做资产（换图登记新版本）→ resume 回门前开第 2 轮 → 通过后续跑；
 *  G3 分镜首验门——第一集 video 前停车、包内分镜图全量；通过后才生视频；
 *  G2 定嗓门——tts 前停车、每角色 ≥2 候选；决断 selections 落 character_voices 并锁定；
 *  G4 成片终审门——样片/封面/标题成套呈报；带意见通过 → completed。
 *  第二集：G0 不再停车（剧级已决断）、G3 默认不停车、G2 已定嗓不停车；
 *  第三集开 storyboard_gate_all_episodes 开关 → G3 每集必停。
 *  半自动路径全程走 REST 决断接口（/gates），与自动模式共用同一门记录。
 * 结果 JSON 写到 ../BUILD-evidence/stage5-dryrun.json
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'suisui-stage5-'))
process.env.SQLITE_PATH = path.join(tmpDir, 'dryrun.sqlite3')
process.env.STORAGE_PATH = path.join(tmpDir, 'static')
if (fs.existsSync('/usr/bin/ffmpeg')) process.env.FFMPEG_BIN = '/usr/bin/ffmpeg'
if (fs.existsSync('/usr/bin/ffprobe')) process.env.FFPROBE_BIN = '/usr/bin/ffprobe'

const { db, getInsertId, schema } = await import('../src/db/index.js')
const { eq } = await import('drizzle-orm')
const { now } = await import('../src/utils/response.js')
const pipelineSvc = await import('../src/services/pipeline.js')
const gatesSvc = await import('../src/services/aesthetic-gates.js')
const bibleSvc = await import('../src/services/series-bible.js')
const voicesSvc = await import('../src/services/character-voices.js')
const { registerAssetVersion } = await import('../src/services/asset-versions.js')
const { STORAGE_ROOT } = await import('../src/utils/paths.js')
const gatesApp = (await import('../src/routes/gates.js')).default
const dry = await import('./pipeline-dryrun-executors.js')

interface Assertion { name: string; pass: boolean; detail: string }
const assertions: Assertion[] = []
function check(name: string, cond: boolean, detail: unknown) {
  assertions.push({ name, pass: !!cond, detail: String(detail) })
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name} — ${detail}`)
}

const ts = now()
function writeFakeFile(relPath: string, content: string | Buffer = 'dryrun-fake-bytes') {
  const abs = path.join(STORAGE_ROOT, relPath.replace(/^static\//, ''))
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  fs.writeFileSync(abs, content)
  return relPath
}

// ── 干跑执行器（阶段 5 包装）：extract 后给每角色挂 2 个未锁定声音候选；
//    分镜拆解后补分镜帧图；拼接后补封面图——都是审美门的待决断材料来源 ──────────
function createGateExecutors(state: dry.DryRunState): pipelineSvc.PipelineExecutors {
  const base = dry.createDryRunExecutors(state)
  return {
    ...base,
    async extract(episode) {
      await base.extract(episode)
      const chars = await db.select().from(schema.characters).where(eq(schema.characters.dramaId, episode.dramaId))
      for (const ch of chars) {
        const candidates = ['a', 'b'].map(variant => ({
          voice_id: `voice-c${ch.id}-${variant}`,
          provider: 'dryrun',
          sample_url: writeFakeFile(`static/tts/audition-c${ch.id}-${variant}.wav`),
          label: variant === 'a' ? '候选A·清亮' : '候选B·沉稳',
          params: { speed: variant === 'a' ? 1 : 0.95 },
        }))
        await voicesSvc.upsertCharacterVoice(ch.id, {
          provider: 'dryrun', voiceId: candidates[0].voice_id, params: { speed: 1 },
          locked: false, auditionRecords: candidates, unlock: true,
        })
      }
    },
    async breakStoryboards(episode) {
      await base.breakStoryboards(episode)
      const sbs = await db.select().from(schema.storyboards).where(eq(schema.storyboards.episodeId, episode.id))
      for (const sb of sbs) {
        if (!sb.firstFrameImage) {
          await db.update(schema.storyboards)
            .set({ firstFrameImage: writeFakeFile(`static/images/dryrun-frame-sb${sb.id}.png`), updatedAt: now() })
            .where(eq(schema.storyboards.id, sb.id))
        }
      }
    },
    async merge(episode) {
      const result = await base.merge(episode)
      await db.update(schema.episodes)
        .set({ thumbnail: writeFakeFile(`static/images/dryrun-cover-ep${episode.id}.png`), updatedAt: now() })
        .where(eq(schema.episodes.id, episode.id))
      return result
    },
  }
}

async function restDecide(gateId: number, body: Record<string, unknown>) {
  const res = await gatesApp.request(`/gates/${gateId}/decide`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  return { status: res.status, body: (await res.json()) as any }
}
async function decisionLog(dramaId: number) {
  const bible = await bibleSvc.getSeriesBible(dramaId)
  return bible?.decision_log ?? []
}

// ── 造剧：题材/大纲/主角设定方向齐备（G0 待决断材料） ─────────────────────────
const dramaId = getInsertId(await db.insert(schema.dramas).values({
  title: '干跑假剧·审美门篇', genre: '仙侠成长', style: '3d', aspectRatio: '9:16',
  description: '故事大纲：穗穗拾得铜铃，循铃声查清师门二十年旧事，完成从学徒到传人的成长。',
  status: 'draft', createdAt: ts, updatedAt: ts,
}))
await bibleSvc.upsertSeriesBible(dramaId, {
  worldview: '干跑世界观：铃声牵着旧事。',
  characterArcs: { 穗穗: '主角设定方向：机灵学徒，圆脸短发，成长弧光为从依赖师父到独当一面' },
})
const ep1 = getInsertId(await db.insert(schema.episodes).values({
  dramaId, episodeNumber: 1, title: '拾铃', createdAt: ts, updatedAt: ts,
}))

const state = dry.createDryRunState()
const exec = createGateExecutors(state)

// ══ G0 选题大纲门：启动即停车、未决断不许放行 ═══════════════════════════════
const run1 = await pipelineSvc.startEpisodePipeline(ep1, exec, {})
const g0 = await gatesSvc.latestGate('G0_outline', { dramaId })
check('G0-1 新剧 pipeline 启动即停在选题大纲门（rewrite 未执行）', run1.status === 'awaiting_human'
  && run1.stage === 'rewrite' && !state.calls.rewrite
  && g0?.status === 'awaiting' && run1.checkpoints?.pending_gate_id === g0.id,
  `status=${run1.status} stage=${run1.stage} rewrite=${state.calls.rewrite ?? 0} gate=#${g0?.id}`)
const g0Text = (g0?.packet?.materials ?? []).map(m => m.text || '').join('\n')
check('G0-2 待决断包含题材＋故事大纲＋主角设定方向', g0Text.includes('仙侠成长')
  && g0Text.includes('故事大纲') && g0Text.includes('主角设定'),
  `materials=${g0?.packet?.materials.length}`)
const g0Again = await gatesSvc.openGate({ gateType: 'G0_outline', dramaId, runId: run1.id })
check('G0-3 开门幂等：同 scope 待决断门不重复建', g0Again.id === g0?.id && g0Again.round === 1,
  `again=#${g0Again.id} round=${g0Again.round}`)
let resumeBlocked = ''
try { await pipelineSvc.resumePipeline(run1.id, exec, {}) } catch (err: any) { resumeBlocked = err.message }
check('G0-4 未决断 resume 被拒（不许自动放行）', resumeBlocked.includes('待决断'),
  `error=${resumeBlocked}`)

// 半自动路径：REST 决断接口带意见通过（与自动模式同一份门记录）
const g0Decided = await restDecide(g0!.id, { decision: 'approved_with_notes', by: 'user', notes: '题材可以，大纲节奏再紧凑些' })
const logAfterG0 = await decisionLog(dramaId)
check('G0-5 REST 决断（带意见通过）落库＋圣经决断日志回写', g0Decided.status === 200
  && g0Decided.body?.data?.status === 'approved_with_notes'
  && logAfterG0.length === 1 && logAfterG0[0].gate_type === 'G0_outline'
  && logAfterG0[0].by === 'user' && String(logAfterG0[0].notes).includes('紧凑'),
  `http=${g0Decided.status} log=${JSON.stringify(logAfterG0.map(e => `${e.gate_type}:${e.decision}`))}`)

// ══ G1 视觉定版门：停车呈报 → 驳回回环节 → 第 2 轮通过 ══════════════════════
const run2 = await pipelineSvc.resumePipeline(run1.id, exec, {})
const g1 = await gatesSvc.latestGate('G1_visual_lock', { dramaId, episodeId: ep1 })
const g1Images = (g1?.packet?.materials ?? []).filter(m => m.kind === 'image')
check('G1-1 决断后 resume 续跑至视觉定版门停车（定妆/场景图成套）', run2.status === 'awaiting_asset_approval'
  && g1?.status === 'awaiting' && g1Images.length >= 3
  && g1Images.some(m => m.label.includes('角色定妆')) && g1Images.some(m => m.label.includes('场景风格')),
  `status=${run2.status} images=${g1Images.length} calls=${JSON.stringify(state.calls)}`)
const g1Rejected = await restDecide(g1!.id, { decision: 'rejected', by: 'user', notes: '穗穗定妆脸太圆，重做一版' })
const runAfterReject = await pipelineSvc.getPipelineRun(run1.id)
check('G1-2 驳回（带意见）→ 门 rejected＋run 置 needs_attention＋决断日志记驳回',
  g1Rejected.body?.data?.status === 'rejected' && runAfterReject.status === 'needs_attention'
  && String(runAfterReject.error).includes('脸太圆')
  && (await decisionLog(dramaId)).some(e => e.gate_type === 'G1_visual_lock' && e.decision === 'rejected'),
  `run=${runAfterReject.status} error=${runAfterReject.error}`)
// 重做对应环节：给主角换一张定妆图并登记新资产版本
const [sui] = await db.select().from(schema.characters).where(eq(schema.characters.dramaId, dramaId))
const newFace = writeFakeFile(`static/images/dryrun-char-${sui.id}-v2.png`)
await db.update(schema.characters).set({ imageUrl: newFace, updatedAt: now() }).where(eq(schema.characters.id, sui.id))
await registerAssetVersion({ ownerType: 'character', ownerId: sui.id, localPath: newFace, finalPrompt: sui.finalPrompt, provider: 'dryrun', model: 'dryrun-image' })
const run3 = await pipelineSvc.resumePipeline(run1.id, exec, {})
const g1r2 = await gatesSvc.latestGate('G1_visual_lock', { dramaId, episodeId: ep1 })
check('G1-3 重做后 resume 回门前开第 2 轮重新呈报', run3.status === 'awaiting_asset_approval'
  && g1r2?.id !== g1?.id && g1r2?.round === 2 && g1r2?.status === 'awaiting',
  `status=${run3.status} gate=#${g1r2?.id} round=${g1r2?.round}`)
const g1Ok = await restDecide(g1r2!.id, { decision: 'approved', by: 'user' })
check('G1-4 第 2 轮 REST 决断通过落库', g1Ok.status === 200 && g1Ok.body?.data?.status === 'approved',
  `http=${g1Ok.status}`)

// ══ G3 分镜首验门：第一集 video 前停车 ═══════════════════════════════════════
const run4 = await pipelineSvc.resumePipeline(run1.id, exec, {})
const g3 = await gatesSvc.latestGate('G3_first_storyboards', { dramaId, episodeId: ep1 })
const sbs1 = await db.select().from(schema.storyboards).where(eq(schema.storyboards.episodeId, ep1))
check('G3-1 第一集在视频生成前停在分镜首验门（video 未执行、包内分镜图全量）',
  run4.status === 'awaiting_human' && run4.stage === 'video' && !state.calls.video
  && g3?.status === 'awaiting'
  && (g3?.packet?.materials ?? []).filter(m => m.kind === 'image').length === sbs1.length && sbs1.length === 2,
  `status=${run4.status} stage=${run4.stage} video=${state.calls.video ?? 0} frames=${g3?.packet?.materials.length}/${sbs1.length}`)
await gatesSvc.decideGate(g3!.id, { decision: 'approved', by: 'user' })

// ══ G2 定嗓门：tts 前停车、候选 ≥2、决断落定嗓锁定 ══════════════════════════
const run5 = await pipelineSvc.resumePipeline(run1.id, exec, {})
const g2 = await gatesSvc.latestGate('G2_voice_lock', { dramaId })
const g2Chars = g2?.packet?.characters ?? []
check('G2-1 视频后在配音合成前停在定嗓门（tts 未执行、每角色 ≥2 候选）',
  run5.status === 'awaiting_human' && run5.stage === 'tts' && !state.calls.tts
  && g2?.status === 'awaiting' && g2Chars.length === 2
  && g2Chars.every(ch => ch.candidates.length >= 2),
  `status=${run5.status} stage=${run5.stage} tts=${state.calls.tts ?? 0} chars=${g2Chars.map(c => `${c.name}:${c.candidates.length}`).join(',')}`)
const selections: Record<string, unknown> = { characters: {} as Record<string, unknown> }
for (const ch of g2Chars) {
  // 穗穗选候选 B、师父选候选 A，证明 selections 真落绑定而非默认现值
  const pick = ch.name === '穗穗' ? ch.candidates[1] : ch.candidates[0]
  ;(selections.characters as Record<string, unknown>)[String(ch.character_id)] = { voice_id: pick.voice_id, provider: pick.provider }
}
const g2Decided = await restDecide(g2!.id, { decision: 'approved', by: 'user', selections })
const voiceSui = await voicesSvc.getCharacterVoice(sui.id)
check('G2-2 决断 selections 落定嗓：所选 voice 落库并锁定', g2Decided.status === 200
  && voiceSui?.voice_id === `voice-c${sui.id}-b` && voiceSui?.locked === true,
  `http=${g2Decided.status} voice=${voiceSui?.voice_id} locked=${voiceSui?.locked}`)

// ══ G4 成片终审门：样片＋封面＋标题成套呈报 ══════════════════════════════════
const run6 = await pipelineSvc.resumePipeline(run1.id, exec, {})
const g4 = await gatesSvc.latestGate('G4_final_review', { dramaId, episodeId: ep1 })
const g4Kinds = (g4?.packet?.materials ?? []).map(m => m.kind)
const [ep1Row] = await db.select().from(schema.episodes).where(eq(schema.episodes.id, ep1))
check('G4-1 成片后停在终审门（样片＋封面＋标题成套、未决断未标记成片）',
  run6.status === 'awaiting_final_review' && g4?.status === 'awaiting'
  && g4Kinds.includes('video') && g4Kinds.includes('image') && g4Kinds.includes('text')
  && Boolean(ep1Row.videoUrl) && Boolean(ep1Row.thumbnail),
  `status=${run6.status} kinds=${g4Kinds.join(',')}`)
await gatesSvc.decideGate(g4!.id, { decision: 'approved_with_notes', by: 'user', notes: '封面字可以再大些，先过' })
const run7 = await pipelineSvc.resumePipeline(run1.id, exec, {})
const allGates = await gatesSvc.listGates({ dramaId })
const finalLog = await decisionLog(dramaId)
check('G4-2 终审决断后 completed；全程决断日志 6 条齐全（G0/G1驳回/G1通过/G3/G2/G4）',
  run7.status === 'completed' && finalLog.length === 6
  && allGates.filter(g => g.status === 'awaiting').length === 0,
  `status=${run7.status} log=${finalLog.map(e => `${e.gate_type}:${e.decision}`).join(' | ')}`)

// ══ 第二集：G0/G2 剧级已决断不停车、G3 默认不停车 ═══════════════════════════
const ep2 = getInsertId(await db.insert(schema.episodes).values({
  dramaId, episodeNumber: 2, title: '问铃', createdAt: ts, updatedAt: ts,
}))
const state2 = dry.createDryRunState()
const exec2 = createGateExecutors(state2)
const runE2a = await pipelineSvc.startEpisodePipeline(ep2, exec2, {})
const g0Count = (await gatesSvc.listGates({ dramaId, gateType: 'G0_outline' })).length
check('EP2-1 第二集不再停 G0（剧级已决断）、直达 G1 停车', runE2a.status === 'awaiting_asset_approval' && g0Count === 1,
  `status=${runE2a.status} g0_gates=${g0Count}`)
const runE2b = await pipelineSvc.resumePipeline(runE2a.id, exec2, { approve: true })
const g3ForEp2 = await gatesSvc.latestGate('G3_first_storyboards', { dramaId, episodeId: ep2 })
check('EP2-2 第二集 G3 默认不停车、G2 已定嗓不停车，直达 G4 终审', runE2b.status === 'awaiting_final_review'
  && !g3ForEp2 && state2.calls.tts === 1,
  `status=${runE2b.status} g3_gate=${g3ForEp2?.id ?? 'none'} tts=${state2.calls.tts}`)
const runE2c = await pipelineSvc.resumePipeline(runE2b.id, exec2, { approve: true })
check('EP2-3 第二集终审 approve 后 completed', runE2c.status === 'completed', `status=${runE2c.status}`)

// ══ 第三集：开关切回「每集必停」→ G3 停车 ════════════════════════════════════
const ep3 = getInsertId(await db.insert(schema.episodes).values({
  dramaId, episodeNumber: 3, title: '夜探', createdAt: ts, updatedAt: ts,
}))
const state3 = dry.createDryRunState()
const exec3 = createGateExecutors(state3)
const runE3a = await pipelineSvc.startEpisodePipeline(ep3, exec3, { storyboardGateAllEpisodes: true })
const runE3b = await pipelineSvc.resumePipeline(runE3a.id, exec3, { approve: true })
const g3ForEp3 = await gatesSvc.latestGate('G3_first_storyboards', { dramaId, episodeId: ep3 })
check('EP3-1 开关 storyboard_gate_all_episodes=true 时第三集也停 G3', runE3b.status === 'awaiting_human'
  && runE3b.stage === 'video' && g3ForEp3?.status === 'awaiting',
  `status=${runE3b.status} stage=${runE3b.stage} gate=#${g3ForEp3?.id}`)
await gatesSvc.decideGate(g3ForEp3!.id, { decision: 'approved', by: 'user' })
const runE3c = await pipelineSvc.resumePipeline(runE3b.id, exec3, {})
const runE3d = runE3c.status === 'awaiting_final_review'
  ? await pipelineSvc.resumePipeline(runE3c.id, exec3, { approve: true }) : runE3c
check('EP3-2 G3 决断后续跑并完成全程', runE3d.status === 'completed', `status=${runE3d.status}`)

// ── 输出证据 ─────────────────────────────────────────────────────────────────
const failed = assertions.filter(a => !a.pass)
const evidence = {
  stage: 5,
  dryrun: true,
  external_api_called: false,
  db: 'temporary sqlite (tmpdir)',
  gates: ['G0_outline', 'G1_visual_lock', 'G2_voice_lock', 'G3_first_storyboards', 'G4_final_review'],
  assertions,
  summary: { total: assertions.length, pass: assertions.length - failed.length, fail: failed.length },
  finished_at: new Date().toISOString(),
}
const outPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../BUILD-evidence/stage5-dryrun.json')
fs.mkdirSync(path.dirname(outPath), { recursive: true })
fs.writeFileSync(outPath, JSON.stringify(evidence, null, 2))
console.log(`\n证据已写入 ${outPath}：${evidence.summary.pass}/${evidence.summary.total} pass`)
fs.rmSync(tmpDir, { recursive: true, force: true })
process.exit(failed.length ? 1 : 0)
