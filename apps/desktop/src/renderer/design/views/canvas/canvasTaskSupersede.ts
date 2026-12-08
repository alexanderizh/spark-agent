import { createLogger } from '@spark/shared'

import type { CanvasEdge, CanvasNode, CanvasTask } from './canvas.types'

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
 * 重新运行时会顶替的旧任务：节点当前关联、尚未结束且还没有任何产物的任务。
 *
 * 已经产出结果的旧任务不算——重跑是在它之后再出一份，而不是替换它。
 */
export function findCanvasSupersededTask(
  db: CanvasTaskStoreSlice,
  projectId: string,
  bindNode: Pick<CanvasNode, 'taskId'> | null | undefined,
): CanvasTask | null {
  if (bindNode?.taskId == null) return null
  const task = db.tasks.find((item) => item.id === bindNode.taskId && item.projectId === projectId)
  if (!task || !isCanvasTaskSupersedable(task)) return null
  return task.outputNodeIds.length === 0 && task.outputAssetIds.length === 0 ? task : null
}

/**
 * 登记新任务，并在同一同步段内摘除被它顶替的旧任务记录；调用方随后立即落库。
 *
 * 两者之间不能有 await：并发的第二次运行会在「旧任务已摘、新任务未登记」的窗口里读不到
 * 任何在途任务而照常提交，最终两个任务同时执行。runtime 取消由调用方在落库之后另行进行
 * （见 `requestCanvasTaskRuntimeCancel`），尽力而为、不改变本地的顶替结果。
 */
export function registerCanvasTaskWithSupersede(
  db: CanvasTaskStoreSlice,
  task: CanvasTask,
  inputEdges: readonly CanvasEdge[],
  supersededTask: CanvasTask | null,
): void {
  db.tasks.push(task)
  db.edges.push(...inputEdges)
  if (supersededTask) dropCanvasTaskRecords(db, supersededTask)
}

/**
 * 从本地库摘除任务记录与其连线（同步，不让出执行权）。
 */
export function dropCanvasTaskRecords(db: CanvasTaskStoreSlice, task: CanvasTask): void {
  db.tasks = db.tasks.filter((item) => item.id !== task.id)
  db.edges = db.edges.filter((edge) => edge.taskId !== task.id)
}
