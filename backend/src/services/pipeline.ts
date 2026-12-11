/**
 * 阶段 4 · 双驱动编排（同一条流水线、同一套状态机，引擎与驾驶员解耦）
 *
 * 两种驾驶方式共用本 runner 与同一组步骤服务函数（PipelineExecutors）：
 *  ① 自动（auto）：Agent 经 REST/CLI 无头端到端驱动，只在审美门前停等（见下）。
 *  ② 半自动（manual）：用户本人在界面逐步手点原版完整产出路径；界面每步与自动模式
 *     走同一服务层/同一状态落点（tasks/generation/merge/tts 等），不另起一套逻辑。
 *
 * 阶段 5 起审美决断统一走「人工审美门」（services/aesthetic-gates.ts，五道门一等状态）：
 * G0 选题大纲（启动前，awaiting_human）、G1 视觉定版（检查点1，awaiting_asset_approval）、
 * G2 定嗓（tts 前，awaiting_human）、G3 分镜首验（第一集 video 前，awaiting_human）、
 * G4 成片终审（检查点2，awaiting_final_review）。两种模式跑到门前都停车生成待决断包，
 * 决断（决断接口 decideGate 或 resume approve）落同一份记录后才放行，不许自动放行。
 *
 * 中途切换：
 *  - 自动跑着的活可 pause（状态落库）；人用常规 API/服务手动完成某步后 resume 交回——
 *    runner 恢复时重读当前状态，每步执行前做幂等完成性检查，已落库的步跳过不重跑。
 *  - 手点进行中的集 POST /pipeline/episodes/:id/run 交自动：从第一个未完成步接着跑。
 *
 * 自动重抽：质检驳回的镜自动重排生成，上限 = 单镜重试 N 次（options.maxStoryboardRetries）
 * 或集成本账本达预算上限（options.episodeBudget），先到先停；停后置 needs_attention 并汇总原因。
 * 每步执行器可注入：生产执行器调现有服务层；干跑执行器全程造假（scripts/）。
 */
import { asc, desc, eq } from 'drizzle-orm'
import { db, getInsertId, schema } from '../db/index.js'
import { now } from '../utils/response.js'
import { checkEpisodeBudget, getEpisodeCosts } from './cost-ledger.js'
import { runAutoStoryboardQc, type ClipProbe, type ConsistencyChecker } from './storyboard-qc.js'
import { extractDialogueFromDescription } from './subtitle.js'
import { listEpisodeLines } from './episode-tts.js'
import {
  GATE_TITLES, decideGate, getGate, isGateSatisfied, latestGate, openGate, type GateType,
} from './aesthetic-gates.js'

export const PIPELINE_STAGES = [
  'rewrite', 'extract', 'assets', 'storyboards', 'storyboard_frames', 'video_prompts', 'tts', 'video', 'qc', 'merge', 'summary',
] as const
export type PipelineStage = typeof PIPELINE_STAGES[number]

export interface PipelineExecutors {
  /** true=生产执行器：启动前先做模型配置 preflight，缺失以结构化失败落 run，不许崩 */
  requiresConfig?: boolean
  rewrite(episode: EpisodeRow): Promise<void>
  extract(episode: EpisodeRow): Promise<void>
  generateAssets(episode: EpisodeRow): Promise<void>
  breakStoryboards(episode: EpisodeRow): Promise<void>
  generateStoryboardFrame?(sb: StoryboardRow, episode: EpisodeRow): Promise<void>
  videoPrompts(episode: EpisodeRow): Promise<void>
  generateStoryboardVideo(sb: StoryboardRow, episode: EpisodeRow): Promise<void>
  synthesizeTts(episode: EpisodeRow): Promise<void>
  merge(episode: EpisodeRow): Promise<{ skipped: unknown[] }>
  summarize(episode: EpisodeRow): Promise<void>
  probe?: ClipProbe
  consistencyChecker?: ConsistencyChecker
}

type EpisodeRow = typeof schema.episodes.$inferSelect
type StoryboardRow = typeof schema.storyboards.$inferSelect
type RunRow = typeof schema.pipelineRuns.$inferSelect

export interface PipelineOptions {
  maxStoryboardRetries?: number
  episodeBudget?: number | null
  /** 阶段 5 · G3 分镜首验门开关：true=每集必停；缺省 false=仅第一集停，后续集自动质检+抽检 */
  storyboardGateAllEpisodes?: boolean
}

