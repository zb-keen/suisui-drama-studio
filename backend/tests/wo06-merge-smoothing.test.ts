import assert from 'node:assert/strict'
import { test } from 'node:test'

const {
  resolveEpisodeColorBaselineFilter,
  resolveTransitionPlan,
  buildVideoTransitionFilterGraph,
} = await import('../src/services/ffmpeg-merge.ts')

test('WO-06: resolveEpisodeColorBaselineFilter produces unified episode color grade by style or override', () => {
  const realistic = resolveEpisodeColorBaselineFilter('现代写实')
  assert.match(realistic, /eq=/)
  assert.match(realistic, /colorbalance=/)

  const noir = resolveEpisodeColorBaselineFilter('都市悬疑犯罪')
  assert.match(noir, /bs=0\.02/)

  const custom = resolveEpisodeColorBaselineFilter('现代写实', 'eq=contrast=1.1')
  assert.equal(custom, 'eq=contrast=1.1')
})

test('WO-06: resolveTransitionPlan chooses hard cut within same scene, dissolve across scenes, and respects explicit intent', () => {
  const plan = resolveTransitionPlan([
    { sceneId: 1, location: '咖啡馆', time: '白天', description: '镜头一' },
    { sceneId: 1, location: '咖啡馆', time: '白天', description: '镜头二' },
    { sceneId: 2, location: '雨夜街头', time: '夜晚', description: '镜头三' },
    { sceneId: 2, location: '雨夜街头', time: '夜晚', movement: '黑屏转场', description: '镜头四' },
  ])
  assert.equal(plan.length, 3)
  assert.equal(plan[0].kind, 'cut')
  assert.equal(plan[0].durationSec, 0)
  assert.equal(plan[1].kind, 'dissolve')
  assert.ok(plan[1].durationSec > 0)
  assert.equal(plan[2].kind, 'fadeblack')
  assert.ok(plan[2].durationSec > 0)
})

test('WO-06: buildVideoTransitionFilterGraph emits xfade chain with accurate cumulative offsets', () => {
  const probes = [
    { filePath: '/tmp/1.mp4', width: 720, height: 1280, pixFmt: 'yuv420p', hasAudio: false, durationSec: 4 },
    { filePath: '/tmp/2.mp4', width: 720, height: 1280, pixFmt: 'yuv420p', hasAudio: false, durationSec: 5 },
    { filePath: '/tmp/3.mp4', width: 720, height: 1280, pixFmt: 'yuv420p', hasAudio: false, durationSec: 3 },
  ]
  const transitions = [
    { fromIndex: 0, toIndex: 1, kind: 'cut' as const, durationSec: 0 },
    { fromIndex: 1, toIndex: 2, kind: 'dissolve' as const, durationSec: 0.4 },
  ]
  const graph = buildVideoTransitionFilterGraph(probes, transitions)
  assert.equal(graph.hasTransitions, true)
  assert.equal(graph.outputVideoLabel, 'vcat')
  assert.equal(graph.filterParts.length, 2)
  assert.match(graph.filterParts[0], /\[v0\]\[v1\]concat=n=2:v=1:a=0\[vx1\]/)
  // Offset after 4+5=9s minus 0.4s dissolve = 8.6s
  assert.match(graph.filterParts[1], /\[vx1\]\[v2\]xfade=transition=fade:duration=0\.400:offset=8\.6\[vcat\]/)
})
