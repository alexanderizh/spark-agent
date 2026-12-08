import type { CanvasAsset, CanvasNode, CanvasSnapshot, CanvasTask } from './canvas.types'

/**
 * 撤销签名：只描述「用户编辑过的画布内容」。
 *
 * 签名变了才会入栈，所以凡是不代表用户编辑的变化都不能进签名，否则会产生「空撤销步」
 * （按 Cmd+Z 画面没有任何变化）。历史实现直接序列化整块数据，下列变化都会误入栈：
 * - 任务 pending → running 与进度字段（任务运行态）
 * - 媒体首次挂载时回写的宽高 / 波形 / 缩略图（节点只是被加载了）
 * - 资产被引用一次就变的「最近使用 / 使用次数」（计量信息）
 * - 任何写入都会刷新的 updatedAt、画板视口
 */

/** 画板里只有名称与设置算编辑；视口（平移缩放）与时间戳不算。 */
function boardForSignature(board: CanvasSnapshot['board']): Pick<
  CanvasSnapshot['board'],
  'id' | 'name' | 'settings'
> {
  return { id: board.id, name: board.name, settings: board.settings }
}

/**
 * 节点 data 里由媒体挂载 / 任务运行 / 提交校验回写的派生字段。
 * 新增派生字段时登记到这里，否则节点一加载就会多出一条撤销记录。
 */
const DERIVED_NODE_DATA_KEYS: ReadonlySet<string> = new Set([
  // 任务运行态镜像
  'status',
  'progress',
  'message',
  // 媒体元数据挂载回写
  'mediaWidth',
  'mediaHeight',
  'audioDurationSec',
  'audioWaveformPeaks',
  // 异步生成的缩略图
  'thumbnailUrl',
  // 提交前参数校验的诊断输出
  'droppedModelParams',
  'modelParamWarnings',
])

function omitKeys<T extends object>(value: T, keys: ReadonlySet<string>): Partial<T> {
  const result: Record<string, unknown> = {}
  for (const [key, fieldValue] of Object.entries(value)) {
    if (!keys.has(key)) result[key] = fieldValue
  }
  return result as Partial<T>
}

const NODE_TIMESTAMP_KEYS: ReadonlySet<string> = new Set(['updatedAt', 'createdAt'])

function nodeForSignature(node: CanvasNode): object {
  const { data, ...rest } = node
  return { ...omitKeys(rest, NODE_TIMESTAMP_KEYS), data: omitKeys(data, DERIVED_NODE_DATA_KEYS) }
}

/**
 * 任务只有「是什么任务、吃哪些输入、出了哪些产物」算内容。
 * 运行进度、运行时句柄、厂商原始响应与诊断信息都不算——取消后的任务也因此不能被撤销回「运行中」。
 */
const RUNTIME_TASK_KEYS: ReadonlySet<string> = new Set([
  'status',
  'progress',
  'runtimeEvents',
  'errorMsg',
  'errorDetail',
  'rawResponse',
  'modelOutputText',
  'submitResponse',
  'requestCall',
  'provider',
  'providerTaskId',
  'runtimeTaskId',
  'requestId',
  'pollingAvailable',
  'pollingUnavailableReason',
  'completedAt',
  'updatedAt',
])

function taskForSignature(task: CanvasTask): object {
  return omitKeys(task, RUNTIME_TASK_KEYS)
}

/** 资产的「最近使用 / 使用次数」是计量信息（记在 metadata 里），每次被引用都会变，不算编辑。 */
const ASSET_METERING_METADATA_KEYS: ReadonlySet<string> = new Set(['lastUsedAt', 'usageCount'])
const ASSET_TIMESTAMP_KEYS: ReadonlySet<string> = new Set(['updatedAt'])

function assetForSignature(asset: CanvasAsset): object {
  const { metadata, ...rest } = asset
  const withoutTimestamp = omitKeys(rest, ASSET_TIMESTAMP_KEYS)
  if (metadata == null || typeof metadata !== 'object' || Array.isArray(metadata)) {
    return { ...withoutTimestamp, metadata }
  }
  return {
    ...withoutTimestamp,
    metadata: omitKeys(metadata as Record<string, unknown>, ASSET_METERING_METADATA_KEYS),
  }
}

/** 当前画板的撤销签名：同一内容得到同一字符串，任何用户编辑都会改变它。 */
export function boardHistorySignature(snapshot: CanvasSnapshot): string {
  const boardId = snapshot.activeBoardId ?? snapshot.board.id
  return JSON.stringify({
    board: boardForSignature(snapshot.board),
    nodes: snapshot.nodes.filter((node) => node.boardId === boardId).map(nodeForSignature),
    edges: snapshot.edges.filter((edge) => edge.boardId === boardId),
    tasks: snapshot.tasks.filter((task) => task.boardId === boardId).map(taskForSignature),
    assets: snapshot.assets.map(assetForSignature),
  })
}
