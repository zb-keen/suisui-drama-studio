/**
 * 阶段 2 · 全剧圣经层服务
 *
 * - 全剧圣经（series_bibles，每剧一行）：世界观 / 人物弧光（JSON）/ 人物关系（JSON）/
 *   已发生事实（JSON 字符串数组，只追加不改写历史）。
 * - 伏笔台账（foreshadowings）：planted（已埋未回收）→ paid_off（已回收），
 *   记录埋设集与回收集；每集自动摘要会同步追加/翻转本台账。
 * - 每集摘要（episode_summaries，每集一行）：成片后由 episode-summary 服务回写。
 *
 * 对外返回的行把 JSON 文本字段解析为结构化值（character_arcs / relationships / facts / key_facts）。
 */
import { and, asc, eq } from 'drizzle-orm'
import { db, getInsertId, schema } from '../db/index.js'
import { now } from '../utils/response.js'

type BibleRow = typeof schema.seriesBibles.$inferSelect
type ForeshadowingRow = typeof schema.foreshadowings.$inferSelect
type SummaryRow = typeof schema.episodeSummaries.$inferSelect

export type ForeshadowingStatus = 'planted' | 'paid_off'

function parseJson(raw: string | null | undefined, fallback: any): any {
  if (!raw) return fallback
  try { return JSON.parse(raw) } catch { return fallback }
}

/** JSON 字段入参归一：对象/数组直接序列化；字符串须是合法 JSON，否则报错 */
function stringifyJsonField(input: unknown, field: string): string | null {
  if (input === undefined || input === null || input === '') return null
  if (typeof input === 'string') {
    try { return JSON.stringify(JSON.parse(input)) } catch { throw new Error(`${field} 必须是合法 JSON`) }
  }
  return JSON.stringify(input)
}

/** facts 入参归一：必须是字符串数组 */
function stringifyFacts(input: unknown): string {
  if (input === undefined || input === null) return JSON.stringify([])
  let arr: any = input
  if (typeof input === 'string') {
    try { arr = JSON.parse(input) } catch { throw new Error('facts 必须是 JSON 字符串数组') }
  }
  if (!Array.isArray(arr)) throw new Error('facts 必须是字符串数组')
  return JSON.stringify(arr.map((f: any) => String(f)))
}

export function presentBible(row: BibleRow | null) {
  if (!row) return null
  return {
    ...row,
    character_arcs: parseJson(row.characterArcs, null),
    relationships: parseJson(row.relationships, null),
    facts: parseJson(row.facts, []) as string[],
    decision_log: parseJson(row.decisionLog, []) as BibleDecisionLogEntry[],
  }
}

/** 审美门决断日志条目（阶段 5）：谁、何时、哪道门、结论、意见——只追加 */
export interface BibleDecisionLogEntry {
  gate_id: number
  gate_type: string
  round: number
  drama_id: number
  episode_id: number | null
  decision: string // approved | approved_with_notes | rejected
  by: string
  notes: string | null
  at: string
}

/** 向圣经决断日志追加一条（审美门每次决断回写）；圣经不存在时先建空圣经承载 */
export async function appendBibleDecisionLog(dramaId: number, entry: BibleDecisionLogEntry): Promise<BibleDecisionLogEntry[]> {
  let row = await getSeriesBibleRow(dramaId)
  if (!row) {
    await upsertSeriesBible(dramaId, {})
    row = await getSeriesBibleRow(dramaId)
  }
  const current = parseJson(row!.decisionLog, []) as BibleDecisionLogEntry[]
  const merged = [...current, entry]
  await db.update(schema.seriesBibles)
    .set({ decisionLog: JSON.stringify(merged), updatedAt: now() })
    .where(eq(schema.seriesBibles.id, row!.id))
  return merged
}

export function presentSummary(row: SummaryRow | null) {
  if (!row) return null
  return { ...row, key_facts: parseJson(row.keyFacts, []) as string[] }
}

