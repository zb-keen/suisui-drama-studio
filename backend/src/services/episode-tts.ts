/**
 * 阶段 3 · 配音体系层 —— 台词逐句合成编排器（服务层，无 UI 依赖，可被 API/CLI 无头驱动）
 *
 * 流程：按集取分镜（按 storyboard_number 序）→ 用现有台词解析口径
 * （subtitle.ts 的 extractDialogueFromDescription）逐镜提取逐句台词与说话角色 →
 * 说话角色按名匹配本剧角色、取其声音档案绑定（无档案时用默认 provider + 占位 voice_id）→
 * 逐句调用 TTS 适配器 → 音频落 assets 表（type=audio/category=tts_line）并挂到分镜，
 * 台词行落 storyboard_lines（含时长与 voice 快照）。
 *
 * 幂等：每句的 idempotency_key = sha256(文本 | provider | voice_id | 参数 JSON)；
 * 同句未改动（同分镜同句序同键且已有音频资产）重复合成直接复用，不新增资产。
 *
 * 字幕对齐：getEpisodeAlignedCues 基于逐句时长走 subtitle.ts 的 buildAlignedSubtitleCues，
 * 供拼接链路优先使用；本集尚无逐句音频时返回 null，调用方回退旧比例切分路径。
 */
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { and, asc, eq } from 'drizzle-orm'
import { db, getInsertId, schema } from '../db/index.js'
import { now } from '../utils/response.js'
import { getAbsolutePath } from '../utils/storage.js'
import { getTTSAdapter } from './adapters/registry.js'
import { getCharacterVoice } from './character-voices.js'
import { recordTtsCost } from './cost-ledger.js'
import { buildAlignedSubtitleCues, extractDialogueFromDescription, type SubtitleCue } from './subtitle.js'

export const DEFAULT_TTS_PROVIDER = 'dryrun'

function idempotencyKey(text: string, provider: string, voiceId: string, paramsJson: string): string {
  return createHash('sha256').update(`${text}|${provider}|${voiceId}|${paramsJson}`).digest('hex')
}

export interface EpisodeLineView {
  id: number
  storyboard_id: number
  episode_id: number
  line_index: number
  speaker: string | null
  character_id: number | null
  text: string
  voice_provider: string | null
  voice_id: string | null
  voice_params: Record<string, unknown> | null
  audio_asset_id: number | null
  duration_sec: number | null
  status: string
}

type LineRow = typeof schema.storyboardLines.$inferSelect

/**
 * 说话人 → 本剧角色消歧：先精确按名匹配；未命中时按角色名前缀匹配
 * （分镜描述的 @提及与动作粘连，如 speaker=「陈恺靠向椅背」→ 陈恺），取最长命中。
 * 供逐句合成按名取声音档案——消歧失败才会落 unassigned/dryrun 兜底。
 */
export function resolveSpeakerCharacter<T extends { name: string }>(
  speaker: string | null | undefined,
  characters: T[],
): T | null {
  if (!speaker) return null
  const exact = characters.find(ch => ch.name === speaker)
  if (exact) return exact
  const prefixed = characters
    .filter(ch => ch.name.length >= 2 && speaker.startsWith(ch.name))
    .sort((a, b) => b.name.length - a.name.length)
  return prefixed[0] ?? null
}

function toLineView(row: LineRow): EpisodeLineView {
  let params: Record<string, unknown> | null = null
  if (row.voiceParams) { try { params = JSON.parse(row.voiceParams) } catch { params = null } }
  return {
    id: row.id,
    storyboard_id: row.storyboardId,
    episode_id: row.episodeId,
    line_index: row.lineIndex,
    speaker: row.speaker,
    character_id: row.characterId,
    text: row.text,
    voice_provider: row.voiceProvider,
    voice_id: row.voiceId,
    voice_params: params,
    audio_asset_id: row.audioAssetId,
    duration_sec: row.durationSec,
    status: row.status,
  }
}

/** 本集全部台词行（按分镜序 + 句序） */
export async function listEpisodeLines(episodeId: number): Promise<EpisodeLineView[]> {
  const sbs = await db.select().from(schema.storyboards)
    .where(eq(schema.storyboards.episodeId, episodeId))
    .orderBy(asc(schema.storyboards.storyboardNumber))
  const order = new Map(sbs.map((sb, i) => [sb.id, i]))
  const rows = await db.select().from(schema.storyboardLines)
    .where(eq(schema.storyboardLines.episodeId, episodeId))
    .orderBy(asc(schema.storyboardLines.storyboardId), asc(schema.storyboardLines.lineIndex))
  return rows
    .sort((a, b) => (order.get(a.storyboardId) ?? 0) - (order.get(b.storyboardId) ?? 0) || a.lineIndex - b.lineIndex)
    .map(toLineView)
}

export interface SynthesizeEpisodeSummary {
  episode_id: number
  provider: string
  storyboards: number
  lines_total: number
  synthesized: number
  reused: number
  failed: number
  lines: EpisodeLineView[]
}

