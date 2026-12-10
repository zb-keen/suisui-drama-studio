/**
 * 阶段 4 · 成本账本 —— 每个 sys_task 到达终态（成功/失败）都记一行账：
 * 失败抽卡照样花钱、照样入账；价格未知（价格表无匹配）时 cost=null 且 priced=false，
 * 绝不假装 0 元。单价来源为 price_book 表（service_type+provider+model 精确匹配优先，
 * 其次 provider 通配行 model=null）；视频按秒计价（quantity=时长秒），图片按次。
 *
 * 记账幂等：cost_ledger.sys_task_id 唯一，同一任务重复记账直接跳过。
 * 记账失败绝不影响生成主流程（内部全捕获，只记日志）。
 */
import { and, asc, eq } from 'drizzle-orm'
import { db, getInsertId, schema } from '../db/index.js'
import { now } from '../utils/response.js'

export interface PriceEntry {
  unit_price: number
  unit: 'per_task' | 'per_second'
  currency: string
}

/** 价格表查询：精确 model 优先，其次同 provider 通配（model 为空） */
export async function lookupPrice(serviceType: string, provider: string | null | undefined, model: string | null | undefined): Promise<PriceEntry | null> {
  if (!provider) return null
  const rows = await db.select().from(schema.priceBook)
    .where(and(eq(schema.priceBook.serviceType, serviceType), eq(schema.priceBook.provider, provider)))
  const exact = rows.find(r => r.model != null && r.model === model)
  const wildcard = rows.find(r => r.model == null)
  const hit = exact ?? wildcard
  if (!hit) return null
  return { unit_price: hit.unitPrice, unit: hit.unit === 'per_second' ? 'per_second' : 'per_task', currency: hit.currency }
}

/** 价格表写入（设置页/干跑注入假价格共用） */
export async function upsertPrice(input: {
  serviceType: string
  provider: string
  model?: string | null
  unitPrice: number
  unit?: 'per_task' | 'per_second'
  currency?: string
}) {
  const ts = now()
  const rows = await db.select().from(schema.priceBook)
    .where(and(eq(schema.priceBook.serviceType, input.serviceType), eq(schema.priceBook.provider, input.provider)))
  const existing = rows.find(r => (r.model ?? null) === (input.model ?? null))
  if (existing) {
    await db.update(schema.priceBook).set({
      unitPrice: input.unitPrice, unit: input.unit ?? 'per_task', currency: input.currency ?? 'CNY', updatedAt: ts,
    }).where(eq(schema.priceBook.id, existing.id))
    return existing.id
  }
  return getInsertId(await db.insert(schema.priceBook).values({
    serviceType: input.serviceType,
    provider: input.provider,
    model: input.model ?? null,
    unitPrice: input.unitPrice,
    unit: input.unit ?? 'per_task',
    currency: input.currency ?? 'CNY',
    createdAt: ts,
    updatedAt: ts,
  }))
}

function parseParams(raw: string | null | undefined): Record<string, any> {
  if (!raw) return {}
  try { return JSON.parse(raw) || {} } catch { return {} }
}

/**
 * 为一个已到达终态的 sys_task 记账。status 由调用方按任务终态传入（success/failed）。
 * 已记账则跳过（幂等）。返回账本行 id 或 null。
 */
