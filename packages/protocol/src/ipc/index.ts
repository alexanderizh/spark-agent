/**
 * @module ipc
 *
 * Spark Agent IPC Channel 类型定义
 *
 * 设计原则：
 *   - 所有 IPC 调用都有明确的 Request / Response 类型
 *   - Channel 名称使用命名空间前缀："{namespace}:{action}"
 *   - 主进程 handle + renderer invoke 的类型安全由此模块保障
 *   - 流式数据通过 on/off 事件而非 invoke（使用 "stream:" 前缀）
 *
 * 命名约定：
 *   invoke channel："{namespace}:{verb}"         e.g. "session:create"
 *   event channel： "stream:{namespace}:{event}" e.g. "stream:session:agent-event"
 *
 * 注：P0-07 中旭阳-高级开发将基于此类型实现 typesafe invoke/handle 封装
 */

import type { ChatFileActionIpcChannelMap } from '../chat-file-actions.js'
import type {
  AgentEvent,
  SessionId,
  TurnId,
  TeamA2ATask,
  TeamA2AReply,
  WorkflowProgressNode,
} from '../events/index.js'
import type { TurnSource, UserMessagePresentation } from '../turn-message-presentation.js'
import type { AutoRouterConfig, AutoRouterExecutorHealthSnapshot } from '../auto-router-config.js'
import type {
  DreamProposalOp,
  DreamProposalOutcome,
  DreamRunReport,
  DreamRunState,
  DreamRunStats,
  DreamTrack,
} from '../dream.js'
import type {
  ImageProcessProgress,
  ImageProcessRequest,
  ImageProcessResponse,
} from '../image-process.js'
import type { HookNode } from '../hooks.js'
import type { ProviderModelSchedule } from '../provider-model-schedule.js'
import type { ProviderMediaVoiceCatalogConfig } from '../provider-media-voice-catalog.js'
import type { ProviderQuotaRequest, ProviderQuotaResponse } from '../provider-quota.js'
import type {
  ProviderMediaCloneVoiceRequest,
  ProviderMediaCloneVoiceResponse,
  ProviderMediaDeleteVoiceRequest,
  ProviderMediaDeleteVoiceResponse,
  ProviderMediaSyncVoicesRequest,
  ProviderMediaSyncVoicesResponse,
} from '../provider-media-voices.js'
import type {
  ProviderMediaDefaults,
  MediaProviderKind,
  MediaApiType,
  MediaCapabilityId,
  CanvasOperationType,
  MediaRequestCall,
  MediaInputMetadata,
  MediaDynamicParamOptions,
} from '../media-config.js'
import type {
  MediaInvocationRequest,
  MediaModelManifest,
  ProviderMediaModelRef,
} from '../media-model-manifest.js'
import type {
  MediaContractIssue,
  MediaContractWarning,
  MediaDroppedParam,
} from '../media-model-contract.js'
import type {
  ProviderExportPayload,
  ProviderImportResult,
  ProviderImportMode,
} from '../provider-export.js'
import type {
  ScheduledTaskExportPayload,
  ScheduledTaskImportResult,
  ScheduledTaskImportMode,
} from '../scheduled-task-export.js'
import type {
  HistoryImportSource,
  HistoryImportScanRequest,
  HistoryImportScanResponse,
  HistoryImportPreviewRequest,
  HistoryImportPreviewResponse,
  HistoryImportRequest,
  HistoryImportResponse,
  HistoryImportProgress,
} from '../history-import.js'
import type {
  ConnectorAuthMethod,
  ConnectorCapabilityKind,
  GitHubConnectorConnection,
} from '../connectors.js'
import type { ProviderFilesIpcChannelMap } from '../provider-files.js'
import type { VideoChannelTasksIpcChannelMap } from '../video-channel-tasks.js'
import type { SidebarOrderIpcChannelMap } from '../sidebar-order.js'
import type { WorkspaceSearchIpcChannelMap } from '../workspace-search.js'
import type { WorkspaceSearchContentStreamPayload } from '../workspace-search.js'
import type { AppUnreadBadgeIpcChannelMap } from '../app-unread-badge.js'
import type { PluginIpcChannelMap } from '../plugin.js'
import type { PluginRuntimeIpcChannelMap } from '../plugin-runtime.js'
import type { OutcomeRoomIpcChannelMap } from '../outcome-room.js'
import type { ExecutionContinuityIpcChannelMap } from '../execution-continuity.js'
import type { TeamP1IpcChannelMap } from '../team-p1.js'
import type { TaskGraphIpcChannelMap } from '../task-graph.js'
import type { DeliberationIpcChannelMap } from '../deliberation.js'
import type { EvidenceCostIpcChannelMap } from '../evidence-cost.js'
import type { ReplayPlaybookIpcChannelMap } from '../replay-playbook.js'
import type { WikiIpcChannelMap } from '../wiki.js'
import type { ToolAuditIpcChannelMap } from '../tool-audit.js'
import type { SessionJourneyIpcChannelMap } from '../session-journey.js'
import type {
  SessionAttachReferenceRequest,
  SessionAttachReferenceResponse,
  SessionForkRequest,
  SessionForkResponse,
  SessionLineageRequest,
  SessionLineageResponse,
  SessionListReferencesRequest,
  SessionListReferencesResponse,
  SessionReadReferenceRequest,
  SessionReadReferenceResponse,
  SessionReferenceCandidatesRequest,
  SessionReferenceCandidatesResponse,
  SessionReferenceIdRequest,
  SessionReferenceInput,
  SessionSearchReferenceRequest,
  SessionSearchReferenceResponse,
  SessionUpdateReferenceResponse,
} from '../cross-session-collaboration.js'
import type {
  ApplicationSnapshotIpcChannelMap,
  ComputerUseIpcChannelMap,
} from '../computer-use/ipc.js'
import type { SubAppIpcChannelMap } from '../sub-app.js'
import type { SubAppJob, SubAppV2IpcChannelMap } from '../sub-app-v2.js'
import type { CustomToolsIpcChannelMap } from '../custom-tools.js'
import type { ToolPackageRuntimeEvent, ToolPackagesIpcChannelMap } from '../tool-package.js'
import type { NotificationsIpcChannelMap } from '../notifications.js'
import type { HookV2IpcChannelMap } from '../hooks-v2.js'
import type { AccountSyncIpcChannelMap } from '../account-sync.js'
import type { MobileBridgeIpcChannelMap } from '../mobile-bridge.js'
import type { RemoteAgentIpcChannelMap, RemoteAgentIpcStreamChannelMap } from '../remote-agent.js'
import type { WorkflowBundleIpcChannelMap } from '../workflow-bundle-ipc.js'
import type { SessionWorkflowBindingIpcChannelMap } from '../session-workflow-binding.js'
import type { SessionWorkflowBindingCreate } from '../session-workflow-binding.js'
import type { NotificationChangedEvent } from '../notifications.js'
import type { ComputerUseEvent } from '../computer-use/events.js'
import type { AppControlCommandRequest } from '../computer-use/action.js'
import type {
  FontAssetsInstallRequest,
  FontAssetsInstallResponse,
  FontAssetsStatusRequest,
  FontAssetsStatusResponse,
} from '../font-assets.js'
import type {
  VoiceInstallProgress,
  VoiceInstallRequest,
  VoiceInstallResponse,
  VoiceIntegrityCheckRequest,
  VoiceIntegrityCheckResponse,
  VoiceIntegrityStatus,
  VoiceMicrophonePermissionRequest,
  VoiceMicrophonePermissionResponse,
  VoiceRecognitionEvent,
  VoiceStartRequest,
  VoiceStartResponse,
  VoiceStopRequest,
  VoiceStopResponse,
} from '../voice.js'
import type {
  VoiceAssistantCaptureCommand,
  VoiceAssistantDiscardQueuedRequest,
  VoiceAssistantDiscardQueuedResponse,
  VoiceAssistantDispatchQueuedRequest,
  VoiceAssistantDispatchQueuedResponse,
  VoiceAssistantGetSettingsRequest,
  VoiceAssistantGetSettingsResponse,
  VoiceAssistantGetStatusRequest,
  VoiceAssistantGetStatusResponse,
  VoiceAssistantInterruptRequest,
  VoiceAssistantInterruptResponse,
  VoiceAssistantPlayCommand,
  VoiceAssistantResetRouteRequest,
  VoiceAssistantResetRouteResponse,
  VoiceAssistantSessionFocusEvent,
  VoiceAssistantStateEvent,
  VoiceAssistantStatus,
  VoiceAssistantTtsCleanupRequest,
  VoiceAssistantTtsCleanupResponse,
  VoiceAssistantTtsSynthesizeRequest,
  VoiceAssistantTtsSynthesizeResponse,
  VoiceAssistantTriggerRequest,
  VoiceAssistantTriggerResponse,
  VoiceAssistantUpdateSettingsRequest,
  VoiceAssistantUpdateSettingsResponse,
} from '../voice-assistant.js'
import type {
  OptionalCapabilityCheckRequest,
  OptionalCapabilityCheckResponse,
  OptionalCapabilityListRequest,
  OptionalCapabilityListResponse,
  OptionalCapabilityMutationRequest,
  OptionalCapabilityMutationResponse,
  OptionalCapabilityProgress,
  OptionalCapabilitySetAutoUpdateRequest,
  OptionalCapabilitySetAutoUpdateResponse,
  OptionalCapabilitySnapshot,
} from '../optional-capabilities.js'
import type {
  CodexRuntimeDiagnosticsRequest,
  CodexRuntimeDiagnosticsResponse,
  CodexRuntimeRestartIdleRequest,
  CodexRuntimeRestartIdleResponse,
} from '../codex-runtime.js'
import type {
  DispatchGovernorGetDiagnosticsRequest,
  DispatchGovernorGetDiagnosticsResponse,
} from '../dispatch-governor.js'
import type {
  ResourceMonitorGetHistoryRequest,
  ResourceMonitorGetHistoryResponse,
  ResourceMonitorGetPressureEventsRequest,
  ResourceMonitorGetPressureEventsResponse,
  ResourceMonitorGetSnapshotRequest,
  ResourceMonitorGetSnapshotResponse,
  ResourceMonitorSubscribeRequest,
  ResourceMonitorSubscribeResponse,
  ResourceMonitorSnapshotStreamPayload,
  ResourcePressureChangedPayload,
} from '../resource-monitor.js'

export type SessionChatMode = 'agent' | 'ask' | 'edit' | 'review'
export type SessionReasoningEffort = 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'
export type SessionAgentAdapter = 'claude' | 'claude-sdk' | 'codex' | 'spark'
export type SessionPermissionMode =
  | 'claude-ask'
  | 'claude-auto-edits'
  | 'claude-plan'
  | 'claude-auto'
  | 'claude-bypass'
  | 'codex-default'
  | 'codex-auto-review'
  | 'codex-full-access'
  | 'spark-default'
  | 'spark-accept-edits'
  | 'spark-plan'
  | 'spark-bypass'
  | 'spark-auto'

export interface SessionAttachment {
  type: 'image' | 'file' | 'directory'
  path: string
}

export type {
  SessionAttachReferenceRequest,
  SessionAttachReferenceResponse,
  SessionForkRequest,
  SessionForkResponse,
  SessionLineageRequest,
  SessionLineageResponse,
  SessionListReferencesRequest,
  SessionListReferencesResponse,
  SessionReadReferenceRequest,
  SessionReadReferenceResponse,
  SessionReferenceCandidatesRequest,
  SessionReferenceCandidatesResponse,
  SessionReferenceIdRequest,
  SessionSearchReferenceRequest,
  SessionSearchReferenceResponse,
  SessionUpdateReferenceResponse,
}

export type GoalStatus =
  | 'active'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'cleared'
  | 'stopped_by_budget'
export type GoalLoopPhase = 'review' | 'act' | 'validate'
/** confirm/reject：pending_contract 契约的确认与拒绝（内联契约卡片 / GitEnv 浮窗使用）。 */
export type GoalControlAction = 'pause' | 'resume' | 'clear' | 'complete' | 'confirm' | 'reject'

export interface SessionGoalBudget {
  maxIterations?: number
  maxRuntimeMinutes?: number
  maxBudgetUsd?: number
  maxConsecutiveFailures?: number
  noProgressLimit?: number
}

export interface SessionGoalValidation {
  commands?: string[]
  checklist?: string[]
}

export interface SessionGoalProgressEntry {
  iteration: number
  phase: GoalLoopPhase
  status: GoalStatus | 'continue' | 'blocked'
  summary: string
  evidence?: string[]
  nextStep?: string
  validation?: Record<string, unknown>
  createdAt: string
}

export interface SessionGoal {
  id: string
  sessionId: SessionId
  objective: string
  successCriteria: string[]
  constraints: string[]
  validation: SessionGoalValidation
  budget: SessionGoalBudget
  status: GoalStatus
  mode: 'spark-loop' | 'codex-native'
  progressLog: SessionGoalProgressEntry[]
  lastError?: string
  createdAt: string
  updatedAt: string
  completedAt?: string
}

export interface SessionSetGoalRequest {
  sessionId: SessionId
  objective: string
  successCriteria?: string[]
  constraints?: string[]
  validation?: SessionGoalValidation
  budget?: SessionGoalBudget
  mode?: 'spark-loop' | 'codex-native' | 'auto'
}

export interface SessionGetGoalRequest {
  sessionId: SessionId
}

export interface SessionGoalControlRequest {
  sessionId: SessionId
  action: GoalControlAction
  summary?: string
}

export interface SessionGoalResponse {
  goal: SessionGoal | null
}

// ─── Session Channels ─────────────────────────────────────────────────────────

export interface CliSparkOverride {
  providerProfileId: string
  modelId: string
}

export interface SessionCreateRequest {
  /** Provider 配置 Profile ID */
  providerProfileId: string
  /** Model Profile ID（可选）*/
  modelProfileId?: string
  /** 运行模型 ID（可选，默认取 Provider 默认模型）*/
  modelId?: string
  /** SDK/runtime adapter used to execute the task */
  agentAdapter?: SessionAgentAdapter
  /** Managed agent profile; defaults to built-in platform-manager-agent. */
  agentId?: string
  permissionMode?: SessionPermissionMode
  chatMode?: SessionChatMode
  reasoningEffort?: SessionReasoningEffort
  /** OpenAI Fast mode (request-level service_tier=fast), independent from reasoning effort. */
  fastMode?: boolean
  /** Whether the session should start with the interactive debug workflow enabled. */
  debugMode?: boolean
  /** Optional Spark provider/model used by a local CLI provider. Persisted in session metadata. */
  cliSparkOverride?: CliSparkOverride | null
  /** 会话标题（可选，默认自动生成）*/
  title?: string
  /** 关联的 Workspace ID（可选）*/
  workspaceId?: string
  /** Atomically persisted only when the trusted write feature flag is enabled. */
  workflowBinding?: SessionWorkflowBindingCreate
}

export interface SessionCreateResponse {
  sessionId: SessionId
  createdAt: string
  /** Complete summary for immediate renderer upsert without session:list. */
  session: SessionListResponse['sessions'][number]
}

export interface SessionSendTurnRequest {
  sessionId: SessionId
  message: string
  /** Renderer-generated id for optimistic/persisted user-message reconciliation. */
  clientMessageId?: string
  providerProfileId?: string
  modelId?: string | null
  agentAdapter?: SessionAgentAdapter
  agentId?: string
  permissionMode?: SessionPermissionMode
  chatMode?: SessionChatMode
  reasoningEffort?: SessionReasoningEffort
  /** OpenAI Fast mode (request-level service_tier=fast), independent from reasoning effort. */
  fastMode?: boolean
  /** Optional Spark provider/model override for a local CLI turn. */
  cliSparkOverride?: CliSparkOverride | null
  /** 当前 turn 使用的会话 Skills；传入时替换 runtime agent 的 Skills 配置。 */
  skillIds?: string[]
  skillId?: string
  skillParams?: Record<string, unknown>
  attachments?: SessionAttachment[]
  /** 当前 turn 发送时新增的只读会话参考；不会作为文件附件处理。 */
  sessionReferences?: Array<{
    sourceSessionId: SessionId
    snapshotSeq?: number
  }>
  /** 用户显式确认发送的应用快照 ID；由主进程按会话所有权解析，不接受原始路径。 */
  appSnapshotIds?: string[]
  /** 团队模式配置：仅在 Team Mode 下随 turn 提交，主进程据此分支到 runHostTurn */
  teamConfig?: TeamModeConfig
  /**
   * 团队模式：用户在 Composer 中通过 @ 指定的直接处理 Agent。
   * - 未填或等于 hostAgentId → 走 Host 主循环（保持原行为）
   * - 命中 memberAgentIds 中的某个 Member → 跳过 Host，直接由该 Member 响应
   */
  mentionAgentId?: string
  /**
   * 若为 true，则当 session 仍有活跃 loop（典型：plan 批准时上一个 plan turn 还没完全收尾）
   * 时显式中断并立即起跑新 turn，而不是入队等待。用于 Plan Approval Modal 的"批准并执行"。
   */
  interruptActive?: boolean
  /**
   * 仅用于错误暂停条的「重试」：确认该 turn 应解除错误暂停并排到剩余队列最前。
   * 服务端只会在当前队列确实因 turn error 暂停时采用该提示，普通发送路径不受影响。
   */
  resumePausedQueue?: boolean
  /**
   * 轮次发起来源声明（可选）：用户聊天输入路径传 'user'。auto-router 执行器
   * 故障切换重派发仅对 'user' 轮次武装——未声明视为非用户直发（画布/看板/子应用
   * 等编排型轮次静默重跑会注入重复执行，一律不自动重派发）。
   */
  turnSource?: TurnSource
}

export interface SessionSendTurnResponse {
  turnId: string
  /** Turn 是否立即开始执行（false 表示排队中） */
  started: boolean
}

export type SessionSubmitTurnRequest = SessionSendTurnRequest

export interface SessionSubmitTurnResponse extends SessionSendTurnResponse {
  /** The request is durably stored and can be recovered after a process restart. */
  accepted: true
}

export interface SessionQueuedTurn extends UserMessagePresentation {
  turnId: string
  message: string
  enqueuedAt: string
  attachments?: SessionAttachment[]
  sessionReferences?: Array<{
    sourceSessionId: SessionId
    snapshotSeq?: number
  }>
  /** 该排队 turn 真正起跑时将使用的 provider/model 快照。 */
  runtime?: SessionQueueRuntimeSelection
}

export interface SessionQueueRuntimeSelection {
  providerProfileId?: string
  modelId?: string | null
  /** 本地 CLI 通过 Spark Provider 执行时，实际生效的二级 provider/model 选择。 */
  cliSparkOverride?: CliSparkOverride | null
}

export interface SessionQueuePauseState {
  reason: 'turn_error'
  failedTurnId?: string
  errorMessage?: string
  pausedAt: string
}

export interface SessionGetQueueRequest {
  sessionId: SessionId
}

export interface SessionGetQueueResponse {
  sessionId: SessionId
  running: boolean
  queuedTurns: SessionQueuedTurn[]
  /** 可选字段保证旧主进程/渲染端仍可互通；新主进程会显式返回 null。 */
  paused?: SessionQueuePauseState | null
}

export interface SessionCancelQueuedTurnRequest {
  sessionId: SessionId
  turnId: string
}

export interface SessionCancelQueuedTurnResponse {
  cancelled: boolean
  queuedTurns: SessionQueuedTurn[]
}

export interface SessionClearQueuedTurnsRequest {
  sessionId: SessionId
}

export interface SessionClearQueuedTurnsResponse {
  /** Number of queued turns cancelled; the currently running turn is never included. */
  cancelledCount: number
  queuedTurns: SessionQueuedTurn[]
}

export interface SessionReorderQueuedTurnsRequest {
  sessionId: SessionId
  turnIds: string[]
}

export interface SessionReorderQueuedTurnsResponse {
  changed: boolean
  running: boolean
  queuedTurns: SessionQueuedTurn[]
}

export interface SessionSendQueuedTurnNowRequest {
  sessionId: SessionId
  turnId: string
  /** 仅在队列正因错误暂停时，用当前模型路由选择重快照其余排队 turn。 */
  runtimePatch?: SessionQueueRuntimeSelection
}

export interface SessionSendQueuedTurnNowResponse {
  started: boolean
  queuedTurns: SessionQueuedTurn[]
}

export interface SessionResumeQueueRequest {
  sessionId: SessionId
  /** 恢复时用当前模型路由选择重快照剩余排队 turn。 */
  runtimePatch?: SessionQueueRuntimeSelection
}

export interface SessionResumeQueueResponse {
  resumed: boolean
  queuedTurns: SessionQueuedTurn[]
}

export interface SessionCancelRequest {
  sessionId: SessionId
}

export interface SessionCancelResponse {
  cancelled: boolean
  turnId?: string
}

/** 用户拒绝当前会话的待审批计划（plan_proposed）。 */
export interface SessionRejectPlanRequest {
  sessionId: SessionId
}

export interface SessionRejectPlanResponse {
  /** 是否确实存在待审批计划并被解除（无待审批时为 false）。 */
  rejected: boolean
}

export interface SessionGetHistoryRequest {
  sessionId: SessionId
  /** 一次性取完整历史，避免大会话切换时反复 IPC 分页。 */
  full?: boolean
  /** 分页：取最近 N 个事件（事件级，排除流式 delta 行） */
  limit?: number
  /**
   * 按「轮次」分页：取最近 N 个完整轮次（turn）的可渲染事件。
   * Agentic 会话里一个轮次可能有上千条事件，按事件数分页会把一个轮次切碎、
   * 导致只显示「一条消息」；按轮次分页则每页都是完整对话、永不切碎。
   */
  turnLimit?: number
  /**
   * 轮次分页的软事件上限：按完整 turn 裁剪，避免一次 IPC 搬运过多历史事件。
   * 最新 turn 即使超过上限也会完整返回，保证消息结构不被切碎。
   */
  eventLimit?: number
  /** 分页：游标（上次返回的最小 seq）*/
  beforeSeq?: number
}

export interface SessionGetHistoryResponse {
  events: AgentEvent[]
  hasMore: boolean
}

export interface SessionListRequest {
  workspaceId?: string
  includeArchived?: boolean
  limit?: number
  offset?: number
}

/**
 * 会话标记（用户手动打标）：挂起 / 未开始 / 待审查 / 待推进 / 未交付。
 *
 * 语义与手动置顶正交：标记持久化在会话 metadata（sessionLabel + labeledAt），
 * 「有标记 ⇒ 进入置顶区」由渲染端统一谓词推导，不写回 pinned_at。
 * 顺序即右键菜单/筛选器的展示顺序，新增状态只改这一处。
 */
export const SESSION_LABEL_KEYS = [
  'suspended',
  'not-started',
  'pending-review',
  'pending-advance',
  'undelivered',
] as const

export type SessionLabelKey = (typeof SESSION_LABEL_KEYS)[number]

export interface SessionUpdateRequest {
  sessionId: SessionId
  title?: string
  pinned?: boolean
  archived?: boolean
  providerProfileId?: string
  modelId?: string | null
  agentAdapter?: SessionAgentAdapter
  agentId?: string
  permissionMode?: SessionPermissionMode
  chatMode?: SessionChatMode
  reasoningEffort?: SessionReasoningEffort
  /** OpenAI Fast mode (request-level service_tier=fast), independent from reasoning effort. */
  fastMode?: boolean
  /** 切换会话所属项目（workspace id）；仅改侧边栏归属列，不动工作区 */
  projectId?: string
  /** 调试模式开关（per-session，持久化到 metadata） */
  debugMode?: boolean
  /** 会话标记（per-session，持久化到 metadata）；null = 取消标记，undefined = 不修改 */
  sessionLabel?: SessionLabelKey | null
  /** Optional Spark provider/model used by a local CLI provider. null clears it. */
  cliSparkOverride?: CliSparkOverride | null
}

export interface SessionUpdateResponse {
  session: SessionListResponse['sessions'][number]
}

/** 重命名弹窗「提取标题」：按会话模型（缺省回退 Provider 默认模型）从会话内容提取标题。 */
export interface SessionExtractTitleRequest {
  sessionId: SessionId
}

/** 失败原因稳定码：渲染端按码本地化提示，不把内部英文串直接抛给用户。 */
export type SessionExtractTitleFailureCode =
  | 'session_not_found'
  | 'provider_missing'
  | 'provider_no_api_key'
  | 'model_missing'
  /** 智能路由（auto-router）没有可用的标题模型：分流器与执行器均缺失/停用/未配 key。 */
  | 'router_unavailable'
  | 'dialogue_empty'
  | 'title_empty'

export type SessionExtractTitleResponse =
  | { ok: true; title: string }
  | { ok: false; code: SessionExtractTitleFailureCode }

/**
 * 空会话 Hero 问候语：由模型生成的整句问候（如「早上好，愿你今日灵感如泉」），
 * 与写死的「{时段}好，继续推进」互为兜底。
 *
 * 结果按 2 小时窗口缓存在 app_settings(greeting/emptyHero)，窗口内直接命中缓存，
 * 不重复调用模型。任何失败（未配置模型 / 网络错误 / 响应为空）都返回 ok:false，
 * 渲染端据此回退到本地写死文案 —— 模型调用绝不阻塞空会话首屏。
 */
export interface EmptyHeroGreetingRequest {
  /** 当前会话 id（可选）：用于「当前会话模型」档位回退。纯空会话可省略。 */
  sessionId?: string
  /** 忽略 2 小时缓存强制重新生成（调试 / 手动刷新用）。 */
  forceRefresh?: boolean
}

/** 文案来源：model = 本次模型生成；cache = 命中 2 小时缓存。 */
export type EmptyHeroGreetingSource = 'model' | 'cache'

export type EmptyHeroGreetingResponse =
  | {
      ok: true
      text: string
      source: EmptyHeroGreetingSource
      /** 实际产出该文案的模型 id，便于排查「用的哪个档位」。 */
      model?: string
    }
  /** 失败原因（稳定英文串，仅用于日志与排查，不直接展示给用户）。 */
  | { ok: false; reason: string }

export interface SessionDeleteRequest {
  sessionId: SessionId
}

export interface SessionDeleteResponse {
  deleted: boolean
}

export interface SessionClearEventsRequest {
  sessionId: SessionId
}

export interface SessionClearEventsResponse {
  cleared: boolean
}

/**
 * 会话还原点（工作区快照）。宿主 Git 工作区快照在每轮改动文件前产生；
 * 引擎原生 checkpoint（provider_sdk）仅作为上下文锚点展示，不提供宿主还原。
 * 用于「工作区快照」时间线视图与预览后还原。
 */
export interface SessionCheckpoint {
  checkpointId: string
  label?: string
  /** 快照目录（相对工作区），还原时把其中文件拷回工作区 */
  path?: string
  /** 该检查点记录的受影响文件路径（provider_sdk 或旧数据；workspace_snapshot 按需拉取） */
  filePaths?: string[]
  /** ISO 时间戳 */
  timestamp?: string
  sdkSessionId?: string
  /** 快照种类；旧数据由读取侧按 sdkSessionId 推断 */
  checkpointKind?: 'workspace_snapshot' | 'provider_sdk'
  /** workspace_snapshot：快照对应的 Spark workspace id */
  workspaceId?: string
  /** workspace_snapshot：快照 tree SHA */
  treeSha?: string
  /** workspace_snapshot：快照内受控文件总数 */
  fileCount?: number
  /** 后端验证快照 ref 仍存在且可还原；provider_sdk 恒为 false */
  restorable?: boolean
}

export interface SessionGetCheckpointConfigRequest {
  sessionId: SessionId
}
export interface SessionGetCheckpointConfigResponse {
  /** 会话是否开启工作区快照（默认 false） */
  enabled: boolean
  /** 功能是否可用：任一工作区是 git 仓库时为 true（非 git 前端隐藏入口） */
  available: boolean
}
export interface SessionSetCheckpointConfigRequest {
  sessionId: SessionId
  enabled: boolean
}
export interface SessionSetCheckpointConfigResponse {
  ok: boolean
  enabled: boolean
}

export interface SessionListCheckpointsRequest {
  sessionId: SessionId
}

export interface SessionListCheckpointsResponse {
  /** 倒序（最近在前）的还原点列表 */
  checkpoints: SessionCheckpoint[]
}

export interface SessionPreviewCheckpointRestoreRequest {
  sessionId: SessionId
  checkpointId: string
}

/**
 * 还原预览（dry-run）：把「应用该工作区快照会发生什么」按组展示，
 * 用户确认后才真正还原。非破坏性语义：快照后新增文件不会被删除。
 */
export interface SessionPreviewCheckpointRestoreResponse {
  checkpointId: string
  /** 快照对应的 workspace（单工作区会话可缺省） */
  workspaceId?: string
  /** 内容与快照不同、将被覆盖回快照内容的文件 */
  modifiedFiles: string[]
  /** 快照中存在但当前已缺失、将被重建的文件 */
  recreatedFiles: string[]
  /** 与快照一致、不会被触碰的文件 */
  unchangedFiles: string[]
  /** 快照之后新增、不受还原影响的文件 */
  newFilesKept: string[]
}

export interface SessionGetCheckpointFilesRequest {
  sessionId: SessionId
  checkpointId: string
}

export interface SessionGetCheckpointFilesResponse {
  checkpointId: string
  /** 快照 ref 内的完整受控文件清单（相对工作区根；多工作区聚合） */
  filePaths: string[]
}

export interface SessionDeleteMessageRequest {
  sessionId: SessionId
  eventIds: string[]
}

export interface SessionDeleteMessageResponse {
  deleted: number
}

/**
 * Rewind the latest persisted, user-visible turn before submitting an edited replacement.
 * The replacement itself still goes through `session:submit-turn` so every adapter shares the
 * normal attachment, runtime-selection, queue, and optimistic-message path.
 */
export interface SessionRewindLastTurnRequest {
  sessionId: SessionId
  turnId: TurnId
}

export interface SessionRewindLastTurnResponse {
  retractedEventIds: string[]
  turnCount: number
  logicalMessageCount: number
}

export type UserQuestionKind = 'single_choice' | 'multi_choice' | 'text'

export interface UserQuestionOption {
  label: string
  description?: string
  preview?: string
  value?: string
  allowsFreeText?: boolean
  freeTextPlaceholder?: string
}

export interface UserQuestionPrompt {
  id?: string
  question: string
  header: string
  type?: UserQuestionKind
  required?: boolean
  placeholder?: string
  multiline?: boolean
  allowSkip?: boolean
  allowOther?: boolean
  otherOptionLabel?: string
  otherPlaceholder?: string
  options?: UserQuestionOption[]
  multiSelect?: boolean
}

export interface UserQuestionRequest {
  questionId: string
  sessionId: string
  questions: UserQuestionPrompt[]
  createdAt: string
}

/** Answer to an AskUserQuestion tool call */
export interface SessionAnswerQuestionRequest {
  sessionId: string
  questionId: string
  answers: Record<string, unknown>
}

export interface SessionAnswerQuestionResponse {
  ok: boolean
}

export interface SessionListPendingQuestionsRequest {
  sessionId?: string
}

export interface SessionListPendingQuestionsResponse {
  questions: UserQuestionRequest[]
}

/**
 * 为指定 session 设置临时的 maxTurnIterations 上限。
 * 主要场景：用户在收到 MAX_ITERATIONS 错误后通过 UI 调高上限。
 * 传 null 清除 override，恢复 SDK 默认值（claude 80，自动扩展最多 2 次，最高 500）。
 */
export interface SessionSetMaxIterationsRequest {
  sessionId: SessionId
  /** 1~1000。null 表示清除 override。 */
  maxIterations: number | null
}

export interface SessionSetMaxIterationsResponse {
  applied: number | null
}

export interface SessionSearchRequest {
  /** 搜索关键词 */
  query: string
  /** 限定工作区 */
  workspaceId?: string
  /** 结果数量限制 */
  limit?: number
}

export interface SessionSearchResult {
  sessionId: SessionId
  title: string
  /** 匹配的内容片段（用于高亮显示） */
  snippet: string
  /** 匹配类型 */
  matchType: 'title' | 'content'
  updatedAt: string
}

export interface SessionSearchResponse {
  results: SessionSearchResult[]
}

/**
 * 引擎级 worktree 状态（agent 通过 spark_session 工具上报，或运行时检测推断）。
 *
 * 与 workspace.worktreeMeta（应用自建 worktree，路径①）互补：这里记录的是 agent 在
 * 会话内自行进入/创建的 worktree（Claude EnterWorktree 工具、手动 git worktree add 等，
 * 路径②③），会话绑定的 workspace 未变，仅用于 UI 分支显示与 worktree 标记。
 */
export interface SessionRuntimeWorktree {
  /** worktree 绝对路径（主进程已校验存在于 git worktree list） */
  path: string
  /** worktree 检出分支（由 git 解析；detached HEAD 时为空串） */
  branch: string
  /** 状态最后更新时间（ISO 8601） */
  updatedAt: string
}

export interface SessionListResponse {
  sessions: Array<{
    id: SessionId
    title: string
    projectId: string
    workspaceIds: string[]
    providerProfileId: string
    modelId: string | null
    agentId: string
    agentAdapter: SessionAgentAdapter
    permissionMode: SessionPermissionMode
    chatMode: SessionChatMode
    reasoningEffort: SessionReasoningEffort
    /** Session-level preference; only compatible OpenAI-protocol runtimes send it upstream. */
    fastMode?: boolean
    status: 'idle' | 'running' | 'error'
    /** 最近一次运行的结果（存 session metadata）：completed=正常完成，cancelled=被中止，error=出错；null=尚无已落定的运行 */
    lastRunOutcome?: 'completed' | 'cancelled' | 'error' | null
    pinnedAt: string | null
    archivedAt: string | null
    createdAt: string
    updatedAt: string
    /** Number of user-submitted turns. Always populated by current desktop versions. */
    turnCount?: number
    /** User messages plus completed assistant messages. */
    logicalMessageCount?: number
    /** @deprecated Compatibility alias for logicalMessageCount. */
    messageCount: number
    /** 若该会话由宿主机历史导入而来，标记来源（用于侧边栏来源徽标）*/
    importedFrom?: HistoryImportSource
    /** 调试模式（per-session 能力开关）：与权限模式正交，开启后挂载 spark_debug + 显示快捷回复 */
    debugMode?: boolean
    /** 用户手动标记（挂起/未开始/待审查/待推进/未交付）；null/undefined = 未标记 */
    sessionLabel?: SessionLabelKey | null
    /** 打标时间（ISO 8601），用于标记会话在置顶区内的排序；未标记时为 null */
    labeledAt?: string | null
    /** 引擎级 worktree 状态（agent 上报/运行时检测）；null 表示不在 worktree 中 */
    runtimeWorktree?: SessionRuntimeWorktree | null
    /** Spark provider/model override for a local CLI provider. */
    cliSparkOverride?: CliSparkOverride | null
  }>
  total: number
}

// ─── Provider Channels ───────────────────────────────────────────────────────

export type ProviderIconStyle = 'avatar' | 'mono'

export interface ProviderIconConfig {
  id: string
  style: ProviderIconStyle
}

/**
 * 模型级设置覆盖（key = modelId）：仅存显式覆盖项，未覆盖项回落渠道级配置/引擎默认。
 * reasoningEffort/hidden 存储于 config_json.modelSettings；contextWindow 由服务层
 * 拆写进既有 modelContextWindows 映射（单一存储，运行时消费链复用既有优先级解析，
 * 见 shared/model-capabilities）。整表下发时 contextWindow 缺省 = 该模型回落渠道级。
 */
export interface ProviderModelSettingOverrides {
  /** 默认推理强度；未设置 = 跟随会话/引擎默认。 */
  reasoningEffort?: SessionReasoningEffort
  /** 在会话模型选择器中隐藏该模型；不影响已选会话继续使用与渠道管理展示。 */
  hidden?: boolean
  /** 模型级上下文窗口（tokens，1024–10M）；未设置 = 跟随渠道 contextWindow。 */
  contextWindow?: number
}

/**
 * 模型级设置的存储/展示形态（不含 contextWindow——模型级上下文单一存储于
 * modelContextWindows）。属性显式允许 undefined 以兼容 zod infer 的导出类型
 * （exactOptionalPropertyTypes 下两者可互相赋值）。
 */
export type ProviderModelSettingStored = {
  reasoningEffort?: SessionReasoningEffort | undefined
  hidden?: boolean | undefined
}

export interface ProviderProfile {
  id: string
  name: string
  provider: string
  /**
   * provider_profiles.provider_type 的镜像（anthropic / openai / …）。
   * AutoRouter 行固定为 'auto-router'，其余渠道与其 provider 协议类型一致；
   * 旧数据缺省时视为普通渠道。
   */
  providerType?: string
  /** Provider 是否参与会话、画布和多媒体工具的模型解析；旧数据缺省时按启用处理。 */
  enabled?: boolean
  defaultModel: string
  modelIds: string[]
  /**
   * AutoRouter 专用：读取侧解析并校验后的有效配置（仅 providerType='auto-router' 行存在）。
   * 执行器条目已剔除引用失效项；配置整体不合法时该字段缺省。
   */
  autoRouterConfig?: AutoRouterConfig
  /** 受管 Provider 从服务端同步到的完整模型清单；modelIds 仅表示本机启用项。 */
  availableModelIds?: string[]
  /** Provider 列表和模型配置表单里展示的 LobeHub 图标配置。 */
  providerIcon?: ProviderIconConfig
  /** 自定义 API Endpoint */
  apiEndpoint?: string
  /**
   * 渠道声明的 apiEndpoint 是完整请求地址（不做任何自动拼裁，原样请求）。
   * 旧数据缺省 = false，按各调用点原有归一化逻辑处理（增量向后兼容）。
   */
  apiEndpointFullUrl?: boolean
  /** 多媒体调用专用 Endpoint；平台受管模型可与文本 Endpoint 分开。 */
  mediaApiEndpoint?: string
  /** OpenAI/Codex provider API style. */
  codexApiKind?: 'chat' | 'responses' | 'embedding'
  /**
   * 使用 Spark 执行器（自研 spark-engine，进程内 SDK）作为该渠道会话的默认引擎。
   * 渠道协议仍是 openai/anthropic 二选一，执行时按协议映射 spark 引擎的上游
   * wire 协议（anthropic → anthropic-messages；openai+responses → openai-responses；
   * openai+chat 暂不支持，UI 置灰）。会话内仍可手动切回 claude/codex 适配器。
   */
  useSparkExecutor?: boolean
  /** Whether this provider should use a 1M-token context window fallback. */
  supportsMillionContext?: boolean
  /** 自定义上下文窗口（tokens）。优先级高于 supportsMillionContext；<=0 / undefined 视为未配置。 */
  contextWindow?: number
  /** 模型级上下文窗口（tokens）；未配置模型回落到 contextWindow。 */
  modelContextWindows?: Record<string, number>
  /** 模型级设置覆盖（推理强度默认/选择器显隐）；模型级上下文见 modelContextWindows。 */
  modelSettings?: Record<string, ProviderModelSettingStored>
  /** 文本任务默认最大输出 tokens。<=0 / undefined 视为未配置。 */
  maxTokens?: number
  /** Haiku 档（子 agent / Task 工具默认）；为空时回落 defaultModel */
  haikuModel?: string
  /** Sonnet 档（主对话默认）；为空时回落 defaultModel */
  sonnetModel?: string
  /** Opus 档（Plan/Review 等高能力 agent）；为空时回落 defaultModel */
  opusModel?: string
  /** 模型能力类型 */
  modelType?: 'image' | 'text' | 'multimodal' | 'voice' | 'video'
  /** 图片模型供应商类型，例如 openai、apimart、openrouter、gemini、seeddance */
  imageProvider?: string | null
  /** 图片模型调用方式 */
  imageApiType?: 'sync' | 'async' | 'auto' | null
  /** 多媒体平台 adapter 种类（图片/语音/视频统一） */
  mediaProvider?: MediaProviderKind | null
  /** 多媒体调用方式（sync/async/auto） */
  mediaApiType?: MediaApiType | null
  /** 已声明支持的多媒体能力列表 */
  mediaCapabilities?: MediaCapabilityId[]
  /** 多媒体能力默认值（尺寸/语音/时长/轮询等） */
  mediaDefaults?: ProviderMediaDefaults
  /** 启用的多媒体模型 manifest 引用，用于 schema 驱动的参数面板和工具描述 */
  mediaModelRefs?: ProviderMediaModelRef[]
  /**
   * 从厂商同步到的动态参数候选（manifestId → 参数名 → 候选列表）。
   * 读取时并入对应 manifest 参数 schema 的 examples，供画布 / 快速创作等端继承。
   */
  mediaDynamicParamOptions?: MediaDynamicParamOptions
  /** 渠道「音色获取」配置（模板 + 覆盖项）。 */
  mediaVoiceCatalog?: ProviderMediaVoiceCatalogConfig
  /** 模型定时禁用时段（峰谷定价规避），持久化于 config_json.modelSchedules。 */
  modelSchedules?: ProviderModelSchedule[]
  /** 当前时刻处于定时禁用时段的模型 ID 快照（本机时区）；供 UI 置灰与「禁用中」徽标。 */
  scheduledBlockedModelIds?: string[]
  /** Keychain 引用 ID（非明文 Key）*/
  keystoreRef: string
  /** 是否为默认 Profile */
  isDefault: boolean
  /** 平台官方受管 Provider；普通 Provider 省略。 */
  managed?: boolean
  managedType?: 'newapi'
  /** 受管凭据所属 Spark 用户，防止切换账号后串用。 */
  managedOwnerUserId?: string
  credentialState?: 'ready' | 'session_conflict' | 'quota_exhausted' | 'unavailable'
  createdAt: string
}

// ─── Platform Model Subscription ─────────────────────────────────────────────

export interface PlatformModelStatus {
  bound: boolean
  providerReady: boolean
  sessionConflict: boolean
  credentialState: 'unbound' | 'ready' | 'session_conflict' | 'quota_exhausted' | 'unavailable'
  models: string[]
  message?: string
  pendingPayment?: {
    planId: number
    createdAt: number
    baselineSubscriptionId?: number
    baselineExpiresAt?: number
  }
}

export interface PlatformModelRefreshCatalogRequest {
  force?: boolean
}

export interface PlatformModelRefreshCatalogResponse {
  models: string[]
  mediaModels: string[]
  refreshed: boolean
}

export interface PlatformModelPlan {
  id: number
  title: string
  subtitle?: string
  priceAmount: number
  currency?: string
  durationValue?: number
  durationUnit?: string
  totalAmount?: number
  allowBalancePay?: boolean
}

export interface PlatformModelSubscription {
  id: number
  planId: number
  planTitle?: string
  status: string
  startsAt?: number
  expiresAt?: number
  amountTotal: number
  amountUsed: number
  nextResetTime?: number
}

export interface PlatformModelRedeemRequest {
  code: string
}
export interface PlatformModelRedeemResponse {
  benefitType: 'quota' | 'subscription'
  quotaAdded?: number
  planId?: number
  message: string
}

export interface PlatformModelPayRequest {
  planId: number
  paymentMethod: 'alipay' | 'wxpay'
}

export interface PlatformModelPayResponse {
  mode: 'browser'
  paid: boolean
}

export interface PlatformModelPurchaseLink {
  id: number
  name: string
  url: string
  description?: string
  sortOrder: number
}

export interface PlatformModelOpenPurchaseLinkRequest {
  id: number
}

export interface PlatformModelUpdatePreferencesRequest {
  modelIds: string[]
  defaultModel: string
  /** 自定义上下文窗口（tokens）；传 0 清除配置并恢复运行时默认值。 */
  contextWindow?: number
  /** 模型级上下文窗口（tokens）；未配置模型使用运行时默认值。 */
  modelContextWindows?: Record<string, number>
}

export interface PlatformModelUpdatePreferencesResponse {
  modelIds: string[]
  defaultModel: string
  contextWindow?: number
  modelContextWindows?: Record<string, number>
}

export interface PlatformModelUsageLog {
  id: number
  createdAt: number
  model: string
  promptTokens: number
  completionTokens: number
  quota: number
}

export interface PlatformModelUsage {
  walletQuota: number
  cumulativeUsedQuota: number
  /** 与 NewAPI 控制台额度展示设置一致的货币符号；TOKENS 模式为空。 */
  currencySymbol: string
  logs: PlatformModelUsageLog[]
}

export interface ProviderListRequest {
  /** 管理页面使用；普通模型选择器只返回已启用 Provider。 */
  includeDisabled?: boolean
  /** Provider 编辑界面使用；返回未过滤的完整 modelIds（被禁模型仍展示，置灰）。 */
  includeScheduledBlocked?: boolean
  /** 绕过本地 CLI 可用性检测的 5 分钟缓存立即重新探测；Onboarding「重新检测」按钮使用。 */
  forceRefreshLocalCli?: boolean
}

export interface ProviderListResponse {
  profiles: ProviderProfile[]
}

/**
 * 仅供 Provider 编辑界面按需回显当前凭据。不得并入 provider:list，
 * 避免一次性把所有明文凭据发送到 Renderer。
 */
export interface ProviderGetApiKeyRequest {
  id: string
}

export interface ProviderGetApiKeyResponse {
  apiKey: string
}

export interface ProviderCreateRequest {
  name: string
  provider: string
  defaultModel: string
  modelIds?: string[]
  /** Provider 列表和模型配置表单里展示的 LobeHub 图标配置。 */
  providerIcon?: ProviderIconConfig
  /** 兼容旧版 payload，运行时会映射到 defaultModel */
  model?: string
  apiEndpoint?: string
  /** apiEndpoint 是完整请求地址时启用：调用时不再做任何自动拼裁。 */
  apiEndpointFullUrl?: boolean
  codexApiKind?: 'chat' | 'responses' | 'embedding'
  /** 使用 Spark 执行器作为该渠道会话默认引擎；协议无法映射的渠道由表单层置灰不下发。 */
  useSparkExecutor?: boolean
  supportsMillionContext?: boolean
  /** 自定义上下文窗口（tokens）。<=0 / undefined 视为未配置；优先级高于 supportsMillionContext。 */
  contextWindow?: number
  /** 文本任务默认最大输出 tokens。<=0 / undefined 视为未配置。 */
  maxTokens?: number
  /** 档位映射：留空则回落 defaultModel */
  haikuModel?: string
  sonnetModel?: string
  opusModel?: string
  /** 模型能力类型 */
  modelType?: 'image' | 'text' | 'multimodal' | 'voice' | 'video'
  /** 图片模型供应商类型，仅 modelType=image 时使用 */
  imageProvider?: string | null
  /** 图片模型调用方式，仅 modelType=image 时使用 */
  imageApiType?: 'sync' | 'async' | 'auto' | null
  /** 多媒体平台 adapter 种类（图片/语音/视频统一） */
  mediaProvider?: MediaProviderKind | null
  /** 多媒体调用方式 */
  mediaApiType?: MediaApiType | null
  /** 已声明支持的多媒体能力列表 */
  mediaCapabilities?: MediaCapabilityId[]
  /** 多媒体能力默认值 */
  mediaDefaults?: ProviderMediaDefaults
  /** 启用的多媒体模型 manifest 引用 */
  mediaModelRefs?: ProviderMediaModelRef[]
  /** 渠道「音色获取」配置（模板 + 覆盖项）；传 null 等同于未配置。 */
  mediaVoiceCatalog?: ProviderMediaVoiceCatalogConfig | null
  /** 模型定时禁用时段；新建时随渠道一并落库 */
  modelSchedules?: ProviderModelSchedule[]
  /** 模型级设置；新建时随渠道 config 一并落库（语义同 update 同名字段）。 */
  modelSettings?: Record<string, ProviderModelSettingOverrides>
  /** 明文 API Key（主进程收到后立即存入 Keychain，不落 SQLite）*/
  apiKey: string
  isDefault?: boolean
}

export interface ProviderCreateResponse {
  profile: ProviderProfile
}

export interface ProviderAutoRouterCreateRequest {
  name: string
  config: AutoRouterConfig
  enabled?: boolean
  isDefault?: boolean
}

export interface ProviderAutoRouterUpdateRequest {
  id: string
  name?: string
  config?: AutoRouterConfig
  enabled?: boolean
  isDefault?: boolean
}

export type ProviderAutoRouterResponse = ProviderCreateResponse

/** 分流器连通性探测（管理弹层「测试分流器」；对 dispatcher 渠道发最小请求）。 */
export interface ProviderAutoRouterTestDispatcherRequest {
  /** 直接传当前编辑草稿的分流器配置（未保存也能测，渠道 id 必须已存在）。 */
  dispatcher: AutoRouterConfig['dispatcher']
}

export interface ProviderAutoRouterTestDispatcherResponse {
  ok: boolean
  latencyMs: number
  /** ok=false 时的人话失败原因（HTTP 状态 + 业务 message 摘要）。 */
  error?: string
}

/**
 * 执行器运行时健康查询（管理弹层/悬浮卡展示冻结状态）。
 * 数据来自进程内健康注册表：应用重启后清零，属观察性信息而非配置。
 */
export interface ProviderAutoRouterExecutorHealthRequest {
  /** 可选：只返回该 router 配置引用的执行器；缺省返回全部被追踪条目。 */
  routerId?: string
}

export interface ProviderAutoRouterExecutorHealthResponse {
  /** 执行器健康快照（providerId:modelId 粒度）。 */
  executors: AutoRouterExecutorHealthSnapshot[]
}

export interface ProviderUpdateRequest {
  id: string
  /** 全局可用状态；false 时从会话、画布和多媒体工具中排除。 */
  enabled?: boolean
  /** API 协议格式；切换时下发（anthropic ↔ openai），不修改则不传。 */
  provider?: 'anthropic' | 'openai'
  name?: string
  defaultModel?: string
  modelIds?: string[]
  /** Provider 列表和模型配置表单里展示的 LobeHub 图标配置；传 null 清除。 */
  providerIcon?: ProviderIconConfig | null
  /** 兼容旧版 payload，运行时会映射到 defaultModel */
  model?: string
  /** 传入 null 可清除自定义 Endpoint */
  apiEndpoint?: string | null
  /** apiEndpoint 是完整请求地址（不做自动拼裁）；始终显式下发 true/false，语义见 ProviderProfile 同名字段。 */
  apiEndpointFullUrl?: boolean
  codexApiKind?: 'chat' | 'responses' | 'embedding'
  /** 使用 Spark 执行器；显式传 false 清除（协议无法映射的渠道由表单层强制下发 false）。 */
  useSparkExecutor?: boolean
  supportsMillionContext?: boolean
  /** 自定义上下文窗口（tokens）。传 0 清除自定义；undefined 不修改；优先级高于 supportsMillionContext。 */
  contextWindow?: number
  /** 文本任务默认最大输出 tokens。传 0 清除；undefined 不修改。 */
  maxTokens?: number
  /** 档位映射：传 string 设置；传 null 清除（回落 defaultModel）；undefined 不修改 */
  haikuModel?: string | null
  sonnetModel?: string | null
  opusModel?: string | null
  /** 更新 API Key 时传入，不更新则不传 */
  apiKey?: string
  isDefault?: boolean
  /** 模型能力类型 */
  modelType?: 'image' | 'text' | 'multimodal' | 'voice' | 'video'
  /** 图片模型供应商类型，仅 modelType=image 时使用 */
  imageProvider?: string | null
  /** 图片模型调用方式，仅 modelType=image 时使用 */
  imageApiType?: 'sync' | 'async' | 'auto' | null
  /** 多媒体平台 adapter 种类；传 null 清除 */
  mediaProvider?: MediaProviderKind | null
  /** 多媒体调用方式；传 null 清除 */
  mediaApiType?: MediaApiType | null
  /** 已声明支持的多媒体能力列表；传空数组清空 */
  mediaCapabilities?: MediaCapabilityId[]
  /** 多媒体能力默认值 */
  mediaDefaults?: ProviderMediaDefaults
  /** 启用的多媒体模型 manifest 引用 */
  mediaModelRefs?: ProviderMediaModelRef[]
  /** 渠道「音色获取」配置；传 null 恢复「按厂商推断模板」。 */
  mediaVoiceCatalog?: ProviderMediaVoiceCatalogConfig | null
  /** 模型定时禁用时段；传空数组清除全部时段。 */
  modelSchedules?: ProviderModelSchedule[]
  /**
   * 模型级设置整表下发（key = modelId）：undefined 不修改；空对象清除全部。
   * 服务层负责清洗不在可用模型列表中的孤儿键；contextWindow 拆写进
   * modelContextWindows 存储（该映射同样可随本参数整表下发）。
   */
  modelSettings?: Record<string, ProviderModelSettingOverrides>
  /**
   * 模型级上下文窗口映射整表下发（key = modelId）：undefined 不修改；空对象清除全部。
   * 与 modelSettings[modelId].contextWindow 合并后落库（后者优先）；1024–10M。
   */
  modelContextWindows?: Record<string, number>
}

export interface ProviderUpdateResponse {
  profile: ProviderProfile
}

export interface ProviderDeleteRequest {
  id: string
}

export interface ProviderDeleteResponse {
  deleted: boolean
}

export interface ProviderHealthCheckRequest {
  id: string
}

export interface ProviderHealthCheckResponse {
  healthy: boolean
  latencyMs?: number
  errorMessage?: string
}

export interface ProviderConnectionTestRequest {
  /** 已保存 profile 可传 id；apiKey 留空时主进程会读取 Keychain 中的现有 key */
  id?: string
  provider: string
  apiEndpoint?: string | null
  /** apiEndpoint 是完整请求地址时启用：测试连接原样请求，不做自动拼裁。 */
  apiEndpointFullUrl?: boolean
  defaultModel: string
  codexApiKind?: 'chat' | 'responses' | 'embedding'
  apiKey?: string
}

export interface ProviderFetchedModel {
  id: string
  ownedBy?: string | null
}

export interface ProviderFetchModelsRequest {
  /** 已保存 profile 可传 id；apiKey 留空时主进程会读取 Keychain 中的现有 key */
  id?: string
  provider: string
  apiEndpoint?: string | null
  apiKey?: string
  /** 精确覆写模型列表 endpoint；为空时从 apiEndpoint 生成候选 URL */
  modelsUrl?: string | null
  /** apiEndpoint 是完整 endpoint 而非 base URL 时启用 */
  isFullUrl?: boolean
}

export interface ProviderFetchModelsResponse {
  models: ProviderFetchedModel[]
}

// ─── Provider Import/Export Channels ──────────────────────────────────────────

/**
 * `provider:export` — 内存内构造 ExportPayload（不写文件）。
 * 调用方一般会立刻跟 `provider:export-to-file` 写盘，
 * 或在 UI 里直接复制 JSON 到剪贴板。
 */
export interface ProviderExportRequest {
  /** 要导出的 profile id 列表；空数组表示导出全部 */
  ids: string[]
}

export interface ProviderExportResponse {
  payload: ProviderExportPayload
}

/**
 * `provider:import` — 直接在内存里导入 ExportPayload。
 * 主要被 `provider:import-from-file` 在读取文件后调用，
 * 也支持从剪贴板 JSON 字符串导入。
 */
export interface ProviderImportRequest {
  payload: ProviderExportPayload
  mode: ProviderImportMode
}

export interface ProviderImportResponse extends ProviderImportResult {}

/**
 * `provider:export-to-file` — 弹保存对话框并写入 .json。
 * 返回 filePath 供 UI 提示用户。
 */
export interface ProviderExportToFileRequest {
  ids: string[]
}

export interface ProviderExportToFileResponse {
  /** 实际写入路径；用户取消时为空字符串 */
  filePath: string
  /** 写入的 profile 数量（仅用于 UI 反馈）*/
  count: number
}

/**
 * `provider:import-from-file` — 弹打开对话框、读文件、解析为 payload。
 * 实际写入数据库需要再调用 `provider:import`（让 UI 走预览流程）。
 */
export interface ProviderImportFromFileRequest {}

export interface ProviderImportFromFileResponse {
  /** 用户取消时为 null */
  payload: ProviderExportPayload | null
  /** 实际读取路径（成功或失败时都填，方便 UI 提示）*/
  filePath: string
}

// ─── Workspace Channels ──────────────────────────────────────────────────────

export interface WorkspaceInfo {
  id: string
  name: string
  rootPath: string
  /**
   * 关联的画布项目 ID。普通代码项目为 null；旧版本或外部调用方未提供时可能缺省。
   *
   * 该标记由主进程根据 canvas_projects.root_path 与 workspace.root_path 的关联生成，
   * UI 不应通过目录名或项目名称猜测画布项目。
   */
  canvasProjectId?: string | null
  /**
   * 项目默认 Agent ID。null 表示未设置（新建会话回落全局偏好）。
   * 旧版本主进程未提供时可能缺省，调用方按 null 处理；
   * 悬空 ID（Agent 已删除/禁用）由消费方视为未设置。
   */
  defaultAgentId?: string | null
  /**
   * 项目可用 Agent 白名单（聊天/画布选择器过滤用）。
   * null 或空数组表示未绑定（显示全部启用 Agent）；
   * 平台默认助手始终可用，不受白名单限制。
   * 旧版本主进程未提供时可能缺省，调用方按 null 处理。
   */
  allowedAgentIds?: string[] | null
  pinnedAt: string | null
  archivedAt: string | null
  createdAt: string
  updatedAt: string
  /** 该 workspace 为 git worktree 时的元数据，否则 null */
  worktreeMeta: {
    baseRepoRoot: string
    branch: string
    baseBranch: string
    baseWorkspaceId?: string
  } | null
}

export interface WorkspaceOpenRequest {
  /** 打开已有目录 */
  rootPath?: string
  /** 新建空白 Workspace */
  create?: {
    name: string
    rootPath: string
  }
}

export interface WorkspaceOpenResponse {
  workspace: WorkspaceInfo
}

export interface WorkspaceGetCurrentRequest {}

export interface WorkspaceGetCurrentResponse {
  workspace: WorkspaceInfo | null
}

export interface WorkspaceListRequest {
  includeArchived?: boolean
  limit?: number
  offset?: number
}

export interface WorkspaceListResponse {
  workspaces: WorkspaceInfo[]
  total: number
}

export interface WorkspaceUpdateRequest {
  workspaceId: string
  name?: string
  pinned?: boolean
  archived?: boolean
  /** 项目默认 Agent：Agent ID 或 null（清除，回落全局默认）；缺省表示不改动 */
  defaultAgentId?: string | null
  /** 项目可用 Agent 白名单：Agent ID 数组；null 或空数组=清除白名单；缺省表示不改动 */
  allowedAgentIds?: string[] | null
}

export interface WorkspaceUpdateResponse {
  workspace: WorkspaceInfo
}

export interface WorkspaceDeleteRequest {
  workspaceId: string
}

export interface WorkspaceDeleteResponse {
  deleted: boolean
  deletedSessionIds: string[]
}

export interface WorkspaceOpenFolderRequest {
  workspaceId: string
  /** Resolve a no-project workspace to this session's isolated child directory. */
  sessionId?: SessionId
}

export interface WorkspaceOpenFolderResponse {
  opened: boolean
}

export interface WorkspaceCloseRequest {
  workspaceId: string
}

export interface WorkspaceCloseResponse {
  closed: boolean
}

export interface WorkspaceTreeEntry {
  name: string
  path: string
  type: 'file' | 'directory' | 'symlink'
  depth: number
  extension?: string
  childrenCount?: number
}

export interface WorkspaceListDirectoryRequest {
  workspaceId: string
  /** Resolve a no-project workspace to this session's isolated child directory. */
  sessionId?: SessionId
  path?: string
  maxDepth?: number
  /** Include commonly excluded dependency/build directories. `.git` remains hidden. */
  includeIgnoredDirectories?: boolean
}

export interface WorkspaceListDirectoryResponse {
  entries: WorkspaceTreeEntry[]
}

export interface WorkspaceListBranchesRequest {
  workspaceId: string
}

export interface WorkspaceGitBranch {
  name: string
  kind: 'local' | 'remote' | 'tag'
  updatedAt: number
}

export type GitRuntimeSource = 'override' | 'system' | 'bundled'

export type WorkspaceGitFailureCode =
  | 'GIT_OPERATION_FAILED'
  | 'GIT_OPERATION_OUTCOME_UNKNOWN'
  | 'AUTH_REQUIRED'

export type WorkspaceGitState =
  | {
      kind: 'ready'
      repositoryKind: 'worktree' | 'bare'
      runtimeSource: GitRuntimeSource
      runtimeVersion: string
    }
  | { kind: 'not_repository' }
  | { kind: 'runtime_unavailable'; code: 'GIT_RUNTIME_UNAVAILABLE'; message: string }
  | { kind: 'failed'; code: WorkspaceGitFailureCode; message: string }

export interface WorkspaceListBranchesResponse {
  state: WorkspaceGitState
  currentBranch: string | null
  /** true 时 currentBranch 为分离头指针指向的 tag 名或短 SHA，而非分支名。 */
  detachedHead?: boolean
  branches: string[]
  branchDetails?: WorkspaceGitBranch[]
}

export interface WorkspaceSwitchBranchRequest {
  workspaceId: string
  branch: string
}

export interface WorkspaceSwitchBranchResponse {
  state: WorkspaceGitState
  currentBranch: string
  detachedHead?: boolean
  branches: string[]
  branchDetails?: WorkspaceGitBranch[]
}

export interface WorkspaceCheckoutTagRequest {
  workspaceId: string
  tag: string
  /** 提供时从该 tag 创建并检出此新分支；缺省直接检出 tag（进入分离头指针）。 */
  createBranch?: string
}

export interface WorkspaceCheckoutTagResponse {
  currentBranch: string
  detachedHead?: boolean
  branches: string[]
  branchDetails?: WorkspaceGitBranch[]
}

export interface WorkspaceFetchBranchesRequest {
  workspaceId: string
}

export interface WorkspaceFetchBranchesResponse extends WorkspaceListBranchesResponse {
  fetched: true
}

export interface WorkspaceGitFileChange {
  path: string
  status: string
  staged: boolean
  unstaged: boolean
  untracked: boolean
  additions: number
  deletions: number
}

export interface WorkspaceGitStatusRequest {
  workspaceId: string
  /** Resolve a no-project workspace to this session's isolated child directory. */
  sessionId?: SessionId
}

export interface WorkspaceGitStashEntry {
  index: number
  selector: string
  hash: string
  date: string | null
  message: string
}

export interface WorkspaceGitStatusResponse {
  state: WorkspaceGitState
  /** Compatibility field: error states are null, not false. */
  isGitRepo: boolean | null
  currentBranch: string | null
  /** true 时 currentBranch 为分离头指针指向的 tag 名或短 SHA，而非分支名。 */
  detachedHead?: boolean
  branches: string[]
  branchDetails?: WorkspaceGitBranch[]
  ahead: number
  behind: number
  additions: number
  deletions: number
  changedFiles: number
  stagedFiles: number
  unstagedFiles: number
  untrackedFiles: number
  hasRemote: boolean
  remoteName: string | null
  remoteBranch: string | null
  /**
   * 当前分支是否已配置上游分支（@{u}）。
   * false 表示本地新分支尚未发布到远端；remoteBranch 此时是兜底的远端默认分支，不能当作发布目标。
   */
  branchHasUpstream?: boolean
  pullRequestUrl: string | null
  stashEntries: WorkspaceGitStashEntry[]
  files: WorkspaceGitFileChange[]
}

export interface WorkspaceGitCheckIgnoreRequest {
  workspaceId: string
  paths: string[]
}

export interface WorkspaceGitCheckIgnoreResponse {
  ignoredPaths: string[]
}

export interface WorkspaceGitCommitRequest {
  workspaceId: string
  message: string
  includeUnstaged?: boolean
  push?: boolean
  /**
   * 路径级提交：仅提交这些文件/目录的变更（pathspec-only commit）。
   * 缺省或 undefined 时维持原有全量语义（includeUnstaged 控制 git add -A）。
   * 空数组视为非法，由主进程拒绝。
   */
  paths?: string[]
}

export interface WorkspaceGitCommitResponse {
  committed: boolean
  pushed: boolean
  commitSha: string | null
  status: WorkspaceGitStatusResponse
}

export interface WorkspaceGitPushRequest {
  workspaceId: string
}

export interface WorkspaceGitPushResponse {
  pushed: boolean
  status: WorkspaceGitStatusResponse
}

export interface WorkspaceGitSyncRequest {
  workspaceId: string
}

export interface WorkspaceGitSyncResponse {
  synchronized: boolean
  /** 无 upstream 的新分支直接推送；有 upstream 时先拉取再推送。 */
  mode: 'push' | 'pull-push'
  status: WorkspaceGitStatusResponse
}

export interface WorkspaceGitPullRequest {
  workspaceId: string
}

export interface WorkspaceGitPullResponse {
  pulled: boolean
  status: WorkspaceGitStatusResponse
}

export interface WorkspaceGitFileDiffRequest {
  workspaceId: string
  path: string
  untracked?: boolean
  /** 指定提交时读取该提交相对于父提交的文件 diff；缺省读取工作区当前 diff。 */
  commitHash?: string
}

export interface WorkspaceGitFileDiffResponse {
  diff: string
  isBinary: boolean
}

/** 代码面板「提交板块」的一条提交记录 */
export interface WorkspaceGitCommitEntry {
  /** 完整 hash（与未推送集合比对用） */
  hash: string
  shortHash: string
  subject: string
  authorName: string
  /** ISO 8601 时间 */
  date: string
  /** 尚未推送到上游（无上游分支时恒为 false） */
  unpushed: boolean
  /** 提交信息正文（subject 之后的部分，无正文时缺省） */
  body?: string | undefined
  /** 作者邮箱（缺失时缺省） */
  authorEmail?: string | undefined
  /** git 装饰引用（%D，如 `HEAD -> master, origin/master, tag: v1.0`，无装饰时缺省） */
  refs?: string | undefined
}

/** 提交详情中的一个文件变更。rename/copy 时 previousPath 为变更前路径。 */
export interface WorkspaceGitCommitFile {
  path: string
  status: string
  previousPath?: string | undefined
}

export interface WorkspaceGitCommitFilesRequest {
  workspaceId: string
  hash: string
}

export interface WorkspaceGitCommitFilesResponse {
  files: WorkspaceGitCommitFile[]
}

export interface WorkspaceGitLogRequest {
  workspaceId: string
  /** 返回最近 N 条，缺省 100，上限 500 */
  limit?: number
}

export interface WorkspaceGitLogResponse {
  commits: WorkspaceGitCommitEntry[]
}

export interface WorkspaceGitFileHistoryRequest {
  workspaceId: string
  path: string
  /** 返回最近 N 条，缺省 100，上限 500。 */
  limit?: number
}

export interface WorkspaceGitFileHistoryEntry extends WorkspaceGitCommitEntry {
  /** 该提交中该文件实际使用的路径；重命名前的提交可能与当前路径不同。 */
  path: string
}

export interface WorkspaceGitFileHistoryResponse {
  commits: WorkspaceGitFileHistoryEntry[]
}

export interface WorkspaceGitStageRequest {
  workspaceId: string
  /** 暂存指定路径；缺省或空数组 = 暂存全部（git add -A） */
  paths?: string[]
}

export interface WorkspaceGitStageResponse {
  status: WorkspaceGitStatusResponse
}

export interface WorkspaceGitUnstageRequest {
  workspaceId: string
  /** 取消暂存指定路径；缺省或空数组 = 取消全部暂存 */
  paths?: string[]
}

export interface WorkspaceGitUnstageResponse {
  status: WorkspaceGitStatusResponse
}

export interface WorkspaceGitStashPushRequest {
  workspaceId: string
  message?: string
  /** 连同未跟踪文件一起贮藏（-u），缺省 false */
  includeUntracked?: boolean
}

export interface WorkspaceGitStashPushResponse {
  status: WorkspaceGitStatusResponse
}

export interface WorkspaceGitStashPopRequest {
  workspaceId: string
  /** stash 选择器，如 stash@{0} */
  selector: string
}

export interface WorkspaceGitStashPopResponse {
  status: WorkspaceGitStatusResponse
}

export interface WorkspaceGitStashDropRequest {
  workspaceId: string
  selector: string
}

export interface WorkspaceGitStashDropResponse {
  status: WorkspaceGitStatusResponse
}

export interface WorkspaceGitDiscardRequest {
  /** 路径级丢弃；破坏性操作，空数组由主进程拒绝 */
  workspaceId: string
  paths: string[]
}

export interface WorkspaceGitDiscardResponse {
  status: WorkspaceGitStatusResponse
}

export interface WorkspaceCreateBranchRequest {
  workspaceId: string
  branch: string
}

export interface WorkspaceCreateBranchResponse {
  state: WorkspaceGitState
  currentBranch: string
  branches: string[]
  branchDetails?: WorkspaceGitBranch[]
  status: WorkspaceGitStatusResponse
}

export interface WorktreeInfo {
  path: string
  branch: string | null
  head: string
  isMain: boolean
  isCurrent: boolean
  isMerged: boolean
  workspaceId?: string
  sessionTitle?: string
}

export interface WorkspaceListWorktreesRequest {
  workspaceId: string
}
export interface WorkspaceListWorktreesResponse {
  state: WorkspaceGitState
  isGitRepo: boolean | null
  baseBranch: string | null
  /** 主仓库根的绝对路径；合并需在主仓库执行（base 分支无法在子 worktree 检出） */
  baseRepoRoot: string | null
  worktrees: WorktreeInfo[]
}

export interface WorkspaceCreateWorktreeRequest {
  baseWorkspaceId: string
  /** 显式分支名；留空则由 LLM 根据 taskText 生成（回退到任务 slug / 时间戳） */
  branch?: string
  baseBranch?: string
  /** 任务描述（通常是首条消息），用于 LLM 生成分支名 */
  taskText?: string
  /** 用于生成分支名的 provider profile 与模型（解析 API key/endpoint） */
  providerProfileId?: string
  model?: string
}
export interface WorkspaceCreateWorktreeResponse {
  workspace: WorkspaceInfo
}

export interface WorkspaceRemoveWorktreeRequest {
  workspaceId: string
  force?: boolean
}
export interface WorkspaceRemoveWorktreeResponse {
  removed: boolean
}

// ─── Dialog Channels ────────────────────────────────────────────────────────

export interface DialogOpenDirectoryRequest {
  title?: string
  defaultPath?: string
}

export interface DialogOpenDirectoryResponse {
  canceled: boolean
  filePath?: string
}

export interface DialogOpenFileRequest {
  title?: string
  defaultPath?: string
  multiple?: boolean
  /**
   * 允许在同一个对话框里同时选择「文件」和「目录」。
   * 开启时 properties 会带上 'openDirectory'（macOS 原生支持混选）。
   * 用于「添加相关文件或目录」这类需要目录引用的场景。
   */
  allowDirectories?: boolean
  filters?: Array<{ name: string; extensions: string[] }>
}

export interface DialogOpenFileResponse {
  canceled: boolean
  filePath?: string
  filePaths?: string[]
}

export interface DialogSaveFileRequest {
  title?: string
  defaultPath?: string
  filters?: Array<{ name: string; extensions: string[] }>
}

export interface DialogSaveFileResponse {
  canceled: boolean
  filePath?: string
}

export interface FileWriteTextRequest {
  path: string
  content: string
  /**
   * 写入编码（可选）。传 file:read 返回的 encoding 可按原编码写回，避免保存后
   * 非 UTF-8 文件（如 GBK/GB18030）被静默转码；缺省按 utf-8 写入（旧行为）。
   */
  encoding?: string
}

export interface FileWriteTextResponse {
  success: boolean
}

export interface FileReadTextRequest {
  path: string
}

export interface FileReadTextResponse {
  content: string
}

export interface ClipboardWriteTextRequest {
  text: string
}

export interface ClipboardWriteTextResponse {
  success: boolean
}

// ─── App Paths Channels ──────────────────────────────────────────────────────

export interface AppGetTempProjectDirRequest {}

export interface AppGetTempProjectDirResponse {
  tempDir: string
}

export interface AppGetStorageStatsRequest {}

export interface AppGetStorageStatsResponse {
  userDataPath: string
  projectsDir: string
  canvasProjectsRoot: string
  databasePath: string
  databaseBytes: number
  cacheBytes: number
  projectsBytes: number
  /** 应用级持久附件目录（粘贴长文本等会话引用资源）大小 */
  attachmentsDir: string
  attachmentsBytes: number
  canvasProjectsBytes: number
  /** 本地文件日志目录（app.getPath('logs')）大小 */
  logsPath: string
  logsBytes: number
  totalBytes: number
}

export interface AppClearCacheRequest {
  /** 是否同时清空临时项目目录下不再被任何 workspace 引用的孤儿目录。默认 false */
  pruneOrphanProjects?: boolean
  /** 是否清空本地文件日志（main.log 及轮转文件）。默认 false */
  clearLogs?: boolean
  /**
   * 是否清除已累积的 turn_prompt_snapshot 大字段（systemPromptSections /
   * userMessage / runtimeLoadStatus），仅保留续会话所需元数据。默认 false。
   */
  clearRuntimeSnapshots?: boolean
}

export interface AppClearCacheResponse {
  clearedBytes: number
  clearedCache: boolean
  clearedOrphanProjects: boolean
  /** 是否已清空本地文件日志 */
  clearedLogs: boolean
  /** 本次清除的 turn_prompt_snapshot 事件行数（仅大字段被清空，行本身保留） */
  prunedSnapshotRows: number
}

export interface AppOpenDataDirRequest {}

export interface AppOpenDataDirResponse {
  opened: boolean
}

// ─── Rules Channels ─────────────────────────────────────────────────────────

export type RuleScope = 'system' | 'team' | 'user' | 'project' | 'session'

export interface RuleItem {
  id: string
  scope: RuleScope
  scopeRef: string | null
  name: string
  content: string
  priority: number
  enabled: boolean
  createdAt: string
  updatedAt: string
}

export interface RulesListRequest {
  scope?: RuleScope
  scopeRef?: string
}

export interface RulesListResponse {
  rules: RuleItem[]
}

export interface RulesCreateRequest {
  scope: RuleScope
  scopeRef?: string
  name: string
  content: string
  priority?: number
  enabled?: boolean
}

export interface RulesCreateResponse {
  rule: RuleItem
}

export interface RulesUpdateRequest {
  id: string
  name?: string
  content?: string
  priority?: number
  enabled?: boolean
}

export interface RulesUpdateResponse {
  rule: RuleItem
}

export interface RulesDeleteRequest {
  id: string
}

export interface RulesDeleteResponse {
  success: boolean
}

export type RuleConflictStrategy = 'override' | 'merge'

export interface RulesComposeRequest {
  scopes?: RuleScope[]
  scopeRefs?: Partial<Record<RuleScope, string>>
  conflictStrategy?: RuleConflictStrategy
}

export interface ComposedRuleItem {
  id: string
  name: string
  content: string
  priority: number
  sourceScope: RuleScope
  overrode: boolean
}

export interface RulesComposeResponse {
  rules: ComposedRuleItem[]
  prompt: string
  includedScopes: RuleScope[]
}

// ─── Permission Channels ─────────────────────────────────────────────────────

export type PermissionMode = 'allow' | 'ask' | 'ask-twice' | 'deny'
export type PermissionDecisionScope = 'project' | 'global'

// Tool approval flow (main → renderer push, then renderer → main respond)
export interface PermissionApprovalRequest {
  requestId: string
  /** 请求创建时间（ISO；移动端桥接等无推送通道的端据此展示与排序） */
  createdAt?: string
  /** Session turn that produced this approval; used to route remote approvals safely. */
  turnId?: string
  /** Claude SDK control_request id, retained for out-of-band audit/correlation. */
  sdkRequestId?: string
  sessionId: string
  toolName: string
  action: string
  toolInput: Record<string, unknown>
  riskLevel: 'low' | 'medium' | 'high'
  projectId?: string
  workspaceIds?: string[]
  persistentScopes: PermissionDecisionScope[]
  /**
   * 高危询问（Claude SDK 0.3.278+）：弹卡默认聚焦拒绝、不得预选批准。
   * 渲染端渲染批准选项时应把焦点放在拒绝按钮上。
   */
  defaultToNo?: boolean
  /**
   * 高危询问（Claude SDK 0.3.278+）：本次询问不得提供「不再询问」持久选项。
   * 主进程已同步收窄 persistentScopes；此字段供渲染端隐藏持久化 UI 的双保险。
   */
  suppressAlwaysAllowRule?: boolean
  /**
   * MCP 工具调用的来源徽标（Claude SDK 0.3.278+）：source 是配置来源
   * （'sdk' 为 SDK 注册的可信来源），name 是配置键名（不可信文本，展示前转义）。
   * 非 MCP 工具或缺省时不展示。
   */
  mcpServer?: {
    name: string
    source: string
  }
}

/**
 * 一条审批请求已经有结果、渲染端应当收起卡片。
 *
 * `reason` 决定 UI 表现。超时按拒绝处理；取消与远程决定需要收起卡片。
 */
export interface PermissionApprovalResolved {
  requestId: string
  sessionId: string
  reason: 'timeout' | 'cancelled' | 'remote-approved' | 'remote-denied'
  /** 超时阈值（毫秒），供 UI 说明「等待超过 N 分钟」 */
  timeoutMs?: number
  /** 触发审批的工具名，供主进程写时间线记录、渲染端展示更具体的提示 */
  toolName?: string
}

export type PermissionApprovalDecision =
  | 'allow-once'
  | 'allow-session'
  | 'allow-project'
  | 'allow-global'
  | 'deny'
  | 'deny-session'
  | 'deny-project'
  | 'deny-global'

export interface PermissionApprovalRespondRequest {
  requestId: string
  decision: PermissionApprovalDecision
}
export interface PermissionApprovalRespondResponse {
  ok: boolean
}

export interface PermissionProfileItem {
  id: string
  name: string
  sandboxLevel: number
  isBuiltin: boolean
  rules: PermissionRuleItem[]
}

export interface PermissionRuleItem {
  id: string
  profileId: string
  action: string
  scope: string
  mode: PermissionMode
  sortOrder: number
}

export interface PermissionListProfilesRequest {}
export interface PermissionListProfilesResponse {
  profiles: PermissionProfileItem[]
  activeProfileId: string
}

export interface PermissionCreateProfileRequest {
  name: string
  sandboxLevel?: number
}
export interface PermissionCreateProfileResponse {
  profile: PermissionProfileItem
}

export interface PermissionDeleteProfileRequest {
  id: string
}
export interface PermissionDeleteProfileResponse {
  success: boolean
}

export interface PermissionUpdateRuleRequest {
  profileId: string
  action: string
  mode: PermissionMode
}
export interface PermissionUpdateRuleResponse {
  rule: PermissionRuleItem
}

export interface PermissionSetActiveProfileRequest {
  profileId: string
}
export interface PermissionSetActiveProfileResponse {
  activeProfileId: string
}

// ─── Model Channels ──────────────────────────────────────────────────────────

export interface ModelProfile {
  id: string
  providerId: string
  name: string
  configJson: string
  enabled: boolean
  createdAt: string
  updatedAt: string
}

export interface ModelListRequest {
  providerId?: string
}

export interface ModelListResponse {
  models: ModelProfile[]
}

export interface ModelCreateRequest {
  providerId: string
  name: string
  configJson?: string
}

export interface ModelCreateResponse {
  model: ModelProfile
}

export interface ModelUpdateRequest {
  id: string
  name?: string
  configJson?: string
  enabled?: boolean
}

export interface ModelUpdateResponse {
  model: ModelProfile
}

export interface ModelDeleteRequest {
  id: string
}

export interface ModelDeleteResponse {
  deleted: boolean
}

// ─── MCP Channels ───────────────────────────────────────────────────────────

export interface McpServerItem {
  id: string
  scope: string
  name: string
  configJson: string
  enabled: boolean
  createdAt: string
  updatedAt: string
}

export interface McpListRequest {
  scope?: string
}

export interface McpListResponse {
  servers: McpServerItem[]
}

export interface McpCreateRequest {
  scope: string
  name: string
  configJson: string
  enabled?: boolean
}

export interface McpCreateResponse {
  server: McpServerItem
}

export interface McpUpdateRequest {
  id: string
  name?: string
  configJson?: string
  enabled?: boolean
}

export interface McpUpdateResponse {
  server: McpServerItem
}

export interface McpDeleteRequest {
  id: string
}

export interface McpDeleteResponse {
  success: boolean
}

// ─── MCP Gateway Channels (Lifecycle) ──────────────────────────────────────

export interface McpStartServerRequest {
  serverId: string
}

export interface McpStartServerResponse {
  started: boolean
  toolCount: number
}

export interface McpStopServerRequest {
  serverId: string
}

export interface McpStopServerResponse {
  stopped: boolean
}

export interface McpServerStatusRequest {
  serverId: string
}

export interface McpServerStatusResponse {
  connected: boolean
  toolCount: number
  error?: string
  authStatus?: 'unconfigured' | 'needs-auth' | 'authorizing' | 'authorized' | 'failed'
}

export interface McpAuthorizeRequest {
  serverId: string
}
export interface McpAuthorizeResponse {
  authorized: boolean
}
export interface McpDeauthorizeRequest {
  serverId: string
}
export interface McpDeauthorizeResponse {
  deauthorized: boolean
}
export interface McpAuthStatusRequest {
  serverId: string
}
export interface McpAuthStatusResponse {
  status: 'unconfigured' | 'needs-auth' | 'authorizing' | 'authorized' | 'failed'
}

export interface McpServerToolsRequest {
  serverId: string
}

export interface McpServerToolsResponse {
  tools: Array<{
    name: string
    description: string
    /** 工具入参 JSON Schema（已连接服务器才有）；工作流工具节点据此渲染参数表单。 */
    inputSchema?: {
      type: 'object'
      properties: Record<string, unknown>
      required?: string[]
    }
  }>
}

export interface WorkflowPlatformToolsRequest {}

export interface WorkflowPlatformToolsResponse {
  tools: Array<{
    /** 运行时标识：工具包工具为 `packageId/toolName`，自定义工具为其 id。 */
    name: string
    title: string
    description: string
    source: 'package' | 'custom'
    /** package 源：所属工具包显示名（前端下拉分组展示用）。 */
    packageName?: string
    /** 工具入参 JSON Schema；工作流工具节点据此渲染参数表单。 */
    inputSchema?: {
      type: 'object'
      properties: Record<string, unknown>
      required?: string[]
    }
  }>
}

// ─── Toolchain Inventory（设置 → 工具链，只读清单） ─────────────────────────

/**
 * 引擎口径的适配器种类（与 agent-runtime 的 EngineKind 对齐）：
 * 'claude-sdk' 同时覆盖历史 adapter 值 'claude'（resolveEngineKind 已归并）。
 */
export type ToolchainAdapterKind = 'claude-sdk' | 'codex' | 'spark'

export interface ToolchainInventoryTool {
  /** 会话内真实调用名（SDK 内置为原名；MCP 工具为 mcp__server__tool 全名）。 */
  name: string
  /** spark 引擎下的映射名（snake_case，仅 SDK 内置工具组提供；无映射时不带该字段）。 */
  sparkEngineName?: string
  description?: string
  /** 是否处于 spark 引擎免审批白名单（allowedTools，只读工具直通车）。 */
  autoApproved?: boolean
}

export type ToolchainGroupKind =
  | 'sdk-builtin'
  | 'platform-server'
  | 'mcp-extension'
  | 'unified-catalog'

export interface ToolchainInventoryGroup {
  key: string
  title: string
  kind: ToolchainGroupKind
  /** 该组工具在哪些引擎下可用（引擎差异是清单的核心信息）。 */
  adapters: ToolchainAdapterKind[]
  /** 引擎差异/命名差异说明（如 codex 不消费 SDK 工具名）。 */
  adapterNote?: string
  /** 条件挂载说明（如仅语音绑定会话、仅画布会话、受设置开关控制）。 */
  mountNote?: string
  /** MCP 扩展组的连接状态；非 MCP 组不带该字段。 */
  serverStatus?: 'connected' | 'not-connected' | 'disabled'
  /** 统一目录组的来源细分（custom-tool / tool-package / connector）。 */
  sourceKind?: 'custom-tool' | 'tool-package' | 'connector'
  toolCount: number
  tools: ToolchainInventoryTool[]
}

export interface ToolchainInventoryRequest {}

export interface ToolchainInventoryResponse {
  groups: ToolchainInventoryGroup[]
  generatedAt: string
}

// ─── Workflow Run History（历史运行回看） ────────────────────────────────────

export interface WorkflowRunsRequest {
  workflowId: string
  limit?: number
}

/** 运行列表摘要项：不含 graph/执行记录等重负载，计数由 IPC 层解析后给出。 */
export interface WorkflowRunSummaryItem {
  id: string
  sessionId: string
  status: 'working' | 'completed' | 'failed' | 'canceled'
  objective: string
  startedAt: string
  endedAt: string | null
  updatedAt: string
  completedCount: number
  skippedCount: number
  failedNodeId: string | null
}

export interface WorkflowRunsResponse {
  runs: WorkflowRunSummaryItem[]
}

export interface WorkflowRunDetailRequest {
  runId: string
}

/** 单次运行详情：节点明细复用 workflow_progress 的 WorkflowProgressNode，历史回看与实时进度渲染一致。 */
export interface WorkflowRunDetail {
  id: string
  sessionId: string
  workflowId: string
  status: 'working' | 'completed' | 'failed' | 'canceled'
  objective: string
  startedAt: string
  endedAt: string | null
  nodes: WorkflowProgressNode[]
}

export interface WorkflowRunDetailResponse {
  run: WorkflowRunDetail | null
}

// ─── Workflow Test Run（编辑器内试跑） ──────────────────────────────────────

export interface WorkflowTestRunRequest {
  workflowId: string
  /** 试跑目标，会作为触发 turn 的用户消息（workflow_run 模式下即工具的 objective）。 */
  objective?: string
}

export interface WorkflowTestRunResponse {
  sessionId: string
  /** 本次试跑实际使用的 agent（已绑定该工作流则复用，否则为试跑新建）。 */
  agentId: string
  agentName: string
  /** 是否为本次试跑新建的临时 agent（复用已有绑定时为 false）。 */
  createdAgent: boolean
}

// ─── Skill Channels ─────────────────────────────────────────────────────────

export interface SkillItem {
  id: string
  scope: string
  name: string
  version: string
  rootPath: string
  manifestJson: string
  enabled: boolean
  createdAt: string
  updatedAt: string
}

export type RuntimeConfigScope = 'system' | 'agent' | 'project' | 'session'

export interface LocalSkillCandidate {
  id: string
  name: string
  description: string
  source: 'claude' | 'codex' | 'agents' | 'bundled' | 'linked' | 'custom'
  rootPath: string
  skillFilePath: string
  installed: boolean
  localSkillId?: string
}

export interface PromptLayerValue {
  enabled: boolean
  content: string
}

/** 单条环境变量：键名 / 键值 / 描述。键值为真实值（仅本机存储），脱敏只发生在注入提示词时。 */
export interface EnvVarItem {
  key: string
  value: string
  description?: string
}

/** 某一层级（项目/会话）的环境变量集合。 */
export interface EnvVarLayerValue {
  enabled: boolean
  vars: EnvVarItem[]
}

export interface SkillListRequest {
  scope?: string
  /**
   * 会话 ID：传入时会解析该会话绑定的工作区，额外扫描项目级技能目录
   * （.claude/.codex/.cursor 等 skills 目录），随 projectSkills 返回。
   */
  sessionId?: string
}

/** 项目级技能摘要（来自项目技能目录实时扫描，非数据库登记） */
export interface ProjectSkillSummaryItem {
  id: string
  name: string
  description: string
}

export interface SkillListResponse {
  skills: SkillItem[]
  /** 项目级技能（仅请求携带 sessionId 时返回；同名技能已按目录优先级去重） */
  projectSkills?: ProjectSkillSummaryItem[]
}

export interface SkillCreateRequest {
  id: string
  scope: string
  name: string
  version: string
  rootPath: string
  manifestJson: string
  enabled?: boolean
}

export interface SkillCreateResponse {
  skill: SkillItem
}

export interface SkillUpdateRequest {
  id: string
  name?: string
  version?: string
  rootPath?: string
  manifestJson?: string
  enabled?: boolean
}

export interface SkillUpdateResponse {
  skill: SkillItem
}

export interface SkillDeleteRequest {
  id: string
}

export interface SkillDeleteResponse {
  success: boolean
}

// ─── Skill Extended Channels ────────────────────────────────────────────

/** Skill 参数定义 */
export interface SkillParameterDef {
  name: string
  type: 'string' | 'number' | 'boolean' | 'select'
  label: string
  description?: string
  defaultValue?: unknown
  options?: Array<{ label: string; value: string }>
  required?: boolean
}

/** Skill 详情（含定义） */
export interface SkillDetailInfo {
  item: SkillItem
  definition: {
    id: string
    name: string
    description: string
    version: string
    author: string
    category: string
    icon?: string
    tags: string[]
    systemPrompt: string
    requiredTools: string[]
    parameters: SkillParameterDef[]
  } | null
  builtin: boolean
}

export interface SkillDetailRequest {
  id: string
}

export interface SkillDetailResponse {
  detail: SkillDetailInfo | null
}

// ─── Skill Files（技能详情页：文件树 / 预览 / 编辑） ─────────────────────

/** 技能目录内的文件树节点 */
export interface SkillFileNode {
  /** 相对技能根目录的 posix 路径，如 "SKILL.md"、"references/docs.md" */
  path: string
  /** 文件 / 目录名 */
  name: string
  type: 'file' | 'directory'
  /** 文件字节数（目录不返回） */
  size?: number
  /** 子节点（仅目录可能非空） */
  children?: SkillFileNode[]
}

export interface SkillFilesRequest {
  id: string
}

export interface SkillFilesResponse {
  /** 技能磁盘根目录；纯代码内置技能（builtin:// 虚拟记录）为 null */
  rootPath: string | null
  /** 目录优先、名称排序后的文件树 */
  files: SkillFileNode[]
  /** 是否只读（内置技能不可编辑） */
  readOnly: boolean
  /** 只读原因，供 UI 直接提示 */
  readOnlyReason?: string
  /** 文件数量过多被截断（仅展示部分） */
  truncated?: boolean
  /** 目录不存在 / 读取失败时的提示 */
  error?: string
}

export interface SkillReadFileRequest {
  id: string
  /** 相对技能根目录的 posix 路径 */
  path: string
}

export interface SkillReadFileResponse {
  content: string
  /** 文件字节数 */
  size: number
  /** 超过单文件上限，内容已截断 */
  truncated?: boolean
  /** 二进制 / 不支持的文本编码等，内容为空 */
  error?: string
}

export interface SkillWriteFileRequest {
  id: string
  path: string
  content: string
}

export interface SkillWriteFileResponse {
  success: boolean
  /** 写入后的字节数 */
  size: number
  error?: string
}

export interface SkillToggleRequest {
  id: string
}

export interface SkillToggleResponse {
  skill: SkillItem
}

export interface SkillSearchRequest {
  query: string
}

export interface SkillSearchResponse {
  skills: SkillItem[]
}

export interface SkillExecuteRequest {
  skillId: string
  params?: Record<string, unknown>
}

export interface SkillExecuteResponse {
  systemPrompt: string
  requiredTools: string[]
}

// ─── Skill Registry Channels (Skill Store) ─────────────────────────────────

/** 远程市场中的 Skill 条目 */
export interface RemoteSkillItem {
  /** 市场 ID（带前缀，如 "skillsmp:xxx"）*/
  id: string
  name: string
  description: string
  version: string
  author: string
  registryId: string
  registryName: string
  category: string
  tags: string[]
  rating: number
  downloadCount: number
  homepageUrl?: string
  manifestUrl: string
  iconUrl?: string
  /** 是否已安装到本地 */
  installed: boolean
  /** 安装后的本地 ID */
  localId?: string
}

/** Skill 市场源配置 */
export interface SkillRegistry {
  id: string
  name: string
  description: string
  iconUrl?: string
  apiBaseUrl: string
  enabled: boolean
  type: 'remote' | 'local'
  localPath?: string
  lastSyncAt?: string
  createdAt: string
  updatedAt: string
}

export interface SkillRegistryListRequest {}

export interface SkillRegistryListResponse {
  registries: SkillRegistry[]
}

export interface SkillRegistryUpdateRequest {
  id: string
  enabled?: boolean
  configJson?: string
}

export interface SkillRegistryUpdateResponse {
  registry: SkillRegistry
}

export interface SkillRegistrySearchRequest {
  query: string
  registryId?: string
  category?: string
  limit?: number
  offset?: number
}

export interface SkillRegistrySearchResponse {
  skills: RemoteSkillItem[]
  total: number
}

/** SkillHub 子分区：推荐精选（/api/v1/showcase/recommended）/ 下载热榜（/api/skills?sortBy=downloads） */
export type SkillHubShowcaseSection = 'recommended' | 'hot_downloads'

export interface SkillRegistryFeaturedRequest {
  registryId?: string
  limit?: number
  /** 仅 SkillHub 等支持多子分区的市场使用；其他市场忽略 */
  section?: SkillHubShowcaseSection
  /** 分类 key（如 SkillHub 的 office-efficiency / content-creation）；非空时透传给后端 */
  category?: string
}

export interface SkillRegistryFeaturedResponse {
  skills: RemoteSkillItem[]
}

export interface SkillRegistryInstallRequest {
  remoteSkillId: string
  registryId: string
}

export interface SkillRegistryInstallResponse {
  skill: SkillItem
}

export interface SkillRegistryUninstallRequest {
  localSkillId: string
}

export interface SkillRegistryUninstallResponse {
  success: boolean
}

export interface SkillRegistryCategoriesRequest {
  registryId: string
}

export interface SkillRegistryCategoryItem {
  /** 分类 key（透传给后端做过滤，如 office-efficiency） */
  key: string
  /** 分类显示名（中文 / 英文，按后端返回原样） */
  name: string
}

export interface SkillRegistryCategoriesResponse {
  /** 已 prepend "全部"（key='all', name='全部'） */
  categories: SkillRegistryCategoryItem[]
}

// ─── 团队注册中心（Team Nacos Registry） ─────────────────────────────────
// 信封/推拉领域类型在 @spark/agent-runtime（protocol 不依赖 runtime），
// 这里只定义 IPC 传输形状；handler 负责领域对象 → DTO 的映射。

export interface TeamRegistryConfigSnapshotDto {
  /** 三要素齐备（地址/账号/密码）才算已配置，团队功能才启用 */
  configured: boolean
  serverUrl: string
  namespace: string
  username: string
  /** 密码只回布尔，明文永不跨 IPC */
  hasPassword: boolean
}

export interface TeamRegistryHealthDto {
  healthy: boolean
  latencyMs: number
  error?: string
}

export interface TeamRegistryConfigGetRequest {}

export interface TeamRegistryConfigGetResponse {
  snapshot: TeamRegistryConfigSnapshotDto
}

export interface TeamRegistryConfigSaveRequest {
  serverUrl: string
  namespace: string
  username: string
  /** 不传 = 保留旧密码；传空串 = 清除密码 */
  password?: string
}

export interface TeamRegistryConfigSaveResponse {
  snapshot: TeamRegistryConfigSnapshotDto
  healthCheck: TeamRegistryHealthDto
}

export interface TeamRegistryTestConnectionRequest {
  serverUrl: string
  namespace: string
  username: string
  /** 测试连接是「未保存表单」的预检，必须带密码 */
  password: string
}

export interface TeamRegistryTestConnectionResponse {
  health: TeamRegistryHealthDto
}

export interface TeamRegistryPublishSkillRequest {
  localSkillId: string
  /** 显式版本号；不传则远端已有版本 patch+1，首发为 1.0.0 */
  version?: string
}

export interface TeamRegistryPublishSkillResponse {
  slug: string
  version: string
  /** 服务端确认的技能名（= slug） */
  skillName: string
  fileCount: number
  checksum: string
  /** 发布前远端已有版本（null = 首发） */
  previousRemoteVersion: string | null
  /** 发布时被跳过的文件（二进制/超限/忽略规则） */
  skipped: Array<{ path: string; reason: string }>
  /** 非阻断告警（online 降级 / scope 设置失败等） */
  warnings: string[]
}

export interface TeamRegistryInstallSkillRequest {
  slug: string
  /** 指定安装版本（历史版本/回滚）；缺省为最新已发布版本 */
  version?: string
}

export interface TeamRegistryInstallSkillResponse {
  skill: SkillItem
}

export interface TeamRegistryUpdateItemDto {
  slug: string
  localSkillId: string
  name: string
  localVersion: string
  remoteVersion: string
  remoteUpdatedAt: string
  /**
   * not-installed | up-to-date | remote-newer | local-newer | local-modified |
   * version-equal-content-differs | remote-missing
   */
  state: string
}

export interface TeamRegistryListUpdatesRequest {}

export interface TeamRegistryListUpdatesResponse {
  updates: TeamRegistryUpdateItemDto[]
}

export interface TeamRegistryConfigHistoryRequest {
  slug: string
}

export interface TeamRegistryConfigHistoryResponse {
  /** Nacos 原生配置历史（倒序，最新在前），无历史返回空数组 */
  history: Array<{ modifiedAt?: number; md5?: string }>
}

// ─── Team Registry MCP（团队 MCP 推拉，M2） ─────────────────────────────

export interface TeamRegistryMcpListItemDto {
  slug: string
  name: string
  description: string
  version: string
  protocol: string
}

export interface TeamRegistryListMcpRequest {
  /** 页码（1 起步）；缺省 1 保持旧行为 */
  page?: number
  /** 每页条数；缺省 200（服务端原上限） */
  pageSize?: number
  /** 服务端 blur 搜索词；缺省 'blur'（list 接口必须带 search 参数） */
  query?: string
}

export interface TeamRegistryListMcpResponse {
  servers: TeamRegistryMcpListItemDto[]
  /** 服务端总数（探测不到时为当页条数） */
  total?: number
}

export interface TeamRegistryPublishMcpRequest {
  mcpServerId: string
  /** 显式版本号；不传则远端已有版本 patch+1，首发为 1.0.0 */
  version?: string
}

export interface TeamRegistryPublishMcpResponse {
  slug: string
  version: string
  /** spec 里携带的敏感命名变量键（env/headers；只报键名不报值） */
  sensitiveKeys: string[]
  previousRemoteVersion: string | null
}

export interface TeamRegistryInstallMcpRequest {
  slug: string
  /** 指定安装版本（历史版本/回滚）；缺省为最新已发布版本 */
  version?: string
}

export interface TeamRegistryInstallMcpResponse {
  slug: string
  version: string
  localServerId: string
  updatedExisting: boolean
  requiresRestart: boolean
}

export interface TeamRegistryMcpUpdateItemDto {
  slug: string
  localServerId: string | null
  name: string
  localVersion: string | null
  remoteVersion: string
  /** not-installed | up-to-date | remote-newer | local-newer | version-equal-content-differs | remote-missing */
  state: string
}

export interface TeamRegistryListMcpUpdatesRequest {}

export interface TeamRegistryListMcpUpdatesResponse {
  updates: TeamRegistryMcpUpdateItemDto[]
}

// ─── Team Registry 信封资产（工作流/平台 Agent/子应用 推拉，M3/M4） ────────

/** 信封型团队资产类型（skill/mcp 走 Nacos 原生资源，不经此组通道） */
export type TeamRegistryAssetTypeDto = 'workflow' | 'agent' | 'app'

export interface TeamRegistryAssetListItemDto {
  slug: string
  name: string
  description: string
  version: string
  author: string
  updatedAt: string
}

export interface TeamRegistryListAssetsRequest {
  assetType: TeamRegistryAssetTypeDto
  /** 页码（1 起步）；缺省 1 保持旧行为 */
  page?: number
  /** 每页条数；缺省 200（服务端原上限） */
  pageSize?: number
  /** 服务端 blur 搜索词（按类型前缀拼接）；缺省全量 */
  query?: string
}

export interface TeamRegistryListAssetsResponse {
  items: TeamRegistryAssetListItemDto[]
  /** 服务端总数（探测不到时为当页条数） */
  total?: number
}

export interface TeamRegistryPublishAssetRequest {
  assetType: TeamRegistryAssetTypeDto
  /** 本地实体 id（工作流 id / agent id / 子应用 id） */
  localId: string
  /** 显式版本号；不传则远端已有版本 patch+1，首发为 1.0.0 */
  version?: string
}

export interface TeamRegistryPublishAssetResponse {
  slug: string
  name: string
  version: string
  previousRemoteVersion: string | null
  /** 发布确认提示（引用为机器本地 id、V2 限制等） */
  warnings: string[]
}

export interface TeamRegistryInstallAssetRequest {
  assetType: TeamRegistryAssetTypeDto
  slug: string
  /** 指定安装版本（历史版本/回滚）；缺省为最新已发布版本 */
  version?: string
}

export interface TeamRegistryInstallAssetResponse {
  slug: string
  name: string
  version: string
  localId: string
  updatedExisting: boolean
  /** 自包含捆绑物化提示（MCP 待补密钥/捆绑 Agent 停用态/unresolved 项） */
  warnings?: string[]
}

export interface TeamRegistryAssetUpdateItemDto {
  slug: string
  name: string
  localId: string | null
  localVersion: string | null
  remoteVersion: string
  /** not-installed | up-to-date | remote-newer | local-newer | local-modified | version-equal-content-differs | remote-missing */
  state: string
}

export interface TeamRegistryListAssetUpdatesRequest {
  assetType: TeamRegistryAssetTypeDto
}

export interface TeamRegistryListAssetUpdatesResponse {
  updates: TeamRegistryAssetUpdateItemDto[]
}
/** 团队资产版本行（安装历史版本 / 回滚选择；仅含已发布可安装版本） */
export interface TeamRegistryVersionItemDto {
  version: string
  status: string
  author: string | null
}

export interface TeamRegistryListAssetVersionsRequest {
  assetType: TeamRegistryAssetTypeDto
  slug: string
}

export interface TeamRegistryListAssetVersionsResponse {
  versions: TeamRegistryVersionItemDto[]
}

export interface TeamRegistryListSkillVersionsRequest {
  slug: string
}

export interface TeamRegistryListSkillVersionsResponse {
  versions: TeamRegistryVersionItemDto[]
}

export interface TeamRegistryListMcpVersionsRequest {
  slug: string
}

export interface TeamRegistryListMcpVersionsResponse {
  versions: TeamRegistryVersionItemDto[]
}

// ─── Installable Skill Catalog（内置可安装技能卡片） ─────────────────────

/** 可安装技能的来源（与 InstallableSkillSource 运行时定义对齐） */
export interface InstallableSkillSourceInfo {
  type: 'artifact' | 'tarball' | 'github'
  repo?: string
  ref?: string
  path?: string
  artifactId?: string
  manifestUrl?: string
  fallback?: {
    type: 'tarball' | 'github'
    repo: string
    ref?: string
    path?: string
  }
}

/** 内置可安装技能清单中的一条（含运行时安装状态） */
export interface InstallableSkillCatalogItem {
  /** 卡片唯一标识 */
  id: string
  /** 落盘后的目录名（slug），安装状态判断与去重以此为准 */
  slug: string
  /** 显示名 */
  name: string
  /** 一句话描述 */
  description: string
  /** 图标 emoji */
  icon: string
  /** 作者 / 来源标注 */
  author: string
  /** 标签 */
  tags: string[]
  /** 来源信息 */
  source: InstallableSkillSourceInfo
  /** 主页 URL */
  homepageUrl?: string
  /** 安装后是否需要额外运行时依赖提示 */
  postInstallHint?: string
  /** 当前是否已安装 */
  installed: boolean
  /** 安装后的本地技能 ID */
  localId?: string
}

export interface SkillListInstallableRequest {}

export interface SkillListInstallableResponse {
  items: InstallableSkillCatalogItem[]
}

export interface SkillInstallCatalogRequest {
  /** 目录条目的 slug */
  slug: string
}

export interface SkillInstallCatalogResponse {
  skill: SkillItem
  /** 安装后提示（如依赖说明），用于 toast 展示 */
  postInstallHint?: string
}

export interface SkillInstallCatalogProgress {
  slug: string
  source: SkillInstallJobSource
  /** 已下载字节数 */
  downloaded: number
  /** 总字节数（未知为 0） */
  total: number
}

export type SkillInstallJobSource = 'catalog' | 'skillhub'
export type SkillInstallJobState = 'installing' | 'installed' | 'failed'

export interface SkillInstallStatusItem {
  slug: string
  source: SkillInstallJobSource
  state: SkillInstallJobState
  downloaded: number
  total: number
  updatedAt: string
  skillId?: string
  skillName?: string
  error?: string
}

export interface SkillInstallStatusRequest {}

export interface SkillInstallStatusResponse {
  installations: SkillInstallStatusItem[]
}

export interface SkillUninstallCatalogRequest {
  slug: string
}

export interface SkillUninstallCatalogResponse {
  success: boolean
}

/** 从远程市场安装技能（目前支持 SkillHub：zip 整包，腾讯云 COS 加速） */
export interface SkillInstallRemoteRequest {
  /** 市场 ID（目前支持 "skillhub"） */
  registryId: string
  /** 远程技能 slug */
  slug: string
  /** 可选指定版本，缺省取 latestVersion */
  version?: string
}

export interface SkillInstallRemoteResponse {
  skill: SkillItem
}

export interface SkillImportFileRequest {
  filePath: string
}

export interface SkillImportFileResponse {
  skill: SkillItem
}

export interface SkillImportDirectoryRequest {
  directoryPath: string
  source?: 'claude' | 'codex' | 'agents' | 'bundled' | 'linked' | 'custom'
}

export interface SkillImportDirectoryResponse {
  skills: SkillItem[]
  failed: number
}

export interface SkillImportBatchLocalRequest {
  candidates: Array<{
    rootPath: string
    source: 'claude' | 'codex' | 'agents' | 'bundled' | 'linked' | 'custom'
  }>
}

export interface SkillImportBatchLocalResponse {
  skills: SkillItem[]
  failed: number
  errors: string[]
}

export interface SkillInstallToAppRequest {
  sourcePath: string
}

export interface SkillInstallToAppResponse {
  skill: SkillItem
  destPath: string
}

export interface SkillUninstallFromAppRequest {
  name: string
}

export interface SkillUninstallFromAppResponse {
  success: boolean
}

export interface SkillLinkRequest {
  targetPath: string
  name?: string
}

export interface SkillLinkResponse {
  skill: SkillItem
  linkPath: string
}

export interface SkillUnlinkRequest {
  name: string
}

export interface SkillUnlinkResponse {
  success: boolean
}

export interface SkillAppPathsRequest {}

export interface SkillAppPathsResponse {
  bundledDir: string
  userDir: string
  linksDir: string
  bundledSkills: string[]
  userSkills: string[]
  linkedSkills: string[]
}

export interface SkillDetectLocalRequest {
  searchRoots?: string[]
}

export interface SkillDetectLocalResponse {
  candidates: LocalSkillCandidate[]
}

export interface SkillConfigGetRequest {
  workspaceId?: string
  sessionId?: string
  agentId?: string
}

export interface SkillConfigGetResponse {
  skills: SkillItem[]
  systemSkillIds: string[]
  agentSkillIds: string[]
  projectSkillIds: string[]
  sessionSkillIds: string[]
  agentDisabledSkillIds: string[]
  projectDisabledSkillIds: string[]
  sessionDisabledSkillIds: string[]
  effectiveSkillIds: string[]
}

export interface SkillConfigUpdateRequest {
  scope: Exclude<RuntimeConfigScope, 'system'>
  scopeRef: string
  skillIds: string[]
  disabledSkillIds?: string[]
}

export interface SkillConfigUpdateResponse extends SkillConfigGetResponse {}

export interface PromptConfigGetRequest {
  workspaceId?: string
  sessionId?: string
  agentId?: string
}

export interface PromptConfigGetResponse {
  system: PromptLayerValue
  agent: PromptLayerValue
  project: PromptLayerValue
  session: PromptLayerValue
  effectivePrompt: string
}

export interface PromptConfigUpdateRequest {
  scope: RuntimeConfigScope
  scopeRef?: string
  value: PromptLayerValue
}

export interface PromptConfigUpdateResponse extends PromptConfigGetResponse {}

export interface EnvConfigGetRequest {
  workspaceId?: string
  sessionId?: string
  agentId?: string
}

export interface EnvConfigGetResponse {
  project: EnvVarLayerValue
  session: EnvVarLayerValue
  /** 合并后生效的环境变量（会话级覆盖项目级），真实值，仅供主进程注入使用。 */
  effectiveEnv: Record<string, string>
}

export interface EnvConfigUpdateRequest {
  scope: Extract<RuntimeConfigScope, 'project' | 'session'>
  scopeRef: string
  value: EnvVarLayerValue
}

export interface EnvConfigUpdateResponse extends EnvConfigGetResponse {}

// ─── Prompt Injection Filter（提示词注入过滤：项目级 + 会话级） ────────────

export interface PromptFilterConfigGetRequest {
  workspaceId?: string
  sessionId?: string
}

/** 单层过滤配置。configured=false 表示该层未配置（继承另一层）。 */
export interface PromptFilterLayerValue {
  configured: boolean
  disabledSources: string[]
}

export interface PromptFilterConfigGetResponse {
  project: PromptFilterLayerValue
  session: PromptFilterLayerValue
  /** 合并后生效的禁用源（排序后数组；空数组 = 不过滤 = 与现状一致）。 */
  effectiveDisabledSources: string[]
}

export interface PromptFilterConfigUpdateRequest {
  scope: Extract<RuntimeConfigScope, 'project' | 'session'>
  scopeRef: string
  /** 归一化后的禁用源；undefined = 删除该层配置（会话层恢复继承项目层）。 */
  disabledSources: string[] | undefined
}

export interface PromptFilterConfigUpdateResponse extends PromptFilterConfigGetResponse {}

// ─── Agent Management Channels ─────────────────────────────────────────────

export interface ManagedAgent {
  id: string
  name: string
  description: string
  builtIn: boolean
  enabled: boolean
  isDefault: boolean
  providerProfileId?: string | null
  modelId?: string | null
  agentAdapter: SessionAgentAdapter
  permissionMode: SessionPermissionMode
  reasoningEffort: SessionReasoningEffort
  prompt: string
  ruleIds: string[]
  skillIds: string[]
  disabledSkillIds: string[]
  mcpServerIds: string[]
  hookConfig: Record<string, unknown>
  workflowId?: string | null
  metadata: Record<string, unknown>
  createdAt: string
  updatedAt: string
}

export interface AgentListRequest {
  includeDisabled?: boolean
}

export interface AgentListResponse {
  agents: ManagedAgent[]
}

export interface AgentGetRequest {
  id: string
}

export interface AgentGetResponse {
  agent: ManagedAgent | null
}

export interface AgentCreateRequest {
  name: string
  description?: string
  enabled?: boolean
  isDefault?: boolean
  providerProfileId?: string | null
  modelId?: string | null
  agentAdapter?: SessionAgentAdapter
  permissionMode?: SessionPermissionMode
  reasoningEffort?: SessionReasoningEffort
  prompt?: string
  ruleIds?: string[]
  skillIds?: string[]
  disabledSkillIds?: string[]
  mcpServerIds?: string[]
  hookConfig?: Record<string, unknown>
  workflowId?: string | null
  metadata?: Record<string, unknown>
}

export interface AgentCreateResponse {
  agent: ManagedAgent
}

export interface AgentUpdateRequest extends Partial<AgentCreateRequest> {
  id: string
}

export interface AgentUpdateResponse {
  agent: ManagedAgent
}

export interface AgentDeleteRequest {
  id: string
}

export interface AgentDeleteResponse {
  deleted: boolean
}

// ─── Agent Import/Export Channels ──────────────────────────────────────────

export interface AgentExportPayload {
  version: 1
  exportedAt: string
  exportedBy: 'spark-agent'
  agents: Array<{
    name: string
    description: string
    agentAdapter: SessionAgentAdapter
    permissionMode: SessionPermissionMode
    reasoningEffort: SessionReasoningEffort
    prompt: string
    skillIds: string[]
    disabledSkillIds: string[]
    ruleIds: string[]
    hookConfig: Record<string, unknown>
    workflowId: string | null
    metadata: Record<string, unknown>
  }>
}

export interface AgentExportToFileRequest {
  /** 要导出的 agent id 列表；空数组表示导出全部 */
  ids: string[]
}

export interface AgentExportToFileResponse {
  filePath: string
  count: number
}

export interface AgentImportFromFileRequest {}

export interface AgentImportFromFileResponse {
  payload: AgentExportPayload | null
  filePath: string
}

// ─── Team Mode Channels ────────────────────────────────────────────────────

/**
 * 会话级团队模式配置。持久化在 sessions.metadata.team（JSON），
 * 不在 agents 表新增字段——「是否允许被 dispatch」是会话级而非 Agent 全局级决策。
 */
export interface TeamModeConfig {
  enabled: boolean
  /** 主持 Agent（用户直接对话的 Agent） */
  hostAgentId: string
  /** 当前会话授权可被 dispatch 的成员 Agent 集合（不含 Host 自身） */
  memberAgentIds: string[]
  /** 最大链式 dispatch 深度，默认 1 */
  maxDepth: number
  /** 是否允许 Member 嵌套调用 dispatch，默认 false */
  allowNesting: boolean
  /** 单次 dispatch 超时（毫秒）。缺省 600_000（10 分钟），上限 1_800_000。
   *  Host 在 task.timeoutMs 中可按任务覆盖（仍受上限约束）。 */
  dispatchTimeoutMs?: number
  /** 当本配置由某个长期团队（ManagedTeam）应用而来时，此字段指向 ManagedTeam.id。
   *  会话仍以本配置为运行时权威；Inspector 可据此提供「保存修改回团队」入口。
   *  允许显式 undefined，便于 patch 风格的"解除关联"。 */
  teamId?: string | undefined
  /** 一场团队讨论最多允许多少轮（team_round_advance 调用次数）。
   *  默认 6，后端硬上限 20。老会话未带该字段时按默认 6 处理（零迁移兼容）。 */
  maxDiscussionRounds?: number | undefined
  /** 是否允许成员之间互发对等消息（agent_message 工具注入到成员）。
   *  默认 false：老会话/老 ManagedTeam 行为与现状完全一致（灰度放量）。 */
  enablePeerMessaging?: boolean | undefined
  /** 注入成员/被 @ agent 的共享讨论快照 token 预算，缺省 6000（DEFAULT_THREAD_TOKEN_BUDGET）。
   *  只影响「默认注入多少历史正文」；全文可用 team_thread_read 工具按需读取。 */
  threadContextTokenBudget?: number | undefined
}

/**
 * 长期团队定义（Long-lived Team）。
 * 用户在 AgentsView「Teams」Tab 维护；持久化在 agent_teams 表。
 * 会话可一键应用某个 ManagedTeam 得到 TeamModeConfig（teamId 指向此处的 id）。
 */
export interface ManagedTeam {
  id: string
  name: string
  description: string
  builtIn: boolean
  enabled: boolean
  hostAgentId: string
  memberAgentIds: string[]
  maxDepth: number
  allowNesting: boolean
  /** 团队专属 system prompt 段，附加在 [Team Roster] 之后作为 [Team Instructions] 注入 */
  prompt: string
  metadata: Record<string, unknown>
  /** 一场团队讨论最多允许多少轮（缺省 6，硬上限 20）。会话应用团队时映射到 TeamModeConfig。 */
  maxDiscussionRounds?: number | undefined
  /** 是否允许成员间对等消息（缺省 false，灰度）。会话应用团队时映射到 TeamModeConfig。 */
  enablePeerMessaging?: boolean | undefined
  createdAt: string
  updatedAt: string
}

export interface TeamListDefsRequest {
  includeDisabled?: boolean
}
export interface TeamListDefsResponse {
  teams: ManagedTeam[]
}

export interface TeamGetDefRequest {
  id: string
}
export interface TeamGetDefResponse {
  team: ManagedTeam | null
}

export interface TeamCreateDefRequest {
  name: string
  description?: string
  hostAgentId: string
  memberAgentIds?: string[]
  maxDepth?: number
  allowNesting?: boolean
  maxDiscussionRounds?: number | undefined
  enablePeerMessaging?: boolean | undefined
  prompt?: string
  enabled?: boolean
  metadata?: Record<string, unknown>
}
export interface TeamCreateDefResponse {
  team: ManagedTeam
}

export interface TeamUpdateDefRequest extends Partial<TeamCreateDefRequest> {
  id: string
}
export interface TeamUpdateDefResponse {
  team: ManagedTeam
}

export interface TeamDeleteDefRequest {
  id: string
}
export interface TeamDeleteDefResponse {
  deleted: boolean
}

/** 从 ManagedAgent 投影出的团队成员卡片（借鉴 Google A2A 的 AgentCard） */
export interface TeamMemberCard {
  agentId: string
  name: string
  description: string
  builtIn: boolean
  providerProfileId?: string | null
  modelId?: string | null
  /** 头像（派生）：基于 agentId hash 生成首字母 + 配色 */
  avatar: { type: 'initial'; text: string; color: string }
  /** 用于 system prompt 中的简略能力说明 */
  capabilitiesSummary: string
}

export interface TeamUpdateRequest {
  sessionId: SessionId
  config: TeamModeConfig
}
export interface TeamUpdateResponse {
  config: TeamModeConfig
}

export interface TeamListMembersRequest {
  sessionId: SessionId
}
export interface TeamListMembersResponse {
  hostAgentId: string
  members: TeamMemberCard[]
  /** 当前未加入但可用的 Agent（用于「邀请成员」面板） */
  candidates: TeamMemberCard[]
  /** 当前会话的完整团队配置（来自 sessions.metadata.team）；
   *  团队模式未启用时该字段为 null，调用方可据此恢复或新建配置。 */
  config: TeamModeConfig | null
}

export interface TeamListDispatchesRequest {
  sessionId: SessionId
  turnId?: TurnId
  limit?: number
}
export interface TeamListDispatchesResponse {
  dispatches: Array<{
    id: string
    state: TeamA2AReply['state'] | 'pending' | 'working'
    hostAgentId: string
    memberAgentId: string
    task: TeamA2ATask
    reply?: TeamA2AReply
    startedAt: string
    endedAt?: string
  }>
}

// ─── Workflow Channels ─────────────────────────────────────────────────────

export type WorkflowStatus = 'draft' | 'active' | 'archived'
export type WorkflowNodeKind =
  | 'input'
  | 'plan'
  | 'route'
  | 'agent'
  | 'subagent'
  | 'skill'
  | 'tool'
  | 'mcp'
  | 'approval'
  | 'verify'
  | 'review'
  | 'artifact'
  | 'loop'

export interface WorkflowRouteOption {
  value: string
  label?: string
  description?: string
}

export interface WorkflowNodeConfig {
  prompt?: string
  role?: string
  modelId?: string | null
  providerProfileId?: string | null
  skillIds?: string[]
  toolIds?: string[]
  /**
   * 工具/MCP 节点确定性调用：'mcp' = 直接调用指定 MCP 服务器上的工具（原生直调，不经 LLM）；
   * 'builtin' = 锁定单个 SDK 内置工具 + 预渲染参数的强约束派发（仅 tool 节点）；
   * 'platform' = 直接调用平台自定义工具 / 工具包工具（原生直调，不经 LLM，仅 tool 节点）。
   * 缺省/null 时不启用确定性调用，走旧的受限临时 worker 模式（toolIds 白名单 + LLM 自主决定）。
   */
  toolSource?: 'mcp' | 'builtin' | 'platform' | null
  /** 确定性调用（toolSource='mcp'）：目标 MCP 服务器 id。 */
  toolServerId?: string | null
  /**
   * 确定性调用：目标工具名（mcp 源为该服务器上的工具名；builtin 源须为 SDK 内置工具名；
   * platform 源为平台工具运行时标识——工具包工具为 `packageId/toolName`，自定义工具为其 id）。
   */
  toolName?: string | null
  /** 确定性调用：结构化参数；字符串值支持 {{key}} 插值（key = 上游 outputKey / state 键）。 */
  toolArgs?: Record<string, unknown>
  mcpServerIds?: string[]
  ruleIds?: string[]
  retryCount?: number
  outputKey?: string
  agentId?: string | null
  parallelism?: number
  verifyCommands?: string[]
  /** 原子节点执行模式：'static' 走静态回显（兼容/降本），缺省/'auto' 走真实执行；input 在 static 时才原样透传。 */
  execution?: 'auto' | 'static'
  /** artifact 节点导出目标：工作区相对路径，配置后把最终内容写入该文件（防穿越，须在工作区内）。 */
  exportPath?: string
  /** loop 节点循环体：一张独立的 WorkflowGraph，v1 不支持嵌套 loop。 */
  body?: WorkflowGraph
  /** loop 节点最大迭代次数：缺省 5，运行时硬上限 50。 */
  maxIterations?: number
  /** loop 节点每轮结束后针对循环体 state 求值，满足即退出。 */
  breakCondition?: WorkflowEdgeCondition | undefined
  /** loop 节点注入循环体 state 的迭代序号键名，缺省 __loop_index。 */
  loopVar?: string
  /** loop 节点从循环体 state 读取的本轮产出键；缺省取循环体最后一个 outputKey。 */
  resultKey?: string
  /** loop 节点是否把每轮 resultKey 产出全部聚合；缺省 false，只返回最后一轮。 */
  collectAll?: boolean
  /** route 节点的允许分支值；运行时只接受其中一个 value 作为输出。 */
  routeOptions?: WorkflowRouteOption[]
  [key: string]: unknown
}

export interface WorkflowNode {
  id: string
  kind: WorkflowNodeKind
  title: string
  x: number
  y: number
  config: WorkflowNodeConfig
}

export interface WorkflowEdge {
  id: string
  from: string
  to: string
  condition?: WorkflowEdgeCondition
}

export type WorkflowEdgeCondition =
  | { op: 'exists'; key: string }
  | { op: 'equals'; key: string; value: string | number | boolean | null }
  | { op: 'not_equals'; key: string; value: string | number | boolean | null }
  | { op: 'truthy'; key: string }
  | { op: 'falsy'; key: string }

export type WorkflowOrientation = 'horizontal' | 'vertical'

export interface WorkflowGraph {
  nodes: WorkflowNode[]
  edges: WorkflowEdge[]
  /**
   * 编排方向：决定节点 handle 朝向与连接线路由（横向 = 左右 handle，纵向 = 上下 handle）。
   * 旧数据缺省时按 'horizontal' 处理，保持向后兼容。运行时执行器不读取此字段。
   * 仅 'vertical' 时写入持久化 JSON，'horizontal' 省略以保持旧 JSON 整洁。
   */
  orientation?: WorkflowOrientation
}

export interface WorkflowItem {
  id: string
  scope: string
  name: string
  version: string
  description: string
  status: WorkflowStatus
  tags: string[]
  enabled: boolean
  graph: WorkflowGraph
  /** 所属工作流包 id;未导入包的用户工作流为空。 */
  bundleId?: string | null
  createdAt: string
  updatedAt: string
}

export interface WorkflowListRequest {
  scope?: string
  includeArchived?: boolean
}

export interface WorkflowListResponse {
  workflows: WorkflowItem[]
}

export interface WorkflowGetRequest {
  id: string
}

export interface WorkflowGetResponse {
  workflow: WorkflowItem | null
}

export interface WorkflowCreateRequest {
  scope?: string
  name: string
  version?: string
  description?: string
  status?: WorkflowStatus
  tags?: string[]
  enabled?: boolean
  graph?: WorkflowGraph
}

export interface WorkflowCreateResponse {
  workflow: WorkflowItem
}

export interface WorkflowUpdateRequest extends Partial<WorkflowCreateRequest> {
  id: string
}

export interface WorkflowUpdateResponse {
  workflow: WorkflowItem
}

export interface WorkflowDeleteRequest {
  id: string
}

export interface WorkflowDeleteBlockedReason {
  code:
    | 'workflow_referenced_by_agents'
    | 'workflow_referenced_by_bindings'
    | 'workflow_run_resumable'
    | 'workflow_in_installed_bundle'
  /** workflow_referenced_by_agents：仍绑定该工作流的 Agent。 */
  agentIds?: string[]
  /** workflow_referenced_by_bindings：仍挂载该工作流的会话，供 UI 列出。 */
  sessionIds?: string[]
  /** workflow_run_resumable：仍可恢复的 Run。 */
  runIds?: string[]
  /** workflow_in_installed_bundle：所属 Bundle，删除须走卸载流程。 */
  bundleId?: string
}

export interface WorkflowDeleteResponse {
  deleted: boolean
  /** 删除被引用守卫拦截时的结构化原因；renderer 本地化展示。 */
  blockedReason?: WorkflowDeleteBlockedReason | null
}

// ─── App Info Channels ──────────────────────────────────────────────────────

export interface AppGetInfoRequest {}

export interface AppGetInfoResponse {
  /** 应用版本号（package.json version） */
  appVersion: string
  /** 应用名称 */
  appName: string
  /** Electron 版本 */
  electronVersion: string
  /** Chrome 版本 */
  chromeVersion: string
  /** Node.js 版本 */
  nodeVersion: string
  /** 操作系统信息 */
  platform: string
  /** 构建日期 */
  buildDate?: string
}

// ─── GitHub Connector Channels ─────────────────────────────────────────────

export interface GitHubConnectorVerifyRequest {
  /** Fine-grained PAT，仅用于本次验证。 */
  token: string
  /** 可选：GitHub Enterprise API base URL。默认 https://api.github.com */
  apiBaseUrl?: string
}

export interface GitHubConnectorVerifyResponse {
  accountLogin: string
  accountAvatarUrl?: string
}

export interface GitHubConnectorGetRequest {}

export interface GitHubConnectorGetResponse {
  connection: GitHubConnectorConnection | null
}

export interface GitHubConnectorConnectRequest {
  token: string
  name?: string
  apiBaseUrl?: string
  webBaseUrl?: string
  selectedRepos?: string[]
  enabledCapabilities?: ConnectorCapabilityKind[]
  allowWrites?: boolean
}

export interface GitHubConnectorConnectResponse {
  connection: GitHubConnectorConnection
}

export interface GitHubConnectorUpdateRequest {
  name?: string
  authMethod?: ConnectorAuthMethod
  apiBaseUrl?: string
  webBaseUrl?: string
  selectedRepos?: string[]
  enabledCapabilities?: ConnectorCapabilityKind[]
  allowWrites?: boolean
  enabled?: boolean
}

export interface GitHubConnectorUpdateResponse {
  connection: GitHubConnectorConnection
}

export interface GitHubConnectorDisconnectRequest {}

export interface GitHubConnectorDisconnectResponse {
  disconnected: boolean
}

// ─── Settings Channels ──────────────────────────────────────────────────────

// ─── Memory（记忆系统 V2）──────────────────────────────────────────────────
export type MemoryScope = 'user' | 'project' | 'agent'
export type MemoryType = 'user' | 'feedback' | 'project' | 'reference'

/** 记忆条目 DTO（渲染端用；字段驼峰，与 storage 的 MemoryEntryRow 隔离） */
export interface MemoryEntry {
  id: string
  scope: MemoryScope
  scopeRef: string | null
  type: MemoryType
  name: string
  description: string
  confidence: number
  hitCount: number
  lastHitAt: number | null
  sourceSessionId: string | null
  archived: boolean
  createdAt: number
  updatedAt: number
  validFrom: number | null
  invalidAt: number | null
  supersededBy: string | null
  /** 【S2.4】当前版本号（编辑界面携带为 expectedVersion 做 CAS 条件更新） */
  version: number
  /** 【S2.5】产生路径角色（manual_user/host_agent/consolidation/sync_import…）—— 展示层据此给可解释状态 */
  authorRole?: string | null
  /** 【S2.5】证据状态（available/unavailable）—— 来源不可用时不补造 */
  evidenceStatus?: string | null
  /** 【P2-D】来源归因明细（migration 107）：内部事件/轮次引用，仅作展示溯源 */
  sourceEventId?: string | null
  /** 【P2-D】来源轮次 ID（agent turn 引用，纯展示） */
  sourceTurnId?: string | null
  /** 【P2-D】产生该条目的 agent ID（host_agent 角色时有值） */
  authorAgentId?: string | null
  /** 【P2-D】抽取方式（manual/extraction/consolidation/sync…）—— 与 authorRole 互补的可解释维度 */
  extractionKind?: string | null
  /** 【P2-D】抽取模型 ID（如 glm-4-flash；手动/整合写入为 null） */
  extractionModel?: string | null
  /** 【S2.6】有效期结束（UTC ms，半开区间右端）；null = 长期 */
  validUntil?: number | null
  /** 【S2.6】精度/时区原始表达（JSON：{"precision":"date","timezone":...}） */
  validUntilMeta?: string | null
}

export interface MemoryListRequest {
  scope?: MemoryScope
  scopeRef?: string | null
  type?: MemoryType
  includeArchived?: boolean
  includeInvalid?: boolean
}
export interface MemoryListResponse {
  entries: MemoryEntry[]
}
export interface MemoryGetRequest {
  id: string
}
export interface MemoryGetResponse {
  entry: MemoryEntry | null
  body: string
}
export interface MemoryCreateRequest {
  scope: MemoryScope
  scopeRef: string | null
  type: MemoryType
  name: string
  description: string
  body: string
  entities?: string[]
  /** 【S2.6 / N5】有效期（可选）：instant = 完整 ISO 时间；date = YYYY-MM-DD（该日内仍适用） */
  validUntil?: string
  validUntilPrecision?: 'instant' | 'date'
  /** date 精度的 IANA 时区（缺省本机时区） */
  validUntilTimezone?: string
}
export interface MemoryCreateResponse {
  entry: MemoryEntry
}
export interface MemoryUpdateRequest {
  id: string
  description?: string
  body?: string
  type?: MemoryType
  /**
   * 【S2.4】CAS 期望版本（可选）：传入时走提交原语条件更新 —— 版本失配
   * 返回 CONFLICT（不覆盖当前状态）；缺省保持旧行为（无条件更新，兼容
   * 未升级的旧前端）。编辑界面应携带打开条目时的 version。
   */
  expectedVersion?: number
}
export interface MemoryUpdateResponse {
  entry: MemoryEntry
}
export interface MemoryArchiveRequest {
  id: string
}
/**
 * S1B.4：归档经生命周期协调服务（DB 屏障 + frontmatter 写回 + 投影刷新）。
 * status：complete=全部完成；blocked_locally=清理失败保持待清理（可重试）；
 * not_found=目标不存在（幂等成功）。
 */
export interface MemoryArchiveResponse {
  ok: boolean
  status?: 'complete' | 'blocked_locally' | 'not_found'
  operationId?: string
  error?: string
}
export interface MemoryUnarchiveRequest {
  id: string
}
/**
 * 恢复归档（memory:archive 的逆操作）：主进程直接走 repository —— 清 archived
 * 位并重建 FTS 行（正文由主进程从权威文件读取），无文件清理屏障故不经过
 * 生命周期协调服务，也没有 operationId。status：complete=恢复完成（含
 * 已是非归档的幂等重放）；not_found=目标不存在（幂等成功，同 archive 口径）。
 */
export interface MemoryUnarchiveResponse {
  ok: boolean
  status?: 'complete' | 'not_found'
  error?: string
}
export interface MemoryDeleteRequest {
  id: string
}
/** S1B.4：删除经生命周期协调服务，语义同 MemoryArchiveResponse.status */
export interface MemoryDeleteResponse {
  ok: boolean
  status?: 'complete' | 'blocked_locally' | 'not_found'
  operationId?: string
  error?: string
}
export interface MemoryRebuildVectorsRequest {}
export interface MemoryRebuildVectorsResponse {
  ok: boolean
  reason?: string
}

// ─── S2.2 revision 历史 / 显式 supersede / retract ─────────────────────

export interface MemoryHistoryRequest {
  id: string
}
/**
 * S2.2 / N10：版本链 + 派生关系查询。coverage 如实说明记录起点
 * （migration 108 之前的历史不存在，不补造）。
 */
export interface MemoryHistoryResponse {
  ok: boolean
  error?: string
  entry?: {
    id: string
    name: string
    scope: string
    scopeRef: string | null
    type: string
    currentVersion: number
    invalidAt: number | null
    supersededBy: string | null
  }
  /** 版本链（旧 → 新），不含当前版本 */
  revisions?: Array<{
    version: number
    name: string
    description: string
    body: string
    confidence: number
    authorRole: string | null
    validFrom: number
    supersededAt: number
    supersedeKind: 'update' | 'merge' | 'supersede' | 'retract'
    successorId: string | null
    note: string | null
  }>
  /** 该条目派生出的下游（撤回来源时的待复核范围） */
  derivationsFrom?: Array<{ sourceId: string; derivedId: string; kind: string; createdAt: number }>
  /** 该条目的来源边（由哪些条目派生而来） */
  derivationsOf?: Array<{ sourceId: string; derivedId: string; kind: string; createdAt: number }>
  coverage?: { since: string; complete: boolean; note: string }
}
export interface MemorySupersedeRequest {
  oldId: string
  newId: string
  note?: string
}
/** S2.2：显式替代（保留历史，与 delete 物理清除相对） */
export interface MemorySupersedeResponse {
  ok: boolean
  status?: 'complete' | 'not_found' | 'conflict'
  error?: string
}
export interface MemoryRetractRequest {
  id: string
  note?: string
}
/** S2.2：撤回作废（停止作为当前事实，历史可查，N10 历史标注） */
export interface MemoryRetractResponse {
  ok: boolean
  status?: 'complete' | 'not_found' | 'conflict'
  error?: string
}

/** S2.3 / N12：候选确认区。ELEVATE 提议入候选区，晋级须真实用户结构化确认。 */
export interface MemoryCandidateListRequest {}
export interface MemoryCandidateListResponse {
  ok: boolean
  error?: string
  candidates?: Array<{
    id: number
    scope: 'user' | 'project' | 'agent'
    scopeRef: string | null
    createdAt: number
    expiresAt: number
    /** 展示与确认绑定：确认请求必须原样带回该摘要 */
    contentDigest: string
    payload: {
      type: 'user' | 'feedback' | 'project' | 'reference'
      name: string
      description: string
      body: string
      confidence: number
      sourceIds: string[]
      /** 【P2-A】候选动作：缺省 create=新建（ELEVATE 晋级）；update/delete=冲突写入
          待确认（targetId 为被改目标）；merge=整合合并待确认（P2-B） */
      action?: 'create' | 'update' | 'delete' | 'merge'
      /** update/delete/merge 的目标条目 ID */
      targetId?: string
      /** 【审查改进】delete 候选目标正文读取失败标注（仅 UI 展示提示，不影响确认删除执行） */
      targetBodyUnavailable?: boolean
    } | null
  }>
}
export interface MemoryCandidateConfirmRequest {
  id: number
  /** 候选内容摘要（列表返回值原样带回；失配 = 候选已被改写，拒绝） */
  contentDigest: string
}
/** 确认晋级：失败 reason 结构化（not_pending/expired/digest_mismatch 等按类别提示） */
export interface MemoryCandidateConfirmResponse {
  ok: boolean
  reason?: string
  error?: string
  entryId?: string
}
export interface MemoryCandidateRejectRequest {
  id: number
}
export interface MemoryCandidateRejectResponse {
  ok: boolean
  error?: string
}

/** 主动探测抽取配置是否可用（避免静默失败，审查 HIGH#6） */
export interface MemoryTestExtractionRequest {}
export interface MemoryTestExtractionResponse {
  ok: boolean
  /** 抽取配置来源：'settings' | 'fallback'（agent 对话模型回退）| 'none' */
  source: 'settings' | 'fallback' | 'none'
  providerId?: string
  model?: string
  reason?: string
  /** 探测 LLM 返回的样本文本（截断） */
  sample?: string
}

export interface SettingsGetRequest {
  category: string
  key: string
}

export interface SettingsGetResponse {
  value: unknown | null
}

export interface SettingsSetRequest {
  category: string
  key: string
  value: unknown
}

export interface SettingsSetResponse {
  ok: boolean
}

export interface SettingsGetCategoryRequest {
  category: string
}

export interface SettingsGetCategoryResponse {
  settings: Record<string, unknown>
}

export interface SettingsGetAllRequest {}

export interface SettingsGetAllResponse {
  settings: Record<string, Record<string, unknown>>
}

// ─── Data（dev 实例继承安装版数据库） ─────────────────────────────────────────

export interface DataGetInheritInfoRequest {}

export interface DataGetInheritInfoResponse {
  /** 当前实例处于 dev 沙箱（userData 为 -dev 后缀）且安装版数据库存在时为 true */
  available: boolean
  /** 当前是否运行在 dev 沙箱目录 */
  currentIsDev: boolean
  /** 安装版 spark.db 绝对路径（存在时返回） */
  productionDbPath?: string
  /** 安装版 spark.db 大小（字节，存在时返回） */
  productionDbSizeBytes?: number
  /** available=false 时的原因说明（用于 UI 提示） */
  reason?: string
}

export interface DataInheritProductionDbRequest {}

export interface DataInheritProductionDbResponse {
  /** 快照已暂存，应用即将 relaunch 重启生效 */
  restarting: boolean
  /** 快照文件大小（字节） */
  incomingBytes?: number
}

// ─── Prompt Library Package（无限画布 · 全局提示词库文件夹包） ────────────────

export interface PromptLibraryExportPackageRequest {
  /** 用户选定的导出父目录；包内容写入其下的新子文件夹 */
  targetParentDirectory: string
  /** 包文件夹名（不含时间戳），缺省 spark-prompt-library */
  packageName?: string
  /** 完整包 JSON 字符串：kind=spark.prompt-library，items 内封面以 coverUrl(data URL) 内联 */
  packageJson: string
}

export interface PromptLibraryExportPackageResponse {
  exported: boolean
  directoryPath?: string
  exportedCount?: number
  error?: string
}

export interface PromptLibraryReadPackageRequest {
  directory: string
}

export interface PromptLibraryReadPackageResponse {
  /** 目录下没有 prompt-library.json 时为 false */
  found: boolean
  /** 包 JSON 字符串；items 内封面已重新内联为 coverUrl(data URL) */
  packageJson?: string
  error?: string
}

// ─── Log Channels ─────────────────────────────────────────────────────────────
// 本地日志读取与管理。日志路径由主进程 initFileLogger 决定（app.getPath('logs')）。

/** 日志级别，与 @spark/shared 的 LogLevel 保持值集一致。 */
export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

export interface LogReadRequest {
  /** 返回的最近行数，默认 500。上限 5000，避免一次性回读超大文件。 */
  maxLines?: number
  /** 仅返回这些级别的行；为空/缺省表示不过滤。 */
  levels?: LogLevel[]
  /** 日志范围；canvas 会聚合画布生命周期、媒体 adapter 与轮询诊断。 */
  scope?: 'all' | 'canvas' | 'tools'
  /** Optional namespace prefix, applied after the selected scope. */
  namespace?: string
  /** Optional case-insensitive text filter. */
  keyword?: string
}

export interface LogReadResponse {
  lines: string[]
  filePath: string | null
  sizeBytes: number
}

export interface LogClearRequest {}

export interface LogClearResponse {
  ok: boolean
}

export interface LogRevealRequest {}

export interface LogRevealResponse {
  ok: boolean
}

// ─── Board Task Channels ──────────────────────────────────────────────────────

export type BoardTaskStatus = 'todo' | 'in-progress' | 'done' | 'accepted' | 'closed' | 'bug-fix'
export type BoardTaskPriority = 'low' | 'medium' | 'high' | 'urgent'

export interface BoardComment {
  id: string
  taskId: string
  author: string
  content: string
  createdAt: string
}

export interface BoardTaskAttachment {
  id: string
  type: 'image' | 'file'
  name: string
  path: string
  previewPath?: string
}

export interface BoardTask {
  id: string
  title: string
  description: string
  status: BoardTaskStatus
  priority: BoardTaskPriority
  assignee: string
  project: string
  tags: string[]
  dueDate: string
  processingAgent: string
  acceptanceCriteria: string
  testAgent: string
  comments: BoardComment[]
  attachments: BoardTaskAttachment[]
  sortOrder: number
  createdAt: string
  updatedAt: string
  deletedAt: string | null
}

export interface BoardListRequest {
  status?: BoardTaskStatus
  priority?: BoardTaskPriority
  assignee?: string
  project?: string
  query?: string
  includeDeleted?: boolean
}

export interface BoardListResponse {
  tasks: BoardTask[]
  total: number
}

export interface BoardGetRequest {
  id: string
}

export interface BoardGetResponse {
  task: BoardTask
}

export interface BoardCreateRequest {
  title: string
  description?: string
  status?: BoardTaskStatus
  priority?: BoardTaskPriority
  assignee?: string
  project?: string
  tags?: string[]
  dueDate?: string
  processingAgent?: string
  acceptanceCriteria?: string
  testAgent?: string
  attachments?: BoardTaskAttachment[]
  sortOrder?: number
}

export interface BoardCreateResponse {
  task: BoardTask
}

export interface BoardUpdateRequest {
  id: string
  title?: string
  description?: string
  status?: BoardTaskStatus
  priority?: BoardTaskPriority
  assignee?: string
  project?: string
  tags?: string[]
  dueDate?: string
  processingAgent?: string
  acceptanceCriteria?: string
  testAgent?: string
  attachments?: BoardTaskAttachment[]
  sortOrder?: number
}

export interface BoardUpdateResponse {
  task: BoardTask
}

export interface BoardDeleteRequest {
  id: string
}

export interface BoardDeleteResponse {
  success: boolean
}

export interface BoardBatchCreateRequest {
  tasks: Omit<BoardCreateRequest, 'id'>[]
}

export interface BoardBatchCreateResponse {
  created: number
  tasks: BoardTask[]
}

export interface BoardBatchUpdateRequest {
  updates: BoardUpdateRequest[]
}

export interface BoardBatchUpdateResponse {
  updated: number
  tasks: BoardTask[]
}

export interface BoardBatchDeleteRequest {
  ids: string[]
}

export interface BoardBatchDeleteResponse {
  deleted: number
}

export interface BoardRestoreRequest {
  id: string
}

export interface BoardRestoreResponse {
  task: BoardTask
}

export interface BoardPermanentDeleteRequest {
  id: string
}

export interface BoardPermanentDeleteResponse {
  success: boolean
}

// ── Board Comments ──

export interface BoardCommentListRequest {
  taskId: string
}

export interface BoardCommentListResponse {
  comments: BoardComment[]
}

export interface BoardCommentCreateRequest {
  taskId: string
  author: string
  content: string
}

export interface BoardCommentCreateResponse {
  comment: BoardComment
}

export interface BoardCommentDeleteRequest {
  taskId: string
  commentId: string
}

export interface BoardCommentDeleteResponse {
  success: boolean
}

export interface BoardCommentUpdateRequest {
  taskId: string
  commentId: string
  content: string
}

export interface BoardCommentUpdateResponse {
  comment: BoardComment
}

// ─── Usage Ledger Channels ────────────────────────────────────────────────────

export interface UsageRecordRequest {
  sessionId: string
  providerId: string
  modelId: string
  inputTokens: number
  outputTokens: number
  reasoningOutputTokens?: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
  costUsd?: number
  requestTimestamp?: string
}

export interface UsageRecordResponse {
  id: string
}

export interface UsageGetSessionRequest {
  sessionId: string
}

export interface UsageGetSessionResponse {
  summary: {
    totalInputTokens: number
    totalOutputTokens: number
    totalReasoningOutputTokens: number
    totalCacheReadTokens: number
    totalCacheWriteTokens: number
    totalCostUsd: number
    recordCount: number
  }
}

/** 单轮性能指标（turn_perf_metrics 一行；缺测字段为 null，不冒充 0） */
export interface TurnPerfRowPayload {
  turnId: string
  providerId: string
  modelId: string
  terminalStatus: 'completed' | 'cancelled' | 'error'
  ttftMs: number | null
  streamActiveMs: number | null
  turnDurationMs: number | null
  outputTokens: number | null
  outputTokensPerSecond: number | null
  requestTimestamp: string
}

export interface PerfGetSessionRequest {
  sessionId: string
}

export interface PerfGetSessionResponse {
  /** 时间升序的全量轮次；聚合（中位/p95/慢轮）由渲染层纯函数计算 */
  turns: TurnPerfRowPayload[]
}

export interface PerfGetModelAggregatesRequest {
  /** 统计窗口天数，默认 30 */
  limitDays?: number
}

export interface PerfGetModelAggregatesResponse {
  aggregates: Array<{
    providerId: string
    modelId: string
    turnCount: number
    completedTurnCount: number
    avgTokensPerSecond: number | null
    avgTtftMs: number | null
    totalStreamMs: number
    totalOutputTokens: number
  }>
}

export interface UsageGetDashboardRequest {
  /**
   * 用量来源维度（AutoDream §12-2）：'api'=用户会话（默认，排除梦境整理消耗），
   * 'dream'=仅梦境整理消耗，'all'=全部。缺省按 'api' 处理，与 usage:get-by-date-range
   * 口径一致，避免同一统计页 dashboard 与热力图/排行数字对不上账。
   */
  source?: 'api' | 'dream' | 'all'
}
export interface UsageGetDashboardResponse {
  total: {
    totalInputTokens: number
    totalOutputTokens: number
    totalReasoningOutputTokens: number
    totalCacheReadTokens: number
    totalCacheWriteTokens: number
    totalCostUsd: number
    recordCount: number
  }
  currentMonth: {
    totalInputTokens: number
    totalOutputTokens: number
    totalReasoningOutputTokens: number
    totalCacheReadTokens: number
    totalCacheWriteTokens: number
    totalCostUsd: number
    recordCount: number
  }
  topModels: Array<{
    modelId: string
    providerId: string
    totalInputTokens: number
    totalOutputTokens: number
    totalReasoningOutputTokens: number
    totalCostUsd: number
    recordCount: number
  }>
  recentRecords: Array<{
    id: string
    session_id: string
    provider_id: string
    model_id: string
    input_tokens: number
    output_tokens: number
    reasoning_output_tokens: number
    cache_read_tokens: number
    cache_write_tokens: number
    cost_usd: number
    /** 用量来源（migration 117）：'api'=用户会话 / 'dream'=梦境整理 */
    source: string
    request_timestamp: string
    created_at: string
  }>
}

export interface UsageGetByDateRangeRequest {
  startDate: string
  endDate: string
  /**
   * 用量来源维度（AutoDream §12-2）：'api'=用户会话（默认，排除梦境整理消耗），
   * 'dream'=仅梦境整理消耗，'all'=全部。缺省按 'api' 处理以避免自动整理污染统计。
   */
  source?: 'api' | 'dream' | 'all'
}

export interface UsageGetByDateRangeResponse {
  summary: {
    totalInputTokens: number
    totalOutputTokens: number
    totalReasoningOutputTokens: number
    totalCacheReadTokens: number
    totalCacheWriteTokens: number
    totalCostUsd: number
    recordCount: number
  }
  modelGroups: Array<{
    modelId: string
    providerId: string
    totalInputTokens: number
    totalOutputTokens: number
    totalReasoningOutputTokens: number
    totalCostUsd: number
    recordCount: number
  }>
  dailyGroups: Array<{
    date: string
    totalInputTokens: number
    totalOutputTokens: number
    totalReasoningOutputTokens: number
    totalCostUsd: number
    recordCount: number
  }>
  modelDailyGroups: Array<{
    date: string
    modelId: string
    providerId: string
    totalInputTokens: number
    totalOutputTokens: number
    totalReasoningOutputTokens: number
    totalCostUsd: number
    recordCount: number
  }>
}

export interface UsagePurgeRequest {
  olderThanDays: number
}

export interface UsagePurgeResponse {
  deletedCount: number
}

// ─── Auto-Update Channels ──────────────────────────────────────────────────

/** 更新通道类型 */
export type UpdateChannel = 'stable' | 'beta'

/** 更新状态 */
export type UpdateStatusState =
  | 'idle'
  | 'checking'
  | 'available'
  | 'downloading'
  | 'downloaded'
  | 'error'
  | 'not-available'

/** 更新信息 */
export interface UpdateInfo {
  /** 新版本号 */
  version: string
  /** 发布日期 */
  releaseDate: string
  /** 更新说明 (release notes) */
  releaseNotes?: string
  /** 更新文件大小（字节） */
  fileSize?: number
}

/** 下载进度 */
export interface UpdateProgressInfo {
  /** 每秒字节数 */
  bytesPerSecond: number
  /** 已传输百分比 (0-100) */
  percent: number
  /** 已下载字节数 */
  transferred: number
  /** 总字节数 */
  total: number
}

/** 更新状态信息 */
export interface UpdateStatus {
  state: UpdateStatusState
  currentVersion: string
  updateInfo: UpdateInfo | null
  progress: UpdateProgressInfo | null
  error: string | null
  lastCheckedAt?: string | null
  updateSource?: 'version-center' | 'github' | null
  downloadSource?: 'version-center' | 'github' | null
}

/** 检查更新请求 */
export interface UpdateCheckRequest {}

/** 检查更新响应 */
export interface UpdateCheckResponse {
  status: UpdateStatus
}

/** 下载更新请求 */
export interface UpdateDownloadRequest {}

/** 下载更新响应 */
export interface UpdateDownloadResponse {
  started: boolean
}

/** 安装并重启请求 */
export interface UpdateInstallRestartRequest {}

/** 安装并重启响应 */
export interface UpdateInstallRestartResponse {
  willInstall: boolean
}

/** 获取更新状态请求 */
export interface UpdateGetStatusRequest {}

/** 获取更新状态响应 */
export interface UpdateGetStatusResponse {
  status: UpdateStatus
}

/** 更新设置请求 */
export interface UpdateSettingsRequest {
  autoCheck?: boolean
  autoDownload?: boolean
  autoInstall?: boolean
  channel?: UpdateChannel
}

/** 更新设置响应 */
export interface UpdateSettingsResponse {
  ok: boolean
}

// ─── File Watcher Channels ─────────────────────────────────────────────────

export interface WorkspaceWatchStartRequest {
  workspaceId: string
  /** Resolve a no-project workspace to this session's isolated child directory. */
  sessionId?: SessionId
  /** 需要忽略的 glob 模式（默认包含 node_modules, .git 等） */
  ignorePatterns?: string[]
}

export interface WorkspaceWatchStartResponse {
  watching: boolean
}

export interface WorkspaceWatchStopRequest {
  workspaceId: string
  sessionId?: SessionId
}

export interface WorkspaceWatchStopResponse {
  stopped: boolean
}

/** 外部文件变更事件（由 fs.watch 检测，推送至渲染进程） */
export interface WorkspaceFileChangePayload {
  workspaceId: string
  /** Present when the change belongs to a session-scoped workspace root. */
  sessionId?: SessionId
  /** 变更类型 */
  changeType: 'create' | 'modify' | 'delete' | 'rename'
  /** 文件路径（相对于本次事件所属的监听根目录） */
  path: string
  /** rename 时的旧路径 */
  oldPath?: string
  /** 时间戳 */
  timestamp: string
}

// ─── External Tool Channels ────────────────────────────────────────────────

export type ExternalToolKind = 'ide' | 'terminal' | 'document'

export interface ExternalToolInfo {
  /** Tool unique identifier (e.g. "vscode", "iterm2") */
  id: string
  /** Display name */
  name: string
  /** Kind: IDE, terminal, or document app */
  kind: ExternalToolKind
  /** Whether the tool was found installed on this machine */
  available: boolean
  /** Optional icon hint (for future use) */
  iconHint?: string
}

export interface ToolDetectRequest {
  /** If provided, only detect tools of this kind */
  kind?: ExternalToolKind
}

export interface ToolDetectResponse {
  tools: ExternalToolInfo[]
}

export interface ToolOpenProjectRequest {
  /** Tool ID to open with */
  toolId: string
  /** Workspace root path to open */
  rootPath: string
}

export interface ToolOpenProjectResponse {
  opened: boolean
}

export interface ToolOpenFolderRequest {
  /** Folder path to open in the OS file manager (Finder on macOS, Explorer on Windows) */
  rootPath: string
}

export interface ToolOpenFolderResponse {
  opened: boolean
  /** Error message returned by shell.openPath when it fails; undefined on success */
  error?: string
}

// ─── Built-in Terminal Panel (session-scoped PTY dock) ─────────────────────

/**
 * PTY terminal id, opaque to renderer.
 *
 * Identifies a node-pty process owned by the main process. Lifecycle is
 * independent of the renderer panel — closing the panel only hides UI; only
 * explicit `terminal:kill` (e.g. closing the last tab) terminates the PTY.
 */
export type TerminalId = string

export type TerminalStatus = 'running' | 'exited' | 'error'

export interface TerminalSessionInfo {
  id: TerminalId
  sessionId: SessionId
  workspaceId?: string
  title: string
  cwd: string
  shell: string
  pid?: number
  cols: number
  rows: number
  status: TerminalStatus
  createdAt: string
  updatedAt: string
  exitCode?: number
  signal?: number
}

export interface TerminalListRequest {
  sessionId: SessionId
}

export interface TerminalListResponse {
  terminals: TerminalSessionInfo[]
}

export interface TerminalListActiveRequest {}

export interface TerminalSessionActivity {
  sessionId: SessionId
  running: number
  total: number
}

export interface TerminalListActiveResponse {
  sessions: TerminalSessionActivity[]
}

export interface TerminalCreateRequest {
  sessionId: SessionId
  workspaceId?: string
  /** Override cwd; main process validates against the workspace root. */
  cwd?: string
  /** Tab title; defaults to workspace name. */
  title?: string
  /** Initial pty cols; ignored if omitted, fit on first renderer resize. */
  cols?: number
  /** Initial pty rows. */
  rows?: number
}

export interface TerminalCreateResponse {
  terminal: TerminalSessionInfo
  /** Optional welcome output captured before stream subscription (usually empty). */
  initialOutput?: string
}

export interface TerminalInputRequest {
  terminalId: TerminalId
  data: string
}

export interface TerminalInputResponse {
  accepted: boolean
}

export interface TerminalResizeRequest {
  terminalId: TerminalId
  cols: number
  rows: number
}

export interface TerminalResizeResponse {
  resized: boolean
}

export interface TerminalKillRequest {
  terminalId: TerminalId
}

export interface TerminalKillResponse {
  killed: boolean
}

export interface TerminalRenameRequest {
  terminalId: TerminalId
  title: string
}

export interface TerminalRenameResponse {
  terminal: TerminalSessionInfo
}

export interface TerminalGetBufferRequest {
  terminalId: TerminalId
}

export interface TerminalGetBufferResponse {
  /** Cached output since the last renderer attach; may be empty if the PTY just started. */
  output: string
}

export interface TerminalClearRequest {
  terminalId: TerminalId
}

export interface TerminalClearResponse {
  cleared: boolean
}

/**
 * Streamed events for the built-in terminal panel. Main → renderer fan-out.
 *
 * Renderer filters by `sessionId` to keep tabs isolated when the user
 * switches sessions.
 */
export type TerminalStreamEvent =
  | { type: 'created'; terminal: TerminalSessionInfo }
  | { type: 'data'; terminalId: TerminalId; sessionId: SessionId; data: string }
  | {
      type: 'exit'
      terminalId: TerminalId
      sessionId: SessionId
      exitCode?: number
      signal?: number
    }
  | { type: 'updated'; terminal: TerminalSessionInfo }
  | { type: 'removed'; terminalId: TerminalId; sessionId: SessionId }
  | { type: 'error'; terminalId?: TerminalId; sessionId?: SessionId; message: string }

// ─── Command Channels ────────────────────────────────────────────────────────

export type CommandLayer = 'sdk' | 'builtin' | 'skill' | 'custom'

export type CommandGroup =
  | 'app'
  | 'session'
  | 'model'
  | 'context'
  | 'permission'
  | 'workflow'
  | 'agent'
  | 'mcp'
  | 'skill'
  | 'project-skill'
  | 'resource'
  | 'team'
  | 'git'
  | 'utility'
  | 'system'

export type CommandScope = 'global' | 'workspace' | 'session' | 'workflow' | 'team'

export type CommandRisk = 'none' | 'low' | 'medium' | 'high'

export interface CommandPaletteMeta {
  hidden?: boolean
}

export interface CommandExecuteRequest {
  sessionId: string
  message: string
  /** 命令入队时冻结的会话运行时；forwardToAgent 时继续使用同一份快照。 */
  providerProfileId?: string
  modelId?: string | null
  agentId?: string
  agentAdapter?: SessionAgentAdapter
  permissionMode?: SessionPermissionMode
  chatMode?: SessionChatMode
  reasoningEffort?: SessionReasoningEffort
  fastMode?: boolean
  cliSparkOverride?: CliSparkOverride | null
  attachments?: SessionAttachment[]
  sessionReferences?: SessionReferenceInput[]
}

export interface CommandExecuteResponse {
  success: boolean
  message?: string
  data?: Record<string, unknown>
  forwardToAgent?: boolean
  inChat?: boolean
  started?: boolean
  /** 会话有活跃执行时命令已进入会话队列，等当前 turn 结束后出队执行。 */
  queued?: boolean
  session?: SessionListResponse['sessions'][number]
}

export interface CommandListRequest {
  /** 可选：当前会话 ID，用于扫描该会话所属项目的项目级技能并注入命令面板。 */
  sessionId?: string
}

export interface CommandListItem {
  id: string
  name: string
  aliases: string[]
  layer: CommandLayer
  group: CommandGroup
  description: string
  scope: CommandScope
  risk: CommandRisk
  palette?: CommandPaletteMeta
  usage?: string
  hasSubcommands?: boolean
}

export interface CommandListResponse {
  commands: CommandListItem[]
}

export interface CommandParseRequest {
  message: string
}

export interface CommandParseResponse {
  isCommand: boolean
  name?: string
  subcommand?: string
  args?: string[]
  flags?: Record<string, string>
  targets?: string[]
  freeText?: string
}

// ─── SDK Integrity Channels ──────────────────────────────────────────────────

export interface SdkIntegrityItem {
  /** SDK package name, e.g. '@anthropic-ai/claude-agent-sdk' */
  packageName: string
  /** Display name */
  displayName: string
  /** Whether the SDK is installed and loadable */
  installed: boolean
  /** Installed version string (null if not installed) */
  installedVersion: string | null
  /** Latest version from npm registry (null if check failed) */
  latestVersion: string | null
  /** Whether an update is available */
  updateAvailable: boolean
  /** Whether a latest-version check has been performed */
  latestChecked: boolean
  /** Error message if detection failed */
  error?: string
  /** Managed native runtime status, currently populated for Codex. */
  runtime?: {
    installed: boolean
    installedVersion: string | null
    latestVersion: string | null
    updateAvailable: boolean
    latestChecked: boolean
    targetTriple: string | null
    artifactId: string | null
    error?: string
    /**
     * 非阻塞说明。用于解释「为什么这里显示最新、但云端其实还有更新的制品」，
     * 例如应用内置 SDK 尚未跟上最新的 runtime，需要先升级应用。
     */
    note?: string
  }
}

export interface SdkIntegrityCheckRequest {
  /** If true, also check npm registry for latest versions */
  checkLatest?: boolean
}

export interface SdkIntegrityCheckResponse {
  sdks: SdkIntegrityItem[]
  /** Host runtime tool check results (node, npm, git, etc.) */
  tools: RuntimeToolStatus[]
  /** Timestamp of the check */
  checkedAt: string
}

export interface SdkIntegrityInstallRequest {
  /** Package name to install/update */
  packageName: string
}

export interface SdkIntegrityInstallResponse {
  success: boolean
  message: string
  newVersion?: string
}

export interface SdkIntegrityInstallProgress {
  packageName: string
  state: 'preparing' | 'downloading' | 'verifying' | 'activating' | 'done' | 'error'
  downloaded: number
  total: number
  percent: number | null
  message: string
  artifactId?: string
  version?: string
}

// ─── Shell Environment Channels ───────────────────────────────────────────────

export interface RuntimeToolStatus {
  /** Tool command name (e.g. 'node', 'python') */
  command: string
  /** Display name */
  displayName: string
  /** Whether the tool was found in PATH */
  available: boolean
  /** Resolved absolute path (null if not found) */
  resolvedPath: string | null
  /** Version string (null if not found) */
  version: string | null
  /** Download URL for installation */
  downloadUrl: string
  /**
   * Where the runtime comes from (Git only for now):
   * 'system' = user's PATH, 'bundled' = shipped with the app,
   * 'override' = SPARK_GIT_EXECUTABLE (dev/diagnostics).
   */
  source?: 'system' | 'bundled' | 'override'
}

export interface ShellEnvironmentStatus {
  /** Whether PATH was fixed */
  pathFixed: boolean
  /** The original PATH before fixing */
  originalPath: string | null
  /** The new PATH after fixing (null if unchanged) */
  fixedPath: string | null
  /** Detected runtime tools */
  tools: RuntimeToolStatus[]
  /** Timestamp of last check */
  checkedAt: string
}

export interface EnvGetStatusRequest {}

export interface EnvGetStatusResponse {
  status: ShellEnvironmentStatus
}

export interface EnvRecheckRequest {}

export interface EnvRecheckResponse {
  status: ShellEnvironmentStatus
}

// ─── Playwright Browser Automation Channels ───────────────────────────────────

/**
 * Playwright auto-managed MCP integration status.
 *
 * Exposed by `PlaywrightIntegrityService` and surfaced to the Settings UI.
 */
export interface PlaywrightStatusRequest {}

export interface PlaywrightStatusResponse {
  /** Whether `@playwright/mcp` package is resolvable */
  mcpInstalled: boolean
  /** Resolved version of `@playwright/mcp` (null if not installed) */
  mcpVersion: string | null
  /** Whether `playwright` package is resolvable */
  playwrightInstalled: boolean
  /** Whether any Playwright-compatible browser source is ready */
  browserReady: boolean
  /** Which browser source is currently available for Playwright */
  browserSource: 'bundled' | 'system' | 'none'
  /** Whether the managed `playwright` row exists in `mcp_servers` */
  mcpRegistered: boolean
  /** Whether the user has the managed MCP enabled (DB row `enabled=1`) */
  mcpEnabled: boolean
  /** Current Playwright run mode (headful shows Playwright's own browser) */
  mode: 'headful' | 'headless'
  /** Legacy embedded view flag; always false after spark_browser replaced it. */
  viewOpen: boolean
  /** Legacy CDP endpoint; always null after global CDP 9223 was removed. */
  cdpEndpoint: string | null
  /** Last error encountered during install / browser launch */
  lastError: string | null
}

export interface PlaywrightInstallRequest {
  /** `'mcp'` installs `@playwright/mcp`; `'browser'` runs `playwright install chromium` */
  target: 'mcp' | 'browser'
}

export interface PlaywrightInstallResponse {
  success: boolean
  message: string
  /** Updated version after install (when applicable) */
  newVersion?: string
}

export interface PlaywrightInstallProgress {
  target: 'mcp' | 'browser'
  state: 'starting' | 'downloading' | 'installing' | 'verifying' | 'done' | 'error'
  percent: number | null
  message: string
  logLine: string | null
}

export interface PlaywrightResetConfigRequest {}

export interface PlaywrightResetConfigResponse {
  success: boolean
}

export interface PlaywrightSetModeRequest {
  mode: 'headful' | 'headless'
}

export interface PlaywrightSetModeResponse {
  success: boolean
  mode: 'headful' | 'headless'
}

export interface PlaywrightSetEnabledRequest {
  enabled: boolean
}

export interface PlaywrightSetEnabledResponse {
  success: boolean
  enabled: boolean
}

// ─── FFmpeg Integrity & Video Processing Channels ────────────────────────────

/**
 * FFmpeg 二进制完整性状态。由 `FfmpegIntegrityService` 产出，供设置-完整性面板展示。
 */
export interface FfmpegStatusRequest {}

export interface FfmpegStatusResponse {
  /** ffmpeg 是否可用 */
  ffmpegReady: boolean
  /** 'managed' = 从 minio 下载的；'system' = 系统 PATH；'none' = 不可用 */
  ffmpegSource: 'managed' | 'system' | 'none'
  /** ffmpeg 版本号（从 `ffmpeg -version` 解析） */
  ffmpegVersion: string | null
  /** ffprobe 是否可用（关键帧时间戳解析需要） */
  ffprobeReady: boolean
  /** ffmpeg 可执行文件路径 */
  binaryPath: string | null
  /** 上次安装/检测的错误信息 */
  lastError: string | null
}

export interface FfmpegInstallRequest {
  /** 可选：指定 manifest 里的 artifactId；缺省按当前平台自动选 */
  artifactId?: string
}

export interface FfmpegInstallResponse {
  success: boolean
  message?: string
}

export interface FfmpegInstallProgress {
  state: 'starting' | 'downloading' | 'installing' | 'verifying' | 'done' | 'error'
  /** 0~100；null 表示无法计算（如纯 JS 解压阶段） */
  percent: number | null
  message: string
  logLine: string | null
}

/**
 * 视频处理操作请求（通用 invoke，覆盖 probe/抽帧/剪辑/转码/画面处理）。
 *
 * 每个 operation 对应 FfmpegRunner 的一个方法，params 是该方法参数的序列化形式。
 * 进度通过 `stream:video:process-progress` 推送（按 requestId 关联）。
 */
export interface VideoProcessRequest {
  /** 操作类型 */
  operation:
    | 'probe'
    | 'extractKeyframes'
    | 'extractFramesAtTimes'
    | 'generateThumbnail'
    | 'trim'
    | 'concat'
    | 'segment'
    | 'transcode'
    | 'adjustSpeed'
    | 'reverse'
    | 'crop'
    | 'watermark'
    | 'burnSubtitle'
    | 'extractAudio'
    /** 等比缩放 + 按百分比压缩码率，一次转码完成（params: scalePercent 10~200 / compressPercent 10~90） */
    | 'scaleCompress'
    /**
     * 静态图转视频（视频工作台导出主轨上的图片片段）。
     * params: durationSec 0.1~86400 / fps 1~120 / width、height（≥2 的偶数）/
     * withSilentAudio / audioSampleRate 8000~192000 / audioChannels 1~8
     */
    | 'imageToVideo'
    /**
     * 删除导出过程中产生的中间文件（裁剪片段、图片转视频片段）。
     * 只能删视频产物目录 / 临时目录内的文件；params: additional（其余路径，最多 100 个）。
     */
    | 'removeOutputs'
  /** 媒体类型；缺省 'video'。audio 模式下只允许 trim / adjustSpeed / probe / extractAudio。 */
  kind?: 'video' | 'audio'
  /** 源视频文件绝对路径 */
  input: string
  /** 各操作的参数（结构因 operation 而异） */
  params: Record<string, unknown>
  /** 用于关联进度推送的唯一 id */
  requestId: string
}

export interface VideoProcessResponse {
  success: boolean
  /** 操作结果（结构因 operation 而异，如 probe 返回 VideoProbeInfo、抽帧返回帧列表） */
  result?: unknown
  error?: string
}

export interface VideoProcessProgress {
  requestId: string
  percent: number
  stage: string
}

/** 通用二进制产物安装（ffmpeg 等非技能包） */
export interface BinaryInstallRequest {
  artifactId: string
}

export interface BinaryInstallResponse {
  success: boolean
  destPath?: string
  message?: string
}

export interface BinaryInstallProgress {
  artifactId: string
  downloaded: number
  total: number
}

export interface BrowserOpenExternalRequest {
  url?: string
}

export interface BrowserOpenExternalResponse {
  success: boolean
}

/** `browser-panel:window-open` — 把内置浏览器面板切换为独立窗口（携带当前页 URL） */
export interface BrowserPanelWindowOpenRequest {
  url?: string
}

export interface BrowserPanelWindowOpenResponse {
  success: boolean
  windowId?: number
}

/** `browser-panel:window-restore-panel` — 独立浏览器窗口收回为右侧面板 */
export interface BrowserPanelRestorePanelRequest {
  url?: string
}

export interface BrowserPanelRestorePanelResponse {
  success: boolean
}

/** `browser-panel:pick-to-composer` — 独立窗口内拾取的元素引用转发回主窗口会话输入框 */
export interface BrowserPanelPickToComposerRequest {
  /** BrowserElementReference 的 JSON 序列化（渲染端解析还原） */
  referenceJson: string
}

export interface BrowserPanelPickToComposerResponse {
  success: boolean
}

export interface BrowserLinkMetadata {
  title: string
  faviconUrl?: string
}

export interface BrowserGetLinkMetadataRequest {
  url: string
}

export interface BrowserGetLinkMetadataResponse {
  metadata: BrowserLinkMetadata | null
}

export interface BrowserSubAppOpenRequest {
  url: string
  profileId?: string
  reuse?: boolean
  show?: boolean
  backend?: 'system' | 'internal' | 'auto'
}

export interface BrowserSubAppOpenResponse {
  windowId: string
  profileId: string
  backend?: 'system' | 'internal'
  visible: boolean
  url: string | null
  title: string | null
  injectedScriptCount: number
  networkRuleCount: number
  consoleEventCount: number
}

export interface BrowserSubAppInspectMediaRequest {
  windowId: string
}

export interface BrowserSubAppMediaCandidate {
  url: string
  source: 'video' | 'source' | 'network'
  kind: 'mp4' | 'hls' | 'dash' | 'unknown'
  visible?: boolean
  width?: number
  height?: number
}

export interface BrowserSubAppInspectMediaResponse {
  pageUrl: string | null
  title: string | null
  candidates: BrowserSubAppMediaCandidate[]
}

export interface BrowserSubAppDownloadRequest {
  windowId: string
  url: string
  filename?: string
}

export interface BrowserSubAppDownloadResponse {
  path: string
  filename: string
  size: number
}

export interface BrowserSubAppCloseRequest {
  windowId: string
}

export interface BrowserSubAppCloseResponse {
  ok: true
}

export interface BrowserSubAppOpenDownloadRequest {
  filePath: string
}

export interface BrowserSubAppOpenDownloadResponse {
  opened: boolean
  error?: string
}

export interface BrowserSubAppOpenDownloadFolderResponse {
  opened: boolean
  error?: string
}

export interface BrowserSubAppRevealDownloadRequest {
  filePath: string
}

export interface BrowserSubAppRevealDownloadResponse {
  revealed: boolean
  error?: string
}

export interface BrowserSubAppPreviewDownloadRequest {
  filePath: string
}

export interface BrowserSubAppPreviewDownloadResponse {
  /** 可直接用于 <video>/<audio> src 的 safe-file:// URL；失败时缺省。 */
  url?: string
  error?: string
}

export interface HtmlViewerOpenRequest {
  html: string
  title?: string
  theme?: 'light' | 'dark'
}

export interface HtmlViewerOpenResponse {
  success: boolean
}

/**
 * HTML 内容的隔离运行文档内存登记协议。
 *
 * srcdoc 文档会继承 renderer CSP（script-src 'self' capability-asset:）
 * 导致渲染块的内联脚本被拦；改为 renderer 把合成文档登记到主进程，再以
 * `capability-asset://<token-specific-host>/<token>` 导航加载（自定义 scheme 文档
 * 不继承父策略容器）。put 在挂载/重建时调用，release 在卸载时调用。
 */
export interface HtmlRuntimeDocPutRequest {
  token: string
  document: string
  /** 预览文件所在目录（绝对路径）；登记后文档内相对资源按该目录解析。 */
  assetRoot?: string
}
export interface HtmlRuntimeDocReleaseRequest {
  token: string
}
export interface HtmlRuntimeDocAck {
  ok: true
}

// ─── Window Control Channels ───────────────────────────────────────────────────

export interface WindowMinimizeRequest {}
export interface WindowMinimizeResponse {
  success: boolean
}
export interface WindowMaximizeRequest {}
export interface WindowMaximizeResponse {
  success: boolean
  maximized: boolean
}
export interface WindowCloseRequest {}
export interface WindowCloseResponse {
  success: boolean
}
export interface WindowIsMaximizedRequest {}
export interface WindowIsMaximizedResponse {
  maximized: boolean
}
export interface WindowSetZoomRequest {
  zoomPercent: number
}
export interface WindowSetZoomResponse {
  success: boolean
  zoomPercent: number
}
export interface WindowEnsureWidthRequest {
  /**
   * 期望的窗口最小宽度，CSS 像素（renderer 布局空间的临界值）。
   * 主进程会按当前 zoomFactor 换算成屏幕像素再与 bounds 比较。
   */
  minWidth: number
  allowShrink?: boolean
  /**
   * 是否允许把窗口拉宽到 minWidth。
   * 默认 true（保持向后兼容）。
   *
   * 设置成 false 时，IPC 只会主动缩小窗口或保持当前宽度，
   * 绝不会把一个用户已经主动拖窄的窗口拉回更大的尺寸。
   * 用于在窗口 resize 回调里避免和用户的拖动意图打架，
   * 防止"缩小一点又弹回来"的视觉循环。
   */
  allowGrow?: boolean
}
export interface WindowEnsureWidthResponse {
  success: boolean
  width: number
  changed: boolean
}

// ─── File Patch Channels ───────────────────────────────────────────────────────

export interface FileApplyHunkPatchRequest {
  /** Absolute workspace root path */
  workspaceRootPath: string
  /** File path relative to workspace root */
  filePath: string
  /** The unified diff hunk text to reverse-apply (e.g. the `@@ ... @@` block) */
  hunkDiff: string
  /** Direction: 'reverse' means revert (undo the hunk) */
  direction: 'forward' | 'reverse'
}

export interface FileApplyHunkPatchResponse {
  applied: boolean
  error?: string
}

// ─── File Open Channel ─────────────────────────────────────────────────────────

export interface FileOpenRequest {
  /**
   * Absolute path to the file to open with the OS default application.
   * On Windows the path is opened with the user's default association
   * (e.g. .html → browser, .png → image viewer, .md → editor).
   */
  filePath: string
}

export interface FileOpenResponse {
  /** True when shell.openPath succeeded (returned an empty error string). */
  opened: boolean
  /** Populated with the OS error message when opened=false. */
  error?: string
}

// ─── File Reveal Channel ─────────────────────────────────────────────────────

export interface FileRevealRequest {
  /** Absolute path to the file or directory to highlight in the OS file manager. */
  filePath: string
}

export interface FileRevealResponse {
  /** True when shell.showItemInFolder was invoked. */
  revealed: boolean
  /** Populated when the path is invalid or the call failed. */
  error?: string
}

// ─── File Read Channel ───────────────────────────────────────────────────────

export interface FileReadRequest {
  /** Absolute path to the file to read. */
  filePath: string
  /** Optional caller-specific byte ceiling. The main process rejects before reading the full file. */
  maxBytes?: number
  /** When true, reject files whose leading bytes look binary before decoding/transferring them. */
  rejectBinary?: boolean
}

export type FileReadErrorCode = 'file-too-large' | 'binary-file' | 'not-a-file' | 'read-failed'

export interface FileReadResponse {
  /** File content decoded to UTF-8 string (BOM stripped). */
  content?: string
  /** Detected source encoding ('utf-8' | 'utf-8-bom' | 'utf-16le' | 'utf-16be' | 'gb18030'). Pass back to file:write-text to preserve it on save. */
  encoding?: string
  /** Populated with the error message when the read failed. */
  error?: string
  /** Stable reason for callers that need tailored UI. */
  errorCode?: FileReadErrorCode
  /** Observed file size in bytes when available. */
  size?: number
}

export interface FileReadBinaryRequest {
  /** Absolute path to the file to read. */
  filePath: string
  /** Optional pre-read byte ceiling for callers that transfer file contents over IPC. */
  maxBytes?: number
}

export interface FileReadBinaryResponse {
  /** File content transferred through Electron IPC without text decoding. */
  content?: ArrayBuffer
  /** Populated with the error message when the read failed. */
  error?: string
}

/**
 * `quick-create:cleanup-task-resources` — 删除快速创作任务时清理其专属文件资源。
 *
 * 清理策略（主进程强制校验，渲染端传什么都不会越界删除）：
 *   - 产物文件（assetPaths）：仅删除画布媒体目录（userData/.spark-artifacts/media）下的文件；
 *   - 输入文件（inputPaths）：仅删除 quick-create-inputs 任务专属拷贝目录下的文件；
 *   - 其余路径（用户原始文件、与其他功能共享的粘贴素材目录等）一律跳过不删。
 * 删除优先送系统回收站（可恢复），回收站不可用时回退为直接删除。
 */
export interface QuickCreateCleanupTaskResourcesRequest {
  /** 任务输入素材的候选绝对路径（内部按策略过滤） */
  inputPaths: string[]
  /** 任务产物资产的候选绝对路径（内部按策略过滤） */
  assetPaths: string[]
}

export interface QuickCreateCleanupTaskResourcesResponse {
  /** 实际删除成功的绝对路径 */
  deletedPaths: string[]
  /** 不在允许范围内或已不存在而跳过的绝对路径 */
  skippedPaths: string[]
  /** 尝试删除但失败的路径与原因 */
  errors: Array<{ path: string; message: string }>
}

// ─── File Save / Download Channels ────────────────────────────────────────────

/**
 * `file:save-image` — 让用户把生成的图片 / 附件另存到本地。
 *
 * 使用场景：
 *   - 会话里 agent 生成的图片（路径在 userData 或 workspace 的 .spark-artifacts 下），
 *     用户想保存到自己的下载目录或桌面。
 *   - 附件中的图片想"另存为"。
 *
 * 行为：
 *   - 主进程会调 `dialog.showSaveDialog` 让用户选择目标位置 + 文件名，
 *     然后把源文件复制过去。如果用户取消对话框，返回 saved:false 且无 error。
 *   - 源文件必须在 safe-file 白名单目录（userData / temp / workspace .spark-artifacts）下，
 *     与协议保持一致的安全约束。
 */
export interface FileSaveImageRequest {
  /** 源文件绝对路径（必须在 safe-file 白名单内） */
  sourcePath: string
  /**
   * 推荐的默认文件名（不含目录），例如 "cat.png"。
   * 可选；省略时取源文件的 basename。
   */
  suggestedFileName?: string
  /**
   * 推荐的默认保存目录。可选；省略时用系统 Downloads 目录。
   */
  defaultDirectory?: string
}

export interface FileSaveImageResponse {
  /** 用户确认后实际写入的目标绝对路径（用户取消时为空字符串） */
  savedPath: string
  /** 是否真的写盘成功（用户取消对话框 = false） */
  saved: boolean
  /** 写入失败时的错误信息 */
  error?: string
}

/**
 * `file:save-pasted-image` — 把渲染进程剪贴板里的图片数据写入本地目录，
 * 返回绝对路径，供会话附件或画布资产继续复用。
 */
export interface FileSavePastedImageRequest {
  /** `data:image/png;base64,...` 形式的数据 URL */
  dataUrl: string
  /** 可选 MIME 类型；主进程会优先从 dataUrl 中解析 */
  mimeType?: string
  /** 可选建议文件名前缀，不含扩展名 */
  suggestedBaseName?: string
  /** 画布项目使用画布媒体目录；其余（含缺省/temp）一律写应用级持久目录。 */
  storageScope?: 'temp' | 'canvas'
  /** 画布项目目录；提供时写入该项目的 assets/images。 */
  projectRootPath?: string
}

export interface FileSavePastedImageResponse {
  /** 写入后的绝对路径 */
  filePath: string
  /** 根据 MIME / 文件名推导出的 basename */
  fileName: string
}

/**
 * `file:save-pasted-text` — 把渲染进程剪贴板里的超长纯文本写入应用级持久目录，
 * 返回绝对路径，供会话以文件附件形式引用（避免长文本铺平在输入区与消息气泡中）。
 */
export interface FileSavePastedTextRequest {
  /** 原始纯文本内容，主进程以 UTF-8 写入 .txt 文件 */
  text: string
  /** 可选建议文件名前缀，不含扩展名；可携带可读摘要（主进程会做文件名安全清洗） */
  suggestedBaseName?: string
}

export interface FileSavePastedTextResponse {
  /** 写入后的绝对路径 */
  filePath: string
  /** 写入后的 basename（.txt 结尾） */
  fileName: string
}

/**
 * `file:save-pasted-media` — 把渲染端视频/音频 dataURL 写入画布 assets/videos
 * 或 assets/audio，返回绝对路径。粘贴/拖入/上传按钮三条视频入口共用。
 */
export interface FileSavePastedMediaRequest {
  /** `data:video/mp4;base64,...` / `data:audio/mpeg;base64,...` 形式的数据 URL */
  dataUrl: string
  /** 媒体类型，决定写入 videos 还是 audio 子目录及扩展名映射 */
  kind: 'video' | 'audio'
  /** 可选 MIME 类型；主进程会优先从 dataUrl 中解析 */
  mimeType?: string
  /** 可选建议文件名前缀，不含扩展名 */
  suggestedBaseName?: string
  /** 默认写临时目录；画布项目使用持久目录。 */
  storageScope?: 'temp' | 'canvas'
  /** 画布项目目录；提供时写入该项目的 assets/videos 或 assets/audio。 */
  projectRootPath?: string
}

export interface FileSavePastedMediaResponse {
  /** 写入后的绝对路径 */
  filePath: string
  /** 根据 MIME / 文件名推导出的 basename */
  fileName: string
}

/** 把可编辑图片标注文档写入画布项目的 assets/annotations 目录。 */
export interface FileSaveCanvasAnnotationRequest {
  documentJson: string
  suggestedBaseName?: string
  projectRootPath?: string
  /** 自动草稿与完成保存复用同一侧车文件；仅允许覆盖 annotations 目录内文件。 */
  existingFilePath?: string
}

export interface FileSaveCanvasAnnotationResponse {
  filePath: string
  fileName: string
}

export interface FilePrepareImagePreviewRequest {
  sourcePath: string
}

export interface FilePrepareImagePreviewResponse {
  filePath: string
  fileName: string
  fileUrl: string
}

/** 把用户通过原生文件选择器选中的媒体复制到应用安全目录，供媒体任务输入使用。 */
export interface FilePrepareMediaInputRequest {
  sourcePath: string
  kind: 'image' | 'video' | 'audio'
}

export interface FilePrepareMediaInputResponse {
  filePath: string
  fileName: string
  fileUrl: string
  sizeBytes: number
}

export type SessionImageOptimizationStatus = 'original' | 'optimized' | 'fallback'
export type SessionImageOptimizationReason =
  | 'below_threshold'
  | 'animated'
  | 'unsupported'
  | 'timeout'
  | 'decode_error'
  | 'encode_error'
  | 'write_error'
  | 'batch_timeout'

export interface FilePrepareSessionImagesRequest {
  sourcePaths: string[]
}

export interface SessionImageOptimizationResult {
  sourcePath: string
  outputPath: string
  status: SessionImageOptimizationStatus
  inputBytes: number
  outputBytes: number
  durationMs: number
  reason?: SessionImageOptimizationReason
}

export interface FilePrepareSessionImagesResponse {
  results: SessionImageOptimizationResult[]
}

/** 路径类别探测：用于「添加相关文件或目录」在前端判断选中项是文件还是目录 */
export type FileStatKind = 'file' | 'directory' | 'absent'

export interface FileStatKindRequest {
  path: string
}

export interface FileStatKindResponse {
  /** 路径不存在时为 'absent' */
  kind: FileStatKind
}

// ─── File Operations Channels (Explorer: trash / create / move / copy) ───────
// 用于代码查看器左侧的文件树资源管理器。所有 path 均为相对 workspace root 的 posix 路径，
// 与 WorkspaceTreeEntry.path / WorkspaceFileChangePayload.path 语义一致；
// 绝对路径解析与越界防护（含 symlink 逃逸）由后端 handler 统一负责。

/** 文件冲突策略：error 报错 / overwrite 覆盖 / merge 合并（仅目录对目录）/ rename 自动改名（仅 copy） */
export type FileConflictPolicy = 'error' | 'overwrite' | 'merge' | 'rename'

/** 文件操作通用结果（trash/create-file/create-directory/move/copy 共用） */
export interface FileOperationResult {
  ok: boolean
  /** 失败原因（路径越界 / 目标已存在 / 源不存在 / 回收站不可用等） */
  error?: string
  /** rename 策略下后端实际使用的目标相对路径（可能与请求 toPath 不同）；前端据此提示「已复制为 xxx_copy」 */
  finalPath?: string
}

export interface FileTrashRequest {
  workspaceId: string
  sessionId?: SessionId
  /** 相对 workspace root 的 posix 路径 */
  path: string
}

export interface FileCreateFileRequest {
  workspaceId: string
  sessionId?: SessionId
  /** 相对 workspace root 的 posix 路径；父目录不存在时自动 mkdir -p */
  path: string
  /** 初始内容（可选，默认创建空文件） */
  content?: string
}

export interface FileCreateDirectoryRequest {
  workspaceId: string
  sessionId?: SessionId
  /** 相对 workspace root 的 posix 路径；支持递归创建多层 */
  path: string
}

export interface FileMoveRequest {
  workspaceId: string
  sessionId?: SessionId
  fromPath: string
  toPath: string
  /** 目标已存在时的处理策略（默认 error） */
  ifExists?: FileConflictPolicy
}

export interface FileCopyRequest {
  workspaceId: string
  sessionId?: SessionId
  fromPath: string
  toPath: string
  /** 目标已存在时的处理策略（默认 error） */
  ifExists?: FileConflictPolicy
}

// ─── Scheduled Task Channels ──────────────────────────────────────────────────

export type ScheduledTaskTriggerType = 'interval' | 'cron' | 'once'
export type ScheduledTaskScope = 'global' | 'session'
export type ScheduledTaskStatus = 'idle' | 'running' | 'disabled' | 'error'
export type ScheduledTaskConcurrencyPolicy = 'skip' | 'queue' | 'cancel'
export type ScheduledTaskRetryBackoff = 'fixed' | 'linear' | 'exponential'

export interface ScheduledTaskNotification {
  id: string
  url: string
  triggers: ('onSuccess' | 'onFailure' | 'onRetry' | 'onDisabled')[]
  headers?: Record<string, string>
  bodyTemplate?: string
}

export interface ScheduledTaskItem {
  id: string
  name: string
  description: string
  enabled: boolean
  scope: ScheduledTaskScope
  sessionId: string | null
  pausedByArchive: boolean
  skipIfSessionRunning: boolean
  continueOnError: boolean
  triggerType: ScheduledTaskTriggerType
  intervalSeconds: number | null
  cronExpression: string | null
  runAt: string | null
  timezone: string
  startAt: string | null
  endAt: string | null
  maxExecutions: number
  agentId: string | null
  teamId: string | null
  modelId: string | null
  workspaceId: string | null
  promptTemplate: string
  permissionMode: string
  permissionProfileId: string | null
  timeoutSeconds: number
  maxRetries: number
  retryDelaySeconds: number
  retryBackoff: ScheduledTaskRetryBackoff
  notifications: ScheduledTaskNotification[]
  concurrencyPolicy: ScheduledTaskConcurrencyPolicy
  tags: string[]
  historyRetentionDays: number
  status: ScheduledTaskStatus
  executionCount: number
  successCount: number
  failureCount: number
  lastRunAt: string | null
  nextRunAt: string | null
  lastError: string | null
  currentExecutionId: string | null
  createdAt: string
  updatedAt: string
}

export interface ScheduledTaskCreateRequest {
  name: string
  description?: string
  enabled?: boolean
  scope?: ScheduledTaskScope
  sessionId?: string | null
  skipIfSessionRunning?: boolean
  continueOnError?: boolean
  triggerType: ScheduledTaskTriggerType
  intervalSeconds?: number | null
  cronExpression?: string | null
  runAt?: string | null
  timezone?: string
  startAt?: string | null
  endAt?: string | null
  maxExecutions?: number
  agentId?: string | null
  teamId?: string | null
  modelId?: string | null
  workspaceId?: string | null
  promptTemplate: string
  permissionMode?: string
  permissionProfileId?: string | null
  timeoutSeconds?: number
  maxRetries?: number
  retryDelaySeconds?: number
  retryBackoff?: ScheduledTaskRetryBackoff
  notifications?: ScheduledTaskNotification[]
  concurrencyPolicy?: ScheduledTaskConcurrencyPolicy
  tags?: string[]
  historyRetentionDays?: number
}

export interface ScheduledTaskCreateResponse {
  task: ScheduledTaskItem
}

export interface ScheduledTaskUpdateRequest {
  id: string
  name?: string
  description?: string
  enabled?: boolean
  skipIfSessionRunning?: boolean
  continueOnError?: boolean
  triggerType?: ScheduledTaskTriggerType
  intervalSeconds?: number | null
  cronExpression?: string | null
  runAt?: string | null
  timezone?: string
  startAt?: string | null
  endAt?: string | null
  maxExecutions?: number
  agentId?: string | null
  teamId?: string | null
  modelId?: string | null
  workspaceId?: string | null
  promptTemplate?: string
  permissionMode?: string
  permissionProfileId?: string | null
  timeoutSeconds?: number
  maxRetries?: number
  retryDelaySeconds?: number
  retryBackoff?: ScheduledTaskRetryBackoff
  notifications?: ScheduledTaskNotification[]
  concurrencyPolicy?: ScheduledTaskConcurrencyPolicy
  tags?: string[]
  historyRetentionDays?: number
}

export interface ScheduledTaskUpdateResponse {
  task: ScheduledTaskItem
}

export interface ScheduledTaskDeleteRequest {
  id: string
}

export interface ScheduledTaskDeleteResponse {
  success: boolean
}

export interface ScheduledTaskListRequest {
  status?: string
  enabled?: boolean
  tags?: string[]
  query?: string
  scope?: ScheduledTaskScope
  sessionId?: string
}

export interface ScheduledTaskListResponse {
  tasks: ScheduledTaskItem[]
}

export interface ScheduledTaskGetRequest {
  id: string
}

export interface ScheduledTaskGetResponse {
  task: ScheduledTaskItem | null
}

export interface ScheduledTaskToggleRequest {
  id: string
  enabled: boolean
}

export interface ScheduledTaskToggleResponse {
  task: ScheduledTaskItem
}

export interface ScheduledTaskRunNowRequest {
  id: string
}

export interface ScheduledTaskRunNowResponse {
  execution: TaskExecutionItem
}

// ─── Scheduled Task Import/Export ────────────────────────────────────────────

/**
 * `scheduled-task:export` — 内存内构造 ExportPayload（不写文件）。
 * 调用方一般会立刻跟 `scheduled-task:export-to-file` 写盘。
 */
export interface ScheduledTaskExportRequest {
  /** 要导出的任务 id 列表；空数组表示导出全部 */
  ids: string[]
}

export interface ScheduledTaskExportResponse {
  payload: ScheduledTaskExportPayload
}

/**
 * `scheduled-task:import` — 直接在内存里导入 ExportPayload。
 * 主要被 `scheduled-task:import-from-file` 在读取文件后调用。
 */
export interface ScheduledTaskImportRequest {
  payload: ScheduledTaskExportPayload
  mode: ScheduledTaskImportMode
}

export interface ScheduledTaskImportResponse extends ScheduledTaskImportResult {}

/**
 * `scheduled-task:export-to-file` — 弹保存对话框并写入 .json。
 * 返回 filePath 供 UI 提示用户。
 */
export interface ScheduledTaskExportToFileRequest {
  ids: string[]
}

export interface ScheduledTaskExportToFileResponse {
  /** 实际写入路径；用户取消时为空字符串 */
  filePath: string
  /** 写入的任务数量（仅用于 UI 反馈）*/
  count: number
}

/**
 * `scheduled-task:import-from-file` — 弹打开对话框、读文件、解析为 payload。
 * 实际写入数据库需要再调用 `scheduled-task:import`（让 UI 走预览流程）。
 */
export interface ScheduledTaskImportFromFileRequest {}

export interface ScheduledTaskImportFromFileResponse {
  /** 用户取消时为 null */
  payload: ScheduledTaskExportPayload | null
  /** 实际读取路径（成功或失败时都填，方便 UI 提示）*/
  filePath: string
}

// ─── Task Execution ──────────────────────────────────────────────────────────

export type TaskExecutionStatus = 'running' | 'completed' | 'failed' | 'cancelled' | 'timeout'

export interface TaskExecutionItem {
  id: string
  taskId: string
  sessionId: string | null
  startedAt: string
  completedAt: string | null
  durationMs: number | null
  status: TaskExecutionStatus
  output: string | null
  error: string | null
  tokenUsage: unknown | null
  retryAttempt: number
  parentExecutionId: string | null
  triggerType: string | null
  createdAt: string
}

export interface TaskExecutionListRequest {
  taskId: string
  page?: number
  pageSize?: number
  status?: string
}

export interface TaskExecutionListResponse {
  executions: TaskExecutionItem[]
  total: number
}

export interface TaskExecutionGetRequest {
  id: string
}

export interface TaskExecutionGetResponse {
  execution: TaskExecutionItem | null
}

export interface TaskExecutionCancelRequest {
  id: string
}

export interface TaskExecutionCancelResponse {
  success: boolean
}

export interface TaskExecutionStatsRequest {
  taskId: string
}

export interface TaskExecutionStatsResponse {
  stats: {
    total: number
    completed: number
    failed: number
    avgDurationMs: number | null
    totalTokenUsage: number
  }
}

// ─── Remote Connections Channels ────────────────────────────────────────────

export type RemoteChannelType = 'telegram' | 'feishu' | 'qq' | 'wechat' | 'wechat-claw'
export type RemoteConnectionStatus =
  | 'disabled'
  | 'draft'
  | 'pending-pairing'
  | 'connected'
  | 'error'
export type RemotePairingMode = 'code' | 'qr'

export interface RemoteConnectionCredentials {
  botToken?: string
  appId?: string
  appSecret?: string
  webhookUrl?: string
  qqBotAppId?: string
  qqBotToken?: string
  qqBotSecret?: string
  clawEndpoint?: string
  clawAccessToken?: string
  wechatBotToken?: string
  wechatBotId?: string
  wechatApiBaseUrl?: string
  wechatAuthorizedUserId?: string
}

export interface RemoteConnectionCapabilities {
  sendMessages: boolean
  /** Allow the assistant to proactively push notifications to this chat (spark_notify). */
  proactivePush: boolean
  switchModel: boolean
  switchSession: boolean
  switchAgent: boolean
  manageWorkspace: boolean
  runCommands: boolean
  approvePermissions: boolean
  observeDesktop: boolean
  controlDesktop: boolean
  useInternalBrowser: boolean
  transferFiles: boolean
  manageRuntime: boolean
  dangerousActions: boolean
}

/** Commands shown in Telegram's native bot command menu for new connections. */
export const DEFAULT_TELEGRAM_REMOTE_COMMANDS = [
  'start',
  'help',
  'status',
  'projects',
  'sessions',
  'new-session',
  'channels',
  'models',
  'agents',
  'reasoning',
  'permissions',
  'progress',
  'queue',
  'cancel',
  'approve',
  'deny',
] as const

/**
 * Commands registered into QQ's native command panel (指令面板) for new connections.
 * QQ limits each panel item name to 14 characters, so only short commands are
 * listed by default; longer commands can still be added manually and are
 * skipped at sync time when they exceed the limit.
 */
export const DEFAULT_QQ_REMOTE_COMMANDS = [
  'start',
  'help',
  'status',
  'projects',
  'sessions',
  'new-session',
  'channels',
  'models',
  'agents',
  'reasoning',
  'permissions',
  'progress',
  'queue',
  'cancel',
  'approve',
  'deny',
] as const

export interface RemotePairedDevice {
  id: string
  remoteUserId: string
  displayName?: string
  channelThreadId?: string
  pairedAt: string
  lastSeenAt?: string
}

/** Runtime defaults belong to one remote chat, not to the bot credential. */
export interface RemoteRouteBinding {
  externalId: string
  defaultSessionId?: string
  defaultWorkspaceId?: string
  defaultProviderProfileId?: string
  defaultModelId?: string
  defaultAgentId?: string
  defaultPermissionMode?: SessionPermissionMode
  defaultReasoningEffort?: SessionReasoningEffort
}

export interface RemotePairingChallenge {
  code: string
  mode: RemotePairingMode
  expiresAt: string
  qrPayload: string
}

export interface RemoteConnectionConfig {
  id: string
  channel: RemoteChannelType
  name: string
  enabled: boolean
  status: RemoteConnectionStatus
  credentials: RemoteConnectionCredentials
  commandPrefix: string
  allowedUserIds: string[]
  allowedChatIds: string[]
  routeBindings?: RemoteRouteBinding[]
  defaultSessionId?: string
  /** Allow multiple remote connections to intentionally share one session and its runtime state. */
  allowSharedSession?: boolean
  /** Remote project used when creating the next session. */
  defaultWorkspaceId?: string
  defaultProviderProfileId?: string
  defaultModelId?: string
  defaultAgentId?: string
  defaultPermissionMode?: SessionPermissionMode
  defaultReasoningEffort?: SessionReasoningEffort
  telegramCommands: string[]
  /** Command names registered into QQ's native command panel (指令面板). */
  qqCommands: string[]
  capabilities: RemoteConnectionCapabilities
  pairing?: RemotePairingChallenge
  pairedDevices: RemotePairedDevice[]
  createdAt: string
  updatedAt: string
  lastConnectedAt?: string
  lastError?: string
}

export interface RemoteConnectionGlobalSettings {
  enabled: boolean
  requirePairing: boolean
  allowQrPairing: boolean
  pairingTtlMinutes: number
  localWebhookPort: number
  publicBaseUrl?: string
}

export interface RemoteCommandDefinition {
  name: string
  usage: string
  description: string
  capability: keyof RemoteConnectionCapabilities | 'system'
}

export interface RemoteListRequest {}
export interface RemoteListResponse {
  connections: RemoteConnectionConfig[]
  global: RemoteConnectionGlobalSettings
  commandCatalog: RemoteCommandDefinition[]
}

export interface RemoteSaveRequest {
  connection: Omit<Partial<RemoteConnectionConfig>, 'defaultSessionId'> &
    Pick<RemoteConnectionConfig, 'channel' | 'name'> & {
      defaultSessionId?: string | null
    }
}
export interface RemoteSaveResponse {
  connection: RemoteConnectionConfig
}

export interface RemoteDeleteRequest {
  id: string
}
export interface RemoteDeleteResponse {
  deleted: boolean
}

export interface RemoteTestRequest {
  id: string
}
export interface RemoteTestResponse {
  ok: boolean
  status: RemoteConnectionStatus
  message: string
}

export interface RemoteCreateBotDraftRequest {
  channel: RemoteChannelType
  name?: string
  openConsole?: boolean
}
export interface RemoteCreateBotDraftResponse {
  connection: RemoteConnectionConfig
  consoleUrl: string
  instructions: string[]
}

export interface RemoteWechatLoginStartRequest {
  id: string
}
export interface RemoteWechatLoginStartResponse {
  loginId: string
  qrPayload: string
  expiresAt: string
}
export type RemoteWechatLoginStatus =
  | 'wait'
  | 'scaned'
  | 'need_verifycode'
  | 'confirmed'
  | 'expired'
  | 'verify_code_blocked'
  | 'binded_redirect'
export interface RemoteWechatLoginPollRequest {
  id: string
  loginId: string
  verifyCode?: string
}
export interface RemoteWechatLoginPollResponse {
  status: RemoteWechatLoginStatus
  message: string
  connection?: RemoteConnectionConfig
}
export interface RemoteWechatLoginCancelRequest {
  id: string
  loginId: string
}
export interface RemoteWechatLoginCancelResponse {
  cancelled: boolean
}

export interface RemoteGeneratePairingRequest {
  id: string
  mode: RemotePairingMode
}
export interface RemoteGeneratePairingResponse {
  connection: RemoteConnectionConfig
  pairing: RemotePairingChallenge
}

export interface RemoteConfirmPairingRequest {
  id: string
  code: string
  remoteUserId: string
  displayName?: string
  channelThreadId?: string
}
export interface RemoteConfirmPairingResponse {
  ok: boolean
  connection: RemoteConnectionConfig
}

export interface RemoteCommandCatalogRequest {}
export interface RemoteCommandCatalogResponse {
  commands: RemoteCommandDefinition[]
}

export interface RemoteExecuteCommandRequest {
  id: string
  message: string
  sessionId?: string
}
export interface RemoteMessageAction {
  label: string
  command: string
  style?: 'default' | 'primary' | 'danger'
}
export interface RemoteExecuteCommandResponse {
  ok: boolean
  title: string
  text: string
  actions?: RemoteMessageAction[]
}

export interface RemoteRuntimeStatusRequest {}
export interface RemoteRuntimeStatusResponse {
  running: boolean
  port: number | null
  localBaseUrl: string | null
  polling: Array<{
    connectionId: string
    running: boolean
    lastError?: string
  }>
  longConnections: Array<{
    connectionId: string
    channel: 'feishu' | 'qq'
    running: boolean
    lastError?: string
  }>
}

// ─── App Startup Channels ────────────────────────────────────────────────────

export interface AppStartupSettingsRequest {}
export interface AppStartupSettingsResponse {
  supported: boolean
  openAtLogin: boolean
  openAsHidden: boolean
}

export interface AppSetStartupSettingsRequest {
  openAtLogin: boolean
  openAsHidden?: boolean
}
export interface AppSetStartupSettingsResponse extends AppStartupSettingsResponse {}

// ─── Context Governor Channels ───────────────────────────────────────────────

export interface ContextPreferenceItem {
  id: string
  workspaceId: string
  filePath: string
  action: 'pin' | 'exclude'
  enabled: boolean
  createdAt: string
  updatedAt: string
}

export interface ContextPreferenceListRequest {
  workspaceId: string
  action?: 'pin' | 'exclude'
}

export interface ContextPreferenceListResponse {
  preferences: ContextPreferenceItem[]
}

export interface ContextPreferenceSetRequest {
  workspaceId: string
  filePath: string
  action: 'pin' | 'exclude'
  enabled?: boolean
}

export interface ContextPreferenceSetResponse {
  preference: ContextPreferenceItem
}

export interface ContextPreferenceDeleteRequest {
  id: string
}

export interface ContextPreferenceDeleteResponse {
  deleted: boolean
}

// ─── Hook Channels ───────────────────────────────────────────────────────

export interface HookTriggerRequest {
  sessionId: string
  node: HookNode
  title?: string
  body?: string
}

export type SystemNotificationNavigateReason = HookNode | 'plan_approval' | 'hook'

export type SystemNotificationViewTarget =
  | 'chat'
  | 'workflows'
  | 'agents'
  | 'board'
  | 'canvas'
  | 'scheduled-tasks'
  | 'skills'
  | 'skill-store'
  | 'mcp'
  | 'providers'
  | 'settings'
  | 'lobe-preview'
  | 'account-center'
  | 'onboarding'

export type SystemNotificationNavigateRequest =
  | { target: 'session'; sessionId: string; reason?: SystemNotificationNavigateReason }
  | {
      target: 'view'
      view: SystemNotificationViewTarget
      reason?: SystemNotificationNavigateReason
    }

export interface HookTriggerResponse {
  triggered: boolean
}

export interface HookPlaySoundRequest {}

export interface HookPlaySoundResponse {
  played: boolean
}

export interface HookShowNotificationRequest {
  title: string
  body?: string
}

export interface HookShowNotificationResponse {
  shown: boolean
}

// ─── Canvas Media Generation Channels ────────────────────────────────────────

/**
 * `canvas:media-capabilities:list` — 列出当前可用于画布多媒体任务的 provider profile。
 *
 * 返回的 profile 不含 API key（key 只在主进程内用于实际调用）。
 * 渲染进程据此决定哪些 operation（文生图 / 文生音频 / 文生视频 / 图生视频）可用。
 */
export interface CanvasMediaCapabilityItem {
  providerProfileId: string
  name: string
  defaultModel: string
  mediaProvider: MediaProviderKind | null
  mediaApiType: MediaApiType | null
  mediaCapabilities: MediaCapabilityId[]
  mediaModels?: CanvasMediaModelSummary[]
}

export interface CanvasMediaCapabilitiesListRequest {}

export interface CanvasMediaCapabilitiesListResponse {
  providers: CanvasMediaCapabilityItem[]
}

export interface CanvasMediaModelCapabilitySummary {
  id: string
  label: string
  input: MediaModelManifest['capabilities'][number]['input']
  rolePolicy?: MediaModelManifest['capabilities'][number]['rolePolicy']
  output: MediaModelManifest['capabilities'][number]['output']
  paramSchema: Record<string, unknown>
  defaults?: Record<string, unknown>
}

export interface CanvasMediaModelSummary {
  manifestId: string
  providerProfileId?: string
  providerName?: string
  providerIcon?: ProviderIconConfig
  providerKind: string
  modelId: string
  effectiveModelId: string
  displayName: string
  domains: MediaModelManifest['domains']
  invocationMode: MediaModelManifest['invocation']['mode']
  capabilities: CanvasMediaModelCapabilitySummary[]
  sourceUrls: string[]
  enabled: boolean
  defaults?: Record<string, unknown>
}

export interface CanvasMediaModelsListRequest {
  providerProfileId?: string
  providerKind?: string
  capability?: string
  enabledOnly?: boolean
  /** Return global manifest catalog instead of only configured provider-bound models. */
  catalogOnly?: boolean
}

export interface CanvasMediaModelsListResponse {
  models: CanvasMediaModelSummary[]
}

export interface CanvasMediaModelDescribeRequest {
  manifestId: string
  providerProfileId?: string
}

export interface CanvasMediaModelDescribeResponse {
  manifest: MediaModelManifest | null
  model: CanvasMediaModelSummary | null
}

/**
 * `canvas:media:prune-model-params` — 画布提交前按目标 manifest 的 Contract V2
 * 裁剪 modelParams，避免上游节点继承 / preset / extraJson 中的字段误传给 provider
 * 触发 400。renderer 不直接持有 manifest，由 main 进程用 catalog 解析后调用
 * compileMediaRequest(mode='canvas')，返回裁剪结果与 droppedParams 供任务详情展示。
 */
export interface CanvasMediaPruneModelParamsRequest {
  manifestId: string
  providerProfileId?: string | undefined
  capabilityId: string
  modelId?: string | undefined
  prompt?: string | undefined
  validateSubmission?: boolean | undefined
  modelParams: Record<string, unknown>
  /**
   * 最终提交预校验会携带输入文件的传输描述，供供应商校验 URL、dataUrl 摘要、本地
   * 路径及 conditionals.drop_when_input_kind；不传原始 Buffer 或完整 base64。
   */
  inputFiles?: CanvasMediaTaskInputFile[] | undefined
}

export interface CanvasMediaPruneModelParamsResponse {
  /** 裁剪后的 canonical modelParams（已过滤 forbidden/local/unknown；aliases 由执行 adapter 映射）。 */
  prunedModelParams: Record<string, unknown>
  /** 被丢弃的字段及原因，用于任务详情展示和 agent 自我纠正。 */
  droppedParams: MediaDroppedParam[]
  /** 非阻断性提示（如 missing_param_policy、compat_passthrough）。 */
  warnings: MediaContractWarning[]
  /** Schema 校验失败摘要（severity='error' 仍允许任务下发，但应在 UI 提示）。 */
  validationIssues: MediaContractIssue[]
  /** 解析失败时（manifest 不存在等）返回 fallback 原值，由调用方决定是否继续。 */
  fallbackReason?: string | undefined
}

/**
 * `canvas:media:prune-model-params-by-inline-manifest` — Provider 配置 UX 的 dry-run：
 * 用户在自定义 manifest 编辑器中改完 JSON 还未保存时，按 inline manifest + capabilityId
 * 试编译一次，看裁剪结果与 droppedParams，避免「保存后才发现 strict 误删字段」。
 *
 * 与 `prune-model-params` 不同：manifest 内联传入，不查 catalog，不需要 manifestId。
 */
export interface CanvasMediaPruneModelParamsByInlineManifestRequest {
  manifest: MediaModelManifest
  capabilityId: string
  modelParams: Record<string, unknown>
  inputFiles?: Array<{ type: string; role?: string | undefined }> | undefined
}

export interface CanvasMediaPruneModelParamsByInlineManifestResponse {
  prunedModelParams: Record<string, unknown>
  droppedParams: MediaDroppedParam[]
  warnings: MediaContractWarning[]
  validationIssues: MediaContractIssue[]
  fallbackReason?: string | undefined
}

/**
 * `canvas:media:preview-template-invocation` — Provider 编辑器的本地请求预览。
 *
 * 只编译请求，不发起网络调用；api key 在主进程中以固定占位符注入，renderer
 * 永远不会拿到真实密钥。用于保存前检查 endpoint、鉴权、请求体类型和模板变量。
 */
export interface CanvasMediaPreviewTemplateInvocationRequest {
  manifest: MediaModelManifest
  capabilityId: string
  modelId?: string | undefined
  apiEndpoint?: string | undefined
  prompt?: string | undefined
  modelParams: Record<string, unknown>
}

export interface CanvasMediaPreviewTemplateInvocationResponse {
  valid: boolean
  request?: {
    method: string
    url: string
    headers: Record<string, string>
    body?: string | undefined
  }
  poll?: MediaInvocationRequest | undefined
  warnings: string[]
  issues: Array<{ path: string; message: string }>
}

/**
 * `canvas:task:create-media` — 通过平台 adapter 执行一次多媒体生成。
 *
 * 主进程解析可用 provider + API key（不外泄），调用 MediaRouterService，
 * 把产物落盘到 `.spark-artifacts/media/<kind>`，返回 asset 元信息。
 */
export interface CanvasMediaTaskInputFile extends MediaInputMetadata {
  fileId?: string
  path?: string
  url?: string
  dataUrl?: string
  mimeType?: string
  type: 'image' | 'audio' | 'video' | 'file'
  role?: 'input' | 'first_frame' | 'last_frame' | 'reference' | 'mask'
}

export interface CanvasMediaTaskCreateRequest {
  /** Renderer-local canvas project id, used only for async stream routing. */
  projectId?: string
  /** Renderer-local canvas task id, used only for async stream routing. */
  clientTaskId?: string
  operation: CanvasOperationType
  prompt?: string
  negativePrompt?: string
  inputFiles?: CanvasMediaTaskInputFile[]
  /** 指定 provider profile；缺省由 router 自动选择首个支持该 capability 的 */
  providerProfileId?: string | null
  /** 指定 manifest；用于精确匹配 requestTemplate/response/polling。 */
  manifestId?: string | null
  /** 指定 provider 内实际调用的模型；缺省使用 Provider defaultModel / manifest 默认模型 */
  modelId?: string | null
  modelParams?: Record<string, unknown>
  /** User confirmed preflight warnings and asked the runtime to continue. */
  skipParameterValidation?: boolean
  /** false means return immediately and push completion through stream:canvas:media-task. */
  waitForCompletion?: boolean
  /** 产物落盘根目录；缺省使用 userData/.spark-artifacts/media */
  outputDir?: string
}

export interface CanvasMediaTaskAsset {
  type: 'image' | 'audio' | 'video' | 'text'
  filePath?: string
  url?: string
  /** 图片预览用的 data URL（仅小图回传，避免 renderer 无法访问 file://） */
  previewDataUrl?: string
  mimeType?: string
  width?: number
  height?: number
  durationMs?: number
  contentText?: string
  /** 产物级标题（如「首帧」「尾帧」）；物化资源节点时优先于默认「图片 N」 */
  title?: string
}

export interface CanvasMediaTaskCreateResponse {
  runtimeTaskId?: string
  status?: 'running' | 'succeeded' | 'failed' | 'cancelled'
  providerProfileId: string
  provider: string
  model: string
  mode: 'sync' | 'async'
  requestId?: string
  /** Provider-owned task identifier. Kept separate from the local runtime ID. */
  providerTaskId?: string
  assets: CanvasMediaTaskAsset[]
  /** 轮询任务提交接口的响应摘要；在 provider 返回任务 ID 后立即回写。 */
  submitResponse?: unknown
  rawResponse?: unknown
  /** 实际发给 provider 的请求摘要（method + url + 已截断 body），用于任务详情展示。 */
  requestCall?: MediaRequestCall
  error?: { code: string; message: string }
  /** 本地/异步任务的阶段进度；旧 Provider 响应可省略。 */
  progress?: number
  stage?: string
  message?: string
  /** Whether the persisted task has a protocol-specific resume path. */
  pollingAvailable?: boolean
  pollingUnavailableReason?: string
}

export interface CanvasMediaTaskRepollRequest {
  /** Renderer-local canvas project id, used only for async stream routing. */
  projectId: string
  /** Renderer-local canvas task id, used only for async stream routing. */
  clientTaskId: string
  /** Persisted media runtime task id; required for durable recovery when available. */
  runtimeTaskId?: string
  /** Provider profile captured by the original task. */
  providerProfileId: string
  /** Provider task id captured from the original submit response. */
  providerTaskId: string
}

export interface CanvasMediaTaskRepollResponse extends CanvasMediaTaskCreateResponse {
  /** Whether the request entered a provider status query rather than a new submit. */
  repoll: true
  /** Human-readable reason when the existing task cannot be resumed. */
  repollUnavailableReason?: string
}

export interface CanvasMediaTaskGetRequest {
  /** Persisted media runtime task id returned by the original submit response. */
  runtimeTaskId: string
}

/**
 * 只读查询持久化媒体任务的真实状态；不触发轮询、不做归属校验。
 * 用于视图重新挂载时对账「渲染端事件丢失导致停在 running」的任务记录。
 */
export interface CanvasMediaTaskGetResponse extends CanvasMediaTaskCreateResponse {
  /** Whether the runtime still holds a persisted record for this task id. */
  found: boolean
  /** Human-readable reason when the record cannot be returned. */
  getUnavailableReason?: string
}

export interface CanvasDepthModelStatusRequest {}
export interface CanvasDepthModelStatusResponse {
  state: 'missing' | 'installing' | 'ready' | 'error'
  version?: string
  error?: string
  /**
   * 主进程当前仍在运行的本地深度视频任务数（含模型下载/推理阶段）。
   * 深度任务主进程侧同时只允许一个在跑；渲染进程据此在提交前给出即时提示。
   * 旧版本主进程不返回该字段，调用方按 0 处理。
   */
  runningDepthTaskCount?: number
}
export interface CanvasDepthModelInstallRequest {}
export type CanvasDepthModelInstallResponse = CanvasDepthModelStatusResponse
export interface CanvasDepthVideoRenderOptions {
  /** 反相：255-v，得到「近暗远亮」的经典 depth map 观感（默认 false） */
  invert?: boolean
  /** 伪彩色映射；非 none 时输出 RGB 视频（默认 'none' 灰度） */
  colormap?: 'none' | 'turbo' | 'viridis'
  /** 时序平滑强度 0-1，0=逐帧原始深度，越大越平滑（默认 0.25） */
  smoothStrength?: number
  /** 对比度增强 0-10（归一化分位裁剪百分比），越大明暗对比越强（默认 2） */
  contrast?: number
}
export interface CanvasDepthVideoTaskCreateRequest {
  projectId: string
  clientTaskId: string
  inputPath: string
  preserveAudio?: boolean
  renderOptions?: CanvasDepthVideoRenderOptions
}
export interface CanvasDepthVideoTaskCancelRequest {
  runtimeTaskId: string
}
export interface CanvasDepthVideoTaskCancelResponse {
  cancelled: boolean
}
export interface CanvasAudioExtractTaskCreateRequest {
  projectId: string
  clientTaskId: string
  inputPath: string
  /** 'copy'=原轨抽取；mp3/aac/wav 为重编码（默认 mp3） */
  audioFormat?: 'copy' | 'mp3' | 'aac' | 'wav'
  /** 源视频文件名（不含扩展名），用于语义化产物命名，如 `宣传片_audio.mp3` */
  sourceFileName?: string
}
export interface CanvasAudioExtractTaskCancelRequest {
  runtimeTaskId: string
}
export interface CanvasAudioExtractTaskCancelResponse {
  cancelled: boolean
}
export interface CanvasFrameExtractTaskCreateRequest {
  projectId: string
  clientTaskId: string
  inputPath: string
  /** 源视频文件名（不含扩展名），用于语义化产物命名，如 `宣传片_首帧.jpg` */
  sourceFileName?: string
}
export interface CanvasFrameExtractTaskCancelRequest {
  runtimeTaskId: string
}
export interface CanvasFrameExtractTaskCancelResponse {
  cancelled: boolean
}

/**
 * `canvas:task:generate-text` — 通过文本模型(Provider)执行一次文本生成。
 * 覆盖 text_generate / text_rewrite / prompt_optimize；走 anthropic/openai-compatible chat。
 */
export interface CanvasTextTaskCreateRequest {
  operation: CanvasOperationType
  /** 用户提示词 / 待改写或优化的文本 */
  prompt: string
  /** 反向/约束提示词（可选，拼进 system） */
  negativePrompt?: string
  /**
   * 上游输入文件（如「提取风格」节点接的图片）。文本/多模态模型需要把图片作为
   * vision 输入随消息一起发送，否则诸如「请分析输入图片的视觉风格」之类的提示词
   * 因为没收到图而凭空作答。仅图片类型会被转成 vision 输入。
   */
  inputFiles?: CanvasMediaTaskInputFile[]
  /** 模型参数（如 temperature / maxTokens），透传给文本模型。 */
  modelParams?: Record<string, unknown>
  /** Spark 统一推理强度；主进程会按目标 provider/adapter 映射成合法枚举。 */
  reasoningEffort?: SessionReasoningEffort
  /** 指定 provider profile；缺省自动选第一个可用文本 provider */
  providerProfileId?: string | null
  /** 指定模型；缺省用 provider defaultModel */
  modelId?: string | null
  /**
   * 指定专属 agent（应用内 agent 管理配置的 ManagedAgent）。
   * 命中时：用 agent 的人设 prompt 作为 system，并在未显式指定 provider/model 时
   * 优先沿用 agent 绑定的 provider / model（实现「操作节点内指定专属 agent」）。
   */
  agentId?: string | null
  /** 文本任务额外启用的 Skill ID 列表；仅文本模型任务生效。 */
  skillIds?: string[]
  /** 任务在画布流水线中的语义角色；用于主进程启用特定运行策略（如分镜输出预算）。 */
  taskPipelineRole?: string | null
  /** false：立即返回 running，完成后通过 stream:canvas:text-task 推送（画布任务后台执行）。 */
  waitForCompletion?: boolean
  /** 后台模式：回写流事件时携带，供渲染端匹配到具体画布任务。 */
  projectId?: string
  /** 后台模式：渲染端的画布任务 id（clientTaskId）。 */
  clientTaskId?: string
}

export interface CanvasTextTaskCreateResponse {
  /** running：后台模式（waitForCompletion:false）立即返回，完成后通过 stream:canvas:text-task 推送 */
  status: 'running' | 'succeeded' | 'failed'
  providerProfileId: string
  provider: string
  model: string
  /** 生成的文本（成功时） */
  text: string
  /** 非敏感调用摘要：用于画布任务详情排查 prompt / agent / model。 */
  rawResponse?: unknown
  /** 实际发给 provider 的请求摘要（method + url + 已截断 body），用于任务详情展示。 */
  requestCall?: MediaRequestCall
  error?: { code: string; message: string }
}

export interface CanvasMediaTaskCancelRequest {
  runtimeTaskId: string
}

export interface CanvasMediaTaskCancelResponse {
  runtimeTaskId: string
  cancelled: boolean
  status: 'pending' | 'running' | 'succeeded' | 'failed' | 'cancelled' | null
  error?: { code: string; message: string }
}

export interface CanvasMediaTaskStreamPayload {
  projectId?: string
  clientTaskId?: string
  runtimeTaskId: string
  status: 'running' | 'succeeded' | 'failed' | 'cancelled'
  response: CanvasMediaTaskCreateResponse
}

/**
 * `canvas:task:generate-text` 在 `waitForCompletion: false` 模式下，
 * 完成后通过 `stream:canvas:text-task` 推送（结构与 media-task 对称，但承载文本响应）。
 * 渲染端监听后调用 canvasApi.applyTextTaskResult 回写任务节点/资产/产物节点。
 */
export interface CanvasTextTaskStreamPayload {
  projectId?: string
  clientTaskId?: string
  status: 'succeeded' | 'failed'
  response: CanvasTextTaskCreateResponse
}

// ─── Canvas Persistence Channels (SQLite-backed) ────────────────────────────

/**
 * `canvas:snapshot:save` — 把整张画布快照（projects/boards/nodes/edges/assets/tasks）
 * 持久化到 SQLite canvas_snapshots 表（生产级存储，替代纯 localStorage demo）。
 */
export interface CanvasSnapshotSaveRequest {
  projectId: string
  /** 整个画布的序列化 JSON（renderer 侧 localStorage db 的快照） */
  snapshotJson: string
  /** 项目元数据（用于 canvas_projects 列表展示） */
  meta?: {
    title?: string
    description?: string | null
    status?: 'active' | 'archived' | 'deleted'
    nodeCount?: number
    assetCount?: number
    taskCount?: number
    coverAssetId?: string | null
    coverUrl?: string | null
    rootPath?: string | null
    pinned?: boolean
    pinnedAt?: string | null
  }
}

export interface CanvasSnapshotSaveResponse {
  saved: boolean
  updatedAt: string
}

/** `canvas:snapshot:load` — 从 SQLite 读回某项目的完整快照 */
export interface CanvasSnapshotLoadRequest {
  projectId: string
}
export interface CanvasSnapshotLoadResponse {
  snapshotJson: string | null
}

/** `canvas:project:list` — 列出所有已持久化的画布项目（不含快照体） */
export interface CanvasProjectListRequest {
  includeDeleted?: boolean
}
export interface CanvasProjectListItem {
  id: string
  title: string
  description: string | null
  status: 'active' | 'archived' | 'deleted'
  rootPath: string | null
  /** 项目封面图 URL（safe-file:// 指向项目目录内文件，或 http(s):// 外链） */
  coverUrl?: string | null
  /** 是否置顶（列表里优先展示） */
  pinned: boolean
  /** 置顶时间（置顶内部排序） */
  pinnedAt: string | null
  nodeCount: number
  assetCount: number
  taskCount: number
  lastOpenedAt: string | null
  createdAt: string
  updatedAt: string
}
export interface CanvasProjectListResponse {
  projects: CanvasProjectListItem[]
}

/** `canvas:window:open` — 打开或复用独立画布详情窗口 */
export interface CanvasWindowOpenRequest {
  projectId: string
}
export interface CanvasWindowOpenResponse {
  success: boolean
  windowId: number
  projectId: string
}
/** `canvas:window:close-confirmed` — renderer 已通过画布离开守卫，允许关闭独立画布窗口 */
export interface CanvasWindowCloseConfirmedRequest {}
export interface CanvasWindowCloseConfirmedResponse {
  success: boolean
}
export interface CanvasWindowCloseRequestPayload {
  projectId: string | null
}

/** `quick-create:window:open` — 打开或聚焦快速创作独立窗口 */
export interface QuickCreateWindowOpenRequest {}
export interface QuickCreateWindowOpenResponse {
  success: boolean
  windowId?: number
}

/** `remote-control:window:open` — 打开或聚焦远程操作独立窗口 */
export interface RemoteControlWindowOpenRequest {}
export interface RemoteControlWindowOpenResponse {
  success: boolean
  windowId?: number
}
export interface RemoteControlWindowState {
  open: boolean
  /** Monotonically increasing within the main process, for resolving snapshot/event races. */
  revision: number
}

/** `canvas:project:delete` — 软删除（status=deleted）或物理删除项目+快照 */
export interface CanvasProjectDeleteRequest {
  projectId: string
  hard?: boolean
}
export interface CanvasProjectDeleteResponse {
  deleted: boolean
}

/**
 * `canvas:project:update-cover` — 更新项目封面图。
 *
 * 上传流程：渲染端把用户选中的图片读成 data URL，先走 {@link CanvasAssetWriteDataUrlRequest}
 * 把文件落到 `<projectRoot>/assets/images/` 下拿到 filePath，再调本 channel 把 safe-file URL
 * 写入 `canvas_projects.cover_url`。传 null 清除封面。
 */
export interface CanvasProjectUpdateCoverRequest {
  projectId: string
  /** safe-file:// URL 或 http(s):// 外链；传 null 清除封面 */
  coverUrl: string | null
}
export interface CanvasProjectUpdateCoverResponse {
  coverUrl: string | null
  updatedAt: string
}

export interface CanvasProjectDefaultRootRequest {}
export interface CanvasProjectDefaultRootResponse {
  rootPath: string
}

export interface CanvasProjectEnsureDirectoryRequest {
  projectId: string
  title?: string
  /** Parent folder selected by the user. The app creates a project subfolder inside it. */
  parentDirectory?: string
  /** Existing final project directory; used when reopening/migrating old projects. */
  rootPath?: string | null
}
export interface CanvasProjectEnsureDirectoryResponse {
  rootPath: string
  created: boolean
  assetsDir: string
  snapshotsDir: string
}

export interface CanvasAssetWriteDataUrlRequest {
  projectId: string
  projectRootPath?: string | null
  dataUrl: string
  mimeType?: string
  suggestedBaseName?: string
  type?: 'image' | 'audio' | 'video' | 'file'
}
export interface CanvasAssetWriteDataUrlResponse {
  filePath: string
  fileName: string
  relativePath: string
}

export interface CanvasAssetCopyToProjectRequest {
  projectId: string
  projectRootPath?: string | null
  sourcePath?: string
  sourceUrl?: string
  suggestedBaseName?: string
  type?: 'image' | 'audio' | 'video' | 'file'
}
export interface CanvasAssetCopyToProjectResponse {
  copied: boolean
  filePath?: string
  fileName?: string
  relativePath?: string
  fileSize?: number
  error?: string
}

export interface CanvasAssetDownloadRequest {
  sourcePath?: string
  sourceUrl?: string
  contentText?: string
  mimeType?: string | null
  type?: 'image' | 'audio' | 'video' | 'text' | 'prompt' | 'file'
  suggestedFileName?: string
  defaultDirectory?: string
}
export interface CanvasAssetDownloadResponse {
  saved: boolean
  savedPath?: string
  error?: string
}

/**
 * 把一张公网图片下载进画布项目（Agent 入库网图用）。
 * 渲染端 CSP 不允许直接 fetch 外网，下载统一走主进程，并在此收口 SSRF / 体积 / 类型校验。
 */
export interface CanvasAssetImportRemoteImageRequest {
  url: string
  projectId: string
  projectRootPath?: string | null
  suggestedBaseName?: string
  /** 下载体积上限（字节），默认 20MB */
  maxBytes?: number
  /** 下载超时（毫秒），默认 20000 */
  timeoutMs?: number
}

export interface CanvasAssetImportRemoteImageResponse {
  filePath: string
  fileName: string
  relativePath: string
  /** 按文件头识别出的图片类型 */
  mimeType: string
  bytes: number
}

export interface CanvasAssetDownloadBatchItem {
  sourcePath?: string
  sourceUrl?: string
  contentText?: string
  mimeType?: string | null
  type?: 'image' | 'audio' | 'video' | 'text' | 'prompt' | 'file'
  suggestedFileName?: string
}
export interface CanvasAssetDownloadBatchRequest {
  items: CanvasAssetDownloadBatchItem[]
  defaultDirectory?: string
}
export interface CanvasAssetDownloadBatchResultItem {
  /** 匹配请求 items 的索引，便于定位失败项 */
  index: number
  saved: boolean
  savedPath?: string
  error?: string
}
export interface CanvasAssetDownloadBatchResponse {
  /** 用户取消目录选择时为 true，此时不进行任何下载 */
  canceled: boolean
  targetDirectory?: string
  succeeded: number
  failed: number
  results: CanvasAssetDownloadBatchResultItem[]
}

export interface CanvasProjectExportPackageRequest {
  projectId: string
  title?: string
  projectRootPath?: string | null
  snapshotJson: string
  targetParentDirectory?: string
}
export interface CanvasProjectExportPackageResponse {
  exported: boolean
  directoryPath?: string
}

export interface CanvasProjectMigrateAssetsRequest {
  projectId: string
  projectRootPath?: string | null
  snapshotJson: string
  /**
   * 跨设备导入：导入包在本机的 project.json 绝对路径。
   * main 进程用 path.dirname 推导本机包根，配合 exportedPackageRoot 把 url 从源电脑路径翻译到本机。
   */
  sourceFilePath?: string
  /**
   * 跨设备导入：导出包顶层 projectRootPath（源电脑包根）。
   * 跨设备后 url 仍编码源电脑绝对路径，需先翻译到本机包根才能 fs.stat 命中真实文件。
   */
  exportedPackageRoot?: string | null
}
export interface CanvasProjectMigrateAssetsResponse {
  migrated: boolean
  movedAssets: number
  skippedAssets: number
  snapshotJson: string
}

export interface CanvasProjectCleanupOrphansRequest {
  dryRun?: boolean
}
export interface CanvasProjectCleanupOrphansResponse {
  deletedFiles: number
  deletedBytes: number
  scannedFiles: number
  dryRun: boolean
}

/**
 * 画布删除节点 / 删除资源时附带清理源文件：批量删 Provider 平台文件 + 本地磁盘文件。
 *
 * 任意一项缺失 / 类型不对会被对应实现忽略，单条失败也不抛错，整体返回
 * deleted/failed 列表，调用方按需 toast 提示。
 */
export interface CanvasAssetCleanupFilesRequest {
  providerFiles?: Array<{ providerProfileId: string; fileId: string }>
  localPaths?: string[]
}
export interface CanvasAssetCleanupFilesResponse {
  providerDeleted: Array<{ providerProfileId: string; fileId: string }>
  providerFailed: Array<{ providerProfileId: string; fileId: string; error: string }>
  localDeleted: string[]
  localFailed: Array<{ path: string; error: string }>
}

// ─── IPC Channel Map ─────────────────────────────────────────────────────────

/**
 * 完整的 IPC Channel 映射表
 *
 * 格式：channel -> [RequestType, ResponseType]
 *
 * 用于 typesafe invoke/handle 封装：
 * @example
 * // 主进程
 * handle('session:create', async (req: SessionCreateRequest): Promise<SessionCreateResponse> => { ... })
 *
 * // 渲染进程
 * const res = await invoke('session:create', { providerProfileId: '...' })
 * //    ^-- 类型自动推断为 SessionCreateResponse
 */
export interface IpcChannelMap
  extends
    ChatFileActionIpcChannelMap,
    ProviderFilesIpcChannelMap,
    VideoChannelTasksIpcChannelMap,
    ComputerUseIpcChannelMap,
    ApplicationSnapshotIpcChannelMap,
    AppUnreadBadgeIpcChannelMap,
    SidebarOrderIpcChannelMap,
    WorkspaceSearchIpcChannelMap,
    PluginIpcChannelMap,
    PluginRuntimeIpcChannelMap,
    OutcomeRoomIpcChannelMap,
    ExecutionContinuityIpcChannelMap,
    TeamP1IpcChannelMap,
    TaskGraphIpcChannelMap,
    DeliberationIpcChannelMap,
    EvidenceCostIpcChannelMap,
    ReplayPlaybookIpcChannelMap,
    SubAppIpcChannelMap,
    SubAppV2IpcChannelMap,
    CustomToolsIpcChannelMap,
    ToolPackagesIpcChannelMap,
    NotificationsIpcChannelMap,
    HookV2IpcChannelMap,
    AccountSyncIpcChannelMap,
    MobileBridgeIpcChannelMap,
    RemoteAgentIpcChannelMap,
    WorkflowBundleIpcChannelMap,
    SessionWorkflowBindingIpcChannelMap,
    WikiIpcChannelMap,
    ToolAuditIpcChannelMap,
    SessionJourneyIpcChannelMap {
  // Session
  'session:create': [SessionCreateRequest, SessionCreateResponse]
  'session:send-turn': [SessionSendTurnRequest, SessionSendTurnResponse]
  'session:submit-turn': [SessionSubmitTurnRequest, SessionSubmitTurnResponse]
  'session:get-queue': [SessionGetQueueRequest, SessionGetQueueResponse]
  'session:cancel-queued-turn': [SessionCancelQueuedTurnRequest, SessionCancelQueuedTurnResponse]
  'session:clear-queued-turns': [SessionClearQueuedTurnsRequest, SessionClearQueuedTurnsResponse]
  'session:reorder-queued-turns': [
    SessionReorderQueuedTurnsRequest,
    SessionReorderQueuedTurnsResponse,
  ]
  'session:send-queued-turn-now': [
    SessionSendQueuedTurnNowRequest,
    SessionSendQueuedTurnNowResponse,
  ]
  'session:resume-queue': [SessionResumeQueueRequest, SessionResumeQueueResponse]
  'session:steer-target': [{ sessionId: SessionId }, { turnId: string | null }]
  'session:steer': [{ sessionId: SessionId; turnId: string; text: string }, { accepted: boolean }]
  'session:cancel': [SessionCancelRequest, SessionCancelResponse]
  'session:reject-plan': [SessionRejectPlanRequest, SessionRejectPlanResponse]
  'session:get-history': [SessionGetHistoryRequest, SessionGetHistoryResponse]
  'session:list': [SessionListRequest, SessionListResponse]
  'session:search': [SessionSearchRequest, SessionSearchResponse]
  'session:update': [SessionUpdateRequest, SessionUpdateResponse]
  'session:extract-title': [SessionExtractTitleRequest, SessionExtractTitleResponse]
  // 空会话 Hero 问候语（模型生成 + 2 小时缓存 + 渲染端写死兜底）
  'greeting:get': [EmptyHeroGreetingRequest, EmptyHeroGreetingResponse]
  'session:delete': [SessionDeleteRequest, SessionDeleteResponse]
  'session:set-max-iterations': [SessionSetMaxIterationsRequest, SessionSetMaxIterationsResponse]
  'session:set-goal': [SessionSetGoalRequest, SessionGoalResponse]
  'session:get-goal': [SessionGetGoalRequest, SessionGoalResponse]
  'session:goal-control': [SessionGoalControlRequest, SessionGoalResponse]
  'session:clear-events': [SessionClearEventsRequest, SessionClearEventsResponse]
  'session:list-checkpoints': [SessionListCheckpointsRequest, SessionListCheckpointsResponse]
  'session:get-checkpoint-config': [
    SessionGetCheckpointConfigRequest,
    SessionGetCheckpointConfigResponse,
  ]
  'session:set-checkpoint-config': [
    SessionSetCheckpointConfigRequest,
    SessionSetCheckpointConfigResponse,
  ]
  'session:preview-checkpoint-restore': [
    SessionPreviewCheckpointRestoreRequest,
    SessionPreviewCheckpointRestoreResponse,
  ]
  'session:get-checkpoint-files': [
    SessionGetCheckpointFilesRequest,
    SessionGetCheckpointFilesResponse,
  ]
  'session:delete-message': [SessionDeleteMessageRequest, SessionDeleteMessageResponse]
  'session:rewind-last-turn': [SessionRewindLastTurnRequest, SessionRewindLastTurnResponse]
  'session:answer-question': [SessionAnswerQuestionRequest, SessionAnswerQuestionResponse]
  'session:list-pending-questions': [
    SessionListPendingQuestionsRequest,
    SessionListPendingQuestionsResponse,
  ]
  'session:fork': [SessionForkRequest, SessionForkResponse]
  'session:get-lineage': [SessionLineageRequest, SessionLineageResponse]
  'session:reference-candidates': [
    SessionReferenceCandidatesRequest,
    SessionReferenceCandidatesResponse,
  ]
  'session:attach-reference': [SessionAttachReferenceRequest, SessionAttachReferenceResponse]
  'session:list-references': [SessionListReferencesRequest, SessionListReferencesResponse]
  'session:update-reference': [SessionReferenceIdRequest, SessionUpdateReferenceResponse]
  'session:revoke-reference': [SessionReferenceIdRequest, { revoked: boolean }]
  'session:read-reference': [SessionReadReferenceRequest, SessionReadReferenceResponse]
  'session:search-reference': [SessionSearchReferenceRequest, SessionSearchReferenceResponse]

  // Provider
  'provider:list': [ProviderListRequest, ProviderListResponse]
  'provider:get-api-key': [ProviderGetApiKeyRequest, ProviderGetApiKeyResponse]
  'provider:create': [ProviderCreateRequest, ProviderCreateResponse]
  'provider:update': [ProviderUpdateRequest, ProviderUpdateResponse]
  // AutoRouter（provider_type='auto-router' 落库行）专用 CRUD
  'provider:auto-router:create': [ProviderAutoRouterCreateRequest, ProviderAutoRouterResponse]
  'provider:auto-router:update': [ProviderAutoRouterUpdateRequest, ProviderAutoRouterResponse]
  'provider:auto-router:test-dispatcher': [
    ProviderAutoRouterTestDispatcherRequest,
    ProviderAutoRouterTestDispatcherResponse,
  ]
  'provider:auto-router:executor-health': [
    ProviderAutoRouterExecutorHealthRequest,
    ProviderAutoRouterExecutorHealthResponse,
  ]
  'provider:delete': [ProviderDeleteRequest, ProviderDeleteResponse]
  'provider:health-check': [ProviderHealthCheckRequest, ProviderHealthCheckResponse]
  // 渠道限额查询（卡片限额胶囊；仅注册表内厂商支持，见 provider-quota.ts）
  'provider:quota': [ProviderQuotaRequest, ProviderQuotaResponse]
  // 渠道音色目录同步（动态参数候选；当前仅智谱支持，见 zhipu-voice-catalog.ts）
  'provider:media:sync-voices': [ProviderMediaSyncVoicesRequest, ProviderMediaSyncVoicesResponse]
  // 渠道音色复刻闭环（当前仅智谱支持，见 zhipu-voice-clone.client.ts）：
  // 上传示例音频 → 复刻 → 自动刷新候选；以及删除复刻音色
  'provider:media:clone-voice': [ProviderMediaCloneVoiceRequest, ProviderMediaCloneVoiceResponse]
  'provider:media:delete-voice': [ProviderMediaDeleteVoiceRequest, ProviderMediaDeleteVoiceResponse]
  'provider:test-connection': [ProviderConnectionTestRequest, ProviderHealthCheckResponse]
  'provider:fetch-models': [ProviderFetchModelsRequest, ProviderFetchModelsResponse]
  // Provider 导入/导出（多选 + 文件 IO + JSON 序列化）
  'provider:export': [ProviderExportRequest, ProviderExportResponse]
  'provider:import': [ProviderImportRequest, ProviderImportResponse]
  'provider:export-to-file': [ProviderExportToFileRequest, ProviderExportToFileResponse]
  'provider:import-from-file': [ProviderImportFromFileRequest, ProviderImportFromFileResponse]

  // Spark 平台官方模型（NewAPI 受管 Provider）
  'platform-model:get-status': [void, PlatformModelStatus]
  'platform-model:bootstrap': [void, PlatformModelStatus]
  'platform-model:continue-on-this-device': [void, PlatformModelStatus]
  'platform-model:get-plans': [void, { plans: PlatformModelPlan[] }]
  'platform-model:get-subscription': [void, { subscription: PlatformModelSubscription | null }]
  'platform-model:get-purchase-links': [void, { links: PlatformModelPurchaseLink[] }]
  'platform-model:open-purchase-link': [PlatformModelOpenPurchaseLinkRequest, { ok: true }]
  'platform-model:redeem': [PlatformModelRedeemRequest, PlatformModelRedeemResponse]
  'platform-model:pay': [PlatformModelPayRequest, PlatformModelPayResponse]
  'platform-model:get-usage': [void, PlatformModelUsage]
  'platform-model:refresh-catalog': [
    PlatformModelRefreshCatalogRequest,
    PlatformModelRefreshCatalogResponse,
  ]
  'platform-model:update-model-preferences': [
    PlatformModelUpdatePreferencesRequest,
    PlatformModelUpdatePreferencesResponse,
  ]

  // History Import（检测 + 导入宿主机 Claude Code / Codex 对话历史）
  'history-import:scan': [HistoryImportScanRequest, HistoryImportScanResponse]
  'history-import:preview': [HistoryImportPreviewRequest, HistoryImportPreviewResponse]
  'history-import:import': [HistoryImportRequest, HistoryImportResponse]

  // Workspace
  'workspace:open': [WorkspaceOpenRequest, WorkspaceOpenResponse]
  'workspace:get-current': [WorkspaceGetCurrentRequest, WorkspaceGetCurrentResponse]
  'workspace:list': [WorkspaceListRequest, WorkspaceListResponse]
  'workspace:update': [WorkspaceUpdateRequest, WorkspaceUpdateResponse]
  'workspace:delete': [WorkspaceDeleteRequest, WorkspaceDeleteResponse]
  'workspace:open-folder': [WorkspaceOpenFolderRequest, WorkspaceOpenFolderResponse]
  'workspace:close': [WorkspaceCloseRequest, WorkspaceCloseResponse]
  'workspace:list-directory': [WorkspaceListDirectoryRequest, WorkspaceListDirectoryResponse]
  'workspace:list-branches': [WorkspaceListBranchesRequest, WorkspaceListBranchesResponse]
  'workspace:switch-branch': [WorkspaceSwitchBranchRequest, WorkspaceSwitchBranchResponse]
  'workspace:checkout-tag': [WorkspaceCheckoutTagRequest, WorkspaceCheckoutTagResponse]
  'workspace:fetch-branches': [WorkspaceFetchBranchesRequest, WorkspaceFetchBranchesResponse]
  'workspace:git-status': [WorkspaceGitStatusRequest, WorkspaceGitStatusResponse]
  'workspace:git-file-diff': [WorkspaceGitFileDiffRequest, WorkspaceGitFileDiffResponse]
  'workspace:git-commit-files': [WorkspaceGitCommitFilesRequest, WorkspaceGitCommitFilesResponse]
  'workspace:git-file-history': [WorkspaceGitFileHistoryRequest, WorkspaceGitFileHistoryResponse]
  'workspace:git-check-ignore': [WorkspaceGitCheckIgnoreRequest, WorkspaceGitCheckIgnoreResponse]
  'workspace:git-commit': [WorkspaceGitCommitRequest, WorkspaceGitCommitResponse]
  'workspace:git-push': [WorkspaceGitPushRequest, WorkspaceGitPushResponse]
  'workspace:git-sync': [WorkspaceGitSyncRequest, WorkspaceGitSyncResponse]
  'workspace:git-pull': [WorkspaceGitPullRequest, WorkspaceGitPullResponse]
  'workspace:git-log': [WorkspaceGitLogRequest, WorkspaceGitLogResponse]
  'workspace:git-stage': [WorkspaceGitStageRequest, WorkspaceGitStageResponse]
  'workspace:git-unstage': [WorkspaceGitUnstageRequest, WorkspaceGitUnstageResponse]
  'workspace:git-stash-push': [WorkspaceGitStashPushRequest, WorkspaceGitStashPushResponse]
  'workspace:git-stash-pop': [WorkspaceGitStashPopRequest, WorkspaceGitStashPopResponse]
  'workspace:git-stash-drop': [WorkspaceGitStashDropRequest, WorkspaceGitStashDropResponse]
  'workspace:git-discard': [WorkspaceGitDiscardRequest, WorkspaceGitDiscardResponse]
  'workspace:create-branch': [WorkspaceCreateBranchRequest, WorkspaceCreateBranchResponse]
  'workspace:list-worktrees': [WorkspaceListWorktreesRequest, WorkspaceListWorktreesResponse]
  'workspace:create-worktree': [WorkspaceCreateWorktreeRequest, WorkspaceCreateWorktreeResponse]
  'workspace:remove-worktree': [WorkspaceRemoveWorktreeRequest, WorkspaceRemoveWorktreeResponse]
  'workspace:watch-start': [WorkspaceWatchStartRequest, WorkspaceWatchStartResponse]
  'workspace:watch-stop': [WorkspaceWatchStopRequest, WorkspaceWatchStopResponse]

  // Native dialog
  'dialog:open-directory': [DialogOpenDirectoryRequest, DialogOpenDirectoryResponse]
  'dialog:open-file': [DialogOpenFileRequest, DialogOpenFileResponse]
  'dialog:save-file': [DialogSaveFileRequest, DialogSaveFileResponse]

  // File operations
  'file:write-text': [FileWriteTextRequest, FileWriteTextResponse]
  'file:read-text': [FileReadTextRequest, FileReadTextResponse]
  'clipboard:write-text': [ClipboardWriteTextRequest, ClipboardWriteTextResponse]

  // App Info
  'app:get-info': [AppGetInfoRequest, AppGetInfoResponse]
  'github-connector:verify': [GitHubConnectorVerifyRequest, GitHubConnectorVerifyResponse]
  'github-connector:get': [GitHubConnectorGetRequest, GitHubConnectorGetResponse]
  'github-connector:connect': [GitHubConnectorConnectRequest, GitHubConnectorConnectResponse]
  'github-connector:update': [GitHubConnectorUpdateRequest, GitHubConnectorUpdateResponse]
  'github-connector:disconnect': [
    GitHubConnectorDisconnectRequest,
    GitHubConnectorDisconnectResponse,
  ]
  'plugin-runtime:github:verify': [GitHubConnectorVerifyRequest, GitHubConnectorVerifyResponse]
  'plugin-runtime:github:get': [GitHubConnectorGetRequest, GitHubConnectorGetResponse]
  'plugin-runtime:github:connect': [GitHubConnectorConnectRequest, GitHubConnectorConnectResponse]
  'plugin-runtime:github:update': [GitHubConnectorUpdateRequest, GitHubConnectorUpdateResponse]
  'plugin-runtime:github:disconnect': [
    GitHubConnectorDisconnectRequest,
    GitHubConnectorDisconnectResponse,
  ]

  // App Paths
  'app:get-temp-project-dir': [AppGetTempProjectDirRequest, AppGetTempProjectDirResponse]
  'app:get-storage-stats': [AppGetStorageStatsRequest, AppGetStorageStatsResponse]
  'app:clear-cache': [AppClearCacheRequest, AppClearCacheResponse]
  'app:open-data-dir': [AppOpenDataDirRequest, AppOpenDataDirResponse]
  'app:get-startup-settings': [AppStartupSettingsRequest, AppStartupSettingsResponse]
  'app:set-startup-settings': [AppSetStartupSettingsRequest, AppSetStartupSettingsResponse]

  // Rules
  'rules:list': [RulesListRequest, RulesListResponse]
  'rules:create': [RulesCreateRequest, RulesCreateResponse]
  'rules:update': [RulesUpdateRequest, RulesUpdateResponse]
  'rules:delete': [RulesDeleteRequest, RulesDeleteResponse]
  'rules:compose': [RulesComposeRequest, RulesComposeResponse]

  // Permissions
  'permission:list-profiles': [PermissionListProfilesRequest, PermissionListProfilesResponse]
  'permission:create-profile': [PermissionCreateProfileRequest, PermissionCreateProfileResponse]
  'permission:delete-profile': [PermissionDeleteProfileRequest, PermissionDeleteProfileResponse]
  'permission:update-rule': [PermissionUpdateRuleRequest, PermissionUpdateRuleResponse]
  'permission:set-active-profile': [
    PermissionSetActiveProfileRequest,
    PermissionSetActiveProfileResponse,
  ]
  'permission:approval-respond': [
    PermissionApprovalRespondRequest,
    PermissionApprovalRespondResponse,
  ]

  // Model
  'model:list': [ModelListRequest, ModelListResponse]
  'model:create': [ModelCreateRequest, ModelCreateResponse]
  'model:update': [ModelUpdateRequest, ModelUpdateResponse]
  'model:delete': [ModelDeleteRequest, ModelDeleteResponse]

  // MCP
  'mcp:list': [McpListRequest, McpListResponse]
  'mcp:create': [McpCreateRequest, McpCreateResponse]
  'mcp:update': [McpUpdateRequest, McpUpdateResponse]
  'mcp:delete': [McpDeleteRequest, McpDeleteResponse]
  'mcp:start-server': [McpStartServerRequest, McpStartServerResponse]
  'mcp:stop-server': [McpStopServerRequest, McpStopServerResponse]
  'mcp:server-status': [McpServerStatusRequest, McpServerStatusResponse]
  'mcp:server-tools': [McpServerToolsRequest, McpServerToolsResponse]
  'mcp:authorize': [McpAuthorizeRequest, McpAuthorizeResponse]
  'mcp:deauthorize': [McpDeauthorizeRequest, McpDeauthorizeResponse]
  'mcp:auth-status': [McpAuthStatusRequest, McpAuthStatusResponse]

  // Skills
  'skill:list': [SkillListRequest, SkillListResponse]
  'skill:create': [SkillCreateRequest, SkillCreateResponse]
  'skill:update': [SkillUpdateRequest, SkillUpdateResponse]
  'skill:delete': [SkillDeleteRequest, SkillDeleteResponse]
  'skill:detail': [SkillDetailRequest, SkillDetailResponse]
  'skill:toggle': [SkillToggleRequest, SkillToggleResponse]
  'skill:search': [SkillSearchRequest, SkillSearchResponse]
  'skill:execute': [SkillExecuteRequest, SkillExecuteResponse]
  'skill:detect-local': [SkillDetectLocalRequest, SkillDetectLocalResponse]
  'skill:files': [SkillFilesRequest, SkillFilesResponse]
  'skill:read-file': [SkillReadFileRequest, SkillReadFileResponse]
  'skill:write-file': [SkillWriteFileRequest, SkillWriteFileResponse]
  'skill-config:get': [SkillConfigGetRequest, SkillConfigGetResponse]
  'skill-config:update': [SkillConfigUpdateRequest, SkillConfigUpdateResponse]
  'prompt-config:get': [PromptConfigGetRequest, PromptConfigGetResponse]
  'prompt-config:update': [PromptConfigUpdateRequest, PromptConfigUpdateResponse]
  'env-config:get': [EnvConfigGetRequest, EnvConfigGetResponse]
  'env-config:update': [EnvConfigUpdateRequest, EnvConfigUpdateResponse]
  'prompt-filter:get': [PromptFilterConfigGetRequest, PromptFilterConfigGetResponse]
  'prompt-filter:update': [PromptFilterConfigUpdateRequest, PromptFilterConfigUpdateResponse]

  // Agents
  'agent:list': [AgentListRequest, AgentListResponse]
  'agent:get': [AgentGetRequest, AgentGetResponse]
  'agent:create': [AgentCreateRequest, AgentCreateResponse]
  'agent:update': [AgentUpdateRequest, AgentUpdateResponse]
  'agent:delete': [AgentDeleteRequest, AgentDeleteResponse]
  'agent:export-to-file': [AgentExportToFileRequest, AgentExportToFileResponse]
  'agent:import-from-file': [AgentImportFromFileRequest, AgentImportFromFileResponse]

  // Team Mode
  'team:update': [TeamUpdateRequest, TeamUpdateResponse]
  'team:list-members': [TeamListMembersRequest, TeamListMembersResponse]
  'team:list-dispatches': [TeamListDispatchesRequest, TeamListDispatchesResponse]
  // 长期团队定义（agent_teams）CRUD
  'team:list-defs': [TeamListDefsRequest, TeamListDefsResponse]
  'team:get-def': [TeamGetDefRequest, TeamGetDefResponse]
  'team:create-def': [TeamCreateDefRequest, TeamCreateDefResponse]
  'team:update-def': [TeamUpdateDefRequest, TeamUpdateDefResponse]
  'team:delete-def': [TeamDeleteDefRequest, TeamDeleteDefResponse]

  // Workflows
  'workflow:list': [WorkflowListRequest, WorkflowListResponse]
  'workflow:get': [WorkflowGetRequest, WorkflowGetResponse]
  'workflow:create': [WorkflowCreateRequest, WorkflowCreateResponse]
  'workflow:update': [WorkflowUpdateRequest, WorkflowUpdateResponse]
  'workflow:delete': [WorkflowDeleteRequest, WorkflowDeleteResponse]
  /** 工作流工具节点「平台工具直调」候选清单（已启用的工具包工具 + 自定义工具，含 inputSchema）。 */
  'workflow:platform-tools': [WorkflowPlatformToolsRequest, WorkflowPlatformToolsResponse]

  // Toolchain（设置 → 工具链只读清单：SDK 内置 + 平台服务器 + MCP 扩展 + 统一目录）
  'toolchain:inventory': [ToolchainInventoryRequest, ToolchainInventoryResponse]
  /** 工作流历史运行列表（按 workflowId 查询，轻量摘要，不含执行明细）。 */
  'workflow:runs': [WorkflowRunsRequest, WorkflowRunsResponse]
  /** 单次历史运行详情：含逐节点状态/错误/输出预览/耗时，从持久化快照还原。 */
  'workflow:run-detail': [WorkflowRunDetailRequest, WorkflowRunDetailResponse]
  /** 编辑器内试跑：复用/新建绑定该工作流的 agent，创建试跑会话并提交触发 turn（真实运行时，会话留档）。 */
  'workflow:test-run': [WorkflowTestRunRequest, WorkflowTestRunResponse]

  // Skill Registry (Skill Store)
  'skill-registry:list': [SkillRegistryListRequest, SkillRegistryListResponse]
  'skill-registry:update': [SkillRegistryUpdateRequest, SkillRegistryUpdateResponse]
  'skill-registry:search': [SkillRegistrySearchRequest, SkillRegistrySearchResponse]
  'skill-registry:featured': [SkillRegistryFeaturedRequest, SkillRegistryFeaturedResponse]
  'skill-registry:install': [SkillRegistryInstallRequest, SkillRegistryInstallResponse]
  'skill-registry:uninstall': [SkillRegistryUninstallRequest, SkillRegistryUninstallResponse]
  'skill-registry:categories': [SkillRegistryCategoriesRequest, SkillRegistryCategoriesResponse]
  'skill:import-file': [SkillImportFileRequest, SkillImportFileResponse]
  'skill:import-directory': [SkillImportDirectoryRequest, SkillImportDirectoryResponse]
  'skill:import-batch-local': [SkillImportBatchLocalRequest, SkillImportBatchLocalResponse]
  'skill:install-to-app': [SkillInstallToAppRequest, SkillInstallToAppResponse]
  'skill:uninstall-from-app': [SkillUninstallFromAppRequest, SkillUninstallFromAppResponse]
  'skill:link': [SkillLinkRequest, SkillLinkResponse]
  'skill:unlink': [SkillUnlinkRequest, SkillUnlinkResponse]
  'skill:app-paths': [SkillAppPathsRequest, SkillAppPathsResponse]
  // Installable Skill Catalog（内置可安装技能卡片）
  'skill:list-installable': [SkillListInstallableRequest, SkillListInstallableResponse]
  'skill:install-catalog': [SkillInstallCatalogRequest, SkillInstallCatalogResponse]
  'skill:install-status': [SkillInstallStatusRequest, SkillInstallStatusResponse]
  'skill:uninstall-catalog': [SkillUninstallCatalogRequest, SkillUninstallCatalogResponse]
  'skill:install-remote': [SkillInstallRemoteRequest, SkillInstallRemoteResponse]
  // Team Registry（团队 Nacos 注册中心）
  'team-registry:config-get': [TeamRegistryConfigGetRequest, TeamRegistryConfigGetResponse]
  'team-registry:config-save': [TeamRegistryConfigSaveRequest, TeamRegistryConfigSaveResponse]
  'team-registry:test-connection': [
    TeamRegistryTestConnectionRequest,
    TeamRegistryTestConnectionResponse,
  ]
  'team-registry:publish-skill': [TeamRegistryPublishSkillRequest, TeamRegistryPublishSkillResponse]
  'team-registry:install-skill': [TeamRegistryInstallSkillRequest, TeamRegistryInstallSkillResponse]
  'team-registry:list-updates': [TeamRegistryListUpdatesRequest, TeamRegistryListUpdatesResponse]
  'team-registry:list-mcp': [TeamRegistryListMcpRequest, TeamRegistryListMcpResponse]
  'team-registry:publish-mcp': [TeamRegistryPublishMcpRequest, TeamRegistryPublishMcpResponse]
  'team-registry:install-mcp': [TeamRegistryInstallMcpRequest, TeamRegistryInstallMcpResponse]
  'team-registry:list-mcp-updates': [
    TeamRegistryListMcpUpdatesRequest,
    TeamRegistryListMcpUpdatesResponse,
  ]
  'team-registry:list-asset-versions': [
    TeamRegistryListAssetVersionsRequest,
    TeamRegistryListAssetVersionsResponse,
  ]
  'team-registry:list-skill-versions': [
    TeamRegistryListSkillVersionsRequest,
    TeamRegistryListSkillVersionsResponse,
  ]
  'team-registry:list-mcp-versions': [
    TeamRegistryListMcpVersionsRequest,
    TeamRegistryListMcpVersionsResponse,
  ]
  'team-registry:list-assets': [TeamRegistryListAssetsRequest, TeamRegistryListAssetsResponse]
  'team-registry:publish-asset': [TeamRegistryPublishAssetRequest, TeamRegistryPublishAssetResponse]
  'team-registry:install-asset': [TeamRegistryInstallAssetRequest, TeamRegistryInstallAssetResponse]
  'team-registry:list-asset-updates': [
    TeamRegistryListAssetUpdatesRequest,
    TeamRegistryListAssetUpdatesResponse,
  ]
  'team-registry:config-history': [
    TeamRegistryConfigHistoryRequest,
    TeamRegistryConfigHistoryResponse,
  ]

  // External Tools (IDE / Terminal)
  'tool:detect': [ToolDetectRequest, ToolDetectResponse]
  'tool:open-project': [ToolOpenProjectRequest, ToolOpenProjectResponse]
  'tool:open-folder': [ToolOpenFolderRequest, ToolOpenFolderResponse]

  // Built-in Terminal Panel (session-scoped PTY dock)
  'terminal:list': [TerminalListRequest, TerminalListResponse]
  'terminal:list-active': [TerminalListActiveRequest, TerminalListActiveResponse]
  'terminal:create': [TerminalCreateRequest, TerminalCreateResponse]
  'terminal:input': [TerminalInputRequest, TerminalInputResponse]
  'terminal:resize': [TerminalResizeRequest, TerminalResizeResponse]
  'terminal:kill': [TerminalKillRequest, TerminalKillResponse]
  'terminal:rename': [TerminalRenameRequest, TerminalRenameResponse]
  'terminal:get-buffer': [TerminalGetBufferRequest, TerminalGetBufferResponse]
  'terminal:clear': [TerminalClearRequest, TerminalClearResponse]

  // Command
  'command:execute': [CommandExecuteRequest, CommandExecuteResponse]
  'command:list': [CommandListRequest, CommandListResponse]
  'command:parse': [CommandParseRequest, CommandParseResponse]

  // Memory（记忆系统 V2）
  'memory:list': [MemoryListRequest, MemoryListResponse]
  'memory:get': [MemoryGetRequest, MemoryGetResponse]
  'memory:create': [MemoryCreateRequest, MemoryCreateResponse]
  'memory:update': [MemoryUpdateRequest, MemoryUpdateResponse]
  'memory:archive': [MemoryArchiveRequest, MemoryArchiveResponse]
  'memory:unarchive': [MemoryUnarchiveRequest, MemoryUnarchiveResponse]
  'memory:delete': [MemoryDeleteRequest, MemoryDeleteResponse]
  'memory:rebuild-vectors': [MemoryRebuildVectorsRequest, MemoryRebuildVectorsResponse]
  'memory:test-extraction': [MemoryTestExtractionRequest, MemoryTestExtractionResponse]
  'memory:history': [MemoryHistoryRequest, MemoryHistoryResponse]
  'memory:supersede': [MemorySupersedeRequest, MemorySupersedeResponse]
  'memory:retract': [MemoryRetractRequest, MemoryRetractResponse]
  'memory:candidate:list': [MemoryCandidateListRequest, MemoryCandidateListResponse]
  'memory:candidate:confirm': [MemoryCandidateConfirmRequest, MemoryCandidateConfirmResponse]
  'memory:candidate:reject': [MemoryCandidateRejectRequest, MemoryCandidateRejectResponse]

  // Settings
  'settings:get': [SettingsGetRequest, SettingsGetResponse]
  'settings:set': [SettingsSetRequest, SettingsSetResponse]
  'settings:get-category': [SettingsGetCategoryRequest, SettingsGetCategoryResponse]
  'settings:get-all': [SettingsGetAllRequest, SettingsGetAllResponse]

  // Dream（AutoDream 梦境整理）
  'dream:run': [DreamRunRequest, DreamRunResponse]
  'dream:get-state': [DreamGetStateRequest, DreamGetStateResponse]
  'dream:cancel': [DreamCancelRequest, DreamCancelResponse]
  'dream:get-audit-runs': [DreamGetAuditRunsRequest, DreamGetAuditRunsResponse]
  'dream:get-audit': [DreamGetAuditRequest, DreamGetAuditResponse]

  // dev 实例继承安装版数据库（快照导入 + 重启生效）
  'data:get-inherit-info': [DataGetInheritInfoRequest, DataGetInheritInfoResponse]
  'data:inherit-production-db': [DataInheritProductionDbRequest, DataInheritProductionDbResponse]

  // 无限画布 · 全局提示词库文件夹包导入导出（prompt-library.json + covers/）
  'prompt-library:export-package': [
    PromptLibraryExportPackageRequest,
    PromptLibraryExportPackageResponse,
  ]
  'prompt-library:read-package': [PromptLibraryReadPackageRequest, PromptLibraryReadPackageResponse]

  // Log
  'log:read': [LogReadRequest, LogReadResponse]
  'log:clear': [LogClearRequest, LogClearResponse]
  'log:reveal': [LogRevealRequest, LogRevealResponse]

  // Board Tasks
  'board:list': [BoardListRequest, BoardListResponse]
  'board:get': [BoardGetRequest, BoardGetResponse]
  'board:create': [BoardCreateRequest, BoardCreateResponse]
  'board:update': [BoardUpdateRequest, BoardUpdateResponse]
  'board:delete': [BoardDeleteRequest, BoardDeleteResponse]
  'board:batch-create': [BoardBatchCreateRequest, BoardBatchCreateResponse]
  'board:batch-update': [BoardBatchUpdateRequest, BoardBatchUpdateResponse]
  'board:batch-delete': [BoardBatchDeleteRequest, BoardBatchDeleteResponse]
  'board:restore': [BoardRestoreRequest, BoardRestoreResponse]
  'board:permanent-delete': [BoardPermanentDeleteRequest, BoardPermanentDeleteResponse]
  'board:comment:list': [BoardCommentListRequest, BoardCommentListResponse]
  'board:comment:create': [BoardCommentCreateRequest, BoardCommentCreateResponse]
  'board:comment:delete': [BoardCommentDeleteRequest, BoardCommentDeleteResponse]
  'board:comment:update': [BoardCommentUpdateRequest, BoardCommentUpdateResponse]

  // Usage Ledger
  'usage:record': [UsageRecordRequest, UsageRecordResponse]
  'usage:get-session': [UsageGetSessionRequest, UsageGetSessionResponse]
  'usage:get-dashboard': [UsageGetDashboardRequest, UsageGetDashboardResponse]
  'usage:get-by-date-range': [UsageGetByDateRangeRequest, UsageGetByDateRangeResponse]
  'usage:purge': [UsagePurgeRequest, UsagePurgeResponse]

  // Turn Performance (吞吐 / TTFT / 轮次时长)
  'perf:get-session': [PerfGetSessionRequest, PerfGetSessionResponse]
  'perf:get-model-aggregates': [PerfGetModelAggregatesRequest, PerfGetModelAggregatesResponse]

  // Auto-Update
  'update:check': [UpdateCheckRequest, UpdateCheckResponse]
  'update:download': [UpdateDownloadRequest, UpdateDownloadResponse]
  'update:install-restart': [UpdateInstallRestartRequest, UpdateInstallRestartResponse]
  'update:get-status': [UpdateGetStatusRequest, UpdateGetStatusResponse]
  'update:settings': [UpdateSettingsRequest, UpdateSettingsResponse]

  // SDK Integrity
  'sdk:integrity-check': [SdkIntegrityCheckRequest, SdkIntegrityCheckResponse]
  'sdk:integrity-install': [SdkIntegrityInstallRequest, SdkIntegrityInstallResponse]

  // Optional capability packages selected from the startup resource center.
  'optional-capability:list': [OptionalCapabilityListRequest, OptionalCapabilityListResponse]
  'optional-capability:check': [OptionalCapabilityCheckRequest, OptionalCapabilityCheckResponse]
  'optional-capability:install': [
    OptionalCapabilityMutationRequest,
    OptionalCapabilityMutationResponse,
  ]
  'optional-capability:update': [
    OptionalCapabilityMutationRequest,
    OptionalCapabilityMutationResponse,
  ]
  'optional-capability:repair': [
    OptionalCapabilityMutationRequest,
    OptionalCapabilityMutationResponse,
  ]
  'optional-capability:cancel': [
    OptionalCapabilityMutationRequest,
    OptionalCapabilityMutationResponse,
  ]
  'optional-capability:uninstall': [
    OptionalCapabilityMutationRequest,
    OptionalCapabilityMutationResponse,
  ]
  'optional-capability:set-auto-update': [
    OptionalCapabilitySetAutoUpdateRequest,
    OptionalCapabilitySetAutoUpdateResponse,
  ]

  // Persistent Codex App Server runtime diagnostics and safe idle restart.
  'codex-runtime:diagnostics': [CodexRuntimeDiagnosticsRequest, CodexRuntimeDiagnosticsResponse]
  'codex-runtime:restart-idle': [CodexRuntimeRestartIdleRequest, CodexRuntimeRestartIdleResponse]

  // 资源性能监控（M1）：快照/历史拉取 + 订阅制节流推送的订阅开关。
  'resource-monitor:get-snapshot': [
    ResourceMonitorGetSnapshotRequest,
    ResourceMonitorGetSnapshotResponse,
  ]
  'resource-monitor:get-history': [
    ResourceMonitorGetHistoryRequest,
    ResourceMonitorGetHistoryResponse,
  ]
  'resource-monitor:subscribe': [ResourceMonitorSubscribeRequest, ResourceMonitorSubscribeResponse]
  // 压力事件回看（M3 性能页「治理事件」列表）。
  'resource-monitor:get-pressure-events': [
    ResourceMonitorGetPressureEventsRequest,
    ResourceMonitorGetPressureEventsResponse,
  ]

  // 并发闸门诊断（M0）：waitingCount 可观测（性能页活动治理 + 排队提示）。
  'dispatch-governor:get-diagnostics': [
    DispatchGovernorGetDiagnosticsRequest,
    DispatchGovernorGetDiagnosticsResponse,
  ]

  // Shell Environment & Runtime Detection
  'env:get-status': [EnvGetStatusRequest, EnvGetStatusResponse]
  'env:recheck': [EnvRecheckRequest, EnvRecheckResponse]

  // Hooks
  'hook:trigger': [HookTriggerRequest, HookTriggerResponse]
  'hook:play-sound': [HookPlaySoundRequest, HookPlaySoundResponse]
  'hook:show-notification': [HookShowNotificationRequest, HookShowNotificationResponse]

  // Context Governor
  'context:list-preferences': [ContextPreferenceListRequest, ContextPreferenceListResponse]
  'context:set-preference': [ContextPreferenceSetRequest, ContextPreferenceSetResponse]
  'context:delete-preference': [ContextPreferenceDeleteRequest, ContextPreferenceDeleteResponse]

  // File Patch (hunk-level accept/reject)
  'file:apply-hunk-patch': [FileApplyHunkPatchRequest, FileApplyHunkPatchResponse]

  // File Open — open a file with the OS default application
  'file:open': [FileOpenRequest, FileOpenResponse]

  // File Reveal — highlight a file/directory in the OS file manager
  'file:reveal': [FileRevealRequest, FileRevealResponse]

  // File Read — read a file's content as UTF-8 text
  'file:read': [FileReadRequest, FileReadResponse]
  // File Read Binary — read an allowed local file for in-app preview
  'file:read-binary': [FileReadBinaryRequest, FileReadBinaryResponse]

  // File Save Image — show save dialog and copy a local image to the user's chosen path
  'file:save-image': [FileSaveImageRequest, FileSaveImageResponse]

  // Quick Create — 删除任务时清理其专属输入拷贝与生成产物
  'quick-create:cleanup-task-resources': [
    QuickCreateCleanupTaskResourcesRequest,
    QuickCreateCleanupTaskResourcesResponse,
  ]
  'file:save-pasted-image': [FileSavePastedImageRequest, FileSavePastedImageResponse]
  'file:save-pasted-text': [FileSavePastedTextRequest, FileSavePastedTextResponse]
  'file:save-pasted-media': [FileSavePastedMediaRequest, FileSavePastedMediaResponse]
  'file:save-canvas-annotation': [FileSaveCanvasAnnotationRequest, FileSaveCanvasAnnotationResponse]
  'file:prepare-image-preview': [FilePrepareImagePreviewRequest, FilePrepareImagePreviewResponse]
  'file:prepare-media-input': [FilePrepareMediaInputRequest, FilePrepareMediaInputResponse]
  'file:prepare-session-images': [FilePrepareSessionImagesRequest, FilePrepareSessionImagesResponse]
  'file:stat-kind': [FileStatKindRequest, FileStatKindResponse]
  // File Operations — 文件树资源管理器（删除到回收站 / 新建 / 移动 / 复制）
  'file:trash': [FileTrashRequest, FileOperationResult]
  'file:create-file': [FileCreateFileRequest, FileOperationResult]
  'file:create-directory': [FileCreateDirectoryRequest, FileOperationResult]
  'file:move': [FileMoveRequest, FileOperationResult]
  'file:copy': [FileCopyRequest, FileOperationResult]

  // Canvas Media Generation (infinite canvas → platform adapter)
  'canvas:media-capabilities:list': [
    CanvasMediaCapabilitiesListRequest,
    CanvasMediaCapabilitiesListResponse,
  ]
  'canvas:media-models:list': [CanvasMediaModelsListRequest, CanvasMediaModelsListResponse]
  'canvas:media-models:describe': [
    CanvasMediaModelDescribeRequest,
    CanvasMediaModelDescribeResponse,
  ]
  'canvas:media:prune-model-params': [
    CanvasMediaPruneModelParamsRequest,
    CanvasMediaPruneModelParamsResponse,
  ]
  'canvas:media:prune-model-params-by-inline-manifest': [
    CanvasMediaPruneModelParamsByInlineManifestRequest,
    CanvasMediaPruneModelParamsByInlineManifestResponse,
  ]
  'canvas:media:preview-template-invocation': [
    CanvasMediaPreviewTemplateInvocationRequest,
    CanvasMediaPreviewTemplateInvocationResponse,
  ]
  'canvas:task:create-media': [CanvasMediaTaskCreateRequest, CanvasMediaTaskCreateResponse]
  'canvas:task:repoll-media': [CanvasMediaTaskRepollRequest, CanvasMediaTaskRepollResponse]
  'canvas:task:get-media': [CanvasMediaTaskGetRequest, CanvasMediaTaskGetResponse]
  'canvas:depth-model:status': [CanvasDepthModelStatusRequest, CanvasDepthModelStatusResponse]
  'canvas:depth-model:install': [CanvasDepthModelInstallRequest, CanvasDepthModelInstallResponse]
  'canvas:task:create-depth-video': [
    CanvasDepthVideoTaskCreateRequest,
    CanvasMediaTaskCreateResponse,
  ]
  'canvas:task:cancel-depth-video': [
    CanvasDepthVideoTaskCancelRequest,
    CanvasDepthVideoTaskCancelResponse,
  ]
  'canvas:task:extract-audio': [CanvasAudioExtractTaskCreateRequest, CanvasMediaTaskCreateResponse]
  'canvas:task:cancel-extract-audio': [
    CanvasAudioExtractTaskCancelRequest,
    CanvasAudioExtractTaskCancelResponse,
  ]
  'canvas:task:extract-first-last-frames': [
    CanvasFrameExtractTaskCreateRequest,
    CanvasMediaTaskCreateResponse,
  ]
  'canvas:task:cancel-extract-first-last-frames': [
    CanvasFrameExtractTaskCancelRequest,
    CanvasFrameExtractTaskCancelResponse,
  ]
  'canvas:task:generate-text': [CanvasTextTaskCreateRequest, CanvasTextTaskCreateResponse]
  'canvas:task:cancel-media': [CanvasMediaTaskCancelRequest, CanvasMediaTaskCancelResponse]

  // 画布音频节点原地处理（截取 / 变速 / 探测）；复用视频处理 IPC 通道结构
  'canvas:task:audio-trim': [VideoProcessRequest, VideoProcessResponse]
  'canvas:task:audio-speed': [VideoProcessRequest, VideoProcessResponse]
  'canvas:task:audio-probe': [VideoProcessRequest, VideoProcessResponse]

  // Canvas Persistence (SQLite-backed production storage)
  'canvas:snapshot:save': [CanvasSnapshotSaveRequest, CanvasSnapshotSaveResponse]
  'canvas:snapshot:load': [CanvasSnapshotLoadRequest, CanvasSnapshotLoadResponse]
  'canvas:project:list': [CanvasProjectListRequest, CanvasProjectListResponse]
  'canvas:window:open': [CanvasWindowOpenRequest, CanvasWindowOpenResponse]
  'canvas:window:close-confirmed': [
    CanvasWindowCloseConfirmedRequest,
    CanvasWindowCloseConfirmedResponse,
  ]
  'quick-create:window:open': [QuickCreateWindowOpenRequest, QuickCreateWindowOpenResponse]
  'remote-control:window:open': [RemoteControlWindowOpenRequest, RemoteControlWindowOpenResponse]
  'remote-control:window:get-state': [Record<string, never>, RemoteControlWindowState]
  'canvas:project:delete': [CanvasProjectDeleteRequest, CanvasProjectDeleteResponse]
  'canvas:project:update-cover': [CanvasProjectUpdateCoverRequest, CanvasProjectUpdateCoverResponse]
  'canvas:project:default-root': [CanvasProjectDefaultRootRequest, CanvasProjectDefaultRootResponse]
  'canvas:project:ensure-directory': [
    CanvasProjectEnsureDirectoryRequest,
    CanvasProjectEnsureDirectoryResponse,
  ]
  'canvas:asset:write-data-url': [CanvasAssetWriteDataUrlRequest, CanvasAssetWriteDataUrlResponse]
  'canvas:asset:copy-to-project': [
    CanvasAssetCopyToProjectRequest,
    CanvasAssetCopyToProjectResponse,
  ]
  'canvas:asset:download': [CanvasAssetDownloadRequest, CanvasAssetDownloadResponse]
  'canvas:asset:import-remote-image': [
    CanvasAssetImportRemoteImageRequest,
    CanvasAssetImportRemoteImageResponse,
  ]
  'canvas:asset:download-batch': [CanvasAssetDownloadBatchRequest, CanvasAssetDownloadBatchResponse]
  'canvas:project:export-package': [
    CanvasProjectExportPackageRequest,
    CanvasProjectExportPackageResponse,
  ]
  'canvas:project:migrate-assets': [
    CanvasProjectMigrateAssetsRequest,
    CanvasProjectMigrateAssetsResponse,
  ]
  'canvas:project:cleanup-orphans': [
    CanvasProjectCleanupOrphansRequest,
    CanvasProjectCleanupOrphansResponse,
  ]
  'canvas:asset:cleanup-files': [CanvasAssetCleanupFilesRequest, CanvasAssetCleanupFilesResponse]

  // Remote Connections
  'remote:list': [RemoteListRequest, RemoteListResponse]
  'remote:save': [RemoteSaveRequest, RemoteSaveResponse]
  'remote:delete': [RemoteDeleteRequest, RemoteDeleteResponse]
  'remote:test': [RemoteTestRequest, RemoteTestResponse]
  'remote:create-bot-draft': [RemoteCreateBotDraftRequest, RemoteCreateBotDraftResponse]
  'remote:wechat-login-start': [RemoteWechatLoginStartRequest, RemoteWechatLoginStartResponse]
  'remote:wechat-login-poll': [RemoteWechatLoginPollRequest, RemoteWechatLoginPollResponse]
  'remote:wechat-login-cancel': [RemoteWechatLoginCancelRequest, RemoteWechatLoginCancelResponse]
  'remote:generate-pairing': [RemoteGeneratePairingRequest, RemoteGeneratePairingResponse]
  'remote:confirm-pairing': [RemoteConfirmPairingRequest, RemoteConfirmPairingResponse]
  'remote:command-catalog': [RemoteCommandCatalogRequest, RemoteCommandCatalogResponse]
  'remote:execute-command': [RemoteExecuteCommandRequest, RemoteExecuteCommandResponse]
  'remote:runtime-status': [RemoteRuntimeStatusRequest, RemoteRuntimeStatusResponse]

  // Playwright Browser Automation
  'playwright:status': [PlaywrightStatusRequest, PlaywrightStatusResponse]
  'playwright:install': [PlaywrightInstallRequest, PlaywrightInstallResponse]
  'playwright:reset-config': [PlaywrightResetConfigRequest, PlaywrightResetConfigResponse]
  'playwright:set-mode': [PlaywrightSetModeRequest, PlaywrightSetModeResponse]
  'playwright:set-enabled': [PlaywrightSetEnabledRequest, PlaywrightSetEnabledResponse]

  // FFmpeg Integrity & Video Processing
  'ffmpeg:status': [FfmpegStatusRequest, FfmpegStatusResponse]
  'ffmpeg:install': [FfmpegInstallRequest, FfmpegInstallResponse]
  'font-assets:status': [FontAssetsStatusRequest, FontAssetsStatusResponse]
  'font-assets:install': [FontAssetsInstallRequest, FontAssetsInstallResponse]
  // Voice Input (ASR) - sherpa-onnx 离线流式语音识别
  'voice:check-integrity': [VoiceIntegrityCheckRequest, VoiceIntegrityCheckResponse]
  'voice:install': [VoiceInstallRequest, VoiceInstallResponse]
  'voice:request-microphone-permission': [
    VoiceMicrophonePermissionRequest,
    VoiceMicrophonePermissionResponse,
  ]
  'voice:start': [VoiceStartRequest, VoiceStartResponse]
  'voice:stop': [VoiceStopRequest, VoiceStopResponse]
  // Voice Assistant 语音助手（唤醒 + 语音对话，M1 快捷键 / M2 KWS）
  'voice-assistant:get-settings': [
    VoiceAssistantGetSettingsRequest,
    VoiceAssistantGetSettingsResponse,
  ]
  'voice-assistant:update-settings': [
    VoiceAssistantUpdateSettingsRequest,
    VoiceAssistantUpdateSettingsResponse,
  ]
  'voice-assistant:get-status': [VoiceAssistantGetStatusRequest, VoiceAssistantGetStatusResponse]
  'voice-assistant:trigger': [VoiceAssistantTriggerRequest, VoiceAssistantTriggerResponse]
  'voice-assistant:interrupt': [VoiceAssistantInterruptRequest, VoiceAssistantInterruptResponse]
  'voice-assistant:reset-route': [VoiceAssistantResetRouteRequest, VoiceAssistantResetRouteResponse]
  'voice-assistant:dispatch-queued': [
    VoiceAssistantDispatchQueuedRequest,
    VoiceAssistantDispatchQueuedResponse,
  ]
  'voice-assistant:discard-queued': [
    VoiceAssistantDiscardQueuedRequest,
    VoiceAssistantDiscardQueuedResponse,
  ]
  // 消息语音播报（会话消息底部按钮；复用语音助手 TTS 设置与产物目录）
  'voice-assistant:tts-synthesize': [
    VoiceAssistantTtsSynthesizeRequest,
    VoiceAssistantTtsSynthesizeResponse,
  ]
  'voice-assistant:tts-cleanup': [VoiceAssistantTtsCleanupRequest, VoiceAssistantTtsCleanupResponse]
  'video:probe': [VideoProcessRequest, VideoProcessResponse]
  'video:process': [VideoProcessRequest, VideoProcessResponse]
  'image:probe': [ImageProcessRequest, ImageProcessResponse]
  'image:process': [ImageProcessRequest, ImageProcessResponse]
  'binary:install': [BinaryInstallRequest, BinaryInstallResponse]

  // Browser helpers
  'browser:open-external': [BrowserOpenExternalRequest, BrowserOpenExternalResponse]
  'browser:get-link-metadata': [BrowserGetLinkMetadataRequest, BrowserGetLinkMetadataResponse]
  'browser-panel:window-open': [BrowserPanelWindowOpenRequest, BrowserPanelWindowOpenResponse]
  'browser-panel:window-restore-panel': [
    BrowserPanelRestorePanelRequest,
    BrowserPanelRestorePanelResponse,
  ]
  'browser-panel:pick-to-composer': [
    BrowserPanelPickToComposerRequest,
    BrowserPanelPickToComposerResponse,
  ]
  'browser:sub-app-open': [BrowserSubAppOpenRequest, BrowserSubAppOpenResponse]
  'browser:sub-app-inspect-media': [
    BrowserSubAppInspectMediaRequest,
    BrowserSubAppInspectMediaResponse,
  ]
  'browser:sub-app-download': [BrowserSubAppDownloadRequest, BrowserSubAppDownloadResponse]
  'browser:sub-app-close': [BrowserSubAppCloseRequest, BrowserSubAppCloseResponse]
  'browser:sub-app-open-download': [
    BrowserSubAppOpenDownloadRequest,
    BrowserSubAppOpenDownloadResponse,
  ]
  'browser:sub-app-open-download-folder': [
    Record<string, never>,
    BrowserSubAppOpenDownloadFolderResponse,
  ]
  'browser:sub-app-reveal-download': [
    BrowserSubAppRevealDownloadRequest,
    BrowserSubAppRevealDownloadResponse,
  ]
  'browser:sub-app-preview-download': [
    BrowserSubAppPreviewDownloadRequest,
    BrowserSubAppPreviewDownloadResponse,
  ]
  'html:open-window': [HtmlViewerOpenRequest, HtmlViewerOpenResponse]
  'html:open-external': [HtmlViewerOpenRequest, HtmlViewerOpenResponse]
  'html:put-runtime-doc': [HtmlRuntimeDocPutRequest, HtmlRuntimeDocAck]
  'html:release-runtime-doc': [HtmlRuntimeDocReleaseRequest, HtmlRuntimeDocAck]

  // Window Controls (renderer → main process)
  'window:minimize': [WindowMinimizeRequest, WindowMinimizeResponse]
  'window:maximize': [WindowMaximizeRequest, WindowMaximizeResponse]
  'window:close': [WindowCloseRequest, WindowCloseResponse]
  'window:is-maximized': [WindowIsMaximizedRequest, WindowIsMaximizedResponse]
  'window:set-zoom': [WindowSetZoomRequest, WindowSetZoomResponse]
  'window:ensure-width': [WindowEnsureWidthRequest, WindowEnsureWidthResponse]

  // Scheduled Tasks
  'scheduled-task:list': [ScheduledTaskListRequest, ScheduledTaskListResponse]
  'scheduled-task:get': [ScheduledTaskGetRequest, ScheduledTaskGetResponse]
  'scheduled-task:create': [ScheduledTaskCreateRequest, ScheduledTaskCreateResponse]
  'scheduled-task:update': [ScheduledTaskUpdateRequest, ScheduledTaskUpdateResponse]
  'scheduled-task:delete': [ScheduledTaskDeleteRequest, ScheduledTaskDeleteResponse]
  'scheduled-task:toggle': [ScheduledTaskToggleRequest, ScheduledTaskToggleResponse]
  'scheduled-task:run-now': [ScheduledTaskRunNowRequest, ScheduledTaskRunNowResponse]
  'scheduled-task:export': [ScheduledTaskExportRequest, ScheduledTaskExportResponse]
  'scheduled-task:import': [ScheduledTaskImportRequest, ScheduledTaskImportResponse]
  'scheduled-task:export-to-file': [
    ScheduledTaskExportToFileRequest,
    ScheduledTaskExportToFileResponse,
  ]
  'scheduled-task:import-from-file': [
    ScheduledTaskImportFromFileRequest,
    ScheduledTaskImportFromFileResponse,
  ]
  'task-execution:list': [TaskExecutionListRequest, TaskExecutionListResponse]
  'task-execution:get': [TaskExecutionGetRequest, TaskExecutionGetResponse]
  'task-execution:cancel': [TaskExecutionCancelRequest, TaskExecutionCancelResponse]
  'task-execution:stats': [TaskExecutionStatsRequest, TaskExecutionStatsResponse]

  // ─── Cloud Auth (对接 spark-edugen/edu-server 的登录/注册/微信扫码) ────────

  /** 获取图片验证码 */
  'auth:captcha': [AuthCaptchaRequest, AuthCaptchaResponse]
  /** 发送邮箱验证码（注册 / 验证码登录通用，需先通过图片验证码）*/
  'auth:send-code': [AuthSendCodeRequest, AuthSendCodeResponse]
  /** 注册 */
  'auth:register': [AuthRegisterRequest, AuthRegisterResponse]
  /** 登录（password 模式 / emailCode 模式）*/
  'auth:login': [AuthLoginRequest, AuthLoginResponse]
  /** refreshToken 换发新 token */
  'auth:refresh': [AuthRefreshRequest, AuthRefreshResponse]
  /** 退出登录（撤销服务端 session）*/
  'auth:logout': [AuthLogoutRequest, AuthLogoutResponse]
  /** 获取当前用户信息 */
  'auth:me': [AuthMeRequest, AuthMeResponse]
  /** 查询账号绑定状态（邮箱/手机/微信/密码）*/
  'auth:bind-status': [AuthBindStatusRequest, AuthBindStatusResponse]
  /** 修改密码 */
  'auth:change-password': [AuthChangePasswordRequest, AuthChangePasswordResponse]
  /** 获取微信扫码登录参数（state + qrUrl）*/
  'auth:wechat-qr': [AuthWechatQrRequest, AuthWechatQrResponse]
  /** 轮询微信扫码登录状态 */
  'auth:wechat-poll': [AuthWechatPollRequest, AuthWechatPollResponse]
  /** 微信扫码后绑定邮箱 — 发送验证码 */
  'auth:wechat-bind-email-send-code': [
    AuthWechatBindEmailSendCodeRequest,
    AuthWechatBindEmailSendCodeResponse,
  ]
  /** 微信扫码后绑定邮箱 — 校验验证码 */
  'auth:wechat-bind-email': [AuthWechatBindEmailRequest, AuthWechatBindEmailResponse]
  /** 切换 edu-server base URL（设置页用，无需重启）*/
  'auth:set-base-url': [AuthSetBaseUrlRequest, AuthSetBaseUrlResponse]
  /** 读取当前 edu-server base URL */
  'auth:get-base-url': [AuthGetBaseUrlRequest, AuthGetBaseUrlResponse]
  /** 启动时尝试自动登录（从 keytar 读取已存 token 并验证有效性）*/
  'auth:bootstrap': [AuthBootstrapRequest, AuthBootstrapResponse]
  /** 登录后上传文件到云端存储，返回可供模型访问的公网链接 */
  'auth:upload-file': [AuthUploadFileRequest, AuthUploadFileResponse]
  /** 更新当前用户资料（目前仅 nickname）— PUT /me */
  'auth:update-me': [AuthUpdateMeRequest, AuthUpdateMeResponse]
  /** 上传/更新当前用户头像（multipart → POST /me/avatar），返回完整 avatarUrl */
  'auth:upload-avatar': [AuthUploadAvatarRequest, AuthUploadAvatarResponse]
  /** 发送短信验证码（需先通过图片验证码）— POST /auth/send-sms */
  'auth:send-sms': [AuthSendSmsRequest, AuthSendSmsResponse]
  /** 手机号 + 短信验证码登录（首次自动注册）— POST /auth/login-sms */
  'auth:login-sms': [AuthLoginSmsRequest, AuthLoginSmsResponse]
  /** 拉取客户端公开配置（含认证能力开关 smsEnabled/wechatEnabled）— GET /client-config */
  'auth:client-config': [AuthClientConfigRequest, AuthClientConfigResponse]
  /** 发起「使用浏览器登录」：主进程生成 state + PKCE verifier 并拉起系统浏览器 */
  'auth:desktop-login-start': [AuthDesktopLoginStartRequest, AuthDesktopLoginStartResponse]
  /** 取消浏览器登录：停止轮询并作废本次 state */
  'auth:desktop-login-cancel': [AuthDesktopLoginCancelRequest, AuthDesktopLoginCancelResponse]

  // ─── Canvas Agent Bridge ─────────────────────────────────────────────────
  /** 渲染端声明：本 session 绑定到当前画布项目，主进程可以把工具调用打回来 */
  'canvas:host-attach': [CanvasHostAttachRequest, CanvasHostAttachResponse]
  /** 渲染端声明：本 session 不再绑定画布（弹窗关闭或会话切换） */
  'canvas:host-detach': [CanvasHostDetachRequest, CanvasHostDetachResponse]
  /** 渲染端把工具调用结果回报给主进程 */
  'canvas:tool-result': [CanvasToolResultRequest, CanvasToolResultResponse]
  /** 渲染端确认已收到工具调用，即将开始执行（主进程据此启动超时计时器） */
  'canvas:tool-ack': [CanvasToolAckRequest, CanvasToolAckResponse]

  // ─── Workflow Agent Bridge ─────────────────────────────────────────────
  /** 渲染端声明：本 session 绑定到工作流编辑器 Agent 面板，主进程可以把工具调用打回来 */
  'workflow:host-attach': [WorkflowHostAttachRequest, WorkflowHostAttachResponse]
  /** 渲染端声明：本 session 不再绑定工作流编辑器（面板关闭或会话切换） */
  'workflow:host-detach': [WorkflowHostDetachRequest, WorkflowHostDetachResponse]
  /** 渲染端把工具调用结果回报给主进程 */
  'workflow:tool-result': [WorkflowToolResultRequest, WorkflowToolResultResponse]
  /** 渲染端确认已收到工具调用，即将开始执行（主进程据此启动超时计时器） */
  'workflow:tool-ack': [WorkflowToolAckRequest, WorkflowToolAckResponse]
  /** 只读校验工作流图（形状层 + 拓扑层诊断），供 Agent 提交前自检，不落库 */
  'workflow:validate': [WorkflowValidateRequest, WorkflowValidateResponse]
}

// ─── Canvas Agent Bridge Types ─────────────────────────────────────────────

export interface CanvasToolSchemaPayload {
  name: string
  description: string
  inputSchema: Record<string, unknown>
}
export interface CanvasHostAttachRequest {
  sessionId: string
  projectId: string
  /** 渲染端同步过来的工具 schema 列表（每次 attach 都会同步，主进程覆盖更新） */
  toolSchemas: CanvasToolSchemaPayload[]
}
export interface CanvasHostAttachResponse {
  ok: true
}

export interface CanvasHostDetachRequest {
  sessionId: string
}
export interface CanvasHostDetachResponse {
  ok: true
}

export interface CanvasToolResultRequest {
  requestId: string
  ok: boolean
  result?: unknown
  error?: string
}
export interface CanvasToolResultResponse {
  ok: true
}

/** 渲染端 → 主进程：确认已收到工具调用并即将开始执行（用于精确计时） */
export interface CanvasToolAckRequest {
  requestId: string
}
export interface CanvasToolAckResponse {
  ok: true
}

/** 主进程 → 渲染端：请求执行画布工具，渲染端用 canvas:tool-result 回报 */
export interface CanvasToolCallEvent {
  requestId: string
  sessionId: string
  toolName: string
  args: unknown
}

// ─── Workflow Agent Bridge Types ───────────────────────────────────────────

export interface WorkflowToolSchemaPayload {
  name: string
  description: string
  inputSchema: Record<string, unknown>
}
export interface WorkflowHostAttachRequest {
  sessionId: string
  /** 渲染端同步过来的工具 schema 列表（每次 attach 都会同步，主进程覆盖更新）。
   * 与画布桥不同：无 projectId——工作流 Agent 绑定「编辑器当前打开的图」，
   * 随导航切换，由渲染端工具 handler 执行时实时读取。 */
  toolSchemas: WorkflowToolSchemaPayload[]
}
export interface WorkflowHostAttachResponse {
  ok: true
}

export interface WorkflowHostDetachRequest {
  sessionId: string
}
export interface WorkflowHostDetachResponse {
  ok: true
}

export interface WorkflowToolResultRequest {
  requestId: string
  ok: boolean
  result?: unknown
  error?: string
}
export interface WorkflowToolResultResponse {
  ok: true
}

/** 渲染端 → 主进程：确认已收到工具调用并即将开始执行（用于精确计时） */
export interface WorkflowToolAckRequest {
  requestId: string
}
export interface WorkflowToolAckResponse {
  ok: true
}

/** 主进程 → 渲染端：请求执行工作流工具，渲染端用 workflow:tool-result 回报 */
export interface WorkflowToolCallEvent {
  requestId: string
  sessionId: string
  toolName: string
  args: unknown
}

export interface WorkflowGraphDiagnosticPayload {
  severity: 'error' | 'warning'
  source: 'schema' | 'topology'
  code: string
  path?: string
  message: string
}

export interface WorkflowValidateRequest {
  graph: unknown
}

export interface WorkflowValidateResponse {
  ok: boolean
  diagnostics: WorkflowGraphDiagnosticPayload[]
}

// ─── Dream（AutoDream 梦境整理，todo/2026-10-10）────────────────────────────

export interface DreamRunRequest {
  track: 'memory' | 'wiki'
  /** 缺省 manual（无门控）；schedule 仅供调度器内部使用 */
  trigger?: 'schedule' | 'manual'
}
export interface DreamRunResponse {
  ok: boolean
  runId?: string
  message: string
}
export interface DreamGetStateRequest {
  track: 'memory' | 'wiki'
}
export interface DreamGetStateResponse {
  state: DreamRunState | null
  report: DreamRunReport | null
}
export interface DreamCancelRequest {
  track: 'memory' | 'wiki'
}
export interface DreamCancelResponse {
  ok: boolean
  message: string
}

// ─── Dream 提案审计（可追溯：被拒/丢弃提案明细与历史运行）──────────────────

/** 审计表单行（dream_audit；与 @spark/storage DreamAuditRow 结构对齐） */
export interface DreamAuditRecord {
  id: number
  runId: string
  track: DreamTrack
  kind: 'memory' | 'wiki'
  op: DreamProposalOp
  outcome: DreamProposalOutcome
  confidence: number
  targetId: string | null
  note: string | null
  /** 提案原文快照（超长已截断，仅供展示） */
  payloadJson: string | null
  createdAt: number
}

/** 运行粒度审计摘要（GROUP BY runId） */
export interface DreamAuditRunSummary {
  runId: string
  track: DreamTrack
  startedAt: number
  endedAt: number
  counts: DreamRunStats
}
export interface DreamGetAuditRunsRequest {
  /** 缺省为两轨合计 */
  track?: DreamTrack
  /** 最近运行数（缺省 20，上限 100） */
  limit?: number
}
export interface DreamGetAuditRunsResponse {
  runs: DreamAuditRunSummary[]
}
export interface DreamGetAuditRequest {
  runId: string
}
export interface DreamGetAuditResponse {
  rows: DreamAuditRecord[]
}

/** 所有 IPC Channel 名称的联合类型 */
export type IpcChannel = keyof IpcChannelMap

/** 获取指定 Channel 的 Request 类型 */
export type IpcRequest<C extends IpcChannel> = IpcChannelMap[C][0]

/** 获取指定 Channel 的 Response 类型 */
export type IpcResponse<C extends IpcChannel> = IpcChannelMap[C][1]

// ─── Stream Event Channels ───────────────────────────────────────────────────

/**
 * 流式事件 Channel（主进程 → 渲染进程，单向推送）
 *
 * 使用 ipcMain.webContents.send / ipcRenderer.on 监听
 */
export interface IpcStreamChannelMap extends RemoteAgentIpcStreamChannelMap {
  /** Agent 事件流（主进程推送，渲染进程监听驱动 Timeline UI）*/
  'stream:session:agent-event': AgentEvent
  /** 梦境整理状态变化（设置页状态条 / 全局 dreaming 指示刷新） */
  'stream:dream:changed': DreamRunState
  /** 执行连续性 Run 状态变化（恢复中心刷新；payload 为最新启动扫描/状态摘要） */
  'stream:execution:runs-changed': {
    runId: string | null
    eventType: string
    summary: import('../execution-continuity.js').StartupScanSummary | null
  }
  /** 资源压力级别变更（M1）：无论有无订阅恒推。 */
  'stream:resource-monitor:pressure-changed': ResourcePressureChangedPayload
  /** 资源快照周期推送（M1）：订阅制节流（50/60/120s 档），无订阅不推。 */
  'stream:resource-monitor:snapshot': ResourceMonitorSnapshotStreamPayload
  /** Computer Use 操作时间线（回放与实时事件按 computerSessionId + seq 合并） */
  'stream:computer-use:activity-event': ComputerUseEvent
  /** 电脑操作全局急停触发结果（⌘⇧Esc），renderer 右上角 toast 反馈 */
  'stream:computer-use:kill-switch-triggered': {
    stoppedCount: number
    failureCount: number
    triggeredAt: string
  }
  /** Authenticated main-process request for a whitelisted SparkWork UI command. */
  'stream:computer-use:app-command': AppControlCommandRequest
  /** Session 后端排队状态变化 */
  'stream:session:queue-changed': SessionGetQueueResponse
  /** Session 标题被异步重命名（首轮完成后 LLM 总结）*/
  'stream:session:renamed': { sessionId: string; title: string }
  /** Wiki 里程碑沉淀产出候选（inserted>0 才推；右上角 toast + 候选区徽标刷新） */
  'stream:wiki:candidates-ready': { sessionId: string; inserted: number }
  /** Session 的引擎级 worktree 状态变化（agent 工具上报或运行时检测）；worktree 为 null 表示已退出 */
  'stream:session:worktree-changed': {
    sessionId: string
    worktree: SessionRuntimeWorktree | null
  }
  /** Session created outside the renderer session sidebar flow */
  'stream:session:created': {
    sessionId: string
    /** Optional for compatibility with older main processes. */
    session?: SessionListResponse['sessions'][number]
  }
  /** Session-scoped workflow binding changed; active Chat views should reload the summary. */
  'stream:session:config-changed': {
    sessionId: string
    bindingInstanceId: string
    kind: 'workflow-binding'
  }
  /** 用户问题请求（AskUserQuestion 工具，主进程推送，渲染进程显示选择界面）*/
  'stream:session:user-question': UserQuestionRequest
  /** 用户问题已回答、取消或随会话终止，渲染进程应移除对应问题。 */
  'stream:session:user-question-closed': {
    questionId: string
    sessionId: string
    reason: 'answered' | 'cancelled' | 'aborted'
  }
  /** 系统通知被点击，请渲染进程跳转到对应目标 */
  'stream:system-notification:navigate': SystemNotificationNavigateRequest
  /** 连接状态变化 */
  'stream:provider:status-changed': {
    profileId: string
    status: 'connected' | 'disconnected' | 'error'
    message?: string
  }
  /** 历史导入进度（主进程推送，渲染进程更新进度条）*/
  'stream:history-import:progress': HistoryImportProgress
  /** 子应用目录变化（主进程推送；渲染进程侧栏菜单/胶囊启动器据此刷新）。
   * 任何入口（管理页 UI、Agent MCP 工具、IPC）造成的创建/发布/启停/归档/
   * 删除/草稿更新都会触发，保证会话内创建的应用即时出现在菜单与胶囊。 */
  'stream:subapp:directory-changed': Record<string, never>
  /** V2 子应用后台服务事件（renderer 按 appId/event 过滤）。 */
  'stream:subapp:service-event': {
    appId: string
    event: string
    payload: unknown
  }
  /** V2 持久任务状态/进度变化。 */
  'stream:subapp:job-changed': {
    appId: string
    job: SubAppJob
  }
  /** 工作区内容搜索分批结果（主进程推送；渲染端按自己发起的 requestId 过滤） */
  'stream:workspace-search:content': WorkspaceSearchContentStreamPayload
  /** 自定义工具变更（创建/更新/删除/启停/导入）：渲染进程工具列表据此刷新。 */
  'stream:custom-tools:changed': {
    change: 'created' | 'updated' | 'deleted' | 'enabled' | 'imported'
    id?: string
  }
  /** Tool Package 安装、配置、权限、启停或安全输入请求变化。 */
  'stream:tool-packages:changed': {
    change:
      | 'installed'
      | 'configured'
      | 'permission'
      | 'enabled'
      | 'disabled'
      | 'secret-requested'
      | 'uninstalled'
      | 'version-removed'
    packageId: string
    runtimeChanged: boolean
  }
  /** Tool Process invocation logs and throttled progress updates. */
  'stream:tool-packages:runtime': ToolPackageRuntimeEvent
  /** 消息通知变化（主进程轮询 edu-server 后广播）：渲染层据此更新铃铛角标、
   * 快捷面板缓存；newNotifications/newAnnouncements 非空时弹即时 toast。 */
  'stream:notification:changed': NotificationChangedEvent
  /** Global runtime configuration changed; renderer should refresh cached pickers/lists. */
  'stream:config:changed': {
    scope:
      | 'provider'
      | 'model'
      | 'agent'
      | 'team'
      | 'skill'
      | 'mcp'
      | 'plugin'
      | 'rule'
      | 'prompt'
      | 'scheduled-task'
      | 'settings'
    action:
      | 'create'
      | 'update'
      | 'delete'
      | 'import'
      | 'install'
      | 'uninstall'
      | 'toggle'
      | 'permission'
    id?: string
  }
  /** Canvas media task status update. Pushed at task start/completion, not on every UI frame. */
  'stream:canvas:media-task': CanvasMediaTaskStreamPayload
  /** Canvas text task（generate-text 后台模式）完成回写。 */
  'stream:canvas:text-task': CanvasTextTaskStreamPayload
  /** 画布 Agent 工具调用请求（主进程 → 渲染进程）。渲染端执行后用 canvas:tool-result 回报。 */
  'stream:canvas:tool-call': CanvasToolCallEvent
  /** 工作流 Agent 工具调用请求（主进程 → 渲染进程）。渲染端执行后用 workflow:tool-result 回报。 */
  'stream:workflow:tool-call': WorkflowToolCallEvent
  /** 独立画布窗口收到系统关闭请求，renderer 应先弹出画布离开守卫。 */
  'stream:canvas-window:close-request': CanvasWindowCloseRequestPayload
  /** 远程控制独立窗口状态变化，仅推送给主窗口 renderer。 */
  'stream:remote-control:window-state': RemoteControlWindowState
  /** Remote connection config/runtime changed */
  'stream:remote:changed': {
    reason: 'connection-saved' | 'connection-deleted' | 'pairing-updated' | 'runtime-updated'
    connectionId?: string
  }
  /** 工具审批请求（主进程推送，渲染进程弹窗）*/
  'stream:permission:approval-request': PermissionApprovalRequest
  /**
   * 工具审批已失效（主进程推送，渲染进程收起对应卡片）。
   *
   * 没有这条通道时，超时自动拒绝在渲染端是完全不可见的：卡片会一直挂着，
   * 用户事后点「允许」只会拿到 ok:false，而 agent 其实早就被拒绝了。
   */
  'stream:permission:approval-resolved': PermissionApprovalResolved
  /** 工作区文件变更（由 fs.watch 检测外部文件变化，主进程推送）*/
  'stream:workspace:file-change': WorkspaceFileChangePayload
  /** 可安装技能下载进度（主进程推送，渲染进程显示进度条）*/
  'stream:skill:install-progress': SkillInstallCatalogProgress
  /** 更新可用（主进程推送，渲染进程显示通知）*/
  'stream:update:available': UpdateInfo
  /** 更新下载进度（主进程推送，渲染进程显示进度条）*/
  'stream:update:progress': UpdateProgressInfo
  /** 更新下载完成（主进程推送，渲染进程显示安装提示）*/
  'stream:update:downloaded': UpdateInfo
  /** 更新状态变化（主进程推送，渲染进程同步状态）*/
  'stream:update:status': UpdateStatus

  // ─── Cloud Auth 流式事件 ──────────────────────────────────────────────────
  /** token 续期成功（主进程推送，渲染端刷新内存缓存 + 状态）*/
  'stream:auth:token-refreshed': {
    token: string
    refreshToken: string
    userId: string
  }
  /** session 过期（refresh 也失败，渲染端跳到登录页）*/
  'stream:auth:session-expired': {}
  /** 登录状态变化（已登录 ↔ 已登出）*/
  'stream:auth:state-changed': {
    isAuthenticated: boolean
    userId?: string
  }
  /** 浏览器登录流程状态（主进程推送，渲染端据此展示等待/超时/取消）*/
  'stream:auth:desktop-login-status': AuthDesktopLoginStatusEvent
  /** SDK 完整性自检结果（启动时自动推送）*/
  'stream:sdk:integrity': SdkIntegrityCheckResponse
  /** SDK / managed runtime 安装进度 */
  'stream:sdk:install-progress': SdkIntegrityInstallProgress
  /** Optional capability state snapshot used by the startup resource center. */
  'stream:optional-capability:snapshot': OptionalCapabilitySnapshot
  /** Optional capability install progress used by the startup resource center. */
  'stream:optional-capability:progress': OptionalCapabilityProgress
  /** Shell 环境状态（PATH 修复 + 运行时工具检测结果）*/
  'stream:env:status': ShellEnvironmentStatus
  /** Playwright 安装/状态变化推送（Settings UI 监听）*/
  'stream:playwright:status': PlaywrightStatusResponse
  /** Playwright MCP / Chromium 安装进度推送 */
  'stream:playwright:install-progress': PlaywrightInstallProgress
  /** FFmpeg 状态变化推送（启动自检 + 安装后刷新）*/
  'stream:ffmpeg:status': FfmpegStatusResponse
  'stream:font-assets:status': FontAssetsStatusResponse
  /** Voice 语音包完整性状态变化推送（设置页 / 首次使用弹窗监听） */
  'stream:voice:status': VoiceIntegrityStatus
  /** Voice 语音包下载安装进度推送 */
  'stream:voice:install-progress': VoiceInstallProgress
  /** Voice 流式识别事件推送（partial / final / error） */
  'stream:voice:recognition': VoiceRecognitionEvent
  /** Voice Assistant 状态机迁移事件（HUD 展示与调试） */
  'stream:voice-assistant:state': VoiceAssistantStateEvent
  /** Voice Assistant 会话聚焦事件（语音活动时 UI 跳转到语音绑定会话） */
  'stream:voice-assistant:session-focus': VoiceAssistantSessionFocusEvent
  /** Voice Assistant 采集起停指令（主进程 → 渲染端麦克风采集桥） */
  'stream:voice-assistant:capture': VoiceAssistantCaptureCommand
  /** Voice Assistant TTS 播放指令（主进程 → 渲染端播放队列） */
  'stream:voice-assistant:play': VoiceAssistantPlayCommand
  /** Voice Assistant 当前状态快照（设置页/调试） */
  'stream:voice-assistant:status': VoiceAssistantStatus
  /** FFmpeg 下载安装进度推送 */
  'stream:ffmpeg:install-progress': FfmpegInstallProgress
  /** 视频处理进度推送（按 requestId 关联请求）*/
  'stream:video:process-progress': VideoProcessProgress
  /** 图片处理进度推送（按 requestId 关联请求）*/
  'stream:image:process-progress': ImageProcessProgress
  /** 通用二进制产物下载进度推送 */
  'stream:binary:install-progress': BinaryInstallProgress
  /** Embedded browser view screenshot/page update (Renderer listens for live preview) */
  'stream:playwright:view': {
    title: string | null
    url: string | null
    /** PNG screenshot encoded as base64 data URL (omitted when unchanged) */
    dataUrl?: string
  }
  /** Scheduled task execution event (main → renderer push) */
  'stream:scheduled-task:execution': {
    taskId: string
    executionId: string
    type: 'started' | 'completed' | 'failed' | 'timeout' | 'retrying'
    durationMs?: number
    error?: string
    sessionId?: string
  }
  /** 用户从系统托盘菜单触发「新建会话」（主进程展示主窗口后推送，渲染端走新建会话流程）*/
  'stream:tray:new-session': Record<string, never>
  /** 用户从系统托盘菜单点击某个最近会话（主进程展示主窗口后推送，渲染端切换到该会话）*/
  'stream:tray:open-session': { sessionId: string }
  /** 应用菜单编辑命令（macOS ⌘C/⌘A 走菜单 accelerator，主进程执行原生复制后
   *  推送给渲染端；内置终端若持有选区/焦点则用 xterm 选区接管剪贴板）*/
  'stream:app-menu:action': { action: 'app-copy' | 'app-select-all' }
  /** Built-in terminal panel events: data / exit / removed / etc. */
  'stream:terminal:event': TerminalStreamEvent
  /** 内置浏览器面板恢复为右侧面板（主进程 → 主窗口渲染端，携带需打开的 URL）*/
  'stream:browser-panel:restore': {
    url?: string
  }
  /** 独立浏览器窗口内拾取的元素引用（主进程转发 → 主窗口渲染端，
   *  渲染端 JSON.parse 还原为引用 tag 加入输入框）*/
  'stream:browser-panel:element-picked': {
    referenceJson: string
  }
  /** 独立浏览器窗口已存在时的导航请求（主进程 → popout 渲染端）*/
  'stream:browser-window:navigate': {
    url: string
  }
  /** 内置浏览器 webview 内页面请求新窗口（window.open / target=_blank）：
   *  主进程统一 deny 并按宿主窗口推送，渲染端转成新 tab。*/
  'stream:browser-panel:open-tab': {
    url: string
  }
  /** 主进程经工作流试跑等路径创建会话后，通知渲染端刷新会话列表（修复试跑期间侧栏列表不更新）。 */
  'stream:session:list-changed': {
    source: 'workflow-test-run' | 'mobile-bridge' | 'session-dispatch'
    sessionId?: string
  }
}

export type IpcStreamChannel = keyof IpcStreamChannelMap

// ─── Cloud Auth 类型定义（对接 spark-edugen/edu-server）────────────────────────

/** 登录模式 */
export type AuthLoginMode = 'password' | 'code'

/** 验证码用途 */
export type AuthSendCodeType = 'register' | 'login'

/** 用户信息 */
export interface AuthUserInfo {
  id: number
  account: string
  nickname: string
  avatarUrl: string
  role: string
  createdAt: string
  lastLoginAt: string | null
  /** 服务档位 */
  tier?: {
    key: string
    name: string
    isPaid: boolean
  }
}

/** 登录成功的会话（access token + refresh token + userId）*/
export interface AuthSession {
  token: string
  refreshToken: string
  userId: string
}

/** 图片验证码响应 */
export interface AuthCaptchaRequest {
  /** 强制刷新（默认 true，避免缓存）*/
  fresh?: boolean
}
export type AuthCaptchaResponse = {
  id: string
  /** SVG 字符串，可直接 inline 渲染 */
  svg: string
}

/** 发送邮箱验证码 */
export interface AuthSendCodeRequest {
  account: string
  type: AuthSendCodeType
  captchaId: string
  captchaText: string
}
export type AuthSendCodeResponse = {
  expire_in: number
}

/** 注册 */
export interface AuthRegisterRequest {
  account: string
  password: string
  code: string
  inviteCode?: string
}
export type AuthRegisterResponse = AuthSession

/** 登录 */
export interface AuthLoginRequest {
  account: string
  loginMode: AuthLoginMode
  password?: string
  captchaId?: string
  captchaText?: string
  emailCode?: string
}
export type AuthLoginResponse = AuthSession

/** 刷新 token */
export interface AuthRefreshRequest {
  /** 可选 — 主进程默认从 keytar 自动读取 */
  refreshToken?: string
}
export type AuthRefreshResponse = AuthSession

/** 退出登录 */
export interface AuthLogoutRequest {}
export type AuthLogoutResponse = {
  ok: true
}

/** 当前用户信息 */
export interface AuthMeRequest {}
export type AuthMeResponse = AuthUserInfo

/** 账号绑定状态 */
export interface AuthBindStatusRequest {}
export type AuthBindStatusResponse = {
  hasEmail: boolean
  hasPhone: boolean
  hasWechat: boolean
  hasPassword: boolean
  account: string
}

/** 修改密码 */
export interface AuthChangePasswordRequest {
  oldPassword: string
  newPassword: string
}
export type AuthChangePasswordResponse = {
  ok: true
}

/** 微信扫码 */
export interface AuthWechatQrRequest {}
export type AuthWechatQrResponse = {
  state: string
  qrUrl: string
  appId?: string
  redirectUri?: string
}

/** 微信扫码轮询 */
export interface AuthWechatPollRequest {
  state: string
}
export type AuthWechatPollResponse = {
  status: 'pending' | 'success' | 'pending_bind' | 'error'
  token?: string
  refreshToken?: string
  userId?: string
  isNew?: boolean
  needsSetup?: boolean
  bindSession?: string
  message?: string
}

/** 微信扫码后绑定邮箱 — 发送验证码 */
export interface AuthWechatBindEmailSendCodeRequest {
  bindSession: string
  email: string
  captchaId: string
  captchaText: string
}
export type AuthWechatBindEmailSendCodeResponse = {
  expire_in: number
}

/** 微信扫码后绑定邮箱 — 校验验证码 */
export interface AuthWechatBindEmailRequest {
  bindSession: string
  code: string
}
export type AuthWechatBindEmailResponse = AuthSession & { isNew: boolean }

/** 设置 edu-server base URL */
export interface AuthSetBaseUrlRequest {
  /** 形如 `http://localhost:7002` 或 `https://api.example.com`，留空则用默认值 */
  baseUrl: string
}
export type AuthSetBaseUrlResponse = {
  baseUrl: string
}

/** 读取当前 edu-server base URL */
export interface AuthGetBaseUrlRequest {}
export type AuthGetBaseUrlResponse = {
  baseUrl: string
  source: 'default' | 'env' | 'user'
}

/** 启动时自动登录（读取 keytar 中已存 token，验证有效性）*/
export interface AuthBootstrapRequest {}
export type AuthBootstrapResponse = {
  isAuthenticated: boolean
  user?: AuthUserInfo
  baseUrl: string
  reason?: 'no-session' | 'refresh-failed' | 'me-fetch-failed'
  /** keytar 是否可用；false 表示 token 仅在内存，重启会丢失（dev 模式常见）*/
  keytarAvailable?: boolean
  /** keytar 最近一次错误信息（诊断用，不含敏感数据）*/
  keytarError?: string
}

/** 云端文件上传。dataUrl 和 filePath 二选一，桌面端会带登录 token 调用 edu-server /upload。 */
export interface AuthUploadFileRequest {
  dataUrl?: string
  filePath?: string
  fileName?: string
  mimeType?: string
  /**
   * 上传用途标识（如 'media-transfer' 表示渠道中转的临时文件）。
   * 'media-transfer' 时客户端以 ?tmp=1 调用 /upload：文件落服务端临时桶，
   * 由 MinIO Lifecycle 定期自动清理；其他用途（含未传）落主桶永久保留。
   */
  purpose?: string
}
export type AuthUploadFileResponse = {
  fileName: string
  fileKey: string
  staticUrl: string
  aiUrl: string
  fileUrl?: string
}

/** 更新当前用户资料（目前仅 nickname，服务端对 nickname 做长度校验 ≤ 20）*/
export interface AuthUpdateMeRequest {
  nickname: string
}
/** 返回更新后的完整用户信息（便于渲染端直接刷新本地缓存）*/
export type AuthUpdateMeResponse = AuthUserInfo

/** 上传/更新当前用户头像。dataUrl 为 base64 dataURL（主进程转 multipart 调 /me/avatar）。 */
export interface AuthUploadAvatarRequest {
  dataUrl: string
  fileName?: string
  mimeType?: string
}
/** 服务端返回的完整头像 URL（已落库）*/
export type AuthUploadAvatarResponse = {
  avatarUrl: string
}

/** 发送短信验证码 */
export interface AuthSendSmsRequest {
  /** 手机号 */
  phone: string
  /** 图片验证码 ID（来自 auth:captcha）*/
  captchaId: string
  /** 图片验证码文本 */
  captchaText: string
}
export type AuthSendSmsResponse = {
  expire_in: number
}

/** 手机号 + 短信验证码登录（首次自动注册）*/
export interface AuthLoginSmsRequest {
  phone: string
  smsCode: string
}
/** 登录成功：会话 + 是否为新注册用户 */
export type AuthLoginSmsResponse = AuthSession & {
  isNew: boolean
}

/** 客户端公开配置请求（无需登录）*/
export interface AuthClientConfigRequest {}
/** 认证能力开关（决定前端是否展示短信/微信登录入口）*/
export interface AuthCapabilities {
  smsEnabled: boolean
  wechatEnabled: boolean
}
/** 客户端公开配置响应（仅保留与认证相关字段，其余忽略）*/
export interface AuthClientConfigResponse {
  authCapabilities?: AuthCapabilities
  /** 桌面端「使用浏览器登录」目标地址（服务端按 SITE_BASE_URL 下发）；未配置为 null */
  webLoginUrl?: string | null
}

/** 发起浏览器登录请求（无需参数，state / verifier 全部在主进程生成）*/
export interface AuthDesktopLoginStartRequest {}
/** 发起结果：已拉起系统浏览器打开 webLoginUrl */
export interface AuthDesktopLoginStartResponse {
  webLoginUrl: string
}
/** 取消浏览器登录 */
export interface AuthDesktopLoginCancelRequest {}
export interface AuthDesktopLoginCancelResponse {
  ok: true
}

/**
 * 浏览器登录流程状态。
 * - waiting：已拉起浏览器，等待用户完成登录（桌面端同时轮询兜底）
 * - success：已换取 token 并完成登录态初始化
 * - expired：300s 授权窗口超时
 * - failed：换取凭证失败（条目已消费/网络异常等），需重新发起
 * - cancelled：用户主动取消
 */
export type AuthDesktopLoginPhase = 'waiting' | 'success' | 'expired' | 'failed' | 'cancelled'

export interface AuthDesktopLoginStatusEvent {
  status: AuthDesktopLoginPhase
  /** 失败/超时时的可读说明 */
  message?: string
}
export type IpcStreamPayload<C extends IpcStreamChannel> = IpcStreamChannelMap[C]
