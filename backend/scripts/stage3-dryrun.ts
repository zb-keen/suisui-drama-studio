/**
 * 阶段 3 · 配音体系层本地干跑（TTS 用 dryrun 占位适配器，不调任何外部 API、不出真声）
 * 用法：npx tsx scripts/stage3-dryrun.ts
 * 在临时 SQLite + 临时 static 目录上直调服务层验证：角色定嗓锁定 → 改绑被拦 →
 * 按集批量合成逐句音频（≥2 镜 ≥3 句）→ 幂等重跑 → 按句对齐字幕 → 解锁改绑放行。
 * 结果 JSON 写到 ../BUILD-evidence/stage3-dryrun.json
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'suisui-stage3-'))
process.env.SQLITE_PATH = path.join(tmpDir, 'dryrun.sqlite3')
process.env.STORAGE_PATH = path.join(tmpDir, 'static')

const { db, getInsertId, schema } = await import('../src/db/index.js')
const { eq, and } = await import('drizzle-orm')
const voicesSvc = await import('../src/services/character-voices.js')
const ttsSvc = await import('../src/services/episode-tts.js')
const { isOfficialProvider } = await import('../src/services/ai.js')
const { now } = await import('../src/utils/response.js')

interface Assertion { name: string; pass: boolean; detail: string }
const assertions: Assertion[] = []
function check(name: string, cond: boolean, detail: unknown) {
  assertions.push({ name, pass: !!cond, detail: String(detail) })
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name} — ${detail}`)
}

const ts = now()
// ── 造剧/角色/一集两镜四句台词 ───────────────────────────────────────────────
const dramaId = getInsertId(await db.insert(schema.dramas).values({ title: '干跑假剧·配音篇', status: 'draft', createdAt: ts, updatedAt: ts }))
const suisui = getInsertId(await db.insert(schema.characters).values({ dramaId, name: '穗穗', role: '主角', createdAt: ts, updatedAt: ts }))
const shifu = getInsertId(await db.insert(schema.characters).values({ dramaId, name: '师父', role: '师长', createdAt: ts, updatedAt: ts }))
const ep1 = getInsertId(await db.insert(schema.episodes).values({ dramaId, episodeNumber: 1, title: '铃从何来', createdAt: ts, updatedAt: ts }))
const sb1 = getInsertId(await db.insert(schema.storyboards).values({
  episodeId: ep1, storyboardNumber: 1, title: '山门问铃',
  description: '清晨的山门前，穗穗说：「师父，这枚铜铃是从哪里来的？」师父说：「它牵着二十年前的一桩旧事。」',
  duration: 8, createdAt: ts, updatedAt: ts,
}))
const sb2 = getInsertId(await db.insert(schema.storyboards).values({
  episodeId: ep1, storyboardNumber: 2, title: '夜下决心',
  description: '穗穗说：「我一定会查清楚的。」旁白：夜色渐深，铃声又起。',
  duration: 6, createdAt: ts, updatedAt: ts,
}))

// ── 定嗓：绑定 + 参数 + 锁定 ─────────────────────────────────────────────────
const voice = await voicesSvc.upsertCharacterVoice(suisui, {
  provider: 'dryrun', voiceId: 'sui-female-01',
  params: { speed: 1, pitch: 2, emotion: 'calm' }, locked: true,
})
check('定嗓写入：绑定/参数/锁定齐全', voice.provider === 'dryrun' && voice.voice_id === 'sui-female-01'
  && voice.params?.emotion === 'calm' && voice.locked === true,
  `provider=${voice.provider} voice_id=${voice.voice_id} locked=${voice.locked} params=${JSON.stringify(voice.params)}`)
await voicesSvc.upsertCharacterVoice(shifu, {
  provider: 'dryrun', voiceId: 'shifu-male-01', params: { speed: 0.9, pitch: -2, emotion: 'stern' }, locked: true,
})

// ── 锁定后改绑被拦 ───────────────────────────────────────────────────────────
let rebindBlocked = false
try {
  await voicesSvc.upsertCharacterVoice(suisui, { provider: 'dryrun', voiceId: 'other-voice-99', params: { speed: 1, pitch: 2, emotion: 'calm' } })
} catch { rebindBlocked = true }
const voiceAfterBlock = await voicesSvc.getCharacterVoice(suisui)
check('锁定后改绑 voice 被拦下且绑定未变', rebindBlocked && voiceAfterBlock?.voice_id === 'sui-female-01',
  `blocked=${rebindBlocked} voice_id=${voiceAfterBlock?.voice_id}`)

// ── ai_service_configs 的 tts 类别 ───────────────────────────────────────────
await db.insert(schema.aiServiceConfigs).values({
  serviceType: 'tts', provider: 'dryrun', name: '干跑TTS', baseUrl: 'dryrun://local', apiKey: '',
  model: 'dryrun-tts', createdAt: ts, updatedAt: ts,
})
check('ai_service_configs 支持 tts 类别（dryrun 为官方 provider）', isOfficialProvider('tts', 'dryrun') === true,
  `isOfficialProvider(tts, dryrun)=${isOfficialProvider('tts', 'dryrun')}`)

// ── 按集批量合成 ─────────────────────────────────────────────────────────────
const run1 = await ttsSvc.synthesizeEpisodeAudio(ep1)
check('批量合成：2 镜 4 句全部合成成功', run1.storyboards === 2 && run1.lines_total === 4 && run1.synthesized === 4 && run1.failed === 0,
  `storyboards=${run1.storyboards} lines=${run1.lines_total} synthesized=${run1.synthesized} reused=${run1.reused} failed=${run1.failed}`)

let allAssetsOk = true
let assetDetail = ''
for (const line of run1.lines) {
  if (!line.audio_asset_id) { allAssetsOk = false; assetDetail = `line ${line.id} 无音频资产`; break }
  const [asset] = await db.select().from(schema.assets).where(eq(schema.assets.id, line.audio_asset_id))
  const expectSb = line.line_index < 2 && run1.lines.indexOf(line) < 2 ? sb1 : sb2
  if (!asset || asset.type !== 'audio' || asset.storyboardId !== line.storyboard_id || asset.storyboardId !== expectSb) {
    allAssetsOk = false; assetDetail = `line ${line.id} asset=${JSON.stringify(asset)}`; break
  }
  const fileOnDisk = asset.localPath ? fs.existsSync(path.join(tmpDir, asset.localPath)) : false
  if (!fileOnDisk) { allAssetsOk = false; assetDetail = `line ${line.id} 占位音频文件不存在 ${asset.localPath}`; break }
}
check('每句有音频资产、挂对分镜且占位文件落盘', allAssetsOk, assetDetail || 'assets ok')
check('每句时长为正数', run1.lines.every(l => (l.duration_sec ?? 0) > 0),
  `durations=${run1.lines.map(l => l.duration_sec).join(',')}`)
check('台词行引用定嗓绑定（穗穗/师父 voice_id）',
  run1.lines.find(l => l.speaker === '穗穗')?.voice_id === 'sui-female-01'
  && run1.lines.find(l => l.speaker === '师父')?.voice_id === 'shifu-male-01',
  `voices=${run1.lines.map(l => `${l.speaker}:${l.voice_id}`).join(' / ')}`)

// ── 幂等：同集再跑不新增资产 ─────────────────────────────────────────────────
const countAssets = async () => (await db.select().from(schema.assets)
  .where(and(eq(schema.assets.episodeId, ep1), eq(schema.assets.category, 'tts_line')))).length
const assetsBefore = await countAssets()
const run2 = await ttsSvc.synthesizeEpisodeAudio(ep1)
const assetsAfter = await countAssets()
check('重复合成幂等：不新增资产、全部复用', run2.synthesized === 0 && run2.reused === run1.lines_total && assetsAfter === assetsBefore,
  `run2 synthesized=${run2.synthesized} reused=${run2.reused} assets ${assetsBefore}→${assetsAfter}`)

// ── 字幕对齐生成 ─────────────────────────────────────────────────────────────
const cues = await ttsSvc.getEpisodeAlignedCues(ep1)
let monotonic = !!cues && cues.length > 0
if (cues) {
  for (let i = 0; i < cues.length; i++) {
    if (!(cues[i].endSec > cues[i].startSec)) monotonic = false
    if (i > 0 && cues[i].startSec < cues[i - 1].endSec) monotonic = false
  }
}
check('字幕对齐：条数＝台词句数', cues?.length === run1.lines_total, `cues=${cues?.length} lines=${run1.lines_total}`)
check('字幕对齐：时间轴单调不重叠且每条时长为正', monotonic && cues?.[0]?.startSec === 0,
  cues ? cues.map(c => `[${c.startSec},${c.endSec}]`).join(' ') : 'no cues')

// ── 显式解锁后改绑放行（留 updated_at）──────────────────────────────────────
const unlocked = await voicesSvc.unlockCharacterVoice(suisui)
const rebound = await voicesSvc.upsertCharacterVoice(suisui, {
  provider: 'dryrun', voiceId: 'sui-female-02', params: { speed: 1, pitch: 2, emotion: 'calm' }, locked: true,
})
check('显式解锁后改绑成功且 updated_at 刷新', unlocked.locked === false && rebound.voice_id === 'sui-female-02'
  && rebound.locked === true && rebound.updated_at >= unlocked.updated_at,
  `unlocked=${unlocked.locked} new_voice=${rebound.voice_id} updated_at=${rebound.updated_at}`)

// ── 输出证据 ─────────────────────────────────────────────────────────────────
const failed = assertions.filter(a => !a.pass)
const evidence = {
  stage: 3,
  dryrun: true,
  external_api_called: false,
  db: 'temporary sqlite (tmpdir)',
  tts_provider: 'dryrun (silent placeholder wav, no real voice)',
  assertions,
  summary: { total: assertions.length, pass: assertions.length - failed.length, fail: failed.length },
  finished_at: new Date().toISOString(),
}
const outPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../BUILD-evidence/stage3-dryrun.json')
fs.mkdirSync(path.dirname(outPath), { recursive: true })
fs.writeFileSync(outPath, JSON.stringify(evidence, null, 2))
console.log(`\n证据已写入 ${outPath}：${evidence.summary.pass}/${evidence.summary.total} pass`)
fs.rmSync(tmpDir, { recursive: true, force: true })
process.exit(failed.length ? 1 : 0)
