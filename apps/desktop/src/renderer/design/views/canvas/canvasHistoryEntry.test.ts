// @vitest-environment jsdom

/**
 * 撤销栈瘦身（画布专项第三批 A7）：签名只描述用户编辑过的内容；条目按画板克隆并受字节预算约束；
 * 撤销恢复不把旧视口写回去。
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { canvasApi, __resetCanvasHotCache, type CanvasDb } from './canvas.api'
import { boardHistorySignature } from './canvasHistorySignature'
import {
  CANVAS_HISTORY_BYTE_BUDGET,
  cloneCanvasBoardSnapshot,
  createCanvasHistoryEntry,
  trimCanvasHistoryToBudget,
} from './canvasHistoryEntry'
import type { CanvasNode, CanvasSnapshot, CanvasTask } from './canvas.types'

const STORAGE_KEY = 'spark-canvas:v1'
const at = '2026-12-07T00:00:00.000Z'
const later = '2026-12-08T00:00:00.000Z'

function node(overrides: Partial<CanvasNode> = {}): CanvasNode {
  return {
    id: 'n1',
    projectId: 'p1',
    boardId: 'b1',
    userId: 0,
    type: 'text',
    title: '标题',
    parentNodeId: null,
    x: 0,
    y: 0,
    width: 200,
    height: 120,
    rotation: 0,
    zIndex: 1,
    locked: false,
    hidden: false,
    taskId: 't1',
    assetId: null,
    data: { text: 'hello', status: 'running', progress: 10 },
    createdAt: at,
    updatedAt: at,
    ...overrides,
  } as CanvasNode
}

function task(overrides: Partial<CanvasTask> = {}): CanvasTask {
  return {
    id: 't1',
    projectId: 'p1',
    boardId: 'b1',
    userId: 0,
    operation: 'text_generate',
    status: 'running',
    progress: 10,
    title: 'task',
    operationNodeId: 'n1',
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

function makeSnapshot(overrides: Partial<CanvasSnapshot> = {}): CanvasSnapshot {
  const board = {
    id: 'b1',
    projectId: 'p1',
    userId: 0,
    name: 'Board',
    viewport: { x: 0, y: 0, zoom: 1 },
    settings: {},
    createdAt: at,
    updatedAt: at,
  }
  return {
    project: { id: 'p1', updatedAt: at },
    board,
    boards: [board],
    activeBoardId: 'b1',
    nodes: [node()],
    edges: [],
    tasks: [task()],
    assets: [
      {
        id: 'a1',
        projectId: 'p1',
        userId: 0,
        type: 'text',
        source: 'local',
        title: 'A',
        url: '',
        contentText: 'asset text',
        metadata: { lastUsedAt: at, usageCount: 1, kind: 'script' },
        createdAt: at,
        updatedAt: at,
      },
    ],
    ...overrides,
  } as unknown as CanvasSnapshot
}

/** 把一个快照里的节点 / 任务 / 资产 / 画板替换成「只是时间戳与运行态变了」的样子。 */
function withVolatileChanges(base: CanvasSnapshot): CanvasSnapshot {
  return makeSnapshot({
    nodes: [
      node({
        updatedAt: later,
        data: {
          text: 'hello',
          status: 'completed',
          progress: 100,
          message: 'done',
          mediaWidth: 1920,
          mediaHeight: 1080,
          audioWaveformPeaks: [0.1, 0.5],
          thumbnailUrl: 'safe-file://thumb.png',
        },
      }),
    ],
    tasks: [
      task({
        status: 'completed',
        progress: 100,
        updatedAt: later,
        runtimeTaskId: 'rt-1',
        requestId: 'rt-1',
        errorMsg: 'stale diagnostic',
      }),
    ],
    assets: base.assets.map((asset) => ({
      ...asset,
      updatedAt: later,
      metadata: { ...(asset.metadata as Record<string, unknown>), lastUsedAt: later, usageCount: 9 },
    })),
  })
}

