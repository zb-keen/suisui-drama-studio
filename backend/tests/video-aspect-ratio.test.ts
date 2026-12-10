/**
 * 回归：视频线不按画幅推导尺寸（2026-12-10 试点实证）。
 * 旧行为：generateVideo 从不推导 aspectRatio，pipeline/batch 调用又不传参，
 * wan 适配器拿到空值回退 adaptive + 分辨率默认 1080P → 9:16 剧目 5 镜全出 1920x1080 横版。
 * 新行为：服务层统一推导——未显式指定时按 dramas.aspect_ratio 归一到视频支持比集
 * 最近合法值、按本集 resolution 推导档位，落进任务参数供各适配器消费。
 * （generateVideo 入队即异步执行、会真调外部 API，故集成层不直测；推导纯函数单测
 * + 接线结构断言，与仓内既有测试范式一致。）
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

// generation.ts 连带 db 模块：先把数据目录指向临时库，绝不打开真实库
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'suisui-video-ratio-'))
process.env.SQLITE_PATH = path.join(root, 'suisui.sqlite3')
process.env.SUISUI_DATA_DIR = root
process.env.STORAGE_PATH = path.join(root, 'static')
process.env.MYSQL_AUTO_IMPORT = 'false'

const { videoRatioForAspectRatio } = await import('../src/services/generation.ts')

test('videoRatioForAspectRatio：合法画幅原样命中支持集', () => {
  assert.equal(videoRatioForAspectRatio('9:16'), '9:16')
  assert.equal(videoRatioForAspectRatio('16:9'), '16:9')
  assert.equal(videoRatioForAspectRatio('1:1'), '1:1')
  assert.equal(videoRatioForAspectRatio('4:3'), '4:3')
  assert.equal(videoRatioForAspectRatio('3:4'), '3:4')
})

test('videoRatioForAspectRatio：集外画幅取最近合法值', () => {
  assert.equal(videoRatioForAspectRatio('9:21'), '9:16') // 超竖 → 最近的竖版
  assert.equal(videoRatioForAspectRatio('21:9'), '16:9') // 超宽 → 最近的横版
  assert.equal(videoRatioForAspectRatio('3:2'), '4:3')
  assert.equal(videoRatioForAspectRatio('5:4'), '4:3')
  assert.equal(videoRatioForAspectRatio('1080x1920'), '9:16') // 像素式写法同样解析
})

test('videoRatioForAspectRatio：非法/缺失返回 undefined（不写参数、适配器回退）', () => {
  assert.equal(videoRatioForAspectRatio(undefined), undefined)
  assert.equal(videoRatioForAspectRatio(null), undefined)
  assert.equal(videoRatioForAspectRatio(''), undefined)
  assert.equal(videoRatioForAspectRatio('abc'), undefined)
  assert.equal(videoRatioForAspectRatio('0:16'), undefined)
})

test('generateVideo 接线：任务参数走服务层推导而非调用方原值直存', () => {
  const src = fs.readFileSync(
    path.join(path.dirname(fileURLToPath(import.meta.url)), '../src/services/generation.ts'), 'utf8')
  assert.match(src, /const aspectRatio = await resolveVideoAspectRatio\(params\)/)
  assert.match(src, /const resolution = await resolveVideoResolution\(params\)/)
  assert.match(src, /resolution: normalizeStoredVideoResolution\(resolution\)/)
  // 只查 generateVideo 函数体内 createTask 的落账段（processTask 读已存参数处同名写法合法，不在范围）
  const fnStart = src.indexOf('export async function generateVideo')
  const fnEnd = src.indexOf('async function createTask', fnStart)
  const fnBody = src.slice(fnStart, fnEnd)
  assert.match(fnBody, /aspectRatio,\n/)
  assert.doesNotMatch(fnBody, /aspectRatio: params\.aspectRatio/)
  assert.doesNotMatch(fnBody, /normalizeStoredVideoResolution\(params\.resolution\)/)
})