interface RunLogEntry { at: string; stage: string; event: string; detail?: string }
interface Checkpoints {
  asset_approved?: boolean
  final_approved?: boolean
  regen_attempts?: Record<string, number>
  /** 阶段 5：当前停车待决断的审美门 id（awaiting_human / 检查点共用） */
  pending_gate_id?: number
  /** 阶段 5：最近被驳回的审美门 id（needs_attention 后 resume 回原门前重新呈报） */
  rejected_gate_id?: number
}

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try { return JSON.parse(raw) as T } catch { return fallback }
}

async function getRun(runId: number): Promise<RunRow> {
  const [run] = await db.select().from(schema.pipelineRuns).where(eq(schema.pipelineRuns.id, runId))
  if (!run) throw new Error('pipeline run 不存在')
  return run
}

export async function getPipelineRun(runId: number) {
  const run = await getRun(runId)
  return presentRun(run)
}

export async function getLatestRunForEpisode(episodeId: number) {
  const [run] = await db.select().from(schema.pipelineRuns)
    .where(eq(schema.pipelineRuns.episodeId, episodeId)).orderBy(desc(schema.pipelineRuns.id)).limit(1)
  return run ? presentRun(run) : null
}

function presentRun(run: RunRow) {
  return {
    id: run.id,
    episode_id: run.episodeId,
    drama_id: run.dramaId,
    stage: run.stage,
    status: run.status,
    mode: run.mode,
    paused: run.paused === 1,
    paused_by: run.pausedBy,
    checkpoints: parseJson<Checkpoints>(run.checkpoints, {}),
    options: parseJson<PipelineOptions>(run.options, {}),
    log: parseJson<RunLogEntry[]>(run.log, []),
    error: run.error,
    created_at: run.createdAt,
    updated_at: run.updatedAt,
  }
}

async function patchRun(runId: number, patch: Partial<RunRow>, logEntry?: RunLogEntry) {
  const run = await getRun(runId)
  const log = parseJson<RunLogEntry[]>(run.log, [])
  if (logEntry) log.push(logEntry)
  await db.update(schema.pipelineRuns).set({ ...patch, log: JSON.stringify(log), updatedAt: now() })
    .where(eq(schema.pipelineRuns.id, runId))
  return getRun(runId)
}

function logEntry(stage: string, event: string, detail?: string): RunLogEntry {
  return { at: now(), stage, event, detail }
}

// ─── 阶段 5 · 审美门停车：开门（或刷新待决断包）并把 run 停在门前 ──────────────

const GATE_LOG_STAGE: Record<GateType, string> = {
  G0_outline: 'gate_g0', G1_visual_lock: 'asset_approval', G2_voice_lock: 'gate_g2',
  G3_first_storyboards: 'gate_g3', G4_final_review: 'final_review',
}

/**
 * 在审美门前停车：生成/刷新待决断包（aesthetic_gates 一等状态），run 置停车状态。
 * 两种模式共用——自动模式停在此处等决断；半自动在界面呈现同一待决断包与决断入口。
 * stage 保留在门前步（G1/G4 沿用既有 asset_approval/final_review 标记），
 * 驳回重做后 resume 回到同一位置重新开门呈报（round+1）。
 */
async function parkAtGate(
  run: RunRow, gateType: GateType,
  scope: { dramaId: number; episodeId?: number | null },
  parkStatus: string, parkStage?: string,
): Promise<RunRow> {
  const gate = await openGate({
    gateType, dramaId: scope.dramaId, episodeId: scope.episodeId ?? null, runId: run.id,
  })
  const cps = parseJson<Checkpoints>(run.checkpoints, {})
  cps.pending_gate_id = gate.id
  return patchRun(run.id, {
    status: parkStatus,
    ...(parkStage ? { stage: parkStage } : {}),
    checkpoints: JSON.stringify(cps),
  }, logEntry(GATE_LOG_STAGE[gateType], 'gate', `${GATE_TITLES[gateType]} 第 ${gate.round} 轮待决断（待决断包 #${gate.id}，决断前不许放行）`))
}

// ─── 每步幂等完成性检查（重读当前状态；UI 手点与 runner 共用同一落点） ──────────

async function episodeStoryboards(episodeId: number): Promise<StoryboardRow[]> {
  return (await db.select().from(schema.storyboards)
    .where(eq(schema.storyboards.episodeId, episodeId))
    .orderBy(asc(schema.storyboards.storyboardNumber))).filter(sb => !sb.deletedAt)
}

