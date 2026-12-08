import type { CanvasEdge, CanvasNode, CanvasNodeType, CanvasOperationType } from './canvas.types'
import { getCanvasCapability, isOperationNode } from './canvas.capabilities'
import { inferCanvasConnectionType } from './canvasConnectionSemantics'
import { translate } from '../../i18n'

/**
 * 连线规则（画布专项 P2-6）：类型不兼容硬拒绝 + 环路防护。
 *
 * 历史现状：connectNodes 与 resolveCardDropConnection 各写一份规则，且都只查自连 /
 * 隐藏 / 重复；把文本节点连到「需要图片输入」的操作节点也能连上，直到运行前校验才报错。
 * Agent 的 canvas_connect_nodes 与 UI 走同一个 connectNodes，所以这里一处收口即可。
 *
 * 边的类型（节点级，没有类型端口）：
 * - used_as_input：target 是操作节点 / 工作台，source 的内容类型须属于它的输入类型
 * - references：纯引用，不校验类型
 * 组节点放行（成员在运行时再过滤）；能力目录里查不到的操作不校验。
 */

export type CanvasConnectionRejectionCode = 'type_mismatch' | 'cycle'

export type CanvasConnectionVerdict =
  | { ok: true }
  | {
      ok: false
      code: CanvasConnectionRejectionCode
      /** 目标接受的输入类型（type_mismatch 时有） */
      expected: string[]
      /** 源节点实际输出的内容类型（type_mismatch 时有） */
      actual: string[]
    }

export class CanvasConnectionError extends Error {
  readonly code: CanvasConnectionRejectionCode
  readonly expected: string[]
  readonly actual: string[]

  constructor(code: CanvasConnectionRejectionCode, expected: string[] = [], actual: string[] = []) {
    super(code)
    this.name = 'CanvasConnectionError'
    this.code = code
    this.expected = expected
    this.actual = actual
  }
}

const CONTENT_NODE_TYPES: Partial<Record<CanvasNodeType, readonly string[]>> = {
  image: ['image'],
  video: ['video'],
  audio: ['audio'],
  text: ['text'],
  prompt: ['text', 'prompt'],
}

/** 视频工作台接受的主轨素材类型。 */
const VIDEO_WORKBENCH_INPUT_TYPES: readonly string[] = ['video', 'image', 'audio']

function effectiveOperation(node: CanvasNode): CanvasOperationType | null {
  if (isOperationNode(node) || node.data.subtype === 'video_workbench') {
    return (node.data.operation ?? node.type) as CanvasOperationType
  }
  return null
}

/** 节点作为连线 source 时输出的内容类型；无法判定时返回 null（不校验）。 */
export function canvasNodeOutputTypes(node: CanvasNode): string[] | null {
  if (node.type === 'group') return null
  const declared = CONTENT_NODE_TYPES[node.type]
  if (declared) return [...declared]
  const operation = effectiveOperation(node)
  if (!operation) return null
  const capability = getCanvasCapability(operation)
  return capability ? [...capability.outputTypes] : null
}

/** 操作节点 / 工作台作为连线 target 时接受的输入类型；无法判定时返回 null（不校验）。 */
export function canvasNodeInputTypes(node: CanvasNode): string[] | null {
  if (node.data.subtype === 'video_workbench') return [...VIDEO_WORKBENCH_INPUT_TYPES]
  const operation = effectiveOperation(node)
  if (!operation) return null
  const capability = getCanvasCapability(operation)
  return capability ? [...capability.inputTypes] : null
}

/** 提示词是文本的一种：目标要 prompt 时，文本节点也可以接。 */
function accepts(expected: readonly string[], actual: readonly string[]): boolean {
  const wanted = new Set(expected)
  if (wanted.has('prompt')) wanted.add('text')
  return actual.some((type) => wanted.has(type))
}

/**
 * 新边 source → target 表示「target 依赖 source」。成环的条件是 target 的数据已经能沿
 * 依赖边流到 source（target ⇒ … ⇒ source），再把 source 接到 target 上就闭环了——
 * 所以从 target 出发沿出边向下游遍历，能走到 source 即成环。
 * 只看 used_as_input（references 边存量数据可能互引，纳入会误拒）。
 */
