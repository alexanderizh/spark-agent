import { describe, expect, it } from 'vitest'

import {
  buildConcatReencodePlan,
  canConcatStreamCopy,
  CONCAT_FPS_TOLERANCE,
  resolveConcatProfile,
  type ConcatStreamProfile,
} from '../concatCompatibility.js'

function profile(overrides: Partial<ConcatStreamProfile> = {}): ConcatStreamProfile {
  return {
    videoCodec: 'h264',
    width: 1920,
    height: 1080,
    fps: 30,
    pixFmt: 'yuv420p',
    hasAudio: true,
    audioCodec: 'aac',
    sampleRate: 48000,
    channels: 2,
    durationSec: 5,
    ...overrides,
  }
}

describe('canConcatStreamCopy', () => {
  it('allows stream copy when every stream property matches', () => {
    expect(canConcatStreamCopy([profile(), profile(), profile({ durationSec: 9 })])).toEqual({
      ok: true,
      reasons: [],
    })
  })

  it.each([
    ['分辨率', { width: 1280, height: 720 }],
    ['帧率', { fps: 25 }],
    ['像素格式', { pixFmt: 'yuv420p10le' }],
    ['视频编码', { videoCodec: 'hevc' }],
    ['音轨有无', { hasAudio: false, audioCodec: null, sampleRate: 0, channels: 0 }],
    ['音频编码', { audioCodec: 'mp3' }],
    ['音频采样率', { sampleRate: 44100 }],
    ['音频声道数', { channels: 6 }],
  ])('rejects stream copy on a %s mismatch', (label, overrides) => {
    const verdict = canConcatStreamCopy([profile(), profile(overrides)])

    expect(verdict.ok).toBe(false)
    expect(verdict.reasons.join(' | ')).toContain(label)
  })

  it('tolerates tiny frame-rate differences and unknown pixel formats', () => {
    const near = CONCAT_FPS_TOLERANCE / 2
    expect(canConcatStreamCopy([profile(), profile({ fps: 30 + near })]).ok).toBe(true)
    expect(canConcatStreamCopy([profile(), profile({ pixFmt: '' })]).ok).toBe(true)
    expect(canConcatStreamCopy([profile({ pixFmt: '' }), profile({ pixFmt: '' })]).ok).toBe(true)
  })

  it('collects each distinct reason once across all segments', () => {
    const verdict = canConcatStreamCopy([
      profile(),
      profile({ width: 1280, height: 720 }),
      profile({ width: 1280, height: 720, fps: 24 }),
    ])

    expect(verdict.ok).toBe(false)
    expect(verdict.reasons).toHaveLength(2)
    expect(verdict.reasons.join(' | ')).toContain('分辨率不一致')
    expect(verdict.reasons.join(' | ')).toContain('帧率不一致')
  })

  it('does not compare audio properties when neither segment has audio', () => {
    const silent = { hasAudio: false, audioCodec: null, sampleRate: 0, channels: 0 }
    expect(canConcatStreamCopy([profile(silent), profile(silent)]).ok).toBe(true)
  })

  it('reports an empty list as not compatible', () => {
    expect(canConcatStreamCopy([]).ok).toBe(false)
  })
})

