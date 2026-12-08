// @vitest-environment jsdom

/**
 * 连线规则（画布专项 P2-6）：类型不兼容硬拒绝 + 环路防护。
 *
 * 历史现状：只查自连 / 隐藏 / 重复，把图片节点连到「需要文本输入」的操作节点也能连上，
 * 直到运行前校验才报错。
 */
import { describe, expect, it } from 'vitest'

import type { CanvasEdge, CanvasNode } from './canvas.types'
import {
  CanvasConnectionError,
  canvasNodeInputTypes,
  canvasNodeOutputTypes,
  rejectCanvasNodeConnection,
  validateCanvasConnection,
  wouldCreateCanvasCycle,
} from './canvasConnectionRules'

const at = '2026-12-08T00:00:00.000Z'

function node(overrides: Partial<CanvasNode>): CanvasNode {
  return {
    id: 'node',
    projectId: 'p1',
    boardId: 'b1',
    userId: 0,
    type: 'text',
    title: '节点',
    parentNodeId: null,
    x: 0,
    y: 0,
    width: 200,
    height: 120,
    rotation: 0,
    zIndex: 1,
    locked: false,
    hidden: false,
    data: {},
    createdAt: at,
    updatedAt: at,
    ...overrides,
  } as CanvasNode
}

const text = (id: string) => node({ id, type: 'text', title: '文本' })
const image = (id: string) => node({ id, type: 'image', title: '图片' })
const prompt = (id: string) => node({ id, type: 'prompt', title: '提示词' })
const video = (id: string) => node({ id, type: 'video', title: '视频' })
const textGenerate = node({
  id: 'tg',
  type: 'text_generate',
  title: '文本生成',
  data: { operation: 'text_generate' },
})
const textToImage = node({
  id: 't2i',
  type: 'text_to_image',
  title: '文生图',
  data: { operation: 'text_to_image' },
})
const workbench = node({
  id: 'wb',
  type: 'task',
  title: '视频工作台',
  data: { subtype: 'video_workbench' },
})
const group = node({ id: 'g', type: 'group', title: '组' })

const edge = (
  sourceNodeId: string,
  targetNodeId: string,
  type: CanvasEdge['type'] = 'used_as_input',
) => ({
  sourceNodeId,
  targetNodeId,
  type,
})

describe('content types', () => {
  it('derives output types from the node kind or its operation capability', () => {
    expect(canvasNodeOutputTypes(image('i'))).toEqual(['image'])
    expect(canvasNodeOutputTypes(prompt('p'))).toEqual(['text', 'prompt'])
    expect(canvasNodeOutputTypes(textGenerate)).toEqual(['text'])
    expect(canvasNodeOutputTypes(textToImage)).toEqual(['image'])
    expect(canvasNodeOutputTypes(group)).toBeNull()
  })

  it('derives input types for operation nodes and the video workbench only', () => {
    expect(canvasNodeInputTypes(textGenerate)).toEqual(['text', 'prompt'])
    expect(canvasNodeInputTypes(workbench)).toEqual(['video', 'image', 'audio'])
    expect(canvasNodeInputTypes(text('t'))).toBeNull()
  })
})

describe('validateCanvasConnection', () => {
  const usedAsInput = 'used_as_input' as const

  it('rejects a source whose content the target operation cannot consume', () => {
    const verdict = validateCanvasConnection({
      source: image('i'),
      target: textGenerate,
      edgeType: usedAsInput,
      edges: [],
    })

    expect(verdict).toEqual({
      ok: false,
      code: 'type_mismatch',
      expected: ['text', 'prompt'],
      actual: ['image'],
    })
  })

  it('accepts compatible content, groups, and anything the catalog cannot describe', () => {
    const ok = (source: CanvasNode, target: CanvasNode) =>
      validateCanvasConnection({ source, target, edgeType: usedAsInput, edges: [] }).ok

    expect(ok(text('t'), textGenerate)).toBe(true)
    expect(ok(prompt('p'), textGenerate)).toBe(true)
    expect(ok(image('i'), textToImage)).toBe(true)
    expect(ok(video('v'), workbench)).toBe(true)
    expect(ok(group, textGenerate)).toBe(true)
    expect(ok(text('t'), node({ id: 'plain', type: 'text' }))).toBe(true)
  })

  it('does not constrain plain cards that are not operation nodes', () => {
    // 普通提示词 / 图片卡片没有输入类型约束：连进去只是引用
    expect(
      validateCanvasConnection({
        source: image('i'),
        target: prompt('p'),
        edgeType: usedAsInput,
        edges: [],
      }).ok,
    ).toBe(true)
  })

  it('does not type-check reference edges', () => {
    expect(
      validateCanvasConnection({
        source: image('i'),
        target: textGenerate,
        edgeType: 'references',
        edges: [],
      }).ok,
    ).toBe(true)
  })
})

describe('cycle protection', () => {
  it('detects a cycle along used_as_input edges and ignores reference edges', () => {
    const edges = [edge('a', 'b'), edge('b', 'c')]

    expect(wouldCreateCanvasCycle(edges, 'c', 'a')).toBe(true)
    expect(wouldCreateCanvasCycle(edges, 'a', 'c')).toBe(false)
    expect(
      wouldCreateCanvasCycle(
        [edge('a', 'b', 'references'), edge('b', 'c', 'references')],
        'c',
        'a',
      ),
    ).toBe(false)
  })

  it('rejects a connection that would close a loop', () => {
    const verdict = validateCanvasConnection({
      source: text('c'),
      target: textGenerate,
      edgeType: 'used_as_input',
      edges: [edge('tg', 'x'), edge('x', 'c')],
    })

    expect(verdict).toEqual({ ok: false, code: 'cycle', expected: [], actual: [] })
  })
})

describe('rejectCanvasNodeConnection', () => {
  it('returns null for an allowed pair and a readable error otherwise', () => {
    expect(rejectCanvasNodeConnection(text('t'), textGenerate, [])).toBeNull()

    const rejected = rejectCanvasNodeConnection(image('i'), textGenerate, [])
    expect(rejected).toBeInstanceOf(CanvasConnectionError)
    if (!(rejected instanceof CanvasConnectionError)) return
    expect(rejected.code).toBe('type_mismatch')
    expect(rejected.message.length).toBeGreaterThan(0)
  })
})
