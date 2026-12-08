import { createLogger } from '@spark/shared'

import type { CanvasEdge, CanvasTask } from './canvas.types'

const logger = createLogger('canvas-task-runtime-cancel')

/** 可承载任务与连线的画布库切片（CanvasDb 的结构子集，避免与 canvas.api 形成循环依赖）。 */
export type CanvasTaskStoreSlice = {
  tasks: CanvasTask[]
  edges: CanvasEdge[]
}

type RuntimeCancelableTask = Pick<CanvasTask, 'id' | 'operation' | 'runtimeTaskId' | 'requestId'>

/**
 * 请求 runtime 取消任务（尽力而为）。
 *
 * 无论 runtime 返回什么、是否抛错，都不向调用方抛出：runtime 可能已随重启消失，
 * 本地仍应继续走后续的强制取消 / 顶替流程；失败只记日志便于排查。
 */
export async function requestCanvasTaskRuntimeCancel(task: RuntimeCancelableTask): Promise<void> {
  const runtimeTaskId = task.runtimeTaskId ?? task.requestId
  if (!runtimeTaskId) return
  try {
    if (task.operation === 'video_depth_map') {
      await window.spark.invoke('canvas:task:cancel-depth-video', { runtimeTaskId })
    } else if (task.operation === 'extract_audio') {
      await window.spark.invoke('canvas:task:cancel-extract-audio', { runtimeTaskId })
    } else if (task.operation === 'extract_first_last_frames') {
      await window.spark.invoke('canvas:task:cancel-extract-first-last-frames', { runtimeTaskId })
    } else {
      await window.spark.invoke('canvas:task:cancel-media', { runtimeTaskId })
    }
  } catch (error) {
    logger.warn('cancel runtime task failed; continue with local cancel', runtimeTaskId, error)
  }
}

/** 被重新运行顶替的旧任务：尚未结束（排队中或执行中）。 */
export function isCanvasTaskSupersedable(task: Pick<CanvasTask, 'status'>): boolean {
  return task.status === 'pending' || task.status === 'running'
}

/**
 * 重新运行时顶替旧任务：先让 runtime 中止在途请求，再从本地库移除任务记录与其连线。
 *
 * 历史实现直接删除记录、不取消底层请求：被顶替的任务继续消耗额度，其结果事件回来后
 * 找不到任务而成为孤儿；对于执行中的任务用户也完全无感。
 */
export async function supersedeCanvasTask(
  db: CanvasTaskStoreSlice,
  task: CanvasTask | undefined | null,
): Promise<void> {
  if (!task) return
  if (isCanvasTaskSupersedable(task)) await requestCanvasTaskRuntimeCancel(task)
  db.tasks = db.tasks.filter((item) => item.id !== task.id)
  db.edges = db.edges.filter((edge) => edge.taskId !== task.id)
}
