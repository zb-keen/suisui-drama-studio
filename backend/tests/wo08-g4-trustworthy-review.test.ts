import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'suisui-wo08-'))
process.env.SQLITE_PATH = path.join(root, 'suisui.sqlite3')
process.env.SUISUI_DATA_DIR = root
process.env.STORAGE_PATH = path.join(root, 'static')
process.env.MYSQL_AUTO_IMPORT = 'false'

const { db, schema } = await import('../src/db/index.ts')
const { eq } = await import('drizzle-orm')
const { now } = await import('../src/utils/response.ts')
const { buildGatePacket, openGate, decideGate } = await import('../src/services/aesthetic-gates.ts')

test('WO-08: G4 packet measures real video metadata & blocks approval when hard quality checklist fails', async () => {
  const ts = now()
  const [drama] = await db.insert(schema.dramas).values({
    title: 'G4终审测试剧', aspectRatio: '9:16', createdAt: ts, updatedAt: ts,
  }).returning()
  const rel = 'static/merged/ep1-final.mp4'
  const abs = path.join(root, rel)
  await fs.mkdir(path.dirname(abs), { recursive: true })
  await fs.writeFile(abs, Buffer.from('mock-merged-mp4'))

  const [ep] = await db.insert(schema.episodes).values({
    dramaId: drama.id, episodeNumber: 1, title: 'EP1',
    duration: 0, // stale DB value = 0; G4 must probe actual file instead!
    videoUrl: rel, thumbnail: 'static/posters/ep1.jpg',
    createdAt: ts, updatedAt: ts,
  }).returning()

  // Seed 2 shots, only 1 passed -> hard checklist all_shots_qc_passed must fail
  await db.insert(schema.storyboards).values([
    { episodeId: ep.id, storyboardNumber: 1, description: '镜1', qcStatus: 'passed', createdAt: ts, updatedAt: ts },
    { episodeId: ep.id, storyboardNumber: 2, description: '镜2', qcStatus: 'rejected', createdAt: ts, updatedAt: ts },
  ])

  const badPacket = await buildGatePacket('G4_final_review', { dramaId: drama.id, episodeId: ep.id }, {
    probe: async () => ({ durationSec: 42.5, width: 720, height: 1280, hasAudio: true }),
  })
  assert.equal(badPacket.measured_metrics?.duration_sec, 42.5)
  assert.equal(badPacket.measured_metrics?.total_shots, 2)
  assert.equal(badPacket.measured_metrics?.passed_shots, 1)
  assert.match(badPacket.materials[2].text || '', /实测时长：42\.5s/)
  assert.match(badPacket.materials[2].text || '', /镜数（QC通过\/总镜数）：1\/2/)

  const badGate = await openGate({ gateType: 'G4_final_review', dramaId: drama.id, episodeId: ep.id, packet: badPacket })
  await assert.rejects(
    () => decideGate(badGate.id, { decision: 'approved', by: 'reviewer' }),
    /G4 质量清单硬项未达标，禁止通过/,
  )
  // Rejection is allowed
  await decideGate(badGate.id, { decision: 'rejected', by: 'reviewer', notes: '镜2未过审，重做' })

  // Fix shot 2 -> passed, re-build packet & approve succeeds
  await db.update(schema.storyboards).set({ qcStatus: 'passed', updatedAt: now() })
    .where(eq(schema.storyboards.episodeId, ep.id))
  const goodPacket = await buildGatePacket('G4_final_review', { dramaId: drama.id, episodeId: ep.id }, {
    probe: async () => ({ durationSec: 42.5, width: 720, height: 1280, hasAudio: true }),
  })
  assert.equal(goodPacket.quality_checklist?.filter(c => c.hard && !c.passed).length, 0)
  const goodGate = await openGate({ gateType: 'G4_final_review', dramaId: drama.id, episodeId: ep.id, packet: goodPacket })
  const approved = await decideGate(goodGate.id, { decision: 'approved', by: 'reviewer' })
  assert.equal(approved.status, 'approved')
})

test('WO-08: GateDecisionPanel.vue renders non-text description even when media path is missing', async () => {
  const vueSrc = await fs.readFile(
    path.join(path.dirname(new URL(import.meta.url).pathname), '../../frontend/app/components/episode/GateDecisionPanel.vue'),
    'utf8',
  )
  const descIdx = vueSrc.indexOf('class="gate-desc"')
  const missingIdx = vueSrc.indexOf('class="gate-missing"')
  assert.ok(descIdx > 0 && missingIdx > 0 && descIdx < missingIdx, 'gate-desc must precede gate-missing')
})
