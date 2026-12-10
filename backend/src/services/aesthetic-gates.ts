/**
 * 阶段 5 · 人工审美门体系（aesthetic_gates 一等状态落库）
 *
 * 用户定版规则：凡属审美决断的环节，自动与半自动两种模式都必须停下来等人决断，
 * 不许自动模式自己放行。五道门（gate_type 固定枚举）：
 *  - G0_outline           选题大纲门（剧级）：立项/开篇，题材＋故事大纲＋主角设定方向；
 *                         未决断不许进入资产生产（pipeline 启动即停车）。
 *  - G1_visual_lock       视觉定版门（集级 run 触发）：角色定妆图＋场景/道具风格图成套呈报；
 *                         未决断不许锁定资产版本（pipeline 检查点1，与 awaiting_asset_approval 同步）。
 *  - G2_voice_lock        定嗓门（剧级）：主要角色每人 ≥2 个声音候选试听选定；
 *                         未决断不许批量合成配音（pipeline 在 tts 步前停车）。
 *  - G3_first_storyboards 分镜首验门（集级）：每部剧第一集分镜图全量过目；后续集默认
 *                         自动质检＋抽检不停车，run 选项 storyboard_gate_all_episodes=true
 *                         可切回「每集必停」。未决断时第一集不许进入视频生成。
 *  - G4_final_review      成片终审门（集级）：整集样片＋封面图＋标题；未决断不许标记
 *                         成片（pipeline 检查点2，与 awaiting_final_review 同步）。
 *
 * 双模式共用同一套门状态与决断记录：自动模式跑到门前停车并生成「待决断包」
 * （packet：材料清单＋上下文摘要）；半自动在界面上呈现同一待决断包与同一决断入口
 * （REST /gates/:id/decide）。决断只有三种：approved / approved_with_notes / rejected，
 * 后两者必须带意见文本。每次决断落库并回写全剧圣经决断日志（series_bibles.decision_log）。
 * 驳回后重做再呈报开新一轮（round+1），旧门保留不删；关联 run 在驳回时置 needs_attention，
 * resume 时在原门前重新开门呈报——「回到对应环节」靠门前 stage 保留 + 新一轮门实现。
 */
import { createHash } from 'node:crypto'
import { and, asc, desc, eq } from 'drizzle-orm'
import { db, getInsertId, schema } from '../db/index.js'
import { now } from '../utils/response.js'
import { appendBibleDecisionLog, getSeriesBible } from './series-bible.js'
import fs from 'node:fs'
import { getCharacterVoice, upsertCharacterVoice } from './character-voices.js'
import { probeClipStream, type ClipStreamProbe } from './ffmpeg-merge.js'
import { resolveClipAbsPath } from './storyboard-qc.js'

export const GATE_TYPES = [
  'G0_outline', 'G1_visual_lock', 'G2_voice_lock', 'G3_first_storyboards', 'G4_final_review',
] as const
export type GateType = typeof GATE_TYPES[number]

export const GATE_DECISIONS = ['approved', 'approved_with_notes', 'rejected'] as const
export type GateDecision = typeof GATE_DECISIONS[number]

export const GATE_TITLES: Record<GateType, string> = {
  G0_outline: 'G0 选题大纲门',
  G1_visual_lock: 'G1 视觉定版门',
  G2_voice_lock: 'G2 定嗓门',
  G3_first_storyboards: 'G3 分镜首验门',
  G4_final_review: 'G4 成片终审门',
}

type GateRow = typeof schema.aestheticGates.$inferSelect

export interface GateMaterial {
  kind: 'image' | 'audio' | 'video' | 'text'
  label: string
  path?: string | null // static 相对路径（image/audio/video）
  text?: string | null // kind=text 时的正文
  ref?: Record<string, unknown> // 业务引用（owner/character/storyboard id 等）
}

export interface GateQualityCheck {
  key: string
  label: string
  passed: boolean
  hard: boolean
  detail: string
}

export interface G4MeasuredMetrics {
  duration_sec: number | null
  width: number | null
  height: number | null
  has_audio: boolean | null
  total_shots: number
  passed_shots: number
  dryrun_lines: number
}