/**
 * 按集批量合成：逐镜逐句调用 TTS 适配器生成音频资产。
 * @param episodeId 集 id
 * @param providerOverride 角色无声音档案时的默认 provider（默认 dryrun）
 */
export async function synthesizeEpisodeAudio(episodeId: number, providerOverride?: string): Promise<SynthesizeEpisodeSummary> {
  const [episode] = await db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId))
  if (!episode) throw new Error('集不存在')
  const sbs = (await db.select().from(schema.storyboards)
    .where(eq(schema.storyboards.episodeId, episodeId))
    .orderBy(asc(schema.storyboards.storyboardNumber)))
    .filter(sb => !sb.deletedAt)
  const characters = (await db.select().from(schema.characters)
    .where(eq(schema.characters.dramaId, episode.dramaId)))
    .filter(ch => !ch.deletedAt)

  const summary: SynthesizeEpisodeSummary = {
    episode_id: episodeId,
    provider: providerOverride || DEFAULT_TTS_PROVIDER,
    storyboards: sbs.length,
    lines_total: 0,
    synthesized: 0,
    reused: 0,
    failed: 0,
    lines: [],
  }

  for (const sb of sbs) {
    const segments = extractDialogueFromDescription(sb.description)
    for (let lineIndex = 0; lineIndex < segments.length; lineIndex++) {
      const seg = segments[lineIndex]
      summary.lines_total++
      const character = resolveSpeakerCharacter(seg.speaker, characters)
      const speakerName = character?.name ?? seg.speaker ?? null
      const voice = character ? await getCharacterVoice(character.id) : null
      const provider = voice?.provider || providerOverride || DEFAULT_TTS_PROVIDER
      const voiceId = voice?.voice_id || (seg.speaker ? `unassigned-${seg.speaker}` : 'narrator-default')
      const params = voice?.params ?? null
      const paramsJson = JSON.stringify(params ?? null)
      const key = idempotencyKey(seg.text, provider, voiceId, paramsJson)

      const [existing] = await db.select().from(schema.storyboardLines)
        .where(and(eq(schema.storyboardLines.storyboardId, sb.id), eq(schema.storyboardLines.lineIndex, lineIndex)))

      if (existing && existing.idempotencyKey === key && existing.audioAssetId && existing.status === 'done') {
        summary.reused++
        summary.lines.push(toLineView(existing))
        continue
      }

      const adapter = getTTSAdapter(provider)
      const result = await adapter.synthesize({ text: seg.text, voiceId, params })
      const ts = now()
      if (result.status !== 'completed' || !result.audioPath || !result.durationSec) {
        summary.failed++
        const values = {
          storyboardId: sb.id, episodeId, lineIndex,
          speaker: speakerName, characterId: character?.id ?? null, text: seg.text,
          voiceProvider: provider, voiceId, voiceParams: paramsJson, idempotencyKey: key,
          audioAssetId: null, durationSec: null, status: 'failed', updatedAt: ts,
        }
        let failedLineId: number | null = existing?.id ?? null
        if (existing) await db.update(schema.storyboardLines).set(values).where(eq(schema.storyboardLines.id, existing.id))
        else failedLineId = getInsertId(await db.insert(schema.storyboardLines).values({ ...values, createdAt: ts }))
        await recordTtsCost({
          lineId: failedLineId, storyboardId: sb.id, episodeId, dramaId: episode.dramaId,
          provider, voiceId, durationSec: null, status: 'failed',
        })
        continue
      }

      // 音频资产落 assets 表并挂到对应分镜
      let fileSize: number | null = null
      try { fileSize = fs.statSync(getAbsolutePath(result.audioPath)).size } catch { fileSize = null }
      const assetRes = await db.insert(schema.assets).values({
        dramaId: episode.dramaId,
        episodeId,
        storyboardId: sb.id,
        storyboardNum: sb.storyboardNumber,
        name: `TTS ${speakerName || '旁白'} · 镜${sb.storyboardNumber} 第${lineIndex + 1}句`,
        description: seg.text,
        type: 'audio',
        category: 'tts_line',
        url: result.audioPath,
        localPath: result.audioPath,
        fileSize,
        mimeType: 'audio/wav',
        duration: Math.max(1, Math.round(result.durationSec)),
        format: 'wav',
        createdAt: ts,
        updatedAt: ts,
      })
      const assetId = getInsertId(assetRes)

      const values = {
        storyboardId: sb.id, episodeId, lineIndex,
        speaker: speakerName, characterId: character?.id ?? null, text: seg.text,
        voiceProvider: provider, voiceId, voiceParams: paramsJson, idempotencyKey: key,
        audioAssetId: assetId, durationSec: result.durationSec, status: 'done', updatedAt: ts,
      }
      let lineId: number
      if (existing) {
        await db.update(schema.storyboardLines).set(values).where(eq(schema.storyboardLines.id, existing.id))
        lineId = existing.id
      } else {
        lineId = getInsertId(await db.insert(schema.storyboardLines).values({ ...values, createdAt: ts }))
      }
      await recordTtsCost({
        lineId, storyboardId: sb.id, episodeId, dramaId: episode.dramaId,
        provider, voiceId, durationSec: result.durationSec, status: 'success',
      })
      summary.synthesized++
      const [row] = await db.select().from(schema.storyboardLines).where(eq(schema.storyboardLines.id, lineId))
      summary.lines.push(toLineView(row))
    }
    // 第 5 单：TTS 时长前置——以本镜实际配音总时长定每镜时长基准（含 0.6s 呼吸余量，下限 2s）
    const sbLines = await db.select().from(schema.storyboardLines)
      .where(eq(schema.storyboardLines.storyboardId, sb.id))
    const doneDur = sbLines
      .filter(l => l.status === 'done' && l.durationSec && l.durationSec > 0)
      .reduce((acc, l) => acc + Number(l.durationSec), 0)
    if (doneDur > 0) {
      const targetDuration = deriveDurationFromTts(doneDur)
      await db.update(schema.storyboards)
        .set({ duration: targetDuration, updatedAt: now() })
        .where(eq(schema.storyboards.id, sb.id))
    }
  }
  return summary
}