export async function isStepComplete(stage: PipelineStage, episode: EpisodeRow): Promise<boolean> {
  const [fresh] = await db.select().from(schema.episodes).where(eq(schema.episodes.id, episode.id))
  const ep = fresh ?? episode
  switch (stage) {
    case 'rewrite':
      return Boolean(String(ep.scriptContent || '').trim())
    case 'extract': {
      const chars = (await db.select({ id: schema.characters.id, deletedAt: schema.characters.deletedAt }).from(schema.characters)
        .where(eq(schema.characters.dramaId, ep.dramaId))).filter(ch => !ch.deletedAt)
      const scenes = (await db.select({ id: schema.scenes.id, deletedAt: schema.scenes.deletedAt }).from(schema.scenes)
        .where(eq(schema.scenes.dramaId, ep.dramaId))).filter(s => !s.deletedAt)
      return chars.length > 0 && scenes.length > 0
    }
    case 'assets': {
      const chars = (await db.select().from(schema.characters)
        .where(eq(schema.characters.dramaId, ep.dramaId))).filter(ch => !ch.deletedAt)
      const scenes = (await db.select().from(schema.scenes)
        .where(eq(schema.scenes.dramaId, ep.dramaId))).filter(s => !s.deletedAt)
      if (!chars.length && !scenes.length) return false
      return chars.every(ch => Boolean(ch.imageUrl)) && scenes.every(s => Boolean(s.imageUrl))
    }
    case 'storyboards':
      return (await episodeStoryboards(ep.id)).length > 0
    case 'storyboard_frames': {
      const sbs = await episodeStoryboards(ep.id)
      return sbs.length > 0 && sbs.every(sb => Boolean(sb.firstFrameImage || sb.composedImage))
    }
    case 'video_prompts': {
      const sbs = await episodeStoryboards(ep.id)
      return sbs.length > 0 && sbs.every(sb => Boolean(String(sb.videoPrompt || '').trim()))
    }
    case 'video': {
      const sbs = await episodeStoryboards(ep.id)
      return sbs.length > 0 && sbs.every(sb => Boolean(sb.videoUrl || sb.composedVideoUrl))
    }
    case 'tts': {
      const sbs = await episodeStoryboards(ep.id)
      const withDialogue = sbs.filter(sb => extractDialogueFromDescription(sb.description).length > 0)
      if (!withDialogue.length) return true
      const lines = await listEpisodeLines(ep.id)
      if (!lines.length) return false
      const byStoryboard = new Map<number, typeof lines>()
      for (const line of lines) {
        const arr = byStoryboard.get(line.storyboard_id) ?? []
        arr.push(line)
        byStoryboard.set(line.storyboard_id, arr)
      }
      return withDialogue.every(sb => {
        const rows = byStoryboard.get(sb.id) ?? []
        return rows.length > 0 && rows.every(r => r.status === 'done' && r.audio_asset_id)
      })
    }
    case 'qc': {
      const sbs = await episodeStoryboards(ep.id)
      return sbs.length > 0 && sbs.every(sb => sb.qcStatus !== 'pending')
    }
    case 'merge':
      return Boolean(String(ep.videoUrl || '').trim())
    case 'summary': {
      const [row] = await db.select({ id: schema.episodeSummaries.id }).from(schema.episodeSummaries)
        .where(eq(schema.episodeSummaries.episodeId, ep.id))
      return Boolean(row)
    }
  }
}

// ─── 配置 preflight（生产执行器专用）：缺失结构化失败落 run ────────────────────

export async function checkProductionConfig(): Promise<{ ok: boolean; missing: string[] }> {
  const { getActiveConfig } = await import('./ai.js')
  const missing: string[] = []
  for (const type of ['text', 'image', 'video'] as const) {
    const cfg = await getActiveConfig(type).catch(() => null)
    if (!cfg) missing.push(type)
  }
  return { ok: missing.length === 0, missing }
}

// ─── Runner 主循环 ────────────────────────────────────────────────────────────

