/**
 * 阶段 1 · 资产锁定层 API
 * - /asset-versions：版本登记与历史查询
 * - /storyboards/:id/asset-pins：分镜钉版查询 / 确保钉版 / 显式改钉 / 按 pins 解析参考图
 */
import { Hono } from 'hono'
import { success, created, badRequest } from '../utils/response.js'
import {
  ensureStoryboardPins,
  getAssetVersion,
  getStoryboardPins,
  listAssetVersions,
  registerAssetVersion,
  repinStoryboardAsset,
  resolveStoryboardReferenceImages,
  type AssetOwnerType,
} from '../services/asset-versions.js'

export const assetVersionsApp = new Hono()

// GET /asset-versions?owner_type=&owner_id=&slot= — 按 owner 列版本历史
assetVersionsApp.get('/', async (c) => {
  const ownerType = c.req.query('owner_type') || ''
  const ownerId = Number(c.req.query('owner_id'))
  const slot = c.req.query('slot') || undefined
  if (!ownerType || !Number.isSafeInteger(ownerId) || ownerId <= 0) {
    return badRequest(c, 'owner_type 与 owner_id 必填')
  }
  try {
    return success(c, await listAssetVersions(ownerType, ownerId, slot))
  } catch (err: any) { return badRequest(c, err.message) }
})

// GET /asset-versions/:id — 取指定版本
assetVersionsApp.get('/:id', async (c) => {
  const row = await getAssetVersion(Number(c.req.param('id')))
  if (!row) return badRequest(c, '资产版本不存在')
  return success(c, row)
})

// POST /asset-versions — 手动登记一个新版本（version 自动 +1）
assetVersionsApp.post('/', async (c) => {
  const body = await c.req.json()
  const ownerId = Number(body.owner_id ?? body.ownerId)
  const localPath = body.local_path ?? body.localPath
  if (!body.owner_type || !Number.isSafeInteger(ownerId) || ownerId <= 0 || !localPath) {
    return badRequest(c, 'owner_type、owner_id、local_path 必填')
  }
  try {
    const row = await registerAssetVersion({
      ownerType: body.owner_type as AssetOwnerType,
      ownerId,
      slot: body.slot || undefined,
      localPath: String(localPath),
      finalPrompt: body.final_prompt ?? body.finalPrompt ?? null,
      provider: body.provider ?? null,
      model: body.model ?? null,
      sourceTaskId: body.source_task_id ? Number(body.source_task_id) : null,
    })
    return created(c, row)
  } catch (err: any) { return badRequest(c, err.message) }
})

export const storyboardPinsApp = new Hono()

// GET /storyboards/:id/asset-pins — 查询分镜钉版（含版本明细）
storyboardPinsApp.get('/storyboards/:id/asset-pins', async (c) => {
  return success(c, await getStoryboardPins(Number(c.req.param('id'))))
})

// POST /storyboards/:id/asset-pins/ensure — 首次钉版（已有 pins 则原样返回）
storyboardPinsApp.post('/storyboards/:id/asset-pins/ensure', async (c) => {
  const body = await c.req.json().catch(() => ({} as any))
  const explicit = Array.isArray(body?.asset_version_ids) ? body.asset_version_ids.map(Number) : undefined
  try {
    return success(c, await ensureStoryboardPins(Number(c.req.param('id')), explicit))
  } catch (err: any) { return badRequest(c, err.message) }
})

// PUT /storyboards/:id/asset-pins — 改钉（显式换版本，留 updated_at）
storyboardPinsApp.put('/storyboards/:id/asset-pins', async (c) => {
  const body = await c.req.json()
  const versionId = Number(body.asset_version_id ?? body.assetVersionId)
  if (!Number.isSafeInteger(versionId) || versionId <= 0) return badRequest(c, 'asset_version_id 必填')
  try {
    return success(c, await repinStoryboardAsset(Number(c.req.param('id')), versionId))
  } catch (err: any) { return badRequest(c, err.message) }
})

// GET /storyboards/:id/resolve-references — 按 pins 解析参考图路径（无 pins 时先钉版）
storyboardPinsApp.get('/storyboards/:id/resolve-references', async (c) => {
  try {
    return success(c, await resolveStoryboardReferenceImages(Number(c.req.param('id'))))
  } catch (err: any) { return badRequest(c, err.message) }
})
