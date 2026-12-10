/**
 * 阶段 1 · 资产锁定层服务
 *
 * - 资产版本：角色/造型/场景的图片按 slot 分工逐版登记进 asset_versions，
 *   同一 (owner, slot) 每次新图 version+1，旧版本保留不删，可回溯。
 * - 场景圣经：scenes.bible（JSON 五层）+ scenes.version 计数（bible 更新/场景图新版时 +1）。
 * - 分镜钉版：分镜首次生成时把当时各引用资产的当前版本钉进 storyboard_asset_pins；
 *   之后生成任务的参考图一律按 pins 解析到具体版本路径，不再取最新版。
 *   改钉只能显式调用 repinStoryboardAsset（留 updated_at）。
 */
import { and, asc, desc, eq } from 'drizzle-orm'
import { db, getInsertId, schema } from '../db/index.js'
import { now } from '../utils/response.js'

export type AssetOwnerType = 'character' | 'styling' | 'scene' | 'prop'

/** 各 owner 的默认图槽位（定妆主图 / 造型件 / 场景主图） */
export const DEFAULT_SLOT: Record<AssetOwnerType, string> = {
  character: 'main_portrait',
  styling: 'styling_portrait',
  scene: 'scene_main',
  prop: 'prop_main',
}

/** pin 的 role 与解析顺序：场景图第一、角色/造型次之（与前端原组装顺序一致） */
const ROLE_ORDER: Record<string, number> = { scene: 0, character: 1, styling: 1, prop: 2 }

export interface RegisterVersionInput {
  ownerType: AssetOwnerType
  ownerId: number
  slot?: string
  localPath: string
  finalPrompt?: string | null
  provider?: string | null
  model?: string | null
  sourceTaskId?: number | null
}

function assertOwnerType(value: string): asserts value is AssetOwnerType {
  if (value !== 'character' && value !== 'styling' && value !== 'scene' && value !== 'prop') {
    throw new Error(`owner_type 无效：${value}（须为 character/styling/scene/prop）`)
  }
}

/**
 * 登记一个新版本。若该 (owner, slot) 的最新版本已是同一路径（重复回写/重复登记），
 * 直接返回已有版本不重复计数；否则 version = 当前最大 + 1。
 */
export async function registerAssetVersion(input: RegisterVersionInput) {
  assertOwnerType(input.ownerType)
  const slot = input.slot || DEFAULT_SLOT[input.ownerType]
  const localPath = String(input.localPath || '').trim()
  if (!localPath) throw new Error('local_path 必填')
  const [latest] = await db.select().from(schema.assetVersions)
    .where(and(
      eq(schema.assetVersions.ownerType, input.ownerType),
      eq(schema.assetVersions.ownerId, input.ownerId),
      eq(schema.assetVersions.slot, slot),
    ))
    .orderBy(desc(schema.assetVersions.version)).limit(1)
  if (latest && latest.localPath === localPath) return latest
  const version = (latest?.version ?? 0) + 1
  const res = await db.insert(schema.assetVersions).values({
    ownerType: input.ownerType,
    ownerId: input.ownerId,
    slot,
    version,
    localPath,
    finalPrompt: input.finalPrompt ?? null,
    provider: input.provider ?? null,
    model: input.model ?? null,
    sourceTaskId: input.sourceTaskId ?? null,
    createdAt: now(),
  })
  const id = getInsertId(res)
  const [row] = await db.select().from(schema.assetVersions).where(eq(schema.assetVersions.id, id))
  // 场景图新版本同步推进 scenes.version 计数
  if (input.ownerType === 'scene') await bumpSceneVersion(input.ownerId)
  return row
}

/** 按 owner 列版本历史（slot 可选过滤），按 version 升序 */
export async function listAssetVersions(ownerType: string, ownerId: number, slot?: string) {
  assertOwnerType(ownerType)
  const conds = [eq(schema.assetVersions.ownerType, ownerType), eq(schema.assetVersions.ownerId, ownerId)]
  if (slot) conds.push(eq(schema.assetVersions.slot, slot))
  return db.select().from(schema.assetVersions)
    .where(and(...conds))
    .orderBy(asc(schema.assetVersions.slot), asc(schema.assetVersions.version))
}

