import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'

const settingsPage = readFileSync(new URL('../app/pages/settings.vue', import.meta.url), 'utf8')

function evalObjectLiteral(marker) {
  const start = settingsPage.indexOf(marker)
  assert.notEqual(start, -1, `missing marker: ${marker}`)
  const openBrace = settingsPage.indexOf('{', start)
  let depth = 0
  for (let i = openBrace; i < settingsPage.length; i++) {
    const ch = settingsPage[i]
    if (ch === '{') depth++
    else if (ch === '}') {
      depth--
      if (depth === 0) {
        return new Function(`return (${settingsPage.slice(openBrace, i + 1)})`)()
      }
    }
  }
  throw new Error(`unterminated block for ${marker}`)
}

function evalQuickConfigs() {
  const start = settingsPage.indexOf('const bailianQuickConfigs = [')
  assert.notEqual(start, -1, 'missing bailianQuickConfigs')
  const openBracket = settingsPage.indexOf('[', start)
  let depth = 0
  for (let i = openBracket; i < settingsPage.length; i++) {
    const ch = settingsPage[i]
    if (ch === '[') depth++
    else if (ch === ']') {
      depth--
      if (depth === 0) {
        const BAILIAN_API_BASE = 'https://dashscope.aliyuncs.com'
        const BAILIAN_COMPAT_BASE = 'https://dashscope.aliyuncs.com/compatible-mode'
        return new Function('BAILIAN_API_BASE', 'BAILIAN_COMPAT_BASE',
          `return (${settingsPage.slice(openBracket, i + 1)})`)(BAILIAN_API_BASE, BAILIAN_COMPAT_BASE)
      }
    }
  }
  throw new Error('unterminated bailianQuickConfigs array')
}

test('Bailian quick config defaults: Qwen text, Wanx image, Wan 3.0 video, CosyVoice tts — all on DashScope', () => {
  const configs = evalQuickConfigs()
  assert.equal(configs.length, 4)

  const topByType = (type) =>
    configs
      .filter((c) => c.service_type === type)
      .sort((a, b) => (b.priority || 0) - (a.priority || 0))[0]

  const topText = topByType('text')
  assert.equal(topText.provider, 'openai')
  assert.equal(topText.model[0], 'qwen3-max')
  assert.equal(topText.base_url, 'https://dashscope.aliyuncs.com/compatible-mode')

  const topImage = topByType('image')
  assert.equal(topImage.provider, 'aliyun')
  assert.equal(topImage.model[0], 'wanx2.1-t2i-turbo')
  assert.equal(topImage.base_url, 'https://dashscope.aliyuncs.com')

  const topVideo = topByType('video')
  assert.equal(topVideo.provider, 'aliyun')
  assert.equal(topVideo.model[0], 'wan3.0-video')
  assert.equal(topVideo.base_url, 'https://dashscope.aliyuncs.com')

  const topTts = topByType('tts')
  assert.equal(topTts.provider, 'aliyun')
  assert.equal(topTts.model[0], 'cosyvoice-v3-flash')
  assert.equal(topTts.base_url, 'https://dashscope.aliyuncs.com')

  // Same order in array so the quick-catalog UI highlights the actual highest-priority default
  for (const type of ['text', 'image', 'video', 'tts']) {
    const list = configs.filter((c) => c.service_type === type)
    assert.equal(list[0], topByType(type), `${type} quick configs should list highest-priority first`)
  }
})

test('provider presets default first provider and model to deepseek-flash, gpt-image-2.5-flare, MiniMax-H3', () => {
  const presets = evalObjectLiteral('const providerPresets = {')

  const [firstTextProvider, firstTextPreset] = Object.entries(presets.text)[0]
  assert.equal(firstTextProvider, 'openai')
  assert.equal(firstTextPreset.models[0], 'deepseek-flash')

  const [firstImageProvider, firstImagePreset] = Object.entries(presets.image)[0]
  assert.equal(firstImageProvider, 'openai')
  assert.equal(firstImagePreset.models[0], 'gpt-image-2.5-flare')

  const [firstVideoProvider, firstVideoPreset] = Object.entries(presets.video)[0]
  assert.equal(firstVideoProvider, 'minimax')
  assert.equal(firstVideoPreset.models[0], 'MiniMax-H3')
})
