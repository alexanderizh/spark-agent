import type { VideoProbeInfo } from './FfmpegRunner.js'

/**
 * 视频拼接（concat）的兼容性判定与重编码方案——纯函数，便于单测。
 *
 * 历史缺陷：
 * - 流拷贝判定只比 videoCodec：分辨率 / 帧率 / 像素格式 / 音频规格不同的段也被判为「一致」，
 *   concat demuxer + `-c copy` 会拼出花屏、音画错位或时长错误的文件。
 * - 重编码分支只要有一段没有音轨，就对全部输入 `a=0`：整片音频被丢。
 * - 重编码分支不归一化尺寸 / 帧率 / 采样率，concat filter 对规格不一致的输入直接报错。
 */

/** 帧率视为一致的容差（29.97 与 30 这种量级的差异不算不同）。 */
export const CONCAT_FPS_TOLERANCE = 0.05

/** 一段视频的流规格（宽高已按旋转元数据换成显示方向）。 */
export interface ConcatStreamProfile {
  videoCodec: string
  width: number
  height: number
  fps: number
  /** 像素格式（如 yuv420p）；探测不到时为空串 */
  pixFmt: string
  hasAudio: boolean
  audioCodec: string | null
  /** 音频采样率（Hz）；无音轨或探测不到时为 0 */
  sampleRate: number
  /** 音频声道数；无音轨或探测不到时为 0 */
  channels: number
  durationSec: number
}

export interface ConcatCompatibility {
  ok: boolean
  /** 不可流拷贝的原因（已去重）；ok 为 true 时为空 */
  reasons: string[]
}

/** 从探测结果取流规格。竖拍素材的 width / height 是编码尺寸，显示时按旋转元数据互换。 */
export function resolveConcatProfile(probe: VideoProbeInfo): ConcatStreamProfile {
  const quarterTurn = Math.abs(probe.rotation ?? 0) % 180 === 90
  return {
    videoCodec: probe.videoCodec,
    width: quarterTurn ? probe.height : probe.width,
    height: quarterTurn ? probe.width : probe.height,
    fps: probe.fps || probe.averageFps || 0,
    pixFmt: probe.pixFmt ?? '',
    hasAudio: probe.hasAudio,
    audioCodec: probe.audioCodec,
    sampleRate: probe.sampleRate ?? 0,
    channels: probe.channels ?? 0,
    durationSec: probe.durationSec,
  }
}

function describeSize(profile: ConcatStreamProfile): string {
  return `${profile.width}×${profile.height}`
}

/**
 * 各段能否直接走 concat demuxer + 流拷贝：视频编码 / 显示尺寸 / 帧率 / 像素格式、
 * 音轨有无 / 音频编码 / 采样率 / 声道全部一致才行。探测不到的字段不参与比较（不因信息缺失误判）。
 */
export function canConcatStreamCopy(profiles: readonly ConcatStreamProfile[]): ConcatCompatibility {
  const first = profiles[0]
  if (!first) return { ok: false, reasons: ['没有可比较的视频段'] }
  const reasons = new Set<string>()
  for (const profile of profiles.slice(1)) {
    if (profile.videoCodec !== first.videoCodec) {
      reasons.add(`视频编码不一致（${first.videoCodec} / ${profile.videoCodec}）`)
    }
    if (profile.width !== first.width || profile.height !== first.height) {
      reasons.add(`分辨率不一致（${describeSize(first)} / ${describeSize(profile)}）`)
    }
    if (Math.abs(profile.fps - first.fps) > CONCAT_FPS_TOLERANCE) {
      reasons.add(`帧率不一致（${first.fps} / ${profile.fps}）`)
    }
    if (first.pixFmt && profile.pixFmt && first.pixFmt !== profile.pixFmt) {
      reasons.add(`像素格式不一致（${first.pixFmt} / ${profile.pixFmt}）`)
    }
    if (profile.hasAudio !== first.hasAudio) {
      reasons.add('音轨有无不一致')
      continue
    }
    if (!profile.hasAudio) continue
    if (profile.audioCodec !== first.audioCodec) {
      reasons.add(`音频编码不一致（${String(first.audioCodec)} / ${String(profile.audioCodec)}）`)
    }
    if (profile.sampleRate !== first.sampleRate) {
      reasons.add(`音频采样率不一致（${first.sampleRate} / ${profile.sampleRate}）`)
    }
    if (profile.channels !== first.channels) {
      reasons.add(`音频声道数不一致（${first.channels} / ${profile.channels}）`)
    }
  }
  return { ok: reasons.size === 0, reasons: [...reasons] }
}

