import type { AgentEvent } from '@spark/protocol'
import type {
  AppServerGetAccountRateLimitsParams,
  AppServerGetAccountRateLimitsResponse,
  AppServerThreadAttachment,
  AppServerThreadAttachmentAddResponse,
} from './codex-app-server/app-server-protocol.js'
import type { SDKExecutorConfig } from './types.js'

/**
 * 引擎种类（P1 引擎分派的统一口径）。
 *
 * 值域与 `TurnPromptSnapshotEvent.adapterKind` 的持久化现值域对齐：
 * - `'claude-sdk'` 为历史持久化值，涵盖 `'claude'` / `'claude-sdk'` 两种 adapter；
 * - `'codex'` 涵盖 codex 三种载具（cli / sdk / openai-chat），载具是引擎内部观测口径，不上升为本层概念；
 * - `'spark'` 为自研引擎（进程内 @spark/agent SDK），渠道开启 useSparkExecutor 时成为默认引擎。
 *
 * 注意：改名属 schema 迁移，不在 P1 范围（resume 侧 `getLatestMatchingTurnPromptSnapshot`
 * 对 adapterKind 做精确匹配）。
 */
export type EngineKind = 'claude-sdk' | 'codex' | 'spark'

/**
 * 引擎执行器统一契约。每个 turn 新建实例、构造无参、依赖经 config 传入。
 * 契约要点（从四执行器现有鸭子契约提炼，语义显式化）：
 * 1. 终态只经事件流表达：executeTurn 的 resolve/reject 不携带业务终态；
 *    无论成功/失败/取消，必须发出至少一条 terminal AgentEvent（cancel 语义：
 *    cancel() 返回后事件流上最终必须出现 cancelled 终态）。
 * 2. 实例身份即闸门：调用方以实例引用相等校验事件所有权
 *    （shouldAcceptSessionExecutorEvent），本契约的实现不得自我包装/代理。
 * 3. turnId 语义：第 2 参为 executor 归属 id；成员执行路径与 host turnId 不同。
 */
export interface EngineExecutor {
  readonly engine: EngineKind
  onEvent(listener: (event: AgentEvent) => void): void
  offEvent(listener: (event: AgentEvent) => void): void
  cancel(): void
  executeTurn(
    sessionId: string,
    turnId: string,
    userMessage: string,
    config: SDKExecutorConfig,
  ): Promise<void>
}

/** 能力接口：权限热切换（当前仅 Claude 执行器具备）。 */
export interface PermissionModeAwareExecutor extends EngineExecutor {
  setPermissionMode(mode: SDKExecutorConfig['permissionMode']): Promise<void>
}

/** rewindFiles 的参数形状（迁自 ClaudeSDKExecutor 内联签名）。 */
export interface RewindFilesParams {
  apiKey: string
  model: string
  workspaceRootPath: string
  sdkSessionId: string
  apiEndpoint?: string
  userMessageId: string
  dryRun?: boolean
}

/** rewindFiles 的结果形状（迁自 ClaudeSDKExecutor 内联签名）。 */
export interface RewindFilesResult {
  canRewind: boolean
  error?: string
  filesChanged?: string[]
  insertions?: number
  deletions?: number
}

/** 能力接口：checkpoint 回退（当前仅 Claude 执行器具备）。 */
export interface RewindCapableExecutor extends EngineExecutor {
  rewindFiles(params: RewindFilesParams): Promise<RewindFilesResult>
}

/**
 * 能力接口：turn 中追加输入（steer）——app-server 载具经 `turn/steer` 将
 * 用户补充要求注入进行中的 turn。
 */
export interface SteerCapableExecutor extends EngineExecutor {
  /** 仅在服务端已接受 turn/start 后暴露 Spark 轮次。 */
  readonly steerableTurnId: string | null
  steer(input: string): Promise<void>
}

/**
 * 能力接口：主动触发上下文压缩——app-server 载具经 `thread/compact/start`
 * 请求 codex 立即压缩（P2-2 载具级能力；Spark 当前无跨引擎主动压缩策略，
 * 被动感知（thread/compacted → context_compaction）已在载具事件映射内）。
 */
export interface CompactCapableExecutor extends EngineExecutor {
  compact(): Promise<void>
}

