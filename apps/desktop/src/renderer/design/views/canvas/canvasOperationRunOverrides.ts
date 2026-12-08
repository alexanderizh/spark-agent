import type { SessionReasoningEffort } from '@spark/protocol'

import type { CanvasNode, CanvasTask } from './canvas.types'

export type CanvasSavedOperationRunOverrides = {
  negativePrompt?: string
  manifestId?: string
  modelId?: string
  agentId?: string
  reasoningEffort?: SessionReasoningEffort
  modelParams?: Record<string, unknown>
}

function firstNonEmpty(...values: Array<string | null | undefined>): string | undefined {
  for (const value of values) {
    if (typeof value === 'string' && value.trim().length > 0) return value.trim()
  }
  return undefined
}

/**
 * 操作节点「已保存的运行配置」——运行时入参省略某个字段时的回落来源。
 *
 * 取值顺序与 UI 批量运行（`prepareSavedCanvasOperationSubmission`）保持一致：
 * 节点 `node.data` 上保存的值 > 节点当前关联任务上的值。
 *
 * 背景：`canvas_run_operation` 过去只有 `providerProfileId` / `prompt` 回落节点配置，
 * `negativePrompt` / `manifestId` / `modelId` / `modelParams` 只认运行时入参。Agent 省略这些
 * 字段时任务会退回预设默认值，而运行后的节点回写还会把节点里保存的 `modelParams` 冲掉。
 */
export function resolveSavedOperationRunOverrides(input: {
  node: Pick<CanvasNode, 'data'>
  previousTask?: Pick<
    CanvasTask,
    'negativePrompt' | 'manifestId' | 'modelId' | 'agentId' | 'reasoningEffort' | 'modelParams'
  > | null
}): CanvasSavedOperationRunOverrides {
  const data = input.node.data
  const task = input.previousTask ?? undefined
  const negativePrompt = firstNonEmpty(data.negativePrompt, task?.negativePrompt)
  const manifestId = firstNonEmpty(data.manifestId, task?.manifestId)
  const modelId = firstNonEmpty(data.modelId, task?.modelId)
  const agentId = firstNonEmpty(data.agentId, task?.agentId)
  const reasoningEffort = data.reasoningEffort ?? task?.reasoningEffort ?? undefined
  const modelParams =
    data.modelParams && Object.keys(data.modelParams).length > 0
      ? data.modelParams
      : Object.keys(task?.modelParams ?? {}).length > 0
        ? task?.modelParams
        : undefined
  return {
    ...(negativePrompt ? { negativePrompt } : {}),
    ...(manifestId ? { manifestId } : {}),
    ...(modelId ? { modelId } : {}),
    ...(agentId ? { agentId } : {}),
    ...(reasoningEffort ? { reasoningEffort } : {}),
    ...(modelParams ? { modelParams } : {}),
  }
}