export interface ConcatReencodePlan {
  /** 额外的 lavfi 输入（给没有音轨的段补的静音轨）；每项是一组完整参数，按顺序追加在各段 `-i` 之后 */
  silentAudioInputs: string[][]
  /** 每段音频流的输入标签（如 `[0:a:0]`）；全部段都没有音轨时各项为 null */
  audioStreamLabels: Array<string | null>
  filterComplex: string
}

function roundFps(value: number): number {
  return Math.min(240, Math.max(1, Math.round(value * 100) / 100))
}

function audioLayout(channels: number): string {
  return channels === 1 ? 'mono' : channels === 2 ? 'stereo' : `${channels}c`
}

function formatSeconds(value: number): string {
  return Number(value.toFixed(3)).toString()
}

/**
 * 生成重编码拼接方案：每段先归一化到目标规格（尺寸 / 帧率 / 像素格式 / 音频规格），再交给
 * concat filter。目标规格取首段；首段信息不全时用通用值兜底。
 *
 * - 画面：裁到该段时长 → 等比缩放 + 补黑边到目标尺寸 → 统一帧率、像素格式与 SAR
 * - 音频：有音轨的段重采样到目标规格，并补齐 / 裁到该段时长（音画等长，拼接不漂移）；
 *   没有音轨的段补一条同样时长的静音轨。**只要有一段带声音，无声段就只让自己静音**，
 *   而不是让整片没有声音。全部段都没有音轨时输出不带音轨。
 */
export function buildConcatReencodePlan(
  profiles: readonly ConcatStreamProfile[],
): ConcatReencodePlan {
  const first = profiles[0]
  const rawWidth = first && first.width >= 2 ? first.width : 1280
  const rawHeight = first && first.height >= 2 ? first.height : 720
  // libx264 的 4:2:0 输出要求宽高为偶数
  const width = rawWidth % 2 === 0 ? rawWidth : rawWidth - 1
  const height = rawHeight % 2 === 0 ? rawHeight : rawHeight - 1
  const fps = roundFps(first && first.fps > 0 ? first.fps : 30)
  const sampleRate = first && first.sampleRate >= 8000 ? first.sampleRate : 48000
  const channels = first && first.channels >= 1 ? first.channels : 2
  const layout = audioLayout(channels)
  const anyAudio = profiles.some((profile) => profile.hasAudio)
  const silentAudioInputs: string[][] = []
  const audioStreamLabels: Array<string | null> = []
  const parts: string[] = []

  profiles.forEach((profile, index) => {
    const durationSec = formatSeconds(profile.durationSec)
    parts.push(
      `[${index}:v:0]trim=end=${durationSec},setpts=PTS-STARTPTS,` +
        `scale=${width}:${height}:force_original_aspect_ratio=decrease,` +
        `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${fps},format=yuv420p[v${index}]`,
    )
    if (!anyAudio) {
      audioStreamLabels.push(null)
      return
    }
    if (profile.hasAudio) {
      parts.push(
        `[${index}:a:0]aresample=${sampleRate},aformat=sample_fmts=fltp:channel_layouts=${layout},` +
          `apad=whole_dur=${durationSec},atrim=end=${durationSec},asetpts=PTS-STARTPTS[a${index}]`,
      )
      audioStreamLabels.push(`[${index}:a:0]`)
      return
    }
    const silentInputIndex = profiles.length + silentAudioInputs.length
    silentAudioInputs.push([
      '-f',
      'lavfi',
      '-t',
      durationSec,
      '-i',
      `anullsrc=channel_layout=${layout}:sample_rate=${sampleRate}`,
    ])
    parts.push(`[${silentInputIndex}:a:0]asetpts=PTS-STARTPTS[a${index}]`)
    audioStreamLabels.push(`[${silentInputIndex}:a:0]`)
  })

  // concat 的输入是各段归一化后的输出 [vN] / [aN]，不是原始流。
  const pairs = profiles
    .map((_, index) => (audioStreamLabels[index] ? `[v${index}][a${index}]` : `[v${index}]`))
    .join('')
  const audioSegment = anyAudio ? ':a=1[outv][outa]' : ':a=0[outv]'
  parts.push(`${pairs}concat=n=${profiles.length}:v=1${audioSegment}`)
  return { silentAudioInputs, audioStreamLabels, filterComplex: parts.join(';') }
}