/**
 * 能力接口：会话级 KV（codex 0.155.1 thread attachments）——app-server 载具经
 * `thread/attachment/add|list|remove` 读写与 turn 无关的持久附件（add 幂等、
 * 线程 resume 后存活）。载具级能力先行：方法仅在 turn 活跃窗口内可用
 * （activeClient/activeThreadId 就绪时）；跨 resume 的完整宿主接线需 lease 池
 * 层的长驻访问点，属后续消费（承载会话任务状态/用户偏好等）。
 */
export interface ThreadAttachmentsCapableExecutor extends EngineExecutor {
  listThreadAttachments(options?: { attachmentType?: string }): Promise<AppServerThreadAttachment[]>
  setThreadAttachment(params: {
    attachmentType: string
    identityKey: string
    payload: unknown
  }): Promise<AppServerThreadAttachmentAddResponse>
  removeThreadAttachment(params: { attachmentType: string; identityKey: string }): Promise<void>
}

/**
 * 能力接口：账号速率限额查询（codex 0.155.1 参数增强）——拉取式 API，
 * 宿主（用量面板等）按需调用；`ordinaryUsageAllowed` 为 null 表示后端
 * 不可用，不得从百分比推断恢复。
 */
export interface RateLimitsCapableExecutor extends EngineExecutor {
  getAccountRateLimits(
    params?: AppServerGetAccountRateLimitsParams,
  ): Promise<AppServerGetAccountRateLimitsResponse>
}

/**
 * 能力守卫的参数取 EngineExecutor 的结构超集：turnRegistry 持有的 ActiveExecution
 * （Pick<EngineExecutor,'cancel'> + 可选能力）同样可判 —— 会话层无需持有完整执行器。
 * 可选能力显式带 | undefined：exactOptionalPropertyTypes 下 ActiveExecution 的
 * 可选成员允许显式 undefined。
 */
type CapabilityProbe = Pick<EngineExecutor, 'cancel'> & {
  /** 取 ActiveExecution 的宽签名（void | Promise<void>），任意执行器天然可判。 */
  setPermissionMode?:
    | ((mode: SDKExecutorConfig['permissionMode']) => void | Promise<void>)
    | undefined
  rewindFiles?: RewindCapableExecutor['rewindFiles'] | undefined
  steer?: SteerCapableExecutor['steer'] | undefined
  compact?: CompactCapableExecutor['compact'] | undefined
  listThreadAttachments?: ThreadAttachmentsCapableExecutor['listThreadAttachments'] | undefined
  setThreadAttachment?: ThreadAttachmentsCapableExecutor['setThreadAttachment'] | undefined
  removeThreadAttachment?: ThreadAttachmentsCapableExecutor['removeThreadAttachment'] | undefined
  getAccountRateLimits?: RateLimitsCapableExecutor['getAccountRateLimits'] | undefined
}

export const isPermissionModeAware = (
  e: CapabilityProbe,
): e is CapabilityProbe & PermissionModeAwareExecutor =>
  typeof (e as Partial<PermissionModeAwareExecutor>).setPermissionMode === 'function'

export const isRewindCapable = (e: CapabilityProbe): e is CapabilityProbe & RewindCapableExecutor =>
  typeof (e as Partial<RewindCapableExecutor>).rewindFiles === 'function'

export const isSteerCapable = (e: CapabilityProbe): e is CapabilityProbe & SteerCapableExecutor =>
  typeof e.steer === 'function' && 'steerableTurnId' in e

export const isCompactCapable = (
  e: CapabilityProbe,
): e is CapabilityProbe & CompactCapableExecutor =>
  typeof (e as Partial<CompactCapableExecutor>).compact === 'function'

export const isThreadAttachmentsCapable = (
  e: CapabilityProbe,
): e is CapabilityProbe & ThreadAttachmentsCapableExecutor =>
  typeof (e as Partial<ThreadAttachmentsCapableExecutor>).setThreadAttachment === 'function'

export const isRateLimitsCapable = (
  e: CapabilityProbe,
): e is CapabilityProbe & RateLimitsCapableExecutor =>
  typeof (e as Partial<RateLimitsCapableExecutor>).getAccountRateLimits === 'function'

/**
 * session 层对活跃执行体的最小结构视图（迁自 session.service）。
 * activeLoops 以实例引用相等做事件所有权闸门，此处仅声明调用方实际依赖的面；
 * 任意 EngineExecutor 实现天然满足本类型。
 */
export type ActiveExecution = Pick<EngineExecutor, 'cancel'> & {
  /** Hot-swap the permission mode for the currently executing turn. */
  setPermissionMode?(mode: SDKExecutorConfig['permissionMode']): void | Promise<void>
}
