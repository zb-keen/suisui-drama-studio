import assert from 'node:assert/strict'
import { test } from 'node:test'
import { decideVideoMediaRoute } from '../src/services/adapters/media-route'
import { AliyunWanVideoAdapter } from '../src/services/adapters/aliyun-wan-video'
import { VolcEngineVideoAdapter } from '../src/services/adapters/volcengine-video'
import { MiniMaxVideoAdapter } from '../src/services/adapters/minimax-video'

const WAN = new AliyunWanVideoAdapter().capabilities
const SEEDANCE = new VolcEngineVideoAdapter().capabilities
const MINIMAX = new MiniMaxVideoAdapter().capabilities
const FRAME = 'static/images/locked.png'
const REFS = ['static/images/scene.png', 'static/images/char-a.png', 'static/images/char-b.png']

test('adapter capabilities match each provider real media behavior', () => {
  // Wan 3.0 validateMedia 明文禁止首帧与参考素材混用
  assert.deepEqual(WAN, { supportsFirstFrame: true, supportsReferenceImages: true, allowFirstFrameWithRefs: false })
  // Seedance 根本不读 firstFrameUrl
  assert.deepEqual(SEEDANCE, { supportsFirstFrame: false, supportsReferenceImages: true, allowFirstFrameWithRefs: false })
  // MiniMax H3 首帧与参考素材可同传
  assert.deepEqual(MINIMAX, { supportsFirstFrame: true, supportsReferenceImages: true, allowFirstFrameWithRefs: true })
})

test('P1 regression: Wan with locked frame routes first_frame only, refs dropped', () => {
  const route = decideVideoMediaRoute(WAN, { lockedFrame: FRAME, referenceImages: REFS })
  assert.equal(route.videoMode, 'first_frame')
  assert.equal(route.firstFrameUrl, FRAME)
  assert.equal(route.referenceImageUrls, undefined)
  assert.equal(route.conflict, undefined)
})

test('Seedance with locked frame puts the frame first as reference anchor', () => {
  const route = decideVideoMediaRoute(SEEDANCE, { lockedFrame: FRAME, referenceImages: REFS })
  assert.equal(route.videoMode, 'first_frame_as_ref')
  assert.equal(route.firstFrameUrl, undefined)
  assert.deepEqual(route.referenceImageUrls, [FRAME, ...REFS])
})

test('MiniMax with locked frame keeps hybrid passthrough', () => {
  const route = decideVideoMediaRoute(MINIMAX, { lockedFrame: FRAME, referenceImages: REFS })
  assert.equal(route.videoMode, 'hybrid')
  assert.equal(route.firstFrameUrl, FRAME)
  assert.deepEqual(route.referenceImageUrls, REFS)
})

test('no locked frame falls back to reference_only', () => {
  const route = decideVideoMediaRoute(WAN, { lockedFrame: null, referenceImages: REFS })
  assert.equal(route.videoMode, 'reference_only')
  assert.deepEqual(route.referenceImageUrls, REFS)
})

test('explicit reference_only never smuggles the locked frame back in', () => {
  const route = decideVideoMediaRoute(WAN, { lockedFrame: FRAME, referenceImages: REFS, explicitMode: 'reference_only' })
  assert.equal(route.videoMode, 'reference_only')
  assert.equal(route.firstFrameUrl, undefined)
  assert.deepEqual(route.referenceImageUrls, REFS)
})

test('explicit hybrid on Wan is a conflict, never a silent downgrade', () => {
  const route = decideVideoMediaRoute(WAN, { lockedFrame: FRAME, referenceImages: REFS, explicitMode: 'hybrid' })
  assert.ok(route.conflict && route.conflict.includes('混传'))
})

test('explicit first_frame on Seedance is a conflict', () => {
  const route = decideVideoMediaRoute(SEEDANCE, { lockedFrame: FRAME, explicitMode: 'first_frame' })
  assert.ok(route.conflict && route.conflict.includes('不支持首帧'))
})