/**
 * 本集按句对齐字幕：全部台词行均已有音频时长时返回 cues（逐句时长累加），
 * 否则返回 null（调用方回退旧比例切分）。顺序为分镜序 + 句序，与合成顺序一致。
 */
export async function getEpisodeAlignedCues(episodeId: number): Promise<SubtitleCue[] | null> {
  const lines = await listEpisodeLines(episodeId)
  if (!lines.length) return null
  if (lines.some(l => l.status !== 'done' || !l.duration_sec || l.duration_sec <= 0)) return null
  // 整集时间轴偏移：按分镜序累加各镜时长得每镜起始时刻，镜内再按句序累加。
  // 不带偏移直接逐句相连会让字幕整体提前于画面（无台词镜头的时长被吞掉）。
  const sbs = await db.select().from(schema.storyboards)
    .where(eq(schema.storyboards.episodeId, episodeId))
    .orderBy(asc(schema.storyboards.storyboardNumber))
  const shotStart = new Map<number, number>()
  let offset = 0
  for (const sb of sbs) {
    shotStart.set(sb.id, offset)
    offset += Math.max(0.5, Number(sb.duration) || 5)
  }
  const inShotCursor = new Map<number, number>()
  return buildAlignedSubtitleCues(lines.map(l => {
    const base = shotStart.get(l.storyboard_id) ?? 0
    const used = inShotCursor.get(l.storyboard_id) ?? 0
    inShotCursor.set(l.storyboard_id, used + (l.duration_sec as number))
    return {
      speaker: l.speaker ?? undefined,
      text: l.text,
      durationSec: l.duration_sec as number,
      startSec: base + used,
    }
  }))
}

/** 第 5 单：按配音总时长推导单镜时长基准（上取整 + 0.6s 呼吸余量，下限 2s） */
export function deriveDurationFromTts(totalSpeechSec: number): number {
  return Math.max(2, Math.ceil(totalSpeechSec + 0.6))
}

export interface EpisodeTtsTrack {
  storyboardId: number
  lineIndex: number
  audioPath: string
  startSec: number
  durationSec: number
}

/** 第 5 单：按拼接镜头时间轴收集可混入的真实 TTS 音轨（自动排除 dryrun/无文件行） */
export async function collectEpisodeTtsTracks(
  episodeId: number,
  clips: { storyboardId: number; durationSec: number }[],
): Promise<EpisodeTtsTrack[]> {
  const lines = await listEpisodeLines(episodeId)
  if (!lines.length) return []
  const shotStart = new Map<number, number>()
  let cursor = 0
  for (const c of clips) {
    shotStart.set(c.storyboardId, cursor)
    cursor += Math.max(0.5, c.durationSec)
  }
  const inShotOffset = new Map<number, number>()
  const tracks: EpisodeTtsTrack[] = []
  for (const line of lines) {
    if (line.status !== 'done' || !line.audio_asset_id || !line.duration_sec || line.duration_sec <= 0) continue
    if (String(line.voice_provider || '').toLowerCase() === 'dryrun') continue
    if (!shotStart.has(line.storyboard_id)) continue
    const [asset] = await db.select().from(schema.assets).where(eq(schema.assets.id, line.audio_asset_id))
    const relPath = asset?.localPath || asset?.url
    if (!relPath) continue
    const base = shotStart.get(line.storyboard_id)!
    const used = inShotOffset.get(line.storyboard_id) ?? 0
    inShotOffset.set(line.storyboard_id, used + line.duration_sec)
    tracks.push({
      storyboardId: line.storyboard_id,
      lineIndex: line.line_index,
      audioPath: relPath,
      startSec: base + used,
      durationSec: line.duration_sec,
    })
  }
  return tracks
}
