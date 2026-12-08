import type { Node } from '@xyflow/react'
import { describe, expect, it } from 'vitest'
import type { CanvasFlowNodeData } from './CanvasNode'
import {
  canvasFlowNodeDataEqual,
  flowNodeContentEqual,
  mergeFlowNodes,
  showsCanvasSingleSelectionChrome,
} from './canvasStageNodeSync'
import type { CanvasNode } from './canvas.types'

function createCanvasNode(updatedAt: string, id = 'node-1'): CanvasNode {
  return {
    id,
    projectId: 'project-1',
    boardId: 'board-1',
    userId: 1,
    type: 'text',
    title: 'Node',
    x: 10,
    y: 20,
    width: 180,
    height: 120,
    rotation: 0,
    zIndex: 1,
    locked: false,
    hidden: false,
    data: { text: 'hello' },
    createdAt: '2026-07-18T00:00:00.000Z',
    updatedAt,
  }
}

function createFlowNode(
  canvasNode: CanvasNode,
  overrides: Partial<Node<CanvasFlowNodeData>> = {},
): Node<CanvasFlowNodeData> {
  return {
    id: canvasNode.id,
    type: 'sparkCanvasNode',
    position: { x: canvasNode.x, y: canvasNode.y },
    width: canvasNode.width,
    height: canvasNode.height,
    selected: false,
    data: {
      canvasNode,
      actions: {} as CanvasFlowNodeData['actions'],
    },
    ...overrides,
  }
}

/** 同一个画布节点，仅选中态 / 选中数量不同的 flow node。 */
function withSelection(
  base: Node<CanvasFlowNodeData>,
  selected: boolean,
  selectedNodeCount: number,
): Node<CanvasFlowNodeData> {
  return { ...base, selected, data: { ...base.data, selectedNodeCount } }
}

describe('mergeFlowNodes', () => {
  it('preserves measured dimensions across snapshot content refreshes', () => {
    const previous = createFlowNode(createCanvasNode('2026-07-18T00:00:00.000Z'), {
      measured: { width: 180, height: 120 },
    })
    const refreshed = createFlowNode(createCanvasNode('2026-07-18T00:00:01.000Z'))

    const merged = mergeFlowNodes([previous], [refreshed])

    expect(merged[0]?.measured).toEqual({ width: 180, height: 120 })
  })

  it('drops stale measurements when the rendered size changes', () => {
    const previous = createFlowNode(createCanvasNode('2026-07-18T00:00:00.000Z'), {
      measured: { width: 180, height: 120 },
    })
    const refreshed = createFlowNode(createCanvasNode('2026-07-18T00:00:01.000Z'), {
      width: 240,
    })

    const merged = mergeFlowNodes([previous], [refreshed])

    expect(merged[0]?.measured).toBeUndefined()
  })
})

describe('selection does not re-render unaffected nodes', () => {
  const at = '2026-07-18T00:00:00.000Z'
  const nodeA = createFlowNode(createCanvasNode(at, 'node-a'))
  const nodeB = createFlowNode(createCanvasNode(at, 'node-b'))
  const nodeC = createFlowNode(createCanvasNode(at, 'node-c'))

  it('only the node whose single-selection chrome toggles is considered changed', () => {
    // 之前：node-a 单选；之后：node-b 单选。只有 a、b 变化，c 与选中数量无关。
    const before = [
      withSelection(nodeA, true, 1),
      withSelection(nodeB, false, 1),
      withSelection(nodeC, false, 1),
    ]
    const after = [
      withSelection(nodeA, false, 1),
      withSelection(nodeB, true, 1),
      withSelection(nodeC, false, 1),
    ]

    const merged = mergeFlowNodes(before, after)

    expect(merged).not.toBe(before)
    expect(merged[0]).toBe(after[0])
    expect(merged[1]).toBe(after[1])
    // 未受影响的节点保留原对象引用，React Flow 不会重新渲染它。
    expect(merged[2]).toBe(before[2])
  })

  it('keeps every node identity when only the selection count changes within multi-select', () => {
    // 三个都没被选中，选中数量从 2 变 3：没有任何节点需要重渲染。
    const before = [nodeA, nodeB, nodeC].map((node) => withSelection(node, false, 2))
    const after = [nodeA, nodeB, nodeC].map((node) => withSelection(node, false, 3))

    expect(mergeFlowNodes(before, after)).toBe(before)
  })

  it('still updates selected nodes when the count crosses the single/multi boundary', () => {
    const before = withSelection(nodeA, true, 1)
    const after = withSelection(nodeA, true, 2)

    expect(flowNodeContentEqual(before, after)).toBe(false)
    // 同为多选（2 → 3）时选中节点也无需重渲染。
    expect(flowNodeContentEqual(withSelection(nodeA, true, 2), withSelection(nodeA, true, 3))).toBe(
      true,
    )
  })

  it('exposes the single-selection chrome rule used by the node component', () => {
    expect(showsCanvasSingleSelectionChrome(true, { selectedNodeCount: 1 })).toBe(true)
    expect(showsCanvasSingleSelectionChrome(true, { selectedNodeCount: 2 })).toBe(false)
    expect(showsCanvasSingleSelectionChrome(false, { selectedNodeCount: 1 })).toBe(false)
    expect(showsCanvasSingleSelectionChrome(undefined, { selectedNodeCount: 1 })).toBe(false)
    expect(showsCanvasSingleSelectionChrome(true, {})).toBe(true)
  })

  it('ignores the raw selection count in the data-only comparator', () => {
    const actions = {} as CanvasFlowNodeData['actions']
    const prev: CanvasFlowNodeData = {
      canvasNode: createCanvasNode(at),
      actions,
      selectedNodeCount: 1,
    }
    const next: CanvasFlowNodeData = { ...prev, selectedNodeCount: 5 }

    // 调用方（canvasNodePropsEqual）负责结合 selected 做组合判定。
    expect(canvasFlowNodeDataEqual(prev, next)).toBe(true)
  })
})
