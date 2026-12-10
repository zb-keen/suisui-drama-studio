/**
 * 阶段 3 · 配音体系层 API（服务层薄封装，全部逻辑在 services/，可被编排器无头调用）
 * - GET    /characters/:id/voice            角色声音档案（无则 data=null）
 * - PUT    /characters/:id/voice            创建/更新定嗓（锁定后改绑须 unlock 或先解锁）
 * - POST   /characters/:id/voice/unlock     显式解锁（留 updated_at）
 * - DELETE /characters/:id/voice            删除声音档案
 * - POST   /episodes/:id/tts/synthesize     按集批量合成逐句音频（body 可传 provider 覆盖默认）
 * - GET    /episodes/:id/lines              本集逐句台词与音频资产挂接
 * - GET    /episodes/:id/subtitles/aligned  按句对齐字幕（cues + SRT 文本；未合成完返回 404 提示）
 */
import { Hono } from 'hono'
import { eq } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { success, created, badRequest, notFound } from '../utils/response.js'
import {
  deleteCharacterVoice,
  getCharacterVoice,
  unlockCharacterVoice,
  upsertCharacterVoice,
} from '../services/character-voices.js'
import { listEpisodeLines, synthesizeEpisodeAudio, getEpisodeAlignedCues } from '../services/episode-tts.js'
import { formatSrt } from '../services/subtitle.js'

export const voicesApp = new Hono()

async function characterExists(id: number): Promise<boolean> {
  if (!Number.isSafeInteger(id) || id <= 0) return false
  const [row] = await db.select({ id: schema.characters.id }).from(schema.characters).where(eq(schema.characters.id, id))
  return Boolean(row)
}

async function episodeExists(id: number): Promise<boolean> {
  if (!Number.isSafeInteger(id) || id <= 0) return false
  const [row] = await db.select({ id: schema.episodes.id }).from(schema.episodes).where(eq(schema.episodes.id, id))
  return Boolean(row)
}

voicesApp.get('/characters/:id/voice', async (c) => {
  const characterId = Number(c.req.param('id'))
  if (!(await characterExists(characterId))) return notFound(c, '角色不存在')
  return success(c, await getCharacterVoice(characterId))
})

voicesApp.put('/characters/:id/voice', async (c) => {
  const characterId = Number(c.req.param('id'))
  if (!(await characterExists(characterId))) return notFound(c, '角色不存在')
  const body = await c.req.json().catch(() => ({} as any))
  const existed = await getCharacterVoice(characterId)
  try {
    const row = await upsertCharacterVoice(characterId, {
      provider: body.provider,
      voiceId: body.voice_id ?? body.voiceId,
      params: body.params,
      locked: body.locked === undefined ? undefined : Boolean(body.locked),
      auditionRecords: body.audition_records ?? body.auditionRecords,
      unlock: Boolean(body.unlock),
    })
    return existed ? success(c, row) : created(c, row)
  } catch (err: any) { return badRequest(c, err.message) }
})

voicesApp.post('/characters/:id/voice/unlock', async (c) => {
  const characterId = Number(c.req.param('id'))
  if (!(await characterExists(characterId))) return notFound(c, '角色不存在')
  try {
    return success(c, await unlockCharacterVoice(characterId))
  } catch (err: any) { return badRequest(c, err.message) }
})

voicesApp.delete('/characters/:id/voice', async (c) => {
  const characterId = Number(c.req.param('id'))
  if (!(await characterExists(characterId))) return notFound(c, '角色不存在')
  const removed = await deleteCharacterVoice(characterId)
  if (!removed) return notFound(c, '角色尚无声音档案')
  return success(c, { deleted: true })
})

voicesApp.post('/episodes/:id/tts/synthesize', async (c) => {
  const episodeId = Number(c.req.param('id'))
  if (!(await episodeExists(episodeId))) return notFound(c, '集不存在')
  const body = await c.req.json().catch(() => ({} as any))
  try {
    return success(c, await synthesizeEpisodeAudio(episodeId, body.provider || undefined))
  } catch (err: any) { return badRequest(c, err.message) }
})

voicesApp.get('/episodes/:id/lines', async (c) => {
  const episodeId = Number(c.req.param('id'))
  if (!(await episodeExists(episodeId))) return notFound(c, '集不存在')
  return success(c, await listEpisodeLines(episodeId))
})

voicesApp.get('/episodes/:id/subtitles/aligned', async (c) => {
  const episodeId = Number(c.req.param('id'))
  if (!(await episodeExists(episodeId))) return notFound(c, '集不存在')
  const cues = await getEpisodeAlignedCues(episodeId)
  if (!cues) return notFound(c, '本集逐句音频尚未全部合成，暂无对齐字幕（请先 POST /episodes/:id/tts/synthesize）')
  return success(c, { cues, srt: formatSrt(cues) })
})

export default voicesApp