// ─── 全剧圣经 ────────────────────────────────────────────────────────────────

export async function getSeriesBibleRow(dramaId: number): Promise<BibleRow | null> {
  const [row] = await db.select().from(schema.seriesBibles).where(eq(schema.seriesBibles.dramaId, dramaId))
  return row ?? null
}

export async function getSeriesBible(dramaId: number) {
  return presentBible(await getSeriesBibleRow(dramaId))
}

export interface BibleInput {
  worldview?: string | null
  characterArcs?: unknown
  relationships?: unknown
  facts?: unknown
}

/** 创建或更新全剧圣经（drama_id 唯一）；未传的字段在更新时保留原值 */
export async function upsertSeriesBible(dramaId: number, input: BibleInput) {
  const existing = await getSeriesBibleRow(dramaId)
  const ts = now()
  if (!existing) {
    const res = await db.insert(schema.seriesBibles).values({
      dramaId,
      worldview: input.worldview ?? null,
      characterArcs: stringifyJsonField(input.characterArcs, 'character_arcs'),
      relationships: stringifyJsonField(input.relationships, 'relationships'),
      facts: stringifyFacts(input.facts),
      createdAt: ts,
      updatedAt: ts,
    })
    const id = getInsertId(res)
    const [row] = await db.select().from(schema.seriesBibles).where(eq(schema.seriesBibles.id, id))
    return presentBible(row)
  }
  await db.update(schema.seriesBibles).set({
    worldview: input.worldview !== undefined ? input.worldview : existing.worldview,
    characterArcs: input.characterArcs !== undefined ? stringifyJsonField(input.characterArcs, 'character_arcs') : existing.characterArcs,
    relationships: input.relationships !== undefined ? stringifyJsonField(input.relationships, 'relationships') : existing.relationships,
    facts: input.facts !== undefined ? stringifyFacts(input.facts) : existing.facts,
    updatedAt: ts,
  }).where(eq(schema.seriesBibles.id, existing.id))
  return getSeriesBible(dramaId)
}

/** 向圣经 facts 追加新事实（去重保序）；圣经不存在时先建空圣经承载 */
export async function appendBibleFacts(dramaId: number, newFacts: string[]): Promise<string[]> {
  const clean = (newFacts || []).map(f => String(f).trim()).filter(Boolean)
  if (!clean.length) {
    const bible = await getSeriesBible(dramaId)
    return bible?.facts ?? []
  }
  let row = await getSeriesBibleRow(dramaId)
  if (!row) {
    await upsertSeriesBible(dramaId, {})
    row = await getSeriesBibleRow(dramaId)
  }
  const current = parseJson(row!.facts, []) as string[]
  const merged = [...current]
  for (const f of clean) if (!merged.includes(f)) merged.push(f)
  await db.update(schema.seriesBibles)
    .set({ facts: JSON.stringify(merged), updatedAt: now() })
    .where(eq(schema.seriesBibles.id, row!.id))
  return merged
}

// ─── 伏笔台账 ────────────────────────────────────────────────────────────────

export async function listForeshadowings(dramaId: number, status?: string): Promise<ForeshadowingRow[]> {
  const conds = [eq(schema.foreshadowings.dramaId, dramaId)]
  if (status) conds.push(eq(schema.foreshadowings.status, status))
  return db.select().from(schema.foreshadowings)
    .where(and(...conds))
    .orderBy(asc(schema.foreshadowings.id))
}

function assertStatus(value: string): asserts value is ForeshadowingStatus {
  if (value !== 'planted' && value !== 'paid_off') {
    throw new Error(`status 无效：${value}（须为 planted/paid_off）`)
  }
}