async function driveLoop(runId: number, executors: PipelineExecutors): Promise<RunRow> {
  let run = await getRun(runId)
  const [episode] = await db.select().from(schema.episodes).where(eq(schema.episodes.id, run.episodeId))
  if (!episode) {
    return patchRun(runId, { status: 'failed', error: '集不存在' }, logEntry('init', 'failed', '集不存在'))
  }
  const options = parseJson<PipelineOptions>(run.options, {})
  const maxRetries = options.maxStoryboardRetries ?? 2
  const budget = options.episodeBudget ?? null

  // 审美门 G0（选题大纲门，剧级）：任何一步执行前先查——未决断不许进入资产生产
  if (!(await isGateSatisfied('G0_outline', { dramaId: episode.dramaId }))) {
    return parkAtGate(run, 'G0_outline', { dramaId: episode.dramaId }, 'awaiting_human', 'rewrite')
  }

  let stageIdx = Math.max(0, PIPELINE_STAGES.indexOf(run.stage as PipelineStage))

  while (stageIdx < PIPELINE_STAGES.length) {
    // 每步前重读 run：pause 是落库控制，必须在步与步之间生效
    run = await getRun(runId)
    if (run.paused === 1 || run.status === 'paused') {
      return patchRun(runId, { status: 'paused' }, logEntry(run.stage, 'paused', `由 ${run.pausedBy || 'user'} 暂停，等待人工接管或 resume`))
    }
    const stage = PIPELINE_STAGES[stageIdx]

    // 检查点 1 = 审美门 G1（视觉定版门）——进入 storyboards 步之前停等。
    // 放行口径两种等价：本 run checkpoints 的 asset_approved（resume approve 路径），
    // 或 G1 门已由决断接口（界面/Agent）决断通过——同一道门、同一份决断记录。
    if (stage === 'storyboards') {
      const cps = parseJson<Checkpoints>(run.checkpoints, {})
      if (!cps.asset_approved) {
        if (await isGateSatisfied('G1_visual_lock', { dramaId: episode.dramaId, episodeId: episode.id })) {
          run = await patchRun(runId, {
            checkpoints: JSON.stringify({ ...cps, asset_approved: true }),
          }, logEntry('asset_approval', 'gate_approved', 'G1 视觉定版门已决断放行（决断接口），回填检查点继续'))
        } else {
          return parkAtGate(run, 'G1_visual_lock', { dramaId: episode.dramaId, episodeId: episode.id },
            'awaiting_asset_approval', 'asset_approval')
        }
      }
    }

    // 幂等完成性检查：已落库的步跳过不重跑（双模式切换的核心）
    if (await isStepComplete(stage, episode)) {
      run = await patchRun(runId, { stage }, logEntry(stage, 'skip', '完成性检查通过（已落库），跳过不重跑'))
      stageIdx++
      continue
    }

    // 审美门 G3（分镜首验门）：第一集（或开关切回每集必停时）在 video 步前停车，
    // 全量分镜图过目决断后才许进入视频生成
    if (stage === 'video' && (episode.episodeNumber === 1 || options.storyboardGateAllEpisodes === true)) {
      if (!(await isGateSatisfied('G3_first_storyboards', { dramaId: episode.dramaId, episodeId: episode.id }))) {
        return parkAtGate(run, 'G3_first_storyboards', { dramaId: episode.dramaId, episodeId: episode.id },
          'awaiting_human', 'video')
      }
    }

    // P2 修复：video 步硬前置——全集分镜须有锁定图，且已开的 G3 门必须通过
    // （G3 停车只覆盖第一集/全集必停模式，本校验补齐其余集与 qc 重抽路径）
    if (stage === 'video') {
      const allSbs = await episodeStoryboards(episode.id)
      const gateBlock = await storyboardVideoGateBlock(episode, allSbs)
      if (gateBlock) {
        return patchRun(runId, { status: 'needs_attention', error: gateBlock },
          logEntry(stage, 'needs_attention', gateBlock))
      }
    }

    // 审美门 G2（定嗓门，剧级）：tts 步前停车，主要角色逐人试听选定后才许批量合成配音
    if (stage === 'tts') {
      if (!(await isGateSatisfied('G2_voice_lock', { dramaId: episode.dramaId }))) {
        return parkAtGate(run, 'G2_voice_lock', { dramaId: episode.dramaId, episodeId: episode.id },
          'awaiting_human', 'tts')
      }
    }

    if (budget != null && (stage === 'video' || stage === 'tts')) {
      const bcheck = await checkEpisodeBudget(episode.id, budget)
      if (!bcheck.ok) {
        return patchRun(runId, { status: 'needs_attention', error: bcheck.reason! },
          logEntry(stage, 'needs_attention', bcheck.reason!))
      }
    }
    run = await patchRun(runId, { stage, status: 'running' }, logEntry(stage, 'start'))
    try {
      await executeStage(stage, run, episode, executors)
    } catch (err: any) {
      return patchRun(runId, { status: 'failed', error: err?.message || String(err) },
        logEntry(stage, 'failed', err?.message || String(err)))
    }
    run = await patchRun(runId, { stage }, logEntry(stage, 'done'))

    // qc 步后：自动重抽循环（驳回镜重排生成→重合成→重质检，受双上限约束）
    if (stage === 'qc') {
      const regen = await regenRejected(run, episode, executors, maxRetries, budget)
      run = regen.run
      if (regen.blocked) return run
    }
    stageIdx++
  }

  // 检查点 2 = 审美门 G4（成片终审门）——summary 完成后、置 completed（标记成片）之前停等。
  // 放行口径与 G1 相同：checkpoints.final_approved 或 G4 门已决断通过，二者同一份记录。
  run = await getRun(runId)
  const cps = parseJson<Checkpoints>(run.checkpoints, {})
  if (!cps.final_approved
    && !(await isGateSatisfied('G4_final_review', { dramaId: episode.dramaId, episodeId: episode.id }))) {
    return parkAtGate(run, 'G4_final_review', { dramaId: episode.dramaId, episodeId: episode.id },
      'awaiting_final_review', 'final_review')
  }
  return patchRun(runId, { stage: 'completed', status: 'completed' }, logEntry('completed', 'done', '全流程完成'))
}

