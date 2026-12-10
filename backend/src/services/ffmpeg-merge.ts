/**
 * FFmpeg 多镜头拼接 — 支持同规格快速拼接与异构镜头自适应归一化（分辨率/帧率/静音轨补齐 + 可选硬字幕烧录）
 */
import fs from 'fs'
import path from 'path'
import { v4 as uuid } from 'uuid'
import { db, getInsertId, schema } from '../db/index.js'
import { eq } from 'drizzle-orm'
import { now } from '../utils/response.js'
import { logTaskError, logTaskStart, logTaskSuccess } from '../utils/task-logger.js'
import { extractVideoPoster } from '../utils/video-poster.js'
import { ffmpeg, checkFfmpegSuite } from '../utils/ffmpeg.js'
import { DATA_ROOT, STORAGE_ROOT } from '../utils/paths.js'
import { buildEpisodeSubtitleCues, formatAss } from './subtitle.js'
import { collectEpisodeTtsTracks, getEpisodeAlignedCues, type EpisodeTtsTrack } from './episode-tts.js'
import { generateEpisodeSummary } from './episode-summary.js'

function toAbsPath(relativePath: string): string {
  if (path.isAbsolute(relativePath)) return relativePath
  if (relativePath.startsWith('static/')) return path.join(DATA_ROOT, relativePath)
  return path.join(STORAGE_ROOT, relativePath)
}

export interface ClipStreamProbe {
  filePath: string
  width: number
  height: number
  pixFmt: string
  hasAudio: boolean
  durationSec: number
}

export interface MergeOptions {
  storyboardIds?: number[]
  burnSubtitles?: boolean
  /** 第 6 单：全集色调基线滤镜（缺省按剧目风格自动推导） */
  colorBaselineFilter?: string | null
  /** 第 6 单：是否按分镜意图启用转场（缺省 true） */
  enableIntentTransitions?: boolean
}

export interface TransitionSpec {
  fromIndex: number
  toIndex: number
  kind: 'cut' | 'dissolve' | 'fadeblack'
  durationSec: number
}

/** 第 6 单：按剧目风格推导全集统一色调基线滤镜 */
export function resolveEpisodeColorBaselineFilter(style?: string | null, override?: string | null): string {
  if (override !== undefined && override !== null && override.trim()) return override.trim()
  const s = String(style || '')
  if (/(悬疑|犯罪|冷色|暗黑|noir)/i.test(s)) {
    return 'eq=contrast=1.05:saturation=0.94:gamma=0.98,colorbalance=rs=-0.01:gs=0.0:bs=0.02'
  }
  if (/(漫剧|国漫|动画|2d|3d|anime)/i.test(s)) {
    return 'eq=contrast=1.04:saturation=1.06:gamma=1.0'
  }
  return 'eq=contrast=1.03:saturation=1.02:gamma=1.0,colorbalance=rs=0.01:gs=0.0:bs=-0.01'
}

/**
 * 第 6 单：按分镜意图推导相邻镜头转场计划（硬切 / 叠化 / 黑场淡入淡出）。
 * - 显式声明优先（黑屏/淡入淡出 → fadeblack；叠化/溶镜/dissolve → dissolve；硬切/快切 → cut）
 * - 未显式声明时：同场景硬切，跨场景/跨时空默认 0.35s 叠化。
 */
