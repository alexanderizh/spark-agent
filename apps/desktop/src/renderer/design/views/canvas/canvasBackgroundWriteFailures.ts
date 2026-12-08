import type { CanvasMediaTaskStreamPayload, CanvasTextTaskStreamPayload } from '@spark/protocol'

/**
 * 后台任务回写失败的记录与处理（纯函数，状态由 canvas store 持有）。
 *
 * 背景：媒体 / 文本任务在后台跑完后经 stream 事件回写画布。回写失败（校验不通过、
 * 任务已被清理、IPC 异常）时只留了一条日志——任务实际已经完成、产物却没出现在画布上，
 * 用户既不知道也无法补救。这里把每次失败记下来，任务面板据此给出「重试 / 忽略」。
 */

/** 一条待写回的后台任务事件；重试时按原样重放，任务不需要重跑。 */
export type CanvasBackgroundWritePayload =
  | { kind: 'media'; payload: CanvasMediaTaskStreamPayload }
  | { kind: 'text'; payload: CanvasTextTaskStreamPayload }

export type CanvasBackgroundWriteKind = 'media' | 'text'

export type CanvasBackgroundWriteFailure = {
  clientTaskId: string
  kind: CanvasBackgroundWriteKind
  /** 最近一次失败的错误信息 */
  error: string
  /** failed：等待用户处理；retrying：正在用缓存的载荷重新写回 */
  status: 'failed' | 'retrying'
  recordedAt: number
}

export type CanvasBackgroundWriteFailuresState = CanvasBackgroundWriteFailure[]

/** 同一个任务只保留一条记录；再次失败时刷新错误与时间，不重复堆叠。 */
export function recordCanvasBackgroundWriteFailure(
  state: CanvasBackgroundWriteFailuresState,
  failure: CanvasBackgroundWriteFailure,
): CanvasBackgroundWriteFailuresState {
  return [
    ...state.filter((item) => item.clientTaskId !== failure.clientTaskId),
    { ...failure, status: 'failed' },
  ]
}

export function markCanvasBackgroundWriteRetrying(
  state: CanvasBackgroundWriteFailuresState,
  clientTaskId: string,
): CanvasBackgroundWriteFailuresState {
  return state.map((item) =>
    item.clientTaskId === clientTaskId ? { ...item, status: 'retrying' } : item,
  )
}

/** 写回成功或用户选择忽略：移除记录。 */
export function resolveCanvasBackgroundWriteFailure(
  state: CanvasBackgroundWriteFailuresState,
  clientTaskId: string,
): CanvasBackgroundWriteFailuresState {
  return state.filter((item) => item.clientTaskId !== clientTaskId)
}

export function describeCanvasBackgroundWriteError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
