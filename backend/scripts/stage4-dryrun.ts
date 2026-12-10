/**
 * 阶段 4 · 质检与批量编排层 + 双驱动编排 本地干跑（全干跑执行器 + 假价格表，零外部 API）
 * 用法：npx tsx scripts/stage4-dryrun.ts
 * 覆盖：preflight 拦缺图镜（服务层 + tasks 路由 422）→ 批量队列两集 rollup →
 * 成本账本（失败入账、未定价 priced=false、每过审镜成本算术）→ 质检驳回镜拼接 skipped →
 * 整集 pipeline（检查点1暂停→approve→自动重抽受上限约束→检查点2暂停→approve→completed+摘要回写）→
 * 双模式切换两组（auto→pause→手动完成一步→resume 跳步；手动前两步→run 从第三步续跑）。
 * 结果 JSON 写到 ../BUILD-evidence/stage4-dryrun.json
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'suisui-stage4-'))
process.env.SQLITE_PATH = path.join(tmpDir, 'dryrun.sqlite3')
process.env.STORAGE_PATH = path.join(tmpDir, 'static')
// 本机 ffmpeg-static 构建缺 lavfi 输入，干跑造真片改用系统 ffmpeg（应用侧 FFMPEG_BIN 口径）
if (fs.existsSync('/usr/bin/ffmpeg')) process.env.FFMPEG_BIN = '/usr/bin/ffmpeg'
if (fs.existsSync('/usr/bin/ffprobe')) process.env.FFPROBE_BIN = '/usr/bin/ffprobe'

const { db, getInsertId, schema } = await import('../src/db/index.js')
const { eq } = await import('drizzle-orm')
const { now } = await import('../src/utils/response.js')
const preflightSvc = await import('../src/services/preflight.js')
const costSvc = await import('../src/services/cost-ledger.js')
const batchSvc = await import('../src/services/batch.js')
const qcSvc = await import('../src/services/storyboard-qc.js')
const pipelineSvc = await import('../src/services/pipeline.js')
const mergeSvc = await import('../src/services/ffmpeg-merge.js')
const { registerAssetVersion, ensureStoryboardPins } = await import('../src/services/asset-versions.js')
const { upsertSeriesBible } = await import('../src/services/series-bible.js')
const gatesSvc = await import('../src/services/aesthetic-gates.js')
const { upsertCharacterVoice } = await import('../src/services/character-voices.js')
const tasksApp = (await import('../src/routes/tasks.js')).default
const dry = await import('./pipeline-dryrun-executors.js')

interface Assertion { name: string; pass: boolean; detail: string }
const assertions: Assertion[] = []
function check(name: string, cond: boolean, detail: unknown) {
  assertions.push({ name, pass: !!cond, detail: String(detail) })
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name} — ${detail}`)
}

const ts = now()
const storageRoot = path.join(tmpDir, 'static')
function writeFile(rel: string, content: string | Buffer = 'fake') {
  const abs = path.join(storageRoot, rel.replace(/^static\//, ''))
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  fs.writeFileSync(abs, content)
  return rel
}

// ── 假价格表：dryrun 视频按次 2.5、图片按次 1 ────────────────────────────────
await costSvc.upsertPrice({ serviceType: 'video', provider: 'dryrun', model: 'dryrun-video', unitPrice: 2.5, unit: 'per_task' })
await costSvc.upsertPrice({ serviceType: 'image', provider: 'dryrun', model: 'dryrun-image', unitPrice: 1, unit: 'per_task' })

// ── 造剧：角色齐备、场景先缺图 ───────────────────────────────────────────────
const dramaId = getInsertId(await db.insert(schema.dramas).values({ title: '干跑假剧·编排篇', status: 'draft', createdAt: ts, updatedAt: ts }))
await upsertSeriesBible(dramaId, { worldview: '干跑世界观' })
const charId = getInsertId(await db.insert(schema.characters).values({
  dramaId, name: '穗穗', role: '主角', finalPrompt: 'sui final prompt', createdAt: ts, updatedAt: ts,
}))
const charImg = writeFile('static/images/char-sui.png')
await db.update(schema.characters).set({ imageUrl: charImg }).where(eq(schema.characters.id, charId))
await registerAssetVersion({ ownerType: 'character', ownerId: charId, localPath: charImg, finalPrompt: 'sui final prompt', provider: 'dryrun', model: 'dryrun-image' })
await upsertCharacterVoice(charId, { provider: 'dryrun', voiceId: 'sui-voice', params: { speed: 1 }, locked: true })
const sceneId = getInsertId(await db.insert(schema.scenes).values({
  dramaId, location: '山门', time: '清晨', prompt: '山门', finalPrompt: 'scene final prompt', createdAt: ts, updatedAt: ts,
}))

async function makeStoryboard(episodeId: number, num: number, description: string, duration = 6) {
  const sbId = getInsertId(await db.insert(schema.storyboards).values({
    episodeId, sceneId, storyboardNumber: num, title: `镜${num}`, description,
    imagePrompt: `image prompt ${num}`, videoPrompt: `video prompt ${num}`, duration,
    createdAt: ts, updatedAt: ts,
  }))
  await db.insert(schema.storyboardCharacters).values({ storyboardId: sbId, characterId: charId })
  return sbId
}

// ══ A. preflight 拦缺图镜 + tasks 路由 422 ═══════════════════════════════════
const epA = getInsertId(await db.insert(schema.episodes).values({ dramaId, episodeNumber: 1, title: 'A集', createdAt: ts, updatedAt: ts }))
const sbBad = await makeStoryboard(epA, 1, '穗穗说：「铃从何来？」')
await ensureStoryboardPins(sbBad) // 角色可钉、场景无版本钉不上
const preBad = await preflightSvc.preflightStoryboard(sbBad, 'video')
check('A1 preflight 拦下缺图镜（场景无图未钉版）', !preBad.passed
  && preBad.checks.find(ch => ch.key === 'assets_ready')?.passed === false,
  JSON.stringify(preBad.checks.map(ch => `${ch.key}=${ch.passed}`)))

const tasksBefore = (await db.select().from(schema.sysTask)).length
const res422 = await tasksApp.request('/', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ type: 'video', storyboard_id: sbBad, prompt: 'video prompt 1', duration: 6 }),
})
const body422 = await res422.json() as any
const tasksAfter = (await db.select().from(schema.sysTask)).length
check('A2 tasks 路由拒绝建任务并返回结构化原因（422）', res422.status === 422
  && Array.isArray(body422?.data?.reasons) && body422.data.reasons.length > 0 && tasksAfter === tasksBefore,
  `status=${res422.status} reasons=${JSON.stringify(body422?.data?.reasons)} tasks ${tasksBefore}→${tasksAfter}`)

// ══ B. 批量队列两集 rollup ═══════════════════════════════════════════════════
// 补齐场景图与钉版后，A 集镜与 B 集镜都可生成
const sceneImg = writeFile('static/images/scene-gate.png')
await db.update(schema.scenes).set({ imageUrl: sceneImg }).where(eq(schema.scenes.id, sceneId))
await registerAssetVersion({ ownerType: 'scene', ownerId: sceneId, localPath: sceneImg, finalPrompt: 'scene final prompt', provider: 'dryrun', model: 'dryrun-image' })
const epB = getInsertId(await db.insert(schema.episodes).values({ dramaId, episodeNumber: 2, title: 'B集', createdAt: ts, updatedAt: ts }))
const sbB = await makeStoryboard(epB, 1, '山门全景，晨雾渐散。')
// A 集镜改无台词描述，避免批量质检卡在未合成的逐句音频（批量线不含 TTS 步）
await db.update(schema.storyboards).set({ description: '山门近景，穗穗拾起铜铃。' }).where(eq(schema.storyboards.id, sbBad))

const batchState = dry.createDryRunState()
const job = await batchSvc.createBatch({ episodeIds: [epA, epB], title: '干跑批量' })
const driven = await batchSvc.runBatch(job!.id, dry.createDryRunBatchExecutor(batchState), dry.dryRunProbe)
check('B1 批量队列两集跑完且 rollup 完成', driven?.status === 'completed' && driven.total === 2
  && driven.qcPassed === 2 && driven.failed === 0,
  `status=${driven?.status} total=${driven?.total} qc_passed=${driven?.qcPassed} failed=${driven?.failed}`)

// ══ C. 成本账本：失败入账 + 未定价 + 每过审镜成本 ════════════════════════════
const failTaskId = getInsertId(await db.insert(schema.sysTask).values({
  type: 'video', storyboardId: sbBad, dramaId, provider: 'dryrun', model: 'dryrun-video',
  prompt: 'video prompt 1', params: JSON.stringify({ duration: 6 }), status: 'failed',
  errorMsg: '干跑假失败', createdAt: ts, updatedAt: ts,
}))
await costSvc.recordTaskCost(failTaskId, 'failed')
const [failRow] = await db.select().from(schema.costLedger).where(eq(schema.costLedger.sysTaskId, failTaskId))
check('C1 失败任务照样入账（status=failed、已定价）', failRow?.status === 'failed' && failRow.priced === 1 && failRow.cost === 2.5,
  `row=${JSON.stringify(failRow)}`)

const unpricedTaskId = getInsertId(await db.insert(schema.sysTask).values({
  type: 'video', storyboardId: sbB, dramaId, provider: 'unknown-x', model: 'mystery-1',
  prompt: 'x', params: JSON.stringify({ duration: 6 }), status: 'completed', createdAt: ts, updatedAt: ts,
}))
await costSvc.recordTaskCost(unpricedTaskId, 'success')
const [unpricedRow] = await db.select().from(schema.costLedger).where(eq(schema.costLedger.sysTaskId, unpricedTaskId))
check('C2 价格未知时 cost=null 且 priced=false（不假装 0 元）', unpricedRow?.cost === null && unpricedRow?.priced === 0,
  `cost=${unpricedRow?.cost} priced=${unpricedRow?.priced}`)

const costsA = await costSvc.getEpisodeCosts(epA)
check('C3 每过审镜成本算术正确（成功 2.5 + 失败 2.5 = 5，过审 1 镜 → 5/镜）',
  costsA.total_cost === 5 && costsA.passed_storyboards === 1 && costsA.cost_per_passed === 5,
  `total=${costsA.total_cost} passed=${costsA.passed_storyboards} per_passed=${costsA.cost_per_passed}`)
const costsB = await costSvc.getEpisodeCosts(epB)
check('C4 无过审镜时每过审镜成本为 null 并注明（B 集镜已过审则验算术）',
  costsB.passed_storyboards === 1 ? costsB.cost_per_passed === 2.5 : costsB.cost_per_passed === null,
  `passed=${costsB.passed_storyboards} per_passed=${costsB.cost_per_passed} note=${costsB.note}`)

// ══ D. 质检驳回镜拼接 skipped（真 ffmpeg 小片） ══════════════════════════════
const { checkFfmpegSuite } = await import('../src/utils/ffmpeg.js')
const suite = await checkFfmpegSuite()
// fluent-ffmpeg 的能力探测与本机 ffmpeg 7 输出不兼容（lavfi 误判），造片改走 execFile 直调二进制；
// 拼接本身仍走应用的 ffmpeg-merge 服务（已实测可用）。
const { execFile } = await import('node:child_process')
async function makeRealClip(name: string): Promise<string> {
  const rel = `static/videos/${name}`
  const abs = path.join(storageRoot, 'videos', name)
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  await new Promise<void>((resolve, reject) => {
    execFile(process.env.FFMPEG_BIN || 'ffmpeg', ['-y', '-f', 'lavfi', '-i', 'color=c=black:s=1280x720:r=30',
      '-t', '1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-an', abs], err => err ? reject(err) : resolve())
  })
  return rel
}
if (suite.ffmpeg && suite.ffprobe) {
  const epD = getInsertId(await db.insert(schema.episodes).values({ dramaId, episodeNumber: 3, title: 'D集', createdAt: ts, updatedAt: ts }))
  const clipP = await makeRealClip('real-pass.mp4')
  const clipR = await makeRealClip('real-reject.mp4')
  const sbP = await makeStoryboard(epD, 1, '过审镜')
  const sbR = await makeStoryboard(epD, 2, '驳回镜')
  await db.update(schema.storyboards).set({ videoUrl: clipP }).where(eq(schema.storyboards.id, sbP))
  await db.update(schema.storyboards).set({ videoUrl: clipR }).where(eq(schema.storyboards.id, sbR))
  await qcSvc.setManualStoryboardQc(sbP, 'passed', '干跑人工过审')
  await qcSvc.setManualStoryboardQc(sbR, 'rejected', '干跑人工驳回：构图不对')
  const mergeResult = await mergeSvc.mergeEpisodeVideos(epD, dramaId, {})
  const skippedHit = mergeResult.skipped.some(s => s.storyboard_id === sbR)
  let mergeDone = false
  for (let i = 0; i < 40 && !mergeDone; i++) {
    const [row] = await db.select().from(schema.videoMerges).where(eq(schema.videoMerges.id, mergeResult.mergeId))
    if (row?.status === 'completed') mergeDone = true
    else if (row?.status === 'failed') break
    else await new Promise(r => setTimeout(r, 500))
  }
  check('D1 拼接只纳入过审镜、驳回镜列入 skipped 且拼接完成', skippedHit && mergeDone,
    `skipped=${JSON.stringify(mergeResult.skipped)} merge_completed=${mergeDone}`)
} else {
  check('D1 拼接只纳入过审镜、驳回镜列入 skipped 且拼接完成', false, `ffmpeg 套件不可用：${JSON.stringify(suite)}`)
}

// ══ E. 整集 pipeline：双检查点 + 自动重抽 + 预算/重试上限 ════════════════════
async function makeEpisode(num: number, title: string, forDrama: number = dramaId) {
  return getInsertId(await db.insert(schema.episodes).values({ dramaId: forDrama, episodeNumber: num, title, createdAt: ts, updatedAt: ts }))
}
async function makeDrama(title: string) {
  const id = getInsertId(await db.insert(schema.dramas).values({ title, status: 'draft', createdAt: ts, updatedAt: ts }))
  await upsertSeriesBible(id, { worldview: '干跑世界观' })
  // 阶段 5 前置：G0 选题大纲门先行决断通过（本干跑的主题是阶段 4 编排，G0 是新前置夹具）
  const g0 = await gatesSvc.openGate({ gateType: 'G0_outline', dramaId: id })
  await gatesSvc.decideGate(g0.id, { decision: 'approved', by: 'stage4-dryrun' })
  return id
}
// E/F 各场景用独立新剧：extract/assets 的完成性按剧判定，共用旧剧会被旧数据跳过
const dramaE = await makeDrama('干跑假剧·全流程篇')
const dramaF1 = await makeDrama('干跑假剧·接管篇')
const dramaF2 = await makeDrama('干跑假剧·交自动篇')

const epE = await makeEpisode(4, 'E集·全流程', dramaE)
const stateE = dry.createDryRunState()
stateE.badFirstAttemptNumbers.add(2) // 镜2 首抽造坏 → 质检驳回 → 自动重抽
const execE = dry.createDryRunExecutors(stateE)
const runE1 = await pipelineSvc.startEpisodePipeline(epE, execE, { maxStoryboardRetries: 2 })
check('E1 pipeline 在检查点1暂停（资产定版）', runE1.status === 'awaiting_asset_approval'
  && stateE.calls.rewrite === 1 && stateE.calls.assets === 1 && !stateE.calls.storyboards,
  `status=${runE1.status} calls=${JSON.stringify(stateE.calls)}`)
const runE2 = await pipelineSvc.resumePipeline(runE1.id, execE, { approve: true })
const sbsE = await db.select().from(schema.storyboards).where(eq(schema.storyboards.episodeId, epE))
const sbE2 = sbsE.find(s => s.storyboardNumber === 2)
check('E2 approve 后继续：自动重抽发生（镜2 共 2 抽）且最终过审', runE2.status === 'awaiting_final_review'
  && stateE.videoAttempts.get(sbE2!.id) === 2 && sbE2?.qcStatus === 'passed'
  && sbsE.every(s => s.qcStatus === 'passed'),
  `status=${runE2.status} attempts=${stateE.videoAttempts.get(sbE2!.id)} qc=${sbsE.map(s => s.qcStatus).join(',')}`)
const runE3 = await pipelineSvc.resumePipeline(runE2.id, execE, { approve: true })
const [summaryE] = await db.select().from(schema.episodeSummaries).where(eq(schema.episodeSummaries.episodeId, epE))
check('E3 检查点2 approve 后 completed 且摘要已回写', runE3.status === 'completed' && Boolean(summaryE?.summary),
  `status=${runE3.status} summary=${summaryE?.summary}`)

// 预算上限：预算 0.01 < 已花成本 → 重抽被预算拦下置 needs_attention
const epBudget = await makeEpisode(5, 'E集·预算', dramaE)
const stateB = dry.createDryRunState()
stateB.badFirstAttemptNumbers.add(1)
const execB = dry.createDryRunExecutors(stateB)
const runB1 = await pipelineSvc.startEpisodePipeline(epBudget, execB, { maxStoryboardRetries: 3, episodeBudget: 0.01 })
const runB2 = await pipelineSvc.resumePipeline(runB1.id, execB, { approve: true })
check('E4 自动重抽受成本预算上限约束（超预算置 needs_attention）', runB2.status === 'needs_attention'
  && String(runB2.error).includes('预算'),
  `status=${runB2.status} error=${runB2.error}`)

// 重试上限：镜1 每次都造坏、maxRetries=1 → 重抽 1 次后 needs_attention
const epRetry = await makeEpisode(6, 'E集·重试上限', dramaE)
const stateR = dry.createDryRunState()
stateR.alwaysBadNumbers.add(1)
const execR = dry.createDryRunExecutors(stateR)
const runR1 = await pipelineSvc.startEpisodePipeline(epRetry, execR, { maxStoryboardRetries: 1 })
const runR2 = await pipelineSvc.resumePipeline(runR1.id, execR, { approve: true })
const sbsR = await db.select().from(schema.storyboards).where(eq(schema.storyboards.episodeId, epRetry))
const sbR1 = sbsR.find(s => s.storyboardNumber === 1)
check('E5 自动重抽受单镜重试上限约束（1 次后停、needs_attention）', runR2.status === 'needs_attention'
  && stateR.videoAttempts.get(sbR1!.id) === 2,
  `status=${runR2.status} attempts=${stateR.videoAttempts.get(sbR1!.id)}（首抽1+重抽1）`)

// ══ F. 双模式切换 ════════════════════════════════════════════════════════════
// F1：自动起跑 → assets 后 pause（人工接管）→ 手动完成 storyboards 步 → resume 跳过该步 → 完成
const epF1 = await makeEpisode(7, 'F1集·中途接管', dramaF1)
const stateF1 = dry.createDryRunState()
const baseF1 = dry.createDryRunExecutors(stateF1)
const execF1: typeof baseF1 = {
  ...baseF1,
  async generateAssets(episode) {
    await baseF1.generateAssets(episode)
    const latest = await pipelineSvc.getLatestRunForEpisode(episode.id)
    if (latest && latest.status === 'running') await pipelineSvc.pausePipeline(latest.id, 'user', true)
  },
}
const runF1a = await pipelineSvc.startEpisodePipeline(epF1, execF1, {})
check('F1a 自动跑中被 pause 落库（paused + 人工接管标记）', runF1a.status === 'paused'
  && runF1a.paused === true && runF1a.mode === 'manual_takeover',
  `status=${runF1a.status} paused=${runF1a.paused} mode=${runF1a.mode}`)
await baseF1.breakStoryboards((await db.select().from(schema.episodes).where(eq(schema.episodes.id, epF1)))[0])
const sbsF1 = await db.select().from(schema.storyboards).where(eq(schema.storyboards.episodeId, epF1))
check('F1b 人工接管用同一服务函数完成 storyboards 步且状态落库', sbsF1.length === 2 && stateF1.calls.storyboards === 1,
  `storyboards=${sbsF1.length} calls.storyboards=${stateF1.calls.storyboards}`)
const runF1b = await pipelineSvc.resumePipeline(runF1a.id, execF1, {})
const runF1c = runF1b.status === 'awaiting_asset_approval'
  ? await pipelineSvc.resumePipeline(runF1b.id, execF1, { approve: true }) : runF1b
const runF1d = runF1c.status === 'awaiting_final_review'
  ? await pipelineSvc.resumePipeline(runF1c.id, execF1, { approve: true }) : runF1c
check('F1c resume 后手动完成的步被跳过未重跑且全程完成', runF1d.status === 'completed'
  && stateF1.calls.storyboards === 1,
  `status=${runF1d.status} calls.storyboards=${stateF1.calls.storyboards}（手动 1 次，resume 未重跑）`)

// F2：先手动完成前两步（rewrite/extract 走同一服务函数）→ run 自动跑 → 从第三步（assets）开始
const epF2 = await makeEpisode(8, 'F2集·手动交自动', dramaF2)
const stateF2 = dry.createDryRunState()
const execF2 = dry.createDryRunExecutors(stateF2)
const epF2Row = (await db.select().from(schema.episodes).where(eq(schema.episodes.id, epF2)))[0]
await execF2.rewrite(epF2Row)
await execF2.extract(epF2Row)
const runF2 = await pipelineSvc.startEpisodePipeline(epF2, execF2, {})
const skipStages = runF2.log.filter(l => l.event === 'skip').map(l => l.stage)
check('F2 手点进行中的集交自动：从第三步开始、前两步不重跑', runF2.status === 'awaiting_asset_approval'
  && stateF2.calls.rewrite === 1 && stateF2.calls.extract === 1 && stateF2.calls.assets === 1
  && skipStages.includes('rewrite') && skipStages.includes('extract'),
  `calls=${JSON.stringify(stateF2.calls)} skips=${skipStages.join(',')}`)

// ── 输出证据 ─────────────────────────────────────────────────────────────────
const failed = assertions.filter(a => !a.pass)
const evidence = {
  stage: 4,
  dryrun: true,
  external_api_called: false,
  db: 'temporary sqlite (tmpdir)',
  price_book: 'fake prices injected (dryrun video 2.5/task, image 1/task)',
  assertions,
  summary: { total: assertions.length, pass: assertions.length - failed.length, fail: failed.length },
  finished_at: new Date().toISOString(),
}
const outPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../BUILD-evidence/stage4-dryrun.json')
fs.mkdirSync(path.dirname(outPath), { recursive: true })
fs.writeFileSync(outPath, JSON.stringify(evidence, null, 2))
console.log(`\n证据已写入 ${outPath}：${evidence.summary.pass}/${evidence.summary.total} pass`)
fs.rmSync(tmpDir, { recursive: true, force: true })
process.exit(failed.length ? 1 : 0)