export function resolveTransitionPlan(
  shots: { sceneId?: number | null; location?: string | null; time?: string | null; movement?: string | null; description?: string | null; atmosphere?: string | null }[],
): TransitionSpec[] {
  const plan: TransitionSpec[] = []
  for (let i = 0; i < shots.length - 1; i++) {
    const cur = shots[i]
    const next = shots[i + 1]
    const intentText = `${cur.movement || ''} ${cur.description || ''} ${next.movement || ''} ${next.atmosphere || ''}`
    if (/(黑屏|黑场|淡入淡出|fadeblack)/i.test(intentText)) {
      plan.push({ fromIndex: i, toIndex: i + 1, kind: 'fadeblack', durationSec: 0.45 })
    } else if (/(叠化|溶镜|dissolve|crossfade)/i.test(intentText)) {
      plan.push({ fromIndex: i, toIndex: i + 1, kind: 'dissolve', durationSec: 0.4 })
    } else if (/(硬切|快切|hard\s*cut)/i.test(intentText)) {
      plan.push({ fromIndex: i, toIndex: i + 1, kind: 'cut', durationSec: 0 })
    } else {
      const sameScene = (cur.sceneId != null && next.sceneId != null && cur.sceneId === next.sceneId)
        || (Boolean(cur.location) && cur.location === next.location && cur.time === next.time)
      plan.push(sameScene
        ? { fromIndex: i, toIndex: i + 1, kind: 'cut', durationSec: 0 }
        : { fromIndex: i, toIndex: i + 1, kind: 'dissolve', durationSec: 0.35 })
    }
  }
  return plan
}

/** 第 6 单：构建视频转场滤镜链（全硬切走 concat；含叠化/黑场走 xfade 链并精确累计 offset） */
export function buildVideoTransitionFilterGraph(
  probes: ClipStreamProbe[],
  transitions: TransitionSpec[],
): { filterParts: string[]; outputVideoLabel: string; hasTransitions: boolean } {
  if (probes.length <= 1) {
    return { filterParts: [], outputVideoLabel: probes.length === 1 ? 'v0' : 'vcat', hasTransitions: false }
  }
  const hasTransitions = transitions.some(t => t.kind !== 'cut' && t.durationSec > 0)
  if (!hasTransitions) {
    const inputs = probes.map((_, i) => `[v${i}]`).join('')
    return {
      filterParts: [`${inputs}concat=n=${probes.length}:v=1:a=0[vcat]`],
      outputVideoLabel: 'vcat',
      hasTransitions: false,
    }
  }
  const filterParts: string[] = []
  let prevLabel = 'v0'
  let accDuration = Math.max(0.5, probes[0].durationSec)
  for (let i = 0; i < probes.length - 1; i++) {
    const tr = transitions[i] ?? { fromIndex: i, toIndex: i + 1, kind: 'cut' as const, durationSec: 0 }
    const nextLabel = `v${i + 1}`
    const outLabel = i === probes.length - 2 ? 'vcat' : `vx${i + 1}`
    const nextDur = Math.max(0.5, probes[i + 1].durationSec)
    if (tr.kind === 'cut' || tr.durationSec <= 0) {
      filterParts.push(`[${prevLabel}][${nextLabel}]concat=n=2:v=1:a=0[${outLabel}]`)
      accDuration += nextDur
    } else {
      const dur = Math.min(tr.durationSec, Math.max(0.1, accDuration * 0.4), Math.max(0.1, nextDur * 0.4))
      const offset = Math.max(0, Number((accDuration - dur).toFixed(3)))
      const xfadeKind = tr.kind === 'fadeblack' ? 'fadeblack' : 'fade'
      filterParts.push(`[${prevLabel}][${nextLabel}]xfade=transition=${xfadeKind}:duration=${dur.toFixed(3)}:offset=${offset}[${outLabel}]`)
      accDuration = accDuration + nextDur - dur
    }
    prevLabel = outLabel
  }
  return { filterParts, outputVideoLabel: 'vcat', hasTransitions: true }
}

export function probeClipStream(filePath: string, fallbackDuration = 5): Promise<ClipStreamProbe> {
  return new Promise((resolve) => {
    ffmpeg.ffprobe(filePath, (err, metadata) => {
      if (err || !metadata) {
        resolve({
          filePath,
          width: 1280,
          height: 720,
          pixFmt: 'yuv420p',
          hasAudio: true,
          durationSec: Math.max(0.5, fallbackDuration),
        })
        return
      }
      const streams = Array.isArray(metadata.streams) ? metadata.streams : []
      const vStream = streams.find(s => s.codec_type === 'video')
      const aStream = streams.find(s => s.codec_type === 'audio')
      const rawDur = Number(metadata.format?.duration || vStream?.duration || fallbackDuration || 5)
      resolve({
        filePath,
        width: Number(vStream?.width) || 1280,
        height: Number(vStream?.height) || 720,
        pixFmt: String(vStream?.pix_fmt || 'yuv420p'),
        hasAudio: Boolean(aStream),
        durationSec: Number.isFinite(rawDur) && rawDur > 0 ? rawDur : Math.max(0.5, fallbackDuration),
      })
    })
  })
}

