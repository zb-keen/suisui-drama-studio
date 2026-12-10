/**
 * 阶段 4 · pipeline 生产执行器 —— 每步调现有服务层，与界面手点走同一组函数、同一状态落点：
 * 改写/拆解走 agents（mastra generate，与 routes/agent chat 同路径）、提取走 extraction 服务、
 * 资产/视频走 generation 服务（sys_task 状态机）、视频提示词走 video-prompts 批量服务、
 * TTS 走 episode-tts、拼接走 ffmpeg-merge、摘要走 episode-summary。
 * 需真实模型配置的步骤由 runner 的配置 preflight 先行拦截（config 缺失结构化失败，不崩）。
 */
import { eq } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { mastra } from '../mastra/index.js'
import { buildAgentRequestContext } from '../agents/context.js'
import { generateImage, submitStoryboardVideo } from './generation.js'
import { ensureCharacterFinalPrompt, ensureSceneFinalPrompt } from './final-prompt.js'
import { getExtractionStatus, startExtraction, EXTRACT_TARGETS } from './extraction.js'
import { getVideoPromptBatchStatus, startVideoPromptBatch } from './video-prompts.js'
import { synthesizeEpisodeAudio } from './episode-tts.js'
import { mergeEpisodeVideos } from './ffmpeg-merge.js'
import { generateEpisodeSummary } from './episode-summary.js'
import { ensureStoryboardPins, resolveStoryboardReferenceImages } from './asset-versions.js'
import { preflightStoryboard, summarizePreflightFailures } from './preflight.js'
import type { PipelineExecutors } from './pipeline.js'

type EpisodeRow = typeof schema.episodes.$inferSelect

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

async function awaitSysTask(taskId: number, timeoutMs = 30 * 60_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const [task] = await db.select().from(schema.sysTask).where(eq(schema.sysTask.id, taskId))
    if (!task) throw new Error(`任务 #${taskId} 不存在`)
    if (task.status === 'completed') return
    if (task.status === 'failed') throw new Error(task.errorMsg || `任务 #${taskId} 生成失败`)
    if (Date.now() > deadline) throw new Error(`任务 #${taskId} 等待超时`)
    await sleep(2_000)
  }
}

async function runAgent(agentType: string, episode: EpisodeRow, message: string) {
  const agent = mastra.getAgent(agentType)
  if (!agent) throw new Error(`Agent 不可用：${agentType}`)
  const requestContext = buildAgentRequestContext({ episodeId: episode.id, dramaId: episode.dramaId })
  await agent.generate([{ role: 'user', content: message }], { maxSteps: 20, requestContext })
}

export const productionExecutors: PipelineExecutors = {
  requiresConfig: true,

  async rewrite(episode) {
    await runAgent('script_rewriter', episode, '请将本集原始内容改写为规范短剧剧本并保存到本集 script_content。')
  },

  async extract(episode) {
    for (const target of EXTRACT_TARGETS) startExtraction(episode.id, episode.dramaId, target)
    const deadline = Date.now() + 15 * 60_000
    for (;;) {
      const status = getExtractionStatus(episode.id)
      const states = EXTRACT_TARGETS.map(t => status[t]?.status).filter(Boolean)
      if (states.length && states.every(s => s === 'done')) return
      const failed = EXTRACT_TARGETS.find(t => status[t]?.status === 'error')
      if (failed) throw new Error(`资产提取失败（${failed}）：${status[failed]?.error || ''}`)
      if (Date.now() > deadline) throw new Error('资产提取等待超时')
      await sleep(2_000)
    }
  },

  async generateAssets(episode) {
    // 与界面手点路径同口径：生图前先确保 final_prompt 存在（复用 final-prompt 服务同一组
    // ensure 函数，已有提示词时内部直接返回、不调 Agent）。此前流水线只用 appearance 兜底、
    // 从不补 final_prompt，CLI/自动模式下角色 final_prompt 为空会被 preflight 拦下。
    const chars = (await db.select().from(schema.characters)
      .where(eq(schema.characters.dramaId, episode.dramaId))).filter(ch => !ch.deletedAt && !ch.imageUrl)
    for (const ch of chars) {
      const finalPrompt = await ensureCharacterFinalPrompt(ch, episode.id)
      const taskId = await generateImage({
        characterId: ch.id, dramaId: episode.dramaId,
        prompt: finalPrompt || ch.appearance || ch.description || ch.name,
      })
      await awaitSysTask(taskId)
    }
    const scenes = (await db.select().from(schema.scenes)
      .where(eq(schema.scenes.dramaId, episode.dramaId))).filter(s => !s.deletedAt && !s.imageUrl)
    for (const scene of scenes) {
      const finalPrompt = await ensureSceneFinalPrompt(scene, episode.id)
      const taskId = await generateImage({
        sceneId: scene.id, dramaId: episode.dramaId,
        prompt: finalPrompt || scene.prompt,
      })
      await awaitSysTask(taskId)
    }
  },

  async breakStoryboards(episode) {
    await runAgent('storyboard_breaker', episode, '请把本集剧本拆解为分镜并保存。')
  },

  async generateStoryboardFrame(sb, episode) {
    await ensureStoryboardPins(sb.id)
    const { referenceImages } = await resolveStoryboardReferenceImages(sb.id)
    const taskId = await generateImage({
      storyboardId: sb.id,
      dramaId: episode.dramaId,
      prompt: sb.imagePrompt || sb.description || '',
      frameType: 'first_frame',
      referenceImages: referenceImages.length ? referenceImages : undefined,
    })
    await awaitSysTask(taskId)
  },

  async videoPrompts(episode) {
    await startVideoPromptBatch(episode.id, episode.dramaId)
    const deadline = Date.now() + 15 * 60_000
    for (;;) {
      const status = getVideoPromptBatchStatus(episode.id)
      if (!status || status.status === 'done') return
      if (status.status === 'error') throw new Error(`视频提示词生成失败：${status.error || ''}`)
      if (Date.now() > deadline) throw new Error('视频提示词生成等待超时')
      await sleep(2_000)
    }
  },

  async generateStoryboardVideo(sb, episode) {
    // 第 1 单：与任务路由、批量队列收口到唯一入口 submitStoryboardVideo（钉版 → 预检 → 钉版参考图 → generateVideo）
    const taskId = await submitStoryboardVideo({
      storyboardId: sb.id,
      dramaId: episode.dramaId,
      prompt: sb.videoPrompt || '',
      duration: sb.duration || undefined,
      forceNew: true,
    })
    await awaitSysTask(taskId)
  },

  async synthesizeTts(episode) {
    await synthesizeEpisodeAudio(episode.id)
  },

  async merge(episode) {
    const { mergeId, skipped } = await mergeEpisodeVideos(episode.id, episode.dramaId, {})
    const deadline = Date.now() + 15 * 60_000
    for (;;) {
      const [row] = await db.select().from(schema.videoMerges).where(eq(schema.videoMerges.id, mergeId))
      if (row?.status === 'completed') return { skipped }
      if (row?.status === 'failed') throw new Error(`拼接失败：${row.errorMsg || ''}`)
      if (Date.now() > deadline) throw new Error('拼接等待超时')
      await sleep(1_500)
    }
  },

  async summarize(episode) {
    await generateEpisodeSummary(episode.id)
  },
}
