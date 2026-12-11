import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'suisui-wo03-'))
process.env.SQLITE_PATH = path.join(root, 'suisui.sqlite3')
process.env.SUISUI_DATA_DIR = root
process.env.STORAGE_PATH = path.join(root, 'static')
process.env.MYSQL_AUTO_IMPORT = 'false'

const { db, schema } = await import('../src/db/index.ts')
const { eq } = await import('drizzle-orm')
const { now } = await import('../src/utils/response.ts')
const {
  registerAssetVersion,
  ensureStoryboardPins,
  resolveStoryboardReferenceImages,
  resolveStoryboardFrameImage,
} = await import('../src/services/asset-versions.ts')
const { preflightStoryboard } = await import('../src/services/preflight.ts')
const { PIPELINE_STAGES } = await import('../src/services/pipeline.ts')

test('WO-03: prop anchor enters asset_versions, storyboard pins, and referenceImages (scene -> character -> prop)', async () => {
  const ts = now()
  const [drama] = await db.insert(schema.dramas).values({
    title: '三锚测试剧', createdAt: ts, updatedAt: ts,
  }).returning()
  const [ep] = await db.insert(schema.episodes).values({
    dramaId: drama.id, episodeNumber: 1, title: 'EP1', createdAt: ts, updatedAt: ts,
  }).returning()
  await db.insert(schema.seriesBibles).values({
    dramaId: drama.id, worldview: '现代都市', createdAt: ts, updatedAt: ts,
  })
  const [scene] = await db.insert(schema.scenes).values({
    dramaId: drama.id, location: '茶室', time: '午后',
    prompt: '木质茶室', finalPrompt: '木质茶室，自然光', imageUrl: 'static/images/tea.png',
    createdAt: ts, updatedAt: ts,
  }).returning()
  const [ch] = await db.insert(schema.characters).values({
    dramaId: drama.id, name: '沈清', appearance: '短发西装',
    finalPrompt: '沈清，短发深蓝西装', imageUrl: 'static/images/shen.png',
    createdAt: ts, updatedAt: ts,
  }).returning()
  const [prop] = await db.insert(schema.props).values({
    dramaId: drama.id, name: '青花茶杯', description: '裂纹青花瓷杯',
    finalPrompt: '青花瓷杯，杯口微裂', imageUrl: 'static/images/cup.png',
    createdAt: ts, updatedAt: ts,
  }).returning()

  await registerAssetVersion({ ownerType: 'scene', ownerId: scene.id, localPath: 'static/images/tea.png' })
  await registerAssetVersion({ ownerType: 'character', ownerId: ch.id, localPath: 'static/images/shen.png' })
  await registerAssetVersion({ ownerType: 'prop', ownerId: prop.id, localPath: 'static/images/cup.png' })

  const [sb] = await db.insert(schema.storyboards).values({
    episodeId: ep.id, storyboardNumber: 1, sceneId: scene.id,
    description: '沈清端起青花茶杯。', imagePrompt: '茶室中景', videoPrompt: '沈清缓慢端杯',
    duration: 4, createdAt: ts, updatedAt: ts,
  }).returning()
  await db.insert(schema.storyboardCharacters).values({ storyboardId: sb.id, characterId: ch.id })
  await db.insert(schema.storyboardProps).values({ storyboardId: sb.id, propId: prop.id })

  const pins = await ensureStoryboardPins(sb.id)
  assert.ok(pins.some(p => p.ownerType === 'prop' && p.ownerId === prop.id))

  const { referenceImages } = await resolveStoryboardReferenceImages(sb.id)
  assert.deepEqual(referenceImages, [
    'static/images/tea.png',
    'static/images/shen.png',
    'static/images/cup.png',
  ])

  // Without locked storyboard frame, video preflight must fail on storyboard_frame_locked
  const preNoFrame = await preflightStoryboard(sb.id, 'video')
  assert.equal(preNoFrame.passed, false)
  const frameCheck = preNoFrame.checks.find(c => c.key === 'storyboard_frame_locked')
  assert.equal(frameCheck?.passed, false)

  // Image preflight does NOT require storyboard frame yet
  const preImg = await preflightStoryboard(sb.id, 'image')
  assert.equal(preImg.passed, true)

  // Lock storyboard frame -> video preflight passes and resolveStoryboardFrameImage returns it
  await db.update(schema.storyboards).set({ firstFrameImage: 'static/images/sb1-frame.png', updatedAt: now() })
    .where(eq(schema.storyboards.id, sb.id))
  const preWithFrame = await preflightStoryboard(sb.id, 'video')
  assert.equal(preWithFrame.passed, true)
  assert.equal(await resolveStoryboardFrameImage(sb.id), 'static/images/sb1-frame.png')
})

test('WO-03: pipeline stages include storyboard_frames before video and submitStoryboardVideo wires firstFrameUrl', () => {
  const framesIdx = PIPELINE_STAGES.indexOf('storyboard_frames')
  const videoIdx = PIPELINE_STAGES.indexOf('video')
  assert.ok(framesIdx >= 0 && framesIdx < videoIdx)

  const genSrc = fs.readFileSync(
    path.join(path.dirname(new URL(import.meta.url).pathname), '../src/services/generation.ts'),
    'utf8',
  )
  const start = genSrc.indexOf('export async function submitStoryboardVideo')
  const body = genSrc.slice(start, start + 1500)
  assert.match(body, /resolveStoryboardFrameImage\(storyboardId\)/)
  // P1 修复后：锁定首帧经 provider 能力路由进入视频调用（不再与参考图无条件同传）
  assert.match(body, /lockedFrame: videoParams\.firstFrameUrl \|\| lockedFrame/)
  assert.match(body, /firstFrameUrl: route\.firstFrameUrl/)
})
