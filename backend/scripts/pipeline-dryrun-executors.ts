/**
* 阶段 4 · 干跑执行器（CLI --dry-run 与 stage4-dryrun 共用）：全程造假、零外部 API。
* 与生产执行器同形（PipelineExecutors / BatchExecutor），每步调真实服务层落库
* （asset-versions/episode-tts/cost-ledger/series-bible/character-voices），
* 只有「调模型生成」本身造假：写占位文件 + sys_task 假行 + sidecar 探针数据。
* calls 计数供干跑断言核对「哪步被执行/被跳过」——双模式切换证据的基础。
*/
import fs from 'node:fs'
import path from 'node:path'
import { eq} from 'drizzle-orm'
import { db, getInsertId, schema} from '../src/db/index.js'
import { now} from '../src/utils/response.js'
import { STORAGE_ROOT} from '../src/utils/paths.js'
import { registerAssetVersion, ensureStoryboardPins} from '../src/services/asset-versions.js'
import { upsertSeriesBible} from '../src/services/series-bible.js'
import { upsertCharacterVoice} from '../src/services/character-voices.js'
import { synthesizeEpisodeAudio} from '../src/services/episode-tts.js'
import { generateEpisodeSummary} from '../src/services/episode-summary.js'
import { recordTaskCost} from '../src/services/cost-ledger.js'
import type { PipelineExecutors} from '../src/services/pipeline.js'
import type { BatchExecutor} from '../src/services/batch.js'
import type { ClipProbe} from '../src/services/storyboard-qc.js'

export interface DryRunState {
calls: Record<string, number>
videoAttempts: Map<number, number>
/** 这些分镜的首抽故意造坏（时长出区间）以触发质检驳回与自动重抽 */
badFirstAttemptFor: Set<number>
badFirstAttemptNumbers: Set<number>
alwaysBadNumbers: Set<number>
}

export function createDryRunState(): DryRunState {
return { calls: {}, videoAttempts: new Map(), badFirstAttemptFor: new Set(), badFirstAttemptNumbers: new Set(), alwaysBadNumbers: new Set() }
}

function bump(state: DryRunState, key: string) {
state.calls[key] = (state.calls[key]?? 0) + 1
}

