import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'

const root = new URL('..', import.meta.url)
const read = (path) => readFileSync(new URL(path, root), 'utf8')

test('P2: resume after needs_attention keeps the blocked stage (no hard-coded qc jump)', () => {
  const pipeline = read('src/services/pipeline.ts')
  assert.doesNotMatch(pipeline, /stage: 'qc', error: null, mode: 'auto'/)
  assert.match(pipeline, /从受阻阶段 \$\{run\.stage\} 重入自动驾驶/)
})

test('P2: regen and video stage are guarded by the G3/frame-lock hard check', () => {
  const pipeline = read('src/services/pipeline.ts')
  assert.match(pipeline, /async function storyboardVideoGateBlock/)
  assert.match(pipeline, /G3 分镜首验门未通过/)
  assert.match(pipeline, /尚无锁定分镜图，禁止生成视频/)
  // regen 路径与 video 阶段入口都必须调用守卫
  const calls = pipeline.match(/storyboardVideoGateBlock\(episode, /g) || []
  assert.ok(calls.length >= 2, `expected >=2 guard call sites, got ${calls.length}`)
})

test('P1: submitStoryboardVideo routes media via provider capabilities', () => {
  const generation = read('src/services/generation.ts')
  assert.match(generation, /decideVideoMediaRoute\(adapter\.capabilities/)
  assert.match(generation, /videoMode: route\.videoMode/)
  // 任务参数须留实际采用的 videoMode 供回读审计
  assert.match(generation, /videoMode: params\.videoMode/)
})

test('P1: preflight carries the provider media compatibility check', () => {
  const preflight = read('src/services/preflight.ts')
  assert.match(preflight, /provider_media_compatibility/)
  assert.match(preflight, /decideVideoMediaRoute\(caps/)
})
