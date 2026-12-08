import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { VideoProcessRequest, VideoProcessResponse } from '@spark/protocol'

import type { TrackClip, WorkbenchResource } from '../videoWorkbench.types'
import {
  describeVideoWorkbenchExportScope,
  materializeVideoWorkbenchMainTrack,
  removeVideoWorkbenchIntermediates,
  resolveVideoWorkbenchImageClipDurationSec,
  resolveVideoWorkbenchImageClipSpecFromProbe,
} from './trackExport'
import { createDefaultVideoWorkbenchTrack, type VideoWorkbenchClip } from './projectTypes'

const messages = {
  unsupportedClip: 'unsupported',
  missingPath: (title: string) => `missing:${title}`,
  trimFailed: (title: string) => `trim-failed:${title}`,
  trimNoOutput: (title: string) => `trim-empty:${title}`,
  imageClipFailed: (title: string) => `image-failed:${title}`,
}

const project = {
  width: 1920,
  height: 1080,
  fps: 30,
  audioSampleRate: 48_000,
  defaultImageDurationSec: 8,
}

function resource(
  id: string,
  kind: 'video' | 'image' | 'audio',
  originPath: string,
): WorkbenchResource {
  return {
    id,
    source: 'local',
    kind,
    title: id,
    url: `safe-file://${originPath}`,
    originPath,
    importedAt: 0,
  }
}

type InvokeLog = Array<{ operation: string; input: string; params: Record<string, unknown> }>

function fakeInvoke(handlers: Partial<Record<string, (req: VideoProcessRequest) => unknown>>) {
  const calls: InvokeLog = []
  const invoke = vi.fn(async (request: VideoProcessRequest): Promise<VideoProcessResponse> => {
    calls.push({ operation: request.operation, input: request.input, params: request.params })
    const handler = handlers[request.operation]
    if (!handler) return { success: false, error: `unexpected:${request.operation}` }
    try {
      return { success: true, result: handler(request) }
    } catch (error) {
      return { success: false, error: error instanceof Error ? error.message : String(error) }
    }
  })
  return { invoke, calls }
}

const idCounter = { value: 0 }
const shortId = () => `req-${++idCounter.value}`

