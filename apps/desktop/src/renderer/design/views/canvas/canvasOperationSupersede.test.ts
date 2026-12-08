// @vitest-environment jsdom

/**
 * 重新运行操作节点时，顶替执行中的旧任务必须向 runtime 发取消；同一节点的提交必须串行。
 *
 * 历史缺陷两处：
 * 1. running 且无产物的旧任务被直接从 db.tasks 删除，不走 cancel；底层请求继续消耗额度，
 *    结果事件回来后找不到任务而成为孤儿。
 * 2. 「摘除旧任务」与「登记新任务」之间隔着 await（取消 IPC）。同一节点被连续触发两次时，
 *    第二次在这个窗口里读库，看不到任何在途任务，于是两个任务同时执行——重复出图、双倍额度。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { canvasApi, __resetCanvasHotCache, type CanvasDb } from './canvas.api'
import { __resetCanvasNodeRunLock } from './canvasNodeRunLock'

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

const RUN_PARAMS: Parameters<typeof canvasApi.runOperationNode>[2] = {
  prompt: 'new prompt',
  inputNodeIds: [],
  mediaInputMode: 'text',
  capabilityId: 'image.generate',
  skipParameterValidation: true,
}

/** 让已排队的微任务全部跑完（挂起的 IPC 除外）。 */
const flushMicrotasks = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

const isRunning = (status: string | undefined): boolean =>
  status === 'running' || status === 'pending'

function createInvoke(options: { suspendFirstCancel?: boolean } = {}) {
  let releaseSuspended: (() => void) | null = null
  let suspendedOnce = false
  const invoke = vi
    .fn()
    .mockImplementation((channel: string, request?: Record<string, unknown>) => {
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
      if (channel === 'canvas:task:cancel-media' && options.suspendFirstCancel && !suspendedOnce) {
        suspendedOnce = true
        return new Promise<unknown>((resolve) => {
          releaseSuspended = () =>
            resolve({
              runtimeTaskId: request?.runtimeTaskId,
              cancelled: true,
              status: 'cancelled',
            })
        })
      }
      if (channel === 'canvas:task:create-media') {
        return Promise.resolve({
          status: 'running',
          runtimeTaskId: `rt-${String(request?.clientTaskId)}`,
          assets: [],
        })
      }
      return Promise.resolve({ status: 'running', assets: [] })
    })
  return { invoke, release: () => releaseSuspended?.() }
}

describe('canvasApi.runOperationNode supersedes the running task', () => {
  beforeEach(() => {
    window.localStorage.clear()
    __resetCanvasHotCache()
    __resetCanvasNodeRunLock()
  })

  it('cancels the previous task at the runtime before creating the replacement', async () => {
    seedRunningOperationNode()
    const { invoke } = createInvoke()
    Object.assign(window, { spark: { invoke } })

    const snapshot = await canvasApi.runOperationNode('project-1', 'image-node', RUN_PARAMS)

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

  it('serializes submissions for the same node so only the last one stays running', async () => {
    seedRunningOperationNode()
    // 第一次取消旧任务的 IPC 悬住：第一次运行停在「已落库、未提交」之间。
    const { invoke, release } = createInvoke({ suspendFirstCancel: true })
    Object.assign(window, { spark: { invoke } })

    const firstRun = canvasApi.runOperationNode('project-1', 'image-node', RUN_PARAMS)
    await flushMicrotasks()
    const secondRun = canvasApi.runOperationNode('project-1', 'image-node', RUN_PARAMS)
    await flushMicrotasks()

    // 第二次运行被同节点提交锁挡在门外：第一次还没提交完成，它不能开始读库。
    expect(
      invoke.mock.calls.filter(([channel]) => channel === 'canvas:task:create-media'),
    ).toHaveLength(0)

    release()
    const [first, second] = await Promise.all([firstRun, secondRun])

    // 第一次运行留下一个新任务；第二次顶替它，旧任务与被顶替的任务都不复存在。
    const firstTask = first.tasks.find((task) => isRunning(task.status))
    expect(firstTask).toBeDefined()
    const runningTasks = second.tasks.filter((task) => isRunning(task.status))
    expect(runningTasks).toHaveLength(1)
    expect(runningTasks[0]?.id).not.toBe(firstTask?.id)
    const node = second.nodes.find((item) => item.id === 'image-node')
    expect(node?.taskId).toBe(runningTasks[0]?.id)

    // 取消按顺序发给：原始旧任务、第一次运行提交的任务（此时它的 runtimeTaskId 已落库）。
    const cancels = invoke.mock.calls
      .filter(([channel]) => channel === 'canvas:task:cancel-media')
      .map(([, request]) => (request as { runtimeTaskId?: string }).runtimeTaskId)
    expect(cancels).toEqual(['rt-old', `rt-${String(firstTask?.id)}`])
  })
})