async function executeStage(stage: PipelineStage, run: RunRow, episode: EpisodeRow, executors: PipelineExecutors) {
  switch (stage) {
    case 'rewrite': return executors.rewrite(episode)
    case 'extract': return executors.extract(episode)
    case 'assets': return executors.generateAssets(episode)
    case 'storyboards': return executors.breakStoryboards(episode)
    case 'storyboard_frames': {
      const sbs = await episodeStoryboards(episode.id)
      for (const sb of sbs) {
        if (sb.firstFrameImage || sb.composedImage) continue
        if (executors.generateStoryboardFrame) {
          await executors.generateStoryboardFrame(sb, episode)
        }
      }
      return
    }
    case 'video_prompts': return executors.videoPrompts(episode)
    case 'video': {
      const sbs = await episodeStoryboards(episode.id)
      for (const sb of sbs) {
        if (sb.videoUrl || sb.composedVideoUrl) continue
        await executors.generateStoryboardVideo(sb, episode)
      }
      return
    }
    case 'tts': return executors.synthesizeTts(episode)
    case 'qc': {
      const sbs = await episodeStoryboards(episode.id)
      for (const sb of sbs) {
        if (sb.qcStatus === 'pending') await runAutoStoryboardQc(sb.id, executors.probe, { consistencyChecker: executors.consistencyChecker })
      }
      return
    }
    case 'merge': await executors.merge(episode); return
    case 'summary': return executors.summarize(episode)
  }
}

/**
 * P2 修复：视频生成/重抽的硬前置校验——
 * ① 本集若存在 G3 分镜首验门记录，其必须已通过（isGateSatisfied 含材料哈希
 *    复核：过门后换图同样拦截）；无门记录＝该集按既定策略不设 G3 停车，不拦。
 * ② 目标分镜必须已有锁定分镜图（first_frame_image / composed_image）。
 * 任一不满足返回阻断原因，调用方置 needs_attention，严禁绕门发视频。
 */
async function storyboardVideoGateBlock(
  episode: EpisodeRow, targets: StoryboardRow[],
): Promise<string | null> {
  const gate = await latestGate('G3_first_storyboards', { dramaId: episode.dramaId, episodeId: episode.id })
  if (gate && !(await isGateSatisfied('G3_first_storyboards', { dramaId: episode.dramaId, episodeId: episode.id }))) {
    return `G3 分镜首验门未通过（当前状态 ${gate.status}），禁止绕门生成/重抽视频`
  }
  const unlocked = targets.filter(sb => !(sb.firstFrameImage || sb.composedImage))
  if (unlocked.length) {
    return `镜${unlocked.map(sb => sb.storyboardNumber).join('、')} 尚无锁定分镜图，禁止生成视频`
  }
  return null
}