export interface GatePacket {
  summary: string
  materials: GateMaterial[]
  warnings: string[]
  /** 第 2 单：材料快照哈希，决断后若底层资产/分镜变更则门自动失效，需重新呈报 */
  material_hash?: string
  /** 第 8 单：G4 实测元数据（禁止用未实测的旧字段凑数） */
  measured_metrics?: G4MeasuredMetrics
  /** 第 8 单：G4 质量清单（判级只按质量清单，流程跑通不算过门） */
  quality_checklist?: GateQualityCheck[]
  /** G2 专用：逐角色候选与当前绑定，供决断 selections 校验与界面单选 */
  characters?: GateVoiceCharacter[]
}

export type GateMediaProbe = (absPath: string, fallbackDuration?: number) => Promise<Pick<ClipStreamProbe, 'durationSec' | 'width' | 'height' | 'hasAudio'>>

export function computeGateMaterialHash(materials: GateMaterial[]): string {
  const normalized = materials.map(m => ({
    kind: m.kind,
    label: m.label,
    path: m.path ?? null,
    text: m.text ?? null,
    ref: m.ref ?? null,
  }))
  return createHash('sha256').update(JSON.stringify(normalized)).digest('hex')
}

export interface GateVoiceCandidate {
  voice_id: string
  provider: string
  sample_url?: string | null
  label?: string | null
  params?: Record<string, unknown> | null
}

export interface GateVoiceCharacter {
  character_id: number
  name: string
  role: string | null
  candidates: GateVoiceCandidate[]
  current: { provider: string; voice_id: string; locked: boolean } | null
}

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try { return JSON.parse(raw) as T } catch { return fallback }
}

export function presentGate(row: GateRow) {
  return {
    id: row.id,
    drama_id: row.dramaId,
    episode_id: row.episodeId,
    run_id: row.runId,
    gate_type: row.gateType as GateType,
    gate_title: GATE_TITLES[row.gateType as GateType] ?? row.gateType,
    round: row.round,
    status: row.status,
    packet: parseJson<GatePacket | null>(row.packet, null),
    decision_by: row.decisionBy,
    decision_notes: row.decisionNotes,
    selections: parseJson<Record<string, unknown> | null>(row.selections, null),
    decided_at: row.decidedAt,
    created_at: row.createdAt,
    updated_at: row.updatedAt,
  }
}

export type GateView = ReturnType<typeof presentGate>

export async function getGate(gateId: number): Promise<GateView | null> {
  const [row] = await db.select().from(schema.aestheticGates).where(eq(schema.aestheticGates.id, gateId))
  return row ? presentGate(row) : null
}

export async function listGates(filter: {
  dramaId?: number
  episodeId?: number
  status?: string
  gateType?: GateType
} = {}): Promise<GateView[]> {
  const conds = []
  if (filter.dramaId != null) conds.push(eq(schema.aestheticGates.dramaId, filter.dramaId))
  if (filter.episodeId != null) conds.push(eq(schema.aestheticGates.episodeId, filter.episodeId))
  if (filter.status) conds.push(eq(schema.aestheticGates.status, filter.status))
  if (filter.gateType) conds.push(eq(schema.aestheticGates.gateType, filter.gateType))
  const rows = await db.select().from(schema.aestheticGates)
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(desc(schema.aestheticGates.id))
  return rows.map(presentGate)
}

/** 某 scope 的最新一道门（剧级门按 drama+type；集级门再按 episode） */
export async function latestGate(gateType: GateType, scope: { dramaId: number; episodeId?: number | null }): Promise<GateView | null> {
  const conds = [eq(schema.aestheticGates.dramaId, scope.dramaId), eq(schema.aestheticGates.gateType, gateType)]
  if (scope.episodeId != null) conds.push(eq(schema.aestheticGates.episodeId, scope.episodeId))
  const [row] = await db.select().from(schema.aestheticGates)
    .where(and(...conds)).orderBy(desc(schema.aestheticGates.id)).limit(1)
  return row ? presentGate(row) : null
}

function isApprovedStatus(status: string | undefined | null): boolean {
  return status === 'approved' || status === 'approved_with_notes'
}

/**
 * 门是否已决断放行：
 * - 通用口径：该 scope 最新一道门为 approved / approved_with_notes。
 * - G2 材料捷径：全剧角色均已有 locked 的定嗓绑定（人工在定嗓面先行选定并锁定）
 *   视为已决断——锁定本身就是人的决断，不重复停车。
 */
