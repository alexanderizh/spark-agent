import type { VideoProcessRequest } from './ipc/index.js'

/**
 * `video:process` 经 IPC 暴露的操作清单——IPC zod 校验里 `operation` 枚举的唯一来源。
 *
 * 历史：枚举曾手写在 schemas/index.ts 里，与 `VideoProcessRequest['operation']` 各写一份。
 * 视频工作台的「图片片段转视频」在类型、handler、调用点都接好了，唯独枚举里漏登记，
 * 真实应用里请求在 IPC 校验层就被拒绝（`IPC_INVALID_PAYLOAD`）；单测 mock 了 invoke、
 * 主进程测试直接调 handler，两层都没经过 zod，直到代码审查才被发现。
 *
 * 现在新增操作只需改 `VideoProcessRequest` 与这里的清单；漏登记时下面的类型守卫编译失败。
 */
export const VIDEO_PROCESS_OPERATIONS = [
  'probe',
  'extractKeyframes',
  'extractFramesAtTimes',
  'generateThumbnail',
  'trim',
  'concat',
  'segment',
  'transcode',
  'adjustSpeed',
  'reverse',
  'crop',
  'watermark',
  'burnSubtitle',
  'scaleCompress',
  'imageToVideo',
  'removeOutputs',
] as const satisfies readonly VideoProcessRequest['operation'][]

/**
 * 类型联合里声明、但不经 `video:process` 暴露的操作。
 * `extractAudio` 走专用通道 `canvas:task:extract-audio`（有自己的任务形态与取消 / 进度）。
 */
export const OPERATIONS_SERVED_BY_DEDICATED_CHANNELS = [
  'extractAudio',
] as const satisfies readonly VideoProcessRequest['operation'][]

export type VideoProcessOperation = (typeof VIDEO_PROCESS_OPERATIONS)[number]

type MustBeNever<T extends never> = T

/**
 * 编译期守卫：`VideoProcessRequest['operation']` 里出现、却既没登记到上面的清单、
 * 也不在专用通道例外里的操作，会让这一行报错并指出操作名。
 */
export type VideoProcessOperationCoverage = MustBeNever<
  Exclude<
    VideoProcessRequest['operation'],
    VideoProcessOperation | (typeof OPERATIONS_SERVED_BY_DEDICATED_CHANNELS)[number]
  >
>
