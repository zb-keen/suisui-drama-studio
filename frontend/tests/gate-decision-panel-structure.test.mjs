import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'

const panel = readFileSync(new URL('../app/components/episode/GateDecisionPanel.vue', import.meta.url), 'utf8')
const page = readFileSync(new URL('../app/views/drama/episode.vue', import.meta.url), 'utf8')
const api = readFileSync(new URL('../app/composables/useApi.ts', import.meta.url), 'utf8')

test('gate decision panel is mounted in the episode workbench', () => {
  assert.match(page, /GateDecisionPanel/)
  assert.match(page, /:drama-id="dramaId"/)
  assert.match(page, /:episode-id="epId"/)
})

test('panel presents the shared decision packet and all three decisions', () => {
  assert.match(panel, /待决断 · 审美门/)
  assert.match(panel, /gateAPI\.list\(\{ drama_id: props\.dramaId, status: 'awaiting' \}\)/)
  assert.match(panel, /'approved'/)
  assert.match(panel, /'approved_with_notes'/)
  assert.match(panel, /'rejected'/)
  assert.match(panel, /带意见通过/)
  assert.match(panel, /驳回重做/)
  // 带意见通过 / 驳回必须先填意见（与后端决断口径一致）
  assert.match(panel, /decision !== 'approved' && !note/)
})

test('panel supports G2 voice audition candidates and hands the run back after deciding', () => {
  assert.match(panel, /G2_voice_lock/)
  assert.match(panel, /type="radio"/)
  assert.match(panel, /selections/)
  assert.match(panel, /pipelineAPI\.resume\(gate\.run_id/)
})

test('useApi exposes the shared gate decision endpoints', () => {
  assert.match(api, /export const gateAPI/)
  assert.match(api, /`\/gates/)
  assert.match(api, /\/gates\/\$\{id\}\/decide/)
  assert.match(api, /export const pipelineAPI/)
  assert.match(api, /\/pipeline\/runs\/\$\{runId\}\/resume/)
})