function writeFakeFile(relPath: string, content: string | Buffer = 'dryrun-fake-bytes') {
const abs = path.join(STORAGE_ROOT, relPath.replace(/^static\//, ''))
fs.mkdirSync(path.dirname(abs), { recursive: true})
fs.writeFileSync(abs, content)
return relPath
}

/** 假视频：写占位文件 + sidecar（探针读 sidecar 的时长/分辨率），并落 sys_task 假行 + 成本账 */
async function fakeGenerateVideo(
state: DryRunState,
sb: typeof schema.storyboards.$inferSelect,
episode: typeof schema.episodes.$inferSelect,
): Promise<number> {
const attempt = (state.videoAttempts.get(sb.id)?? 0) + 1
state.videoAttempts.set(sb.id, attempt)
const bad = state.alwaysBadNumbers.has(sb.storyboardNumber) || ((state.badFirstAttemptFor.has(sb.id) || state.badFirstAttemptNumbers.has(sb.storyboardNumber)) && attempt === 1)
const durationSec = bad? 999: (sb.duration || 5)
const rel = `static/videos/dryrun-sb${sb.id}-a${attempt}.mp4`
writeFakeFile(rel)
writeFakeFile(`${rel}.probe.json`, JSON.stringify({ durationSec, width: 1280, height: 720}))
const ts = now()
const taskId = getInsertId(await db.insert(schema.sysTask).values({
type: 'video', storyboardId: sb.id, dramaId: episode.dramaId, provider: 'dryrun', model: 'dryrun-video',
prompt: sb.videoPrompt || '', params: JSON.stringify({ duration: sb.duration || 5, resultDuration: durationSec}),
localPath: rel, status: 'completed', stage: 'completed', createdAt: ts, updatedAt: ts, completedAt: ts,
}))
await db.update(schema.storyboards).set({ videoUrl: rel, duration: sb.duration || 5, updatedAt: ts})
.where(eq(schema.storyboards.id, sb.id))
await recordTaskCost(taskId, 'success')
return taskId
}

export const dryRunProbe: ClipProbe = async (absPath) => {
const sidecar = `${absPath}.probe.json`
if (fs.existsSync(sidecar)) {
const data = JSON.parse(fs.readFileSync(sidecar, 'utf-8'))
return { durationSec: data.durationSec, width: data.width, height: data.height}
}
return { durationSec: 5, width: 1280, height: 720}
}

export function createDryRunExecutors(state: DryRunState): PipelineExecutors {
return {
probe: dryRunProbe,

async rewrite(episode) {
bump(state, 'rewrite')
await db.update(schema.episodes).set({
scriptContent: '穗穗在山门前拾得一枚铜铃，师父讲述二十年前的旧事。', updatedAt: now(),
}).where(eq(schema.episodes.id, episode.id))
},

async extract(episode) {
bump(state, 'extract')
const ts = now()
const existing = await db.select().from(schema.characters).where(eq(schema.characters.dramaId, episode.dramaId))
if (!existing.length) {
for (const [name, role] of [['穗穗', '主角'], ['师父', '师长']] as const) {
const charId = getInsertId(await db.insert(schema.characters).values({
dramaId: episode.dramaId, name, role, description: `${name}（干跑）`,
finalPrompt: `dryrun final prompt for ${name}`, createdAt: ts, updatedAt: ts,
}))
await upsertCharacterVoice(charId, { provider: 'dryrun', voiceId: `dryrun-${name}`, params: { speed: 1}, locked: true})
}
await db.insert(schema.scenes).values({
dramaId: episode.dramaId, location: '山门', time: '清晨', prompt: '山门清晨',
finalPrompt: 'dryrun final prompt for 山门', createdAt: ts, updatedAt: ts,
})
}
const bible = await db.select().from(schema.seriesBibles).where(eq(schema.seriesBibles.dramaId, episode.dramaId))
if (!bible.length) {
await upsertSeriesBible(episode.dramaId, { worldview: '干跑世界观：铃声牵着旧事。'})
}
},

async generateAssets(episode) {
bump(state, 'assets')
const chars = (await db.select().from(schema.characters)
.where(eq(schema.characters.dramaId, episode.dramaId))).filter(ch =>!ch.deletedAt &&!ch.imageUrl)
for (const ch of chars) {
const rel = writeFakeFile(`static/images/dryrun-char-${ch.id}.png`)
await db.update(schema.characters).set({ imageUrl: rel, updatedAt: now()}).where(eq(schema.characters.id, ch.id))
await registerAssetVersion({ ownerType: 'character', ownerId: ch.id, localPath: rel, finalPrompt: ch.finalPrompt, provider: 'dryrun', model: 'dryrun-image'})
}
const scenes = (await db.select().from(schema.scenes)
.where(eq(schema.scenes.dramaId, episode.dramaId))).filter(s =>!s.deletedAt &&!s.imageUrl)
for (const scene of scenes) {
const rel = writeFakeFile(`static/images/dryrun-scene-${scene.id}.png`)
await db.update(schema.scenes).set({ imageUrl: rel, updatedAt: now()}).where(eq(schema.scenes.id, scene.id))
await registerAssetVersion({ ownerType: 'scene', ownerId: scene.id, localPath: rel, finalPrompt: scene.finalPrompt, provider: 'dryrun', model: 'dryrun-image'})
}
},

async breakStoryboards(episode) {
bump(state, 'storyboards')
const existing = await db.select().from(schema.storyboards).where(eq(schema.storyboards.episodeId, episode.id))
if (existing.length) return
const [scene] = await db.select().from(schema.scenes).where(eq(schema.scenes.dramaId, episode.dramaId))
const chars = await db.select().from(schema.characters).where(eq(schema.characters.dramaId, episode.dramaId))
const ts = now()
const defs = [
{ n: 1, title: '山门问铃', duration: 8, description: '穗穗说：「师父，这枚铜铃是从哪里来的？」'},
{ n: 2, title: '夜下决心', duration: 6, description: '穗穗说：「我一定会查清楚的。」'},
]
for (const def of defs) {
const sbId = getInsertId(await db.insert(schema.storyboards).values({
episodeId: episode.id, sceneId: scene?.id?? null, storyboardNumber: def.n, title: def.title,
description: def.description, duration: def.duration,
imagePrompt: `dryrun image prompt ${def.n}`, createdAt: ts, updatedAt: ts,
}))
for (const ch of chars) {
await db.insert(schema.storyboardCharacters).values({ storyboardId: sbId, characterId: ch.id})
}
await ensureStoryboardPins(sbId)
}
},

async videoPrompts(episode) {
bump(state, 'video_prompts')
const sbs = await db.select().from(schema.storyboards).where(eq(schema.storyboards.episodeId, episode.id))
for (const sb of sbs) {
if (!String(sb.videoPrompt || '').trim()) {
await db.update(schema.storyboards).set({ videoPrompt: `dryrun video prompt for shot ${sb.storyboardNumber}`, updatedAt: now()})
.where(eq(schema.storyboards.id, sb.id))
}
}
},

async generateStoryboardVideo(sb, episode) {
bump(state, 'video')
await fakeGenerateVideo(state, sb, episode)
},

async synthesizeTts(episode) {
bump(state, 'tts')
await synthesizeEpisodeAudio(episode.id)
},

async merge(episode) {
bump(state, 'merge')
const rel = writeFakeFile(`static/merged/dryrun-ep${episode.id}.mp4`)
await db.update(schema.episodes).set({ videoUrl: rel, updatedAt: now()}).where(eq(schema.episodes.id, episode.id))
return { skipped: []}
},

async summarize(episode) {
bump(state, 'summary')
await generateEpisodeSummary(episode.id, async () => ({
summary: '干跑摘要：穗穗拾铃，师父提及旧事。',
key_facts: ['穗穗拾得铜铃'],
foreshadowing_planted: [],
foreshadowing_paid_off: [],
}))
},
}
}

/** 批量队列干跑执行器：submit 造假完成、awaitTask 直读假行终态 */
export function createDryRunBatchExecutor(state: DryRunState): BatchExecutor {
return {
async submit(sb, episode) {
bump(state, 'batch_submit')
return fakeGenerateVideo(state, sb, episode)
},
async awaitTask(taskId) {
const [task] = await db.select().from(schema.sysTask).where(eq(schema.sysTask.id, taskId))
if (!task) return { status: 'failed', error: '任务不存在'}
return { status: task.status === 'completed'? 'completed': 'failed', error: task.errorMsg || undefined}
},
}
}
