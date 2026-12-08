import { createLogger } from '@spark/shared'
import type { VideoProcessRequest, VideoProcessResponse } from '@spark/protocol'

import type { TrackClip, VideoProbeInfo, WorkbenchResource } from '../videoWorkbench.types'
import { indexResourcesById } from '../resourcePanelUtils'
import { resolveVideoWorkbenchDiskPath } from '../videoWorkbenchPath'
import {
  type VideoWorkbenchClipTransform,
  type VideoWorkbenchProjectSettings,
  type VideoWorkbenchProjectV2,
} from './projectTypes'

const log = createLogger('canvas-track-export')

export type VideoWorkbenchProcessInvoke = (
  request: VideoProcessRequest,
) => Promise<VideoProcessResponse>

/** 静态图片段转视频时使用的输出规格，需与主轨上的参考视频片段保持一致。 */
export interface VideoWorkbenchImageClipSpec {
  width: number
  height: number
  fps: number
  /** 参考片段带音轨时，静态图片段也生成静音音轨，保证 concat 各段流结构一致 */
  withSilentAudio: boolean
  audioSampleRate: number
}

export interface VideoWorkbenchMainTrackMaterializeResult {
  /** 按轨道顺序排列、可直接交给 concat 的本地文件路径 */
  inputPaths: string[]
  /**
   * 本次导出新产生的中间文件（裁剪片段、图片转视频片段）。拼接完成后应清理；
   * 只有一段时它本身就是成片，不能清理。
   */
  intermediatePaths: string[]
  clipCount: number
  imageClipCount: number
  imageClipSpec: VideoWorkbenchImageClipSpec | null
}

export interface VideoWorkbenchMainTrackMessages {
  /** 轨道里有既不是视频也不是图片（或已缺失）的片段 */
  unsupportedClip: string
  missingPath: (title: string) => string
  trimFailed: (title: string) => string
  trimNoOutput: (title: string) => string
  imageClipFailed: (title: string) => string
}

export interface VideoWorkbenchExportScope {
  /** 主视频轨之外（叠加 / 音频 / 文字 / 字幕轨）启用的片段数 */
  extraTrackClipCount: number
  /** 主轨上带变速、淡入淡出、音量或画面调整的片段数 */
  adjustedMainTrackClipCount: number
  excludesContent: boolean
}

type PlannedClip =
  | { kind: 'video'; path: string }
  | { kind: 'image'; sourcePath: string; resource: WorkbenchResource; clip: TrackClip }

export function resolveVideoWorkbenchImageClipDurationSec(
  clip: TrackClip,
  fallbackSec: number,
): number {
  const duration = clip.staticDuration
  if (typeof duration === 'number' && Number.isFinite(duration) && duration > 0) return duration
  return fallbackSec
}

function toEvenDimension(value: number): number {
  if (!Number.isFinite(value) || value < 2) return 2
  return Math.floor(value / 2) * 2
}

function normalizeFps(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 30
  return Math.min(120, Math.round(value * 100) / 100)
}

function buildImageClipSpec(
  width: number,
  height: number,
  fps: number,
  withSilentAudio: boolean,
  audioSampleRate: number,
): VideoWorkbenchImageClipSpec {
  const rate = Math.round(audioSampleRate)
  return {
    width: toEvenDimension(width),
    height: toEvenDimension(height),
    fps: normalizeFps(fps),
    withSilentAudio,
    audioSampleRate: Number.isFinite(rate) && rate >= 8000 && rate <= 192000 ? rate : 48_000,
  }
}

/** 从工程源视频的探测信息推导静态图片段的输出规格；信息不完整时返回 null。 */
export function resolveVideoWorkbenchImageClipSpecFromProbe(
  probe: VideoProbeInfo | null | undefined,
  project: Pick<VideoWorkbenchProjectSettings, 'audioSampleRate'>,
): VideoWorkbenchImageClipSpec | null {
  if (!probe || !(probe.width >= 2) || !(probe.height >= 2) || !(probe.fps > 0)) return null
  return buildImageClipSpec(
    probe.width,
    probe.height,
    probe.fps,
    probe.hasAudio,
    project.audioSampleRate,
  )
}

/** 没有任何可参考的视频片段时，退回工程设置的画布规格（不带音轨）。 */
export function fallbackVideoWorkbenchImageClipSpec(
  project: Pick<VideoWorkbenchProjectSettings, 'width' | 'height' | 'fps' | 'audioSampleRate'>,
): VideoWorkbenchImageClipSpec {
  return buildImageClipSpec(
    project.width,
    project.height,
    project.fps,
    false,
    project.audioSampleRate,
  )
}

