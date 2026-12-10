/**
 * 回归：双模式分叉——流水线路径不补 final_prompt（2026-12-10 试点实证）。
 * 旧行为：pipeline 执行器资产步只用 appearance 兜底、从不调 ensure*FinalPrompt，
 * 界面手点路径会调；CLI/自动模式下角色 final_prompt 为空被 preflight 拦下，
 * 试点靠手工调 API 才补齐。
 * 新行为：资产步生图前复用 UI 路径同一组 ensure 函数补齐（已有提示词直接返回、不调 Agent）。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

// final-prompt.ts 连带 db 模块：先把数据目录指向临时库，绝不打开真实库
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'suisui-final-prompt-'))
process.env.SQLITE_PATH = path.join(root, 'suisui.sqlite3')
process.env.SUISUI_DATA_DIR = root
process.env.STORAGE_PATH = path.join(root, 'static')
process.env.MYSQL_AUTO_IMPORT = 'false'

const { db, schema } = await import('../src/db/index.ts')
const { ensureCharacterFinalPrompt, ensureSceneFinalPrompt } = await import('../src/services/final-prompt.ts')
const { now } = await import('../src/utils/response.ts')

test('pipeline 资产步接线：生图前调 ensure 补 final_prompt，返回值优先于兜底', () => {
  const src = fs.readFileSync(
    path.join(path.dirname(fileURLToPath(import.meta.url)), '../src/services/pipeline-executors.ts'), 'utf8')
  assert.match(src, /import \{ ensureCharacterFinalPrompt, ensureSceneFinalPrompt \} from '\.\/final-prompt\.js'/)
  assert.match(src, /const finalPrompt = await ensureCharacterFinalPrompt\(ch, episode\.id\)/)
  assert.match(src, /const finalPrompt = await ensureSceneFinalPrompt\(scene, episode\.id\)/)
  assert.match(src, /prompt: finalPrompt \|\| ch\.appearance/)
  assert.match(src, /prompt: finalPrompt \|\| scene\.prompt/)
  assert.doesNotMatch(src, /prompt: ch\.finalPrompt \|\|/)
})

test('ensure 幂等：已有 final_prompt 的角色/场景直接返回原值、不调 Agent', async () => {
  const ts = now()
  const [drama] = await db.insert(schema.dramas)
    .values({ title: 'final_prompt 幂等', createdAt: ts, updatedAt: ts }).returning()
  const [episode] = await db.insert(schema.episodes)
    .values({ dramaId: drama.id, episodeNumber: 1, title: 'EP1', createdAt: ts, updatedAt: ts }).returning()
  const [ch] = await db.insert(schema.characters).values({
    dramaId: drama.id, name: '林晚', appearance: '长发披发', finalPrompt: '既有三视图提示词',
    createdAt: ts, updatedAt: ts,
  }).returning()
  assert.equal(await ensureCharacterFinalPrompt(ch, episode.id), '既有三视图提示词')

  const [scene] = await db.insert(schema.scenes).values({
    dramaId: drama.id, location: '咖啡馆', time: '白天', prompt: '兜底提示词', finalPrompt: '既有场景提示词',
    createdAt: ts, updatedAt: ts,
  }).returning()
  assert.equal(await ensureSceneFinalPrompt(scene, episode.id), '既有场景提示词')
})
