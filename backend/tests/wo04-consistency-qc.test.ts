import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'suisui-wo04-'))
process.env.SQLITE_PATH = path.join(root, 'suisui.sqlite3')
process.env.SUISUI_DATA_DIR = root
process.env.STORAGE_PATH = path.join(root, 'static')
process.env.MYSQL_AUTO_IMPORT = 'false'

const { db, schema } = await import('../src/db/index.ts')
const { now } = await import('../src/utils/response.ts')
const { registerAssetVersion, ensureStoryboardPins, repinStoryboardAsset } = await import('../src/services/asset-versions.ts')
const { runAutoStoryboardQc, consistencyThresholdForStyle } = await import('../src/services/storyboard-qc.ts')

const fakeProbe = async () => ({ durationSec: 5, width: 1280, height: 720 })

async function seedClip(relPath: string) {
  const abs = path.join(root, relPath)
  await fs.mkdir(path.dirname(abs), { recursive: true })
  await fs.writeFile(abs, Buffer.from('mock-mp4'))
}

test('WO-04: dryrun voice provider is rejected by auto QC and cannot fake-pass', async () => {
  const ts = now()
  const [drama] = await db.insert(schema.dramas).values({
    title: 'QC防假过剧', style: '电影写实', createdAt: ts, updatedAt: ts,
  }).returning()
  const [ep] = await db.insert(schema.episodes).values({
    dramaId: drama.id, episodeNumber: 1, title: 'EP1', resolution: '720p', createdAt: ts, updatedAt: ts,
  }).returning()
  await seedClip('static/videos/wo04-dryrun.mp4')
  const [sb] = await db.insert(schema.storyboards).values({
    episodeId: ep.id, storyboardNumber: 1,
    description: '林晚说：「别再骗我了。」', duration: 5,
    videoUrl: 'static/videos/wo04-dryrun.mp4',
    createdAt: ts, updatedAt: ts,
  }).returning()
  await db.insert(schema.storyboardLines).values({
    storyboardId: sb.id, episodeId: ep.id, lineIndex: 0,
    speaker: '林晚', text: '别再骗我了。',
    voiceProvider: 'dryrun', voiceId: 'unassigned-林晚',
    audioAssetId: 101, durationSec: 2.5, status: 'done',
    createdAt: ts, updatedAt: ts,
  })

  const out = await runAutoStoryboardQc(sb.id, fakeProbe)
  assert.equal(out.qc_status, 'rejected')
  const dryCheck = out.checks.find(c => c.key === 'dialogue_provider_not_dryrun')
  assert.equal(dryCheck?.passed, false)
})

test('WO-04: cross-shot consistency checker catches face/scene/prop breaks and same-scene pin drift', async () => {
  const ts = now()
  const [drama] = await db.insert(schema.dramas).values({
    title: '跨镜一致性剧', style: '电影写实', createdAt: ts, updatedAt: ts,
  }).returning()
  const [ep] = await db.insert(schema.episodes).values({
    dramaId: drama.id, episodeNumber: 1, title: 'EP1', resolution: '720p', createdAt: ts, updatedAt: ts,
  }).returning()
  const [scene] = await db.insert(schema.scenes).values({
    dramaId: drama.id, location: '走廊', time: '夜', prompt: '夜色走廊', createdAt: ts, updatedAt: ts,
  }).returning()
  const [ch] = await db.insert(schema.characters).values({
    dramaId: drama.id, name: '陈恺', createdAt: ts, updatedAt: ts,
  }).returning()
  const v1 = await registerAssetVersion({ ownerType: 'character', ownerId: ch.id, localPath: 'static/images/ck-v1.png' })
  const v2 = await registerAssetVersion({ ownerType: 'character', ownerId: ch.id, localPath: 'static/images/ck-v2.png' })
  await seedClip('static/videos/shot1.mp4')
  await seedClip('static/videos/shot2.mp4')

  const [sb1] = await db.insert(schema.storyboards).values({
    episodeId: ep.id, storyboardNumber: 1, sceneId: scene.id,
    description: '陈恺走过走廊。', duration: 5, videoUrl: 'static/videos/shot1.mp4',
    createdAt: ts, updatedAt: ts,
  }).returning()
  const [sb2] = await db.insert(schema.storyboards).values({
    episodeId: ep.id, storyboardNumber: 2, sceneId: scene.id,
    description: '陈恺停步回头。', duration: 5, videoUrl: 'static/videos/shot2.mp4',
    createdAt: ts, updatedAt: ts,
  }).returning()
  await db.insert(schema.storyboardCharacters).values({ storyboardId: sb1.id, characterId: ch.id })
  await db.insert(schema.storyboardCharacters).values({ storyboardId: sb2.id, characterId: ch.id })

  // Pin both shots to v1 first -> test visual consistency checker rejecting face swap
  await ensureStoryboardPins(sb1.id, [v1.id])
  await ensureStoryboardPins(sb2.id, [v1.id])

  assert.equal(consistencyThresholdForStyle('电影写实').face, 0.85)
  assert.equal(consistencyThresholdForStyle('2D国漫').face, 0.75)

  const faceSwap = await runAutoStoryboardQc(sb2.id, fakeProbe, {
    consistencyChecker: async () => ({
      faceScore: 0.62,
      sceneScore: 0.91,
      costumePropScore: 0.88,
      stateBreaks: ['右手袖口颜色突变'],
    }),
  })
  assert.equal(faceSwap.qc_status, 'rejected')
  assert.match(faceSwap.qc_reason, /换脸/)
  assert.match(faceSwap.qc_reason, /状态断裂/)

  // Passing visual consistency report
  const cleanPass = await runAutoStoryboardQc(sb2.id, fakeProbe, {
    consistencyChecker: async () => ({
      faceScore: 0.93,
      sceneScore: 0.92,
      costumePropScore: 0.90,
    }),
  })
  assert.equal(cleanPass.qc_status, 'passed')

  // Repin sb2 to v2 in the same scene -> deterministic pin-drift detection catches it even without VLM checker
  await repinStoryboardAsset(sb2.id, v2.id)
  const pinDrift = await runAutoStoryboardQc(sb2.id, fakeProbe)
  assert.equal(pinDrift.qc_status, 'rejected')
  assert.match(pinDrift.qc_reason, /钉版漂移/)
})