function readProbeInfo(result: unknown): VideoProbeInfo | null {
  if (result == null || typeof result !== 'object') return null
  const candidate = result as Partial<VideoProbeInfo>
  if (typeof candidate.width !== 'number' || typeof candidate.height !== 'number') return null
  return candidate as VideoProbeInfo
}

const DEFAULT_CLIP_TRANSFORM: VideoWorkbenchClipTransform = {
  x: 0,
  y: 0,
  scaleX: 1,
  scaleY: 1,
  rotationDeg: 0,
  opacity: 1,
  mirrorX: false,
  mirrorY: false,
}

function clipTransformIsDefault(transform: VideoWorkbenchClipTransform | undefined): boolean {
  if (!transform) return true
  if (transform.crop) return false
  return (
    transform.x === DEFAULT_CLIP_TRANSFORM.x &&
    transform.y === DEFAULT_CLIP_TRANSFORM.y &&
    transform.scaleX === DEFAULT_CLIP_TRANSFORM.scaleX &&
    transform.scaleY === DEFAULT_CLIP_TRANSFORM.scaleY &&
    transform.rotationDeg === DEFAULT_CLIP_TRANSFORM.rotationDeg &&
    transform.opacity === DEFAULT_CLIP_TRANSFORM.opacity &&
    transform.mirrorX === DEFAULT_CLIP_TRANSFORM.mirrorX &&
    transform.mirrorY === DEFAULT_CLIP_TRANSFORM.mirrorY
  )
}

/**
 * 描述「导出范围」：当前导出只取主视频轨的裁剪与拼接。
 * 其余轨道、以及主轨片段上的变速 / 淡入淡出 / 音量 / 画面调整都不会进入成片，
 * 调用方据此在导出前向用户明示。
 */
export function describeVideoWorkbenchExportScope(
  project: Pick<VideoWorkbenchProjectV2, 'tracks'>,
): VideoWorkbenchExportScope {
  const mainTrack = [...project.tracks]
    .filter((track) => track.kind === 'video')
    .sort((left, right) => left.order - right.order)[0]
  let extraTrackClipCount = 0
  for (const track of project.tracks) {
    if (track.id === mainTrack?.id) continue
    extraTrackClipCount += track.clips.filter((clip) => clip.enabled !== false).length
  }
  let adjustedMainTrackClipCount = 0
  for (const clip of mainTrack?.clips ?? []) {
    if (clip.enabled === false) continue
    const adjusted =
      clip.speed !== 1 ||
      (clip.fadeInSec ?? 0) > 0 ||
      (clip.fadeOutSec ?? 0) > 0 ||
      (clip.audio != null && (clip.audio.muted || clip.audio.gainDb !== 0)) ||
      !clipTransformIsDefault(clip.transform)
    if (adjusted) adjustedMainTrackClipCount += 1
  }
  return {
    extraTrackClipCount,
    adjustedMainTrackClipCount,
    excludesContent: extraTrackClipCount > 0 || adjustedMainTrackClipCount > 0,
  }
}

function resultPath(result: unknown): string {
  if (result == null || typeof result !== 'object') return ''
  const path = (result as { path?: unknown }).path
  return typeof path === 'string' ? path : ''
}

/**
 * 把主视频轨（旧版 `draft.track` 投影）物化成一组可 concat 的本地视频文件。
 *
 * - 视频片段：带 range 的先裁剪（trim），否则直接用源文件。
 * - 图片片段：按参考规格转成静态视频。参考规格优先取工程源视频的探测信息，
 *   其次探测主轨上的第一个视频片段，都没有时退回工程画布设置。
 */
export interface VideoWorkbenchMainTrackMaterializeInput {
  track: TrackClip[]
  resources: WorkbenchResource[]
  project: Pick<
    VideoWorkbenchProjectSettings,
    'width' | 'height' | 'fps' | 'audioSampleRate' | 'defaultImageDurationSec'
  >
  probeInfo?: VideoProbeInfo | null
  invoke: VideoWorkbenchProcessInvoke
  shortId: () => string
  messages: VideoWorkbenchMainTrackMessages
}

export async function materializeVideoWorkbenchMainTrack(
  input: VideoWorkbenchMainTrackMaterializeInput,
): Promise<VideoWorkbenchMainTrackMaterializeResult> {
  // 本次新产生的中间文件：拼接完成后由调用方清理；中途失败时这里先清理，不在产物目录里留垃圾。
  const intermediates: string[] = []
  try {
    return await materializeClips(input, intermediates)
  } catch (error) {
    await removeVideoWorkbenchIntermediates(input.invoke, intermediates, input.shortId)
    throw error
  }
}

/**
 * 清理导出中间文件。尽力而为：清理失败只影响磁盘占用，不影响导出结果，记日志即可。
 * 主进程只允许删除视频产物目录 / 临时目录内的文件，源素材不会被波及。
 */
