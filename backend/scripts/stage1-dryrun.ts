/**
 * 阶段 1 · 资产锁定层本地干跑（不调任何外部 API）
 * 用法：npx tsx scripts/stage1-dryrun.ts
 * 在临时 SQLite 库上直调服务层验证：版本登记 → 分镜钉版 → 按 pins 解析 → 改钉 → 场景圣经/版本。
 * 结果 JSON 写到 ../BUILD-evidence/stage1-dryrun.json
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'suisui-stage1-'))
process.env.SQLITE_PATH = path.join(tmpDir, 'dryrun.sqlite3')

const { db, getInsertId, schema } = await import('../src/db/index.js')
const { eq } = await import('drizzle-orm')
const av = await import('../src/services/asset-versions.js')
const { writeBackImageAssets } = await import('../src/services/generation.js')
const { now } = await import('../src/utils/response.js')

interface Assertion { name: string; pass: boolean; detail: string }
const assertions: Assertion[] = []
function check(name: string, cond: boolean, detail: unknown) {
  assertions.push({ name, pass: !!cond, detail: String(detail) })
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name} — ${detail}`)
}

const ts = now()
// ── 造假剧 / 假集 / 假角色 / 假造型 / 假场景 / 假分镜 ─────────────────────────
const dramaId = getInsertId(await db.insert(schema.dramas).values({ title: '干跑假剧', status: 'draft', createdAt: ts, updatedAt: ts }))
const episodeId = getInsertId(await db.insert(schema.episodes).values({ dramaId, episodeNumber: 1, title: '第1集', createdAt: ts, updatedAt: ts }))
const characterId = getInsertId(await db.insert(schema.characters).values({ dramaId, name: '假穗穗', finalPrompt: 'char-final-prompt', createdAt: ts, updatedAt: ts }))
const stylingId = getInsertId(await db.insert(schema.characterStylings).values({ dramaId, characterId, name: '日常装', styling: '米色毛衣', finalPrompt: 'styling-final-prompt', createdAt: ts, updatedAt: ts }))
const sceneId = getInsertId(await db.insert(schema.scenes).values({ dramaId, episodeId, location: '假客厅', time: '白天', prompt: '温馨客厅', createdAt: ts, updatedAt: ts }))

async function makeStoryboard(num: number, withStyling = false) {
  const sbId = getInsertId(await db.insert(schema.storyboards).values({
    episodeId, sceneId, storyboardNumber: num, title: `分镜${num}`, createdAt: ts, updatedAt: ts,
  }))
  await db.insert(schema.storyboardCharacters).values({ storyboardId: sbId, characterId, stylingId: withStyling ? stylingId : null })
  return sbId
}
const sb1 = await makeStoryboard(1)
const sb2 = await makeStoryboard(2, true)

// ── 1) 角色定妆主图登记 v1 → 分镜钉 v1 → 登记 v2 → 解析仍返回 v1 ─────────────
const charV1 = await av.registerAssetVersion({ ownerType: 'character', ownerId: characterId, localPath: 'images/fake/char-v1.png', provider: 'dryrun', model: 'fake-model' })
check('角色定妆主图登记为 v1', charV1.version === 1 && charV1.slot === 'main_portrait', `version=${charV1.version} slot=${charV1.slot}`)

const pins1 = await av.ensureStoryboardPins(sb1)
const charPin1 = pins1.find(p => p.ownerType === 'character')
check('分镜首次钉版钉住角色 v1', charPin1?.assetVersionId === charV1.id, `pin.asset_version_id=${charPin1?.assetVersionId} v1.id=${charV1.id}`)

const charV2 = await av.registerAssetVersion({ ownerType: 'character', ownerId: characterId, localPath: 'images/fake/char-v2.png', provider: 'dryrun', model: 'fake-model' })
check('角色定妆主图再登记为 v2（旧版保留）', charV2.version === 2, `version=${charV2.version}`)

const resolved1 = await av.resolveStoryboardReferenceImages(sb1)
check('按 pins 解析返回 v1 路径而非 v2', resolved1.referenceImages.includes('images/fake/char-v1.png') && !resolved1.referenceImages.includes('images/fake/char-v2.png'), JSON.stringify(resolved1.referenceImages))

// ── 2) 生成回写自动登记 v3（writeBackImageAssets 路径） ──────────────────────
const taskId = getInsertId(await db.insert(schema.sysTask).values({
  type: 'image', characterId, provider: 'dryrun', model: 'fake-model', params: '{}', status: 'completed', createdAt: ts, updatedAt: ts,
}))
const [taskRow] = await db.select().from(schema.sysTask).where(eq(schema.sysTask.id, taskId))
await writeBackImageAssets(taskRow, 'images/fake/char-v3.png')
const charHistory = await av.listAssetVersions('character', characterId)
const [charRow] = await db.select().from(schema.characters).where(eq(schema.characters.id, characterId))
check('生图回写自动登记 v3 且业务表 image_url 更新', charHistory.length === 3 && charHistory[2].version === 3 && charRow.imageUrl === 'images/fake/char-v3.png',
  `history=${charHistory.map(v => `v${v.version}:${v.localPath}`).join(',')} image_url=${charRow.imageUrl}`)
const resolvedAfterV3 = await av.resolveStoryboardReferenceImages(sb1)
check('v3 出现后 pins 解析仍返回 v1（不取最新版）', resolvedAfterV3.referenceImages.includes('images/fake/char-v1.png'), JSON.stringify(resolvedAfterV3.referenceImages))

// ── 3) 改钉：显式换到 v2 后解析返回 v2 ───────────────────────────────────────
const pinsAfterRepin = await av.repinStoryboardAsset(sb1, charV2.id)
const charPin2 = pinsAfterRepin.find(p => p.ownerType === 'character')
const resolved2 = await av.resolveStoryboardReferenceImages(sb1)
check('显式改钉到 v2 后解析返回 v2', charPin2?.assetVersionId === charV2.id && resolved2.referenceImages.includes('images/fake/char-v2.png'),
  `pin=${charPin2?.assetVersionId} resolved=${JSON.stringify(resolved2.referenceImages)}`)

// ── 4) 造型版本：回写登记 v1 + 手动登记 v2，历史完整、业务表指向最新 ─────────
const stylingTaskId = getInsertId(await db.insert(schema.sysTask).values({
  type: 'image', stylingId, provider: 'dryrun', model: 'fake-model', params: '{}', status: 'completed', createdAt: ts, updatedAt: ts,
}))
const [stylingTaskRow] = await db.select().from(schema.sysTask).where(eq(schema.sysTask.id, stylingTaskId))
await writeBackImageAssets(stylingTaskRow, 'images/fake/styling-v1.png')
await av.registerAssetVersion({ ownerType: 'styling', ownerId: stylingId, localPath: 'images/fake/styling-v2.png' })
const stylingHistory = await av.listAssetVersions('styling', stylingId)
check('造型版本历史完整 [v1,v2] 且旧版可回溯', stylingHistory.length === 2 && stylingHistory[0].localPath === 'images/fake/styling-v1.png' && stylingHistory[1].localPath === 'images/fake/styling-v2.png',
  stylingHistory.map(v => `v${v.version}:${v.localPath}`).join(','))
const sb2Pins = await av.ensureStoryboardPins(sb2)
const stylingPin = sb2Pins.find(p => p.ownerType === 'styling')
check('带造型的分镜钉版优先钉造型当前版 v2', stylingPin?.asset_version?.localPath === 'images/fake/styling-v2.png', `pin=${stylingPin?.asset_version?.localPath}`)

// ── 5) 场景圣经 + 两版图 + 版本历史 ──────────────────────────────────────────
const bible = {
  geometry: '长方形客厅，沙发靠北墙，窗在东侧',
  materials: '布艺沙发、原木茶几、米白墙面',
  lighting: '东窗自然光为主光，暖色顶灯补光',
  fixed_variable: { fixed: ['沙发位置', '窗位置'], variable: ['茶几摆件'] },
  state_notes: '默认整洁状态；剧情可变凌乱需另钉状态',
}
const sceneAfterBible = await av.updateSceneBible(sceneId, bible)
const parsedBible = sceneAfterBible?.bible ? JSON.parse(sceneAfterBible.bible) : {}
check('场景 bible 五层写入且 version 推进到 2', Object.keys(parsedBible).length === 5 && sceneAfterBible?.version === 2,
  `layers=${Object.keys(parsedBible).join('/')} version=${sceneAfterBible?.version}`)

const sceneV1 = await av.registerAssetVersion({ ownerType: 'scene', ownerId: sceneId, localPath: 'images/fake/scene-v1.png' })
const sb3 = await makeStoryboard(3)
const sb3Pins = await av.ensureStoryboardPins(sb3)
const scenePin = sb3Pins.find(p => p.ownerType === 'scene')
check('新分镜钉住场景 v1', scenePin?.assetVersionId === sceneV1.id, `pin=${scenePin?.assetVersionId} v1.id=${sceneV1.id}`)
const sceneV2 = await av.registerAssetVersion({ ownerType: 'scene', ownerId: sceneId, localPath: 'images/fake/scene-v2.png' })
const sceneHistory = await av.listAssetVersions('scene', sceneId)
const [sceneRow] = await db.select().from(schema.scenes).where(eq(schema.scenes.id, sceneId))
check('场景版本历史完整 [v1,v2]，scenes.version 随登记推进到 4', sceneHistory.length === 2 && sceneV2.version === 2 && sceneRow.version === 4,
  `history=${sceneHistory.map(v => `v${v.version}`).join(',')} scene.version=${sceneRow.version}`)
const resolved3 = await av.resolveStoryboardReferenceImages(sb3)
check('场景 v2 出现后已钉分镜仍解析 v1（且场景图排第一）', resolved3.referenceImages[0] === 'images/fake/scene-v1.png', JSON.stringify(resolved3.referenceImages))

// ── 6) 指定版本查询 ──────────────────────────────────────────────────────────
const fetched = await av.getAssetVersion(charV1.id)
check('按 id 取指定版本（v1 仍可回溯）', fetched?.version === 1 && fetched?.localPath === 'images/fake/char-v1.png', `fetched v${fetched?.version}:${fetched?.localPath}`)

// ── 输出证据 ─────────────────────────────────────────────────────────────────
const failed = assertions.filter(a => !a.pass)
const evidence = {
  stage: 1,
  dryrun: true,
  external_api_called: false,
  db: 'temporary sqlite (tmpdir)',
  assertions,
  summary: { total: assertions.length, pass: assertions.length - failed.length, fail: failed.length },
  finished_at: new Date().toISOString(),
}
const outPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../BUILD-evidence/stage1-dryrun.json')
fs.mkdirSync(path.dirname(outPath), { recursive: true })
fs.writeFileSync(outPath, JSON.stringify(evidence, null, 2))
console.log(`\n证据已写入 ${outPath}：${evidence.summary.pass}/${evidence.summary.total} pass`)
fs.rmSync(tmpDir, { recursive: true, force: true })
process.exit(failed.length ? 1 : 0)
