import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEFAULT_PROMPTS } from '../src/agents/index.js'
import { assertSingleShotDescription, deriveSingleShotDuration } from '../src/agents/tools/storyboard-tools.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const backendRoot = path.resolve(__dirname, '..')

test('WO-00: storyboard_breaker prompt & skill enforce single-shot granularity without 8-15s multi-subshot rules', () => {
  const promptMd = fs.readFileSync(path.join(backendRoot, 'workspace/prompts/storyboard_breaker.md'), 'utf-8')
  const skillMd = fs.readFileSync(path.join(backendRoot, 'workspace/skills/storyboard-breaker/SKILL.md'), 'utf-8')
  const embedded = DEFAULT_PROMPTS.storyboard_breaker.instructions

  for (const content of [promptMd, skillMd, embedded]) {
    assert.doesNotMatch(content, /8-15\s*秒/, '旧 8-15 秒段落定义应已移除')
    assert.doesNotMatch(content, /2-4\s*个子镜头/, '旧 2-4 个子镜头定义应已移除')
    assert.doesNotMatch(content, /500字\/分钟/, '旧字数除 500 锚定公式应已移除')
    assert.match(content, /一个分镜\s*[＝=]\s*一个镜头\s*[＝=]\s*一张/, '应明确单镜单分镜图核心定义')
  }
})

test('WO-00: assertSingleShotDescription rejects multi-subshot packing and allows single shot', () => {
  assert.doesNotThrow(() => assertSingleShotDescription('林晚端起咖啡杯轻声说：「谢谢。」', 1))
  assert.doesNotThrow(() => assertSingleShotDescription('【镜头1】林晚低头看表。', 1))
  assert.throws(
    () => assertSingleShotDescription('【镜头1】林晚进门。【镜头2】陈恺抬头看她。', 2),
    /多个子镜头/,
  )
})

test('WO-00: deriveSingleShotDuration derives duration from dialogue length and defaults silent shots to 3s', () => {
  // Silent shot without requested duration defaults to 3s (not legacy 10s)
  assert.equal(deriveSingleShotDuration('咖啡馆窗边空镜，阳光洒在木桌上。'), 3)
  // Explicit duration on silent shot is respected
  assert.equal(deriveSingleShotDuration('咖啡馆窗边空镜。', 4), 4)
  // Dialogue-heavy shot enforces dialogue floor ceil(chars / 4.5 + 1.5)
  const longLine = '林晚说：「介绍人没告诉你吗？今天这局是我借自家店随手赴的，不用这么客气。」'
  const dur = deriveSingleShotDuration(longLine, 2)
  assert.ok(dur >= 8, `expected dialogue-driven duration >= 8s, got ${dur}s`)
})
