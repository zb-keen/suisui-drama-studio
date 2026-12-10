/**
 * 干跑 TTS 占位适配器（阶段 3 · 配音体系层）
 *
 * 红线：不调用任何外部 API、不需要任何 Key。按文本长度估算时长，
 * 在 data/static 规范目录（STORAGE_ROOT/tts）生成对应时长的静音 WAV 占位文件，
 * 返回与真实 TTS 适配器同形的 { audioPath, durationSec, status }，
 * 供编排器/字幕对齐/干跑验收全链路无头驱动。真实厂商适配器后续按同一接口注册即可。
 */
import fs from 'fs'
import path from 'path'
import { v4 as uuid } from 'uuid'
import { STORAGE_ROOT } from '../../utils/paths.js'
import type { TTSProviderAdapter, TTSSynthesizeInput, TTSSynthesizeResult } from './types.js'

const SAMPLE_RATE = 8000 // 静音占位无需高采样率，文件保持小巧

/** 生成单声道 16-bit PCM 静音 WAV 字节 */
function silentWavBytes(durationSec: number): Buffer {
  const frames = Math.max(1, Math.round(durationSec * SAMPLE_RATE))
  const dataSize = frames * 2
  const buf = Buffer.alloc(44 + dataSize) // PCM 数据全 0 即静音
  buf.write('RIFF', 0)
  buf.writeUInt32LE(36 + dataSize, 4)
  buf.write('WAVE', 8)
  buf.write('fmt ', 12)
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20) // PCM
  buf.writeUInt16LE(1, 22) // mono
  buf.writeUInt32LE(SAMPLE_RATE, 24)
  buf.writeUInt32LE(SAMPLE_RATE * 2, 28)
  buf.writeUInt16LE(2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36)
  buf.writeUInt32LE(dataSize, 40)
  return buf
}

export class DryRunTTSAdapter implements TTSProviderAdapter {
  provider = 'dryrun'

  async synthesize(input: TTSSynthesizeInput): Promise<TTSSynthesizeResult> {
    const text = String(input.text || '').trim()
    if (!text) return { status: 'failed', error: 'text 为空' }
    // 时长估算：约 4.5 字/秒（中文口语常速），受 params.speed 调制；下限 0.8s
    const speedRaw = Number((input.params as any)?.speed)
    const speed = Number.isFinite(speedRaw) && speedRaw > 0 ? speedRaw : 1
    const chars = text.replace(/\s+/g, '').length
    const durationSec = Number(Math.max(0.8, chars / 4.5 / speed).toFixed(3))

    const dir = path.join(STORAGE_ROOT, 'tts')
    fs.mkdirSync(dir, { recursive: true })
    const filename = `${uuid()}.wav`
    fs.writeFileSync(path.join(dir, filename), silentWavBytes(durationSec))
    return { status: 'completed', audioPath: `static/tts/${filename}`, durationSec }
  }
}
