/**
 * 阿里云百炼 CosyVoice TTS 适配器（阶段 3 · 配音体系层真实厂商实现）。
 *
 * 官方协议（DashScope 非流式语音合成）：
 * - POST /api/v1/services/audio/tts/SpeechSynthesizer
 * - 请求体 { model, input: { text }, parameters: { voice, format, sample_rate, rate, pitch, volume } }
 * - 响应 output.audio.url 为音频地址（临时链接，合成后即时下载落盘到 STORAGE_ROOT/tts）
 * - 时长以 ffprobe 实测为准；ffprobe 不可用时回退文本估算（与干跑适配器同口径）
 *
 * 配置来源：synthesize 接口不带 config，本适配器自行读取当前启用的 tts 配置
 * （getActiveConfig('tts')），voiceId 为占位/未分配时回退默认系统音色。
 */
import fs from 'fs'
import path from 'path'
import { v4 as uuid } from 'uuid'
import { STORAGE_ROOT } from '../../utils/paths.js'
import { ffmpeg, checkFfmpegSuite } from '../../utils/ffmpeg.js'
import { joinProviderUrl } from './url.js'
import type { TTSProviderAdapter, TTSSynthesizeInput, TTSSynthesizeResult } from './types.js'

export const COSYVOICE_SUPPORTED_MODELS = new Set(['cosyvoice-v3.5-plus', 'cosyvoice-v3.5-flash', 'cosyvoice-v3-flash', 'cosyvoice-v3-plus', 'cosyvoice-v2'])
export const COSYVOICE_DEFAULT_MODEL = 'cosyvoice-v3-flash'
export const COSYVOICE_DEFAULT_VOICE = 'longwan'

function resolveVoice(voiceId?: string | null): string {
  const v = String(voiceId || '').trim()
  if (!v || v.startsWith('unassigned-') || v === 'narrator-default') return COSYVOICE_DEFAULT_VOICE
  return v
}

function clampParam(raw: unknown, fallback: number): number {
  const n = Number(raw)
  return Number.isFinite(n) && n >= 0.5 && n <= 2 ? n : fallback
}

/** 纯函数：组装 CosyVoice 合成请求（供单测与运行时共用） */
export function buildCosyVoiceRequest(
  baseUrl: string,
  apiKey: string,
  model: string,
  input: TTSSynthesizeInput,
): { url: string; headers: Record<string, string>; body: Record<string, unknown> } {
  const params = (input.params || {}) as Record<string, unknown>
  return {
    url: joinProviderUrl(baseUrl, '/api/v1', '/services/audio/tts/SpeechSynthesizer'),
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
    },
    body: {
      model,
      input: { text: String(input.text || '') },
      parameters: {
        voice: resolveVoice(input.voiceId),
        format: 'mp3',
        sample_rate: 22050,
        rate: clampParam(params.speed ?? params.rate, 1),
        pitch: clampParam(params.pitch, 1),
      },
    },
  }
}

async function probeDurationSec(file: string, text: string): Promise<number> {
  try {
    const suite = await checkFfmpegSuite()
    if (suite.ffprobe) {
      const duration = await new Promise<number>((resolve, reject) => {
        ffmpeg.ffprobe(file, (error, metadata) => {
          if (error) { reject(error); return }
          resolve(Number(metadata?.format?.duration))
        })
      })
      if (Number.isFinite(duration) && duration > 0) return Number(duration.toFixed(3))
    }
  } catch { /* 回退估算 */ }
  const chars = text.replace(/\s+/g, '').length
  return Number(Math.max(0.8, chars / 4.5).toFixed(3))
}

export class AliyunCosyVoiceTTSAdapter implements TTSProviderAdapter {
  provider = 'aliyun'

  async synthesize(input: TTSSynthesizeInput): Promise<TTSSynthesizeResult> {
    const text = String(input.text || '').trim()
    if (!text) return { status: 'failed', error: 'text 为空' }
    try {
      // 延迟导入避免适配器注册表与 AI 配置层循环依赖
      const { getActiveConfig } = await import('../ai.js')
      const config = await getActiveConfig('tts')
      if (!config || config.provider.toLowerCase() !== 'aliyun') {
        return { status: 'failed', error: '未启用百炼 CosyVoice 的 TTS 配置，请先在「设置」页通过百炼快捷配置写入并启用' }
      }
      const model = String(config.model || COSYVOICE_DEFAULT_MODEL).trim()
      if (!COSYVOICE_SUPPORTED_MODELS.has(model)) {
        return { status: 'failed', error: `CosyVoice 仅支持 ${[...COSYVOICE_SUPPORTED_MODELS].join(' / ')}，当前: ${model}` }
      }
      const req = buildCosyVoiceRequest(config.baseUrl, config.apiKey, model, { ...input, text })
      const resp = await fetch(req.url, {
        method: 'POST',
        headers: req.headers,
        body: JSON.stringify(req.body),
        signal: AbortSignal.timeout(120_000),
      })
      const result: any = await resp.json().catch(() => null)
      const audioUrl = result?.output?.audio?.url
      if (!resp.ok || !audioUrl) {
        return { status: 'failed', error: `CosyVoice 合成失败（HTTP ${resp.status}）：${result?.message || result?.code || '响应缺少 output.audio.url'}` }
      }
      const audioResp = await fetch(String(audioUrl), { signal: AbortSignal.timeout(60_000) })
      if (!audioResp.ok) return { status: 'failed', error: `CosyVoice 音频下载失败（HTTP ${audioResp.status}）` }
      const buf = Buffer.from(await audioResp.arrayBuffer())
      const dir = path.join(STORAGE_ROOT, 'tts')
      fs.mkdirSync(dir, { recursive: true })
      const filename = `${uuid()}.mp3`
      const file = path.join(dir, filename)
      fs.writeFileSync(file, buf)
      const durationSec = await probeDurationSec(file, text)
      return { status: 'completed', audioPath: `static/tts/${filename}`, durationSec }
    } catch (err: any) {
      return { status: 'failed', error: `CosyVoice 合成异常：${err?.message || String(err)}` }
    }
  }
}
