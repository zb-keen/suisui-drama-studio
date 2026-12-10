/**
 * 阶段 4 · 跨集批量队列 —— 把多集的分镜视频生成排队批量推进：
 * batch_jobs/batch_items 落库；runner 逐 item 提交生成任务 → 轮询终态 → 触发自动质检 → 汇总 rollup。
 * 复用 sys_task 纪律：同一分镜已有 processing 任务时不重复提交（沿用 generateVideo 的防重）；
 * 恢复只续不重生——item 已有 task_id 时只续轮询该任务，绝不重新提交。
 * 执行器可注入：生产执行器包 generation 服务（generateVideo + sys_task 轮询）；
 * 干跑执行器造假完成（见 scripts/stage4-dryrun.ts）。
 */
import { and, asc, eq } from 'drizzle-orm'
import { db, getInsertId, schema } from '../db/index.js'
import { now } from '../utils/response.js'
import { submitStoryboardVideo } from './generation.js'
import { runAutoStoryboardQc, type ClipProbe } from './storyboard-qc.js'

export interface BatchExecutor {
  /** 提交一个分镜的生成，返回 sys_task id（或等价任务 id） */
  submit(storyboard: typeof schema.storyboards.$inferSelect, episode: typeof schema.episodes.$inferSelect): Promise<number>
  /** 等待任务到达终态 */
  awaitTask(taskId: number): Promise<{ status: 'completed' | 'failed'; error?: string }>
}

/** 生产执行器：真实 generation 服务 + sys_task 状态轮询 */
export const productionBatchExecutor: BatchExecutor = {
  async submit(sb, episode) {
    return submitStoryboardVideo({
      storyboardId: sb.id,
      dramaId: episode.dramaId,
      prompt: sb.videoPrompt || '',
      duration: sb.duration || undefined,
      forceNew: true,
    })
  },
  async awaitTask(taskId) {
    const deadline = Date.now() + 30 * 60_000
    for (;;) {
      const [task] = await db.select().from(schema.sysTask).where(eq(schema.sysTask.id, taskId))
      if (!task) return { status: 'failed', error: '任务不存在' }
      if (task.status === 'completed') return { status: 'completed' }
      if (task.status === 'failed') return { status: 'failed', error: task.errorMsg || '生成失败' }
      if (Date.now() > deadline) return { status: 'failed', error: '等待任务终态超时（30 分钟）' }
      await new Promise(r => setTimeout(r, 2_000))
    }
  },
}

export interface CreateBatchInput {
  dramaId?: number
  episodeIds?: number[]
  title?: string
}

/** 建批：按 drama_id（全部集）或 episode_ids[] 收集各集全部分镜，逐镜一行 item */
export async function createBatch(input: CreateBatchInput) {
  let episodeIds = input.episodeIds ?? []
  if (!episodeIds.length && input.dramaId) {
    const eps = await db.select({ id: schema.episodes.id }).from(schema.episodes)
      .where(eq(schema.episodes.dramaId, input.dramaId)).orderBy(asc(schema.episodes.episodeNumber))
    episodeIds = eps.map(e => e.id)
  }
  if (!episodeIds.length) throw new Error('需要 drama_id 或 episode_ids[] 至少其一')
  const ts = now()
  const jobId = getInsertId(await db.insert(schema.batchJobs).values({
    dramaId: input.dramaId ?? null,
    title: input.title ?? null,
    status: 'pending',
    createdAt: ts,
    updatedAt: ts,
  }))
  let total = 0
  for (const episodeId of episodeIds) {
    const [episode] = await db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId))
    if (!episode) continue
    const sbs = (await db.select().from(schema.storyboards)
      .where(eq(schema.storyboards.episodeId, episodeId))
      .orderBy(asc(schema.storyboards.storyboardNumber))).filter(sb => !sb.deletedAt)
    for (const sb of sbs) {
      await db.insert(schema.batchItems).values({
        batchId: jobId, episodeId, storyboardId: sb.id, status: 'pending', createdAt: ts, updatedAt: ts,
      })
      total++
    }
  }
  await db.update(schema.batchJobs).set({ total, updatedAt: now() }).where(eq(schema.batchJobs.id, jobId))
  return getBatch(jobId)
}

