/**
 * 阶段 4 · 质检与批量编排层 REST 入口（与 CLI 共用同一 runner/服务层）：
 * - GET  /episodes/:id/preflight        生成前校验逐项结果
 * - PUT  /storyboards/:id/qc            人工质检（审美检查点判定落点）
 * - GET  /episodes/:id/qc               本集质检汇总
 * - GET  /episodes/:id/costs            成本账本：逐镜明细 + 集总成本 + 每过审镜成本
 * - POST /price-book                    价格表单价登记
 * - POST /batch/generation              跨集批量生成排队（建批即推进；POST /batch/:id/run 续跑）
 * - GET  /batch/:id                     批量 rollup 状态
 * - POST /pipeline/episodes/:id/run     Agent 无头驾驶启动（已有进度从第一个未完成步续跑）
 * - GET  /pipeline/runs/:id             run 状态（含双模式 mode/paused/检查点/日志）
 * - POST /pipeline/runs/:id/pause       暂停自动驾驶（可 takeover 人工接管）
 * - POST /pipeline/runs/:id/resume      交回自动驾驶（检查点须 approve=true）
 */
import { Hono } from 'hono'
import { eq } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { success, created, badRequest, notFound } from '../utils/response.js'
import { preflightEpisode } from '../services/preflight.js'
import { getEpisodeQcSummary, setManualStoryboardQc } from '../services/storyboard-qc.js'
import { getEpisodeCosts, upsertPrice } from '../services/cost-ledger.js'
import { createBatch, getBatch, runBatch } from '../services/batch.js'
import {
  getLatestRunForEpisode, getPipelineRun, pausePipeline, resumePipeline, startEpisodePipeline,
} from '../services/pipeline.js'
import { productionExecutors } from '../services/pipeline-executors.js'

export const stage4App = new Hono()

stage4App.get('/episodes/:id/preflight', async c => {
  const episodeId = Number(c.req.param('id'))
  const [episode] = await db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId))
  if (!episode) return notFound(c, '集不存在')
  const kind = c.req.query('kind') === 'image' ? 'image' : 'video'
  return success(c, await preflightEpisode(episodeId, kind))
})

stage4App.put('/storyboards/:id/qc', async c => {
  const storyboardId = Number(c.req.param('id'))
  const body = await c.req.json().catch(() => ({} as any))
  const status = body?.status ?? body?.qc_status
  if (status !== 'passed' && status !== 'rejected') return badRequest(c, 'status 必须为 passed 或 rejected')
  try {
    const sb = await setManualStoryboardQc(storyboardId, status, body?.reason ?? body?.qc_reason)
    return success(c, {
      id: sb.id, qc_status: sb.qcStatus, qc_reason: sb.qcReason, qc_source: sb.qcSource, qc_at: sb.qcAt,
    })
  } catch (err: any) {
    return badRequest(c, err.message)
  }
})

stage4App.get('/episodes/:id/qc', async c => {
  const episodeId = Number(c.req.param('id'))
  const [episode] = await db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId))
  if (!episode) return notFound(c, '集不存在')
  return success(c, await getEpisodeQcSummary(episodeId))
})

stage4App.get('/episodes/:id/costs', async c => {
  const episodeId = Number(c.req.param('id'))
  const [episode] = await db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId))
  if (!episode) return notFound(c, '集不存在')
  return success(c, await getEpisodeCosts(episodeId))
})

stage4App.post('/price-book', async c => {
  const body = await c.req.json().catch(() => ({} as any))
  if (!body?.service_type || !body?.provider || typeof body?.unit_price !== 'number') {
    return badRequest(c, '需要 service_type、provider 与数值 unit_price')
  }
  const id = await upsertPrice({
    serviceType: body.service_type,
    provider: body.provider,
    model: body.model ?? null,
    unitPrice: body.unit_price,
    unit: body.unit === 'per_second' ? 'per_second' : 'per_task',
    currency: body.currency ?? 'CNY',
  })
  return created(c, { id })
})

stage4App.post('/batch/generation', async c => {
  const body = await c.req.json().catch(() => ({} as any))
  try {
    const job = await createBatch({
      dramaId: body?.drama_id != null ? Number(body.drama_id) : undefined,
      episodeIds: Array.isArray(body?.episode_ids) ? body.episode_ids.map(Number) : undefined,
      title: body?.title,
    })
    if (!job) return badRequest(c, '批量任务创建失败')
    // 建批即推进（与 POST /batch/:id/run 续跑共用同一 runBatch；恢复只续不重生）
    const driven = await runBatch(job.id)
    return created(c, driven)
  } catch (err: any) {
    return badRequest(c, err.message)
  }
})

stage4App.get('/batch/:id', async c => {
  const job = await getBatch(Number(c.req.param('id')))
  if (!job) return notFound(c, '批量任务不存在')
  return success(c, job)
})

stage4App.post('/batch/:id/run', async c => {
  try {
    return success(c, await runBatch(Number(c.req.param('id'))))
  } catch (err: any) {
    return badRequest(c, err.message)
  }
})

// ─── Pipeline 双驱动入口 ──────────────────────────────────────────────────────

stage4App.post('/pipeline/episodes/:id/run', async c => {
  const episodeId = Number(c.req.param('id'))
  const body = await c.req.json().catch(() => ({} as any))
  try {
    const run = await startEpisodePipeline(episodeId, productionExecutors, {
      maxStoryboardRetries: body?.max_storyboard_retries != null ? Number(body.max_storyboard_retries) : undefined,
      episodeBudget: body?.episode_budget != null ? Number(body.episode_budget) : undefined,
      storyboardGateAllEpisodes: body?.storyboard_gate_all_episodes === true ? true : undefined,
    })
    return created(c, run)
  } catch (err: any) {
    return badRequest(c, err.message)
  }
})

stage4App.get('/pipeline/episodes/:id/run', async c => {
  const run = await getLatestRunForEpisode(Number(c.req.param('id')))
  if (!run) return notFound(c, '该集暂无 pipeline run')
  return success(c, run)
})

stage4App.get('/pipeline/runs/:id', async c => {
  try {
    return success(c, await getPipelineRun(Number(c.req.param('id'))))
  } catch (err: any) {
    return notFound(c, err.message)
  }
})

stage4App.post('/pipeline/runs/:id/pause', async c => {
  const body = await c.req.json().catch(() => ({} as any))
  try {
    const run = await pausePipeline(Number(c.req.param('id')), body?.by || 'user', body?.takeover === true)
    return success(c, run)
  } catch (err: any) {
    return badRequest(c, err.message)
  }
})

stage4App.post('/pipeline/runs/:id/resume', async c => {
  const body = await c.req.json().catch(() => ({} as any))
  try {
    const run = await resumePipeline(Number(c.req.param('id')), productionExecutors, {
      approve: body?.approve === true,
      by: body?.by || 'user',
    })
    return success(c, run)
  } catch (err: any) {
    return badRequest(c, err.message)
  }
})

export default stage4App
