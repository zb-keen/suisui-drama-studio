/**
 * 阶段 2 · 全剧圣经层本地干跑（不调任何外部 API，摘要用注入的假 summarizer）
 * 用法：npx tsx scripts/stage2-dryrun.ts
 * 在临时 SQLite 库上直调服务层验证：圣经/伏笔建账 → 第 1 集摘要钩子回写 →
 * 第 2 集上下文注入 → 无圣经剧空块不抛错 → summarizer 失败 manual 兜底。
 * 结果 JSON 写到 ../BUILD-evidence/stage2-dryrun.json
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { EpisodeSummarizer } from '../src/services/episode-summary.js'

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'suisui-stage2-'))
process.env.SQLITE_PATH = path.join(tmpDir, 'dryrun.sqlite3')

const { db, getInsertId, schema } = await import('../src/db/index.js')
const bibleSvc = await import('../src/services/series-bible.js')
const { buildBibleContext } = await import('../src/services/bible-context.js')
const { generateEpisodeSummary } = await import('../src/services/episode-summary.js')
const { now } = await import('../src/utils/response.js')

interface Assertion { name: string; pass: boolean; detail: string }
const assertions: Assertion[] = []
function check(name: string, cond: boolean, detail: unknown) {
  assertions.push({ name, pass: !!cond, detail: String(detail) })
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name} — ${detail}`)
}

const ts = now()
// ── 造剧 + 圣经（含 1 条伏笔）+ 两集 ─────────────────────────────────────────
const dramaId = getInsertId(await db.insert(schema.dramas).values({ title: '干跑假剧·圣经篇', status: 'draft', createdAt: ts, updatedAt: ts }))
const ep1 = getInsertId(await db.insert(schema.episodes).values({
  dramaId, episodeNumber: 1, title: '初入山门',
  scriptContent: '## S1 | 外景 · 青云山门 | 清晨\n穗穗拾起一枚发光的旧铜铃，铃身刻着「归」。师父说：此铃与二十年前的灭门案有关。',
  createdAt: ts, updatedAt: ts,
}))
const ep2 = getInsertId(await db.insert(schema.episodes).values({ dramaId, episodeNumber: 2, title: '铃声再起', createdAt: ts, updatedAt: ts }))

const bible = await bibleSvc.upsertSeriesBible(dramaId, {
  worldview: '修仙世界青云门，灵气复苏第三十年，门派以铃音辨敌友。',
  characterArcs: { '穗穗': '从山门杂役成长为掌铃人' },
  relationships: { '穗穗-师父': '师徒，师父隐瞒灭门案真相' },
  facts: ['青云门以铃音辨敌友'],
})
check('圣经写入且 JSON 字段可解析', bible?.worldview?.includes('青云门') === true && bible?.character_arcs?.['穗穗']?.includes('掌铃人') === true && bible?.facts?.length === 1,
  `worldview=${bible?.worldview} facts=${JSON.stringify(bible?.facts)}`)

const plantedDesc = '旧铜铃与二十年前的灭门案有关，铃主身份未明'
const planted = await bibleSvc.createForeshadowing(dramaId, { description: plantedDesc, plantedEpisodeId: ep1 })
check('伏笔登记为 planted', planted.status === 'planted' && planted.plantedEpisodeId === ep1, `status=${planted.status} planted_episode_id=${planted.plantedEpisodeId}`)

// ── 第 1 集：假 summarizer 跑摘要钩子 ────────────────────────────────────────
const fakeSummarizer: EpisodeSummarizer = async () => ({
  summary: '穗穗初入青云山门，拾得刻有「归」字的旧铜铃，师父暗示此铃牵涉二十年前的灭门案。',
  key_facts: ['穗穗拾得旧铜铃，铃身刻「归」字'],
  foreshadowing_planted: ['师父对灭门案真相有所隐瞒'],
  foreshadowing_paid_off: [plantedDesc],
})
await generateEpisodeSummary(ep1, fakeSummarizer)

const summary1 = await bibleSvc.getEpisodeSummary(ep1)
check('摘要落库（source=auto，含摘要与 key_facts）', summary1?.source === 'auto' && summary1.summary.includes('旧铜铃') && summary1.key_facts.includes('穗穗拾得旧铜铃，铃身刻「归」字'),
  `source=${summary1?.source} key_facts=${JSON.stringify(summary1?.key_facts)}`)

const bibleAfter = await bibleSvc.getSeriesBible(dramaId)
check('key_facts 追加进圣经 facts（原事实保留）', bibleAfter?.facts?.includes('青云门以铃音辨敌友') === true && bibleAfter?.facts?.includes('穗穗拾得旧铜铃，铃身刻「归」字') === true,
  `facts=${JSON.stringify(bibleAfter?.facts)}`)

const ledger = await bibleSvc.listForeshadowings(dramaId)
const paidOff = ledger.find(f => f.description === plantedDesc)
check('原伏笔按 payoff 翻转为 paid_off 且回收集=第 1 集', paidOff?.status === 'paid_off' && paidOff?.payoffEpisodeId === ep1,
  `status=${paidOff?.status} payoff_episode_id=${paidOff?.payoffEpisodeId}`)
const newPlanted = ledger.find(f => f.description === '师父对灭门案真相有所隐瞒')
check('摘要新埋伏笔同步进台账（planted，埋设集=第 1 集）', newPlanted?.status === 'planted' && newPlanted?.plantedEpisodeId === ep1,
  `status=${newPlanted?.status} planted_episode_id=${newPlanted?.plantedEpisodeId}`)

// ── 第 2 集：buildBibleContext 注入断言 ──────────────────────────────────────
const ctx = await buildBibleContext(dramaId, ep2)
check('上下文含圣经世界观', ctx.includes('修仙世界青云门'), ctx.slice(0, 80))
check('上下文含已发生事实（摘要回写的 key_fact）', ctx.includes('穗穗拾得旧铜铃，铃身刻「归」字'), 'facts in ctx')
check('上下文含未回收伏笔', ctx.includes('师父对灭门案真相有所隐瞒'), 'open foreshadowing in ctx')
check('上下文不含已回收伏笔', !ctx.includes(plantedDesc), 'paid-off excluded')
check('上下文含第 1 集摘要全文', ctx.includes('穗穗初入青云山门，拾得刻有「归」字的旧铜铃'), 'ep1 summary in ctx')

// ── 无圣经的剧：空块不抛错 ───────────────────────────────────────────────────
const drama2 = getInsertId(await db.insert(schema.dramas).values({ title: '无圣经假剧', status: 'draft', createdAt: ts, updatedAt: ts }))
const epOther = getInsertId(await db.insert(schema.episodes).values({ dramaId: drama2, episodeNumber: 1, title: '第一集', createdAt: ts, updatedAt: ts }))
let emptyCtx = '<<not-run>>'
let threw = false
try { emptyCtx = await buildBibleContext(drama2, epOther) } catch { threw = true }
check('无圣经的剧 buildBibleContext 返回空块且不抛错', !threw && emptyCtx === '', `threw=${threw} ctx=${JSON.stringify(emptyCtx)}`)

// ── summarizer 失败：manual 空摘要兜底、不抛错 ───────────────────────────────
const throwingSummarizer: EpisodeSummarizer = async () => { throw new Error('假 summarizer 故障（干跑注入）') }
let hookThrew = false
try { await generateEpisodeSummary(ep2, throwingSummarizer) } catch { hookThrew = true }
const summary2 = await bibleSvc.getEpisodeSummary(ep2)
check('summarizer 失败落 source=manual 空摘要且不抛错', !hookThrew && summary2?.source === 'manual' && summary2?.summary === '',
  `threw=${hookThrew} source=${summary2?.source} summary=${JSON.stringify(summary2?.summary)}`)

// ── 输出证据 ─────────────────────────────────────────────────────────────────
const failed = assertions.filter(a => !a.pass)
const evidence = {
  stage: 2,
  dryrun: true,
  external_api_called: false,
  db: 'temporary sqlite (tmpdir)',
  assertions,
  summary: { total: assertions.length, pass: assertions.length - failed.length, fail: failed.length },
  finished_at: new Date().toISOString(),
}
const outPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../BUILD-evidence/stage2-dryrun.json')
fs.mkdirSync(path.dirname(outPath), { recursive: true })
fs.writeFileSync(outPath, JSON.stringify(evidence, null, 2))
console.log(`\n证据已写入 ${outPath}：${evidence.summary.pass}/${evidence.summary.total} pass`)
fs.rmSync(tmpDir, { recursive: true, force: true })
process.exit(failed.length ? 1 : 0)