describe('materializeVideoWorkbenchMainTrack', () => {
  beforeEach(() => {
    idCounter.value = 0
  })

  it('converts image clips into still videos that match the probed source spec', async () => {
    const { invoke, calls } = fakeInvoke({
      trim: () => ({ path: '/tmp/trim-a.mp4' }),
      imageToVideo: (req) => ({ path: `/tmp/still-${req.requestId}.mp4` }),
    })
    const track: TrackClip[] = [
      { id: 'c1', resourceId: 'video-a', order: 0, range: { startSec: 0, endSec: 3 } },
      { id: 'c2', resourceId: 'image-b', order: 1, staticDuration: 4 },
      { id: 'c3', resourceId: 'video-a', order: 2 },
    ]

    const result = await materializeVideoWorkbenchMainTrack({
      track,
      resources: [
        resource('video-a', 'video', '/tmp/a.mp4'),
        resource('image-b', 'image', '/tmp/b.png'),
      ],
      project,
      // 1919/1081/29.97 这类探测值需要被规整成合法的偶数尺寸与帧率。
      probeInfo: {
        durationSec: 10,
        width: 1919,
        height: 1081,
        fps: 29.97,
        videoCodec: 'h264',
        audioCodec: 'aac',
        hasAudio: true,
        bitrate: 0,
        fileSize: 0,
      },
      invoke,
      shortId,
      messages,
    })

    expect(result.inputPaths).toEqual(['/tmp/trim-a.mp4', '/tmp/still-req-2.mp4', '/tmp/a.mp4'])
    // 直接使用的源文件不算中间文件；裁剪片段与图片转视频片段算，拼接后要清理。
    expect(result.intermediatePaths).toEqual(['/tmp/trim-a.mp4', '/tmp/still-req-2.mp4'])
    expect(result).toMatchObject({ clipCount: 3, imageClipCount: 1 })
    expect(result.imageClipSpec).toEqual({
      width: 1918,
      height: 1080,
      fps: 29.97,
      withSilentAudio: true,
      audioSampleRate: 48_000,
    })
    // 图片段不需要再探测参考片段：工程源视频的探测信息已经可用。
    expect(calls.map((call) => call.operation)).toEqual(['trim', 'imageToVideo'])
    expect(calls[1]?.input).toBe('/tmp/b.png')
    expect(calls[1]?.params).toMatchObject({
      durationSec: 4,
      fps: 29.97,
      width: 1918,
      height: 1080,
      withSilentAudio: true,
    })
  })

  it('probes the first video clip when the project has no usable probe info', async () => {
    const { invoke, calls } = fakeInvoke({
      probe: () => ({ width: 1280, height: 720, fps: 24, hasAudio: false }),
      imageToVideo: () => ({ path: '/tmp/still.mp4' }),
    })

    const result = await materializeVideoWorkbenchMainTrack({
      track: [
        { id: 'c1', resourceId: 'video-a', order: 0 },
        { id: 'c2', resourceId: 'image-b', order: 1 },
      ],
      resources: [
        resource('video-a', 'video', '/tmp/a.mp4'),
        resource('image-b', 'image', '/tmp/b.png'),
      ],
      project,
      invoke,
      shortId,
      messages,
    })

    expect(calls.map((call) => call.operation)).toEqual(['probe', 'imageToVideo'])
    expect(result.imageClipSpec).toEqual({
      width: 1280,
      height: 720,
      fps: 24,
      withSilentAudio: false,
      audioSampleRate: 48_000,
    })
    // 没有指定 staticDuration 的图片片段回退到工程的默认静态图时长。
    expect(calls[1]?.params).toMatchObject({ durationSec: 8 })
  })

  it('falls back to the project canvas when nothing can be probed', async () => {
    const { invoke, calls } = fakeInvoke({
      imageToVideo: () => ({ path: '/tmp/still.mp4' }),
    })

    const result = await materializeVideoWorkbenchMainTrack({
      track: [{ id: 'c2', resourceId: 'image-b', order: 0, staticDuration: 2.5 }],
      resources: [resource('image-b', 'image', '/tmp/b.png')],
      project,
      invoke,
      shortId,
      messages,
    })

    expect(calls).toHaveLength(1)
    expect(calls[0]?.params).toMatchObject({
      durationSec: 2.5,
      width: 1920,
      height: 1080,
      fps: 30,
      withSilentAudio: false,
    })
    expect(result.inputPaths).toEqual(['/tmp/still.mp4'])
  })

  it('surfaces a readable error when an image clip cannot be converted', async () => {
    const { invoke } = fakeInvoke({
      imageToVideo: () => {
        throw new Error('ffmpeg exploded')
      },
    })

    await expect(
      materializeVideoWorkbenchMainTrack({
        track: [{ id: 'c2', resourceId: 'image-b', order: 0 }],
        resources: [resource('image-b', 'image', '/tmp/b.png')],
        project,
        invoke,
        shortId,
        messages,
      }),
    ).rejects.toThrow('image-failed:image-b')
  })

  it('rejects clips that are neither video nor image', async () => {
    const { invoke } = fakeInvoke({})

    await expect(
      materializeVideoWorkbenchMainTrack({
        track: [{ id: 'c9', resourceId: 'audio-x', order: 0 }],
        resources: [resource('audio-x', 'audio', '/tmp/x.mp3')],
        project,
        invoke,
        shortId,
        messages,
      }),
    ).rejects.toThrow('unsupported')
    expect(invoke).not.toHaveBeenCalled()
  })

  it('leaves a pure video track untouched apart from trimming', async () => {
    const { invoke, calls } = fakeInvoke({
      trim: () => ({ path: '/tmp/trim.mp4' }),
    })

    const result = await materializeVideoWorkbenchMainTrack({
      track: [
        { id: 'c1', resourceId: 'video-a', order: 1 },
        { id: 'c2', resourceId: 'video-a', order: 0, range: { startSec: 1, endSec: 2 } },
      ],
      resources: [resource('video-a', 'video', '/tmp/a.mp4')],
      project,
      invoke,
      shortId,
      messages,
    })

    expect(calls.map((call) => call.operation)).toEqual(['trim'])
    expect(result.inputPaths).toEqual(['/tmp/trim.mp4', '/tmp/a.mp4'])
    expect(result.intermediatePaths).toEqual(['/tmp/trim.mp4'])
    expect(result.imageClipSpec).toBeNull()
  })

  it('removes the intermediates it already created when a later clip fails', async () => {
    const { invoke, calls } = fakeInvoke({
      trim: () => ({ path: '/tmp/trim-a.mp4' }),
      imageToVideo: () => {
        throw new Error('ffmpeg exploded')
      },
      removeOutputs: (req) => ({ removed: [req.input], missing: [] }),
    })

    await expect(
      materializeVideoWorkbenchMainTrack({
        track: [
          { id: 'c1', resourceId: 'video-a', order: 0, range: { startSec: 0, endSec: 3 } },
          { id: 'c2', resourceId: 'image-b', order: 1 },
        ],
        resources: [
          resource('video-a', 'video', '/tmp/a.mp4'),
          resource('image-b', 'image', '/tmp/b.png'),
        ],
        project,
        probeInfo: {
          durationSec: 10,
          width: 1920,
          height: 1080,
          fps: 30,
          videoCodec: 'h264',
          audioCodec: 'aac',
          hasAudio: true,
          bitrate: 0,
          fileSize: 0,
        },
        invoke,
        shortId,
        messages,
      }),
    ).rejects.toThrow('image-failed:image-b')

    expect(calls.map((call) => call.operation)).toEqual(['trim', 'imageToVideo', 'removeOutputs'])
    expect(calls[2]?.input).toBe('/tmp/trim-a.mp4')
    expect(calls[2]?.params).toEqual({ additional: [] })
  })
})