export async function getAssetVersion(id: number) {
  const [row] = await db.select().from(schema.assetVersions).where(eq(schema.assetVersions.id, id))
  return row ?? null
}

/** 某 (owner, slot) 的当前（最大）版本，无则 null */
export async function getCurrentVersion(ownerType: AssetOwnerType, ownerId: number, slot?: string) {
  const [row] = await db.select().from(schema.assetVersions)
    .where(and(
      eq(schema.assetVersions.ownerType, ownerType),
      eq(schema.assetVersions.ownerId, ownerId),
      eq(schema.assetVersions.slot, slot || DEFAULT_SLOT[ownerType]),
    ))
    .orderBy(desc(schema.assetVersions.version)).limit(1)
  return row ?? null
}

// ─── 场景圣经 ────────────────────────────────────────────────────────────────

/** 场景圣经五层键名（允许为空对象/部分层，写入时只保留已知层） */
export const SCENE_BIBLE_LAYERS = ['geometry', 'materials', 'lighting', 'fixed_variable', 'state_notes'] as const

export function normalizeSceneBible(input: unknown): string | null {
  if (input === undefined || input === null || input === '') return null
  let obj: any = input
  if (typeof input === 'string') {
    try { obj = JSON.parse(input) } catch { throw new Error('bible 必须是 JSON 对象') }
  }
  if (typeof obj !== 'object' || Array.isArray(obj)) throw new Error('bible 必须是 JSON 对象')
  const out: Record<string, unknown> = {}
  for (const layer of SCENE_BIBLE_LAYERS) {
    if (obj[layer] !== undefined) out[layer] = obj[layer]
  }
  return JSON.stringify(out)
}

export async function bumpSceneVersion(sceneId: number) {
  const [scene] = await db.select({ version: schema.scenes.version }).from(schema.scenes)
    .where(eq(schema.scenes.id, sceneId))
  if (!scene) return
  await db.update(schema.scenes)
    .set({ version: (scene.version ?? 1) + 1, updatedAt: now() })
    .where(eq(schema.scenes.id, sceneId))
}

/** 更新场景圣经并推进 version；bible 传 null 表示清空 */
export async function updateSceneBible(sceneId: number, bibleInput: unknown) {
  const bible = normalizeSceneBible(bibleInput)
  await db.update(schema.scenes).set({ bible, updatedAt: now() }).where(eq(schema.scenes.id, sceneId))
  await bumpSceneVersion(sceneId)
  const [scene] = await db.select().from(schema.scenes).where(eq(schema.scenes.id, sceneId))
  return scene ?? null
}

// ─── 分镜钉版 ────────────────────────────────────────────────────────────────

export async function getStoryboardPins(storyboardId: number) {
  const pins = await db.select().from(schema.storyboardAssetPins)
    .where(eq(schema.storyboardAssetPins.storyboardId, storyboardId))
    .orderBy(asc(schema.storyboardAssetPins.id))
  const enriched = []
  for (const pin of pins) {
    const version = await getAssetVersion(pin.assetVersionId)
    enriched.push({ ...pin, asset_version: version })
  }
  return enriched
}

async function insertPin(storyboardId: number, versionRow: typeof schema.assetVersions.$inferSelect, role: string) {
  const ts = now()
  const res = await db.insert(schema.storyboardAssetPins).values({
    storyboardId,
    assetVersionId: versionRow.id,
    role,
    ownerType: versionRow.ownerType,
    ownerId: versionRow.ownerId,
    slot: versionRow.slot,
    createdAt: ts,
    updatedAt: ts,
  })
  return getInsertId(res)
}

/**
 * 确保分镜已有 pins：已有则原样返回；没有则把当时各引用资产的当前版本钉入。
 * 引用来源：分镜 scene_id（场景主图）、storyboard_characters（造型卡优先，否则角色定妆主图）。
 * 尚无任何版本登记的资产不钉（生成时该资产自然无参考图，与原行为一致）。
 * 可传 explicitVersionIds：调用方在任务创建时显式给出的版本 id 列表，优先于自动取当前版。
 */
