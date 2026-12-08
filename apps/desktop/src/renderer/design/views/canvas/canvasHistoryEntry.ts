import type { CanvasSnapshot } from './canvas.types'
import { boardHistorySignature } from './canvasHistorySignature'

/**
 * 撤销栈条目。
 *
 * 历史实现每入栈一条就 `structuredClone` 整个项目（所有画板的节点 / 连线 / 任务 + 全部资产），
 * 上限只按条数（50）不按体积：2000 节点的画布 50 条可达数百 MB。这里改为：
 * - 只克隆撤销恢复真正会用到的部分（当前画板的节点 / 连线 / 任务、画板记录、资产）；
 * - 用签名的长度估字节，栈超过预算时从最旧的一条开始丢弃。
 */
export type CanvasHistoryEntry = {
  snapshot: CanvasSnapshot
  signature: string
  /** 估算占用（字节） */
  bytes: number
}

/** 撤销栈的内存预算；超出后从最旧的条目开始丢弃。 */
export const CANVAS_HISTORY_BYTE_BUDGET = 256 * 1024 * 1024

/**
 * `restoreBoardSnapshot` 需要的部分：画板记录、节点 / 连线 / 任务与资产是必需的，
 * `activeBoardId` / `boards` 可选（缺省时取 `board`）。快照的其余字段（project / uiState）
 * 撤销恢复不读取，可以带、也可以不带。
 */
export type CanvasBoardRestoreSnapshot = Partial<CanvasSnapshot> &
  Pick<CanvasSnapshot, 'board' | 'nodes' | 'edges' | 'tasks' | 'assets'>

/** 由签名长度估字节：JS 字符串按 UTF-16 计，每字符 2 字节。 */
export function estimateCanvasHistoryBytes(signature: string): number {
  return signature.length * 2
}

function clone<T>(value: T): T {
  if (typeof structuredClone === 'function') return structuredClone(value)
  return JSON.parse(JSON.stringify(value)) as T
}

/**
 * 深拷贝一份「只含当前画板」的快照，供撤销条目持有。
 * 其他画板的节点 / 连线 / 任务不会被恢复，克隆它们只是白白占内存。
 */
export function cloneCanvasBoardSnapshot(snapshot: CanvasSnapshot): CanvasSnapshot {
  const boardId = snapshot.activeBoardId ?? snapshot.board.id
  const board = snapshot.board
  const sliced: CanvasSnapshot = {
    ...snapshot,
    board,
    boards: [board],
    activeBoardId: boardId,
    nodes: snapshot.nodes.filter((node) => node.boardId === boardId),
    edges: snapshot.edges.filter((edge) => edge.boardId === boardId),
    tasks: snapshot.tasks.filter((task) => task.boardId === boardId),
    assets: snapshot.assets,
  }
  return clone(sliced)
}

export function createCanvasHistoryEntry(snapshot: CanvasSnapshot): CanvasHistoryEntry {
  const cloned = cloneCanvasBoardSnapshot(snapshot)
  // 签名覆盖的正是同一批内容（只少了几个派生字段），直接拿它的长度估字节，省掉一次全量序列化。
  const signature = boardHistorySignature(cloned)
  return { snapshot: cloned, signature, bytes: estimateCanvasHistoryBytes(signature) }
}

/**
 * 让历史栈回到预算之内：从最旧的一条开始丢，直到总字节不超过预算。
 * 入参按「旧 → 新」排列；没有超预算时原样返回副本。
 */
export function trimCanvasHistoryToBudget<T extends { bytes: number }>(
  entries: readonly T[],
  budgetBytes: number = CANVAS_HISTORY_BYTE_BUDGET,
): T[] {
  let total = 0
  for (const entry of entries) total += entry.bytes
  let drop = 0
  while (drop < entries.length - 1 && total > budgetBytes) {
    total -= entries[drop]?.bytes ?? 0
    drop += 1
  }
  return drop === 0 ? [...entries] : entries.slice(drop)
}
