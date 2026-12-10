import { test } from 'node:test'
import assert from 'node:assert/strict'
import { VolcEngineVideoAdapter } from '../src/services/adapters/volcengine-video.js'
import { MiniMaxVideoAdapter } from '../src/services/adapters/minimax-video.js'
import { OpenAIImageAdapter } from '../src/services/adapters/openai-image.js'
import { GeminiImageAdapter } from '../src/services/adapters/gemini-image.js'
import { VolcEngineImageAdapter } from '../src/services/adapters/volcengine-image.js'
import { isOfficialProvider, getTextProviderBaseUrl } from '../src/services/ai.js'
import { AliyunImageAdapter, normalizeWanxSize } from '../src/services/adapters/aliyun-image.js'
import { buildCosyVoiceRequest, COSYVOICE_SUPPORTED_MODELS } from '../src/services/adapters/aliyun-cosyvoice-tts.js'
import { imageSizeForAspectRatio } from '../src/services/generation.js'

const baseCfg = (provider: string, baseUrl: string, model: string) => ({
  id: 1,
  provider,
  baseUrl,
  apiKey: 'test-key',
  model,
})

test('VolcEngineVideoAdapter supports Seedance 2.5 (up to 30s & 1080p) and Seedance 2.0', () => {
  const adapter = new VolcEngineVideoAdapter()

  const req25 = adapter.buildGenerateRequest(
    baseCfg('volcengine', 'https://ark.cn-beijing.volces.com', 'doubao-seedance-2-5-flash-261115'),
    { id: 1, model: 'doubao-seedance-2-5-flash-261115', prompt: 'hero walks', duration: 25, resolution: '1080p', aspectRatio: '16:9' },
  )
  assert.equal((req25.body as any).model, 'doubao-seedance-2-5-flash-261115')
  assert.equal((req25.body as any).duration, 25)
  assert.equal((req25.body as any).resolution, '1080p')

  const req25Std = adapter.buildGenerateRequest(
    baseCfg('volcengine', 'https://ark.cn-beijing.volces.com', 'doubao-seedance-2-5-260628'),
    { id: 2, model: 'doubao-seedance-2-5-260628', prompt: 'battle scene', duration: 35, resolution: '720p', aspectRatio: '16:9' },
  )
  assert.equal((req25Std.body as any).duration, 30)
  assert.equal((req25Std.body as any).resolution, '720p')

  const req20 = adapter.buildGenerateRequest(
    baseCfg('volcengine', 'https://ark.cn-beijing.volces.com', 'doubao-seedance-2-0-mini-260615'),
    { id: 3, model: 'doubao-seedance-2-0-mini-260615', prompt: 'short scene', duration: 25, resolution: '1080p', aspectRatio: '16:9' },
  )
  assert.equal((req20.body as any).duration, 15)
  assert.equal((req20.body as any).resolution, '720p')
})

test('MiniMaxVideoAdapter maps resolutions safely for MiniMax-H3-Max (480P/768P) vs MiniMax-H3 (768P/2K)', () => {
  const adapter = new MiniMaxVideoAdapter()

  const max480 = adapter.buildGenerateRequest(
    baseCfg('minimax', 'https://api.minimaxi.com', 'MiniMax-H3-Max'),
    { id: 1, model: 'MiniMax-H3-Max', prompt: 'scene', duration: 8, resolution: '480p' },
  )
  assert.equal((max480.body as any).resolution, '480P')

  const max1080 = adapter.buildGenerateRequest(
    baseCfg('minimax', 'https://api.minimaxi.com', 'MiniMax-H3-Max'),
    { id: 2, model: 'MiniMax-H3-Max', prompt: 'scene', duration: 8, resolution: '1080p' },
  )
  assert.equal((max1080.body as any).resolution, '768P')

  const std1080 = adapter.buildGenerateRequest(
    baseCfg('minimax', 'https://api.minimaxi.com', 'MiniMax-H3'),
    { id: 3, model: 'MiniMax-H3', prompt: 'scene', duration: 8, resolution: '1080p' },
  )
  assert.equal((std1080.body as any).resolution, '2K')
})

test('Image adapters support gpt-image-2.5/2.6, gemini-nano-banana-2.1, and doubao-seedream-5-5', () => {
  const openai = new OpenAIImageAdapter()
  const gpt26 = openai.buildGenerateRequest(
    baseCfg('openai', 'https://api.example.com', 'gpt-image-2.6-sunburst'),
    { id: 1, model: 'gpt-image-2.6-sunburst', prompt: 'cyberpunk street', size: '1920x1080' },
  )
  assert.equal((gpt26.body as any).model, 'gpt-image-2.6-sunburst')
  assert.equal((gpt26.body as any).size, '1920x1088')
  assert.equal((gpt26.body as any).response_format, undefined)

  const gemini = new GeminiImageAdapter()
  const banana = gemini.buildGenerateRequest(
    baseCfg('gemini', 'https://api.example.com', 'gemini-nano-banana-2.1'),
    { id: 2, model: 'gemini-nano-banana-2.1', prompt: 'anime heroine', size: '1920x1080' },
  )
  assert.match(banana.url, /\/v1beta\/models\/gemini-nano-banana-2\.1:generateContent/)

  const volc = new VolcEngineImageAdapter()
  const seedream = volc.buildGenerateRequest(
    baseCfg('volcengine', 'https://ark.cn-beijing.volces.com', 'doubao-seedream-5-5-261028'),
    {
      id: 3,
      model: 'doubao-seedream-5-5-261028',
      prompt: 'ancient palace',
      size: '1920x1080',
      referenceImages: JSON.stringify(['data:image/png;base64,AAAA']),
    },
  )
  assert.equal((seedream.body as any).model, 'doubao-seedream-5-5-261028')
  assert.equal((seedream.body as any).size, '1920x1080')
  assert.equal((seedream.body as any).watermark, false)
  assert.equal((seedream.body as any).image, 'data:image/png;base64,AAAA')
})