/** 判定是否需要走 filter_complex 规格归一化管线 */
export const LOUDNORM_FILTER = 'loudnorm=I=-16:TP=-1.5:LRA=11'

export interface AudioMixPlan {
  audioInputPaths: string[]
  filterParts: string[]
  outputAudioLabel: string
  strippedNativeAudio: boolean
}

/**
 * 第 5 单：纯函数构建音轨滤镜图。
 * - 有 TTS 音轨（或 stripNativeAudio=true）时：完全剥离视频原生人声音轨，
 *   以总时长静音底床 + 逐句 TTS 音轨按时间轴 adelay 混音，并做 EBU R128 响度归一。
 * - 无 TTS 音轨时：沿用已拼接视频音轨并做响度归一。
 */
export function buildAudioMixFilterGraph(
  probes: ClipStreamProbe[],
  ttsTracks: EpisodeTtsTrack[],
  videoInputCount: number,
  options: { stripNativeAudio?: boolean; loudnessNormalize?: boolean } = {},
): AudioMixPlan {
  const loudness = options.loudnessNormalize !== false
  const totalDur = Math.max(0.5, probes.reduce((sum, p) => sum + Math.max(0.5, p.durationSec), 0))
  const stripNative = options.stripNativeAudio ?? ttsTracks.length > 0

  if (ttsTracks.length > 0) {
    const filterParts: string[] = []
    const mixLabels: string[] = ['[abed]']
    filterParts.push(`anullsrc=channel_layout=stereo:sample_rate=48000,atrim=0:${totalDur.toFixed(3)},asetpts=PTS-STARTPTS[abed]`)
    const audioInputPaths: string[] = []
    ttsTracks.forEach((tr, i) => {
      const inIdx = videoInputCount + i
      audioInputPaths.push(toAbsPath(tr.audioPath))
      const delayMs = Math.max(0, Math.round(tr.startSec * 1000))
      filterParts.push(
        `[${inIdx}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,adelay=${delayMs}|${delayMs},asetpts=PTS-STARTPTS[tts${i}]`,
      )
      mixLabels.push(`[tts${i}]`)
    })
    filterParts.push(`${mixLabels.join('')}amix=inputs=${mixLabels.length}:duration=first:normalize=0[amix_raw]`)
    if (loudness) {
      filterParts.push(`[amix_raw]${LOUDNORM_FILTER}[outa]`)
      return { audioInputPaths, filterParts, outputAudioLabel: 'outa', strippedNativeAudio: true }
    }
    return { audioInputPaths, filterParts, outputAudioLabel: 'amix_raw', strippedNativeAudio: true }
  }

  if (stripNative) {
    const filterParts = [`anullsrc=channel_layout=stereo:sample_rate=48000,atrim=0:${totalDur.toFixed(3)},asetpts=PTS-STARTPTS[outa]`]
    return { audioInputPaths: [], filterParts, outputAudioLabel: 'outa', strippedNativeAudio: true }
  }

  const filterParts = loudness ? [`[acat]${LOUDNORM_FILTER}[outa]`] : []
  return { audioInputPaths: [], filterParts, outputAudioLabel: loudness ? 'outa' : 'acat', strippedNativeAudio: false }
}

export function needsNormalizedFilterGraph(probes: ClipStreamProbe[], burnSubtitles = false, hasTtsTracks = false): boolean {
  if (burnSubtitles || hasTtsTracks) return true
  if (probes.length === 0) return false
  const first = probes[0]
  return probes.some(p =>
    !p.hasAudio ||
    p.width !== first.width ||
    p.height !== first.height ||
    p.pixFmt !== first.pixFmt,
  )
}

