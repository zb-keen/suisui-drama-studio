/**
 * 阶段 4 · 生成前校验（preflight）—— 在创建生成任务之前以确定性规则拦下必坏的镜：
 *  1. assets_ready  资产齐备：分镜引用的每个资产（场景/角色/造型）有图且已钉版
 *     （storyboard_asset_pins 有该资产的 pin；图 = 业务表 image_url 或资产版本表当前版本）。
 *  2. prompt_complete 提示词完整：分镜 video_prompt（图片任务为 image_prompt）非空，
 *     且每个引用资产的 final_prompt 非空。
 *  3. bible_consistency 圣经一致：本剧系列圣经存在；分镜角色都在本剧资产表内；
 *     有台词的角色（description 台词说话人命中本剧角色）已定嗓（character_voices 有绑定）。
 * 返回逐项结构化结果；任务创建路径据此拒绝建任务并回传原因（见 routes/tasks.ts）。
 */
import { eq } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { DEFAULT_SLOT, getCurrentVersion, getStoryboardPins } from './asset-versions.js'
import { getCharacterVoice } from './character-voices.js'
import { getSeriesBibleRow } from './series-bible.js'
import { extractDialogueFromDescription } from './subtitle.js'
import { getActiveConfig } from './ai.js'
import { getVideoAdapter } from './adapters/registry.js'
import { decideVideoMediaRoute } from './adapters/media-route.js'

export interface PreflightCheck {
  key: 'assets_ready' | 'prompt_complete' | 'bible_consistency' | 'storyboard_frame_locked' | 'lipsync_policy' | 'provider_media_compatibility'
  label: string
  passed: boolean
  details: string[]
}

export interface StoryboardPreflight {
  storyboard_id: number
  passed: boolean
  checks: PreflightCheck[]
}

export interface EpisodePreflight {
  episode_id: number
  drama_id: number
  passed: boolean
  storyboards: StoryboardPreflight[]
}

interface RefAsset {
  ownerType: 'character' | 'styling' | 'scene' | 'prop'
  ownerId: number
  label: string
  imageUrl: string | null
  finalPrompt: string | null
}

async function collectRefAssets(sb: typeof schema.storyboards.$inferSelect): Promise<RefAsset[]> {
  const refs: RefAsset[] = []
  if (sb.sceneId) {
    const [scene] = await db.select().from(schema.scenes).where(eq(schema.scenes.id, sb.sceneId))
    if (scene) refs.push({ ownerType: 'scene', ownerId: scene.id, label: `场景「${scene.location}」`, imageUrl: scene.imageUrl, finalPrompt: scene.finalPrompt })
  }
  const links = await db.select().from(schema.storyboardCharacters)
    .where(eq(schema.storyboardCharacters.storyboardId, sb.id))
  for (const link of links) {
    if (link.stylingId) {
      const [styling] = await db.select().from(schema.characterStylings).where(eq(schema.characterStylings.id, link.stylingId))
      if (styling) {
        refs.push({ ownerType: 'styling', ownerId: styling.id, label: `造型「${styling.name}」`, imageUrl: styling.imageUrl, finalPrompt: styling.finalPrompt })
        continue
      }
    }
    const [ch] = await db.select().from(schema.characters).where(eq(schema.characters.id, link.characterId))
    if (ch) refs.push({ ownerType: 'character', ownerId: ch.id, label: `角色「${ch.name}」`, imageUrl: ch.imageUrl, finalPrompt: ch.finalPrompt })
  }
  const propLinks = await db.select().from(schema.storyboardProps)
    .where(eq(schema.storyboardProps.storyboardId, sb.id))
  for (const pl of propLinks) {
    const [prop] = await db.select().from(schema.props).where(eq(schema.props.id, pl.propId))
    if (prop && !prop.deletedAt) {
      refs.push({ ownerType: 'prop', ownerId: prop.id, label: `道具「${prop.name}」`, imageUrl: prop.imageUrl, finalPrompt: prop.finalPrompt })
    }
  }
  return refs
}


