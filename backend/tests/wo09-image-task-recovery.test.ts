import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'suisui-wo09-'))
process.env.SQLITE_PATH = path.join(root, 'suisui.sqlite3')
process.env.SUISUI_DATA_DIR = root
process.env.STORAGE_PATH = path.join(root, 'static')
process.env.MYSQL_AUTO_IMPORT = 'false'

const { db, schema } = await import('../src/db/index.ts')
const { eq } = await import('drizzle-orm')
const { now } = await import('../src/utils/response.ts')
const { recoverImageTask, recoverTask, resumeInterruptedTasks } = await import('../src/services/generation.ts')

test('WO-09: interrupted image task with localPath on disk recovers cleanly without restarting batch', async () => {
  const ts = now()
  const [drama] = await db.insert(schema.dramas).values({
    title: '图片恢复测试剧', createdAt: ts, updatedAt: ts,
  }).returning()
  const [ch] = await db.insert(schema.characters).values({
    dramaId: drama.id, name: '林晚', createdAt: ts, updatedAt: ts,
  }).returning()

  const rel = 'static/images/recovered-linwan.png'
  const abs = path.join(root, rel)
  await fs.mkdir(path.dirname(abs), { recursive: true })
  await fs.writeFile(abs, Buffer.from('fake-png-bytes'))

  const [task] = await db.insert(schema.sysTask).values({
    type: 'image',
    provider: 'dashscope',
    model: 'wanx2.1-t2i-turbo',
    status: 'processing',
    stage: 'downloading',
    dramaId: drama.id,
    characterId: ch.id,
    localPath: rel,
    prompt: '林晚定妆照',
    params: JSON.stringify({}),
    createdAt: ts,
    updatedAt: ts,
  }).returning()

  await resumeInterruptedTasks()

  const [freshTask] = await db.select().from(schema.sysTask).where(eq(schema.sysTask.id, task.id))
  assert.equal(freshTask.status, 'completed')
  assert.equal(freshTask.stage, 'completed')

  const [freshCh] = await db.select().from(schema.characters).where(eq(schema.characters.id, ch.id))
  assert.equal(freshCh.imageUrl, rel)
})

test('WO-09: recoverImageTask rejects upstream generation_failed and missing taskId/resultUrl', async () => {
  const ts = now()
  const [failedTask] = await db.insert(schema.sysTask).values({
    type: 'image', provider: 'dashscope', status: 'failed', stage: 'failed',
    errorCode: 'generation_failed', prompt: 'x', createdAt: ts, updatedAt: ts,
  }).returning()
  await assert.rejects(() => recoverImageTask(failedTask.id), /上游已确认生成失败/)

  const [noIdTask] = await db.insert(schema.sysTask).values({
    type: 'image', provider: 'dashscope', status: 'failed', stage: 'submitting',
    prompt: 'y', createdAt: ts, updatedAt: ts,
  }).returning()
  await assert.rejects(() => recoverTask(noIdTask.id), /未保存上游图片任务编号/)
})
