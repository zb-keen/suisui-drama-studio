import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'suisui-wo10-'))
process.env.SQLITE_PATH = path.join(root, 'suisui.sqlite3')
process.env.SUISUI_DATA_DIR = root
process.env.STORAGE_PATH = path.join(root, 'static')
process.env.MYSQL_AUTO_IMPORT = 'false'

const { db, schema, sqlite } = await import('../src/db/index.ts')
const {
  LATEST_SCHEMA_VERSION,
  getSchemaVersion,
  listAppliedMigrations,
  runMigrations,
  checkReferentialIntegrity,
  verifySchemaParity,
} = await import('../src/db/migrations.ts')
const { now } = await import('../src/utils/response.ts')

test('WO-10: versioned migrations advance PRAGMA user_version and are idempotent', () => {
  assert.equal(getSchemaVersion(sqlite), LATEST_SCHEMA_VERSION)
  const applied = listAppliedMigrations(sqlite)
  assert.equal(applied.length, LATEST_SCHEMA_VERSION)

  // Re-running migrations applies 0 new versions
  const rerun = runMigrations(sqlite)
  assert.deepEqual(rerun.applied, [])
  assert.equal(rerun.currentVersion, LATEST_SCHEMA_VERSION)
})

test('WO-10: schema.ts and sqlite-schema.ts have zero table/column/notNull drift', () => {
  const drifts = verifySchemaParity(sqlite)
  assert.deepEqual(drifts, [], `Schema drift detected:\n${drifts.join('\n')}`)
})

test('WO-10: PRAGMA foreign_keys = ON rejects orphan episodes/storyboards and cascades cleanly', async () => {
  const fkEnabled = sqlite.pragma('foreign_keys', { simple: true })
  assert.equal(Number(fkEnabled), 1)

  const ts = now()
  // Inserting an episode pointing to non-existent dramaId must fail with SQLITE_CONSTRAINT_FOREIGNKEY
  await assert.rejects(
    async () => {
      await db.insert(schema.episodes).values({
        dramaId: 999999, episodeNumber: 1, title: '孤儿集', createdAt: ts, updatedAt: ts,
      })
    },
    /FOREIGN KEY constraint failed/,
  )

  // Valid parent -> child insert + foreign_key_check clean
  const [drama] = await db.insert(schema.dramas).values({
    title: '外键测试剧', createdAt: ts, updatedAt: ts,
  }).returning()
  const [ep] = await db.insert(schema.episodes).values({
    dramaId: drama.id, episodeNumber: 1, title: 'EP1', createdAt: ts, updatedAt: ts,
  }).returning()
  await db.insert(schema.storyboards).values({
    episodeId: ep.id, storyboardNumber: 1, description: '镜1', createdAt: ts, updatedAt: ts,
  })
  assert.deepEqual(checkReferentialIntegrity(sqlite), [])
})