export async function isGateSatisfied(gateType: GateType, scope: { dramaId: number; episodeId?: number | null }): Promise<boolean> {
  const gate = await latestGate(gateType, scope)
  if (gate && isApprovedStatus(gate.status)) {
    const approvedHash = gate.packet?.material_hash
    if (approvedHash) {
      const currentPacket = await buildGatePacket(gateType, scope)
      if (currentPacket.material_hash !== approvedHash) return false
    }
    return true
  }
  if (gateType === 'G2_voice_lock') {
    const chars = await dramaCharacters(scope.dramaId)
    if (!chars.length) return false
    for (const ch of chars) {
      const voice = await getCharacterVoice(ch.id)
      if (!voice?.locked) return false
    }
    return true
  }
  return false
}

async function dramaCharacters(dramaId: number) {
  return (await db.select().from(schema.characters)
    .where(eq(schema.characters.dramaId, dramaId)).orderBy(asc(schema.characters.id)))
    .filter(ch => !ch.deletedAt)
}

// ─── 待决断包构建（材料清单＋上下文摘要，全部读现行落库状态） ──────────────────

export async function buildGatePacket(
  gateType: GateType,
  scope: { dramaId: number; episodeId?: number | null },
  opts: { probe?: GateMediaProbe } = {},
): Promise<GatePacket> {
  const packet = await buildGatePacketRaw(gateType, scope, opts)
  return { ...packet, material_hash: computeGateMaterialHash(packet.materials) }
}

