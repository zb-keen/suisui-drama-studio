/**
 * 视频媒体路由决策（P1 修复，纯函数、无副作用，供 generation 与 preflight 共用）。
 *
 * 背景：锁定分镜图（首帧）本身就是经 G3 人工批准、已融合角色/场景/道具三锚的
 * 终态画面。唯一入口此前无条件把首帧与钉版参考图同传，Wan 3.0 必炸、
 * Seedance 静默丢首帧、第 1 集被逼成纯参考图模式导致人物串脸。
 *
 * 默认策略：有锁定首帧时「首帧优先」——按 provider 能力契约组装媒体入参，
 * 实际采用的 videoMode 由调用方写入 sys_task.params 供回读审计。
 * 显式指定与 provider 能力冲突的模式时返回 conflict，绝不静默降级。
 */
import type { VideoMediaCapabilities } from './types'

export type VideoMode = 'first_frame' | 'first_frame_as_ref' | 'reference_only' | 'hybrid'

export interface VideoMediaRoute {
  videoMode: VideoMode
  firstFrameUrl?: string
  referenceImageUrls?: string[]
  /** 显式模式与 provider 能力冲突时的说明（非空＝不可发车） */
  conflict?: string
}

export function decideVideoMediaRoute(
  caps: VideoMediaCapabilities,
  input: { lockedFrame?: string | null; referenceImages?: string[]; explicitMode?: VideoMode | string | null },
): VideoMediaRoute {
  const lockedFrame = input.lockedFrame || undefined
  const refs = (input.referenceImages ?? []).filter(Boolean)
  const explicit = input.explicitMode || undefined

  if (explicit === 'reference_only') {
    // 业务显式要求纯参考图：禁止把锁定首帧偷偷塞回去
    if (!caps.supportsReferenceImages) return { videoMode: 'reference_only', conflict: '当前视频 provider 不支持参考图模式' }
    return { videoMode: 'reference_only', referenceImageUrls: refs.length ? refs : undefined }
  }
  if (explicit === 'hybrid') {
    if (!caps.allowFirstFrameWithRefs) {
      return { videoMode: 'hybrid', conflict: '当前视频 provider 不允许首帧与参考素材混传（explicit videoMode=hybrid）' }
    }
    return { videoMode: 'hybrid', firstFrameUrl: lockedFrame, referenceImageUrls: refs.length ? refs : undefined }
  }
  if (explicit === 'first_frame') {
    if (!caps.supportsFirstFrame) return { videoMode: 'first_frame', conflict: '当前视频 provider 不支持首帧模式' }
    return { videoMode: 'first_frame', firstFrameUrl: lockedFrame }
  }

  // 默认路由：首帧优先
  if (lockedFrame) {
    if (caps.supportsFirstFrame && !caps.allowFirstFrameWithRefs) {
      // Wan 3.0 型：只传首帧，参考图让位（钉版与预检照常，溯源不丢）
      return { videoMode: 'first_frame', firstFrameUrl: lockedFrame }
    }
    if (!caps.supportsFirstFrame && caps.supportsReferenceImages) {
      // Seedance 型：锁定首帧置于参考图首位作主锚，避免被静默丢弃
      return { videoMode: 'first_frame_as_ref', referenceImageUrls: [lockedFrame, ...refs.filter(r => r !== lockedFrame)] }
    }
    if (caps.supportsFirstFrame && caps.allowFirstFrameWithRefs) {
      return { videoMode: 'hybrid', firstFrameUrl: lockedFrame, referenceImageUrls: refs.length ? refs : undefined }
    }
    return { videoMode: 'first_frame', conflict: '当前视频 provider 既不支持首帧也不支持参考图，锁定首帧无路可走' }
  }

  // 无锁定首帧：纯参考图（或空，由适配器/上层另行拦截）
  return { videoMode: 'reference_only', referenceImageUrls: refs.length ? refs : undefined }
}
