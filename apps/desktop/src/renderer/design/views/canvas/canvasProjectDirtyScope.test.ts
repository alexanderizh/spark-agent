// @vitest-environment jsdom

/**
 * 按项目标脏 / 只落库脏项目（2026-12 画布专项 P1-B2）。
 *
 * 历史：`writeDb` 把所有项目都标脏，每次保存都序列化并落库全部项目。现在经核实的高频
 * 单项目路径只标脏当前项目；保存时只落库有未保存改动的项目。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  __resetCanvasHotCache,
  canvasApi,
  isCanvasDirty,
  saveCanvas,
  type CanvasDb,
} from './canvas.api'

const STORAGE_KEY = 'spark-canvas:v1'
const at = '2026-12-07T00:00:00.000Z'

function project(id: string): CanvasDb['projects'][number] {
  return {
    id,
    userId: 0,
    title: id,
    status: 'active',
    rootPath: `/tmp/${id}`,
    settings: {},
    nodeCount: 0,
    assetCount: 0,
    taskCount: 0,
    createdAt: at,
    updatedAt: at,
  }
}

function board(id: string, projectId: string): CanvasDb['boards'][number] {
  return {
    id,
    projectId,
    userId: 0,
    name: id,
    viewport: { x: 0, y: 0, zoom: 1 },
    settings: {},
    createdAt: at,
    updatedAt: at,
  }
}

function node(id: string, projectId: string, boardId: string): CanvasDb['nodes'][number] {
  return {
    id,
    projectId,
    boardId,
    userId: 0,
    type: 'text',
    title: id,
    parentNodeId: null,
    x: 0,
    y: 0,
    width: 200,
    height: 120,
    rotation: 0,
    zIndex: 1,
    locked: false,
    hidden: false,
    data: { text: id },
    createdAt: at,
    updatedAt: at,
  }
}

function seedTwoProjects(): void {
  const db = {
    projects: [project('project-1'), project('project-2')],
    boards: [board('board-1', 'project-1'), board('board-2', 'project-2')],
    assets: [],
    nodes: [node('p1-node', 'project-1', 'board-1'), node('p2-node', 'project-2', 'board-2')],
    edges: [],
    tasks: [],
  } as unknown as CanvasDb
  __resetCanvasHotCache()
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(db))
}

function mockInvoke() {
  return vi.fn().mockImplementation((channel: string) => {
    if (channel === 'canvas:project:ensure-directory') {
      return Promise.resolve({ rootPath: '/tmp/project' })
    }
    return Promise.resolve({ saved: true, updatedAt: at })
  })
}

function savedProjectIds(invoke: ReturnType<typeof vi.fn>): string[] {
  return invoke.mock.calls
    .filter(([channel]) => channel === 'canvas:snapshot:save')
    .map(([, request]) => (request as { projectId: string }).projectId)
}

describe('per-project dirty tracking', () => {
  beforeEach(() => {
    window.localStorage.clear()
    __resetCanvasHotCache()
  })

  it('marks only the edited project dirty for scoped node writes', async () => {
    seedTwoProjects()
    Object.assign(window, { spark: { invoke: mockInvoke() } })

    await canvasApi.updateNodes('project-1', [
      { id: 'p1-node', projectId: 'project-1', x: 120, y: 40, width: 200, height: 120 },
    ])

    expect(isCanvasDirty('project-1')).toBe(true)
    expect(isCanvasDirty('project-2')).toBe(false)
  })

  it('marks only the edited project dirty for scoped deletes and viewport updates', async () => {
    seedTwoProjects()
    Object.assign(window, { spark: { invoke: mockInvoke() } })

    await canvasApi.deleteNodes('project-2', ['p2-node'])
    await canvasApi.updateViewport('project-2', { x: 10, y: 10, zoom: 1.5 }, 'board-2')

    expect(isCanvasDirty('project-2')).toBe(true)
    expect(isCanvasDirty('project-1')).toBe(false)
  })

  it('persists only dirty projects and clears their dirty flag after a successful save', async () => {
    seedTwoProjects()
    const invoke = mockInvoke()
    Object.assign(window, { spark: { invoke } })

    await canvasApi.updateNodes('project-1', [
      { id: 'p1-node', projectId: 'project-1', x: 30, y: 30, width: 200, height: 120 },
    ])
    const ok = await saveCanvas()

    expect(ok).toBe(true)
    expect(savedProjectIds(invoke)).toEqual(['project-1'])
    expect(isCanvasDirty('project-1')).toBe(false)
    expect(isCanvasDirty('project-2')).toBe(false)
  })

  it('falls back to persisting every project when nothing is dirty', async () => {
    seedTwoProjects()
    const invoke = mockInvoke()
    Object.assign(window, { spark: { invoke } })

    expect(await saveCanvas()).toBe(true)
    expect(savedProjectIds(invoke).sort()).toEqual(['project-1', 'project-2'])
  })

  it('keeps a project dirty when its save fails so it is retried later', async () => {
    seedTwoProjects()
    const invoke = vi.fn().mockImplementation((channel: string) => {
      if (channel === 'canvas:project:ensure-directory') {
        return Promise.resolve({ rootPath: '/tmp/project' })
      }
      return Promise.reject(new Error('disk unavailable'))
    })
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      Object.assign(window, { spark: { invoke } })
      await canvasApi.updateNodes('project-1', [
        { id: 'p1-node', projectId: 'project-1', x: 60, y: 60, width: 200, height: 120 },
      ])

      expect(await saveCanvas()).toBe(false)
    } finally {
      error.mockRestore()
    }

    expect(savedProjectIds(invoke)).toEqual(['project-1'])
    expect(isCanvasDirty('project-1')).toBe(true)
    expect(isCanvasDirty('project-2')).toBe(false)
  })
})
