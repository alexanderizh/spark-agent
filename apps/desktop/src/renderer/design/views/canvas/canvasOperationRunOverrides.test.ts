import { describe, expect, it } from 'vitest'

import { resolveSavedOperationRunOverrides } from './canvasOperationRunOverrides'

import type { CanvasNode, CanvasTask } from './canvas.types'

const at = '2026-12-07T00:00:00.000Z'

function node(data: CanvasNode['data']): Pick<CanvasNode, 'data'> {
  return { data }
}

function task(overrides: Partial<CanvasTask>): CanvasTask {
  return {
    id: 'task-1',
    projectId: 'project-1',
    boardId: 'board-1',
    userId: 0,
    operation: 'text_to_image',
    status: 'failed',
    progress: 0,
    message: null,
    prompt: 'p',
    inputNodeIds: [],
    inputAssetIds: [],
    outputNodeIds: [],
    outputAssetIds: [],
    modelParams: {},
    createdAt: at,
    updatedAt: at,
    ...overrides,
  } as CanvasTask
}

describe('resolveSavedOperationRunOverrides', () => {
  it('prefers values saved on the node over the previously bound task', () => {
    const saved = resolveSavedOperationRunOverrides({
      node: node({
        negativePrompt: '低质量，模糊',
        manifestId: 'custom:node-model',
        modelId: 'node-model',
        agentId: 'agent-node',
        reasoningEffort: 'high',
        modelParams: { size: '1024x1024', steps: 28 },
      }),
      previousTask: task({
        negativePrompt: 'task-negative',
        manifestId: 'custom:task-model',
        modelId: 'task-model',
        agentId: 'agent-task',
        reasoningEffort: 'low',
        modelParams: { size: '512x512' },
      }),
    })
    expect(saved).toEqual({
      negativePrompt: '低质量，模糊',
      manifestId: 'custom:node-model',
      modelId: 'node-model',
      agentId: 'agent-node',
      reasoningEffort: 'high',
      modelParams: { size: '1024x1024', steps: 28 },
    })
  })

  it('falls back to the previously bound task when the node has nothing saved', () => {
    const saved = resolveSavedOperationRunOverrides({
      node: node({ negativePrompt: '   ', modelParams: {} }),
      previousTask: task({
        negativePrompt: 'task-negative',
        manifestId: 'custom:task-model',
        modelId: 'task-model',
        agentId: 'agent-task',
        reasoningEffort: 'medium',
        modelParams: { size: '512x512' },
      }),
    })
    expect(saved).toEqual({
      negativePrompt: 'task-negative',
      manifestId: 'custom:task-model',
      modelId: 'task-model',
      agentId: 'agent-task',
      reasoningEffort: 'medium',
      modelParams: { size: '512x512' },
    })
  })

  it('returns an empty override set when neither node nor task carries config', () => {
    expect(resolveSavedOperationRunOverrides({ node: node({}), previousTask: null })).toEqual({})
    expect(resolveSavedOperationRunOverrides({ node: node({}), previousTask: task({}) })).toEqual(
      {},
    )
  })
})
