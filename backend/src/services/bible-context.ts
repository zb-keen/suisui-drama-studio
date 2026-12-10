/**
* 阶段 2 · 圣经上下文注入
*
* buildBibleContext(dramaId, episodeId) 把「全剧圣经要点 + 未回收伏笔 + 前集摘要」
* 拼成一段可直接并入 Agent instructions 的文本块，供剧本改写（script_rewriter）与
* 分镜拆解（storyboard_breaker）在服务端按请求拼装，不依赖前端传参。
*
* 前集摘要口径：按 episode_number 取当前集之前的集；最近 3 集给全文摘要，
* 更早的只列标题行（集号 + 标题），控制上下文体积。
* 无圣经、无伏笔、无前集摘要时返回空字符串（调用方拼空块即可，不报错）。
*/
import { asc, eq} from 'drizzle-orm'
import { db, schema} from '../db/index.js'
import { getEpisodeSummary, getSeriesBible, listForeshadowings} from './series-bible.js'

const FULL_SUMMARY_COUNT = 3

function compactJson(value: unknown): string {
if (value === null || value === undefined) return ''
if (typeof value === 'string') return value
try { return JSON.stringify(value)} catch { return ''}
}

export async function buildBibleContext(dramaId: number, episodeId?: number | null): Promise<string> {
if (!dramaId) return ''
const sections: string[] = []

// ── 圣经要点 ──────────────────────────────────────────────────────────────
const bible = await getSeriesBible(dramaId)
if (bible) {
const lines: string[] = []
if (bible.worldview) lines.push(`世界观：${bible.worldview}`)
const arcs = compactJson(bible.character_arcs)
if (arcs) lines.push(`人物弧光：${arcs}`)
const rels = compactJson(bible.relationships)
if (rels) lines.push(`人物关系：${rels}`)
if (bible.facts?.length) {
lines.push('已发生事实（不得与之矛盾）：')
for (const f of bible.facts) lines.push(`- ${f}`)
}
if (lines.length) sections.push(['',...lines].join('\n'))
}

// ── 未回收伏笔 ────────────────────────────────────────────────────────────
const open = await listForeshadowings(dramaId, 'planted')
if (open.length) {
const episodeNumbers = new Map<number, number>()
if (open.some(f => f.plantedEpisodeId)) {
const eps = await db.select({ id: schema.episodes.id, episodeNumber: schema.episodes.episodeNumber})
.from(schema.episodes).where(eq(schema.episodes.dramaId, dramaId))
for (const e of eps) episodeNumbers.set(e.id, e.episodeNumber)
}
const lines = open.map(f => {
const num = f.plantedEpisodeId? episodeNumbers.get(f.plantedEpisodeId): undefined
return `- ${f.description}${num? `（第 ${num} 集埋下）`: ''}`
})
sections.push(['（后续剧情应适时呼应/回收）',...lines].join('\n'))
}

// ── 前集摘要 ──────────────────────────────────────────────────────────────
if (episodeId) {
const [current] = await db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId))
if (current) {
const priors = await db.select().from(schema.episodes)
.where(eq(schema.episodes.dramaId, dramaId))
.orderBy(asc(schema.episodes.episodeNumber))
const earlier = priors.filter(e => e.episodeNumber < current.episodeNumber)
const withSummary: { episode: typeof earlier[number]; summary: string; keyFacts: string[]}[] = []
for (const ep of earlier) {
const s = await getEpisodeSummary(ep.id)
if (s && s.summary) withSummary.push({ episode: ep, summary: s.summary, keyFacts: s.key_facts || []})
}
if (withSummary.length) {
const fullFrom = Math.max(0, withSummary.length - FULL_SUMMARY_COUNT)
const lines: string[] = []
withSummary.forEach((item, idx) => {
const head = `第 ${item.episode.episodeNumber} 集《${item.episode.title}》`
if (idx < fullFrom) {
lines.push(`- ${head}：（较早剧集，仅列标题）`)
} else {
lines.push(`- ${head}：${item.summary}`)
if (item.keyFacts.length) lines.push(` 关键事实：${item.keyFacts.join('；')}`)
}
})
sections.push(['',...lines].join('\n'))
}
}
}

if (!sections.length) return ''
return ['（改写/拆解时必须与以下设定与已发生剧情保持一致）',...sections].join('\n\n')
}
