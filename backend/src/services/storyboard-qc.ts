/**
 * 阶段 4 · 分镜质检 —— 生成任务成功回写后跑确定性自动质检，结果落 storyboards.qc_*：
 *  1. 视频文件存在（video_url/composed_video_url 指向的本地文件在盘上）；
 *  2. 实际时长落在分镜预期区间（预期 duration 的 [0.5×, 2×]，预期为空/0 时只要求 >0）；
 *  3. 分辨率达标（长边 ≥ 本集分辨率档位下限：480p→854 / 720p→1280 / 1080p·2K→1920）；
 *  4. 有台词的镜：逐句音频已合成（storyboard_lines 全部 done 且有音频资产）。
 * 任一不过 → rejected + 逐项原因；全过 → passed。qc_source=auto。
 * 时序口径：本检查会在视频落盘瞬间被触发（generation 回写钩子），而流水线步序是
 * video → tts → qc——彼时 TTS 尚未运行、台词行尚未建（行由 episode-tts 合成时才建）。
 * 「有台词但台词行 0 行」是未行而非失败：第 4 项记 deferred、不产生 rejected 终判，
 * 整体落 pending，待 TTS 完成后由 pipeline qc 步（只复检 pending）或重抽循环内复检定判。
 * 台词行已存在但未全部 done 才是真失败，照常 rejected。
 * 人工质检（两个审美检查点）走 setManualStoryboardQc，qc_source=manual。
 * probe 可注入（干跑用假探针读 sidecar；生产默认 ffmpeg-merge 的 probeClipStream）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { and, desc, eq, lt } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { now } from '../utils/response.js'
import { DATA_ROOT, STORAGE_ROOT } from '../utils/paths.js'
import { probeClipStream } from './ffmpeg-merge.js'
import { extractDialogueFromDescription } from './subtitle.js'

export interface ClipProbeResult { durationSec: number; width: number; height: number }
export type ClipProbe = (absPath: string, fallbackDuration: number) => Promise<ClipProbeResult>

export interface ConsistencyReport {
  faceScore: number
  sceneScore: number
  costumePropScore: number
  stateBreaks?: string[]
}

export type ConsistencyChecker = (ctx: {
  storyboardId: number
  episodeId: number
  dramaId: number | null
  videoAbsPath: string
  anchorPaths: string[]
  previousShotVideoPath: string | null
  style: string | null
}) => Promise<ConsistencyReport>

export interface AutoQcOptions {
  consistencyChecker?: ConsistencyChecker
}

export function consistencyThresholdForStyle(style?: string | null) {
  const isRealistic = /(写实|真人|photoreal|realistic|cinematic)/i.test(String(style || ''))
  return isRealistic
    ? { face: 0.85, scene: 0.80, costumeProp: 0.80 }
    : { face: 0.75, scene: 0.75, costumeProp: 0.70 }
}

const defaultProbe: ClipProbe = async (absPath, fallback) => {
  const p = await probeClipStream(absPath, fallback)
  return { durationSec: p.durationSec, width: p.width, height: p.height }
}

export function resolveClipAbsPath(relativePath: string): string {
  if (path.isAbsolute(relativePath)) return relativePath
  if (relativePath.startsWith('static/')) return path.join(DATA_ROOT, relativePath)
  return path.join(STORAGE_ROOT, relativePath)
}

const MIN_LONG_EDGE: Record<string, number> = { '480p': 854, '720p': 1280, '1080p': 1920, '2k': 1920 }

export interface QcOutcome {
  storyboard_id: number
  /** pending = 存在 deferred 项（前置数据未到、不可终判），待前置完成后复检 */
  qc_status: 'passed' | 'rejected' | 'pending'
  qc_reason: string
  checks: { key: string; passed: boolean; detail: string; deferred?: boolean }[]
}