async function buildGatePacketRaw(
  gateType: GateType,
  scope: { dramaId: number; episodeId?: number | null },
  opts: { probe?: GateMediaProbe } = {},
): Promise<GatePacket> {
  const { dramaId, episodeId } = scope
  const [drama] = await db.select().from(schema.dramas).where(eq(schema.dramas.id, dramaId))
  if (!drama) throw new Error('剧目不存在')
  const warnings: string[] = []
  const materials: GateMaterial[] = []

  if (gateType === 'G0_outline') {
    const bible = await getSeriesBible(dramaId)
    const chars = await dramaCharacters(dramaId)
    materials.push({
      kind: 'text', label: '题材与基本盘',
      text: [`剧名：${drama.title}`, `题材：${drama.genre || '（未填）'}`, `风格：${drama.style || '（未填）'}`, `画幅：${drama.aspectRatio || '（未填）'}`, `简介/故事大纲：${drama.description || '（未填）'}`].join('\n'),
      ref: { drama_id: dramaId },
    })
    materials.push({
      kind: 'text', label: '世界观与主角设定方向（全剧圣经）',
      text: [
        `世界观：${bible?.worldview || '（未填）'}`,
        `人物弧光/主角设定：${bible?.character_arcs ? JSON.stringify(bible.character_arcs) : '（未填）'}`,
        chars.length ? `已建角色：${chars.map(ch => `${ch.name}（${ch.role || '未定角色'}）${ch.description ? '：' + ch.description : ''}`).join('；')}` : '已建角色：（暂无，立项阶段可后补）',
      ].join('\n'),
      ref: { drama_id: dramaId },
    })
    if (!drama.description) warnings.push('故事大纲（dramas.description）未填，决断前请先补齐')
    if (!bible?.worldview) warnings.push('全剧圣经世界观未填')
    return { summary: `《${drama.title}》立项决断：题材、故事大纲与主角设定方向，过门后才许进入资产生产。`, materials, warnings }
  }

  if (gateType === 'G1_visual_lock') {
    const chars = await dramaCharacters(dramaId)
    const scenes = (await db.select().from(schema.scenes)
      .where(eq(schema.scenes.dramaId, dramaId)).orderBy(asc(schema.scenes.id))).filter(s => !s.deletedAt)
    const props = (await db.select().from(schema.props)
      .where(eq(schema.props.dramaId, dramaId)).orderBy(asc(schema.props.id))).filter(p => !p.deletedAt)
    const stylings = (await db.select().from(schema.characterStylings)
      .where(eq(schema.characterStylings.dramaId, dramaId))).filter(s => !s.deletedAt)
    for (const ch of chars) {
      materials.push({
        kind: 'image', label: `角色定妆 · ${ch.name}${ch.role ? `（${ch.role}）` : ''}`,
        path: ch.imageUrl, ref: { owner_type: 'character', owner_id: ch.id },
      })
      if (!ch.imageUrl) warnings.push(`角色「${ch.name}」尚无定妆图`)
    }
    for (const st of stylings) {
      materials.push({
        kind: 'image', label: `造型卡 · ${st.name}`,
        path: st.imageUrl, ref: { owner_type: 'character_styling', owner_id: st.id, character_id: st.characterId },
      })
    }
    for (const sc of scenes) {
      materials.push({
        kind: 'image', label: `场景风格 · ${sc.location}${sc.time ? `（${sc.time}）` : ''}`,
        path: sc.imageUrl, ref: { owner_type: 'scene', owner_id: sc.id },
      })
      if (!sc.imageUrl) warnings.push(`场景「${sc.location}」尚无风格图`)
    }
    for (const p of props) {
      materials.push({
        kind: 'image', label: `道具 · ${p.name}`,
        path: p.imageUrl, ref: { owner_type: 'prop', owner_id: p.id },
      })
      if (!p.imageUrl) warnings.push(`道具「${p.name}」尚无图`)
    }
    if (!materials.length) warnings.push('尚无任何视觉资产，决断前请先完成资产生成')
    return { summary: `《${drama.title}》视觉定版：角色定妆、造型、场景与道具风格成套过目，过门后资产版本才许锁定并进入分镜。`, materials, warnings }
  }

  if (gateType === 'G2_voice_lock') {
    const chars = await dramaCharacters(dramaId)
    const voiceChars: GateVoiceCharacter[] = []
    for (const ch of chars) {
      const voice = await getCharacterVoice(ch.id)
      const rawCandidates = Array.isArray(voice?.audition_records) ? voice.audition_records : []
      const candidates: GateVoiceCandidate[] = rawCandidates
        .map((r: any) => ({
          voice_id: String(r?.voice_id ?? r?.voiceId ?? ''),
          provider: String(r?.provider ?? voice?.provider ?? ''),
          sample_url: r?.sample_url ?? r?.sampleUrl ?? null,
          label: r?.label ?? null,
          params: (r?.params as Record<string, unknown>) ?? null,
        }))
        .filter(c => c.voice_id)
      // 当前绑定本身也是一名候选（人工先行绑定的情形），保证包内至少能选回现值
      if (voice && !candidates.some(c => c.voice_id === voice.voice_id && c.provider === voice.provider)) {
        candidates.unshift({
          voice_id: voice.voice_id, provider: voice.provider,
          sample_url: null, label: '当前绑定', params: (voice.params as Record<string, unknown>) ?? null,
        })
      }
      for (const cand of candidates) {
        materials.push({
          kind: 'audio', label: `${ch.name} · 候选 ${cand.label || cand.voice_id}`,
          path: cand.sample_url ?? null,
          ref: { character_id: ch.id, voice_id: cand.voice_id, provider: cand.provider },
        })
      }
      if (candidates.length < 2) warnings.push(`角色「${ch.name}」声音候选不足 2 个（现 ${candidates.length} 个），决断前请先补试听样本`)
      voiceChars.push({
        character_id: ch.id, name: ch.name, role: ch.role,
        candidates,
        current: voice ? { provider: voice.provider, voice_id: voice.voice_id, locked: voice.locked } : null,
      })
    }
    if (!chars.length) warnings.push('本剧尚无角色，无法定嗓')
    return {
      summary: `《${drama.title}》定嗓决断：主要角色逐人试听候选并选定，过门后才许批量合成配音；选定结果即落定嗓锁定。`,
      materials, warnings, characters: voiceChars,
    }
  }

  if (gateType === 'G3_first_storyboards') {
    if (episodeId == null) throw new Error('G3 分镜首验门需要 episode_id')
    const [episode] = await db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId))
    if (!episode) throw new Error('集不存在')
    const sbs = (await db.select().from(schema.storyboards)
      .where(eq(schema.storyboards.episodeId, episodeId))
      .orderBy(asc(schema.storyboards.storyboardNumber))).filter(sb => !sb.deletedAt)
    for (const sb of sbs) {
      const frame = sb.firstFrameImage || sb.composedImage || null
      materials.push({
        kind: 'image', label: `镜${sb.storyboardNumber}${sb.title ? ` · ${sb.title}` : ''}`,
        path: frame,
        text: sb.description || null,
        ref: { storyboard_id: sb.id, storyboard_number: sb.storyboardNumber },
      })
      if (!frame) warnings.push(`镜${sb.storyboardNumber} 尚无分镜图`)
    }
    if (!sbs.length) warnings.push('本集尚无分镜，决断前请先完成分镜拆解')
    return {
      summary: `《${drama.title}》第 ${episode.episodeNumber} 集分镜首验：全量 ${sbs.length} 镜过目，过门后才许进入视频生成。`,
      materials, warnings,
    }
  }

  // G4_final_review — 第 8 单：实测回读元数据 + 质量清单硬判级
  if (episodeId == null) throw new Error('G4 成片终审门需要 episode_id')
  const [episode] = await db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId))
  if (!episode) throw new Error('集不存在')
  const sbs = (await db.select().from(schema.storyboards)
    .where(eq(schema.storyboards.episodeId, episodeId))
    .orderBy(asc(schema.storyboards.storyboardNumber))).filter(sb => !sb.deletedAt)
  const passedShots = sbs.filter(sb => sb.qcStatus === 'passed').length
  const lines = await db.select().from(schema.storyboardLines)
    .where(eq(schema.storyboardLines.episodeId, episodeId))
  const dryrunLines = lines.filter(l => String(l.voiceProvider || '').toLowerCase() === 'dryrun').length

  let probed: Pick<ClipStreamProbe, 'durationSec' | 'width' | 'height' | 'hasAudio'> | null = null
  if (episode.videoUrl) {
    const abs = resolveClipAbsPath(episode.videoUrl)
    if (fs.existsSync(abs)) {
      const probeFn = opts.probe ?? probeClipStream
      probed = await probeFn(abs, episode.duration || 0)
    }
  }

  const measured: G4MeasuredMetrics = {
    duration_sec: probed ? Number(probed.durationSec.toFixed(2)) : null,
    width: probed?.width ?? null,
    height: probed?.height ?? null,
    has_audio: probed?.hasAudio ?? null,
    total_shots: sbs.length,
    passed_shots: passedShots,
    dryrun_lines: dryrunLines,
  }

  const ar = String(drama.aspectRatio || '').trim()
  const expectsPortrait = ar === '9:16' || ar === '3:4' || ar === '2:3'
  const expectsLandscape = ar === '16:9' || ar === '4:3' || ar === '21:9'
  const arOk = !probed
    ? false
    : expectsPortrait
      ? probed.height > probed.width
      : expectsLandscape
        ? probed.width > probed.height
        : true

  const checklist: GateQualityCheck[] = [
    {
      key: 'video_file_present',
      label: '成片文件实测存在且时长 > 0',
      passed: Boolean(probed && probed.durationSec > 0),
      hard: true,
      detail: probed ? `实测时长 ${probed.durationSec.toFixed(2)}s` : '成片文件缺失或不可探测',
    },
    {
      key: 'all_shots_qc_passed',
      label: '全集分镜 QC 全部通过',
      passed: sbs.length > 0 && passedShots === sbs.length,
      hard: true,
      detail: `已过审 ${passedShots}/${sbs.length} 镜`,
    },
    {
      key: 'real_audio_present',
      label: '真实音轨存在且无 dryrun 占位配音',
      passed: Boolean(probed?.hasAudio) && dryrunLines === 0,
      hard: true,
      detail: `音轨=${probed?.hasAudio ? '有' : '无'}，dryrun 台词=${dryrunLines} 句`,
    },
    {
      key: 'aspect_ratio_consistent',
      label: '成片画幅方向匹配剧目设定',
      passed: arOk,
      hard: true,
      detail: probed ? `剧目 ${ar || '未设'}，实测 ${probed.width}x${probed.height}` : '成片未探测，画幅未知',
    },
    {
      key: 'cover_present',
      label: '封面图已设置',
      passed: Boolean(episode.thumbnail),
      hard: false,
      detail: episode.thumbnail ? `封面：${episode.thumbnail}` : '封面图未设置',
    },
  ]

  materials.push({ kind: 'video', label: `整集样片 · 第 ${episode.episodeNumber} 集《${episode.title}》`, path: episode.videoUrl, ref: { episode_id: episodeId } })
  materials.push({ kind: 'image', label: '封面图', path: episode.thumbnail, ref: { episode_id: episodeId } })
  materials.push({
    kind: 'text', label: '实测元数据与质量清单',
    text: [
      `剧名：${drama.title}`,
      `集：第 ${episode.episodeNumber} 集 · ${episode.title}`,
      `实测时长：${measured.duration_sec != null ? `${measured.duration_sec}s` : '（未实测/文件缺失）'}`,
      `实测分辨率：${measured.width && measured.height ? `${measured.width}x${measured.height}` : '（未实测）'}`,
      `镜数（QC通过/总镜数）：${measured.passed_shots}/${measured.total_shots}`,
      `音轨：${measured.has_audio === true ? '有' : measured.has_audio === false ? '无' : '未知'}（dryrun 配音 ${measured.dryrun_lines} 句）`,
    ].join('\n'),
    ref: { episode_id: episodeId },
  })
  for (const item of checklist) {
    if (!item.passed) warnings.push(`${item.hard ? '[硬门槛] ' : ''}${item.label}：${item.detail}`)
  }
  return {
    summary: `《${drama.title}》第 ${episode.episodeNumber} 集终审：按实测元数据与质量清单判级，过门后才许标记成片。`,
    materials,
    warnings,
    measured_metrics: measured,
    quality_checklist: checklist,
  }
}