describe('boardHistorySignature', () => {
  it('ignores task runtime state, media mount write-backs, asset metering and timestamps', () => {
    const base = makeSnapshot()
    expect(boardHistorySignature(withVolatileChanges(base))).toBe(boardHistorySignature(base))
  })

  it('ignores viewport changes and board timestamps but not the board name or settings', () => {
    const base = makeSnapshot()
    const moved = makeSnapshot({
      board: { ...base.board, viewport: { x: 500, y: -300, zoom: 0.25 }, updatedAt: later },
    })
    expect(boardHistorySignature(moved)).toBe(boardHistorySignature(base))
    expect(
      boardHistorySignature(makeSnapshot({ board: { ...base.board, name: '改名' } })),
    ).not.toBe(boardHistorySignature(base))
    expect(
      boardHistorySignature(
        makeSnapshot({ board: { ...base.board, settings: { snap: true } } }),
      ),
    ).not.toBe(boardHistorySignature(base))
  })

  it.each([
    ['节点移动', (base: CanvasSnapshot) => ({ nodes: [node({ x: 42 })] })],
    ['节点标题', (base: CanvasSnapshot) => ({ nodes: [node({ title: '新标题' })] })],
    ['节点正文', (base: CanvasSnapshot) => ({ nodes: [node({ data: { text: 'edited' } })] })],
    ['新增节点', (base: CanvasSnapshot) => ({ nodes: [node(), node({ id: 'n2', x: 300 })] })],
    ['删除节点', (base: CanvasSnapshot) => ({ nodes: [] })],
    ['任务产出', (base: CanvasSnapshot) => ({ tasks: [task({ outputNodeIds: ['n9'] })] })],
    ['资产内容', (base: CanvasSnapshot) => ({ assets: base.assets.map((a) => ({ ...a, contentText: 'x' })) })],
    ['资产非计量元数据', (base: CanvasSnapshot) => ({ assets: base.assets.map((a) => ({ ...a, metadata: { kind: 'shot' } })) })],
  ])('changes when the user edits: %s', (_label, patch) => {
    const base = makeSnapshot()
    expect(boardHistorySignature(makeSnapshot(patch(base)))).not.toBe(
      boardHistorySignature(base),
    )
  })
})

describe('canvas history entries', () => {
  it('clones only the active board but keeps every asset, independent of the source', () => {
    const source = makeSnapshot({
      nodes: [node(), node({ id: 'n2', boardId: 'b2' })],
      tasks: [task(), task({ id: 't2', boardId: 'b2' })],
    })

    const cloned = cloneCanvasBoardSnapshot(source)

    expect(cloned.nodes.map((item) => item.id)).toEqual(['n1'])
    expect(cloned.tasks.map((item) => item.id)).toEqual(['t1'])
    expect(cloned.assets).toHaveLength(source.assets.length)
    expect(cloned.boards?.map((board) => board.id)).toEqual(['b1'])

    source.nodes[0]!.x = 999
    if (source.assets[0]) source.assets[0].contentText = 'mutated'
    expect(cloned.nodes[0]?.x).toBe(0)
    expect(cloned.assets[0]?.contentText).toBe('asset text')
  })

  it('estimates its byte size from the signature instead of serializing twice', () => {
    const source = makeSnapshot()
    const entry = createCanvasHistoryEntry(source)

    expect(entry.signature).toBe(boardHistorySignature(source))
    expect(entry.bytes).toBe(entry.signature.length * 2)
    expect(entry.bytes).toBeGreaterThan(0)
  })

  it('drops the oldest entries once the stack exceeds its byte budget', () => {
    const entries = [{ id: 'a', bytes: 100 }, { id: 'b', bytes: 100 }, { id: 'c', bytes: 100 }]

    expect(trimCanvasHistoryToBudget(entries, 250).map((entry) => entry.id)).toEqual(['b', 'c'])
    expect(trimCanvasHistoryToBudget(entries, 300).map((entry) => entry.id)).toEqual(['a', 'b', 'c'])
    // 预算再小也保留最新一条，撤销不会凭空失效
    expect(trimCanvasHistoryToBudget([{ id: 'only', bytes: 4096 }], 1).map((e) => e.id)).toEqual([
      'only',
    ])
    expect(CANVAS_HISTORY_BYTE_BUDGET).toBe(256 * 1024 * 1024)
  })
})

describe('canvasApi.restoreBoardSnapshot', () => {
  beforeEach(() => {
    window.localStorage.clear()
    __resetCanvasHotCache()
  })

  it('rolls content back without writing the snapshot viewport back', async () => {
    const db = {
      projects: [
        {
          id: 'p1',
          userId: 0,
          title: 'Project',
          status: 'active',
          rootPath: '/tmp/p1',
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
          id: 'b1',
          projectId: 'p1',
          userId: 0,
          name: 'Board',
          viewport: { x: 12, y: 34, zoom: 1.5 },
          settings: {},
          createdAt: at,
          updatedAt: at,
        },
      ],
      assets: [],
      nodes: [node()],
      edges: [],
      tasks: [],
    } as unknown as CanvasDb
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(db))

    const current = await canvasApi.openSnapshot('p1')
    expect(current.nodes).toHaveLength(1)
    const oldViewport = { x: 999, y: 999, zoom: 0.2 }
    const restored = await canvasApi.restoreBoardSnapshot('p1', {
      ...cloneCanvasBoardSnapshot(current),
      board: { ...current.board, viewport: oldViewport },
      boards: [{ ...current.board, viewport: oldViewport }],
      nodes: [],
    })

    expect(restored.nodes).toHaveLength(0)
    expect(restored.board.viewport).toEqual({ x: 12, y: 34, zoom: 1.5 })
  })
})
