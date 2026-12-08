// @vitest-environment jsdom

/**
 * `canvas_run_operation` 省略字段时的回落行为（端到端走 canvasApi.runOperationNode）。
 *
 * 历史：Agent 调 canvas_run_operation 时，negativePrompt / manifestId / modelId / modelParams
 * 只认运行时入参；省略后任务退回预设默认值，且运行回写会把节点里保存的 modelParams 冲掉。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { canvasApi, __resetCanvasHotCache, type CanvasDb } from './canvas.api'

const STORAGE_KEY = 'spark-canvas:v1'
const at = '2026-12-07T00:00:00.000Z'

function seedImageOperationNode(data: Record<string, unknown>): void {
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
        taskCount: 0,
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
        data: { operation: 'text_to_image', status: 'pending', ...data },
        createdAt: at,
        updatedAt: at,
      },
    ],
    edges: [],
    tasks: [],
  } as CanvasDb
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

function createMediaRequest(invoke: ReturnType<typeof vi.fn>): Record<string, unknown> {
  const call = invoke.mock.calls.find(([channel]) => channel === 'canvas:task:create-media')
  expect(call, 'canvas:task:create-media should be invoked').toBeDefined()
  return call?.[1] as Record<string, unknown>
}

describe('canvasApi.runOperationNode saved overrides', () => {
  beforeEach(() => {
    window.localStorage.clear()
    __resetCanvasHotCache()
  })

  it('falls back to the node config when runtime params are omitted', async () => {
    seedImageOperationNode({
      negativePrompt: '低质量，模糊',
      manifestId: 'custom:auto-media-model',
      modelId: 'auto-media-model',
      modelParams: { size: '1024x1024', steps: 28 },
    })
    const invoke = mockMediaInvoke()
    Object.assign(window, { spark: { invoke } })

    const snapshot = await canvasApi.runOperationNode('project-1', 'image-node', {
      prompt: '一只银渐层小猫',
      inputNodeIds: [],
      mediaInputMode: 'text',
      capabilityId: 'image.generate',
      skipParameterValidation: true,
    })

    expect(createMediaRequest(invoke)).toMatchObject({
      negativePrompt: '低质量，模糊',
      manifestId: 'custom:auto-media-model',
      modelId: 'auto-media-model',
      modelParams: { size: '1024x1024', steps: 28 },
    })
    // 运行回写后，节点里保存的 modelParams 不能被预设默认值冲掉。
    const node = snapshot.nodes.find((item) => item.id === 'image-node')
    expect(node?.data.modelParams).toMatchObject({ size: '1024x1024', steps: 28 })
    expect(node?.data.negativePrompt).toBe('低质量，模糊')
  })

  it('does not overwrite the saved node prompt with the runtime prompt', async () => {
    // 运行时传入的 prompt 只作用于本次任务，节点上保存的 prompt 保持不变（技能文档据此描述）。
    seedImageOperationNode({ prompt: 'SAVED PROMPT' })
    const invoke = mockMediaInvoke()
    Object.assign(window, { spark: { invoke } })

    const snapshot = await canvasApi.runOperationNode('project-1', 'image-node', {
      prompt: 'RUNTIME PROMPT',
      inputNodeIds: [],
      mediaInputMode: 'text',
      capabilityId: 'image.generate',
      skipParameterValidation: true,
    })

    const node = snapshot.nodes.find((item) => item.id === 'image-node')
    const task = snapshot.tasks.find((item) => item.id === node?.taskId)
    expect(task?.prompt).toBe('RUNTIME PROMPT')
    expect(node?.data.prompt).toBe('SAVED PROMPT')
  })

  it('lets explicit runtime params override the saved node config', async () => {
    seedImageOperationNode({
      negativePrompt: '低质量，模糊',
      modelParams: { size: '1024x1024' },
    })
    const invoke = mockMediaInvoke()
    Object.assign(window, { spark: { invoke } })

    await canvasApi.runOperationNode('project-1', 'image-node', {
      prompt: '一只银渐层小猫',
      inputNodeIds: [],
      mediaInputMode: 'text',
      capabilityId: 'image.generate',
      skipParameterValidation: true,
      negativePrompt: '模糊',
      modelParams: { size: '512x512' },
    })

    expect(createMediaRequest(invoke)).toMatchObject({
      negativePrompt: '模糊',
      modelParams: { size: '512x512' },
    })
  })

  it('keeps preset defaults when neither runtime params nor node config exist', async () => {
    seedImageOperationNode({})
    const invoke = mockMediaInvoke()
    Object.assign(window, { spark: { invoke } })

    await canvasApi.runOperationNode('project-1', 'image-node', {
      prompt: '一只银渐层小猫',
      inputNodeIds: [],
      mediaInputMode: 'text',
      capabilityId: 'image.generate',
      skipParameterValidation: true,
    })

    const request = createMediaRequest(invoke)
    expect(request.negativePrompt).toBeUndefined()
    expect(request.manifestId).toBeUndefined()
    expect(request.modelId).toBeUndefined()
  })
})