async function regenRejected(
  run: RunRow, episode: EpisodeRow, executors: PipelineExecutors,
  maxRetries: number, budget: number | null,
): Promise<{ run: RunRow; blocked: boolean }> {
  let current = run
  for (;;) {
    const sbs = await episodeStoryboards(episode.id)
    const rejected = sbs.filter(sb => sb.qcStatus === 'rejected')
    if (!rejected.length) return { run: current, blocked: false }
    const gateBlock = await storyboardVideoGateBlock(episode, rejected)
    if (gateBlock) {
      current = await patchRun(current.id, { status: 'needs_attention', error: gateBlock },
        logEntry('qc', 'needs_attention', gateBlock))
      return { run: current, blocked: true }
    }
    const cps = parseJson<Checkpoints>(current.checkpoints, {})
    const attempts = { ...(cps.regen_attempts ?? {}) }

    const overRetry = rejected.filter(sb => (attempts[String(sb.id)] ?? 0) >= maxRetries)
    if (overRetry.length === rejected.length) {
      const reason = rejected.map(sb => `镜${sb.storyboardNumber}：${sb.qcReason || '质检驳回'}（已重抽 ${attempts[String(sb.id)] ?? 0} 次达上限 ${maxRetries}）`).join('；')
      current = await patchRun(current.id, { status: 'needs_attention', error: reason },
        logEntry('qc', 'needs_attention', reason))
      return { run: current, blocked: true }
    }
    if (budget != null) {
      const bcheck = await checkEpisodeBudget(episode.id, budget)
      if (!bcheck.ok) {
        const reason = `${bcheck.reason}；未过审镜：${rejected.map(sb => `镜${sb.storyboardNumber}（${sb.qcReason || '质检驳回'}）`).join('；')}`
        current = await patchRun(current.id, { status: 'needs_attention', error: reason },
          logEntry('qc', 'needs_attention', reason))
        return { run: current, blocked: true }
      }
    }
    for (const sb of rejected) {
      if ((attempts[String(sb.id)] ?? 0) >= maxRetries) continue
      attempts[String(sb.id)] = (attempts[String(sb.id)] ?? 0) + 1
      current = await patchRun(current.id, {
        checkpoints: JSON.stringify({ ...parseJson<Checkpoints>(current.checkpoints, {}), regen_attempts: attempts }),
      }, logEntry('qc', 'regen', `镜${sb.storyboardNumber} 第 ${attempts[String(sb.id)]} 次自动重抽`))
      // 重抽前清掉旧视频与质检态，走与首抽同一生成服务函数
      await db.update(schema.storyboards).set({
        videoUrl: null, composedVideoUrl: null, qcStatus: 'pending', qcReason: null, qcSource: null, qcAt: null, updatedAt: now(),
      }).where(eq(schema.storyboards.id, sb.id))
      const [freshSb] = await db.select().from(schema.storyboards).where(eq(schema.storyboards.id, sb.id))
      await executors.generateStoryboardVideo(freshSb, episode)
      await executors.synthesizeTts(episode)
      await runAutoStoryboardQc(sb.id, executors.probe, { consistencyChecker: executors.consistencyChecker })
    }
  }
}

// ─── 对外入口（REST / CLI 共用） ───────────────────────────────────────────────

/**
 * 启动一集的自动驾驶。若该集已有未终结 run（暂停/检查点/needs_attention），直接返回它（不另起）。
 * 对已有部分进度的集（手点已完成若干步），完成性检查会从第一个未完成步接着跑。
 */
const activeEpisodeLocks = new Set<number>()
const activeRunLocks = new Set<number>()

export async function startEpisodePipeline(
  episodeId: number,
  executors: PipelineExecutors,
  options: PipelineOptions = {},
): Promise<ReturnType<typeof presentRun>> {
  if (activeEpisodeLocks.has(episodeId)) {
    throw new Error(`第 ${episodeId} 集流水线正在启动/运行中，禁止并发重复发车`)
  }
  activeEpisodeLocks.add(episodeId)
  try {
    return await startEpisodePipelineInner(episodeId, executors, options)
  } finally {
    activeEpisodeLocks.delete(episodeId)
  }
}