export async function recordTaskCost(sysTaskId: number, status: 'success' | 'failed'): Promise<number | null> {
  try {
    const [existing] = await db.select({ id: schema.costLedger.id }).from(schema.costLedger)
      .where(eq(schema.costLedger.sysTaskId, sysTaskId))
    if (existing) return existing.id
    const [task] = await db.select().from(schema.sysTask).where(eq(schema.sysTask.id, sysTaskId))
    if (!task) return null

    let episodeId: number | null = null
    if (task.storyboardId) {
      const [sb] = await db.select({ episodeId: schema.storyboards.episodeId }).from(schema.storyboards)
        .where(eq(schema.storyboards.id, task.storyboardId))
      episodeId = sb?.episodeId ?? null
    }

    const price = await lookupPrice(task.type, task.provider, task.model)
    let quantity: number | null = null
    let cost: number | null = null
    if (price) {
      const params = parseParams(task.params)
      quantity = price.unit === 'per_second'
        ? Number(params.resultDuration ?? params.duration ?? 5) || 5
        : 1
      cost = Math.round(price.unit_price * quantity * 1e6) / 1e6
    }
    const id = getInsertId(await db.insert(schema.costLedger).values({
      sysTaskId: task.id,
      storyboardId: task.storyboardId ?? null,
      episodeId,
      dramaId: task.dramaId ?? null,
      provider: task.provider ?? null,
      model: task.model ?? null,
      unitPrice: price?.unit_price ?? null,
      quantity,
      cost,
      priced: price ? 1 : 0,
      status,
      createdAt: now(),
    }))
    return id
  } catch (err) {
    console.error(`[CostLedger] recordTaskCost(${sysTaskId}) failed:`, err)
    return null
  }
}

export interface EpisodeCosts {
  episode_id: number
  items: {
    id: number
    sys_task_id: number
    storyboard_id: number | null
    provider: string | null
    model: string | null
    unit_price: number | null
    quantity: number | null
    cost: number | null
    priced: boolean
    status: string
    created_at: string
  }[]
  /** 已定价行的成本合计（未定价行不计入，另以 unpriced_count 显名） */
  total_cost: number
  unpriced_count: number
  passed_storyboards: number
  /** 集总成本 ÷ 已过审镜数；无过审镜时为 null 并在 note 注明 */
  cost_per_passed: number | null
  note: string | null
}

/** 集成本汇总：逐镜明细 + 集总成本 + 每过审镜成本 */
export async function getEpisodeCosts(episodeId: number): Promise<EpisodeCosts> {
  const rows = await db.select().from(schema.costLedger)
    .where(eq(schema.costLedger.episodeId, episodeId))
    .orderBy(asc(schema.costLedger.id))
  const sbs = await db.select({ qcStatus: schema.storyboards.qcStatus }).from(schema.storyboards)
    .where(eq(schema.storyboards.episodeId, episodeId))
  const passed = sbs.filter(s => s.qcStatus === 'passed').length
  const total = rows.reduce((sum, r) => sum + (r.priced && r.cost != null ? r.cost : 0), 0)
  const roundedTotal = Math.round(total * 1e6) / 1e6
  return {
    episode_id: episodeId,
    items: rows.map(r => ({
      id: r.id,
      sys_task_id: r.sysTaskId,
      storyboard_id: r.storyboardId,
      provider: r.provider,
      model: r.model,
      unit_price: r.unitPrice,
      quantity: r.quantity,
      cost: r.cost,
      priced: r.priced === 1,
      status: r.status,
      created_at: r.createdAt,
    })),
    total_cost: roundedTotal,
    unpriced_count: rows.filter(r => !r.priced).length,
    passed_storyboards: passed,
    cost_per_passed: passed > 0 ? Math.round((roundedTotal / passed) * 1e6) / 1e6 : null,
    note: passed > 0 ? null : '本集暂无已过审分镜，每过审镜成本无法计算（返回 null）',
  }
}

/** 集已定价成本合计（供 pipeline 预算上限判断） */
export async function getEpisodePricedTotal(episodeId: number): Promise<number> {
  const costs = await getEpisodeCosts(episodeId)
  return costs.total_cost
}

