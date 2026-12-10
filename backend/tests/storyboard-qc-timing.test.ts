/**
* 回归：视频自动 QC 时序误杀（2026-12-10 试点实证）。
* 时序：视频落盘 → generation 回写钩子立即跑 QC → 此时 TTS 未行、台词行 0 行。
* 旧行为：台词完整性判失败 → rejected 终判 → pipeline qc 步不复检 rejected →
* regenRejected 把好视频当真驳回清空重抽。
* 新行为：台词行 0 行 = 前置未到，该项 deferred、整镜落 pending；TTS 完成后复检定判；
* 台词行已存在但未合成完仍是真 rejected，不被 deferred 掩盖。
*/
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test} from 'node:test'
import { eq} from 'drizzle-orm'

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'suisui-qc-timing-'))
process.env.SQLITE_PATH = path.join(root, 'suisui.sqlite3')
process.env.SUISUI_DATA_DIR = root
process.env.STORAGE_PATH = path.join(root, 'static')
process.env.MYSQL_AUTO_IMPORT = 'false'

const { db, schema} = await import('../src/db/index.ts')
const { runAutoStoryboardQc} = await import('../src/services/storyboard-qc.ts')
const { now} = await import('../src/utils/response.ts')

const fakeProbe = async () => ({ durationSec: 8, width: 1280, height: 720})

async function seedShotWithDialogue() {
const ts = now()
const [drama] = await db.insert(schema.dramas)
.values({ title: 'QC时序回归', aspectRatio: '9:16', createdAt: ts, updatedAt: ts}).returning()
const [episode] = await db.insert(schema.episodes)
.values({ dramaId: drama.id, episodeNumber: 1, title: 'EP1', resolution: '720p', createdAt: ts, updatedAt: ts}).returning()
await fs.mkdir(path.join(root, 'static', 'videos'), { recursive: true})
await fs.writeFile(path.join(root, 'static', 'videos', 'clip-1.mp4'), Buffer.from('fake-video'))
const [sb] = await db.insert(schema.storyboards).values({
episodeId: episode.id,
storyboardNumber: 1,
description: '特写，林晚说：「这家店的拿铁，豆子是我上个月换的。」',
duration: 8,
videoUrl: 'static/videos/clip-1.mp4',
createdAt: ts,
updatedAt: ts,
}).returning()
return { episode, sb}
}

test('视频先落盘、TTS 未行：有台词的镜 QC 落 pending 而非 rejected（不触发重抽）', async () => {
const { sb} = await seedShotWithDialogue()
const outcome = await runAutoStoryboardQc(sb.id, fakeProbe)
assert.equal(outcome.qc_status, 'pending')
const dialogueCheck = outcome.checks.find(c => c.key === 'dialogue_audio_done')
assert.equal(dialogueCheck?.deferred, true)
const [fresh] = await db.select().from(schema.storyboards).where(eq(schema.storyboards.id, sb.id))
assert.equal(fresh.qcStatus, 'pending')
// regenRejected 的输入集合（qc_status='rejected'）为空 → 好视频不会被清空重抽
const rejected = (await db.select().from(schema.storyboards)
.where(eq(schema.storyboards.episodeId, sb.episodeId))).filter(s => s.qcStatus === 'rejected')
assert.equal(rejected.length, 0)
})

test('TTS 完成后复检：台词行全 done → passed', async () => {
const { episode, sb} = await seedShotWithDialogue()
const ts = now()
await db.insert(schema.storyboardLines).values({
storyboardId: sb.id, episodeId: episode.id, lineIndex: 0,
text: '这家店的拿铁，豆子是我上个月换的。', status: 'done', audioAssetId: 1,
createdAt: ts, updatedAt: ts,
})
const outcome = await runAutoStoryboardQc(sb.id, fakeProbe)
assert.equal(outcome.qc_status, 'passed')
const [fresh] = await db.select().from(schema.storyboards).where(eq(schema.storyboards.id, sb.id))
assert.equal(fresh.qcStatus, 'passed')
})

test('台词行已存在但未合成完：仍是真 rejected，deferred 不掩盖真失败', async () => {
const { episode, sb} = await seedShotWithDialogue()
const ts = now()
await db.insert(schema.storyboardLines).values({
storyboardId: sb.id, episodeId: episode.id, lineIndex: 0,
text: '这家店的拿铁，豆子是我上个月换的。', status: 'pending', audioAssetId: null,
createdAt: ts, updatedAt: ts,
})
const outcome = await runAutoStoryboardQc(sb.id, fakeProbe)
assert.equal(outcome.qc_status, 'rejected')
const [fresh] = await db.select().from(schema.storyboards).where(eq(schema.storyboards.id, sb.id))
assert.equal(fresh.qcStatus, 'rejected')
})
