/**
 * 图片生成 Provider Adapter 接口
 */
export interface ImageProviderAdapter {
  /** 厂商标识 */
  provider: string

  /**
   * 构建图片生成请求
   * @param config AI 配置 { baseUrl, apiKey, model }
   * @param record 图片生成记录
   */
  buildGenerateRequest(config: AIConfig, record: ImageGenerationRecord): ProviderRequest

  /**
   * 解析生成响应，判断是同步还是异步
   */
  parseGenerateResponse(result: any): ImageGenResponse

  /**
   * 构建轮询请求
   * @param config AI 配置
   * @param taskId 任务 ID
   */
  buildPollRequest(config: AIConfig, taskId: string): ProviderRequest

  /**
   * 解析轮询响应
   */
  parsePollResponse(result: any): ImagePollResponse

  /**
   * 从响应中提取图片 URL（用于直接下载）
   * 返回 null 表示图片数据是 base64 格式，需要用 extractImageBase64 处理
   */
  extractImageUrl(result: any): string | null

  /**
   * 从响应中提取 base64 图片数据
   * 仅用于 Gemini 等只返回 base64 的厂商
   */
  extractImageBase64(result: any): { data: string; mimeType: string } | null
}

/**
 * 视频 Provider 媒体能力契约（P1 修复）：服务层据此在唯一入口做媒体路由，
 * 避免「锁定首帧＋参考图」混传到不支持的 provider 才在适配器里抛错，
 * 或被静默丢弃首帧。各适配器按其实测行为如实声明。
 */
export interface VideoMediaCapabilities {
  /** 是否消费 first_frame（首帧锁定模式） */
  supportsFirstFrame: boolean
  /** 是否消费 reference_image 等参考素材 */
  supportsReferenceImages: boolean
  /** 是否允许首帧与参考素材同传 */
  allowFirstFrameWithRefs: boolean
}

/**
 * 视频生成 Provider Adapter 接口
 */
export interface VideoProviderAdapter {
  provider: string

  /** 媒体能力契约（服务层路由与 preflight 冲突拦截的依据） */
  capabilities: VideoMediaCapabilities

  buildGenerateRequest(config: AIConfig, record: VideoGenerationRecord): ProviderRequest

  parseGenerateResponse(result: any): VideoGenResponse

  buildPollRequest(config: AIConfig, taskId: string): ProviderRequest

  parsePollResponse(result: any): VideoPollResponse

  extractVideoUrl(result: any): string | null
}

/**
 * TTS 语音合成 Provider Adapter 接口（阶段 3 · 配音体系层）
 *
 * 按「可被编排器程序化调用」设计：输入单句台词 + voice 绑定 + 参数，
 * 输出音频资产路径与时长，全程无 UI 依赖。编排器（episode-tts 服务）
 * 逐句调用本接口并把结果落库为音频资产。
 */
export interface TTSProviderAdapter {
  /** 厂商标识，如 dryrun */
  provider: string

  /**
   * 合成一句台词。
   * @param input { text, voiceId, params } —— params 为声音档案的参数快照
   *   （语速 speed / 音高 pitch / 情绪 emotion 等，厂商自行解释）
   * @returns { audioPath（static/ 相对路径）, durationSec, status }
   */
  synthesize(input: TTSSynthesizeInput): Promise<TTSSynthesizeResult>
}

export interface TTSSynthesizeInput {
  text: string
  voiceId: string
  params?: Record<string, unknown> | null
}

export interface TTSSynthesizeResult {
  status: 'completed' | 'failed'
  /** static/ 相对路径，如 static/tts/<uuid>.wav */
  audioPath?: string
  /** 音频时长（秒），字幕对齐的时间轴依据 */
  durationSec?: number
  error?: string
}

// ============ 通用类型 ============

export interface ProviderRequest {
  url: string
  method: string
  headers: Record<string, string>
  /**
   * 普通请求为可 JSON 序列化的对象（generation.ts 统一 JSON.stringify）；
   * multipart 上传（如 OpenAI /v1/images/edits）直接返回 FormData，
   * 此时 headers 不要设置 Content-Type，边界由 fetch 自动生成。
   */
  body: any
}

export interface AIConfig {
  id?: number
  provider: string
  baseUrl: string
  apiKey: string
  model: string
  temperature?: number | null
  maxConcurrency?: number | null
}

export interface ImageGenerationRecord {
  id: number
  model?: string | null
  prompt?: string | null
  size?: string | null
  frameType?: string | null
  referenceImages?: string | null
  // ... 其他字段
}

export interface VideoGenerationRecord {
  id: number
  model?: string | null
  prompt?: string | null
  referenceMode?: string | null
  imageUrl?: string | null
  firstFrameUrl?: string | null
  lastFrameUrl?: string | null
  referenceImageUrls?: string | null
  referenceVideoUrls?: string | null
  referenceAudioUrls?: string | null
  referenceFileUrl?: string | null
  referenceLinkUrl?: string | null
  generateAudio?: number | boolean | null
  duration?: number | null
  aspectRatio?: string | null
  resolution?: string | null
  seed?: number | null
  promptExtend?: number | boolean | null
  watermark?: number | boolean | null
  // ... 其他字段
}

export interface ImageGenResponse {
  isAsync: boolean
  taskId?: string
  /** 同步模式下直接返回的图片 URL */
  imageUrl?: string
}

export interface ImagePollResponse {
  status: 'pending' | 'processing' | 'completed' | 'failed'
  imageUrl?: string
  error?: string
}

export interface VideoGenResponse {
  isAsync: boolean
  taskId?: string
  videoUrl?: string
  duration?: number
}

export interface VideoPollResponse {
  status: 'pending' | 'processing' | 'completed' | 'failed'
  stage?: 'transferring'
  videoUrl?: string
  duration?: number
  error?: string
}