export const DEFAULT_PRICE_BOOK: ReadonlyArray<{
  serviceType: string
  provider: string
  model: string | null
  unitPrice: number
  unit: 'per_task' | 'per_second'
  currency: string
}> = [
  { serviceType: 'video', provider: 'dashscope', model: 'wan2.6-r2v', unitPrice: 0.6, unit: 'per_second', currency: 'CNY' },
  { serviceType: 'video', provider: 'dashscope', model: null, unitPrice: 0.6, unit: 'per_second', currency: 'CNY' },
  { serviceType: 'image', provider: 'dashscope', model: 'wanx2.1-t2i-turbo', unitPrice: 0.2, unit: 'per_task', currency: 'CNY' },
  { serviceType: 'image', provider: 'dashscope', model: null, unitPrice: 0.2, unit: 'per_task', currency: 'CNY' },
  { serviceType: 'tts', provider: 'dashscope', model: null, unitPrice: 0.02, unit: 'per_second', currency: 'CNY' },
  { serviceType: 'tts', provider: 'cosyvoice', model: null, unitPrice: 0.02, unit: 'per_second', currency: 'CNY' },
  { serviceType: 'tts', provider: 'elevenlabs', model: null, unitPrice: 0.05, unit: 'per_second', currency: 'CNY' },
]

/** 第 2 单：落地默认价格表（幂等，已存在同 serviceType+provider+model 不覆盖） */
export async function seedDefaultPriceBook(): Promise<number> {
  let inserted = 0
  for (const item of DEFAULT_PRICE_BOOK) {
    const rows = await db.select().from(schema.priceBook)
      .where(and(eq(schema.priceBook.serviceType, item.serviceType), eq(schema.priceBook.provider, item.provider)))
    const exists = rows.some(r => (r.model ?? null) === item.model)
    if (!exists) {
      await upsertPrice(item)
      inserted++
    }
  }
  return inserted
}

/**
 * 第 2 单：TTS 逐句合成入账。
 * 为每条实际执行的 TTS 合成落一条 type='tts' 的 sys_task 并复用 recordTaskCost：
 * - price_book 有定价时按单价×时长（或按次）精确入账；
 * - price_book 无定价时记 priced=0, cost=null（绝不记 0 元假账）。
 */
export async function recordTtsCost(input: {
  lineId?: number | null
  storyboardId: number
  episodeId: number
  dramaId: number
  provider: string
  voiceId: string
  durationSec: number | null
  status: 'success' | 'failed'
}): Promise<number | null> {
  try {
    const ts = now()
    const sysTaskId = getInsertId(await db.insert(schema.sysTask).values({
      type: 'tts',
      provider: input.provider,
      model: input.voiceId,
      status: input.status === 'success' ? 'completed' : 'failed',
      stage: input.status === 'success' ? 'completed' : 'failed',
      storyboardId: input.storyboardId,
      dramaId: input.dramaId,
      params: JSON.stringify({
        lineId: input.lineId ?? null,
        episodeId: input.episodeId,
        duration: input.durationSec ?? 1,
        resultDuration: input.durationSec ?? 1,
      }),
      createdAt: ts,
      updatedAt: ts,
    }))
    return await recordTaskCost(sysTaskId, input.status)
  } catch (err) {
    console.error('[CostLedger] recordTtsCost failed:', err)
    return null
  }
}

export interface BudgetCheckResult {
  ok: boolean
  reason?: string
  costs: EpisodeCosts
}

/**
 * 第 2 单：fail-closed 预算闸门。
 * 1) 存在未定价记录（unpriced_count > 0）→ 一律拒绝放行（禁止 0 元假账绕过预算）；
 * 2) 已定价合计 >= budget → 拒绝放行。
 */
export async function checkEpisodeBudget(episodeId: number, budget: number): Promise<BudgetCheckResult> {
  const costs = await getEpisodeCosts(episodeId)
  if (costs.unpriced_count > 0) {
    return {
      ok: false,
      costs,
      reason: `成本账本存在 ${costs.unpriced_count} 笔未定价记录（price_book 缺失），按 fail-closed 原则阻断继续发车`,
    }
  }
  if (costs.total_cost >= budget) {
    return {
      ok: false,
      costs,
      reason: `集成本账本已达预算上限：已花 ${costs.total_cost} ≥ 预算 ${budget}`,
    }
  }
  return { ok: true, costs }
}
