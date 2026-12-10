/**
 * 阶段 2 · 全剧圣经层 API
 * - /dramas/:id/bible：圣经查询（GET，无则返回 null）/ 创建更新（PUT）
 * - /dramas/:id/foreshadowings：伏笔台账列表（GET，可 ?status= 过滤）/ 新增（POST）/ 修改（PUT …/:fid）
 * - /episodes/:id/summary：本集摘要查询（GET，无则返回 null）
 */
import { Hono } from 'hono'
import { eq } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { success, created, badRequest, notFound } from '../utils/response.js'
import {
  createForeshadowing,
  getEpisodeSummary,
  getSeriesBible,
  listForeshadowings,
  updateForeshadowing,
  upsertSeriesBible,
} from '../services/series-bible.js'

export const bibleApp = new Hono()

async function dramaExists(id: number): Promise<boolean> {
  if (!Number.isSafeInteger(id) || id <= 0) return false
  const [row] = await db.select({ id: schema.dramas.id }).from(schema.dramas).where(eq(schema.dramas.id, id))
  return Boolean(row)
}

// GET /dramas/:id/bible — 查询全剧圣经（JSON 字段已解析）
bibleApp.get('/dramas/:id/bible', async (c) => {
  const dramaId = Number(c.req.param('id'))
  if (!(await dramaExists(dramaId))) return notFound(c, '剧目不存在')
  return success(c, await getSeriesBible(dramaId))
})

// PUT /dramas/:id/bible — 创建/更新全剧圣经（未传字段保留原值）
bibleApp.put('/dramas/:id/bible', async (c) => {
  const dramaId = Number(c.req.param('id'))
  if (!(await dramaExists(dramaId))) return notFound(c, '剧目不存在')
  const body = await c.req.json().catch(() => ({} as any))
  try {
    const row = await upsertSeriesBible(dramaId, {
      worldview: body.worldview,
      characterArcs: body.character_arcs ?? body.characterArcs,
      relationships: body.relationships,
      facts: body.facts,
    })
    return success(c, row)
  } catch (err: any) { return badRequest(c, err.message) }
})

// GET /dramas/:id/foreshadowings?status=planted|paid_off — 伏笔台账
bibleApp.get('/dramas/:id/foreshadowings', async (c) => {
  const dramaId = Number(c.req.param('id'))
  if (!(await dramaExists(dramaId))) return notFound(c, '剧目不存在')
  const status = c.req.query('status') || undefined
  if (status && status !== 'planted' && status !== 'paid_off') return badRequest(c, 'status 须为 planted/paid_off')
  return success(c, await listForeshadowings(dramaId, status))
})

// POST /dramas/:id/foreshadowings — 新增伏笔
bibleApp.post('/dramas/:id/foreshadowings', async (c) => {
  const dramaId = Number(c.req.param('id'))
  if (!(await dramaExists(dramaId))) return notFound(c, '剧目不存在')
  const body = await c.req.json().catch(() => ({} as any))
  try {
    const row = await createForeshadowing(dramaId, {
      description: body.description,
      plantedEpisodeId: body.planted_episode_id ? Number(body.planted_episode_id) : null,
      status: body.status || undefined,
      payoffEpisodeId: body.payoff_episode_id ? Number(body.payoff_episode_id) : null,
    })
    return created(c, row)
  } catch (err: any) { return badRequest(c, err.message) }
})

// PUT /dramas/:id/foreshadowings/:fid — 修改伏笔（含状态翻转回收）
bibleApp.put('/dramas/:id/foreshadowings/:fid', async (c) => {
  const dramaId = Number(c.req.param('id'))
  if (!(await dramaExists(dramaId))) return notFound(c, '剧目不存在')
  const fid = Number(c.req.param('fid'))
  const body = await c.req.json().catch(() => ({} as any))
  const [existing] = Number.isSafeInteger(fid) && fid > 0
    ? await db.select().from(schema.foreshadowings).where(eq(schema.foreshadowings.id, fid))
    : []
  if (!existing || existing.dramaId !== dramaId) return notFound(c, '伏笔不存在')
  try {
    const row = await updateForeshadowing(fid, {
      description: body.description,
      plantedEpisodeId: body.planted_episode_id !== undefined ? (body.planted_episode_id ? Number(body.planted_episode_id) : null) : undefined,
      status: body.status,
      payoffEpisodeId: body.payoff_episode_id !== undefined ? (body.payoff_episode_id ? Number(body.payoff_episode_id) : null) : undefined,
    })
    return success(c, row)
  } catch (err: any) { return badRequest(c, err.message) }
})

// GET /episodes/:id/summary — 本集摘要查询（key_facts 已解析）
bibleApp.get('/episodes/:id/summary', async (c) => {
  const episodeId = Number(c.req.param('id'))
  const [ep] = Number.isSafeInteger(episodeId) && episodeId > 0
    ? await db.select({ id: schema.episodes.id }).from(schema.episodes).where(eq(schema.episodes.id, episodeId))
    : []
  if (!ep) return notFound(c, '集不存在')
  return success(c, await getEpisodeSummary(episodeId))
})

export default bibleApp