export function wouldCreateCanvasCycle(
  edges: ReadonlyArray<Pick<CanvasEdge, 'sourceNodeId' | 'targetNodeId' | 'type'>>,
  sourceId: string,
  targetId: string,
): boolean {
  const downstream = new Map<string, string[]>()
  for (const edge of edges) {
    if (edge.type !== 'used_as_input') continue
    const list = downstream.get(edge.sourceNodeId) ?? []
    list.push(edge.targetNodeId)
    downstream.set(edge.sourceNodeId, list)
  }
  const visited = new Set<string>()
  const queue = [targetId]
  while (queue.length > 0) {
    const current = queue.pop()
    if (current === undefined || visited.has(current)) continue
    if (current === sourceId) return true
    visited.add(current)
    for (const next of downstream.get(current) ?? []) queue.push(next)
  }
  return false
}

export function validateCanvasConnection(input: {
  source: CanvasNode
  target: CanvasNode
  edgeType: CanvasEdge['type']
  edges: ReadonlyArray<Pick<CanvasEdge, 'sourceNodeId' | 'targetNodeId' | 'type'>>
}): CanvasConnectionVerdict {
  if (input.edgeType !== 'used_as_input') return { ok: true }
  if (input.source.type === 'group') return { ok: true }
  if (wouldCreateCanvasCycle(input.edges, input.source.id, input.target.id)) {
    return { ok: false, code: 'cycle', expected: [], actual: [] }
  }
  const expected = canvasNodeInputTypes(input.target)
  const actual = canvasNodeOutputTypes(input.source)
  if (!expected || !actual) return { ok: true }
  if (accepts(expected, actual)) return { ok: true }
  return { ok: false, code: 'type_mismatch', expected, actual }
}

export function canvasConnectionError(
  verdict: Extract<CanvasConnectionVerdict, { ok: false }>,
): CanvasConnectionError {
  return new CanvasConnectionError(verdict.code, verdict.expected, verdict.actual)
}

const TYPE_LABEL_KEYS = {
  image: 'canvasInteraction.type.image',
  video: 'canvasInteraction.type.video',
  audio: 'canvasInteraction.type.audio',
  text: 'canvasInteraction.type.text',
  prompt: 'canvasInteraction.type.prompt',
} as const

function labelTypes(types: readonly string[]): string {
  return types
    .map((type) =>
      type in TYPE_LABEL_KEYS
        ? translate(TYPE_LABEL_KEYS[type as keyof typeof TYPE_LABEL_KEYS])
        : type,
    )
    .join(' / ')
}

type ConnectionEndpoint = Pick<CanvasNode, 'type'> & { title?: string | null }

function describeCanvasConnectionRejection(
  error: CanvasConnectionError,
  source: ConnectionEndpoint,
  target: ConnectionEndpoint,
): string {
  if (error.code === 'cycle') return translate('canvasInteraction.connect.cycle')
  return translate('canvasInteraction.connect.typeMismatch', {
    target: target.title || target.type,
    expected: labelTypes(error.expected),
    source: source.title || source.type,
    actual: labelTypes(error.actual),
  })
}

/**
 * 不通过时返回带「给用户看的原因」的错误（UI 提示与 Agent 报错共用）；通过时返回 null。
 */
export function rejectCanvasConnection(
  verdict: CanvasConnectionVerdict,
  source: ConnectionEndpoint,
  target: ConnectionEndpoint,
): CanvasConnectionError | null {
  if (verdict.ok) return null
  const error = canvasConnectionError(verdict)
  error.message = describeCanvasConnectionRejection(error, source, target)
  return error
}

/** 按节点对判断能否连线（边类型自动推断）；不通过时返回带原因的错误。 */
export function rejectCanvasNodeConnection(
  source: CanvasNode,
  target: CanvasNode,
  edges: ReadonlyArray<Pick<CanvasEdge, 'sourceNodeId' | 'targetNodeId' | 'type'>>,
): CanvasConnectionError | null {
  return rejectCanvasConnection(
    validateCanvasConnection({
      source,
      target,
      edgeType: inferCanvasConnectionType(source, target),
      edges,
    }),
    source,
    target,
  )
}