export type LipsyncStrategy = 'shot_type_avoidance' | 'lipsync_driven'

export interface LipsyncPolicyResult {
  passed: boolean
  strategy: LipsyncStrategy | 'not_applicable'
  detail: string
}

/**
 * 第 5 单 · 口型策略硬规矩（默认选择：景别规避 shot_type_avoidance；显式声明 lipsync_driven 放行）：
 * 写实风格 + 有台词 + 正面特写/近景时，若既无景别规避（背影/过肩/侧脸/反应镜/画外音），
 * 也未声明 lipsync_driven 口型驱动，则预检直接拦截，防止「嘴不动/乱张嘴」废片。
 */
export function evaluateLipsyncPolicy(input: {
  style?: string | null
  shotType?: string | null
  description?: string | null
  videoPrompt?: string | null
}): LipsyncPolicyResult {
  const isRealistic = /(写实|真人|photoreal|realistic|cinematic)/i.test(String(input.style || ''))
  if (!isRealistic) {
    return { passed: true, strategy: 'not_applicable', detail: '非写实风格，跳过口型策略拦截' }
  }
  const dialogue = extractDialogueFromDescription(input.description || '')
  if (!dialogue.length) {
    return { passed: true, strategy: 'not_applicable', detail: '本镜无台词，跳过口型策略拦截' }
  }
  const combined = `${input.shotType || ''} ${input.description || ''} ${input.videoPrompt || ''}`
  if (/(lipsync_driven|口型驱动|数字人口型)/i.test(combined)) {
    return { passed: true, strategy: 'lipsync_driven', detail: '已显式声明口型驱动（lipsync_driven）' }
  }
  if (/(背影|过肩|ots|侧脸|侧面|背对|反应镜|空镜|远景|全景|画外音|旁白|vo)/i.test(combined)) {
    return { passed: true, strategy: 'shot_type_avoidance', detail: '已落实景别规避（背影/过肩/侧脸/反应镜/画外音）' }
  }
  const isCloseShot = /(特写|大特写|近景|close[- ]?up|正面说话)/i.test(combined)
  if (isCloseShot) {
    return {
      passed: false,
      strategy: 'shot_type_avoidance',
      detail: '写实风格正面说话特写未落实口型策略：请改为景别规避（过肩/背影/侧脸/反应镜）或显式声明 lipsync_driven 口型驱动',
    }
  }
  return { passed: true, strategy: 'shot_type_avoidance', detail: '中远景说话镜头，符合景别规避口型策略' }
}