/** 根据剧目画幅与单集分辨率档位推导目标画布尺寸（保证偶数像素） */
/**
 * 第 7 单：真竖屏生产硬守卫——禁止把横屏镜头嵌黑边塞进竖屏成片（亦禁止竖屏错塞横屏剧）。
 */
export function assertNoLetterboxMismatch(aspectRatio: string | null | undefined, probes: ClipStreamProbe[]): void {
  const ar = String(aspectRatio || '').trim()
  const expectsPortrait = ar === '9:16' || ar === '3:4' || ar === '2:3'
  const expectsLandscape = ar === '16:9' || ar === '4:3' || ar === '21:9'
  for (let i = 0; i < probes.length; i++) {
    const p = probes[i]
    if (expectsPortrait && p.width > p.height) {
      throw new Error(`禁止横版嵌黑边凑竖屏：剧目画幅为 ${ar}，但第 ${i + 1} 镜实测为横屏 ${p.width}x${p.height}，请按原生竖屏重生成`)
    }
    if (expectsLandscape && p.height > p.width) {
      throw new Error(`画幅方向冲突：剧目画幅为 ${ar}，但第 ${i + 1} 镜实测为竖屏 ${p.width}x${p.height}，请按原生横屏重生成`)
    }
  }
}

export function resolveTargetCanvas(aspectRatio?: string | null, resolution?: string | null, firstProbe?: ClipStreamProbe): { width: number; height: number } {
  const isPortrait = aspectRatio === '9:16' || (!aspectRatio && firstProbe && firstProbe.height > firstProbe.width)
  const tier = String(resolution || '720p').toLowerCase()
  const longEdge = tier === '1080p' || tier === '2k' ? 1920 : tier === '480p' ? 854 : 1280
  const shortEdge = tier === '1080p' || tier === '2k' ? 1080 : tier === '480p' ? 480 : 720
  return isPortrait
    ? { width: shortEdge, height: longEdge }
    : { width: longEdge, height: shortEdge }
}