export async function removeVideoWorkbenchIntermediates(
  invoke: VideoWorkbenchProcessInvoke,
  paths: readonly string[],
  shortId: () => string,
): Promise<void> {
  const [first, ...rest] = paths
  if (!first) return
  try {
    const result = await invoke({
      operation: 'removeOutputs',
      input: first,
      params: { additional: rest },
      requestId: shortId(),
    })
    if (!result.success) log.warn('remove export intermediates failed', { error: result.error })
  } catch (error) {
    log.warn('remove export intermediates failed', error)
  }
}

async function materializeClips(
  input: VideoWorkbenchMainTrackMaterializeInput,
  intermediates: string[],
): Promise<VideoWorkbenchMainTrackMaterializeResult> {
  const sorted = input.track.slice().sort((left, right) => left.order - right.order)
  const resourcesById = indexResourcesById(input.resources)
  const planned: PlannedClip[] = []
  let firstVideoSourcePath: string | null = null

  for (const clip of sorted) {
    const resource = resourcesById.get(clip.resourceId)
    if (!resource || (resource.kind !== 'video' && resource.kind !== 'image')) {
      throw new Error(input.messages.unsupportedClip)
    }
    const sourcePath = resolveVideoWorkbenchDiskPath(resource.originPath || resource.url)
    if (!sourcePath) throw new Error(input.messages.missingPath(resource.title))
    if (resource.kind === 'image') {
      planned.push({ kind: 'image', sourcePath, resource, clip })
      continue
    }
    firstVideoSourcePath ??= sourcePath
    let clipPath = sourcePath
    if (clip.range) {
      const trimResult = await input.invoke({
        operation: 'trim',
        input: sourcePath,
        params: { startSec: clip.range.startSec, endSec: clip.range.endSec },
        requestId: input.shortId(),
      })
      if (!trimResult.success || !trimResult.result) {
        throw new Error(trimResult.error ?? input.messages.trimFailed(resource.title))
      }
      clipPath = resultPath(trimResult.result)
      if (!clipPath) throw new Error(input.messages.trimNoOutput(resource.title))
      intermediates.push(clipPath)
    }
    planned.push({ kind: 'video', path: clipPath })
  }

  const imageClips = planned.filter(
    (item): item is Extract<PlannedClip, { kind: 'image' }> => item.kind === 'image',
  )
  if (planned.length === 0) {
    return {
      inputPaths: [],
      intermediatePaths: intermediates,
      clipCount: 0,
      imageClipCount: 0,
      imageClipSpec: null,
    }
  }
  if (imageClips.length === 0) {
    return {
      inputPaths: planned.map((item) => (item.kind === 'video' ? item.path : '')),
      intermediatePaths: intermediates,
      clipCount: planned.length,
      imageClipCount: 0,
      imageClipSpec: null,
    }
  }

  let imageClipSpec = resolveVideoWorkbenchImageClipSpecFromProbe(input.probeInfo, input.project)
  if (!imageClipSpec && firstVideoSourcePath) {
    const probeResult = await input.invoke({
      operation: 'probe',
      input: firstVideoSourcePath,
      params: {},
      requestId: input.shortId(),
    })
    if (probeResult.success) {
      imageClipSpec = resolveVideoWorkbenchImageClipSpecFromProbe(
        readProbeInfo(probeResult.result),
        input.project,
      )
    }
  }
  imageClipSpec ??= fallbackVideoWorkbenchImageClipSpec(input.project)

  const inputPaths: string[] = []
  for (const item of planned) {
    if (item.kind === 'video') {
      inputPaths.push(item.path)
      continue
    }
    const durationSec = resolveVideoWorkbenchImageClipDurationSec(
      item.clip,
      item.resource.durationSec ?? input.project.defaultImageDurationSec,
    )
    const convertResult = await input.invoke({
      operation: 'imageToVideo',
      input: item.sourcePath,
      params: {
        durationSec,
        fps: imageClipSpec.fps,
        width: imageClipSpec.width,
        height: imageClipSpec.height,
        withSilentAudio: imageClipSpec.withSilentAudio,
        audioSampleRate: imageClipSpec.audioSampleRate,
        audioChannels: 2,
      },
      requestId: input.shortId(),
    })
    const imagePath = convertResult.success ? resultPath(convertResult.result) : ''
    if (!imagePath) throw new Error(input.messages.imageClipFailed(item.resource.title))
    intermediates.push(imagePath)
    inputPaths.push(imagePath)
  }
  return {
    inputPaths,
    intermediatePaths: intermediates,
    clipCount: planned.length,
    imageClipCount: imageClips.length,
    imageClipSpec,
  }
}