test('Anthropic Claude is supported as an official text provider', () => {
  assert.equal(isOfficialProvider('text', 'anthropic'), true)
  assert.equal(isOfficialProvider('image', 'anthropic'), false)
  assert.equal(
    getTextProviderBaseUrl(baseCfg('anthropic', 'https://api.anthropic.com', 'claude-sonnet-5-5')),
    'https://api.anthropic.com/v1',
  )
})

test('Aliyun providers are official for image and tts, with working Bailian adapters', () => {
  assert.equal(isOfficialProvider('image', 'aliyun'), true)
  assert.equal(isOfficialProvider('tts', 'aliyun'), true)
  assert.equal(isOfficialProvider('tts', 'dryrun'), true)
  assert.equal(isOfficialProvider('text', 'aliyun'), false)

  const image = new AliyunImageAdapter()
  const req = image.buildGenerateRequest(
    baseCfg('aliyun', 'https://dashscope.aliyuncs.com', 'wanx2.1-t2i-turbo'),
    { id: 1, model: 'wanx2.1-t2i-turbo', prompt: 'a sheep in a studio', size: '1280x720' },
  )
  assert.equal(req.url, 'https://dashscope.aliyuncs.com/api/v1/services/aigc/text2image/image-synthesis')
  assert.equal(req.headers['X-DashScope-Async'], 'enable')
  assert.deepEqual(req.body, {
    model: 'wanx2.1-t2i-turbo',
    input: { prompt: 'a sheep in a studio' },
    parameters: { size: '1280*720', n: 1 },
  })
  assert.equal(normalizeWanxSize('1024*1024'), '1024*1024')
  assert.equal(normalizeWanxSize('bad'), '1024*1024')
  // 尺寸钳制安全网：宽高按比例缩放进 [512,1440]，任何输入不提交超限尺寸
  assert.equal(normalizeWanxSize('1920x1080'), '1440*810') // 超限横版按比例缩小
  assert.equal(normalizeWanxSize('1080x1920'), '810*1440') // 超限竖版按比例缩小
  assert.equal(normalizeWanxSize('810x1440'), '810*1440') // 合法竖版不变
  assert.equal(normalizeWanxSize('1280x720'), '1280*720') // 合法横版不变
  assert.equal(normalizeWanxSize('256x256'), '512*512') // 过小按比例放大到下限
  assert.equal(normalizeWanxSize('3000x400'), '1440*512') // 极端比例：逐边钳制兜底，两边都在合法区间
  assert.deepEqual(
    image.parsePollResponse({ output: { task_status: 'SUCCEEDED', results: [{ url: 'https://example.com/a.png' }] } }),
    { status: 'completed', imageUrl: 'https://example.com/a.png' },
  )
  assert.throws(
    () => image.buildGenerateRequest(
      baseCfg('aliyun', 'https://dashscope.aliyuncs.com', 'wanx2.1-t2i-turbo'),
      { id: 2, prompt: 'x', referenceImages: JSON.stringify(['https://example.com/r.png']) },
    ),
    /不支持参考图/,
  )

  const ttsReq = buildCosyVoiceRequest('https://dashscope.aliyuncs.com', 'sk-test', 'cosyvoice-v3-flash', {
    text: '你好，穗穗',
    voiceId: 'unassigned-小明',
    params: { speed: 1.2 },
  })
  assert.equal(ttsReq.url, 'https://dashscope.aliyuncs.com/api/v1/services/audio/tts/SpeechSynthesizer')
  assert.equal((ttsReq.body.parameters as any).voice, 'longwan')
  assert.equal((ttsReq.body.parameters as any).rate, 1.2)
  assert.equal((ttsReq.body.input as any).text, '你好，穗穗')

  // 现行型号 v3.5 两款必须在支持集内（业务空间仅授权 v3.5，配置默认即 v3.5-plus）
  assert.ok(COSYVOICE_SUPPORTED_MODELS.has('cosyvoice-v3.5-plus'))
  assert.ok(COSYVOICE_SUPPORTED_MODELS.has('cosyvoice-v3.5-flash'))
})

test('image size follows drama aspect ratio (portrait drama gets portrait size)', () => {
  assert.equal(imageSizeForAspectRatio('9:16'), '810x1440') // 竖屏剧 → 竖版
  assert.equal(imageSizeForAspectRatio('16:9'), '1440x810') // 横版剧 → 横版
  assert.equal(imageSizeForAspectRatio('1:1'), '1440x1440')
  assert.equal(imageSizeForAspectRatio('4:3'), '1440x1080')
  assert.equal(imageSizeForAspectRatio('3:4'), '1080x1440')
  assert.equal(imageSizeForAspectRatio(''), '1024x1024') // 缺失回退方形
  assert.equal(imageSizeForAspectRatio(null), '1024x1024')
  assert.equal(imageSizeForAspectRatio('bad'), '1024x1024')
  // 推导结果过万相钳制后不变（两层口径自洽）
  assert.equal(normalizeWanxSize(imageSizeForAspectRatio('9:16')), '810*1440')
  assert.equal(normalizeWanxSize(imageSizeForAspectRatio('16:9')), '1440*810')
})