export async function preflightStoryboard(storyboardId: number, kind: 'image' | 'video' = 'video'): Promise<StoryboardPreflight> {
  const [sb] = await db.select().from(schema.storyboards).where(eq(schema.storyboards.id, storyboardId))
  if (!sb) throw new Error('分镜不存在')
  const [episode] = await db.select().from(schema.episodes).where(eq(schema.episodes.id, sb.episodeId))
  if (!episode) throw new Error('分镜所属集不存在')
  const refs = await collectRefAssets(sb)
  const pins = await db.select().from(schema.storyboardAssetPins)
    .where(eq(schema.storyboardAssetPins.storyboardId, sb.id))

  // 1. 资产齐备：有图 + 已钉版
  const assetDetails: string[] = []
  let assetsOk = true
  for (const ref of refs) {
    const current = await getCurrentVersion(ref.ownerType, ref.ownerId, DEFAULT_SLOT[ref.ownerType])
    const hasImage = Boolean(ref.imageUrl) || Boolean(current?.localPath)
    const pinned = pins.some(p => p.ownerType === ref.ownerType && p.ownerId === ref.ownerId)
    if (!hasImage) { assetsOk = false; assetDetails.push(`${ref.label}尚无图`) }
    if (!pinned) { assetsOk = false; assetDetails.push(`${ref.label}尚未钉版（无 storyboard_asset_pins）`) }
    if (hasImage && pinned) assetDetails.push(`${ref.label}有图且已钉版 v${current?.version ?? '?'}`)
  }
  if (!refs.length) {
    assetsOk = false
    assetDetails.push('本镜未引用任何资产（无场景/角色引用），不允许无资产静默通过')
  }

  // 2. 提示词完整
  const promptDetails: string[] = []
  let promptOk = true
  const mainPrompt = kind === 'video' ? sb.videoPrompt : (sb.imagePrompt || sb.videoPrompt)
  if (!String(mainPrompt || '').trim()) {
    promptOk = false
    promptDetails.push(kind === 'video' ? '分镜 video_prompt 为空' : '分镜 image_prompt/video_prompt 为空')
  } else {
    promptDetails.push('分镜主提示词非空')
  }
  for (const ref of refs) {
    if (!String(ref.finalPrompt || '').trim()) {
      promptOk = false
      promptDetails.push(`${ref.label} final_prompt 为空`)
    }
  }

  // 3. 圣经一致
  const bibleDetails: string[] = []
  let bibleOk = true
  const bible = await getSeriesBibleRow(episode.dramaId)
  if (!bible) { bibleOk = false; bibleDetails.push('本剧尚无系列圣经（series_bibles）') }
  else bibleDetails.push('系列圣经存在')
  const links = await db.select().from(schema.storyboardCharacters)
    .where(eq(schema.storyboardCharacters.storyboardId, sb.id))
  const dramaCharacters = (await db.select().from(schema.characters)
    .where(eq(schema.characters.dramaId, episode.dramaId))).filter(ch => !ch.deletedAt)
  const byId = new Map(dramaCharacters.map(ch => [ch.id, ch]))
  const byName = new Map(dramaCharacters.map(ch => [ch.name, ch]))
  for (const link of links) {
    if (!byId.has(link.characterId)) {
      bibleOk = false
      bibleDetails.push(`分镜角色 #${link.characterId} 不在本剧资产表内`)
    }
  }
  const speakers = new Set(
    extractDialogueFromDescription(sb.description).map(seg => seg.speaker).filter((s): s is string => Boolean(s)),
  )
  for (const speaker of speakers) {
    const character = byName.get(speaker)
    if (!character) continue // 台词说话人未命中本剧角色（旁白/路人）不拦
    const voice = await getCharacterVoice(character.id)
    if (!voice) {
      bibleOk = false
      bibleDetails.push(`有台词的角色「${speaker}」尚未定嗓（character_voices 无绑定）`)
    }
  }
  if (bibleOk) bibleDetails.push('分镜角色均在本剧资产表内，有台词角色均已定嗓')

  // 4. 第 3 单：视频任务必须先有已锁定分镜图（first_frame_image 或 composed_image）
  const framePath = sb.firstFrameImage || sb.composedImage || null
  const frameOk = kind === 'image' ? true : Boolean(framePath)
  const frameDetails = kind === 'image'
    ? ['图片生成阶段跳过分镜图锁定要求']
    : (framePath
      ? [`分镜图已锁定：${framePath}`]
      : ['分镜图尚未生成并锁定（first_frame_image / composed_image 为空），禁止跳过分镜图直接生视频'])

  // 5. 第 5 单：写实正面说话特写口型策略检查
  const [drama] = await db.select({ style: schema.dramas.style }).from(schema.dramas)
    .where(eq(schema.dramas.id, episode.dramaId))
  const lipsync = evaluateLipsyncPolicy({
    style: drama?.style,
    shotType: sb.shotType,
    description: sb.description,
    videoPrompt: sb.videoPrompt,
  })

  // 6. P1 修复：视频 provider 媒体兼容性前置拦截——按当前生效视频配置的
  //    能力契约预演唯一入口的媒体路由，冲突在发车前拦下，不等适配器抛错。
  let mediaOk = true
  const mediaDetails: string[] = []
  if (kind === 'image') {
    mediaDetails.push('图片生成阶段跳过视频媒体兼容性检查')
  } else {
    const videoConfig = await getActiveConfig('video')
    if (!videoConfig) {
      // 未配置视频模型不在本项拦截：配置缺失由提交路径（generateVideo）报错，
      // 且干跑/未配置态的预检不应被媒体兼容性误杀；此处显名未验、不冒充已查。
      mediaDetails.push('未配置视频模型，媒体兼容性未验（发车时由提交路径按配置校验）')
    } else {
      let caps: ReturnType<typeof getVideoAdapter>['capabilities'] | null = null
      try {
        caps = getVideoAdapter(videoConfig.provider).capabilities
      } catch {
        mediaOk = false
        mediaDetails.push(`视频 provider「${videoConfig.provider}」无已注册适配器`)
      }
      if (caps) {
        const pins = await getStoryboardPins(sb.id)
        const pinPaths = pins.map(p => p.asset_version?.localPath).filter((x): x is string => Boolean(x))
        const route = decideVideoMediaRoute(caps, { lockedFrame: framePath, referenceImages: pinPaths })
        if (route.conflict) {
          mediaOk = false
          mediaDetails.push(`媒体路由冲突：${route.conflict}`)
        } else {
          mediaDetails.push(`provider=${videoConfig.provider} 能力{首帧:${caps.supportsFirstFrame ? '支持' : '不支持'}，参考图:${caps.supportsReferenceImages ? '支持' : '不支持'}，混传:${caps.allowFirstFrameWithRefs ? '允许' : '禁止'}} → 将按 ${route.videoMode} 模式发车`)
        }
      }
    }
  }

  const checks: PreflightCheck[] = [
    { key: 'assets_ready', label: '资产齐备（角色/场景/道具三锚有图且已钉版）', passed: assetsOk, details: assetDetails },
    { key: 'prompt_complete', label: '提示词完整（final_prompt / video_prompt 非空）', passed: promptOk, details: promptDetails },
    { key: 'bible_consistency', label: '圣经一致（圣经存在、角色在表内、有台词角色已定嗓）', passed: bibleOk, details: bibleDetails },
    { key: 'storyboard_frame_locked', label: '分镜图已先行生成并锁定', passed: frameOk, details: frameDetails },
    { key: 'lipsync_policy', label: '写实正面说话口型策略（景别规避或 lipsync_driven）', passed: lipsync.passed, details: [lipsync.detail] },
    { key: 'provider_media_compatibility', label: '视频 provider 媒体兼容（首帧/参考图按能力路由）', passed: mediaOk, details: mediaDetails },
  ]
  return { storyboard_id: sb.id, passed: checks.every(ch => ch.passed), checks }
}

export async function preflightEpisode(episodeId: number, kind: 'image' | 'video' = 'video'): Promise<EpisodePreflight> {
  const [episode] = await db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId))
  if (!episode) throw new Error('集不存在')
  const sbs = (await db.select().from(schema.storyboards)
    .where(eq(schema.storyboards.episodeId, episodeId))
    .orderBy(schema.storyboards.storyboardNumber)).filter(sb => !sb.deletedAt)
  const results: StoryboardPreflight[] = []
  for (const sb of sbs) results.push(await preflightStoryboard(sb.id, kind))
  return {
    episode_id: episodeId,
    drama_id: episode.dramaId,
    passed: results.every(r => r.passed),
    storyboards: results,
  }
}

/** 把未过校验的分镜压成一句结构化原因（任务创建拒绝时回传） */
export function summarizePreflightFailures(result: StoryboardPreflight): string[] {
  const reasons: string[] = []
  for (const check of result.checks) {
    if (check.passed) continue
    for (const d of check.details) reasons.push(`[${check.key}] ${d}`)
  }
  return reasons
}
