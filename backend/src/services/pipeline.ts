/**
 * 阶段 4 · 双驱动编排（同一条流水线、同一套状态机，引擎与驾驶员解耦）
 *
 * 两种驾驶方式共用本 runner 与同一组步骤服务函数（PipelineExecutors）：
 *  ① 自动（auto）：Agent 经 REST/CLI 无头端到端驱动，只在两个审美检查点停等——
 *     资产定版（awaiting_asset_approval）、成片终审（awaiting_final_review）。
 *  ② 半自动（manual）：用户本人在界面逐步手点原版完整产出路径；界面每步与自动模式
 *     走同一服务层/同一状态落点（tasks/generation/merge/tts 等），不另起一套逻辑。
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
import { getEpisodeCosts } from './cost-ledger.js'
import { runAutoStoryboardQc, type ClipProbe } from './storyboard-qc.js'
import { extractDialogueFromDescription } from './subtitle.js'
import { listEpisodeLines } from './episode-tts.js'

export const PIPELINE_STAGES = [
  'rewrite', 'extract', 'assets', 'storyboards', 'video_prompts', 'video', 'tts', 'qc', 'merge', 'summary',
] as const
export type PipelineStage = typeof PIPELINE_STAGES[number]

export interface PipelineExecutors {
  /** true=生产执行器：启动前先做模型配置 preflight，缺失以结构化失败落 run，不许崩 */
  requiresConfig?: boolean
  rewrite(episode: EpisodeRow): Promise<void>
  extract(episode: EpisodeRow): Promise<void>
  generateAssets(episode: EpisodeRow): Promise<void>
  breakStoryboards(episode: EpisodeRow): Promise<void>
  videoPrompts(episode: EpisodeRow): Promise<void>
  generateStoryboardVideo(sb: StoryboardRow, episode: EpisodeRow): Promise<void>
  synthesizeTts(episode: EpisodeRow): Promise<void>
  merge(episode: EpisodeRow): Promise<{ skipped: unknown[] }>
  summarize(episode: EpisodeRow): Promise<void>
  probe?: ClipProbe
}

type EpisodeRow = typeof schema.episodes.$inferSelect
type StoryboardRow = typeof schema.storyboards.$inferSelect
type RunRow = typeof schema.pipelineRuns.$inferSelect

export interface PipelineOptions {
  maxStoryboardRetries?: number
  episodeBudget?: number | null
}

interface RunLogEntry { at: string; stage: string; event: string; detail?: string }
interface Checkpoints {
  asset_approved?: boolean
  final_approved?: boolean
  regen_attempts?: Record<string, number>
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
      const chars = await db.select({ id: schema.characters.id }).from(schema.characters)
        .where(eq(schema.characters.dramaId, ep.dramaId))
      const scenes = await db.select({ id: schema.scenes.id }).from(schema.scenes)
        .where(eq(schema.scenes.dramaId, ep.dramaId))
      return chars.length > 0 || scenes.length > 0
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

  let stageIdx = Math.max(0, PIPELINE_STAGES.indexOf(run.stage as PipelineStage))

  while (stageIdx < PIPELINE_STAGES.length) {
    // 每步前重读 run：pause 是落库控制，必须在步与步之间生效
    run = await getRun(runId)
    if (run.paused === 1 || run.status === 'paused') {
      return patchRun(runId, { status: 'paused' }, logEntry(run.stage, 'paused', `由 ${run.pausedBy || 'user'} 暂停，等待人工接管或 resume`))
    }
    const stage = PIPELINE_STAGES[stageIdx]

    // 检查点 1：资产定版——进入 storyboards 步之前停等
    if (stage === 'storyboards') {
      const cps = parseJson<Checkpoints>(run.checkpoints, {})
      if (!cps.asset_approved) {
        return patchRun(runId, {
          stage: 'asset_approval', status: 'awaiting_asset_approval',
        }, logEntry('asset_approval', 'checkpoint', '检查点1：等待资产定版批准（resume approve 后继续）'))
      }
    }

    // 幂等完成性检查：已落库的步跳过不重跑（双模式切换的核心）
    if (await isStepComplete(stage, episode)) {
      run = await patchRun(runId, { stage }, logEntry(stage, 'skip', '完成性检查通过（已落库），跳过不重跑'))
      stageIdx++
      continue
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

  // 检查点 2：成片终审——summary 完成后、置 completed 之前停等
  run = await getRun(runId)
  const cps = parseJson<Checkpoints>(run.checkpoints, {})
  if (!cps.final_approved) {
    return patchRun(runId, { stage: 'final_review', status: 'awaiting_final_review' },
      logEntry('final_review', 'checkpoint', '检查点2：等待成片终审批准（resume approve 后完成）'))
  }
  return patchRun(runId, { stage: 'completed', status: 'completed' }, logEntry('completed', 'done', '全流程完成'))
}

async function executeStage(stage: PipelineStage, run: RunRow, episode: EpisodeRow, executors: PipelineExecutors) {
  switch (stage) {
    case 'rewrite': return executors.rewrite(episode)
    case 'extract': return executors.extract(episode)
    case 'assets': return executors.generateAssets(episode)
    case 'storyboards': return executors.breakStoryboards(episode)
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
        if (sb.qcStatus === 'pending') await runAutoStoryboardQc(sb.id, executors.probe)
      }
      return
    }
    case 'merge': await executors.merge(episode); return
    case 'summary': return executors.summarize(episode)
  }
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
      const costs = await getEpisodeCosts(episode.id)
      if (costs.total_cost >= budget) {
        const reason = `集成本账本已达预算上限：已花 ${costs.total_cost} ≥ 预算 ${budget}；未过审镜：${rejected.map(sb => `镜${sb.storyboardNumber}（${sb.qcReason || '质检驳回'}）`).join('；')}`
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
      await runAutoStoryboardQc(sb.id, executors.probe)
    }
  }
}