async function startEpisodePipelineInner(
  episodeId: number,
  executors: PipelineExecutors,
  options: PipelineOptions = {},
): Promise<ReturnType<typeof presentRun>> {
  const [episode] = await db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId))
  if (!episode) throw new Error('集不存在')
  const [active] = await db.select().from(schema.pipelineRuns)
    .where(eq(schema.pipelineRuns.episodeId, episodeId)).orderBy(desc(schema.pipelineRuns.id)).limit(1)
  if (active && ['running', 'paused', 'awaiting_asset_approval', 'awaiting_final_review', 'awaiting_human', 'needs_attention'].includes(active.status)) {
    return presentRun(active)
  }
  const ts = now()
  const runId = getInsertId(await db.insert(schema.pipelineRuns).values({
    episodeId,
    dramaId: episode.dramaId,
    stage: 'rewrite',
    status: 'running',
    mode: 'auto',
    paused: 0,
    checkpoints: JSON.stringify({}),
    options: JSON.stringify(options),
    log: JSON.stringify([logEntry('init', 'start', 'Agent 无头驾驶启动')]),
    createdAt: ts,
    updatedAt: ts,
  }))
  if (executors.requiresConfig) {
    const cfg = await checkProductionConfig()
    if (!cfg.ok) {
      const reason = `模型配置缺失（preflight）：未配置或未启用 ${cfg.missing.join('/')} 模型服务，请先到「设置」页添加并启用`
      const run = await patchRun(runId, { status: 'failed', stage: 'preflight', error: reason },
        logEntry('preflight', 'failed', reason))
      return presentRun(run)
    }
  }
  const run = await driveLoop(runId, executors)
  return presentRun(run)
}

/** 暂停自动驾驶（落库）；可选 takeover=true 标记人工接管模式 */
export async function pausePipeline(runId: number, by: string = 'user', takeover: boolean = false) {
  const run = await getRun(runId)
  if (['completed', 'failed'].includes(run.status)) throw new Error(`run 已终结（${run.status}），不可暂停`)
  const updated = await patchRun(runId, {
    paused: 1, pausedBy: by, status: 'paused',
    ...(takeover ? { mode: 'manual_takeover' } : {}),
  }, logEntry(run.stage, 'pause', `由 ${by} 暂停${takeover ? '，进入人工接管' : ''}`))
  return presentRun(updated)
}

/**
 * 交回自动驾驶：approve 用于两个检查点放行；恢复时重读状态、已完成步跳过。
 * 接管期间人工完成的步同样靠完成性检查跳过，绝不重跑。
 */
export async function resumePipeline(
  runId: number,
  executors: PipelineExecutors,
  opts: { approve?: boolean; by?: string } = {},
) {
  if (activeRunLocks.has(runId)) {
    throw new Error(`run #${runId} 正在执行中，禁止并发 resume`)
  }
  activeRunLocks.add(runId)
  try {
    return await resumePipelineInner(runId, executors, opts)
  } finally {
    activeRunLocks.delete(runId)
  }
}

