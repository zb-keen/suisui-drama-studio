/**
 * 阶段 2 · 每集完成自动摘要回写
 *
 * generateEpisodeSummary(episodeId, summarizer?)：
 * - summarizer 可注入（干跑/测试用假实现，零外部 API）；不传时走生产实现——
 *   复用现有文本模型调用路径（agents 的一次性纯文本调用）产出结构化 JSON。
 * - summarizer 返回 { summary, key_facts[], foreshadowing_planted[], foreshadowing_paid_off[] }：
 *   落 episode_summaries（source=auto）、key_facts 追加进圣经 facts、
 *   planted 新增伏笔台账行、paid_off 按描述/id 把未回收伏笔翻转为 paid_off。
 * - summarizer 不可用（无文本配置/调用失败）时：记 source=manual 的空摘要并打日志，
 *   绝不向上抛错——调用方（成片拼接钩子）只异步触发，失败不影响拼接结果。
 */
import { asc, eq } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { logTaskError, logTaskProgress } from '../utils/task-logger.js'
import {
  appendBibleFacts,
  createForeshadowing,
  listForeshadowings,
  payoffForeshadowing,
  upsertEpisodeSummary,
} from './series-bible.js'

export type ForeshadowingRef = string | number | { id?: number; description?: string }

export interface SummarizerOutput {
  summary: string
  key_facts: string[]
  foreshadowing_planted: string[]
  foreshadowing_paid_off: ForeshadowingRef[]
}

export interface SummarizerInput {
  episodeId: number
  dramaId: number
  episodeNumber: number
  title: string
  scriptText: string
}

export type EpisodeSummarizer = (input: SummarizerInput) => Promise<Partial<SummarizerOutput>>

function toStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.map(v => String(v ?? '').trim()).filter(Boolean)
}

function normalizeOutput(raw: Partial<SummarizerOutput> | null | undefined): SummarizerOutput {
  return {
    summary: String(raw?.summary || '').trim(),
    key_facts: toStringArray(raw?.key_facts),
    foreshadowing_planted: toStringArray(raw?.foreshadowing_planted),
    foreshadowing_paid_off: Array.isArray(raw?.foreshadowing_paid_off)
      ? (raw!.foreshadowing_paid_off as ForeshadowingRef[]).filter(v => v !== null && v !== undefined && v !== '')
      : [],
  }
}

/** 生产 summarizer：走现有文本模型路径一次性生成结构化 JSON（无工具、无外部新通道） */
const productionSummarizer: EpisodeSummarizer = async (input) => {
  const { generatePlainText } = await import('../agents/index.js')
  const prompt = [
    '你是一名短剧编剧助理。请阅读下面这一集的剧本/分镜内容，输出严格的 JSON（不要输出 JSON 以外的任何文字）：',
    '{',
    '  "summary": "本集剧情摘要（150-300 字，交代主要事件与结尾状态）",',
    '  "key_facts": ["本集新确立、后续不得矛盾的事实，如人物状态/关系变化/关键物品去向"],',
    '  "foreshadowing_planted": ["本集新埋下、尚未在本集内回收的伏笔描述"],',
    '  "foreshadowing_paid_off": ["本集回收的旧伏笔描述（用埋下时的原描述）"]',
    '}',
    '',
    `剧名集信息：第 ${input.episodeNumber} 集《${input.title}》`,
    '本集内容：',
    input.scriptText.slice(0, 12000) || '（无剧本文本，请依据标题给出空摘要，各数组留空）',
  ].join('\n')
  const text = await generatePlainText(prompt)
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) throw new Error('文本模型未返回 JSON 摘要')
  return JSON.parse(text.slice(start, end + 1))
}

export async function generateEpisodeSummary(episodeId: number, summarizer?: EpisodeSummarizer) {
  const [episode] = await db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId))
  if (!episode) throw new Error(`集不存在：${episodeId}`)

  // 摘要素材：格式化剧本优先，其次原始内容，再兜底分镜描述拼接
  let scriptText = episode.scriptContent || episode.content || ''
  if (!scriptText) {
    const boards = await db.select().from(schema.storyboards)
      .where(eq(schema.storyboards.episodeId, episodeId))
      .orderBy(asc(schema.storyboards.storyboardNumber))
    scriptText = boards.map(b => b.description || '').filter(Boolean).join('\n')
  }

  let output: SummarizerOutput
  try {
    output = normalizeOutput(await (summarizer || productionSummarizer)({
      episodeId,
      dramaId: episode.dramaId,
      episodeNumber: episode.episodeNumber,
      title: episode.title,
      scriptText,
    }))
  } catch (err: any) {
    // 无可用文本配置/调用失败：落 manual 空摘要兜底，留待人工补录，绝不让拼接失败
    logTaskError('Summary', 'episode-summary', { episodeId, error: err?.message, fallback: 'manual-empty' })
    return upsertEpisodeSummary(episodeId, { summary: '', keyFacts: [], source: 'manual' })
  }

  const saved = await upsertEpisodeSummary(episodeId, {
    summary: output.summary,
    keyFacts: output.key_facts,
    source: 'auto',
  })

  // key_facts 追加进圣经 facts（圣经不存在时自动建空圣经承载）
  if (output.key_facts.length) await appendBibleFacts(episode.dramaId, output.key_facts)

  // 伏笔台账同步：新埋伏笔去重登记；回收项按描述/id 翻转未回收行
  if (output.foreshadowing_planted.length) {
    const existing = await listForeshadowings(episode.dramaId)
    const known = new Set(existing.map(f => f.description))
    for (const description of output.foreshadowing_planted) {
      if (known.has(description)) continue
      await createForeshadowing(episode.dramaId, { description, plantedEpisodeId: episodeId })
      known.add(description)
    }
  }
  for (const ref of output.foreshadowing_paid_off) {
    await payoffForeshadowing(episode.dramaId, ref, episodeId)
  }

  logTaskProgress('Summary', 'episode-summary', {
    episodeId,
    keyFacts: output.key_facts.length,
    planted: output.foreshadowing_planted.length,
    paidOff: output.foreshadowing_paid_off.length,
  })
  return saved
}
