// @vitest-environment jsdom

/**
 * 手动连线的画板归属回归测试。
 *
 * 历史：`connectNodes` 取「项目首个画板」作为边的 boardId；多画板的历史数据里，
 * 非首画板上的两个节点连线后，边被记到首画板，在按画板过滤的视图里静默消失。
 * 修复后以源节点所在画板为准。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { canvasApi, __resetCanvasHotCache, type CanvasDb } from './canvas.api'

const STORAGE_KEY = 'spark-canvas:v1'
const at = '2026-12-07T00:00:00.000Z'

function seedTwoBoardDb(sourceBoardId: string, targetBoardId: string): void {
  const db: CanvasDb = {
    projects: [
      {
        id: 'project-1',
        userId: 0,
        title: 'Project',
        status: 'active',
        rootPath: '/tmp/project-1',
        settings: {},
        nodeCount: 2,
        assetCount: 0,
        taskCount: 0,
        createdAt: at,
        updatedAt: at,
      },
    ],
    boards: ['board-1', 'board-2'].map((id) => ({
      id,
      projectId: 'project-1',
      userId: 0,
      name: id,
      viewport: { x: 0, y: 0, zoom: 1 },
      settings: {},
      createdAt: at,
      updatedAt: at,
    })),
    assets: [],
    nodes: [
      { id: 'source', boardId: sourceBoardId },
      { id: 'target', boardId: targetBoardId },
    ].map((item, index) => ({
      id: item.id,
      projectId: 'project-1',
      boardId: item.boardId,
      userId: 0,
      type: 'image',
      title: item.id,
      parentNodeId: null,
      x: index * 400,
      y: 0,
      width: 320,
      height: 200,
      rotation: 0,
      zIndex: 1,
      locked: false,
      hidden: false,
      data: { url: `safe-file:///${item.id}.png` },
      createdAt: at,
      updatedAt: at,
    })),
    edges: [],
    tasks: [],
  } as CanvasDb
  __resetCanvasHotCache()
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(db))
}

/**
 * 热存储落盘是防抖的，测试里直接按画板打开快照读取边（快照只包含该画板的边，
 * 所以「边出现在哪个画板的快照里」本身就是画板归属的证明）。
 */
async function readEdgesForBoard(boardId: string): Promise<Array<{ boardId: string }>> {
  const snapshot = await canvasApi.openSnapshot('project-1', boardId)
  return snapshot.edges.map((edge) => ({ boardId: edge.boardId }))
}

describe('canvasApi.connectNodes board scope', () => {
  beforeEach(() => {
    window.localStorage.clear()
    __resetCanvasHotCache()
    Object.assign(window, {
      spark: {
        invoke: vi.fn().mockImplementation(() => Promise.resolve({ rootPath: '/tmp/project-1' })),
      },
    })
  })

  it('records the edge on the source node board instead of the first project board', async () => {
    seedTwoBoardDb('board-2', 'board-2')

    await canvasApi.connectNodes('project-1', { sourceNodeId: 'source', targetNodeId: 'target' })

    const edges = await readEdgesForBoard('board-2')
    expect(edges).toEqual([{ boardId: 'board-2' }])
    // 旧实现会把边记到项目首个画板；修复后首画板快照里不应再出现这条边。
    expect(await readEdgesForBoard('board-1')).toEqual([])
  })

  it('keeps the first board when both nodes live there', async () => {
    seedTwoBoardDb('board-1', 'board-1')

    await canvasApi.connectNodes('project-1', { sourceNodeId: 'source', targetNodeId: 'target' })

    expect((await readEdgesForBoard('board-1'))[0]?.boardId).toBe('board-1')
  })
})