export async function createForeshadowing(dramaId: number, input: {
  description: string
  plantedEpisodeId?: number | null
  status?: string
  payoffEpisodeId?: number | null
}) {
  const description = String(input.description || '').trim()
  if (!description) throw new Error('description 必填')
  const status = input.status || 'planted'
  assertStatus(status)
  const ts = now()
  const res = await db.insert(schema.foreshadowings).values({
    dramaId,
    description,
    plantedEpisodeId: input.plantedEpisodeId ?? null,
    status,
    payoffEpisodeId: input.payoffEpisodeId ?? null,
    createdAt: ts,
    updatedAt: ts,
  })
  const id = getInsertId(res)
  const [row] = await db.select().from(schema.foreshadowings).where(eq(schema.foreshadowings.id, id))
  return row
}

export async function updateForeshadowing(id: number, input: {
  description?: string
  plantedEpisodeId?: number | null
  status?: string
  payoffEpisodeId?: number | null
}) {
  const [existing] = await db.select().from(schema.foreshadowings).where(eq(schema.foreshadowings.id, id))
  if (!existing) throw new Error('伏笔不存在')
  if (input.status !== undefined) assertStatus(input.status)
  await db.update(schema.foreshadowings).set({
    description: input.description !== undefined ? String(input.description).trim() : existing.description,
    plantedEpisodeId: input.plantedEpisodeId !== undefined ? input.plantedEpisodeId : existing.plantedEpisodeId,
    status: input.status !== undefined ? input.status : existing.status,
    payoffEpisodeId: input.payoffEpisodeId !== undefined ? input.payoffEpisodeId : existing.payoffEpisodeId,
    updatedAt: now(),
  }).where(eq(schema.foreshadowings.id, id))
  const [row] = await db.select().from(schema.foreshadowings).where(eq(schema.foreshadowings.id, id))
  return row
}

/** 按描述或 id 找一条未回收伏笔并翻转为 paid_off（自动摘要回写用）；未命中返回 null */
export async function payoffForeshadowing(dramaId: number, ref: string | number | { id?: number; description?: string }, payoffEpisodeId: number) {
  const planted = await listForeshadowings(dramaId, 'planted')
  let target: ForeshadowingRow | undefined
  if (typeof ref === 'number') {
    target = planted.find(f => f.id === ref)
  } else if (typeof ref === 'string') {
    const asNum = Number(ref)
    if (Number.isSafeInteger(asNum) && String(asNum) === ref.trim()) target = planted.find(f => f.id === asNum)
    if (!target) target = planted.find(f => f.description === ref.trim())
  } else if (ref && typeof ref === 'object') {
    if (ref.id) target = planted.find(f => f.id === Number(ref.id))
    if (!target && ref.description) target = planted.find(f => f.description === String(ref.description).trim())
  }
  if (!target) return null
  return updateForeshadowing(target.id, { status: 'paid_off', payoffEpisodeId })
}

// ─── 每集摘要 ────────────────────────────────────────────────────────────────

export async function getEpisodeSummaryRow(episodeId: number): Promise<SummaryRow | null> {
  const [row] = await db.select().from(schema.episodeSummaries).where(eq(schema.episodeSummaries.episodeId, episodeId))
  return row ?? null
}

export async function getEpisodeSummary(episodeId: number) {
  return presentSummary(await getEpisodeSummaryRow(episodeId))
}

/** 写入/覆盖某集摘要（episode_id 唯一） */
export async function upsertEpisodeSummary(episodeId: number, input: { summary: string; keyFacts: string[]; source: 'auto' | 'manual' }) {
  const existing = await getEpisodeSummaryRow(episodeId)
  const keyFacts = JSON.stringify((input.keyFacts || []).map(f => String(f)))
  if (!existing) {
    await db.insert(schema.episodeSummaries).values({
      episodeId,
      summary: input.summary,
      keyFacts,
      source: input.source,
      createdAt: now(),
    })
  } else {
    await db.update(schema.episodeSummaries)
      .set({ summary: input.summary, keyFacts, source: input.source })
      .where(eq(schema.episodeSummaries.id, existing.id))
  }
  return getEpisodeSummary(episodeId)
}
