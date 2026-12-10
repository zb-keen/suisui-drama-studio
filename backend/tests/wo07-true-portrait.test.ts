import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'suisui-wo07-'))
process.env.SQLITE_PATH = path.join(root, 'suisui.sqlite3')
process.env.SUISUI_DATA_DIR = root
process.env.STORAGE_PATH = path.join(root, 'static')
process.env.MYSQL_AUTO_IMPORT = 'false'

const { db, schema } = await import('../src/db/index.ts')
const { now } = await import('../src/utils/response.ts')
const { runAutoStoryboardQc } = await import('../src/services/storyboard-qc.ts')
const { assertNoLetterboxMismatch, resolveTargetCanvas } = await import('../src/services/ffmpeg-merge.ts')

test('WO-07: portrait drama rejects landscape video clip in auto QC', async () => {
  const ts = now()
  const [drama] = await db.insert(schema.dramas).values({
    title: '真竖屏测试剧', aspectRatio: '9:16', createdAt: ts, updatedAt: ts,
  }).returning()
  const [ep] = await db.insert(schema.episodes).values({
    dramaId: drama.id, episodeNumber: 1, title: 'EP1', resolution: '720p', createdAt: ts, updatedAt: ts,
  }).returning()
  const rel = 'static/videos/wo07-clip.mp4'
  const abs = path.join(root, rel)
  await fs.mkdir(path.dirname(abs), { recursive: true })
  await fs.writeFile(abs, Buffer.from('mock'))

  const [sb] = await db.insert(schema.storyboards).values({
    episodeId: ep.id, storyboardNumber: 1, description: '空镜。', duration: 4, videoUrl: rel,
    createdAt: ts, updatedAt: ts,
  }).returning()

  // Landscape clip in 9:16 drama -> rejected
  const bad = await runAutoStoryboardQc(sb.id, async () => ({ durationSec: 4, width: 1280, height: 720 }))
  assert.equal(bad.qc_status, 'rejected')
  assert.match(bad.qc_reason, /禁止横版嵌黑边凑竖屏/)

  // Native portrait clip in 9:16 drama -> passed
  const good = await runAutoStoryboardQc(sb.id, async () => ({ durationSec: 4, width: 720, height: 1280 }))
  assert.equal(good.qc_status, 'passed')
})

test('WO-07: assertNoLetterboxMismatch blocks landscape clips in 9:16 merge and allows native 9:16 clips', () => {
  assert.deepEqual(resolveTargetCanvas('9:16', '720p'), { width: 720, height: 1280 })
  assert.deepEqual(resolveTargetCanvas('9:16', '1080p'), { width: 1080, height: 1920 })

  assert.throws(
    () => assertNoLetterboxMismatch('9:16', [
      { filePath: '/tmp/a.mp4', width: 1280, height: 720, pixFmt: 'yuv420p', hasAudio: false, durationSec: 4 },
    ]),
    /禁止横版嵌黑边凑竖屏/,
  )

  assert.doesNotThrow(() => assertNoLetterboxMismatch('9:16', [
    { filePath: '/tmp/a.mp4', width: 720, height: 1280, pixFmt: 'yuv420p', hasAudio: false, durationSec: 4 },
  ]))
})
