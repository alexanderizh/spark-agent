// @vitest-environment jsdom

/**
 * 重试默认按节点当前配置：提示词必须取节点上保存的当前值。
 *
 * 历史：`retryOperationNode` 在 `current-node` 模式下，模型类参数读 `node.data`，
 * prompt / negativePrompt 却固定取被重试的那次任务——用户改完提示词点重试，用的还是旧词；
 * 且重试后节点上的 prompt 会被旧词覆盖回去。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { canvasApi, __resetCanvasHotCache, type CanvasDb } from './canvas.api'
import { CanvasTaskValidationError } from './canvasTaskSubmissionValidation'

const STORAGE_KEY = 'spark-canvas:v1'
const at = '2026-12-07T00:00:00.000Z'

function seedTextNode(options: { prompt?: string; negativePrompt?: string }): void {
  const db = {
    projects: [
      {
        id: 'project-1',
        userId: 0,
        title: 'Project',
        status: 'active',
        rootPath: '/tmp/project-1',
        settings: {},
        nodeCount: 1,
        assetCount: 0,
        taskCount: 1,
        createdAt: at,
        updatedAt: at,
      },
    ],
    boards: [
      {
        id: 'board-1',
        projectId: 'project-1',
        userId: 0,
        name: 'Board',
        viewport: { x: 0, y: 0, zoom: 1 },
        settings: {},
        createdAt: at,
        updatedAt: at,
      },
    ],
    assets: [],
    nodes: [
      {
        id: 'text-node',
        projectId: 'project-1',
        boardId: 'board-1',
        userId: 0,
        type: 'text_generate',
        title: '文本生成',
        parentNodeId: null,
        x: 0,
        y: 0,
        width: 420,
        height: 320,
        rotation: 0,
        zIndex: 1,
        locked: false,
        hidden: false,
        taskId: 'task-old',
        data: {
          operation: 'text_generate',
          status: 'completed',
          progress: 100,
          ...(options.prompt !== undefined ? { prompt: options.prompt } : {}),
          ...(options.negativePrompt !== undefined
            ? { negativePrompt: options.negativePrompt }
            : {}),
        },
        createdAt: at,
        updatedAt: at,
      },
    ],
    edges: [],
    tasks: [
      {
        id: 'task-old',
        projectId: 'project-1',
        boardId: 'board-1',
        userId: 0,
        operation: 'text_generate',
        status: 'completed',
        progress: 100,
        message: null,
        prompt: 'old prompt',
        negativePrompt: 'old negative',
        inputNodeIds: [],
        inputAssetIds: [],
        outputNodeIds: [],
        outputAssetIds: [],
        modelParams: {},
        createdAt: at,
        updatedAt: at,
      },
    ],
  } as unknown as CanvasDb
  __resetCanvasHotCache()
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(db))
}

function mockInvoke(): ReturnType<typeof vi.fn> {
  return vi.fn().mockImplementation((channel: string) => {
    if (channel === 'canvas:project:ensure-directory') {
      return Promise.resolve({ rootPath: '/tmp/project-1' })
    }
    return Promise.resolve({ status: 'running', assets: [] })
  })
}

async function retryAndReadTask() {
  const snapshot = await canvasApi.retryOperationNode('project-1', 'text-node')
  const node = snapshot.nodes.find((item) => item.id === 'text-node')
  const task = snapshot.tasks.find((item) => item.id === node?.taskId)
  return { node, task }
}

describe('canvasApi.retryOperationNode reads the prompt saved on the node', () => {
  beforeEach(() => {
    window.localStorage.clear()
    __resetCanvasHotCache()
    Object.assign(window, { spark: { invoke: mockInvoke() } })
  })

  it('uses the prompt currently saved on the node instead of the retried task', async () => {
    seedTextNode({ prompt: 'new prompt on node', negativePrompt: 'new negative' })

    const { node, task } = await retryAndReadTask()

    expect(task?.id).not.toBe('task-old')
    expect(task?.prompt).toBe('new prompt on node')
    expect(task?.negativePrompt).toBe('new negative')
    // 节点上的提示词不再被旧任务覆盖回去。
    expect(node?.data.prompt).toBe('new prompt on node')
  })

  it('falls back to the retried task when the node never stored a prompt', async () => {
    seedTextNode({})

    const { task } = await retryAndReadTask()

    expect(task?.prompt).toBe('old prompt')
    expect(task?.negativePrompt).toBe('old negative')
  })

  it('honours a deliberately cleared prompt instead of silently reusing the old one', async () => {
    seedTextNode({ prompt: '' })

    await expect(canvasApi.retryOperationNode('project-1', 'text-node')).rejects.toBeInstanceOf(
      CanvasTaskValidationError,
    )
  })

  it('keeps reading the retried task in original-task mode', async () => {
    seedTextNode({ prompt: 'new prompt on node' })

    const snapshot = await canvasApi.retryOperationNode('project-1', 'text-node', {
      runtimeSource: 'original-task',
    })
    const node = snapshot.nodes.find((item) => item.id === 'text-node')
    const task = snapshot.tasks.find((item) => item.id === node?.taskId)

    expect(task?.prompt).toBe('old prompt')
  })
})