async function resumePipelineInner(
  runId: number,
  executors: PipelineExecutors,
  opts: { approve?: boolean; by?: string } = {},
) {
  let run = await getRun(runId)
  if (run.status === 'completed') return presentRun(run)
  if (run.status === 'running') {
    throw new Error(`run #${runId} 当前处于 running 状态，禁止重复 resume`)
  }
  const cps = parseJson<Checkpoints>(run.checkpoints, {})
  if (run.status === 'awaiting_asset_approval') {
    // G1 视觉定版门：必须存在真实门记录且已决断通过（或本次 approve 落库），禁止无门/驳回门偷过
    const gate = await latestGate('G1_visual_lock', { dramaId: run.dramaId ?? 0, episodeId: run.episodeId })
    if (!gate) throw new Error('检查点1（G1 视觉定版门）缺失门记录，禁止无门放行')
    if (gate.status === 'rejected') throw new Error('G1 视觉定版门已被驳回：请先重做资产并重新呈报')
    if (gate.status === 'awaiting') {
      if (!opts.approve) throw new Error('检查点1（G1 视觉定版门）待决断：请先在决断入口决断，或以 approve=true 放行')
      await decideGate(gate.id, { decision: 'approved', by: opts.by || 'user' })
    } else if (gate.status !== 'approved' && gate.status !== 'approved_with_notes') {
      throw new Error(`G1 视觉定版门状态异常（${gate.status}），禁止放行`)
    }
    cps.asset_approved = true
    delete cps.pending_gate_id
    run = await patchRun(runId, {
      checkpoints: JSON.stringify(cps), status: 'running', stage: 'storyboards', mode: 'auto', paused: 0, pausedBy: null,
    }, logEntry('asset_approval', 'approved', `由 ${opts.by || 'user'} 批准资产定版，交回自动驾驶`))
  } else if (run.status === 'awaiting_final_review') {
    // G4 成片终审门：口径同 G1，必须有真实门记录且决断通过
    const gate = await latestGate('G4_final_review', { dramaId: run.dramaId ?? 0, episodeId: run.episodeId })
    if (!gate) throw new Error('检查点2（G4 成片终审门）缺失门记录，禁止无门放行')
    if (gate.status === 'rejected') throw new Error('G4 成片终审门已被驳回：请先返工并重新呈报')
    if (gate.status === 'awaiting') {
      if (!opts.approve) throw new Error('检查点2（G4 成片终审门）待决断：请先在决断入口决断，或以 approve=true 放行')
      await decideGate(gate.id, { decision: 'approved', by: opts.by || 'user' })
    } else if (gate.status !== 'approved' && gate.status !== 'approved_with_notes') {
      throw new Error(`G4 成片终审门状态异常（${gate.status}），禁止放行`)
    }
    cps.final_approved = true
    delete cps.pending_gate_id
    run = await patchRun(runId, {
      checkpoints: JSON.stringify(cps), status: 'running', stage: 'summary', mode: 'auto', paused: 0, pausedBy: null,
    }, logEntry('final_review', 'approved', `由 ${opts.by || 'user'} 批准成片终审`))
    const done = await patchRun(runId, { stage: 'completed', status: 'completed' },
      logEntry('completed', 'done', '全流程完成'))
    return presentRun(done)
  } else if (run.status === 'awaiting_human') {
    // G0/G2/G3 停车：必须存在 pending_gate_id 对应门且已通过或本次 approve
    const gate = cps.pending_gate_id ? await getGate(cps.pending_gate_id) : null
    if (!gate) throw new Error('awaiting_human 缺失关联审美门记录，禁止无门放行')
    if (gate.status === 'awaiting') {
      if (!opts.approve) throw new Error(`${gate.gate_title} 待决断（待决断包 #${gate.id}）：请先决断，或以 approve=true 放行`)
      await decideGate(gate.id, { decision: 'approved', by: opts.by || 'user' })
    } else if (gate.status === 'rejected') {
      throw new Error(`${gate.gate_title} 已被驳回：请先重做对应环节，再 resume 重新呈报`)
    } else if (gate.status !== 'approved' && gate.status !== 'approved_with_notes') {
      throw new Error(`${gate.gate_title} 状态异常（${gate.status}），禁止放行`)
    }
    delete cps.pending_gate_id
    run = await patchRun(runId, {
      checkpoints: JSON.stringify(cps), status: 'running', mode: 'auto', paused: 0, pausedBy: null,
    }, logEntry(run.stage, 'resume', `由 ${opts.by || 'user'} 交回自动驾驶（审美门已决断放行）`))
  } else if (run.status === 'paused' || run.paused === 1) {
    run = await patchRun(runId, { paused: 0, pausedBy: null, status: 'running', mode: 'auto' },
      logEntry(run.stage, 'resume', `由 ${opts.by || 'user'} 交回自动驾驶；恢复时重读状态，已完成步跳过`))
  } else if (run.status === 'needs_attention') {
    if (cps.rejected_gate_id) {
      // 审美门驳回后的交回：stage 保留在门前，driveLoop 会在原门前开新一轮门重新呈报
      delete cps.rejected_gate_id
      run = await patchRun(runId, {
        status: 'running', error: null, mode: 'auto', checkpoints: JSON.stringify(cps),
      }, logEntry(run.stage, 'resume', '审美门驳回后对应环节已重做，交回自动驾驶回原门前重新呈报'))
    } else {
      // P2 修复：保留受阻时的原 stage 重入（已完成步由完成性检查跳过）。
      // 旧实现硬编码跳 qc，会越过 tts/video 等未完成阶段、甚至未通过的审美门。
      run = await patchRun(runId, { status: 'running', error: null, mode: 'auto' },
        logEntry(run.stage, 'resume', `needs_attention 后人工处理完毕，从受阻阶段 ${run.stage} 重入自动驾驶`))
    }
  } else if (run.status === 'failed') {
    run = await patchRun(runId, { status: 'running', error: null, mode: 'auto' },
      logEntry(run.stage, 'resume', '失败后交回自动驾驶，从当前步重入（已完成步跳过）'))
  }
  const driven = await driveLoop(run.id, executors)
  return presentRun(driven)
}