// ─── 开门（幂等）与决断 ────────────────────────────────────────────────────────

export interface OpenGateInput {
  gateType: GateType
  dramaId: number
  episodeId?: number | null
  runId?: number | null
  /** 显式给定待决断包（测试/特殊场景）；缺省按现行落库状态构建 */
  packet?: GatePacket
}

/**
 * 开门：同 scope 已有 awaiting 门时直接返回它（刷新待决断包到最新材料），不重复建；
 * 否则开新一轮（round = 历史最大轮次 + 1），驳回后的重新呈报即由此产生新轮次。
 */
export async function openGate(input: OpenGateInput): Promise<GateView> {
  if (!GATE_TYPES.includes(input.gateType)) throw new Error(`gate_type 无效：${input.gateType}`)
  const scope = { dramaId: input.dramaId, episodeId: input.episodeId ?? null }
  // 剧级门（G0/G2）的 scope 只认 drama：跨集查同一道门，不许因触发集不同重复开门
  const lookupScope = (input.gateType === 'G0_outline' || input.gateType === 'G2_voice_lock')
    ? { dramaId: input.dramaId }
    : scope
  const latest = await latestGate(input.gateType, lookupScope)
  const packet = input.packet ?? await buildGatePacket(input.gateType, scope)
  const ts = now()
  if (latest && latest.status === 'awaiting') {
    await db.update(schema.aestheticGates).set({
      packet: JSON.stringify(packet),
      runId: input.runId ?? latest.run_id,
      updatedAt: ts,
    }).where(eq(schema.aestheticGates.id, latest.id))
    return (await getGate(latest.id))!
  }
  const id = getInsertId(await db.insert(schema.aestheticGates).values({
    dramaId: input.dramaId,
    episodeId: input.episodeId ?? null,
    runId: input.runId ?? null,
    gateType: input.gateType,
    round: (latest?.round ?? 0) + 1,
    status: 'awaiting',
    packet: JSON.stringify(packet),
    createdAt: ts,
    updatedAt: ts,
  }))
  return (await getGate(id))!
}