export async function runAutoStoryboardQc(storyboardId: number, probe: ClipProbe = defaultProbe, options: AutoQcOptions = {}): Promise<QcOutcome> {
  const [sb] = await db.select().from(schema.storyboards).where(eq(schema.storyboards.id, storyboardId))
  if (!sb) throw new Error('分镜不存在')
  const [episode] = await db.select().from(schema.episodes).where(eq(schema.episodes.id, sb.episodeId))
  const checks: QcOutcome['checks'] = []

  const videoRel = sb.videoUrl || sb.composedVideoUrl
  let probeResult: ClipProbeResult | null = null
  if (!videoRel) {
    checks.push({ key: 'video_file_exists', passed: false, detail: '分镜尚无视频（video_url 为空）' })
  } else {
    const abs = resolveClipAbsPath(videoRel)
    const exists = fs.existsSync(abs)
    checks.push({ key: 'video_file_exists', passed: exists, detail: exists ? `视频文件存在：${videoRel}` : `视频文件不存在：${videoRel}` })
    if (exists) probeResult = await probe(abs, sb.duration || 5)
  }

  if (probeResult) {
    const expected = sb.duration || 0
    const dur = probeResult.durationSec
    const durOk = expected > 0 ? (dur >= expected * 0.5 && dur <= expected * 2) : dur > 0
    checks.push({
      key: 'duration_in_range', passed: durOk,
      detail: expected > 0
        ? `实际时长 ${dur}s，预期 ${expected}s，允许区间 [${expected * 0.5}, ${expected * 2}]`
        : `实际时长 ${dur}s（无预期时长，仅要求 >0）`,
    })
    const tier = String(episode?.resolution || '720p').toLowerCase()
    const minEdge = MIN_LONG_EDGE[tier] ?? 1280
    const longEdge = Math.max(probeResult.width, probeResult.height)
    checks.push({
      key: 'resolution_ok', passed: longEdge >= minEdge,
      detail: `实际 ${probeResult.width}x${probeResult.height}（长边 ${longEdge}），${tier} 档下限 ${minEdge}`,
    })
    // 第 7 单：真竖屏/画幅方向强一致校验，禁止横版充竖屏
    const [dramaRow] = episode?.dramaId
      ? await db.select({ aspectRatio: schema.dramas.aspectRatio }).from(schema.dramas).where(eq(schema.dramas.id, episode.dramaId))
      : [null]
    const ar = String(dramaRow?.aspectRatio || '').trim()
    const expectsPortrait = ar === '9:16' || ar === '3:4' || ar === '2:3'
    const expectsLandscape = ar === '16:9' || ar === '4:3' || ar === '21:9'
    if (expectsPortrait && probeResult.width > probeResult.height) {
      checks.push({
        key: 'aspect_ratio_match', passed: false,
        detail: `剧目画幅为竖屏 ${ar}，实测视频为横屏 ${probeResult.width}x${probeResult.height}，禁止横版嵌黑边凑竖屏`,
      })
    } else if (expectsLandscape && probeResult.height > probeResult.width) {
      checks.push({
        key: 'aspect_ratio_match', passed: false,
        detail: `剧目画幅为横屏 ${ar}，实测视频为竖屏 ${probeResult.width}x${probeResult.height}，方向不符`,
      })
    } else if (ar) {
      checks.push({
        key: 'aspect_ratio_match', passed: true,
        detail: `画幅方向匹配剧目设定 ${ar}（实测 ${probeResult.width}x${probeResult.height}）`,
      })
    }
  } else {
    checks.push({ key: 'duration_in_range', passed: false, detail: '无视频文件，时长不可测' })
    checks.push({ key: 'resolution_ok', passed: false, detail: '无视频文件，分辨率不可测' })
  }

  const dialogue = extractDialogueFromDescription(sb.description)
  if (!dialogue.length) {
    checks.push({ key: 'dialogue_audio_done', passed: true, detail: '本镜无台词，跳过逐句音频检查' })
  } else {
    const lines = await db.select().from(schema.storyboardLines)
      .where(eq(schema.storyboardLines.storyboardId, sb.id))
    if (!lines.length) {
      // 台词行由 TTS 合成时才建：0 行 = TTS 未行（视频落盘即质检时必然如此），不可终判。
      checks.push({
        key: 'dialogue_audio_done', passed: false, deferred: true,
        detail: `台词 ${dialogue.length} 句，台词行尚未生成（TTS 未行），本项待配音完成后复检`,
      })
    } else {
      const done = lines.filter(l => l.status === 'done' && l.audioAssetId)
      const ok = lines.length >= dialogue.length && done.length === lines.length
      checks.push({
        key: 'dialogue_audio_done', passed: ok,
        detail: `台词 ${dialogue.length} 句，台词行 ${lines.length} 行，已合成 ${done.length} 行`,
      })
      // 第 4 单：严禁 dryrun 静音占位配音假过质检
      const dryrunLines = lines.filter(l => String(l.voiceProvider || '').toLowerCase() === 'dryrun')
      checks.push({
        key: 'dialogue_provider_not_dryrun',
        passed: dryrunLines.length === 0,
        detail: dryrunLines.length === 0
          ? '台词配音 provider 均非 dryrun'
          : `检测到 ${dryrunLines.length} 句 dryrun 静音占位配音（voice_provider=dryrun），禁止假过质检`,
      })
    }
  }

  // 第 4 单：跨镜一致性核验（换脸/换景/服装道具状态断裂 + 同场景钉版漂移）
  const [prevSb] = await db.select().from(schema.storyboards)
    .where(and(
      eq(schema.storyboards.episodeId, sb.episodeId),
      lt(schema.storyboards.storyboardNumber, sb.storyboardNumber),
    ))
    .orderBy(desc(schema.storyboards.storyboardNumber))
    .limit(1)

  const curPins = await db.select().from(schema.storyboardAssetPins)
    .where(eq(schema.storyboardAssetPins.storyboardId, sb.id))
  const driftIssues: string[] = []
  if (prevSb && sb.sceneId && prevSb.sceneId === sb.sceneId && curPins.length) {
    const prevPins = await db.select().from(schema.storyboardAssetPins)
      .where(eq(schema.storyboardAssetPins.storyboardId, prevSb.id))
    for (const cp of curPins) {
      const match = prevPins.find(pp => pp.ownerType === cp.ownerType && pp.ownerId === cp.ownerId && pp.slot === cp.slot)
      if (match && match.assetVersionId !== cp.assetVersionId) {
        driftIssues.push(`同场景相邻镜（镜${prevSb.storyboardNumber}→镜${sb.storyboardNumber}）${cp.ownerType}#${cp.ownerId} 钉版漂移（v#${match.assetVersionId}→v#${cp.assetVersionId}）`)
      }
    }
  }
  if (driftIssues.length) {
    checks.push({
      key: 'cross_shot_consistency',
      passed: false,
      detail: driftIssues.join('；'),
    })
  } else if (options.consistencyChecker && probeResult && videoRel) {
    const [drama] = episode?.dramaId
      ? await db.select().from(schema.dramas).where(eq(schema.dramas.id, episode.dramaId))
      : [null]
    const anchorPaths: string[] = []
    for (const pin of curPins) {
      const [ver] = await db.select().from(schema.assetVersions).where(eq(schema.assetVersions.id, pin.assetVersionId))
      if (ver?.localPath) anchorPaths.push(ver.localPath)
    }
    const prevVideoRel = prevSb?.videoUrl || prevSb?.composedVideoUrl || null
    const report = await options.consistencyChecker({
      storyboardId: sb.id,
      episodeId: sb.episodeId,
      dramaId: episode?.dramaId ?? null,
      videoAbsPath: resolveClipAbsPath(videoRel),
      anchorPaths,
      previousShotVideoPath: prevVideoRel ? resolveClipAbsPath(prevVideoRel) : null,
      style: drama?.style ?? null,
    })
    const th = consistencyThresholdForStyle(drama?.style)
    const problems: string[] = []
    if (report.faceScore < th.face) problems.push(`人脸一致度 ${report.faceScore.toFixed(2)} < 阈值 ${th.face}（疑似换脸）`)
    if (report.sceneScore < th.scene) problems.push(`场景一致度 ${report.sceneScore.toFixed(2)} < 阈值 ${th.scene}（疑似换景）`)
    if (report.costumePropScore < th.costumeProp) problems.push(`服装道具一致度 ${report.costumePropScore.toFixed(2)} < 阈值 ${th.costumeProp}（状态断裂）`)
    if (report.stateBreaks?.length) problems.push(`状态断裂：${report.stateBreaks.join('、')}`)
    checks.push({
      key: 'cross_shot_consistency',
      passed: problems.length === 0,
      detail: problems.length === 0
        ? `跨镜一致性通过（人脸 ${report.faceScore.toFixed(2)} / 场景 ${report.sceneScore.toFixed(2)} / 服道 ${report.costumePropScore.toFixed(2)}）`
        : problems.join('；'),
    })
  }

  const failures = checks.filter(ch => !ch.passed && !ch.deferred)
  const deferred = checks.filter(ch => ch.deferred)
  const status: QcOutcome['qc_status'] = failures.length ? 'rejected' : deferred.length ? 'pending' : 'passed'
  const reason = failures.length
    ? failures.map(ch => `${ch.key}: ${ch.detail}`).join('；')
    : deferred.length
      ? deferred.map(ch => ch.detail).join('；')
      : checks.map(ch => ch.detail).join('；')
  const ts = now()
  await db.update(schema.storyboards).set({
    qcStatus: status,
    qcReason: reason,
    qcSource: 'auto',
    qcAt: ts,
    updatedAt: ts,
  }).where(eq(schema.storyboards.id, sb.id))
  return { storyboard_id: sb.id, qc_status: status, qc_reason: reason, checks }
}