/** 转义 FFmpeg filter 参数中的 ASS 文件路径（兼容 macOS/Linux/Windows 盘符冒号与反斜杠） */
function escapeFilterPath(p: string): string {
  return p
    .replace(/\\/g, '/')
    .replace(/:/g, '\\:')
    .replace(/'/g, "'\\\\\\''")
}

/**
 * 拼接一集的镜头视频。
 * 兼容原有第三个参数传入 `number[]`，也支持传入 `MergeOptions`。
 */
export interface MergeSkippedClip {
  storyboard_id: number
  storyboard_number: number
  qc_status: string
  reason: string
}

export interface MergeResult {
  mergeId: number
  /** 阶段 4：未过质检（qc_status != passed）被排除在拼接之外的镜，显名返回不静默混入 */
  skipped: MergeSkippedClip[]
}

export async function mergeEpisodeVideos(
  episodeId: number,
  dramaId: number,
  optionsOrIds?: number[] | MergeOptions,
): Promise<MergeResult> {
  const opts: MergeOptions = Array.isArray(optionsOrIds)
    ? { storyboardIds: optionsOrIds }
    : (optionsOrIds || {})
  const { storyboardIds, burnSubtitles = false, colorBaselineFilter = null, enableIntentTransitions = true } = opts

  const [drama] = await db.select().from(schema.dramas).where(eq(schema.dramas.id, dramaId))
  const [episode] = await db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId))

  let storyboards = await db.select().from(schema.storyboards)
    .where(eq(schema.storyboards.episodeId, episodeId))
    .orderBy(schema.storyboards.storyboardNumber)

  if (storyboardIds?.length) {
    const allow = new Set(storyboardIds.map(Number))
    storyboards = storyboards.filter(sb => allow.has(sb.id))
  }

  // 阶段 4 · 质检门：只拼接 qc_status=passed 的镜；有视频但未过审的镜列入 skipped 显名返回，
  // 尚未生成视频的镜维持原口径（不在候选内、不入 skipped）。
  const withVideo = storyboards
    .map(sb => ({ sb, url: sb.videoUrl || sb.composedVideoUrl }))
    .filter(c => Boolean(c.url)) as { sb: typeof storyboards[number]; url: string }[]
  const skipped: MergeSkippedClip[] = withVideo
    .filter(c => c.sb.qcStatus !== 'passed')
    .map(c => ({
      storyboard_id: c.sb.id,
      storyboard_number: c.sb.storyboardNumber,
      qc_status: c.sb.qcStatus,
      reason: c.sb.qcReason || `质检状态为 ${c.sb.qcStatus}，未过审不参与拼接`,
    }))
  const clips = withVideo.filter(c => c.sb.qcStatus === 'passed')

  if (clips.length === 0) {
    throw new Error(skipped.length
      ? `没有已过审（qc_status=passed）的镜头可拼接；被跳过 ${skipped.length} 镜：${skipped.map(s => `S${s.storyboard_number}(${s.qc_status})`).join('、')}`
      : '所选镜头还没有可拼接的视频')
  }

  const suite = await checkFfmpegSuite()
  if (!suite.ffmpeg || !suite.ffprobe) {
    throw new Error('本机 ffmpeg 不可用，无法拼接视频（常见于 node_modules 跨平台拷贝或 ffmpeg-static 下载损坏）。请删除 node_modules 后在本机重新 npm install，或设置 FFMPEG_BIN 指向有效的 ffmpeg 可执行文件后重启服务')
  }

  const missing = clips.filter(c => !fs.existsSync(toAbsPath(c.url)))
  if (missing.length > 0) {
    const nums = missing.map(c => `S${c.sb.storyboardNumber}`).join('、')
    throw new Error(`镜头 ${nums} 的视频文件已丢失（本地文件不存在），请重新生成这些镜头的视频，或在拼接时取消勾选`)
  }

  const videos = clips.map(c => c.url)

  logTaskStart('MergeTask', 'episode-merge', { episodeId, dramaId, clips: videos.length, burnSubtitles })

  const ts = now()
  const res = await db.insert(schema.videoMerges).values({
    episodeId,
    dramaId,
    title: `Episode ${episodeId} Merge${burnSubtitles ? ' (Subtitled)' : ''}`,
    provider: 'ffmpeg',
    model: burnSubtitles ? 'ffmpeg-normalized-subtitled' : 'ffmpeg-concat-h264-aac',
    status: 'processing',
    scenes: JSON.stringify(videos),
    createdAt: ts,
  })
  const mergeId = getInsertId(res)

  doMerge(mergeId, episodeId, clips, {
    aspectRatio: drama?.aspectRatio,
    resolution: episode?.resolution,
    style: drama?.style,
    colorBaselineFilter,
    enableIntentTransitions,
    burnSubtitles,
    title: `${drama?.title || 'Drama'} EP${episode?.episodeNumber || episodeId}`,
  }).catch(async err => {
    logTaskError('MergeTask', 'episode-merge', { mergeId, episodeId, error: err.message })
    console.error(`[Merge] Failed:`, err)
    await db.update(schema.videoMerges)
      .set({ status: 'failed', errorMsg: err.message })
      .where(eq(schema.videoMerges.id, mergeId))
  })

  return { mergeId, skipped }
}

