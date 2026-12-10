/**
 * 阶段 3 · 配音体系层 —— 角色声音档案（定嗓）服务
 *
 * 每角色一行（character_voices.character_id 唯一）：voice 绑定（provider + voice_id）、
 * 参数 JSON（语速/音高/情绪等）与 locked 锁定标志、试镜记录（audition_records，可空占位）。
 * 锁定语义：locked=1 后 provider / voice_id / params 任一变更都会被拦下，
 * 必须先显式解锁（unlockCharacterVoice 或 upsert 时传 unlock=true）才能改绑；
 * 每次变更刷新 updated_at 留痕。全剧合成只引用该绑定（见 episode-tts.ts）。
 */
import { eq } from 'drizzle-orm'
import { db, getInsertId, schema } from '../db/index.js'
import { now } from '../utils/response.js'

export interface VoiceParams {
  speed?: number
  pitch?: number
  emotion?: string
  [key: string]: unknown
}

export interface CharacterVoiceView {
  id: number
  character_id: number
  provider: string
  voice_id: string
  params: VoiceParams | null
  locked: boolean
  audition_records: unknown[] | null
  created_at: string
  updated_at: string
}

type VoiceRow = typeof schema.characterVoices.$inferSelect

function parseJson<T>(raw: string | null | undefined): T | null {
  if (!raw) return null
  try { return JSON.parse(raw) as T } catch { return null }
}

function toView(row: VoiceRow): CharacterVoiceView {
  return {
    id: row.id,
    character_id: row.characterId,
    provider: row.provider,
    voice_id: row.voiceId,
    params: parseJson<VoiceParams>(row.params),
    locked: row.locked === 1,
    audition_records: parseJson<unknown[]>(row.auditionRecords),
    created_at: row.createdAt,
    updated_at: row.updatedAt,
  }
}

async function getVoiceRow(characterId: number): Promise<VoiceRow | null> {
  const [row] = await db.select().from(schema.characterVoices)
    .where(eq(schema.characterVoices.characterId, characterId))
  return row ?? null
}

/** 查询角色声音档案，无则 null */
export async function getCharacterVoice(characterId: number): Promise<CharacterVoiceView | null> {
  const row = await getVoiceRow(characterId)
  return row ? toView(row) : null
}

export interface UpsertVoiceInput {
  provider: string
  voiceId: string
  params?: VoiceParams | null
  locked?: boolean
  auditionRecords?: unknown[] | null
  /** 显式解锁改绑：为 true 时允许在同一次调用里先解锁再改绑 */
  unlock?: boolean
}

/**
 * 创建/更新声音档案。已锁定且未显式解锁时，provider/voice_id/params 任一与现值不同即抛错；
 * 仅切换 locked 标志（锁定/保持同绑定）不算改绑。
 */
export async function upsertCharacterVoice(characterId: number, input: UpsertVoiceInput): Promise<CharacterVoiceView> {
  const provider = String(input.provider || '').trim()
  const voiceId = String(input.voiceId || '').trim()
  if (!provider) throw new Error('provider 必填')
  if (!voiceId) throw new Error('voice_id 必填')
  const paramsJson = input.params === undefined ? undefined : JSON.stringify(input.params ?? null)
  const auditionJson = input.auditionRecords === undefined ? undefined : JSON.stringify(input.auditionRecords ?? null)

  const existing = await getVoiceRow(characterId)
  const ts = now()
  if (!existing) {
    const res = await db.insert(schema.characterVoices).values({
      characterId,
      provider,
      voiceId,
      params: paramsJson ?? null,
      locked: input.locked ? 1 : 0,
      auditionRecords: auditionJson ?? null,
      createdAt: ts,
      updatedAt: ts,
    })
    const [row] = await db.select().from(schema.characterVoices).where(eq(schema.characterVoices.id, getInsertId(res)))
    return toView(row)
  }

  if (existing.locked === 1 && !input.unlock) {
    const bindingChanged = existing.provider !== provider || existing.voiceId !== voiceId
    const paramsChanged = paramsJson !== undefined && paramsJson !== (existing.params ?? 'null')
    if (bindingChanged || paramsChanged) {
      throw new Error('声音档案已锁定：改绑/改参数必须先显式解锁（POST /characters/:id/voice/unlock 或传 unlock=true）')
    }
  }

  await db.update(schema.characterVoices).set({
    provider,
    voiceId,
    ...(paramsJson !== undefined ? { params: paramsJson } : {}),
    ...(auditionJson !== undefined ? { auditionRecords: auditionJson } : {}),
    ...(input.locked !== undefined ? { locked: input.locked ? 1 : 0 } : {}),
    updatedAt: ts,
  }).where(eq(schema.characterVoices.id, existing.id))
  const [row] = await db.select().from(schema.characterVoices).where(eq(schema.characterVoices.id, existing.id))
  return toView(row)
}

/** 显式解锁：locked=0 并刷新 updated_at 留痕，之后才可改绑 */
export async function unlockCharacterVoice(characterId: number): Promise<CharacterVoiceView> {
  const existing = await getVoiceRow(characterId)
  if (!existing) throw new Error('角色尚无声音档案')
  await db.update(schema.characterVoices)
    .set({ locked: 0, updatedAt: now() })
    .where(eq(schema.characterVoices.id, existing.id))
  const [row] = await db.select().from(schema.characterVoices).where(eq(schema.characterVoices.id, existing.id))
  return toView(row)
}

/** 删除声音档案（硬删除；合成台词行保留当时的 voice 快照不受影响） */
export async function deleteCharacterVoice(characterId: number): Promise<boolean> {
  const existing = await getVoiceRow(characterId)
  if (!existing) return false
  await db.delete(schema.characterVoices).where(eq(schema.characterVoices.id, existing.id))
  return true
}