/** 人工质检（审美检查点）：置 passed/rejected + 原因，qc_source=manual */
export async function setManualStoryboardQc(storyboardId: number, status: 'passed' | 'rejected', reason?: string) {
  const [sb] = await db.select().from(schema.storyboards).where(eq(schema.storyboards.id, storyboardId))
  if (!sb) throw new Error('分镜不存在')
  const ts = now()
  await db.update(schema.storyboards).set({
    qcStatus: status,
    qcReason: reason ?? (status === 'passed' ? '人工质检通过' : '人工质检驳回'),
    qcSource: 'manual',
    qcAt: ts,
    updatedAt: ts,
  }).where(eq(schema.storyboards.id, storyboardId))
  const [fresh] = await db.select().from(schema.storyboards).where(eq(schema.storyboards.id, storyboardId))
  return fresh
}

/** 本集质检汇总（passed/rejected/pending 计数） */
export async function getEpisodeQcSummary(episodeId: number) {
  const sbs = await db.select({
    id: schema.storyboards.id, qcStatus: schema.storyboards.qcStatus, qcReason: schema.storyboards.qcReason,
  }).from(schema.storyboards).where(and(eq(schema.storyboards.episodeId, episodeId)))
  return {
    episode_id: episodeId,
    total: sbs.length,
    passed: sbs.filter(s => s.qcStatus === 'passed').length,
    rejected: sbs.filter(s => s.qcStatus === 'rejected').length,
    pending: sbs.filter(s => s.qcStatus === 'pending').length,
    storyboards: sbs,
  }
}
