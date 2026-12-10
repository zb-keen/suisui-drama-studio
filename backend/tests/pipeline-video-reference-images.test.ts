/**
* 回归：流水线视频生成漏传钉版参考图（2026-12-10 试点实证，与 final_prompt 同族的双模式分叉）。
* 旧行为：pipeline-executors.generateStoryboardVideo 调 generateVideo 时从不解析 pins，
* 任务 params.referenceImageUrls 为空——视频模型只拿到文字提示词现编人物，
* 与 G1 锁定的定妆照不是同一人。任务路由（routes/tasks.ts）则会调
* resolveStoryboardReferenceImages 把 pins 解析成 reference_image_urls。
* 新行为：流水线路径生成前复用同一解析函数并把 referenceImageUrls 传入 generateVideo。
* （执行器直调会入队真任务调外部 API，故以解析层行为测试 + 执行器接线结构断言覆盖。）
*/
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test} from 'node:test'
import { fileURLToPath} from 'node:url'

// asset-versions.ts 连带 db 模块：先把数据目录指向临时库，绝不打开真实库
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'suisui-pipeline-refs-'))
process.env.SQLITE_PATH = path.join(root, 'suisui.sqlite3')
process.env.SUISUI_DATA_DIR = root
process.env.STORAGE_PATH = path.join(root, 'static')
process.env.MYSQL_AUTO_IMPORT = 'false'

const { db, schema} = await import('../src/db/index.ts')
const { registerAssetVersion, resolveStoryboardReferenceImages} = await import('../src/services/asset-versions.ts')
const { now} = await import('../src/utils/response.ts')

test('执行器接线：generateStoryboardVideo 经统一入口 submitStoryboardVideo 解析钉版参考图并传入 generateVideo', () => {
const execSrc = fs.readFileSync(
path.join(path.dirname(fileURLToPath(import.meta.url)), '../src/services/pipeline-executors.ts'), 'utf8')
const fnStart = execSrc.indexOf('async generateStoryboardVideo')
const fnEnd = execSrc.indexOf('async synthesizeTts', fnStart)
const fnBody = execSrc.slice(fnStart, fnEnd)
assert.match(fnBody, /submitStoryboardVideo\(/)
const genSrc = fs.readFileSync(
path.join(path.dirname(fileURLToPath(import.meta.url)), '../src/services/generation.ts'), 'utf8')
const subStart = genSrc.indexOf('export async function submitStoryboardVideo')
assert.ok(subStart >= 0)
const subBody = genSrc.slice(subStart, subStart + 2500)
assert.match(subBody, /resolveStoryboardReferenceImages\(/)
assert.match(subBody, /referenceImageUrls/)
})

test('钉版解析：参考图按 pins 出具体版本路径（场景在前、角色次之），且不随新版本漂移', async () => {
const ts = now()
const [drama] = await db.insert(schema.dramas)
.values({ title: '钉版参考图回归', createdAt: ts, updatedAt: ts}).returning()
const [episode] = await db.insert(schema.episodes)
.values({ dramaId: drama.id, episodeNumber: 1, title: 'EP1', createdAt: ts, updatedAt: ts}).returning()
const [ch] = await db.insert(schema.characters).values({
dramaId: drama.id, name: '林晚', appearance: '长发披发', createdAt: ts, updatedAt: ts,
}).returning()
const [scene] = await db.insert(schema.scenes).values({
dramaId: drama.id, location: '咖啡馆', time: '白天', prompt: '靠窗座位', createdAt: ts, updatedAt: ts,
}).returning()
await registerAssetVersion({ ownerType: 'character', ownerId: ch.id, localPath: 'static/images/linwan-v1.png'})
await registerAssetVersion({ ownerType: 'scene', ownerId: scene.id, localPath: 'static/images/cafe-v1.png'})

const [sb] = await db.insert(schema.storyboards).values({
episodeId: episode.id, storyboardNumber: 3, sceneId: scene.id,
description: '林晚坐在靠窗位置。', duration: 8, createdAt: ts, updatedAt: ts,
}).returning()
await db.insert(schema.storyboardCharacters).values({ storyboardId: sb.id, characterId: ch.id})

const { referenceImages} = await resolveStoryboardReferenceImages(sb.id)
assert.deepEqual(referenceImages, ['static/images/cafe-v1.png', 'static/images/linwan-v1.png'])

// 角色出了新版本后，既有 pins 仍指向 v1（参考图不取最新版，与任务路由同一口径）
await registerAssetVersion({ ownerType: 'character', ownerId: ch.id, localPath: 'static/images/linwan-v2.png'})
const again = await resolveStoryboardReferenceImages(sb.id)
assert.deepEqual(again.referenceImages, ['static/images/cafe-v1.png', 'static/images/linwan-v1.png'])
})