describe('resolveConcatProfile', () => {
  const probe = {
    durationSec: 12.5,
    width: 1920,
    height: 1080,
    fps: 29.97,
    videoCodec: 'h264',
    audioCodec: 'aac',
    hasAudio: true,
    bitrate: 8_000_000,
    fileSize: 12_500_000,
    pixFmt: 'yuv420p',
    sampleRate: 48000,
    channels: 2,
  }

  it('copies the stream properties of landscape footage', () => {
    expect(resolveConcatProfile(probe)).toEqual({
      videoCodec: 'h264',
      width: 1920,
      height: 1080,
      fps: 29.97,
      pixFmt: 'yuv420p',
      hasAudio: true,
      audioCodec: 'aac',
      sampleRate: 48000,
      channels: 2,
      durationSec: 12.5,
    })
  })

  it('swaps width and height for portrait footage carrying a quarter-turn rotation', () => {
    const portrait = resolveConcatProfile({ ...probe, rotation: -90 })
    expect(portrait.width).toBe(1080)
    expect(portrait.height).toBe(1920)

    const upsideDown = resolveConcatProfile({ ...probe, rotation: 180 })
    expect(upsideDown.width).toBe(1920)
    expect(upsideDown.height).toBe(1080)
  })

  it('falls back to the average frame rate and tolerates probes without the new fields', () => {
    const legacy = resolveConcatProfile({ ...probe, fps: 0, averageFps: 23.976 })
    expect(legacy.fps).toBe(23.976)
    // 旧版探测结果没有新增的三个字段
    const { pixFmt: _pixFmt, sampleRate: _sampleRate, channels: _channels, ...legacyProbe } = probe
    const withoutAudioDetail = resolveConcatProfile(legacyProbe)
    expect(withoutAudioDetail.pixFmt).toBe('')
    expect(withoutAudioDetail.sampleRate).toBe(0)
    expect(withoutAudioDetail.channels).toBe(0)
  })
})

describe('buildConcatReencodePlan', () => {
  it('normalizes every segment to the first segment and keeps real audio', () => {
    const plan = buildConcatReencodePlan([
      profile(),
      profile({ width: 1280, height: 720, fps: 25, sampleRate: 44100, durationSec: 3.2 }),
    ])

    expect(plan.silentAudioInputs).toEqual([])
    expect(plan.audioStreamLabels).toEqual(['[0:a:0]', '[1:a:0]'])
    expect(plan.filterComplex).toContain(
      '[1:v:0]trim=end=3.2,setpts=PTS-STARTPTS,scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,format=yuv420p[v1]',
    )
    // 目标规格取首段：第二段的 44.1kHz 音频被重采样到 48kHz
    expect(plan.filterComplex).toContain(
      '[1:a:0]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,apad=whole_dur=3.2,atrim=end=3.2,asetpts=PTS-STARTPTS[a1]',
    )
    expect(plan.filterComplex).toContain('[v0][a0][v1][a1]concat=n=2:v=1:a=1[outv][outa]')
  })

  it('adds a silent audio track for segments without audio instead of dropping audio for the whole film', () => {
    const plan = buildConcatReencodePlan([
      profile(),
      profile({ hasAudio: false, audioCodec: null, sampleRate: 0, channels: 0, durationSec: 4 }),
    ])

    expect(plan.silentAudioInputs).toEqual([
      ['-f', 'lavfi', '-t', '4', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000'],
    ])
    expect(plan.audioStreamLabels).toEqual(['[0:a:0]', '[2:a:0]'])
    expect(plan.filterComplex).toContain('[2:a:0]asetpts=PTS-STARTPTS[a1]')
    // concat 接的是各段归一化后的输出，不是原始流
    expect(plan.filterComplex).toContain('[v0][a0][v1][a1]concat=n=2:v=1:a=1[outv][outa]')
  })

  it('omits audio entirely when no segment has audio', () => {
    const silent = { hasAudio: false, audioCodec: null, sampleRate: 0, channels: 0 }
    const plan = buildConcatReencodePlan([profile(silent), profile(silent)])

    expect(plan.silentAudioInputs).toEqual([])
    expect(plan.audioStreamLabels).toEqual([null, null])
    expect(plan.filterComplex).not.toContain('aresample')
    expect(plan.filterComplex).toContain('[v0][v1]concat=n=2:v=1:a=0[outv]')
  })

  it('falls back to common defaults and even dimensions when the first segment is under-described', () => {
    const plan = buildConcatReencodePlan([
      profile({ width: 1919, height: 1079, fps: 0, sampleRate: 0, channels: 0 }),
    ])

    expect(plan.filterComplex).toContain('scale=1918:1078')
    expect(plan.filterComplex).toContain('fps=30')
    expect(plan.filterComplex).toContain('aresample=48000')
    expect(plan.filterComplex).toContain('channel_layouts=stereo')
  })
})