export async function ensureStoryboardPins(storyboardId: number, explicitVersionIds?: number[]) {
  const existing = await getStoryboardPins(storyboardId)
  if (existing.length) return existing

  if (explicitVersionIds?.length) {
    for (const vid of explicitVersionIds) {
      const v = await getAssetVersion(Number(vid))
      if (!v) throw new Error(`资产版本不存在：${vid}`)
      const role = v.ownerType === 'scene' ? 'scene' : v.ownerType
      await insertPin(storyboardId, v, role)
    }
    return getStoryboardPins(storyboardId)
  }

  const [sb] = await db.select().from(schema.storyboards).where(eq(schema.storyboards.id, storyboardId))
  if (!sb) throw new Error('分镜不存在')
  if (sb.sceneId) {
    const v = await getCurrentVersion('scene', sb.sceneId)
    if (v) await insertPin(storyboardId, v, 'scene')
  }
  const links = await db.select().from(schema.storyboardCharacters)
    .where(eq(schema.storyboardCharacters.storyboardId, storyboardId))
  for (const link of links) {
    if (link.stylingId) {
      const v = await getCurrentVersion('styling', link.stylingId)
      if (v) { await insertPin(storyboardId, v, 'styling'); continue }
    }
    const v = await getCurrentVersion('character', link.characterId)
    if (v) await insertPin(storyboardId, v, 'character')
  }
  // 第 3 单：道具锚点同步入钉版
  const propLinks = await db.select().from(schema.storyboardProps)
    .where(eq(schema.storyboardProps.storyboardId, storyboardId))
  for (const pl of propLinks) {
    const v = await getCurrentVersion('prop', pl.propId)
    if (v) await insertPin(storyboardId, v, 'prop')
  }
  return getStoryboardPins(storyboardId)
}

/**
 * 改钉：把分镜对某 (owner, slot) 的 pin 换成指定版本（必须显式调用）。
 * 该 owner 尚无 pin 时新增一条。返回更新后的 pins。
 */
export async function repinStoryboardAsset(storyboardId: number, assetVersionId: number) {
  const v = await getAssetVersion(assetVersionId)
  if (!v) throw new Error(`资产版本不存在：${assetVersionId}`)
  const role = v.ownerType === 'scene' ? 'scene' : v.ownerType
  const [existing] = await db.select().from(schema.storyboardAssetPins)
    .where(and(
      eq(schema.storyboardAssetPins.storyboardId, storyboardId),
      eq(schema.storyboardAssetPins.ownerType, v.ownerType),
      eq(schema.storyboardAssetPins.ownerId, v.ownerId),
      eq(schema.storyboardAssetPins.slot, v.slot),
    ))
  if (existing) {
    await db.update(schema.storyboardAssetPins)
      .set({ assetVersionId: v.id, role, updatedAt: now() })
      .where(eq(schema.storyboardAssetPins.id, existing.id))
  } else {
    await insertPin(storyboardId, v, role)
  }
  return getStoryboardPins(storyboardId)
}

/**
 * 按 pins 解析分镜的参考图路径列表（场景第一、角色/造型次之，去重）。
 * pins 为空时先 ensure（首次生成即钉版）；仍为空则返回空数组（调用方回退原组装）。
 */
export async function resolveStoryboardReferenceImages(storyboardId: number): Promise<{ pins: Awaited<ReturnType<typeof getStoryboardPins>>; referenceImages: string[] }> {
  const pins = await ensureStoryboardPins(storyboardId)
  const sorted = [...pins].sort((a, b) => (ROLE_ORDER[a.role] ?? 9) - (ROLE_ORDER[b.role] ?? 9) || a.id - b.id)
  const referenceImages: string[] = []
  for (const pin of sorted) {
    const path = pin.asset_version?.localPath
    if (path && !referenceImages.includes(path)) referenceImages.push(path)
  }
  return { pins, referenceImages }
}

/** 第 3 单：回读分镜已锁定的分镜图（优先 first_frame_image，其次 composed_image） */
export async function resolveStoryboardFrameImage(storyboardId: number): Promise<string | null> {
  const [sb] = await db.select({
    firstFrameImage: schema.storyboards.firstFrameImage,
    composedImage: schema.storyboards.composedImage,
  }).from(schema.storyboards).where(eq(schema.storyboards.id, storyboardId))
  if (!sb) return null
  return sb.firstFrameImage || sb.composedImage || null
}