// ─── 对外入口（REST / CLI 共用） ───────────────────────────────────────────────

/**
 * 启动一集的自动驾驶。若该集已有未终结 run（暂停/检查点/needs_attention），直接返回它（不另起）。
 * 对已有部分进度的集（手点已完成若干步），完成性检查会从第一个未完成步接着跑。
 */
export async function startEpisodePipeline(
  episodeId: number,
  executors: PipelineExecutors,
  options: PipelineOptions = {},
): Promise<ReturnType<typeof presentRun>> {
  const [episode] = await db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId))
  if (!episode) throw new Error('集不存在')
  const [active] = await db.select().from(schema.pipelineRuns)
    .where(eq(schema.pipelineRuns.episodeId, episodeId)).orderBy(desc(schema.pipelineRuns.id)).limit(1)
  if (active && ['running', 'paused', 'awaiting_asset_approval', 'awaiting_final_review', 'needs_attention'].includes(active.status)) {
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
  let run = await getRun(runId)
  if (run.status === 'completed') return presentRun(run)
  const cps = parseJson<Checkpoints>(run.checkpoints, {})
  if (run.status === 'awaiting_asset_approval') {
    if (!opts.approve) throw new Error('检查点1（资产定版）需要 approve=true 才能继续')
    cps.asset_approved = true
    run = await patchRun(runId, {
      checkpoints: JSON.stringify(cps), status: 'running', stage: 'storyboards', mode: 'auto', paused: 0, pausedBy: null,
    }, logEntry('asset_approval', 'approved', `由 ${opts.by || 'user'} 批准资产定版，交回自动驾驶`))
  } else if (run.status === 'awaiting_final_review') {
    if (!opts.approve) throw new Error('检查点2（成片终审）需要 approve=true 才能完成')
    cps.final_approved = true
    run = await patchRun(runId, {
      checkpoints: JSON.stringify(cps), status: 'running', stage: 'summary', mode: 'auto', paused: 0, pausedBy: null,
    }, logEntry('final_review', 'approved', `由 ${opts.by || 'user'} 批准成片终审`))
    const done = await patchRun(runId, { stage: 'completed', status: 'completed' },
      logEntry('completed', 'done', '全流程完成'))
    return presentRun(done)
  } else if (run.status === 'paused' || run.paused === 1) {
    run = await patchRun(runId, { paused: 0, pausedBy: null, status: 'running', mode: 'auto' },
      logEntry(run.stage, 'resume', `由 ${opts.by || 'user'} 交回自动驾驶；恢复时重读状态，已完成步跳过`))
  } else if (run.status === 'needs_attention') {
    // 从 qc 步重入：完成性检查会放行已过审镜，驳回镜重新进入自动重抽（计数保留）
    run = await patchRun(runId, { status: 'running', stage: 'qc', error: null, mode: 'auto' },
      logEntry('qc', 'resume', 'needs_attention 后人工处理完毕，交回自动驾驶重入质检/重抽'))
  } else if (run.status === 'failed') {
    run = await patchRun(runId, { status: 'running', error: null, mode: 'auto' },
      logEntry(run.stage, 'resume', '失败后交回自动驾驶，从当前步重入（已完成步跳过）'))
  }
  const driven = await driveLoop(run.id, executors)
  return presentRun(driven)
}