describe('removeVideoWorkbenchIntermediates', () => {
  it('does nothing when there is nothing to remove', async () => {
    const { invoke, calls } = fakeInvoke({})

    await removeVideoWorkbenchIntermediates(invoke, [], shortId)

    expect(calls).toHaveLength(0)
  })

  it('splits the paths into the first one and the rest, and never throws on failure', async () => {
    const { invoke, calls } = fakeInvoke({
      removeOutputs: () => {
        throw new Error('cleanup failed')
      },
    })

    await expect(
      removeVideoWorkbenchIntermediates(invoke, ['/tmp/a.mp4', '/tmp/b.mp4'], shortId),
    ).resolves.toBeUndefined()

    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({
      operation: 'removeOutputs',
      input: '/tmp/a.mp4',
      params: { additional: ['/tmp/b.mp4'] },
    })
  })
})

describe('resolveVideoWorkbenchImageClipDurationSec / SpecFromProbe', () => {
  it('uses the clip static duration when present and positive', () => {
    expect(
      resolveVideoWorkbenchImageClipDurationSec(
        { id: 'c', resourceId: 'r', order: 0, staticDuration: 3.2 },
        8,
      ),
    ).toBe(3.2)
    expect(
      resolveVideoWorkbenchImageClipDurationSec(
        { id: 'c', resourceId: 'r', order: 0, staticDuration: 0 },
        8,
      ),
    ).toBe(8)
    expect(
      resolveVideoWorkbenchImageClipDurationSec({ id: 'c', resourceId: 'r', order: 0 }, 6),
    ).toBe(6)
  })

  it('returns null for incomplete probe info instead of guessing', () => {
    expect(resolveVideoWorkbenchImageClipSpecFromProbe(undefined, project)).toBeNull()
    expect(
      resolveVideoWorkbenchImageClipSpecFromProbe(
        {
          durationSec: 1,
          width: 0,
          height: 720,
          fps: 30,
          videoCodec: 'h264',
          audioCodec: null,
          hasAudio: false,
          bitrate: 0,
          fileSize: 0,
        },
        project,
      ),
    ).toBeNull()
  })
})

function clip(overrides: Partial<VideoWorkbenchClip>): VideoWorkbenchClip {
  return {
    id: 'clip',
    timelineStartSec: 0,
    sourceInSec: 0,
    sourceOutSec: 2,
    durationSec: 2,
    speed: 1,
    enabled: true,
    ...overrides,
  }
}

describe('describeVideoWorkbenchExportScope', () => {
  it('reports nothing excluded for a plain main track', () => {
    const main = {
      ...createDefaultVideoWorkbenchTrack('video', 'main', 'Main'),
      clips: [clip({ id: 'a' })],
    }
    const emptyOverlay = createDefaultVideoWorkbenchTrack('overlay', 'ov', 'Overlay')

    expect(describeVideoWorkbenchExportScope({ tracks: [main, emptyOverlay] })).toEqual({
      extraTrackClipCount: 0,
      adjustedMainTrackClipCount: 0,
      excludesContent: false,
    })
  })

  it('counts enabled clips on other tracks and adjusted clips on the main track', () => {
    const main = {
      ...createDefaultVideoWorkbenchTrack('video', 'main', 'Main'),
      clips: [
        clip({ id: 'a' }),
        clip({ id: 'b', speed: 2 }),
        clip({ id: 'c', fadeInSec: 0.5 }),
        clip({ id: 'd', audio: { gainDb: -6, muted: false, balance: 0, preservePitch: true } }),
        clip({ id: 'e', speed: 3, enabled: false }),
      ],
    }
    const audio = {
      ...createDefaultVideoWorkbenchTrack('audio', 'au', 'Audio'),
      clips: [clip({ id: 'x' }), clip({ id: 'y', enabled: false })],
    }
    const text = {
      ...createDefaultVideoWorkbenchTrack('text', 'tx', 'Text'),
      clips: [
        clip({
          id: 'z',
          resourceId: undefined,
          text: { content: 'hi', fontFamily: 'x', fontSize: 12, color: '#fff', align: 'center' },
        }),
      ],
    }

    expect(describeVideoWorkbenchExportScope({ tracks: [main, audio, text] })).toEqual({
      extraTrackClipCount: 2,
      adjustedMainTrackClipCount: 3,
      excludesContent: true,
    })
  })
})
