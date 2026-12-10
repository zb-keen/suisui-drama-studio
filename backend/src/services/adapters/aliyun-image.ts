/**
 * 阿里云百炼通义万相文生图 Adapter（DashScope 原生异步协议）。
 *
 * 官方协议：
 * - POST /api/v1/services/aigc/text2image/image-synthesis（Header: X-DashScope-Async: enable）
 * - GET  /api/v1/tasks/{task_id}
 * - 请求体为 { model, input: { prompt }, parameters: { size: '宽*高', n } }
 * - 成功响应 output.results[0].url 为图片地址（24 小时有效，编排层负责即时下载落盘）
 *
 * 注意：该经典文生图接口不接受参考图；带参考图的生成请走支持 edits 的图片服务，
 * 本适配器遇到参考图时明确报错，不静默丢弃。
 */
import type {
  AIConfig,
  ImageGenerationRecord,
  ImageGenResponse,
  ImagePollResponse,
  ImageProviderAdapter,
  ProviderRequest,
} from './types'
import { joinProviderUrl } from './url'

const SUPPORTED_MODELS = new Set([
  'wanx2.1-t2i-turbo',
  'wanx2.1-t2i-plus',
  'wan2.2-t2i-flash',
  'wan2.2-t2i-plus',
])
const DEFAULT_MODEL = 'wanx2.1-t2i-turbo'

function errorMessage(result: any, fallback: string): string {
  const msg = result?.message || result?.output?.message || result?.code
  return msg ? `${fallback}：${msg}` : fallback
}

/** 应用内尺寸口径 '1024x1024' → DashScope 口径 '1024*1024'；非法值回退 1024*1024 */
export function normalizeWanxSize(raw?: string | null): string {
  const m = String(raw || '').trim().match(/^(\d{3,4})\s*[x*]\s*(\d{3,4})$/i)
  if (!m) return '1024*1024'
  return `${m[1]}*${m[2]}`
}

function parseReferenceImages(raw?: string | null): string[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.map(String).filter(Boolean) : []
  } catch {
    return []
  }
}

export class AliyunImageAdapter implements ImageProviderAdapter {
  provider = 'aliyun'

  buildGenerateRequest(config: AIConfig, record: ImageGenerationRecord): ProviderRequest {
    const model = String(record.model || config.model || DEFAULT_MODEL).trim()
    if (!SUPPORTED_MODELS.has(model)) {
      throw new Error(`通义万相文生图仅支持 ${[...SUPPORTED_MODELS].join(' / ')}，当前: ${model}`)
    }
    const refs = parseReferenceImages(record.referenceImages)
    if (refs.length) {
      throw new Error('通义万相文生图（DashScope text2image）不支持参考图，请改用纯文生图或更换图片服务')
    }
    const prompt = String(record.prompt || '').trim()
    if (!prompt) throw new Error('通义万相文生图需要 prompt')
    return {
      url: joinProviderUrl(config.baseUrl, '/api/v1', '/services/aigc/text2image/image-synthesis'),
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${config.apiKey}`,
        'X-DashScope-Async': 'enable',
      },
      body: {
        model,
        input: { prompt },
        parameters: { size: normalizeWanxSize(record.size), n: 1 },
      },
    }
  }

  parseGenerateResponse(result: any): ImageGenResponse {
    const taskId = result?.output?.task_id
    if (taskId) return { isAsync: true, taskId: String(taskId) }
    throw new Error(errorMessage(result, '通义万相文生图响应中缺少 output.task_id'))
  }

  buildPollRequest(config: AIConfig, taskId: string): ProviderRequest {
    return {
      url: joinProviderUrl(config.baseUrl, '/api/v1', `/tasks/${encodeURIComponent(taskId)}`),
      method: 'GET',
      headers: { 'Authorization': `Bearer ${config.apiKey}` },
      body: undefined,
    }
  }

  parsePollResponse(result: any): ImagePollResponse {
    const output = result?.output && typeof result.output === 'object' ? result.output : {}
    switch (output.task_status) {
      case 'PENDING':
        return { status: 'pending' }
      case 'RUNNING':
        return { status: 'processing' }
      case 'SUCCEEDED': {
        const url = Array.isArray(output.results) ? output.results[0]?.url : null
        if (!url) return { status: 'failed', error: errorMessage(result, '通义万相任务成功但响应中缺少 results[0].url') }
        return { status: 'completed', imageUrl: String(url) }
      }
      case 'FAILED':
        return { status: 'failed', error: errorMessage(result, '通义万相文生图失败') }
      case 'CANCELED':
        return { status: 'failed', error: errorMessage(result, '通义万相任务已取消') }
      case 'UNKNOWN':
        return { status: 'failed', error: errorMessage(result, '通义万相任务不存在或已超过 24 小时查询有效期') }
      default:
        if (result?.code || result?.message || output.code || output.message) {
          return { status: 'failed', error: errorMessage(result, '通义万相任务查询失败') }
        }
        return { status: 'processing' }
    }
  }

  extractImageUrl(result: any): string | null {
    const results = result?.output?.results
    return Array.isArray(results) && results[0]?.url ? String(results[0].url) : null
  }

  extractImageBase64(_result: any): { data: string; mimeType: string } | null {
    return null
  }
}