async function rollup(jobId: number) {
  const items = await db.select().from(schema.batchItems).where(eq(schema.batchItems.batchId, jobId))
  const generated = items.filter(i => ['generated', 'qc_passed', 'qc_rejected'].includes(i.status)).length
  const qcPassed = items.filter(i => i.status === 'qc_passed').length
  const qcRejected = items.filter(i => i.status === 'qc_rejected').length
  const failed = items.filter(i => i.status === 'failed').length
  const done = items.every(i => ['qc_passed', 'qc_rejected', 'failed'].includes(i.status))
  const status = !done ? 'running' : failed === 0 ? 'completed' : (generated > 0 ? 'partial' : 'failed')
  await db.update(schema.batchJobs).set({
    generated, qcPassed, qcRejected, failed, status, updatedAt: now(),
  }).where(eq(schema.batchJobs.id, jobId))
}

export async function getBatch(jobId: number) {
  const [job] = await db.select().from(schema.batchJobs).where(eq(schema.batchJobs.id, jobId))
  if (!job) return null
  const items = await db.select().from(schema.batchItems)
    .where(eq(schema.batchItems.batchId, jobId)).orderBy(asc(schema.batchItems.id))
  return { ...job, items }
}

/**
 * 推进一批：只处理 pending item 与「processing 但已有 task_id」的 item（续轮询、不重生）。
 * 每个 item：提交 → 等终态 → 自动质检 → item 落 qc_passed/qc_rejected/failed。
 */
export async function runBatch(jobId: number, executor: BatchExecutor = productionBatchExecutor, probe?: ClipProbe) {
  const [job] = await db.select().from(schema.batchJobs).where(eq(schema.batchJobs.id, jobId))
  if (!job) throw new Error('批量任务不存在')
  await db.update(schema.batchJobs).set({ status: 'running', updatedAt: now() }).where(eq(schema.batchJobs.id, jobId))
  const items = await db.select().from(schema.batchItems)
    .where(eq(schema.batchItems.batchId, jobId)).orderBy(asc(schema.batchItems.id))

  for (const item of items) {
    if (!['pending', 'processing'].includes(item.status)) continue
    const [episode] = await db.select().from(schema.episodes).where(eq(schema.episodes.id, item.episodeId))
    const [sb] = await db.select().from(schema.storyboards).where(eq(schema.storyboards.id, item.storyboardId))
    if (!episode || !sb) {
      await db.update(schema.batchItems).set({ status: 'failed', error: '集或分镜不存在', updatedAt: now() })
        .where(eq(schema.batchItems.id, item.id))
      continue
    }
    try {
      let taskId = item.taskId
      if (!taskId) {
        taskId = await executor.submit(sb, episode)
        await db.update(schema.batchItems).set({ status: 'processing', taskId, updatedAt: now() })
          .where(eq(schema.batchItems.id, item.id))
      }
      const outcome = await executor.awaitTask(taskId)
      if (outcome.status !== 'completed') {
        await db.update(schema.batchItems).set({ status: 'failed', error: outcome.error || '生成失败', updatedAt: now() })
          .where(eq(schema.batchItems.id, item.id))
      } else {
        await db.update(schema.batchItems).set({ status: 'generated', updatedAt: now() })
          .where(eq(schema.batchItems.id, item.id))
        const qc = await runAutoStoryboardQc(sb.id, probe)
        await db.update(schema.batchItems).set({
          status: qc.qc_status === 'passed' ? 'qc_passed' : 'qc_rejected',
          error: qc.qc_status === 'passed' ? null : qc.qc_reason,
          updatedAt: now(),
        }).where(eq(schema.batchItems.id, item.id))
      }
    } catch (err: any) {
      await db.update(schema.batchItems).set({ status: 'failed', error: err?.message || String(err), updatedAt: now() })
        .where(eq(schema.batchItems.id, item.id))
    }
    await rollup(jobId)
  }
  await rollup(jobId)
  return getBatch(jobId)
}
