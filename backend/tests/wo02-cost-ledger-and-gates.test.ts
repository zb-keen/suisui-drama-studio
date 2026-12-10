import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'suisui-wo02-'))
process.env.SQLITE_PATH = path.join(root, 'suisui.sqlite3')
process.env.SUISUI_DATA_DIR = root
process.env.STORAGE_PATH = path.join(root, 'static')
process.env.MYSQL_AUTO_IMPORT = 'false'

const { db, schema } = await import('../src/db/index.ts')
const { eq } = await import('drizzle-orm')
const { now } = await import('../src/utils/response.ts')
const {
  seedDefaultPriceBook,
  recordTtsCost,
  getEpisodeCosts,
  checkEpisodeBudget,
  upsertPrice,
} = await import('../src/services/cost-ledger.ts')
const { synthesizeEpisodeAudio } = await import('../src/services/episode-tts.ts')
const {
  openGate,
  decideGate,
  isGateSatisfied,
} = await import('../src/services/aesthetic-gates.ts')
const {
  startEpisodePipeline,
  resumePipeline,
} = await import('../src/services/pipeline.ts')

test('WO-02: seedDefaultPriceBook lands defaults, TTS writes to cost_ledger, and unpriced fails closed', async () => {
  const inserted = await seedDefaultPriceBook()
  assert.ok(inserted >= 5)
  // Idempotent second call
  const second = await seedDefaultPriceBook()
  assert.equal(second, 0)

  const ts = now()
  const [drama] = await db.insert(schema.dramas).values({
    title: '成本测试剧', createdAt: ts, updatedAt: ts,
  }).returning()
  const [episode] = await db.insert(schema.episodes).values({
    dramaId: drama.id, episodeNumber: 1, title: 'EP1', createdAt: ts, updatedAt: ts,
  }).returning()
  const [sb] = await db.insert(schema.storyboards).values({
    episodeId: episode.id, storyboardNumber: 1,
    description: '林晚说：“今天天气真好。”', duration: 4,
    createdAt: ts, updatedAt: ts,
  }).returning()

  // Synthesize with dryrun (unpriced in default price book) -> must record priced=false, cost=null, NOT fake 0
  const synth = await synthesizeEpisodeAudio(episode.id, 'dryrun')
  assert.equal(synth.synthesized, 1)

  const costsBefore = await getEpisodeCosts(episode.id)
  assert.equal(costsBefore.items.length, 1)
  assert.equal(costsBefore.items[0].priced, false)
  assert.equal(costsBefore.items[0].cost, null)
  assert.equal(costsBefore.unpriced_count, 1)

  // Fail-closed budget gate must block when unpriced_count > 0
  const blocked = await checkEpisodeBudget(episode.id, 100)
  assert.equal(blocked.ok, false)
  assert.match(blocked.reason || '', /fail-closed|未定价/)

  // Now test a priced TTS entry (dashscope) on a second episode
  const [ep2] = await db.insert(schema.episodes).values({
    dramaId: drama.id, episodeNumber: 2, title: 'EP2', createdAt: ts, updatedAt: ts,
  }).returning()
  const [sb2] = await db.insert(schema.storyboards).values({
    episodeId: ep2.id, storyboardNumber: 1,
    description: '测试', duration: 5, createdAt: ts, updatedAt: ts,
  }).returning()

  await recordTtsCost({
    storyboardId: sb2.id, episodeId: ep2.id, dramaId: drama.id,
    provider: 'dashscope', voiceId: 'longxiaochun', durationSec: 10, status: 'success',
  })
  const ep2Costs = await getEpisodeCosts(ep2.id)
  assert.equal(ep2Costs.unpriced_count, 0)
  assert.equal(ep2Costs.total_cost, 0.2) // 0.02 * 10
  assert.equal((await checkEpisodeBudget(ep2.id, 1)).ok, true)
  assert.equal((await checkEpisodeBudget(ep2.id, 0.1)).ok, false)

  // Ensure upsertPrice still works
  await upsertPrice({ serviceType: 'tts', provider: 'custom-tts', unitPrice: 0.1, unit: 'per_task' })
})

test('WO-02: gate decision binds material_hash and invalidates when underlying material changes', async () => {
  const ts = now()
  const [drama] = await db.insert(schema.dramas).values({
    title: '门版本绑定剧', description: '原始大纲 v1', createdAt: ts, updatedAt: ts,
  }).returning()

  const gate = await openGate({ gateType: 'G0_outline', dramaId: drama.id })
  assert.ok(gate.packet?.material_hash)
  await decideGate(gate.id, { decision: 'approved', by: 'reviewer' })
  assert.equal(await isGateSatisfied('G0_outline', { dramaId: drama.id }), true)

  // Mutate underlying drama description -> material_hash changes -> gate must no longer be satisfied
  await db.update(schema.dramas).set({ description: '篡改后大纲 v2', updatedAt: now() })
    .where(eq(schema.dramas.id, drama.id))
  assert.equal(await isGateSatisfied('G0_outline', { dramaId: drama.id }), false)
})

test('WO-02: resumePipeline rejects running status and rejects awaiting_human without gate record', async () => {
  const ts = now()
  const [drama] = await db.insert(schema.dramas).values({
    title: '并发与门拦截测试', createdAt: ts, updatedAt: ts,
  }).returning()
  const [ep] = await db.insert(schema.episodes).values({
    dramaId: drama.id, episodeNumber: 1, title: 'EP1', createdAt: ts, updatedAt: ts,
  }).returning()

  const dummyExec: any = {
    rewrite: async () => {},
    extract: async () => {},
    generateAssets: async () => {},
    breakStoryboards: async () => {},
    videoPrompts: async () => {},
    generateStoryboardVideo: async () => {},
    synthesizeTts: async () => {},
    merge: async () => {},
    summarize: async () => {},
  }

  // Insert a running run directly and verify resumePipeline refuses it
  const [runningRun] = await db.insert(schema.pipelineRuns).values({
    episodeId: ep.id, dramaId: drama.id, stage: 'video', status: 'running',
    mode: 'auto', paused: 0, checkpoints: '{}', options: '{}', log: '[]',
    createdAt: ts, updatedAt: ts,
  }).returning()

  await assert.rejects(
    () => resumePipeline(runningRun.id, dummyExec),
    /running 状态，禁止重复 resume/,
  )

  // Insert an awaiting_human run with NO pending_gate_id and verify resumePipeline refuses it
  const [orphanRun] = await db.insert(schema.pipelineRuns).values({
    episodeId: ep.id, dramaId: drama.id, stage: 'rewrite', status: 'awaiting_human',
    mode: 'auto', paused: 0, checkpoints: '{}', options: '{}', log: '[]',
    createdAt: ts, updatedAt: ts,
  }).returning()

  await assert.rejects(
    () => resumePipeline(orphanRun.id, dummyExec, { approve: true }),
    /缺失关联审美门记录/,
  )

  // Concurrent startEpisodePipeline lock test on a fresh episode
  const [ep2] = await db.insert(schema.episodes).values({
    dramaId: drama.id, episodeNumber: 2, title: 'EP2', createdAt: ts, updatedAt: ts,
  }).returning()
  let releaseGate!: () => void
  const slowExec = {
    ...dummyExec,
    rewrite: () => new Promise<void>(r => { releaseGate = r }),
  }
  const p1 = startEpisodePipeline(ep2.id, slowExec)
  await assert.rejects(
    () => startEpisodePipeline(ep2.id, slowExec),
    /禁止并发重复发车/,
  )
  await p1
  if (releaseGate) releaseGate()
})
