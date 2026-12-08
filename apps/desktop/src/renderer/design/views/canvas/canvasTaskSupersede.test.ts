// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { CanvasEdge, CanvasTask } from './canvas.types'
import {
  findCanvasSupersededTask,
  isCanvasTaskSupersedable,
  registerCanvasTaskWithSupersede,
  requestCanvasTaskRuntimeCancel,
} from './canvasTaskSupersede'

const at = '2026-12-07T00:00:00.000Z'

function task(overrides: Partial<CanvasTask>): CanvasTask {
  return {
    id: 'task-1',
    projectId: 'project-1',
    boardId: 'board-1',
    userId: 0,
    operation: 'text_to_image',
    status: 'running',
    progress: 30,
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

function edge(taskId: string): CanvasEdge {
  return {
    id: `edge-${taskId}`,
    projectId: 'project-1',
    boardId: 'board-1',
    userId: 0,
    sourceNodeId: 'a',
    targetNodeId: 'b',
    type: 'generated',
    taskId,
    metadata: {},
    createdAt: at,
  }
}

describe('requestCanvasTaskRuntimeCancel', () => {
  let invoke: ReturnType<typeof vi.fn>

  beforeEach(() => {
    invoke = vi.fn().mockImplementation(() => Promise.resolve({ success: true }))
    Object.assign(window, { spark: { invoke } })
  })

  it('routes each operation family to its dedicated runtime cancel channel', async () => {
    await requestCanvasTaskRuntimeCancel(
      task({ operation: 'text_to_image', runtimeTaskId: 'rt-media' }),
    )
    await requestCanvasTaskRuntimeCancel(
      task({ operation: 'video_depth_map', requestId: 'rt-depth' }),
    )
    await requestCanvasTaskRuntimeCancel(
      task({ operation: 'extract_audio', runtimeTaskId: 'rt-audio' }),
    )
    await requestCanvasTaskRuntimeCancel(
      task({ operation: 'extract_first_last_frames', runtimeTaskId: 'rt-frames' }),
    )

    expect(invoke.mock.calls).toEqual([
      ['canvas:task:cancel-media', { runtimeTaskId: 'rt-media' }],
      ['canvas:task:cancel-depth-video', { runtimeTaskId: 'rt-depth' }],
      ['canvas:task:cancel-extract-audio', { runtimeTaskId: 'rt-audio' }],
      ['canvas:task:cancel-extract-first-last-frames', { runtimeTaskId: 'rt-frames' }],
    ])
  })

  it('prefers runtimeTaskId over requestId and skips tasks without a runtime identity', async () => {
    await requestCanvasTaskRuntimeCancel(
      task({ runtimeTaskId: 'rt-primary', requestId: 'req-secondary' }),
    )
    await requestCanvasTaskRuntimeCancel(task({ runtimeTaskId: null, requestId: null }))

    expect(invoke).toHaveBeenCalledTimes(1)
    expect(invoke).toHaveBeenCalledWith('canvas:task:cancel-media', { runtimeTaskId: 'rt-primary' })
  })

  it('swallows runtime failures so the caller can continue with local cleanup', async () => {
    invoke.mockImplementation(() => Promise.reject(new Error('runtime gone')))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      await expect(
        requestCanvasTaskRuntimeCancel(task({ runtimeTaskId: 'rt-x' })),
      ).resolves.toBeUndefined()
      // 失败必须留下带命名空间的日志（统一日志格式：[级别] [命名空间] 消息），便于排查。
      expect(warn).toHaveBeenCalledTimes(1)
      const [line, ...rest] = warn.mock.calls[0] ?? []
      expect(String(line)).toContain('[canvas-task-runtime-cancel]')
      expect(String(line)).toContain('cancel runtime task failed')
      expect(rest).toEqual(['rt-x', expect.any(Error)])
    } finally {
      warn.mockRestore()
    }
  })
})

describe('findCanvasSupersededTask', () => {
  it('returns the task bound to the node while it is active and has no output', () => {
    const db = {
      tasks: [task({ id: 'running' }), task({ id: 'pending', status: 'pending' })],
      edges: [],
    }

    expect(findCanvasSupersededTask(db, 'project-1', { taskId: 'running' })?.id).toBe('running')
    expect(findCanvasSupersededTask(db, 'project-1', { taskId: 'pending' })?.id).toBe('pending')
  })

  it('ignores finished tasks, tasks with output, other projects and unbound nodes', () => {
    const db = {
      tasks: [
        task({ id: 'done', status: 'completed' }),
        task({ id: 'failed', status: 'failed' }),
        task({ id: 'cancelled', status: 'cancelled' }),
        task({ id: 'produced', outputNodeIds: ['node-1'] }),
        task({ id: 'foreign', projectId: 'project-2' }),
      ],
      edges: [],
    }

    expect(findCanvasSupersededTask(db, 'project-1', { taskId: 'done' })).toBeNull()
    expect(findCanvasSupersededTask(db, 'project-1', { taskId: 'failed' })).toBeNull()
    expect(findCanvasSupersededTask(db, 'project-1', { taskId: 'cancelled' })).toBeNull()
    expect(findCanvasSupersededTask(db, 'project-1', { taskId: 'produced' })).toBeNull()
    expect(findCanvasSupersededTask(db, 'project-1', { taskId: 'foreign' })).toBeNull()
    expect(findCanvasSupersededTask(db, 'project-1', { taskId: 'missing' })).toBeNull()
    expect(findCanvasSupersededTask(db, 'project-1', { taskId: null })).toBeNull()
    expect(findCanvasSupersededTask(db, 'project-1', null)).toBeNull()
    expect(findCanvasSupersededTask(db, 'project-1', undefined)).toBeNull()
  })
})

describe('registerCanvasTaskWithSupersede', () => {
  it('registers the new task and drops the superseded record and edges in one synchronous step', () => {
    const db = {
      tasks: [task({ id: 'old', runtimeTaskId: 'rt-old' }), task({ id: 'keep' })],
      edges: [edge('old'), edge('keep')],
    }

    registerCanvasTaskWithSupersede(db, task({ id: 'new' }), [edge('new')], db.tasks[0] ?? null)

    expect(db.tasks.map((item) => item.id)).toEqual(['keep', 'new'])
    expect(db.edges.map((item) => item.taskId)).toEqual(['keep', 'new'])
  })

  it('only registers the new task when there is nothing to supersede', () => {
    const db = { tasks: [task({ id: 'keep' })], edges: [edge('keep')] }

    registerCanvasTaskWithSupersede(db, task({ id: 'new' }), [edge('new')], null)

    expect(db.tasks.map((item) => item.id)).toEqual(['keep', 'new'])
    expect(db.edges.map((item) => item.taskId)).toEqual(['keep', 'new'])
  })

  it('exposes the supersedable status rule', () => {
    expect(isCanvasTaskSupersedable({ status: 'pending' })).toBe(true)
    expect(isCanvasTaskSupersedable({ status: 'running' })).toBe(true)
    expect(isCanvasTaskSupersedable({ status: 'completed' })).toBe(false)
    expect(isCanvasTaskSupersedable({ status: 'failed' })).toBe(false)
    expect(isCanvasTaskSupersedable({ status: 'cancelled' })).toBe(false)
  })
})
