// @vitest-environment jsdom

/**
 * 生产状态联动（设计 §9.2）：正文 / 提示词被改动后，已确认的节点回落草稿，
 * 依赖它的下游节点标记过期；非内容字段的更新不触发联动。
 *
 * 历史：过期只在「确认上游」时传播，人工或 Agent 改稿后下游不会过期。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { canvasApi, __resetCanvasHotCache, type CanvasDb } from './canvas.api'
import {
  contentEditProductionStatePatch,
  isCanvasContentDataUpdate,
  planCanvasProductionStateSync,
} from './canvasPipeline'
import type { CanvasEdge, CanvasNode, CanvasNodeData } from './canvas.types'

const STORAGE_KEY = 'spark-canvas:v1'
const at = '2026-12-07T00:00:00.000Z'

function promptDoc(text: string): NonNullable<CanvasNodeData['promptDocument']> {
  return { blocks: [{ id: 'a', text }] } as unknown as NonNullable<CanvasNodeData['promptDocument']>
}

describe('production state helpers', () => {
  it('detects content updates only', () => {
    const prev: CanvasNodeData = { text: '旧正文', prompt: '旧提示词', status: 'pending' }
    expect(isCanvasContentDataUpdate(prev, { text: '新正文' })).toBe(true)
    expect(isCanvasContentDataUpdate(prev, { prompt: '新提示词' })).toBe(true)
    expect(isCanvasContentDataUpdate(prev, { status: 'running', progress: 50 })).toBe(false)
    expect(isCanvasContentDataUpdate(prev, { text: '旧正文' })).toBe(false)
    // 提示词文档按结构比较，键顺序不同但内容相同不算改动。
    expect(
      isCanvasContentDataUpdate(
        { promptDocument: promptDoc('x') },
        { promptDocument: promptDoc('x') },
      ),
    ).toBe(false)
    expect(
      isCanvasContentDataUpdate(
        { promptDocument: promptDoc('x') },
        { promptDocument: promptDoc('y') },
      ),
    ).toBe(true)
  })

  it('drops a confirmed node back to draft on content edits and leaves other states alone', () => {
    expect(contentEditProductionStatePatch({ productionState: 'confirmed' })).toEqual({
      productionState: 'draft',
    })
    expect(contentEditProductionStatePatch({ productionState: 'draft' })).toEqual({})
    expect(contentEditProductionStatePatch({ productionState: 'stale' })).toEqual({})
    expect(contentEditProductionStatePatch(undefined)).toEqual({})
  })

  it('marks reachable downstream nodes stale once and skips hidden ones', () => {
    const nodes: Array<Pick<CanvasNode, 'id' | 'projectId' | 'hidden' | 'data'>> = [
      { id: 'upstream', projectId: 'p', hidden: false, data: { productionState: 'draft' } },
      { id: 'op', projectId: 'p', hidden: false, data: { productionState: 'draft' } },
      {
        id: 'output',
        projectId: 'p',
        hidden: false,
        data: { productionState: 'stale', staleFrom: ['other'] },
      },
      { id: 'hidden-downstream', projectId: 'p', hidden: true, data: {} },
      { id: 'other-project', projectId: 'q', hidden: false, data: {} },
    ]
    const edges = [
      edge('upstream', 'op', 'used_as_input', 'p'),
      edge('op', 'output', 'generated', 'p'),
      edge('op', 'hidden-downstream', 'generated', 'p'),
      edge('upstream', 'other-project', 'references', 'q'),
    ]

    const updates = planCanvasProductionStateSync({ changedNodeId: 'upstream', nodes, edges })

    expect(updates).toEqual([
      { nodeId: 'op', data: { productionState: 'stale', staleFrom: ['upstream'] } },
      {
        nodeId: 'output',
        data: { productionState: 'stale', staleFrom: ['other', 'upstream'] },
      },
    ])

    // 再次同步：应用过补丁后不再重复产出，避免上游每次保存都改写下游。
    const applied: Array<Pick<CanvasNode, 'id' | 'projectId' | 'hidden' | 'data'>> = nodes.map(
      (node) =>
        node.id === 'op'
          ? { ...node, data: { productionState: 'stale', staleFrom: ['upstream'] } }
          : node.id === 'output'
            ? { ...node, data: { productionState: 'stale', staleFrom: ['other', 'upstream'] } }
            : node,
    )
    expect(
      planCanvasProductionStateSync({ changedNodeId: 'upstream', nodes: applied, edges }),
    ).toEqual([])
  })
})

function edge(
  sourceNodeId: string,
  targetNodeId: string,
  type: CanvasEdge['type'],
  projectId: string,
): Pick<CanvasEdge, 'projectId' | 'sourceNodeId' | 'targetNodeId' | 'type'> {
  return { projectId, sourceNodeId, targetNodeId, type }
}

function seedPipeline(): void {
  const db = {
    projects: [
      {
        id: 'project-1',
        userId: 0,
        title: 'Project',
        status: 'active',
        rootPath: '/tmp/project-1',
        settings: {},
        nodeCount: 3,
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
      textNode('screenplay', { text: '第一版剧本', productionState: 'confirmed', confirmedAt: at }),
      textNode('shots-op', { prompt: '生成分镜', productionState: 'draft' }),
      textNode('shots-output', { text: '分镜结果', productionState: 'draft' }),
    ],
    edges: [
      fullEdge('e1', 'screenplay', 'shots-op', 'used_as_input'),
      fullEdge('e2', 'shots-op', 'shots-output', 'generated'),
    ],
    tasks: [],
  } as unknown as CanvasDb
  __resetCanvasHotCache()
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(db))
}

function textNode(id: string, data: CanvasNodeData): CanvasDb['nodes'][number] {
  return {
    id,
    projectId: 'project-1',
    boardId: 'board-1',
    userId: 0,
    type: 'text',
    title: id,
    parentNodeId: null,
    x: 0,
    y: 0,
    width: 300,
    height: 200,
    rotation: 0,
    zIndex: 1,
    locked: false,
    hidden: false,
    data,
    createdAt: at,
    updatedAt: at,
  }
}

function fullEdge(
  id: string,
  sourceNodeId: string,
  targetNodeId: string,
  type: CanvasEdge['type'],
): CanvasEdge {
  return {
    id,
    projectId: 'project-1',
    boardId: 'board-1',
    userId: 0,
    sourceNodeId,
    targetNodeId,
    type,
    metadata: {},
    createdAt: at,
  }
}

describe('canvasApi.updateNodeData production state sync', () => {
  beforeEach(() => {
    window.localStorage.clear()
    __resetCanvasHotCache()
    Object.assign(window, {
      spark: {
        invoke: vi
          .fn()
          .mockImplementation((channel: string) =>
            Promise.resolve(
              channel === 'canvas:project:ensure-directory'
                ? { rootPath: '/tmp/project-1' }
                : channel === 'canvas:snapshot:load'
                  ? { snapshotJson: null }
                  : {},
            ),
          ),
      },
    })
  })

  it('un-confirms the edited node and marks its downstream stale', async () => {
    seedPipeline()

    const snapshot = await canvasApi.updateNodeData('project-1', 'screenplay', {
      text: '第二版剧本',
    })
    const byId = new Map(snapshot.nodes.map((node) => [node.id, node]))

    expect(byId.get('screenplay')?.data).toMatchObject({
      text: '第二版剧本',
      productionState: 'draft',
    })
    expect(byId.get('shots-op')?.data).toMatchObject({
      productionState: 'stale',
      staleFrom: ['screenplay'],
    })
    expect(byId.get('shots-output')?.data).toMatchObject({
      productionState: 'stale',
      staleFrom: ['screenplay'],
    })
  })

  it('does not rewrite downstream nodes on repeated edits or non-content updates', async () => {
    seedPipeline()
    await canvasApi.updateNodeData('project-1', 'screenplay', { text: '第二版剧本' })
    const first = await canvasApi.openSnapshot('project-1')
    const firstOp = first.nodes.find((node) => node.id === 'shots-op')

    // 再次改稿：下游已经过期且来源未变，不应被反复改写。
    await canvasApi.updateNodeData('project-1', 'screenplay', { text: '第三版剧本' })
    // 非内容字段（状态 / 进度）的更新不触发联动。
    await canvasApi.updateNodeData('project-1', 'screenplay', {
      status: 'completed',
      progress: 100,
    })
    const second = await canvasApi.openSnapshot('project-1')

    const secondOp = second.nodes.find((node) => node.id === 'shots-op')
    expect(secondOp?.data.staleFrom).toEqual(['screenplay'])
    expect(secondOp?.updatedAt).toBe(firstOp?.updatedAt)
  })

  it('leaves the whole chain untouched when the content is unchanged', async () => {
    seedPipeline()
    const before = await canvasApi.openSnapshot('project-1')

    const after = await canvasApi.updateNodeData('project-1', 'screenplay', { text: '第一版剧本' })

    expect(after.nodes.find((node) => node.id === 'screenplay')?.data.productionState).toBe(
      'confirmed',
    )
    expect(after.nodes.find((node) => node.id === 'shots-op')?.data.productionState).toBe(
      before.nodes.find((node) => node.id === 'shots-op')?.data.productionState,
    )
  })
})
