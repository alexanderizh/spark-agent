// @vitest-environment jsdom

/**
 * 重新运行操作节点时，顶替执行中的旧任务必须先向 runtime 发取消。
 *
 * 历史：running 且无产物的旧任务被直接从 db.tasks 删除，不走 cancel；底层请求继续
 * 消耗额度，结果事件回来后找不到任务而成为孤儿。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { canvasApi, __resetCanvasHotCache, type CanvasDb } from './canvas.api'

const STORAGE_KEY = 'spark-canvas:v1'
const at = '2026-12-07T00:00:00.000Z'

function seedRunningOperationNode(): void {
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
        id: 'image-node',
        projectId: 'project-1',
        boardId: 'board-1',
        userId: 0,
        type: 'text_to_image',
        title: '图片生成',
        parentNodeId: null,
        x: 0,
        y: 0,
        width: 460,
        height: 420,
        rotation: 0,
        zIndex: 1,
        locked: false,
        hidden: false,
        taskId: 'task-old',
        data: { operation: 'text_to_image', status: 'running', progress: 30 },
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
        operation: 'text_to_image',
        status: 'running',
        progress: 30,
        message: null,
        prompt: 'old prompt',
        inputNodeIds: [],
        inputAssetIds: [],
        outputNodeIds: [],
        outputAssetIds: [],
        modelParams: {},
        runtimeTaskId: 'rt-old',
        requestId: 'rt-old',
        createdAt: at,
        updatedAt: at,
      },
    ],
  } as unknown as CanvasDb
  __resetCanvasHotCache()
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(db))
}

function mockMediaInvoke() {
  return vi.fn().mockImplementation((channel: string, request?: Record<string, unknown>) => {
    if (channel === 'canvas:project:ensure-directory') {
      return Promise.resolve({ rootPath: '/tmp/project-1' })
    }
    if (channel === 'canvas:media-models:list') {
      const capability =
        typeof request?.capability === 'string' ? request.capability : 'image.generate'
      return Promise.resolve({
        models: [
          {
            manifestId: 'custom:auto-media-model',
            providerProfileId: 'provider-media',
            providerKind: 'custom',
            modelId: 'auto-media-model',
            effectiveModelId: 'auto-media-model',
            displayName: 'Auto Media Model',
            domains: ['image', 'video', 'audio'],
            invocationMode: 'sync',
            capabilities: [
              {
                id: capability,
                label: capability,
                input: { required: [] },
                output: { types: ['image'] },
                paramSchema: { type: 'object', properties: {} },
              },
            ],
            sourceUrls: [],
            enabled: true,
          },
        ],
      })
    }
    return Promise.resolve({ status: 'running', assets: [] })
  })
}

describe('canvasApi.runOperationNode supersedes the running task', () => {
  beforeEach(() => {
    window.localStorage.clear()
    __resetCanvasHotCache()
  })

  it('cancels the previous task at the runtime before creating the replacement', async () => {
    seedRunningOperationNode()
    const invoke = mockMediaInvoke()
    Object.assign(window, { spark: { invoke } })

    const snapshot = await canvasApi.runOperationNode('project-1', 'image-node', {
      prompt: 'new prompt',
      inputNodeIds: [],
      mediaInputMode: 'text',
      capabilityId: 'image.generate',
      skipParameterValidation: true,
    })

    const channels = invoke.mock.calls.map(([channel]) => channel)
    const cancelIndex = channels.indexOf('canvas:task:cancel-media')
    const createIndex = channels.indexOf('canvas:task:create-media')
    expect(cancelIndex).toBeGreaterThanOrEqual(0)
    expect(createIndex).toBeGreaterThan(cancelIndex)
    expect(invoke.mock.calls[cancelIndex]?.[1]).toEqual({ runtimeTaskId: 'rt-old' })

    // 旧任务记录被顶替，操作节点改为绑定新任务。
    const node = snapshot.nodes.find((item) => item.id === 'image-node')
    expect(node?.taskId).not.toBe('task-old')
    expect(snapshot.tasks.some((item) => item.id === 'task-old')).toBe(false)
    expect(snapshot.tasks.find((item) => item.id === node?.taskId)?.prompt).toBe('new prompt')
  })
})