async function doMerge(
  mergeId: number,
  episodeId: number,
  clips: { sb: typeof schema.storyboards.$inferSelect; url: string }[],
  meta: { aspectRatio?: string | null; resolution?: string | null; style?: string | null; colorBaselineFilter?: string | null; enableIntentTransitions?: boolean; burnSubtitles: boolean; title: string },
) {
  const tempDir = path.join(STORAGE_ROOT, 'temp')
  const outputDir = path.join(STORAGE_ROOT, 'merged')
  fs.mkdirSync(tempDir, { recursive: true })
  fs.mkdirSync(outputDir, { recursive: true })

  const outputFilename = `${uuid()}.mp4`
  const outputPath = path.join(outputDir, outputFilename)
  const tempFilesToClean: string[] = []

  try {
    const probes = await Promise.all(
      clips.map(c => probeClipStream(toAbsPath(c.url), c.sb.duration || 5)),
    )
    assertNoLetterboxMismatch(meta.aspectRatio, probes)
    const ttsTracks = (await collectEpisodeTtsTracks(
      episodeId,
      clips.map((c, i) => ({ storyboardId: c.sb.id, durationSec: probes[i].durationSec })),
    ).catch(() => [])).filter(tr => fs.existsSync(toAbsPath(tr.audioPath)))
    const transitions = meta.enableIntentTransitions !== false
      ? resolveTransitionPlan(clips.map(c => c.sb))
      : []
    const colorBaseline = resolveEpisodeColorBaselineFilter(meta.style, meta.colorBaselineFilter)
    const hasTransitions = transitions.some(t => t.kind !== 'cut' && t.durationSec > 0)
    const useNormalized = needsNormalizedFilterGraph(probes, meta.burnSubtitles, ttsTracks.length > 0 || hasTransitions || Boolean(colorBaseline))

    if (!useNormalized) {
      // 快速通道：全片段同分辨率、同像素格式且均有音轨
      const listPath = path.join(tempDir, `${uuid()}.txt`)
      tempFilesToClean.push(listPath)
      const listContent = clips.map(c => `file '${toAbsPath(c.url)}'`).join('\n')
      fs.writeFileSync(listPath, listContent, 'utf-8')

      await new Promise<void>((resolve, reject) => {
        ffmpeg()
          .input(listPath)
          .inputOptions(['-f', 'concat', '-safe', '0'])
          .outputOptions([
            '-fflags', '+genpts',
            '-c:v', 'libx264',
            '-preset', 'medium',
            '-crf', '23',
            '-c:a', 'aac',
            '-ar', '48000',
            '-b:a', '192k',
            '-movflags', '+faststart',
          ])
          .output(outputPath)
          .on('end', () => resolve())
          .on('error', (err) => reject(err))
          .run()
      })
    } else {
      // 归一化通道：统一缩放补黑边、统一帧率与像素格式、自动为无声片段补齐静音轨、可选烧录 ASS 字幕
      const canvas = resolveTargetCanvas(meta.aspectRatio, meta.resolution, probes[0])
      const filterParts: string[] = []
      const concatInputs: string[] = []

      probes.forEach((p, idx) => {
        const gradeSuffix = colorBaseline ? `,${colorBaseline}` : ''
        filterParts.push(
          `[${idx}:v]scale=${canvas.width}:${canvas.height}:force_original_aspect_ratio=increase,` +
          `crop=${canvas.width}:${canvas.height},setsar=1,fps=30,format=yuv420p${gradeSuffix}[v${idx}]`,
        )
        if (ttsTracks.length === 0) {
          if (p.hasAudio) {
            filterParts.push(
              `[${idx}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,asetpts=PTS-STARTPTS[a${idx}]`,
            )
          } else {
            const dur = Math.max(0.5, p.durationSec).toFixed(3)
            filterParts.push(
              `anullsrc=channel_layout=stereo:sample_rate=48000,atrim=0:${dur},asetpts=PTS-STARTPTS[a${idx}]`,
            )
          }
          concatInputs.push(`[v${idx}][a${idx}]`)
        } else {
          concatInputs.push(`[v${idx}]`)
        }
      })

      let finalVideoLabel = 'vcat'
      if (hasTransitions) {
        const vGraph = buildVideoTransitionFilterGraph(probes, transitions)
        filterParts.push(...vGraph.filterParts)
        finalVideoLabel = vGraph.outputVideoLabel
        if (ttsTracks.length === 0) {
          const aConcatInputs = probes.map((_, i) => `[a${i}]`).join('')
          filterParts.push(`${aConcatInputs}concat=n=${probes.length}:v=0:a=1[acat]`)
        }
      } else if (ttsTracks.length > 0) {
        filterParts.push(`${concatInputs.join('')}concat=n=${probes.length}:v=1:a=0[vcat]`)
      } else {
        filterParts.push(`${concatInputs.join('')}concat=n=${probes.length}:v=1:a=1[vcat][acat]`)
      }
      const audioPlan = buildAudioMixFilterGraph(probes, ttsTracks, probes.length, {
        stripNativeAudio: ttsTracks.length > 0,
        loudnessNormalize: true,
      })
      filterParts.push(...audioPlan.filterParts)
      const finalAudioLabel = audioPlan.outputAudioLabel

      if (meta.burnSubtitles) {
        // 阶段 3：本集已有逐句 TTS 音频时优先按句对齐时间轴（逐句时长累加）；
        // 未合成齐则回退旧口径（按字数比例切分镜时长）
        const cues = (await getEpisodeAlignedCues(episodeId).catch(() => null)) ?? buildEpisodeSubtitleCues(
          clips.map((c, idx) => ({
            storyboardNumber: c.sb.storyboardNumber,
            description: c.sb.description,
            durationSec: probes[idx].durationSec,
          })),
        )
        if (cues.length > 0) {
          const assPath = path.join(tempDir, `${uuid()}.ass`)
          tempFilesToClean.push(assPath)
          fs.writeFileSync(assPath, formatAss(cues, { width: canvas.width, height: canvas.height, title: meta.title }), 'utf-8')
          filterParts.push(`[vcat]ass='${escapeFilterPath(assPath)}'[vsub]`)
          finalVideoLabel = 'vsub'
        }
      }

      await new Promise<void>((resolve, reject) => {
        let cmd = ffmpeg()
        for (const p of probes) {
          cmd = cmd.input(p.filePath)
        }
        for (const audioAbs of audioPlan.audioInputPaths) {
          cmd = cmd.input(audioAbs)
        }
        cmd
          .complexFilter(filterParts.join(';'))
          .outputOptions([
            '-map', `[${finalVideoLabel}]`,
            '-map', `[${finalAudioLabel}]`, 
            '-c:v', 'libx264',
            '-preset', 'medium',
            '-crf', '23',
            '-c:a', 'aac',
            '-ar', '48000',
            '-b:a', '192k',
            '-movflags', '+faststart',
          ])
          .output(outputPath)
          .on('end', () => resolve())
          .on('error', (err) => reject(err))
          .run()
      })
    }
  } finally {
    for (const f of tempFilesToClean) {
      try { if (fs.existsSync(f)) fs.unlinkSync(f) } catch {}
    }
  }

  const duration = await getVideoDuration(outputPath)
  const mergedRelative = `static/merged/${outputFilename}`

  await extractVideoPoster(mergedRelative)

  await db.update(schema.videoMerges)
    .set({ status: 'completed', mergedUrl: mergedRelative, duration, completedAt: now() })
    .where(eq(schema.videoMerges.id, mergeId))

  await db.update(schema.episodes)
    .set({ videoUrl: mergedRelative, updatedAt: now() })
    .where(eq(schema.episodes.id, episodeId))

  // 阶段 2：成片完成自动摘要回写（异步执行；摘要失败只记日志，绝不影响拼接结果）
  void generateEpisodeSummary(episodeId).catch(err => {
    logTaskError('Summary', 'episode-summary-hook', { episodeId, error: err?.message })
  })

  logTaskSuccess('MergeTask', 'episode-merge', { mergeId, episodeId, output: mergedRelative, duration, clips: clips.length })
}

function getVideoDuration(filePath: string): Promise<number> {
  return new Promise((resolve) => {
    ffmpeg.ffprobe(filePath, (err, metadata) => {
      if (err) { resolve(0); return }
      resolve(Math.round(metadata.format.duration || 0))
    })
  })
}
