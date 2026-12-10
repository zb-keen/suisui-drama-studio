import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const backendRoot = path.resolve(__dirname, '..')

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'suisui-wo01-'))
process.env.DATA_ROOT = tmpDir

const { db, schema } = await import('../src/db/index.js')
const { isStepComplete } = await import('../src/services/pipeline.js')
const { preflightStoryboard } = await import('../src/services/preflight.js')
const { productionBatchExecutor } = await import('../src/services/batch.js')
const { PreflightFailedError } = await import('../src/services/generation.js')

test('WO-01: all three storyboard video callers (tasks route, pipeline-executors, batch) converge on submitStoryboardVideo', () => {
  const pe = fs.readFileSync(path.join(backendRoot, 'src/services/pipeline-executors.ts'), 'utf-8')
  const bt = fs.readFileSync(path.join(backendRoot, 'src/services/batch.ts'), 'utf-8')
  const tk = fs.readFileSync(path.join(backendRoot, 'src/routes/tasks.ts'), 'utf-8')
  const gen = fs.readFileSync(path.join(backendRoot, 'src/services/generation.ts'), 'utf-8')

  assert.match(pe, /submitStoryboardVideo\(/)
  assert.match(bt, /submitStoryboardVideo\(/)
  assert.match(tk, /submitStoryboardVideo\(/)
  assert.match(gen, /export async function submitStoryboardVideo/)
  assert.doesNotMatch(pe, /await generateVideo\(/)
  assert.doesNotMatch(bt, /return generateVideo\(/)
})

test('WO-01: extract step completion requires BOTH characters AND scenes', async () => {
  const ts = new Date().toISOString()
  const drama = db.insert(schema.dramas).values({
    title: 'WO01剧', aspectRatio: '9:16', createdAt: ts, updatedAt: ts,
  }).returning().get()
  const ep = db.insert(schema.episodes).values({
    dramaId: drama.id, episodeNumber: 1, title: 'EP1', createdAt: ts, updatedAt: ts,
  }).returning().get()

  // Neither character nor scene -> false
  assert.equal(await isStepComplete('extract', ep), false)

  // Only character -> false (was previously true with ||)
  db.insert(schema.characters).values({
    dramaId: drama.id, name: '林晚', createdAt: ts, updatedAt: ts,
  }).run()
  assert.equal(await isStepComplete('extract', ep), false)

  // Character + scene -> true
  db.insert(schema.scenes).values({
    dramaId: drama.id, location: '咖啡馆', time: '午后', prompt: '咖啡馆内景', createdAt: ts, updatedAt: ts,
  }).run()
  assert.equal(await isStepComplete('extract', ep), true)
})

test('WO-01: preflight rejects storyboard with zero referenced assets and batch executor blocks via preflight', async () => {
  const ts = new Date().toISOString()
  const drama = db.insert(schema.dramas).values({
    title: 'WO01空资产剧', aspectRatio: '9:16', createdAt: ts, updatedAt: ts,
  }).returning().get()
  db.insert(schema.seriesBibles).values({
    dramaId: drama.id, worldview: '现代都市', createdAt: ts, updatedAt: ts,
  }).run()
  const ep = db.insert(schema.episodes).values({
    dramaId: drama.id, episodeNumber: 1, title: 'EP1', createdAt: ts, updatedAt: ts,
  }).returning().get()
  const sb = db.insert(schema.storyboards).values({
    episodeId: ep.id, storyboardNumber: 1, description: '空镜测试', videoPrompt: '空镜推近', duration: 3, createdAt: ts, updatedAt: ts,
  }).returning().get()

  const pre = await preflightStoryboard(sb.id, 'video')
  assert.equal(pre.passed, false)
  const assetCheck = pre.checks.find(c => c.key === 'assets_ready')
  assert.equal(assetCheck?.passed, false)

  await assert.rejects(
    () => productionBatchExecutor.submit(sb, ep),
    (err: unknown) => err instanceof PreflightFailedError,
  )
})