export interface DecideGateInput {
  decision: GateDecision
  by: string
  notes?: string | null
  /** G2：{ characters: { [characterId]: { voice_id, provider?, params? } } } */
  selections?: Record<string, unknown> | null
}

/**
 * 决断落库（双模式共用同一入口）：
 * - approved_with_notes / rejected 必须带意见文本；rejected 的意见即返工要求。
 * - G2 通过时 selections 必须覆盖包内全部角色且所选须在候选内，选定结果即落
 *   character_voices 并锁定（定嗓决断的实际效果，不许只记账不生效）。
 * - 每次决断回写全剧圣经决断日志；驳回时关联 run 置 needs_attention（回对应环节）。
 */
export async function decideGate(gateId: number, input: DecideGateInput): Promise<GateView> {
  const [row] = await db.select().from(schema.aestheticGates).where(eq(schema.aestheticGates.id, gateId))
  if (!row) throw new Error('审美门不存在')
  if (row.status !== 'awaiting') throw new Error(`该门已决断（${row.status}），不可重复决断；重做请开新一轮`)
  if (!GATE_DECISIONS.includes(input.decision)) throw new Error(`decision 无效：${input.decision}`)
  const notes = String(input.notes ?? '').trim()
  if (input.decision !== 'approved' && !notes) {
    throw new Error(input.decision === 'rejected' ? '驳回重做必须填写意见（返工要求）' : '带意见通过必须填写意见')
  }
  const by = String(input.by || '').trim() || 'user'
  const packet = parseJson<GatePacket | null>(row.packet, null)

  if (row.gateType === 'G2_voice_lock' && input.decision !== 'rejected') {
    await applyVoiceSelections(row.dramaId, packet, input.selections)
  }
  if (row.gateType === 'G4_final_review' && input.decision !== 'rejected') {
    const failedHard = (packet?.quality_checklist || []).filter(item => item.hard && !item.passed)
    if (failedHard.length > 0) {
      throw new Error(`G4 质量清单硬项未达标，禁止通过（流程跑通不算过门）：${failedHard.map(i => `${i.label}（${i.detail}）`).join('；')}`)
    }
  }

  const ts = now()
  await db.update(schema.aestheticGates).set({
    status: input.decision,
    decisionBy: by,
    decisionNotes: notes || null,
    selections: input.selections ? JSON.stringify(input.selections) : null,
    decidedAt: ts,
    updatedAt: ts,
  }).where(eq(schema.aestheticGates.id, gateId))

  await appendBibleDecisionLog(row.dramaId, {
    gate_id: gateId,
    gate_type: row.gateType,
    round: row.round,
    drama_id: row.dramaId,
    episode_id: row.episodeId,
    decision: input.decision,
    by,
    notes: notes || null,
    at: ts,
  })

  // 驳回：关联 run 置 needs_attention（stage 保留在门前，resume 时回原门前重新呈报）
  if (input.decision === 'rejected' && row.runId != null) {
    const [run] = await db.select().from(schema.pipelineRuns).where(eq(schema.pipelineRuns.id, row.runId))
    if (run && !['completed', 'failed'].includes(run.status)) {
      const cps = parseJson<Record<string, unknown>>(run.checkpoints, {})
      cps.rejected_gate_id = gateId
      delete cps.pending_gate_id
      const log = parseJson<Array<{ at: string; stage: string; event: string; detail?: string }>>(run.log, [])
      log.push({
        at: ts, stage: run.stage, event: 'gate_rejected',
        detail: `${GATE_TITLES[row.gateType as GateType]} 第 ${row.round} 轮被 ${by} 驳回：${notes}（重做后 resume 将重新呈报）`,
      })
      await db.update(schema.pipelineRuns).set({
        status: 'needs_attention',
        error: `审美门驳回（${GATE_TITLES[row.gateType as GateType]}）：${notes}`,
        checkpoints: JSON.stringify(cps),
        log: JSON.stringify(log),
        updatedAt: ts,
      }).where(eq(schema.pipelineRuns.id, row.runId))
    }
  }
  return (await getGate(gateId))!
}

/** G2 决断 selections 落定嗓：覆盖包内全部角色、所选须在候选内，落库即锁定 */
async function applyVoiceSelections(
  dramaId: number,
  packet: GatePacket | null,
  selections: Record<string, unknown> | null | undefined,
) {
  const chars = packet?.characters ?? []
  if (!chars.length) throw new Error('G2 待决断包内无角色，无法落定嗓决断')
  const picked = (selections?.characters ?? {}) as Record<string, { voice_id?: string; provider?: string; params?: Record<string, unknown> | null }>
  const missing = chars.filter(ch => !picked[String(ch.character_id)]?.voice_id)
  if (missing.length) {
    throw new Error(`定嗓决断不完整：角色 ${missing.map(ch => ch.name).join('、')} 尚未选定声音`)
  }
  for (const ch of chars) {
    const sel = picked[String(ch.character_id)]
    const cand = ch.candidates.find(c => c.voice_id === sel.voice_id && (!sel.provider || c.provider === sel.provider))
    if (!cand) throw new Error(`角色「${ch.name}」所选 voice_id=${sel.voice_id} 不在候选内`)
    await upsertCharacterVoice(ch.character_id, {
      provider: cand.provider,
      voiceId: cand.voice_id,
      params: (sel.params ?? cand.params ?? undefined) as any,
      locked: true,
      auditionRecords: ch.candidates,
      unlock: true, // 决断即改绑：同一次调用内先解锁再落新绑定并锁定
    })
  }
  void dramaId
}
