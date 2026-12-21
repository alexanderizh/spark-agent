import crypto from 'node:crypto'
import { existsSync } from 'node:fs'
import path from 'node:path'
import {
  EventRepository,
  ProviderProfileRepository,
  RulesRepository,
  SessionRepository,
  WorkspaceRepository,
  McpServerRepository,
  SettingsRepository,
  SkillRepository,
  ContextPreferenceRepository,
  AgentRepository,
  WorkflowRepository,
  WorkflowRunRepository,
  type WorkflowRunBindingSource,
  TeamDispatchRepository,
  TeamDiscussionRepository,
  TeamDefinitionRepository,
  UsageLedgerRepository,
  GoalRepository,
  TurnRequestRepository,
  SessionSummaryRepository,
  SessionCollaborationRepository,
  SessionWorkflowBindingRepository,
} from '@spark/storage'
import type {
  AgentItem,
  SessionGoal as StoredSessionGoal,
  GoalProgressEntry,
  GoalStatus,
  ProviderProfileRow,
} from '@spark/storage'
import type { SparkDatabase, MemoryScopeFilter } from '@spark/storage'
import { resolveProviderApiKey } from './provider-credential-resolver.js'
import { resolveModelDefaultReasoningEffort } from './provider-model-settings.js'
import { createAppliedPromptSummary, type PromptSectionSnapshot } from './session-prompt-summary.js'
import { resolveSessionTitleTarget } from './session/session-title-target.js'
import { ensureSessionWorkspaceRootPath } from './session-workspace-root.js'
import {
  SessionWorktreeStateService,
  type SessionRuntimeWorktreeState,
  type SessionWorktreeStateInput,
} from './session-worktree-state.js'
import {
  buildComputerDecisionModelConfig,
  type ComputerDecisionModelConfig,
} from '../computer-use/computer-decision-model.js'
import { APPLICATION_FOUNDATION_SYSTEM_PROMPT } from './core-agent-behavior-prompt.js'
export { APP_IDENTITY_SYSTEM_PROMPT } from './core-agent-behavior-prompt.js'
import { MEMORY_PROVENANCE_SYSTEM_PROMPT } from './memory-provenance-prompt.js'
import type {
  AgentEvent,
  CliSparkOverride,
  SessionCancelQueuedTurnResponse,
  SessionChatMode,
  SessionClearQueuedTurnsResponse,
  SessionReorderQueuedTurnsResponse,
  SessionResumeQueueResponse,
  SessionQueueRuntimeSelection,
  SessionSendQueuedTurnNowResponse,
  SessionCreateResponse,
  SessionExtractTitleResponse,
  SessionGetQueueResponse,
  SessionGoalResponse,
  SessionId,
  SessionLabelKey,
  SessionListResponse,
  SessionQueuedTurn,
  SessionSearchResponse,
  UserMessageEvent,
  AssistantMessageEvent,
  AgentStatusEvent,
  AgentStatusValue,
  UserMessagePresentation,
  HookNode,
  SessionAttachment,
  UserQuestionPrompt,
  TeamModeConfig,
  TeamA2ATask,
  ProposedGoalContract,
  SessionReference,
  SessionReferenceInput,
  SessionReferenceCandidate,
  SessionWorkflowBindingCreate,
  SessionGetWorkflowBindingResponse,
  SessionSetWorkflowBindingRequest,
  SessionSetWorkflowBindingResponse,
  SessionAbandonWorkflowRunRequest,
  SessionAbandonWorkflowRunResponse,
  BindingChangeBlocker,
} from '@spark/protocol'
import type {
  ProjectSkillSummaryItem,
  ProviderModelSettingStored,
  SessionPermissionMode,
} from '@spark/protocol'
import {
  COMMAND_FOLLOW_UP_TURN_PRESENTATION,
  GOAL_CONTRACT_DRAFT_TURN_PRESENTATION,
  GOAL_ITERATION_TURN_PRESENTATION,
  AUTO_ROUTER_REDISPATCH_TURN_PRESENTATION,
  isBuiltInLocalCliProvider,
  isLocalCodexCliProvider,
  pickUserMessagePresentation,
  resolveUserMessageDisplayText,
  isLegacyAutoRouterProviderId,
  AUTO_ROUTER_PROVIDER_TYPE,
  findExecutorByIntensity,
  parseAutoRouterConfig,
  type AutoRouterConfig,
  type AutoRouterMemberDisplayInfo,
  type RouterIntensity,
} from '@spark/protocol'
import { normalizeReasoningBudgetTokens, SparkError } from '@spark/shared'
import { TeamDispatchService, MAX_DISPATCH_TIMEOUT_MS } from './team-dispatch.service.js'
import type { TeamMemberExecutionResult } from './team-dispatch.service.js'
import {
  AutoRouterTurnSupervisor,
  type ArmedAutoRouterFailover,
} from './auto-router-turn-supervisor.js'
import { createTeamDispatchGovernanceHooks } from './team-dispatch-governance.js'
import { DispatchGovernor } from './dispatch-governor/dispatch-governor.js'
import type {
  DispatchGovernanceConfig,
  DispatchGovernorDiagnostics,
} from './dispatch-governor/dispatch-governor.js'
import {
  DEFAULT_WORKFLOW_EXECUTION_GOVERNANCE,
  normalizeWorkflowExecutionGovernance,
  type WorkflowExecutionGovernance,
} from './dispatch-governor/governance-config.js'
import {
  DEFAULT_IN_PROCESS_TOOL_RESULT_GOVERNANCE,
  governInProcessToolResult,
  normalizeInProcessToolResultGovernance,
  wrapTeamToolDefinitionsWithGovernance,
  type InProcessToolResultGovernanceConfig,
} from './in-process-tool-result-governance.js'
import {
  normalizeWorkflowMemoryGovernance,
  type WorkflowMemoryGovernance,
} from './workflow/workflow-memory-governance.js'
import { ResourceMonitorService } from './resource-monitor/index.js'
import {
  TEAM_DISPATCH_AUTO_CONTINUATION_PRESENTATION,
  TEAM_DISPATCH_AUTO_CONTINUATION_PROMPT,
  TeamDispatchAutoContinuationTracker,
} from './team-dispatch-auto-continuation.js'
import { runMemberExecutorIfActive } from './member-execution-lifecycle.js'
import {
  getTeamMcpHttpBridge,
  type TeamMcpBridgeHandle,
  type TeamToolDefinition,
} from './team-mcp-http-bridge.js'
import { TeamLedgerRuntimeAdapter } from './team-ledger-runtime-adapter.js'
import {
  buildTeamRuntimeToolDefinitions,
  createTeamRuntimeAdapters,
  deleteTeamRuntimeState,
} from './team-runtime-tooling.js'
import { buildMemberContinuityKey, buildTeamContinuityScope } from './team-continuity.js'
import { buildWorkflowBindingAuthorityPrompt } from './workflow-system-prompt.js'
import {
  EffectiveWorkflowResolver,
  digestNormalizedWorkflowGraph,
  observeEffectiveWorkflowResolutionShadow,
  type EffectiveWorkflowExecutionContext,
} from './workflow/effective-workflow-resolver.js'
import { resolveWorkflowExecutionModeCapability } from './workflow/workflow-execution-mode.js'
import { readSessionWorkflowFeatureFlags } from './workflow/session-workflow-feature-flags.js'
import { WorkflowRunCoordinator } from './workflow/workflow-run-coordinator.js'
import {
  buildForcedWorkflowTakeoverResultPrompt,
  buildWorkflowRecentRunPrompt,
  runForcedWorkflowTakeover,
  shouldForceWorkflowTakeover,
  type ForcedWorkflowTakeoverHolder,
} from './workflow/session-forced-workflow-runner.js'
import { readWorkflowLaunchSource } from './workflow/workflow-session-launcher.js'
import { WorkflowBindingService } from './workflow/workflow-binding.service.js'
import {
  assertSessionWorkflowBindingCreationReady,
  createSessionAndBindingAtomically,
} from './workflow/session-workflow-creation.js'
import { buildContextLedger } from './context-ledger.js'
import { joinDistinctPromptSections } from './prompt-deduplication.js'
import { TurnRuntimeMetricsTracker } from './turn-runtime-metrics.js'
import { createAuthoritativeUserMessageEvent } from './session-user-message-authority.js'
import { createCanvasMcpUnavailableEvents } from './canvas-mcp-startup-events.js'
import type { PluginManager } from './plugins/plugin-manager.service.js'
import {
  PluginRuntimeMcpBridge,
  type PluginRuntimeMcpHandle,
} from './plugin-runtime/plugin-runtime-mcp-bridge.js'
import { RuntimeBroker } from './plugin-runtime/runtime-broker.js'
import { registerBuiltinRuntimeAdapters } from './plugin-runtime/builtin-runtimes.js'
import type { ScheduledTaskService } from './scheduled-task.service.js'
import type { CustomToolService } from './custom-tools/custom-tool.service.js'
import { CustomToolRuntimeCatalog } from './custom-tools/custom-tool-runtime-catalog.js'
import { ToolPackageService } from './tool-packages/tool-package.service.js'
import { ToolPackageRuntimeCatalog } from './tool-packages/tool-package-runtime-catalog.js'
import { ToolAuditRecorder } from './tool-audit/tool-audit-recorder.js'
import { UnifiedToolCatalog } from './unified-tools/unified-tool-catalog.js'
import { TOOL_GUIDANCE_SYSTEM_PROMPT } from './unified-tools/tool-guidance-system-prompt.js'

/** Read the runtime-log toggle from the telemetry settings object shared with the renderer. */
export function readRuntimeLogEnabled(settings: Pick<SettingsRepository, 'get'>): boolean {
  const telemetryData = settings.get('telemetry', 'data')
  if (telemetryData == null || typeof telemetryData !== 'object') return false
  return (telemetryData as { runtimeLogEnabled?: unknown }).runtimeLogEnabled === true
}

// ─── D-13 拆分出的小工具 ───
import { ResumeGateManager, type AgentAdapterKind } from './session-resume-gate.js'
export { isSdkResumeSafe, makeSdkRuntimeSessionId } from './session-resume-gate.js'
export type { AgentAdapterKind } from './session-resume-gate.js'

// ─── P1-W1-D4 引擎归一化（迁出至 ./session/engine-kinds.ts）───
import {
  getAgentAdapterFromSession,
  getPermissionModeFromSession,
  isCodexPermissionMode,
  normalizeAgentAdapter,
  normalizePermissionMode,
  resolveEngineKind,
  resolveRouterSessionAdapter,
} from './session/engine-kinds.js'
export { getAgentAdapterFromSession, getPermissionModeFromSession } from './session/engine-kinds.js'

// ─── P1-W1-D5 引擎注册表（迁出至 ./session/engine-registry.ts）───
import { createDefaultEngineRegistry } from './session/engine-registry.js'
import { isPersistentCodexRuntimeEnabled } from '../sdk/codex-app-server/codex-app-server-runtime.js'
import {
  buildCodexNativeThreadIdentityScope,
  buildPersistentCodexAppServerConfig,
  createCodexNativeThreadMetadataPatch,
  readCodexNativeThreadGeneration,
  scopeRuntimeSessionIdentity,
  scopeCodexNativeThreadBindingKey,
  shouldUsePersistentCodexAppServer,
} from './session/codex-native-thread-binding.js'
import {
  createSparkLedgerBindingPatch,
  readSparkLedgerSessionId,
} from './session/spark-ledger-binding.js'
import { resolveSparkUpstreamProtocol } from '../sdk/index.js'
// 原 codex 载具工厂整体迁入 codex descriptor；re-export 保持既有 import 面。
export { createCodexExecutorForConfig } from './session/engine-registry.js'

// ─── P1-W2-D1 turn 所有权注册表（迁出至 ./session/turn-registry.ts）───
import { TurnSteering } from './session/turn-steering.js'
import { TurnRegistry } from './session/turn-registry.js'
import {
  applyQueueRuntimeSelection,
  pickQueueRuntimeSelection,
  QueueErrorPauseGate,
  recoverQueueErrorPause,
} from './session/queue-error-pause-gate.js'

// ─── P1-W3-S2 命令系统（迁出至 ./session/session-commands.ts）───
import { SessionCommandController } from './session/session-commands.js'

// ─── P1-W3-S3 checkpoint / 事件清理（迁出至 ./session/checkpoint.ts）───
import { SessionCheckpointManager } from './session/checkpoint.js'

// ─── P1-W3-S4 会话 CRUD / 引用 / fork（迁出至 ./session/session-crud.ts）───
import { SessionCrudController } from './session/session-crud.js'

// ─── P1-W3-S5 MCP 工具面装配（迁出至 ./session/session-mcp-tooling.ts）───
import { SessionMcpTooling } from './session/session-mcp-tooling.js'

// ─── P1-W3-S6 用量台账（迁出至 ./session/session-usage-ledger.ts）───
import { SessionUsageLedger } from './session/session-usage-ledger.js'

// ─── P1-W3-S1 类外纯函数（迁出至 ./session/session-pure-utils.ts）───
import {
  MEMORY_BEHAVIOR_SYSTEM_PROMPT,
  SESSION_WORKTREE_STATE_SYSTEM_PROMPT,
  SPARK_SESSION_WORKTREE_TOOL_DESCRIPTION,
  SUBAGENT_USAGE_HINT_SYSTEM_PROMPT,
  TEAM_DISPATCH_BATCH_TOOL_DESCRIPTION,
  TEAM_DISPATCH_TOOL_DESCRIPTION,
  WORKSPACE_TEMP_DIRS_SYSTEM_PROMPT,
  appendInterruptedTurnEventsForSession,
  buildAttachmentPromptLedger,
  buildCodexCliModelProviderConfig,
  buildMemberDispatchThreadContext,
  buildMemberUserMessage,
  buildOrchestrationModeSystemPrompt,
  buildRuntimeRulesPrompt,
  buildTeamRosterPrompt,
  buildUserMessageSnapshot,
  buildWorktreeSessionSystemPrompt,
  collectManagedRuleContents,
  computerVisionCandidateScore,
  deriveSessionTitle,
  deriveSubAppCreateSessionTitle,
  filterCliCompatibleMcpServers,
  formatPeerBroadcastDelta,
  formatReplyForHost,
  formatSelectedSkillPrompt,
  formatThreadMessageBrowse,
  formatThreadMessageFull,
  getAttachmentAdditionalDirectories,
  getAutomationMetadata,
  getCliSparkOverrideFromMetadata,
  getDebugModeFromMetadata,
  getFastModeFromMetadata,
  getLatestMatchingTurnPromptSnapshot,
  getLastCodexRuntimeContextSnapshot,
  getLastRealPromptTokens,
  getLatestTurnIdFromEvents,
  getLocalCliDefaultModel,
  getProviderModelIds,
  getRuntimePatch,
  getWorkspaceRootIssue,
  isCliSparkOverrideCompatible,
  isComputerVisionCandidate,
  isGoalControlCommand,
  isTitlePrefixOfMessage,
  joinPromptSections,
  makeRuntimeLoadStatus,
  mapSessionAttachmentsToDispatch,
  normalizeCliSparkOverride,
  normalizeReasoningEffort,
  normalizeTurnAttachments,
  parseWorktreePromptMeta,
  pickGoalDrainableRuntimeSelection,
  prepareTurnAttachments,
  getProviderUseSparkExecutor,
  assertModelNotScheduledBlocked,
  assertEngineProviderCompatible,
  readSessionTeamConfig,
  resolveOrchestrationSource,
  resolveAutoRouterWorkerBinding,
  resolveCodexMemberExecutionProfile,
  shouldDeriveSessionTitle,
  shouldDeriveSessionTitleOrRemote,
  stripRemoteCreatedTitle,
  withRemoteCreatedTitleSuffix,
  shouldExposeDispatchTools,
  supportsOpenAIFastMode,
  toLastRunOutcome,
  withAgentSnapshot,
  resolveLegacyRouterFallbackProviderRow,
} from './session/session-pure-utils.js'
import {
  isEngineProviderCompatible,
  resolveIncompatibleMemberInheritedProviderRow,
} from './session/member-provider-compat.js'
import type { SessionRuntimePatch, WorktreePromptMeta } from './session/session-pure-utils.js'
import {
  applySessionRuntimePatch,
  captureGoalDrainableRuntimeBaseline,
  captureTurnRuntimeSelectionSnapshot,
  type TurnRuntimeSelectionSnapshot,
} from './session/session-runtime-patch.js'
// 既有导出面保持不变（测试与同层模块直接 import 这些符号）。
export {
  MEMORY_BEHAVIOR_SYSTEM_PROMPT,
  buildMemberDispatchThreadContext,
  buildMemberUserMessage,
  buildTeamRosterPrompt,
  deriveSubAppCreateSessionTitle,
  formatPeerBroadcastDelta,
  formatReplyForHost,
  formatThreadMessageBrowse,
  formatThreadMessageFull,
  mapSessionAttachmentsToDispatch,
  resolveAutoRouterWorkerBinding,
  resolveCodexMemberExecutionProfile,
  resolveOrchestrationSource,
  shouldExposeDispatchTools,
}
export type { TeamRosterPromptOptions } from './session/session-pure-utils.js'

import {
  createUserCancelledTurnEvent,
  createInterruptedTurnEvents,
  shouldRunTurnPostProcessing,
  collectCompleteAssistantTurnText,
  makeEventBase,
} from './session-event-helpers.js'
export {
  createUserCancelledTurnEvent,
  createInterruptedTurnEvents,
  shouldRunTurnPostProcessing,
  collectCompleteAssistantTurnText,
}

import {
  computeHistoryEntryTokenBudget,
  computeHistoryTokenBudget,
} from './session-history-helpers.js'
export { buildConversationHistoryPromptFromEvents } from './session-history-helpers.js'

import {
  PLATFORM_TOOL_NAMES,
  PLATFORM_MANAGEMENT_SYSTEM_PROMPT,
  DEBUG_TOOL_NAMES,
  DEBUG_MODE_SYSTEM_PROMPT,
  SEARCH_TOOL_NAMES,
  SUB_APP_TOOL_NAMES,
  PRESENT_FILES_TOOL_NAMES,
  PRESENT_FILES_SYSTEM_PROMPT,
  QUICK_REPLIES_TOOL_NAMES,
  QUICK_REPLIES_SYSTEM_PROMPT,
  IMAGE_GENERATION_GUIDE_PROMPT,
  RENDER_HTML_TOOL_NAMES,
  RENDER_HTML_SYSTEM_PROMPT,
  RENDER_DIAGRAM_TOOL_NAMES,
  RENDER_DIAGRAM_SYSTEM_PROMPT,
  TOOL_RESULT_SYSTEM_PROMPT,
  TOOL_RESULT_TOOL_NAMES,
  SESSION_HISTORY_SYSTEM_PROMPT,
  WEB_SEARCH_SYSTEM_PROMPT,
  SPARK_WEB_TOOL_SYSTEM_PROMPT,
  VALIDATION_SUGGESTION_TOOL_NAMES,
  VALIDATION_SUGGESTION_TOOL_DESCRIPTION,
  NOTIFY_USER_TOOL_NAMES,
  VOICE_CONTROL_TOOL_NAMES,
  VOICE_CONTROL_SYSTEM_PROMPT,
  extractPresentedFiles,
  extractReportedFileChanges,
  workspaceRelativeChangeKey,
  mergeUniqueStrings,
  resolveMcpNodeRuntimeExecutable,
  resolvePresentFilesMcpServer,
  resolveQuickRepliesMcpServer,
  resolveSparkSessionMcpServerPath,
  resolveToolResultProxyMcpServerPath,
  resolveToolResultReaderMcpServer,
  tryResolveMcpNodeRuntimeExecutable,
} from './session-mcp-tooling-helpers.js'
import { governMcpServers } from './tool-result-mcp-governance.js'
import { governAgentToolResultEvent } from '../tools/tool-result-artifact-store.mjs'

import {
  buildManagedAgentSystemPrompt,
  extractWorkflowApprovalCommentImpl,
  extractWorkflowApprovalTextImpl,
  findWorkflowApprovalAnswerImpl,
  isWorkflowApprovalCancelledImpl,
  isWorkflowApprovalApprovedImpl,
  hasWorkflowExecutableNodes,
  resolveWorkflowArtifactExportPath,
  shouldRunWorkflowAtomicNodeAsAgent,
  workflowAtomicMemberId,
  // 内部使用
  createWorkflowSubagentMember,
  applyWorkflowNodeOverrides,
  createWorkflowAtomicMember,
  getDefaultWorkflowAtomicContent,
  memberDisallowedToolsFromConfig,
  shouldAttachWorkflowSessionMcp,
  buildWorkflowToolInvocationInstruction,
  formatWorkflowMcpToolResult,
  formatWorkflowPlatformToolResult,
} from './session-workflow-helpers.js'
import {
  agentMcpSelectionSignature,
  shouldMountBuiltinMcp,
  splitAgentMcpSelection,
} from './agent-mcp-policy.js'
import {
  EMPTY_SOURCE_SET,
  extractDisabledBuiltinNames,
  isPromptSourceDisabled,
  promptFilterMcpSignature,
} from './prompt-injection-filter.js'
import { buildNativeSkillsFilter, buildSkillFaceSignature } from './native-skill-filter.js'
import { MediaPresentationCollector } from './media/media-presentation-collector.js'
export {
  buildWorkflowAtomicInstruction,
  extractWorkflowApprovalCommentImpl,
  isWorkflowApprovalCancelledImpl,
  isWorkflowApprovalApprovedImpl,
  hasWorkflowExecutableNodes,
  resolveWorkflowArtifactExportPath,
  shouldRunWorkflowAtomicNodeAsAgent,
  validateWorkflowInputStructuredContent,
  validateWorkflowRouteDecisionContent,
  workflowAtomicMemberId,
} from './session-workflow-helpers.js'
import {
  AGENT_MESSAGE_DELIVERY_MODES,
  qualifyTeamToolName,
  SPARK_TEAM_MCP_SERVER_NAME,
  type AgentMessageDeliveryMode,
  type TeamToolName,
} from './team-tool-names.js'
import { buildGoalContractDraftPrompt, parseGoalContractBlock } from './goal-contract.js'
import { loadSdkMcpFactory } from '../sdk/index.js'
import { z } from 'zod'
import {
  buildNotifyMcpServer,
  type RemotePushProvider,
} from './session/inprocess-servers/notify-server.js'
import { TodoStore } from '../core/todo-store.js'
import type { CheckpointRestoreResult, CheckpointSnapshot, CommandListItem } from '../core/index.js'
import { McpService } from './mcp-server.service.js'
import type { McpOAuthTokenProvider } from './mcp-server.service.js'
import type { McpChangeEvent } from './mcp-server.service.js'
import { PlatformBridgeService, type PlatformBridgeDeps } from './platform-bridge.service.js'
import { buildCapabilityCatalogPrompt, type CapabilityId } from './capability-disclosure.js'
import type {
  VoiceControlExecutor,
  VoiceControlResult,
  VoiceControlTarget,
} from './voice-control-agent-tools.js'
import { getDebugLogServer } from './debug-log-server.service.js'
import {
  BROWSER_AUTOMATION_SYSTEM_PROMPT,
  BROWSER_TOOL_NAMES,
} from './browser-automation-prompt.js'
import { buildComputerUsePlaybookPrompt } from '../computer-use/computer-use-system-prompt.js'
import {
  RuntimeCompositionService,
  type RuntimeSkillConfig,
} from './runtime-composition.service.js'
import { ProjectContextService, type ProjectContextOptions } from './project-context.service.js'
import { ValidationSuggestionService } from './validation-suggestion.service.js'
import { SessionQuestionGate } from './session-question-gate.js'
import type { HookLifecycleBridge } from './hooks/hook-lifecycle-bridge.js'
import {
  getWorkflowNodesDeep,
  getWorkflowNodeWorkerId,
  normalizeWorkflowGraph,
  type NormalizedWorkflowGraph,
  type WorkflowDispatchAttachment,
} from './workflow-executor.js'
import { SkillLoader } from '../skills/skill-loader.js'
import type {
  SDKApprovalResult,
  SDKExecutorConfig,
  SDKInvocationSnapshot,
  SDKMcpServerConfig,
  SDKPermissionRequestContext,
  SDKQuestionRequestContext,
} from '../sdk/index.js'
import { providerModelSupportsCodexVision } from '../sdk/codex-model-catalog.js'
import { CodexRuntimeMcpResourceCoordinator } from './session/codex-runtime-mcp-resources.js'
import { buildSparkEngineMcpRuntime } from './session/spark-engine-runtime.js'
import type { ActiveExecution } from '../sdk/index.js'
import { getResumeCircuitBreaker } from '../sdk/index.js'
import { isPermissionModeAware } from '../sdk/index.js'
import type { CanvasToolSchema } from './canvas-mcp-server.js'
import type { WorkflowToolSchema } from './workflow-mcp-server.js'
import type { SparkReasoningEffort } from '../sdk/reasoning-effort.js'
import {
  buildConversationHistory,
  buildMemoryExtractionRecentContext,
  MEMORY_EXTRACTION_CONTEXT_MAX_TOKENS_EXPANDED,
  shouldExpandMemoryExtractionContext,
} from './conversation-summarizer.js'
import { SessionContinuityCoordinator } from './session-continuity-coordinator.js'
import { ExecutionSupervisor, type TurnRecoveryDelegate } from './execution-continuity/index.js'
import type { ExecutionRunRecord, RecoveryPlanV1 } from '@spark/protocol'
import { generateSessionTitle } from './session-title-generator.js'
import { MemoryRepository } from '@spark/storage'
import { MemorySearchRepository, ModelProfileRepository } from '@spark/storage'
import { TurnPerfRepository } from '@spark/storage'
import { MemoryEntityRepository } from '@spark/storage'
import { MemoryCandidateRepository, MemoryRevisionRepository } from '@spark/storage'
import {
  WikiSpaceRepository,
  WikiPageRepository,
  WikiSearchRepository,
  WikiRevisionRepository,
} from '@spark/storage'
import type { WikiSpaceScopeFilter } from './wiki/wiki-space.service.js'
import {
  createWikiServiceStack,
  resolveWikiBudgetFromSettings,
  type WikiServiceStack,
} from './wiki/wiki-service-stack.js'
import { WikiMilestoneTrigger, createWikiMilestoneRuntime } from './wiki/wiki-milestone-trigger.js'
import { chargeTurnWikiTokens, resetTurnWikiBudget } from './wiki/wiki-context-budget.js'
import {
  repoOwnershipFromSourceType,
  WIKI_REPO_SOURCE_TYPE,
  type WikiRepoPageOwnership,
  type WikiRepoScanResult,
  type WikiRepoDriftStatus,
} from './wiki/wiki-repo-scan.service.js'
import {
  WIKI_ADMIN_TOOL_NAME,
  WIKI_DEFERRED_TOOL_NAMES,
  WIKI_L0_PROMPT,
  WIKI_READ_TOOL_NAMES,
  WIKI_TOOL_DEFINITIONS,
  resolveWikiMountPlan,
} from '../tools/wiki-tool-contract.js'
import { MemoryWriterService } from './memory/memory-writer.service.js'
import { MemoryReaderService } from './memory/memory-reader.service.js'
import { MemoryStoreService } from './memory/memory-store.service.js'
import { ModelService } from './model.service.js'
import { AutoRouterService, type AutoRouterRouteResult } from './auto-router.service.js'
import { createSparkDangerClassifierFromComplete } from './spark-danger-classifier.service.js'
import { EmbeddingService } from './memory/embedding.service.js'
import { MemorySearchService } from './memory/memory-search.service.js'
import { MemoryEvolutionService } from './memory/memory-evolution.service.js'
import { MemoryConsolidationService } from './memory/memory-consolidation.service.js'
import {
  MEDIA_GENERATION_GUIDE_PROMPT,
  SPARK_MEDIA_TOOL_NAMES,
} from './media/media-mcp-contract.js'
import {
  AgentEventPersistenceError,
  SessionEventSequencer,
  persistAndPublishAgentEvent,
  persistAndPublishAgentEvents,
} from './session-event-sequencer.js'
import {
  createLogger,
  estimateTokensBounded,
  estimateTokensExact,
  resolveModelContextWindowForProvider,
  resolveSoftContextLimitForWindow,
} from '@spark/shared'

export { buildMediaGenerationSystemPrompt } from './media/media-mcp-contract.js'

const log = createLogger('session.service')

/** wiki bridge 检索结果项（L2，与 spark-wiki-mcp-server.mjs 的 summarize 消费结构一致） */
export interface WikiBridgeSearchItem {
  id: string
  title: string
  kind: string
  summary: string
  tags: string[]
  tokens: number
}

/** wiki bridge 正文读取结果（L3 分页；error 非空 = 读取失败，不含正文片段） */
export interface WikiBridgeReadResult {
  id?: string
  title?: string
  version?: number
  /** Repo Wiki 页面所有权（仅 repo 页有值；generated 态改动会被重建覆写） */
  repoOwnership?: WikiRepoPageOwnership
  /**
   * Repo Wiki 页面命中的 AI 导读段（仅首页读取附带；rev 与空间当前 rev 一致、
   * 生成态、且段体量在预算闸门内才出现——与渲染端 WikiRepoEnrich 的过滤语义镜像）
   */
  repoEnrich?: { section: string; repoRev: string }
  body?: string
  truncated?: boolean
  nextOffset?: number | null
  tokens?: number
  error?: string
}

/** wiki bridge 目录树结果项（L1：id + title + kind + hasChildren，无摘要无正文） */
export interface WikiBridgeListItem {
  id: string
  title: string
  kind: string
  hasChildren: boolean
  tokens: number
  /** Repo Wiki 页面所有权（仅 repo 页有值；导航层即知哪些页会被重建覆写） */
  repoOwnership?: WikiRepoPageOwnership
}

/** wiki bridge 反向链接结果项（L4） */
export interface WikiBridgeBacklinkItem {
  id: string
  title: string
  kind: string
  linkType: 'wiki' | 'reference'
  tokens: number
}

/** wiki bridge 写入回执（不含正文；error 非空 = 结构化失败原因） */
export interface WikiBridgeWriteReceipt {
  ok: boolean
  id?: string
  title?: string
  version?: number
  indexReady?: boolean
  error?: string
  /** CAS 失配时的当前实际版本（供 Agent 直接以它为 expected_version 重试，不必重读全文） */
  currentVersion?: number
}

/**
 * wiki bridge 所有权设置回执（wiki_set_ownership 专用）。
 * version = 接管后的当前版本（pageRepo.update 对元数据 patch 也推版本）——
 * Agent 应以它为 expected_version 发起后续更新，不必再读一遍全文。
 */
export interface WikiBridgeOwnershipReceipt {
  ok: boolean
  id?: string
  title?: string
  version?: number
  ownership?: WikiRepoPageOwnership
  /** 语义提示（成功时也会带，如回归生成态的覆写警告） */
  note?: string
  error?: string
}

/**
 * wiki bridge repo 扫描回执（wiki_repo_scan 专用）。
 * 失败时计数全 0 + error 载明原因（越权 / 非 repo 空间 / 路径缺失等）；
 * 扫描后自动增强是 fire-and-forget，回执不等待增强结果。
 */
export interface WikiBridgeRepoScanReceipt {
  ok: boolean
  spaceId?: string
  /** 本次扫描记录的代码版本（git 不可用时为 null） */
  repoRev?: string | null
  pagesCreated: number
  pagesUpdated: number
  pagesSkipped: number
  /** 归档的陈旧生成页数（源文件已从仓库消失；接管/忽略页不受影响） */
  archivedStale: number
  filesScanned: number
  truncated: boolean
  error?: string
}

/**
 * wiki bridge repo 漂移状态回执（wiki_repo_status 专用）。
 * status 缺省 = 空间不存在（「查了，没有」不是失败，ok 仍为 true）；
 * 非 repo 空间由 status 原文透出（repoPath=null），渲染层区分文案。
 */
export interface WikiBridgeRepoStatusReceipt {
  ok: boolean
  status?: WikiRepoDriftStatus
  error?: string
}

/**
 * 读取路径附带 AI 导读的体量闸门（token）。校验侧约束段 ≤1500 字符，而导读是
 * 中文主导段——o200k 对纯中文约 1 token/字符（实测），合法段的实际上界约
 * 1500 token；闸门取 1600 留余量，只拦异常肥段（DB 篡改/程序错误的产物），
 * 正常段永不误拦。超限直接不附，而不是把导读截得残缺（截断的导读比没有更误导）。
 */
const WIKI_READ_ENRICH_MAX_TOKENS = 1600

/** repo 页所有权 → read 头行标记（与 spark-wiki-mcp-server.mjs 的渲染同义）。 */
function repoOwnershipNote(ownership: WikiRepoPageOwnership | undefined): string {
  switch (ownership) {
    case 'generated':
      return '，repo生成页·重建会覆写'
    case 'manual':
      return '，repo页·人工接管'
    case 'ignored':
      return '，repo页·已忽略'
    default:
      return ''
  }
}

/**
 * repo 页所有权 → 列表行紧凑标记（与 repoOwnershipNote 同词表、压缩形态；
 * 目录树每节点预算有限，标记必须比 read 头行短）。
 */
function repoOwnershipTag(ownership: WikiRepoPageOwnership | undefined): string {
  switch (ownership) {
    case 'generated':
      return ', repo生成'
    case 'manual':
      return ', repo人工'
    case 'ignored':
      return ', repo忽略'
    default:
      return ''
  }
}

export type SessionEventHandler = (event: AgentEvent) => void
export type SessionQueueChangedHandler = (snapshot: SessionGetQueueResponse) => void
export type SessionRenamedHandler = (sessionId: string, title: string) => void
/**
 * 平台配置变更处理器：当 agent/team/provider/mcp/skill/workflow 等资源
 * 通过 Platform Bridge（即 MCP 工具，如 agents_create）被增删改时触发，
 * 用于向渲染进程广播 stream:config:changed 事件，让所有 UI 订阅方刷新缓存。
 */
export type PlatformConfigChangedHandler = (
  scope:
    | 'provider'
    | 'agent'
    | 'team'
    | 'skill'
    | 'mcp'
    | 'workflow'
    | 'rule'
    | 'prompt'
    | 'scheduled-task'
    | 'sub-app'
    | 'session-dispatch',
  action: 'create' | 'update' | 'delete' | 'import',
  id?: string,
) => void
export type ApprovalHandler = (
  sessionId: string,
  toolName: string,
  toolInput: Record<string, unknown>,
  context: SDKPermissionRequestContext,
) => Promise<boolean | SDKApprovalResult>
/** session 被取消时调用：用于拒绝该 session 下所有挂起的 approval 请求，避免 agent 永久挂起 */
export type ApprovalCancelHandler = (sessionId: string) => void
/** Hook 触发处理器：在关键节点触发提示音/通知等 */
export type HookTriggerHandler = (
  sessionId: string,
  node: HookNode,
  context?: { title?: string; body?: string },
) => void
/** Handler for AskUserQuestion tool - returns user's answers */
export type QuestionHandler = (
  sessionId: string,
  questions: UserQuestionPrompt[],
  context: SDKQuestionRequestContext,
) => Promise<Record<string, unknown>>
// AgentAdapterKind 类型定义迁出至 ./session-resume.ts（D-13 拆分）
// ActiveExecution 类型定义迁出至 ../sdk/engine-executor.ts（P1-W1 引擎接口化）
// createCodexExecutorForConfig 迁出至 ./session/engine-registry.ts（P1-W1-D5 引擎注册表）

/** Chat-only Codex consumers use direct HTTP and cannot consume local MCP bridges. */
export function isOpenAiOnlyCodexConsumer(args: {
  isCodex: boolean
  isLocalCli: boolean
  providerType: string
  codexApiKind?: 'chat' | 'responses' | undefined
}): boolean {
  return args.isCodex && !args.isLocalCli && args.codexApiKind === 'chat'
}

interface FirstTurnTitleContext {
  providerType: string
  apiKey: string
  apiEndpoint?: string
  /** 渠道声明的 apiEndpoint 是完整请求地址：标题精炼原样请求，不做自动拼裁。 */
  apiEndpointFullUrl?: boolean
  model: string
  userMessage: string
}
/** 首轮标题精炼失败后的补偿重试：后续 turn 完成时最多再尝试的次数。 */
const TITLE_REFINEMENT_MAX_RETRIES = 2
interface PendingTitleRefinement {
  ctx: FirstTurnTitleContext & { assistantMessage: string }
  retries: number
}
interface TryStartSDKTurnOptions extends UserMessagePresentation {
  firstTurnTitleContext?: FirstTurnTitleContext
  /**
   * 团队模式 @ 路由：当前 turn 实际由该 Member 直接响应。
   * 设置后：
   *  - 流式 assistant_message 会重写为 team_member_message（驱动 TeamMemberBubble）
   *  - emit user_message 时附带 mentionAgentId 字段
   */
  mentionAgentId?: string
  /** Memory System：当前 workspace id（用于 project scope 记忆写入） */
  primaryWorkspaceId?: string
  /** Memory System：当前 agent id（用于 agent scope 记忆写入） */
  agentId?: string
  /** Memory System：当前 workspace 根路径（project scope 记忆文件存放） */
  workspaceRootPath?: string
  /** 当前 turn 附带的只读会话参考，沿执行链传给 user_message 事件。 */
  sessionReferences?: SessionReferenceInput[]
  /** 当前 Host turn 的 prompt / MCP / cache / TTFT 增量观测器。 */
  runtimeMetrics?: TurnRuntimeMetricsTracker
  /** SessionService already persisted this turn's user_message before engine preparation. */
  userMessageAlreadyPersisted?: boolean
}
type PendingTurn = UserMessagePresentation & {
  turnId: string
  message: string
  enqueuedAt: string
  attachments?: SessionAttachment[]
  sessionReferences?: SessionReferenceInput[]
  runtimePatch?: SessionRuntimePatch
  skillId?: string
  skillParams?: Record<string, unknown>
  /** 团队模式：用户通过 @ 指定的直接处理 Agent ID（mention routing） */
  mentionAgentId?: string
  /** 内部续跑标记：只用于用户新消息/停止时从队列移除，不改变隐藏消息展示策略。 */
  isTeamDispatchAutoContinuation?: boolean
  /**
   * 排队中的 `/xxx` 命令请求：会话有活跃执行时命令不再绕过队列直接注入事件
   * （会打断 UI 运行态、插序事件流，/clear、/checkpoint restore 更会改写运行中
   * 会话的历史）。出队时走命令执行路径（executeQueuedCommandTurn）而非 startTurn。
   */
  isCommandTurn?: boolean
}

type SendTurnParams = UserMessagePresentation & {
  sessionId: string
  message: string
  providerProfileId?: string
  modelId?: string | null
  agentId?: string
  skillIds?: string[]
  agentAdapter?: AgentAdapterKind
  permissionMode?: SessionPermissionMode
  chatMode?: SessionChatMode
  reasoningEffort?: SparkReasoningEffort
  fastMode?: boolean
  cliSparkOverride?: CliSparkOverride | null
  skillId?: string
  skillParams?: Record<string, unknown>
  attachments?: SessionAttachment[]
  sessionReferences?: SessionReferenceInput[]
  teamConfig?: TeamModeConfig
  mentionAgentId?: string
  interruptActive?: boolean
  /** 错误暂停条重试：恢复暂停并让本 turn 排到剩余队列最前。 */
  resumePausedQueue?: boolean
  /** 仅供同进程诊断调用；不会进入持久化 turn 队列。 */
  invocationObserver?: (snapshot: SDKInvocationSnapshot) => void
}

const RECOVERY_SESSION_LIMIT = 10_000
/**
 * 同时运行的会话执行器数量默认上限。
 *
 * 每个执行器 = 一个 Claude SDK query 或 Codex CLI 子进程，吃内存和文件句柄。
 * 6 覆盖「主任务 + 几个并行子任务/团队协作」的常见场景，对开发机不构成压力。
 */
const DEFAULT_MAX_CONCURRENT_SESSIONS = 6
// HISTORY_CONTEXT_* 常量与对话历史相关纯函数已迁出至 ./session-history-helpers.ts（D-13）。
const TERMINAL_AGENT_STATUSES = new Set<string>(['idle', 'completed', 'cancelled', 'error'])

/**
 * Executor 事件只能写回当前仍由 session 持有的 turn。
 *
 * cancel() 通常只是向 SDK/子进程发出中断信号，旧 executor 仍可能把已经缓冲的
 * 事件回调出来。用 activeLoops 做所有权校验，再叠加已取消 turn 集合，避免旧 turn
 * 在 cancelled 之后把会话状态重新写回 running。
 */
export function shouldAcceptSessionExecutorEvent(params: {
  activeLoops: ReadonlyMap<string, unknown>
  cancelledTurnIds: ReadonlySet<string>
  sessionId: string
  turnId: string
  executor: unknown
}): boolean {
  if (params.cancelledTurnIds.has(params.turnId)) return false
  return params.activeLoops.get(params.sessionId) === params.executor
}
// ENABLE_CLAUDE_SDK_RESUME 从 ./session-resume.ts 导入（D-13 拆分）。
const UNATTENDED_AUTOMATION_SYSTEM_PROMPT = [
  '[Automation Execution]',
  'This turn is running as an unattended scheduled automation.',
  'Do not ask the user questions and do not call AskUserQuestion or request_user_input.',
  'Do not pause for approval or other interaction. If required context is missing, make the best reasonable assumption; if that would be unsafe, stop and return a concise blocker report instead of waiting.',
].join('\n')

// getSessionUsageFromPersistence / SessionUsageTotals 迁出至 ./session/session-commands.ts（P1-W3-S2）

function parseGoalStatusBlock(content: string): {
  status: 'continue' | 'completed' | 'blocked' | 'failed'
  phase: 'review' | 'act' | 'validate'
  summary: string
  evidence?: string[]
  nextStep?: string
} | null {
  const match = /```spark-goal-status\s*([\s\S]*?)```/i.exec(content)
  if (match == null) return null
  const fields = new Map<string, string>()
  for (const line of match[1]!.split(/\r?\n/)) {
    const idx = line.indexOf(':')
    if (idx <= 0) continue
    fields.set(line.slice(0, idx).trim().toLowerCase(), line.slice(idx + 1).trim())
  }
  const status = fields.get('status')
  const phase = fields.get('phase')
  if (
    status !== 'continue' &&
    status !== 'completed' &&
    status !== 'blocked' &&
    status !== 'failed'
  )
    return null
  const normalizedPhase =
    phase === 'review' || phase === 'act' || phase === 'validate' ? phase : 'validate'
  const evidenceText = fields.get('evidence') ?? ''
  const evidence = evidenceText
    ? evidenceText
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean)
    : undefined
  const nextStep = fields.get('next_step') || fields.get('nextstep') || undefined
  return {
    status,
    phase: normalizedPhase,
    summary: fields.get('summary') || `Goal ${status}`,
    ...(evidence != null && evidence.length > 0 ? { evidence } : {}),
    ...(nextStep ? { nextStep } : {}),
  }
}

function toProtocolGoal(goal: StoredSessionGoal | null): SessionGoalResponse['goal'] {
  if (goal == null) return null
  return { ...goal, sessionId: goal.sessionId as SessionId } as SessionGoalResponse['goal']
}

/**
 * 单条排队用户消息注入迭代 prompt 的长度上限与一次迭代最多注入的条数。
 * 防止超长排队内容把迭代 prompt 撑爆（上下文预算保护），超出部分留待下一轮。
 */
const GOAL_SUPPLEMENTARY_MESSAGE_MAX_CHARS = 2000
const GOAL_SUPPLEMENTARY_MESSAGE_MAX_COUNT = 8

function truncateGoalSupplementaryMessage(message: string): string {
  const trimmed = message.trim()
  if (trimmed.length <= GOAL_SUPPLEMENTARY_MESSAGE_MAX_CHARS) return trimmed
  return `${trimmed.slice(0, GOAL_SUPPLEMENTARY_MESSAGE_MAX_CHARS)}…[truncated]`
}

/**
 * 进度条目是否落在当前预算周期内（cycleStartMs <= 0 表示没有周期语义，全部计入）。
 * createdAt 不可解析时按「在周期内」处理，让轮次/熔断在脏数据下依然从严生效。
 */
function isGoalProgressEntryInBudgetCycle(entry: GoalProgressEntry, cycleStartMs: number): boolean {
  if (cycleStartMs <= 0) return true
  const ts = Date.parse(entry.createdAt)
  return !Number.isFinite(ts) || ts >= cycleStartMs
}

function buildGoalIterationPrompt(
  goal: StoredSessionGoal,
  supplementaryUserMessages: string[] = [],
  cycleStartMs = 0,
): string {
  const progress =
    goal.progressLog
      .slice(-8)
      .map((entry) => {
        const evidence =
          entry.evidence != null && entry.evidence.length > 0
            ? ` (evidence: ${entry.evidence.join('; ')})`
            : ''
        return `- #${entry.iteration} [${entry.phase}/${entry.status}] ${entry.summary}${evidence}${entry.nextStep ? ` Next: ${entry.nextStep}` : ''}`
      })
      .join('\n') || '- No prior progress.'
  const criteria =
    goal.successCriteria.length > 0
      ? goal.successCriteria.map((item) => `- ${item}`).join('\n')
      : '- Derive concrete, verifiable completion criteria from the objective and state them before acting.'
  const constraints =
    goal.constraints.length > 0
      ? goal.constraints.map((item) => `- ${item}`).join('\n')
      : '- Preserve existing behavior unless the goal explicitly requires a change.'
  const commands = goal.validation.commands?.length
    ? goal.validation.commands.map((item) => `- ${item}`).join('\n')
    : '- Choose the narrowest safe validation command(s) available; if none can run, explain why.'
  // 未设置 maxIterations 时不再展示轮次上限：目标自决跑到完成，仅按轮次序号汇报进度。
  // 轮次按「当前预算周期」汇报：resume 会开启新周期，若仍用累计值就会出现
  // "iteration 3 of 2" 这种自相矛盾的预算暗示，反而催模型提前收口。
  const overallIteration = goal.progressLog.length + 1
  const cycleIteration =
    goal.progressLog.filter((entry) => isGoalProgressEntryInBudgetCycle(entry, cycleStartMs))
      .length + 1
  const crossedBudgetCycles = cycleIteration < overallIteration
  const cycleNote = crossedBudgetCycles
    ? `, ${overallIteration} iterations overall across budget cycles`
    : ''
  const iterationHeader =
    goal.budget.maxIterations != null
      ? `Recent progress (iteration ${cycleIteration} of ${goal.budget.maxIterations}${cycleNote}):`
      : `Recent progress (iteration ${cycleIteration}${cycleNote}):`
  const lastError =
    goal.lastError != null && goal.lastError.length > 0
      ? ['', `Last recorded error (already accounted for, do not repeat it):\n${goal.lastError}`]
      : []
  // goal 运行期间用户插话不再无限排队：排队消息作为「补充指令」注入本轮迭代。
  // 语义上它们是对目标的补充/修正/追问，不重置 objective，冲突时以更新的消息为准。
  const supplementary =
    supplementaryUserMessages.length > 0
      ? [
          '',
          'User supplementary instructions received since the last iteration (newest last; treat as updates to the objective, not a reset):',
          ...supplementaryUserMessages.map((message) => `- ${message}`),
        ]
      : []
  return [
    'You are executing a managed persistent Goal. Work in a bounded Review → Act → Validate loop for this iteration only.',
    '',
    `Objective:\n${goal.objective}`,
    '',
    `Definition of done / success criteria:\n${criteria}`,
    '',
    `Constraints / non-goals:\n${constraints}`,
    '',
    `Validation plan:\n${commands}`,
    '',
    `${iterationHeader}\n${progress}`,
    ...lastError,
    ...supplementary,
    '',
    'This iteration requirements:',
    '1. Review current state and identify the smallest useful next step.',
    '2. Act only on that step.',
    '3. Validate with the listed commands/checklist when possible.',
    '4. Stop if the definition of done is satisfied.',
    '',
    'Finish your answer with this exact machine-readable block:',
    '```spark-goal-status',
    'status: continue|completed|blocked|failed',
    'phase: review|act|validate',
    'summary: <one sentence>',
    'evidence: <comma separated evidence>',
    'next_step: <next step or empty>',
    '```',
  ].join('\n')
}

/**
 * Canvas Agent 桥：由主进程注入。SessionService 在 sendTurn 时调用
 * `canvasMcpProvider(sessionId)` 拿到 in-process MCP server 配置；若 session
 * 没有 attach 到画布弹窗则返回 null，工具集不挂载。
 */
/** 画布/工作流派发桥的会话上下文（M4：in-process 工具结果治理接线）。 */
export interface BridgeWorkspaceContext {
  /** 会话工作区根（artifact 归档落点）；不可用时省略（桥侧跳过治理）。 */
  workspaceRootPath?: string | null
  /** in-process 工具结果 envelope 化阈值（getInProcessToolResultGovernance）。 */
  toolResultMaxChars?: number
}

export type CanvasMcpProvider = (
  sessionId: string,
  context?: BridgeWorkspaceContext,
) => Promise<{
  server?: import('../sdk/types.js').SDKMcpServerConfig | undefined
  allowedTools: string[]
  toolSchemas?: ReadonlyArray<CanvasToolSchema> | undefined
  callTool?: ((sessionId: string, toolName: string, args: unknown) => Promise<unknown>) | undefined
} | null>

/**
 * Workflow Agent 桥：由主进程注入。SessionService 在 sendTurn 时调用
 * `workflowMcpProvider(sessionId)` 拿到 in-process MCP server 配置；若 session
 * 没有 attach 到工作流编辑器 Agent 面板则返回 null，工具集不挂载。
 * 与 CanvasMcpProvider 同构（E2-1 对称复刻）；工具作用于“编辑器当前打开的图”，
 * 由渲染端工具 handler 执行时实时读取。
 */
export type WorkflowMcpProvider = (
  sessionId: string,
  context?: BridgeWorkspaceContext,
) => Promise<{
  server?: import('../sdk/types.js').SDKMcpServerConfig | undefined
  allowedTools: string[]
  toolSchemas?: ReadonlyArray<WorkflowToolSchema> | undefined
  callTool?: ((sessionId: string, toolName: string, args: unknown) => Promise<unknown>) | undefined
} | null>

export type { VoiceControlExecutor, VoiceControlResult, VoiceControlTarget }

/** Desktop main-process provider for the visible in-app browser MCP bridge. */
export type BrowserAutomationMcpProvider = (
  sessionId: string,
  workspaceRootPath: string,
) => Promise<import('../sdk/types.js').SDKMcpServerConfig | null>

/** Desktop main-process provider for governed Computer Use tools. */
export interface ComputerUseMcpProvider {
  (
    sessionId: string,
    workspaceRootPath: string,
    context: {
      turnId: string
      providerProfileId: string
      modelId: string
      permissionMode: SessionPermissionMode
    },
  ): Promise<{
    server: import('../sdk/types.js').SDKMcpServerConfig
    allowedTools: string[]
    systemPrompt: string
  } | null>
  /**
   * 轻量清理：仅撤销本 turn 的 MCP HTTP grant 与快照会话，**不取消**正在运行的
   * Computer Use 桌面任务。在每个 agent turn 结束时调用——任务生命周期完全交由
   * agent 自行管理（主动 stop 或用户 ESC 兜底），不再因 turn 边界被粗暴取消。
   */
  revokeSession?(sessionId: string): void
  /**
   * 真正停止该 agent 会话拥有的 Computer Use 桌面任务（stopOwnedSessions）。
   * 仅在会话被彻底销毁（clearSessionMemory）或用户显式 cancelTurn 时调用。
   */
  stopOwnedSessions?(sessionId: string): void
}

export class SessionService {
  /**
   * Turn 所有权状态的唯一管理者（W2-D1 收编）：activeLoops / runningTurnIds /
   * startingSessions / startingTurnIds / cancelledTurnIds / activeExecutionPromises
   * 六集合全部私有于 registry，本类经窄方法操作 —— 不变式见 turn-registry.ts。
   */
  private readonly turnRegistry = new TurnRegistry()
  readonly steering = new TurnSteering(this.turnRegistry)
  private disposing = false
  private disposePromise: Promise<void> | null = null
  private pendingTurns = new Map<string, PendingTurn[]>()
  /** 画布 Agent MCP server 提供器（由主进程注入） */
  private canvasMcpProvider: CanvasMcpProvider | null = null
  /** 主动推送 provider（desktop 注入；null = 非 desktop 环境，spark_notify 不挂载） */
  private remotePushProvider: RemotePushProvider | null = null
  /** 工作流 Agent MCP server 提供器（由主进程注入） */
  private workflowMcpProvider: WorkflowMcpProvider | null = null
  /** 语音会话应用控制执行器（desktop 注入；null = 未装配，voice.* 工具安全降级） */
  private voiceControlExecutor: VoiceControlExecutor | null = null
  /** 会话引擎级 worktree 状态变化回调（主进程注入，用于 UI 推流） */
  private sessionWorktreeChangedHandler?:
    | ((sessionId: string, worktree: SessionRuntimeWorktreeState | null) => void)
    | undefined
  /** wiki 里程碑触发器（惰性创建，fire-and-forget，绝不阻塞主链） */
  private wikiMilestoneTrigger: WikiMilestoneTrigger | undefined
  /** 候选产出通知回调（desktop 注入 → renderer toast；零产出不打扰） */
  private wikiCandidatesReadyHandler: ((sessionId: string, inserted: number) => void) | undefined
  /** 惰性创建的会话 worktree 状态服务（读写 metadata + git 校验） */
  private worktreeStateService: SessionWorktreeStateService | null = null
  /** checkpoint / 事件清理管理器（惰性创建，P1-W3-S3 迁出至 ./session/checkpoint.ts） */
  private checkpointManager: SessionCheckpointManager | null = null
  /** 会话 CRUD / 引用 / fork 控制器（惰性创建，P1-W3-S4 迁出至 ./session/session-crud.ts） */
  private crudController: SessionCrudController | null = null
  /** MCP 工具面装配器（惰性创建，P1-W3-S5 迁出至 ./session/session-mcp-tooling.ts） */
  private mcpTooling: SessionMcpTooling | null = null
  /** 应用内可见浏览器 MCP server 提供器（由桌面主进程注入） */
  private browserAutomationMcpProvider: BrowserAutomationMcpProvider | null = null
  /** 受治理的 Computer Use MCP server 提供器（由桌面主进程注入） */
  private computerUseMcpProvider: ComputerUseMcpProvider | null = null
  /**
   * SDK 原生托管技能插件目录（由主进程 AppSkillsManager 注入）。
   * 设置后，Claude SDK 会以本地插件方式加载其中所有已启用技能，启用原生渐进式披露。
   */
  private skillsPluginDir: string | null = null
  /**
   * 用户技能落盘目录（由主进程 AppSkillsManager.userDir 注入）。
   * 提供后，bridge（SkillRegistryService）安装的市场/GitHub 技能才会落盘真实磁盘，
   * 使其能被 agent 运行时加载、被 Claude 原生渐进式披露发现；未提供时回落虚拟 registry:// 路径。
   */
  private userSkillsDir: string | null = null
  /** 等待用户对计划进行审批的 session 集合：处于此状态时 startNextQueuedTurn 不自动起跑队列。 */
  private pendingPlanApprovals = new Set<string>()
  /**
   * 全局并发运行上限：同时执行的会话执行器（Claude SDK query / Codex CLI 子进程）数量。
   *
   * 每个执行器是一个 SDK query 或 CLI 子进程，吃内存 + 文件句柄。没有上限时用户连开十几个
   * 会话就能把机器打爆，且没有任何降级提示。超限的 turn 留在各 session 自己的队列里，
   * 等任意一个执行器结束（continueGoalOrQueue）时全局重新调度。
   *
   * 默认 6：覆盖「主任务 + 几个并行子任务/团队协作」的常见场景，对开发机不构成压力。
   * 可通过构造参数覆盖。
   */
  private readonly maxConcurrentSessions: number = DEFAULT_MAX_CONCURRENT_SESSIONS
  /** 结构化问答独立闸门：SDK 流提前结束时仍保持，直到用户回答或明确关闭。 */
  private readonly pendingUserQuestionGate = new SessionQuestionGate()
  /** turn error 后的 session 级队列暂停状态；会话状态负责重启恢复，本对象负责热路径。 */
  private queueErrorPauseGate?: QueueErrorPauseGate = new QueueErrorPauseGate()
  private readonly eventSequencer = new SessionEventSequencer()
  /**
   * 当前 turn 该会话实际生效的对话模型 — 含 @mention agent 切换。
   * runFirstTurn 每解析一次 effective provider/model 就覆写一次，供
   * maybeWriteMemoryFromTurn 走 ModelService.complete() 的 settings 回退
   * 钩子读取。team 主持 agent 直接用 session 默认模型。
   */
  private readonly activeChatModelBySession = new Map<
    string,
    { providerId: string; model: string }
  >()
  /**
   * 首轮 LLM 标题精炼失败（思考模型 token 耗尽、网络抖动等）后保留的重试上下文。
   * 后续 turn 完成时若标题仍是临时形态（首条消息截断/默认名）自动重试，
   * 成功、用户手动改名、达到重试上限或会话删除时清除。
   */
  private readonly pendingTitleRefinements = new Map<string, PendingTitleRefinement>()
  /**
   * AutoRouter 轮次监督器：路由成功后登记轮次上下文；终态失败时冻结执行器并
   * 判定一次性故障切换（重派发）。纯状态管理，事件发出与新轮次派发在本类挂点完成。
   */
  private readonly autoRouterSupervisor = new AutoRouterTurnSupervisor()
  /** 引擎注册表（P1-W1-D5）：kind → 执行器构造 + 能力声明；第三引擎接入只需 register。 */
  private readonly engineRegistry = createDefaultEngineRegistry()
  private readonly usageLedger: SessionUsageLedger
  /** 工具执行审计记录器（设计 §5 采集层）：事件漏斗 + 目录包装 + MCP 直调三采集点。 */
  private readonly toolAuditRecorder: ToolAuditRecorder
  private iterationOverrides = new Map<string, number>() // sessionId → per-session max turn iterations override
  private readonly commandController: SessionCommandController
  private readonly resumeGate = new ResumeGateManager()
  private readonly mcpService: McpService
  private teamDispatchService: TeamDispatchService | null = null
  /** Host 已终止但成员仍在收尾时，延后到会话所有执行都退出后再落库的真实终态。 */
  private readonly deferredHostTerminalStatus = new Map<string, AgentStatusValue>()
  private readonly teamMcpToolNames = new WeakMap<object, ReadonlySet<string>>()
  private readonly codexRuntimeMcpResources = new CodexRuntimeMcpResourceCoordinator()
  /** sessionId → the host turn whose dispatch budget was exhausted. */
  private readonly teamDispatchBudgetExhaustedTurns = new Map<string, string>()
  /** Bounds one budget-exhaustion continuation chain without imposing a user-visible turn limit. */
  private readonly teamDispatchAutoContinuationTracker = new TeamDispatchAutoContinuationTracker()
  /** FR-0b 修复（审查 B-1）：turnId → 该 turn 创建的 codex HTTP 桥接 handle；turn 结束统一 close 防 leak。 */
  private readonly teamMcpHandlesByTurn = new Map<string, Set<TeamMcpBridgeHandle>>()
  private readonly pluginRuntimeMcpHandlesByTurn = new Map<string, Set<PluginRuntimeMcpHandle>>()
  /** sessionId:turnId → Host 与所有成员共享的文件变更路径键，避免同轮重复归因。 */
  private readonly fileChangeKeysByTurn = new Map<string, Set<string>>()
  private readonly platformBridge: PlatformBridgeService
  private subAppRuntimeBridge: PlatformBridgeDeps['subAppRuntime']
  private pluginManager: PluginManager | null = null
  private scheduledTaskService: ScheduledTaskService | null = null
  private customToolService: CustomToolService | null = null
  private customToolRuntimeUnsubscribe: (() => void) | null = null
  private readonly toolPackageService: ToolPackageService
  private toolPackageRuntimeUnsubscribe: (() => void) | null = null
  private pluginManagerInitialization: Promise<void> | null = null
  private pluginRuntimeBroker: RuntimeBroker | null = null
  private pluginRuntimeMcpBridge: PluginRuntimeMcpBridge | null = null
  /**
   * 跨 turn 复用的记忆检索栈（lazy 单例）。
   * 缓存 EmbeddingService 的 unavailableUntil 负缓存 + MemorySearchRepository 的
   * vecLoaded/vecLoadFailed 状态，避免每 turn 重建导致负缓存失效（embedding provider
   * 宕机时每轮注入首检索重走 15s HTTP 超时，直接加在用户感知首字延迟上）。
   */
  private memorySearchRepo?: MemorySearchRepository
  private memoryEmbeddingService?: EmbeddingService
  private readonly continuityCoordinator: SessionContinuityCoordinator
  /** 执行连续性编排（Phase 1）：Run 生命周期、租约、启动扫描与恢复调度。 */
  private readonly executionSupervisor: ExecutionSupervisor

  /**
   * Increments whenever any MCP server is created/updated/deleted/started/stopped/
   * changes its tool list. Snapshotted per session in `lastBuiltMcpFaces` at SDK
   * turn build time so that a change forces the next turn to start a fresh SDK
   * query (i.e. `continueSession: false`), bypassing the SDK's frozen tool list
   * snapshot.
   */
  private mcpVersion = 0
  /**
   * 每 SDK/Codex 会话最近一次构建时的 MCP 快照面（服务表版本 + 该会话 agent 的
   * MCP 选择签名，resume 快照保护，见计划 7.8）。必须按 sessionId 存储：
   * SessionService 是进程级单例，若挂在实例字段上，多个会话交替执行时会互相
   * 污染签名，导致每轮都误判「选择变化」强制重建、resume 连续性永久失效
   * （审查 H-1）。LRU 有界防长期泄漏；条目极小，会话终态由淘汰兜底。
   */
  private readonly lastBuiltMcpFaces = new Map<
    string,
    {
      mcpVersion: number
      agentMcpSignature: string
      skillFaceSignature: string
      promptFilterMcpSignature: string
    }
  >()

  /**
   * resume 快照保护（计划 7.8 + 审查 D-2）：MCP 服务表版本、该会话 agent 的 MCP
   * 选择签名或生效技能面签名相比上次构建发生变化时返回 true（调用方置
   * `continueSession: false` 强制重建会话）。技能面签名与 nativeSkills 名单同源
   * （effectiveSkillIds）——SDK resume 会话的工具面在 query 起点冻结，技能选择
   * 中途变化若不重建，会出现「目录可见却被 Skill 工具拒绝」的过滤面漂移。
   * 读取即刷新（LRU touch）。
   *
   * promptFilterMcpSignature（提示词注入过滤）：只含 mcp:* 键——MCP 键变化改变
   * 工具面必须重建；纯提示词条目变化每轮重组装 systemPrompt / codex 首轮用户
   * 消息，无需重建。缺省 ''（内存态 Map，无持久化迁移问题）。
   *
   * firstSeen 语义按调用方分野：host 首轮传 true 无害（本无可续会话，保守正确，
   * 默认值）；成员讨论续会话首见须传 'continue'——成员首轮依赖「continueSession:
   * true + stable id 由 SDK 容错新建」的既有语义，只有「已见过且面变化」才重建
   * （审查 D-3）。
   */
  private shouldRebuildSdkSession(
    sessionId: string,
    agentMcpSignature: string,
    skillFaceSignature: string,
    firstSeen: 'rebuild' | 'continue' = 'rebuild',
    promptFilterMcpSignature = '',
  ): boolean {
    const prev = this.lastBuiltMcpFaces.get(sessionId)
    const shouldRebuild =
      (prev == null && firstSeen === 'rebuild') ||
      (prev != null &&
        (prev.mcpVersion !== this.mcpVersion ||
          prev.agentMcpSignature !== agentMcpSignature ||
          prev.skillFaceSignature !== skillFaceSignature ||
          prev.promptFilterMcpSignature !== promptFilterMcpSignature))
    if (prev != null) this.lastBuiltMcpFaces.delete(sessionId)
    this.lastBuiltMcpFaces.set(sessionId, {
      mcpVersion: this.mcpVersion,
      agentMcpSignature,
      skillFaceSignature,
      promptFilterMcpSignature,
    })
    if (this.lastBuiltMcpFaces.size > 128) {
      const oldest = this.lastBuiltMcpFaces.keys().next().value
      if (oldest != null) this.lastBuiltMcpFaces.delete(oldest)
    }
    return shouldRebuild
  }

  private getTeamDispatchService(): TeamDispatchService {
    if (this.teamDispatchService == null) {
      this.teamDispatchService = new TeamDispatchService(
        new TeamDispatchRepository(this.db),
        undefined,
        new TeamDiscussionRepository(this.db),
        undefined,
        undefined,
        {
          governor: this.getDispatchGovernor(),
          // 执行连续性（Phase 3B §11.3）：派发边界在父 Run 上登记 durable
          // waiting 的 subagent step（重启后随 Run 可见；恢复语义由父 Run 规划决定）。
          executionContinuity: this.executionSupervisor.config.enabled
            ? {
                onDispatchOpened: (params) => {
                  this.executionSupervisor.onSubagentDispatchOpened(params)
                },
                onDispatchSettled: (dispatchId, outcome) => {
                  this.executionSupervisor.onSubagentDispatchSettled(dispatchId, outcome)
                },
              }
            : null,
        },
      )
    }
    return this.teamDispatchService
  }

  // ─── M0 并发治理接线（惰性 getter，对齐 getTeamDispatchService 先例） ─────────

  private dispatchGovernor: DispatchGovernor | null = null
  /** governor 尚未创建时暂存配置（桌面装配层启动灌注 / settings 热更新）。 */
  private dispatchGovernorSeedConfig: Partial<DispatchGovernanceConfig> | null = null
  // 缺省即默认钳制（方案 M0：波宽/扇出止血不依赖任何持久化配置；
  // 显式 setWorkflowExecutionGovernance(null) 仍是程序内逃生口）。
  private workflowExecutionGovernance: WorkflowExecutionGovernance | null =
    DEFAULT_WORKFLOW_EXECUTION_GOVERNANCE
  // M4 内存治理：state/executions 截断 + 快照节流 + 结果摘要阈值 + in-process
  // 工具结果 envelope 化。缺省即默认阈值（方案声明的显式行为变化，阈值可调大回退）；
  // 桌面装配层经 set* 灌入 settings category=performance 的热更新值。
  private workflowMemoryGovernance: WorkflowMemoryGovernance | null = null
  private inProcessToolResultGovernance: InProcessToolResultGovernanceConfig | null = null

  /**
   * 全局成员派发并发闸门（惰性单例）。宿主 inflight 只读联动
   * turnRegistry.inflightSessionCount()（不改 6 会话上限任何行为）。
   */
  private getDispatchGovernor(): DispatchGovernor {
    if (this.dispatchGovernor == null) {
      this.dispatchGovernor = new DispatchGovernor({
        getHostInflightCount: () => this.turnRegistry.inflightSessionCount(),
        ...(this.dispatchGovernorSeedConfig != null
          ? { config: this.dispatchGovernorSeedConfig }
          : {}),
      })
      this.dispatchGovernorSeedConfig = null
      // M2 联动补灌：监控先于闸门运行时，把当前压力级别同步给新建闸门，
      // 保证加压期间发生的首次派发即受降级矩阵约束。
      const monitorLevel = this.resourceMonitor?.currentLevel
      if (monitorLevel != null && monitorLevel !== 'nominal') {
        this.dispatchGovernor.setPressureLevel(monitorLevel)
      }
    }
    return this.dispatchGovernor
  }

  /** 设置热更新：governance 组变更时由桌面装配层调用（已创建则 reconfigure）。 */
  setDispatchGovernanceConfig(raw: unknown): void {
    if (this.dispatchGovernor != null) {
      this.dispatchGovernor.reconfigure(raw)
      return
    }
    this.dispatchGovernorSeedConfig =
      raw != null && typeof raw === 'object' ? (raw as Partial<DispatchGovernanceConfig>) : null
  }

  /**
   * 闸门诊断（IPC dispatch-governor:get-diagnostics 消费）。
   * 诊断会触发惰性创建：闸门是应用级常驻结构（纯内存信号量 + 配置），
   * 惰性创建只是实现细节——若诊断只读，「尚未发生过团队派发」的正常空闲态
   * 会在性能页呈现为「诊断不可用」死态，误导用户以为应用异常。
   */
  getDispatchGovernorDiagnostics(): DispatchGovernorDiagnostics {
    return this.getDispatchGovernor().diagnostics()
  }

  /** 供 M2 压力联动：把 ResourceMonitor 的级别灌给闸门（联动由 monitor 回调自动驱动，此方法保留手动注入口）。 */
  setDispatchGovernorPressureLevel(level: 'nominal' | 'warning' | 'critical' | 'emergency'): void {
    this.dispatchGovernor?.setPressureLevel(level)
  }

  // ─── M1 资源监控接线（惰性 getter，对齐 governor 先例） ─────────────────────

  private resourceMonitor: ResourceMonitorService | null = null
  private resourceMonitorSeedConfig: unknown = null

  /**
   * 资源监控服务（惰性单例）。压力级别变更回调直接联动派发闸门
   * （monitor → governor 降级矩阵的监控侧闭环）；推流 sink 由桌面装配层
   * 注册 IPC 时经 setResourceMonitorStreamSink 后注入。
   */
  getResourceMonitor(): ResourceMonitorService {
    if (this.resourceMonitor == null) {
      this.resourceMonitor = new ResourceMonitorService({
        db: this.db,
        ...(this.resourceMonitorSeedConfig != null
          ? { config: this.resourceMonitorSeedConfig }
          : {}),
        onPressureChanged: (_previousLevel, level) => {
          // 只在闸门已存在时联动；未创建说明尚无派发，级别会在创建时补灌。
          this.dispatchGovernor?.setPressureLevel(level)
        },
      })
      this.resourceMonitorSeedConfig = null
    }
    return this.resourceMonitor
  }

  /** 设置热更新：monitor 尚未创建时暂存为种子配置（对齐 governor seed 模式）。 */
  setResourceMonitorConfig(raw: unknown): void {
    if (this.resourceMonitor != null) {
      this.resourceMonitor.reconfigure(raw)
      return
    }
    this.resourceMonitorSeedConfig = raw
  }

  /** 设置热更新：workflow 治理组变更时由桌面装配层调用；null = 回落到不治理。 */
  setWorkflowExecutionGovernance(raw: unknown): void {
    this.workflowExecutionGovernance =
      raw == null ? null : normalizeWorkflowExecutionGovernance(raw)
  }

  /** 工作流治理当前生效值（coordinator 每 turn 构建时读取，热更新自然跟随）。 */
  getWorkflowExecutionGovernance(): WorkflowExecutionGovernance | null {
    return this.workflowExecutionGovernance
  }

  /** M4：设置热更新——workflow 内存治理组变更时由桌面装配层调用；null = 回落默认值。 */
  setWorkflowMemoryGovernance(raw: unknown): void {
    this.workflowMemoryGovernance = raw == null ? null : normalizeWorkflowMemoryGovernance(raw)
  }

  /** M4：workflow 内存治理当前生效值（null = 默认阈值，coordinator 侧兜底）。 */
  getWorkflowMemoryGovernance(): WorkflowMemoryGovernance | null {
    return this.workflowMemoryGovernance
  }

  /** M4：设置热更新——toolResult.inProcessMaxChars 变更时由桌面装配层调用。 */
  setInProcessToolResultGovernance(raw: unknown): void {
    this.inProcessToolResultGovernance =
      raw == null ? null : normalizeInProcessToolResultGovernance(raw)
  }

  /** M4：in-process 工具结果治理当前生效值（null = 默认 32KB）。 */
  getInProcessToolResultGovernance(): InProcessToolResultGovernanceConfig {
    return this.inProcessToolResultGovernance ?? DEFAULT_IN_PROCESS_TOOL_RESULT_GOVERNANCE
  }

  private markTeamDispatchBudgetExhausted(sessionId: string, turnId: string): void {
    // The callback is attached only to the Host's team MCP server. Keep the
    // running-turn check anyway so a late member callback cannot revive a
    // cancelled/replaced session turn.
    if (this.turnRegistry.runningTurnId(sessionId) !== turnId) return
    this.teamDispatchBudgetExhaustedTurns.set(sessionId, turnId)
  }

  private resetTeamDispatchAutoContinuation(sessionId: string): void {
    this.teamDispatchBudgetExhaustedTurns.delete(sessionId)
    this.teamDispatchAutoContinuationTracker.reset(sessionId)
  }

  /** Start a hidden Host turn after the previous Host turn has released all resources. */
  private async continueAfterTeamDispatchBudget(
    sessionId: string,
    exhaustedTurnId: string,
  ): Promise<void> {
    if (this.teamDispatchBudgetExhaustedTurns.get(sessionId) !== exhaustedTurnId) return
    this.teamDispatchBudgetExhaustedTurns.delete(sessionId)

    if (this.disposing) {
      this.resetTeamDispatchAutoContinuation(sessionId)
      return
    }

    // A continuation must never jump over an approval or a question that the
    // current Host turn has left for the user to resolve.
    if (
      this.pendingPlanApprovals.has(sessionId) ||
      this.pendingUserQuestionGate.isBlocked(sessionId)
    ) {
      this.resetTeamDispatchAutoContinuation(sessionId)
      this.emitQueueChanged(sessionId)
      return
    }

    // A visible user turn already waiting in FIFO order takes precedence over
    // an internal continuation. The user can then decide how to proceed.
    if ((this.pendingTurns.get(sessionId)?.length ?? 0) > 0) {
      this.resetTeamDispatchAutoContinuation(sessionId)
      await this.continueGoalOrQueue(sessionId)
      return
    }

    const attempt = this.teamDispatchAutoContinuationTracker.claim(sessionId)
    if (attempt == null) {
      log.warn('team dispatch auto-continuation safety valve reached', {
        sessionId,
      })
      this.resetTeamDispatchAutoContinuation(sessionId)
      await this.continueGoalOrQueue(sessionId)
      return
    }

    const continuationTurnId = crypto.randomUUID()
    log.info('starting hidden team dispatch continuation turn', {
      sessionId,
      exhaustedTurnId,
      continuationTurnId,
      attempt,
    })
    try {
      await this.startTurn(
        sessionId,
        continuationTurnId,
        TEAM_DISPATCH_AUTO_CONTINUATION_PROMPT,
        TEAM_DISPATCH_AUTO_CONTINUATION_PRESENTATION,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        true,
      )
    } catch (error) {
      log.warn('team dispatch auto-continuation failed to start', {
        sessionId,
        continuationTurnId,
        error: error instanceof Error ? error.message : String(error),
      })
      this.resetTeamDispatchAutoContinuation(sessionId)
      if (!this.hasActiveSessionExecution(sessionId)) await this.continueGoalOrQueue(sessionId)
    }
  }

  private getTurnFileChangeKeys(sessionId: string, turnId: string): Set<string> {
    const key = `${sessionId}:${turnId}`
    const existing = this.fileChangeKeysByTurn.get(key)
    if (existing != null) return existing
    const created = new Set<string>()
    this.fileChangeKeysByTurn.set(key, created)
    return created
  }

  private clearTurnFileChangeKeys(sessionId: string, turnId: string): void {
    this.fileChangeKeysByTurn.delete(`${sessionId}:${turnId}`)
  }

  private getTeamDiscussionRepository(): TeamDiscussionRepository {
    return new TeamDiscussionRepository(this.db)
  }

  /**
   * 跨 turn 复用的记忆 embedding 服务（含 provider 宕机负缓存）。
   * 与 getMemorySearchRepo 配对初始化，确保负缓存状态跨 turn 生效。
   */
  private getMemoryEmbeddingService(): EmbeddingService {
    if (this.memoryEmbeddingService == null) {
      const settingsRepo = new SettingsRepository(this.db)
      const settingsGet = (c: string, k: string) => settingsRepo.get(c, k)
      const searchRepo = new MemorySearchRepository(this.db)
      const modelService = new ModelService(
        new ModelProfileRepository(this.db),
        new ProviderProfileRepository(this.db),
        settingsGet,
      )
      this.memorySearchRepo = searchRepo
      this.memoryEmbeddingService = new EmbeddingService(modelService, searchRepo, settingsGet)
    }
    return this.memoryEmbeddingService
  }

  /** 跨 turn 复用的 memory_search repo（vecLoaded/vecLoadFailed 状态持久）。 */
  private getMemorySearchRepo(): MemorySearchRepository {
    if (this.memorySearchRepo == null) this.getMemoryEmbeddingService()
    return this.memorySearchRepo!
  }

  /** 惰性创建的会话 worktree 状态服务（供 spark_session 工具与运行时检测共用）。 */
  private getWorktreeStateService(): SessionWorktreeStateService {
    if (this.worktreeStateService == null) {
      this.worktreeStateService = new SessionWorktreeStateService(this.db)
    }
    return this.worktreeStateService
  }

  private getQueueErrorPauseGate(): QueueErrorPauseGate {
    this.queueErrorPauseGate ??= new QueueErrorPauseGate()
    return this.queueErrorPauseGate
  }

  constructor(
    private readonly db: SparkDatabase,
    private readonly onEvent: SessionEventHandler,
    private readonly onApproval?: ApprovalHandler,
    private readonly onApprovalCancel?: ApprovalCancelHandler,
    private readonly onQueueChanged?: SessionQueueChangedHandler,
    private readonly onQuestion?: QuestionHandler,
    private readonly onHookTrigger?: HookTriggerHandler,
    private readonly onSessionRenamed?: SessionRenamedHandler,
    private readonly onPlatformConfigChanged?: PlatformConfigChangedHandler,
    /**
     * 共享的 McpService 实例（来自 app 启动时的单例，已在其上跑过
     * `startAllEnabled()`）。不传时退回为自己新建一个 —— 但那个实例永远不会被
     * 启动，会导致 mcp_status / getServerStatus 对所有服务器（包括内置 playwright）
     * 永远报 disconnected，即便它们在别处已经真实连接。
     * 生产环境必须传入 apps/desktop/src/main/ipc/index.ts 的 getMcpService()。
     */
    mcpService?: McpService,
    private readonly mcpOAuthProvider?: McpOAuthTokenProvider,
  ) {
    this.mcpService = mcpService ?? new McpService(new McpServerRepository(db), mcpOAuthProvider)
    // 工具执行审计（设计 §5）：唯一账本写入口；启动时做遗留 running 行对账。
    // 先于 toolPackageService 构造——其测试/mcp-import 路径要用它包审计行。
    this.toolAuditRecorder = new ToolAuditRecorder({ db })
    this.commandController = new SessionCommandController(this.db, this)
    this.usageLedger = new SessionUsageLedger(this.db)
    this.platformBridge = new PlatformBridgeService()
    // mcpBridge 让 mcp-import 适配器经由宿主 McpService 代理调用工具。
    this.toolPackageService = new ToolPackageService(
      db,
      undefined,
      undefined,
      undefined,
      undefined,
      this.mcpService,
      this.toolAuditRecorder,
    )
    this.toolPackageRuntimeUnsubscribe = this.toolPackageService.onChange((event) => {
      if (!event.runtimeChanged) return
      this.mcpVersion += 1
    })
    this.continuityCoordinator = new SessionContinuityCoordinator(
      db,
      (sessionId, turnId, event, eventRepo) =>
        this.emitAndPersist(sessionId, turnId, event, eventRepo),
      (sessionId) => this.activeChatModelBySession.get(sessionId) ?? null,
    )
    // 执行连续性（Phase 1）：Supervisor 持有恢复编排，SessionService 只保留薄接线。
    this.executionSupervisor = new ExecutionSupervisor(db)
    this.executionSupervisor.bindTurnDelegate(this.buildTurnRecoveryDelegate())
    this.mcpService.onChange((_event: McpChangeEvent) => {
      this.mcpVersion += 1
    })
    this.recoverInterruptedSessions()
    this.recoverAcceptedTurnRequests()
    this.cleanupOrphanedSessionEventsInBackground()
  }

  private hookLifecycleBridge: HookLifecycleBridge | undefined

  /** 暴露执行连续性 Supervisor 供 IPC（恢复中心）调用；不参与会话执行链路。 */
  getExecutionSupervisor(): ExecutionSupervisor {
    return this.executionSupervisor
  }

  /** 引擎口径 → 执行连续性 runtimeKind（与 adapters 声明的 key 对齐）。 */
  private resolveContinuityRuntimeKind(adapter: AgentAdapterKind | null): string {
    const engine = resolveEngineKind(normalizeAgentAdapter(adapter))
    switch (engine) {
      case 'codex':
        return 'codex'
      case 'spark':
        return 'spark-engine'
      default:
        return 'claude'
    }
  }

  /**
   * Turn 恢复委托（方案 §14-Phase 1 L1）：
   * 用 continuity capsule + 中断事实构造恢复上下文，作为新的内部 Turn 排队执行。
   * 恢复 Turn 一定是新 turnId（原 turn 已终态收口），上下文由 capsule/事件尾提供。
   */
  private buildTurnRecoveryDelegate(): TurnRecoveryDelegate {
    return {
      hasContinuityCapsule: (sessionId) => {
        try {
          return new SessionSummaryRepository(this.db).getLatest(sessionId) != null
        } catch {
          return false
        }
      },
      resumeTurnRun: (run, plan) => {
        try {
          this.enqueueExecutionRecoveryTurn(run, plan)
        } catch (error) {
          log.warn('execution recovery turn enqueue failed', {
            runId: run.id,
            error: error instanceof Error ? error.message : String(error),
          })
        }
      },
      resumeGoalLoop: (sessionId) => {
        try {
          const goal = new GoalRepository(this.db).getCurrent(sessionId)
          if (goal == null || goal.status !== 'active' || goal.mode !== 'spark-loop') {
            return false
          }
          void this.startGoalLoop(sessionId)
          return true
        } catch {
          return false
        }
      },
      environmentFor: (run) => {
        if (run.sessionId == null) return { engine: run.runtimeKind }
        const session = new SessionRepository(this.db).get(run.sessionId)
        if (session == null) return { engine: run.runtimeKind }
        const activeModel = this.activeChatModelBySession.get(run.sessionId)
        const providerProfileId = activeModel?.providerId ?? session.provider_profile_id
        return {
          engine: run.runtimeKind,
          ...(providerProfileId != null && providerProfileId !== '' ? { providerProfileId } : {}),
          modelId: activeModel?.model ?? session.model_id ?? undefined,
        }
      },
    }
  }

  /** 构造并排队 L1 恢复 Turn（隐藏用户消息 + 明确的恢复说明，不伪装为精确续接）。 */
  private enqueueExecutionRecoveryTurn(run: ExecutionRunRecord, plan: RecoveryPlanV1): void {
    if (run.sessionId == null || run.rootTurnId == null) return
    const sessionId = run.sessionId
    const summary = new SessionSummaryRepository(this.db).getLatest(sessionId)
    const capsuleText =
      summary?.summary_text != null && summary.summary_text.length > 0
        ? summary.summary_text
        : '（无可用上下文摘要）'
    const levelNote =
      plan.achievedLevel >= 2
        ? '将尽量续接原生会话上下文'
        : '将以上下文摘要方式继续（精确续接不可用）'
    const message = [
      '（系统恢复任务）上一次执行被应用重启中断，现按恢复计划继续。',
      `恢复方式：${plan.recoveryMethod}；恢复等级：L${plan.achievedLevel}（${levelNote}）。`,
      run.interruptionReason != null ? `中断原因：${run.interruptionReason}。` : '',
      '',
      '上次任务上下文摘要：',
      capsuleText,
      '',
      '请基于以上上下文继续完成原任务；已完成的工作不要重复执行。',
    ]
      .filter((line) => line !== '')
      .join('\n')
    const turnId = crypto.randomUUID()
    const pendingTurn = this.makePendingTurn(
      turnId,
      message,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      {
        userMessageVisibility: 'hidden',
        turnSource: 'system_continuity',
        userMessageDisplayContent: '（系统恢复任务）上次执行被中断，正在按恢复计划继续',
      },
    )
    // 恢复 Turn 走持久接受边界（与用户 Turn 同等 RPO 保证），排队最前。
    new TurnRequestRepository(this.db).create({
      id: turnId,
      sessionId,
      payloadJson: JSON.stringify(pendingTurn),
      createdAt: new Date().toISOString(),
    })
    this.executionSupervisor.ensureTurnRun({
      turnId,
      sessionId,
      runtimeKind: run.runtimeKind,
      runtimeBinding: run.runtimeBindingJson as Record<string, unknown> | undefined,
      inputRef: run.inputRef,
      // 恢复 Turn 挂到原崩溃 Run 之下：恢复 Turn 终态时随结果闭环原 Run。
      parentRunId: run.id,
    })
    this.enqueueTurn(sessionId, { ...pendingTurn, turnId }, 'front')
    log.info('execution recovery turn enqueued', {
      runId: run.id,
      newTurnId: turnId,
      method: plan.recoveryMethod,
      level: plan.achievedLevel,
    })
    setTimeout(() => this.startNextQueuedTurn(sessionId), 0)
  }

  /**
   * 注入 Hook 生命周期桥（主进程组装 HookEventEmitter/Dispatcher/Worker 后调用一次）。
   * 薄接线：SessionService 只在领域事实持久化后调用桥发射事件，不含 Hook 执行逻辑。
   */
  setHookLifecycleBridge(bridge: HookLifecycleBridge | null): void {
    this.hookLifecycleBridge = bridge ?? undefined
  }

  /** 注入画布 Agent MCP provider（主进程持有画布桥后调用一次） */
  setCanvasMcpProvider(provider: CanvasMcpProvider | null): void {
    this.canvasMcpProvider = provider
  }

  /** 注入主动推送 provider（desktop 装配远程连接服务后调用一次；null = spark_notify 不挂载） */
  setRemotePushProvider(provider: RemotePushProvider | null): void {
    this.remotePushProvider = provider
  }

  /** 注入工作流 Agent MCP provider（主进程持有工作流桥后调用一次） */
  setWorkflowMcpProvider(provider: WorkflowMcpProvider | null): void {
    this.workflowMcpProvider = provider
  }

  /**
   * 注入语音会话应用控制执行器（desktop 装配 VoiceControlExecutor 后调用一次）。
   * spark_voice MCP 的 voice.* RPC 经 PlatformBridge 回到这里；null = 语音服务
   * 未装配，工具调用安全降级为友好错误。
   */
  setVoiceControlExecutor(executor: VoiceControlExecutor | null): void {
    this.voiceControlExecutor = executor
  }

  /**
   * 注入会话引擎级 worktree 状态变化回调（主进程接 UI 推流：
   * pushStreamEvent('stream:session:worktree-changed')）。
   */
  setSessionWorktreeChangedHandler(
    handler: ((sessionId: string, worktree: SessionRuntimeWorktreeState | null) => void) | null,
  ): void {
    this.sessionWorktreeChangedHandler = handler ?? undefined
  }

  /**
   * 注入 wiki 候选产出通知回调（milestone 蒸馏 inserted>0 时由桌面侧推流：
   * pushStreamEvent('stream:wiki:candidates-ready')）。
   */
  setWikiCandidatesReadyHandler(
    handler: ((sessionId: string, inserted: number) => void) | null,
  ): void {
    this.wikiCandidatesReadyHandler = handler ?? undefined
  }

  /** 注入应用内可见浏览器 MCP provider（主进程持有 BrowserWindow 桥后调用一次） */
  setBrowserAutomationMcpProvider(provider: BrowserAutomationMcpProvider | null): void {
    this.browserAutomationMcpProvider = provider
  }

  /** 注入受治理的 Computer Use MCP provider（主进程启动后调用一次）。 */
  setComputerUseMcpProvider(provider: ComputerUseMcpProvider | null): void {
    this.computerUseMcpProvider = provider
  }

  /** Plugin lifecycle is the authority for built-in runtimes exposed to Agent tools. */
  setPluginManager(manager: PluginManager | null): void {
    this.pluginManager = manager
    this.pluginManagerInitialization = null
  }

  /**
   * 注入桌面端共享的原生 CustomToolService。管理 UI、Agent authoring、
   * Runtime Catalog 和执行追踪必须复用同一实例，不创建 MCP 旁路状态。
   */
  setCustomToolService(service: CustomToolService | null): void {
    this.customToolRuntimeUnsubscribe?.()
    this.customToolRuntimeUnsubscribe = null
    this.customToolService = service
    this.toolPackageService.setLegacyCustomToolService(service)
    if (service != null) {
      this.customToolRuntimeUnsubscribe = service.onChange((event) => {
        if (event.runtimeChanged === false) return
        // Claude/Codex freeze their tool snapshot for an active query. Marking
        // the catalog dirty makes the next turn acquire a fresh native catalog
        // and engine adapter without restarting an MCP registration.
        this.mcpVersion += 1
      })
    }
  }

  private revokeComputerUseSession(sessionId: string): void {
    try {
      this.computerUseMcpProvider?.revokeSession?.(sessionId)
    } catch (error) {
      log.warn('failed to revoke Computer Use session capability', {
        sessionId,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  /**
   * 真正停止该 agent 会话拥有的 Computer Use 桌面任务。仅在会话被彻底销毁
   * （clearSessionMemory）或用户显式 cancelTurn 时调用；普通 turn 结束不会触发，
   * 以保证长任务的生命周期完全由 agent 决定。
   */
  private stopComputerUseSession(sessionId: string): void {
    this.revokeComputerUseSession(sessionId)
    try {
      this.computerUseMcpProvider?.stopOwnedSessions?.(sessionId)
    } catch (error) {
      log.warn('failed to stop Computer Use sessions', {
        sessionId,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  /** 注入 SDK 原生托管技能插件目录（主进程启动技能系统后调用） */
  setSkillsPluginDir(dir: string | null): void {
    this.skillsPluginDir = dir
  }

  /** 注入用户技能落盘目录（主进程启动技能系统后调用，供 bridge 的 SkillRegistryService 使用） */
  setUserSkillsDir(dir: string | null): void {
    this.userSkillsDir = dir
  }

  /**
   * 设置当前 turn 该会话生效的对话模型（含 @mention 切换）。
   * ModelService.complete() 在 memory extraction settings 未配时调用它回退。
   */
  setActiveChatModel(sessionId: string, providerId: string, model: string): void {
    if (providerId.length === 0 || model.length === 0) return
    this.activeChatModelBySession.set(sessionId, { providerId, model })
  }

  /** 测试/调试用：清空某会话生效模型。 */
  clearActiveChatModel(sessionId: string): void {
    this.activeChatModelBySession.delete(sessionId)
  }

  /** Resolves the current turn's real provider/model for the governed desktop decision loop. */
  async resolveComputerDecisionModel(sessionId: string): Promise<ComputerDecisionModelConfig> {
    const session = new SessionRepository(this.db).get(sessionId)
    if (session == null) throw new Error('Computer decision session does not exist')
    const active = this.activeChatModelBySession.get(sessionId)
    const providerId = active?.providerId ?? session.provider_profile_id
    if (providerId == null || providerId.trim().length === 0) {
      throw new Error('Computer decision provider is not configured')
    }
    const providers = new ProviderProfileRepository(this.db)
    const selected = providers.get(providerId)
    if (selected == null) throw new Error('Computer decision provider does not exist')
    const candidates = [selected, providers.getDefault(), ...providers.listAll()].filter(
      (provider, index, values): provider is ProviderProfileRow =>
        provider != null &&
        provider.enabled === 1 &&
        !isBuiltInLocalCliProvider(provider) &&
        values.findIndex((candidate) => candidate?.id === provider.id) === index,
    )
    const orderedCandidates = [
      selected,
      ...candidates
        .filter((provider) => provider.id !== selected.id && isComputerVisionCandidate(provider))
        .sort(
          (left, right) => computerVisionCandidateScore(right) - computerVisionCandidateScore(left),
        ),
    ]
    let lastError: unknown
    const resolved: ComputerDecisionModelConfig[] = []
    for (const provider of orderedCandidates) {
      try {
        const providerConfig = JSON.parse(provider.config_json) as {
          defaultModel?: unknown
          model?: unknown
        }
        const fallbackModel =
          typeof providerConfig.defaultModel === 'string'
            ? providerConfig.defaultModel
            : typeof providerConfig.model === 'string'
              ? providerConfig.model
              : ''
        const selectedModel =
          provider.id === selected.id ? (active?.model ?? session.model_id) : undefined
        resolved.push(
          buildComputerDecisionModelConfig({
            provider,
            model: selectedModel ?? fallbackModel,
            apiKey: await resolveProviderApiKey(provider),
          }),
        )
        if (resolved.length >= 3) break
      } catch (error) {
        lastError = error
      }
    }
    const primary = resolved[0]
    if (primary != null) {
      const fallbackModels = resolved.slice(1)
      return fallbackModels.length === 0 ? primary : { ...primary, fallbackModels }
    }
    throw lastError ?? new Error('No vision-capable Computer decision provider is configured')
  }

  /**
   * 从 sessionId 解析该会话生效的记忆 scope 集合（user + project + agent）。
   * codex CLI / claude CLI 的 stdio spark_memory 子进程通过 bridge RPC 回到主进程，
   * 这里复用与 claude SDK in-process MCP 完全相同的 scope 构造逻辑，保证两条路径
   * 的 agent 工具看到的记忆范围一致。
   */
  // ─── Wiki（知识库）：服务栈构造 + bridge（CLI 子进程路径） ─────────────

  /**
   * wiki 里程碑触发器（惰性单例）。独立装配并显式传 settingsGet（与手动蒸馏
   * 入口同款），不触碰 buildWikiServices 的既有行为；设置逐次读取即时生效。
   */
  private getWikiMilestoneTrigger(): WikiMilestoneTrigger {
    this.wikiMilestoneTrigger ??= new WikiMilestoneTrigger({
      settingsGet: this.wikiSettingsGet,
      turnRegistry: this.turnRegistry,
      ...createWikiMilestoneRuntime({ db: this.db, settingsGet: this.wikiSettingsGet }),
      notifyCandidatesReady: (sessionId, inserted) =>
        this.wikiCandidatesReadyHandler?.(sessionId, inserted),
    })
    return this.wikiMilestoneTrigger
  }

  /** wiki 设置读取（(category, key) 二元组；新建仓储薄封装，与 buildWikiServices 同口径）。 */
  private wikiSettingsGet = (category: string, key: string): unknown =>
    new SettingsRepository(this.db).get(category, key)

  /**
   * 构造 wiki 服务栈（SDK in-process 与 bridge 两条路径共用，保证语义一致）。
   * 设置键适配：方案文档的扁平键 wiki/budget/xxx 落到 (category='wiki',
   * key='budget/xxx') 二元组——设置系统按 category 分组，语义不变。
   */
  private buildWikiServices(sessionId: string, workspaceRootPath?: string) {
    const settingsRepo = new SettingsRepository(this.db)
    const settingsGet = (c: string, k: string) => settingsRepo.get(c, k)
    // 服务栈统一由工厂装配（保证双链服务等派生依赖不会在某条路径漏接）
    const stack = createWikiServiceStack({
      db: this.db,
      budget: resolveWikiBudgetFromSettings(settingsGet),
      ...(workspaceRootPath != null ? { workspaceRootPath } : {}),
    })
    return {
      ...stack,
      scopes: this.resolveWikiScopesForSession(sessionId),
      /** 本会话的 wiki 工具挂载计划（工具瘦身档位来自设置，逐 turn 读取即时生效） */
      mountPlan: resolveWikiMountPlan(settingsGet('wiki', 'budget/helpDisclosure') === true),
    }
  }

  /**
   * wiki scope 集合与 memory 同源（user + 首workspace + agent），不信任子进程传参。
   * 差异点：额外并入 project/NULL —— Repo Wiki 扫描建的空间即以此身份落库
   * （触发时没有会话上下文，repo_path 已足够定位仓库），UI 空间列表同样带这条。
   * 少了它，扫描生成的 Repo Wiki 空间对 Agent 完全不可见。memory 不并入：
   * 记忆没有"未绑定 workspace 的 project"这层语义。
   */
  private resolveWikiScopesForSession(sessionId: string): WikiSpaceScopeFilter[] {
    const scopes = this.resolveMemoryScopesForSession(sessionId).map((s) => ({
      scope: s.scope,
      scopeRef: s.scopeRef,
    }))
    return [...scopes, { scope: 'project', scopeRef: null }]
  }

  /** 从 sessionId 解析 workspaceRootPath（wiki 正文文件读写需要）。 */
  private async resolveWorkspaceRootForSession(sessionId: string): Promise<string | undefined> {
    try {
      const sessionRepo = new SessionRepository(this.db)
      const session = sessionRepo.get(sessionId)
      if (session == null) return undefined
      let workspaceIds: string[] = []
      try {
        workspaceIds = session.workspace_ids_json ? JSON.parse(session.workspace_ids_json) : []
      } catch {
        // ignore
      }
      const workspaceId = workspaceIds[0]
      if (workspaceId == null || workspaceId.length === 0) return undefined
      const wsRepo = new WorkspaceRepository(this.db)
      const workspace = wsRepo.get(workspaceId)
      if (workspace == null) return undefined
      return await ensureSessionWorkspaceRootPath(workspace, sessionId)
    } catch {
      return undefined
    }
  }

  /**
   * wiki 空间列表桥（CLI stdio spark_wiki 子进程）。L1 级：每空间一行。
   */
  async bridgeWikiListSpaces(params: { sessionId: string }): Promise<{
    items: Array<{ id: string; name: string; spaceType: string; pageCount: number }>
    truncated: boolean
  }> {
    const wiki = this.buildWikiServices(params.sessionId)
    return wiki.spaceService.listSpacesForAgent(wiki.scopes)
  }

  /**
   * wiki 检索桥。L2 级：只返回 id+摘要，不带正文；单轮总闸超限时返回 gateExceeded。
   */
  async bridgeWikiSearch(params: {
    sessionId: string
    query: string
    spaceId?: string
    limit?: number
  }): Promise<
    | { items: WikiBridgeSearchItem[]; total: number; truncated: boolean }
    | { gateExceeded: true; usedTokens: number }
  > {
    const wiki = this.buildWikiServices(params.sessionId)
    const spaceIds = this.resolveWikiSearchableSpaceIds(
      wiki.spaceRepo.listByScopes(wiki.scopes).map((r) => r.id),
      params.spaceId,
    )
    return wiki.searchService.searchForAgent({
      sessionId: params.sessionId,
      query: params.query,
      spaceIds,
      ...(params.limit != null ? { limit: params.limit } : {}),
    })
  }

  /**
   * wiki 正文读取桥。L3 级：分页 + 守卫校验 + 单轮总闸。
   */
  async bridgeWikiRead(params: {
    sessionId: string
    pageId: string
    offset?: number
  }): Promise<WikiBridgeReadResult> {
    const workspaceRootPath = await this.resolveWorkspaceRootForSession(params.sessionId)
    const wiki = this.buildWikiServices(params.sessionId, workspaceRootPath)
    const r = await wiki.pageService.readForAgent({
      sessionId: params.sessionId,
      pageId: params.pageId,
      ...(params.offset != null ? { offset: params.offset } : {}),
    })
    if (!r.ok) return { error: r.message }
    // 首页读取附带 AI 导读（若命中）：续读不重复，任何一步不满足都零痕迹。
    const repoEnrich = this.resolveRepoEnrichForRead(wiki, params, r.page.repoOwnership)
    if (repoEnrich != null) {
      // 导读同样计入单轮总闸；装不下时降级为零痕迹——正文已成功，增益不毁主读
      const charge = chargeTurnWikiTokens(
        params.sessionId,
        estimateTokensExact(repoEnrich.section),
        wiki.budget.turnTotal,
      )
      if (charge.allowed) return { ...r.page, repoEnrich }
    }
    return { ...r.page }
  }

  /**
   * 读取路径的 AI 导读附加（S3）：五重闸门全过才返回段——
   * ① 首页（offset=0/缺省，续读不重复附）；② repo 页且生成态（人工接管页
   * 不再展示，与渲染端 WikiRepoEnrich 过滤语义镜像）；③ 空间有当前 rev；
   * ④ 缓存命中且 status='ready'（失败/未生成零痕迹）；⑤ 段体量 ≤ 闸门
   * （合法段 ≤1500 字符 ≈ ≤1500 token，异常肥段直接丢弃而不是撑爆读取预算）。
   * enrich 链路查询异常也零痕迹——正文已成功读出，增益查询不毁主读
   * （与渲染端 refreshEnrichSection 的静默降级语义镜像）。
   */
  private resolveRepoEnrichForRead(
    wiki: WikiServiceStack,
    params: { pageId: string; offset?: number },
    ownership: WikiRepoPageOwnership | undefined,
  ): { section: string; repoRev: string } | null {
    try {
      if (params.offset != null && params.offset > 0) return null
      if (ownership !== 'generated') return null
      const page = wiki.pageRepo.getById(params.pageId)
      if (page == null) return null
      const space = wiki.spaceRepo.getById(page.space_id)
      if (space == null || space.space_type !== 'repo' || space.repo_rev == null) return null
      const row = wiki.repoEnrichRepo.get(page.space_id, page.slug, space.repo_rev)
      if (row == null || row.status !== 'ready' || row.section.length === 0) return null
      if (estimateTokensExact(row.section) > WIKI_READ_ENRICH_MAX_TOKENS) return null
      return { section: row.section, repoRev: row.repo_rev }
    } catch (error) {
      log.warn('wiki read 导读附加查询失败，静默降级为零痕迹', {
        pageId: params.pageId,
        error: error instanceof Error ? error.message : String(error),
      })
      return null
    }
  }

  /**
   * wiki 目录树桥（L1）。每节点 ≤ 20 token，无摘要无正文 —— 层级导航必须便宜。
   * 越权防线：spaceId 必须落在会话可见空间集合内，否则返回空（不探测、不报错泄漏）。
   */
  async bridgeWikiList(params: {
    sessionId: string
    spaceId: string
    parentId?: string
  }): Promise<{ items: WikiBridgeListItem[]; total: number; truncated: boolean }> {
    const wiki = this.buildWikiServices(params.sessionId)
    const visible = this.resolveWikiVisibleSpaceIds(wiki.scopes)
    if (!visible.includes(params.spaceId)) {
      log.warn(`wiki list 拒绝越权空间：session=${params.sessionId} space=${params.spaceId}`)
      return { items: [], total: 0, truncated: false }
    }
    return wiki.pageService.listForAgent({
      spaceId: params.spaceId,
      ...(params.parentId !== undefined ? { parentId: params.parentId } : {}),
    })
  }

  /** wiki 反向链接桥（L4）。每边 ≤ 20 token；不可见页面一律返回空。 */
  async bridgeWikiBacklinks(params: {
    sessionId: string
    pageId: string
  }): Promise<{ items: WikiBridgeBacklinkItem[]; total: number; truncated: boolean }> {
    const root = await this.resolveWorkspaceRootForSession(params.sessionId)
    const wiki = this.buildWikiServices(params.sessionId, root)
    if (!this.isWikiPageVisible(wiki, params.pageId)) {
      return { items: [], total: 0, truncated: false }
    }
    return wiki.linkService.backlinksForAgent(params.pageId)
  }

  /**
   * wiki 新建页面桥（Agent 路径）。
   * 写入一律经 WikiWriteService 统一原语（CAS/配额/敏感闸门/索引就绪回执），
   * authorRole 固定 'agent' —— 由宿主装配，不信任子进程自报。
   */
  async bridgeWikiWrite(params: {
    sessionId: string
    spaceId: string
    title: string
    /** kind='folder' 时省略（文件夹无正文） */
    body?: string
    kind?: string
    summary?: string
    tags?: string[]
    /** 父节点 id（页面或文件夹均可）；缺省挂根层 */
    parentId?: string
  }): Promise<WikiBridgeWriteReceipt> {
    const root = await this.resolveWorkspaceRootForSession(params.sessionId)
    const wiki = this.buildWikiServices(params.sessionId, root)
    if (!this.resolveWikiVisibleSpaceIds(wiki.scopes).includes(params.spaceId)) {
      log.warn(`wiki write 拒绝越权空间：session=${params.sessionId} space=${params.spaceId}`)
      return { ok: false, error: '目标空间不在本会话可见范围内' }
    }
    if (params.kind !== 'folder' && (params.body == null || params.body.length === 0)) {
      return { ok: false, error: '新建页面必须提供正文（kind=folder 除外）' }
    }
    const result = await wiki.writeService.commitPage({
      spaceId: params.spaceId,
      title: params.title,
      ...(params.body != null ? { body: params.body } : {}),
      ...(params.kind != null ? { kind: params.kind as never } : {}),
      ...(params.summary != null ? { summary: params.summary } : {}),
      ...(params.tags != null ? { tags: params.tags } : {}),
      ...(params.parentId != null ? { parentId: params.parentId } : {}),
      authorRole: 'agent',
    })
    if (!result.ok) return { ok: false, error: result.message }
    return {
      ok: true,
      id: result.row.id,
      title: result.row.title,
      version: result.row.version,
      indexReady: result.indexReady,
    }
  }

  /** wiki 更新页面桥（CAS）。失配时回传当前版本，供 Agent 重读后重试。 */
  async bridgeWikiUpdate(params: {
    sessionId: string
    pageId: string
    expectedVersion: number
    title?: string
    body?: string
    summary?: string
    tags?: string[]
    /**
     * 移动节点到该父节点下（页面 / 文件夹均可）；防环由写入服务统一守卫。
     * 三态：缺省=不动父节点；null=移回空间根层；字符串=移入该文件夹。
     */
    parentId?: string | null
  }): Promise<WikiBridgeWriteReceipt> {
    const root = await this.resolveWorkspaceRootForSession(params.sessionId)
    const wiki = this.buildWikiServices(params.sessionId, root)
    if (!this.isWikiPageVisible(wiki, params.pageId)) {
      return { ok: false, error: '页面不在本会话可见范围内' }
    }
    // Repo Wiki 生成页守卫：generated 态内容页的 title/summary/body 会被下次
    // 重建静默覆写（更新保留 source_type，见 wiki-write.service），Agent 必须
    // 先显式接管 —— 与 UI「转人工维护后才可编辑」同语义。folder 改名与纯
    // 移动放行：rebuild 对已存在 folder 不覆写、且从不改 parentId。
    if (params.title != null || params.body != null || params.summary != null) {
      const page = wiki.pageRepo.getById(params.pageId)
      if (page != null && page.kind !== 'folder' && page.source_type === WIKI_REPO_SOURCE_TYPE) {
        return {
          ok: false,
          error:
            '该页是 Repo Wiki 生成页，下次重建会覆写本次修改；请先调用 ' +
            `wiki_set_ownership(id="${params.pageId}", ownership="manual") 接管后再编辑`,
        }
      }
    }
    const result = await wiki.writeService.commitPage({
      pageId: params.pageId,
      expectedVersion: params.expectedVersion,
      ...(params.title != null ? { title: params.title } : {}),
      ...(params.body != null ? { body: params.body } : {}),
      ...(params.summary != null ? { summary: params.summary } : {}),
      ...(params.tags != null ? { tags: params.tags } : {}),
      // 三态透传：null=移回根层须显式下发（!= null 会把 null 归并成缺省）
      ...(params.parentId !== undefined ? { parentId: params.parentId } : {}),
      authorRole: 'agent',
    })
    if (!result.ok) {
      // CAS 失配时把服务层回传的当前版本一并透出：没有它，Agent 只能瞎猜版本号死循环
      return {
        ok: false,
        error: result.message,
        ...(result.currentVersion != null ? { currentVersion: result.currentVersion } : {}),
      }
    }
    return {
      ok: true,
      id: result.row.id,
      title: result.row.title,
      version: result.row.version,
      indexReady: result.indexReady,
    }
  }

  /**
   * wiki 设置 Repo 页所有权桥（wiki_set_ownership）。委托 WikiRepoScanService：
   * manual / ignored 之后重建不再覆写该页；generated 则重新纳入重建（内容会被
   * 下次扫描覆盖 —— 回执里明确警告）。非 repo 空间页面由服务层拒绝。
   */
  async bridgeWikiSetOwnership(params: {
    sessionId: string
    pageId: string
    ownership: WikiRepoPageOwnership
  }): Promise<WikiBridgeOwnershipReceipt> {
    const wiki = this.buildWikiServices(params.sessionId)
    if (!this.isWikiPageVisible(wiki, params.pageId)) {
      return { ok: false, error: '页面不在本会话可见范围内' }
    }
    const page = wiki.pageRepo.getById(params.pageId)
    const result = wiki.repoScanService.setOwnership(params.pageId, params.ownership)
    if (!result.ok) {
      return { ok: false, ...(result.message != null ? { error: result.message } : {}) }
    }
    // 接管本身推一次版本（pageRepo.update 语义）：重取行拿最新版本号回传，
    // Agent 以它为 expected_version 即可无缝衔接后续 wiki_update
    const after = wiki.pageRepo.getById(params.pageId)
    const note =
      params.ownership === 'generated'
        ? '已回归生成态：下次重建将覆写该页现有内容'
        : params.ownership === 'manual'
          ? '已人工接管：重建不再覆写该页，可安全编辑'
          : '已忽略：重建跳过该页'
    return {
      ok: true,
      id: params.pageId,
      ...(page?.title != null ? { title: page.title } : {}),
      ...(after?.version != null ? { version: after.version } : {}),
      ownership: params.ownership,
      note,
    }
  }

  /**
   * wiki Repo 空间重扫桥（wiki_repo_scan）。委托 WikiRepoScanService.rebuild：
   * 按空间记录的 repo_path 重新扫描重建骨架页（人工接管页不覆写），扫描后
   * 自动增强由服务层 fire-and-forget，回执不等待。repo 空间固定 project/NULL，
   * 正文路径由 store 的 project-orphan 规则解析，不依赖 workspaceRootPath。
   * 越权防线与 bridgeWikiList 同款：spaceId 须落在会话可见空间集合内。
   */
  async bridgeWikiRepoScan(params: {
    sessionId: string
    spaceId: string
  }): Promise<WikiBridgeRepoScanReceipt> {
    const wiki = this.buildWikiServices(params.sessionId)
    if (!this.resolveWikiVisibleSpaceIds(wiki.scopes).includes(params.spaceId)) {
      log.warn(`wiki repo scan 拒绝越权空间：session=${params.sessionId} space=${params.spaceId}`)
      return {
        ok: false,
        pagesCreated: 0,
        pagesUpdated: 0,
        pagesSkipped: 0,
        archivedStale: 0,
        filesScanned: 0,
        truncated: false,
        error: '目标空间不在本会话可见范围内',
      }
    }
    const result: WikiRepoScanResult = await wiki.repoScanService.rebuild(params.spaceId)
    if (!result.ok) {
      return {
        ok: false,
        pagesCreated: result.pagesCreated,
        pagesUpdated: result.pagesUpdated,
        pagesSkipped: result.pagesSkipped,
        archivedStale: result.archivedStale,
        filesScanned: result.filesScanned,
        truncated: result.truncated,
        ...(result.message != null ? { error: result.message } : {}),
      }
    }
    return {
      ok: true,
      ...(result.spaceId != null ? { spaceId: result.spaceId } : {}),
      ...(result.repoRev !== undefined ? { repoRev: result.repoRev } : {}),
      pagesCreated: result.pagesCreated,
      pagesUpdated: result.pagesUpdated,
      pagesSkipped: result.pagesSkipped,
      archivedStale: result.archivedStale,
      filesScanned: result.filesScanned,
      truncated: result.truncated,
    }
  }

  /**
   * wiki Repo 空间漂移状态桥（wiki_repo_status）。服务层 null（空间不存在）
   * 映射为 ok:true + status 缺省；非 repo 空间（repo_path=null）由 status
   * 原文透出，渲染层区分「未关联仓库路径」文案。越权防线与 scan 同口径。
   */
  async bridgeWikiRepoStatus(params: {
    sessionId: string
    spaceId: string
  }): Promise<WikiBridgeRepoStatusReceipt> {
    const wiki = this.buildWikiServices(params.sessionId)
    if (!this.resolveWikiVisibleSpaceIds(wiki.scopes).includes(params.spaceId)) {
      log.warn(`wiki repo status 拒绝越权空间：session=${params.sessionId} space=${params.spaceId}`)
      return { ok: false, error: '目标空间不在本会话可见范围内' }
    }
    const status = await wiki.repoScanService.status(params.spaceId)
    if (status == null) return { ok: true }
    return { ok: true, status }
  }

  /** wiki 归档页面桥（可恢复）。 */
  async bridgeWikiArchive(params: {
    sessionId: string
    pageId: string
  }): Promise<WikiBridgeWriteReceipt> {
    const root = await this.resolveWorkspaceRootForSession(params.sessionId)
    const wiki = this.buildWikiServices(params.sessionId, root)
    if (!this.isWikiPageVisible(wiki, params.pageId)) {
      return { ok: false, error: '页面不在本会话可见范围内' }
    }
    // Repo 页归档守卫：getBySlug 过滤 archived（归档释放槽位），下次重建会把
    // 该页当新页重新生成 —— 归档行残留 + 复活页双份噪声，且 manual / ignored
    // 身份一并丢失（三态全拦，folder 容器同样会被重建）。
    {
      const page = wiki.pageRepo.getById(params.pageId)
      if (page != null && repoOwnershipFromSourceType(page.source_type) != null) {
        return {
          ok: false,
          error:
            '该页属于 Repo Wiki，归档后下次重建会重新生成新页（归档行残留、所有权丢失）；' +
            `如需跳过该页请调用 wiki_set_ownership(id="${params.pageId}", ownership="ignored")`,
        }
      }
    }
    const result = await wiki.writeService.archivePage(params.pageId)
    if (!result.ok) return { ok: false, error: result.message }
    return { ok: true, id: result.row.id, title: result.row.title, version: result.row.version }
  }

  /**
   * wiki 取消归档桥（归档态 → published，并重建 [[双链]]）。
   *
   * 与 archive 对称：归档时出边删除、入边降级为红链；还原时按正文重建出边，
   * 并让空间内指向本页的红链重新连上（归档期间别人写的引用不会丢）。
   * 可见性仍按空间成员判定（getById 不滤状态），所以归档页也能被还原。
   */
  async bridgeWikiRestore(params: {
    sessionId: string
    pageId: string
  }): Promise<WikiBridgeWriteReceipt> {
    const root = await this.resolveWorkspaceRootForSession(params.sessionId)
    const wiki = this.buildWikiServices(params.sessionId, root)
    if (!this.isWikiPageVisible(wiki, params.pageId)) {
      return { ok: false, error: '页面不在本会话可见范围内' }
    }
    const result = await wiki.writeService.restoreFromArchive(params.pageId)
    if (!result.ok) return { ok: false, error: result.message }
    return {
      ok: true,
      id: result.row.id,
      title: result.row.title,
      version: result.row.version,
      indexReady: result.indexReady,
    }
  }

  /** wiki 物理删除页面桥（删除屏障，不可恢复）。 */
  async bridgeWikiDelete(params: {
    sessionId: string
    pageId: string
  }): Promise<{ ok: boolean; id?: string; title?: string; error?: string }> {
    const root = await this.resolveWorkspaceRootForSession(params.sessionId)
    const wiki = this.buildWikiServices(params.sessionId, root)
    if (!this.isWikiPageVisible(wiki, params.pageId)) {
      return { ok: false, error: '页面不在本会话可见范围内' }
    }
    // Repo 页删除守卫：行消失后下次重建走"新建分支"原样复活，且 manual /
    // ignored 身份降级回 generated（三态全拦，folder 容器同样会复活）。
    // 「这页不要了」的持久表达是 ignored，不是删除。
    {
      const page = wiki.pageRepo.getById(params.pageId)
      if (page != null && repoOwnershipFromSourceType(page.source_type) != null) {
        return {
          ok: false,
          error:
            '该页属于 Repo Wiki，物理删除后下次重建会以生成页复活（所有权标记丢失）；' +
            `如需跳过该页请调用 wiki_set_ownership(id="${params.pageId}", ownership="ignored")`,
        }
      }
    }
    const result = await wiki.writeService.deletePage(params.pageId)
    if (!result.ok) return { ok: false, error: result.message }
    return { ok: true, id: result.id, title: result.title }
  }

  /** wiki 显式关联桥（reference 边）。 */
  async bridgeWikiLink(params: {
    sessionId: string
    fromPageId: string
    toPageId: string
    remove?: boolean
  }): Promise<{ ok: boolean; changed?: boolean; error?: string }> {
    const root = await this.resolveWorkspaceRootForSession(params.sessionId)
    const wiki = this.buildWikiServices(params.sessionId, root)
    if (
      !this.isWikiPageVisible(wiki, params.fromPageId) ||
      !this.isWikiPageVisible(wiki, params.toPageId)
    ) {
      return { ok: false, error: '页面不在本会话可见范围内' }
    }
    const result = wiki.linkService.setReference({
      fromPageId: params.fromPageId,
      toPageId: params.toPageId,
      ...(params.remove === true ? { remove: true } : {}),
    })
    if (!result.ok) return { ok: false, error: result.message }
    return { ok: true, changed: result.changed }
  }

  /**
   * 技能提议（S3）。只写 wiki_skill_proposal 草案 —— 不创建技能、不改动知识页。
   * 越权防线：source_page_ids 必须全部落在本会话可见范围内（防止模型引用
   * 别的空间的页面造出"看似有溯源"的提议）。
   */
  async bridgeWikiProposeSkill(params: {
    sessionId: string
    name: string
    purpose: string
    skillDraft: string
    sourcePageIds: string[]
    description?: string
    triggers?: string[]
  }): Promise<{
    ok: boolean
    id?: string
    name?: string
    superseded?: string[]
    rejectionHistory?: string[]
    error?: string
  }> {
    const root = await this.resolveWorkspaceRootForSession(params.sessionId)
    const wiki = this.buildWikiServices(params.sessionId, root)
    const scopes = wiki.scopes
    const visibleSpaceIds = new Set(this.resolveWikiVisibleSpaceIds(scopes))
    const pageIds = params.sourcePageIds.filter((id) => this.isWikiPageVisible(wiki, id))
    if (pageIds.length === 0) {
      return { ok: false, error: '没有可用的溯源页面（页面不在本会话可见范围内）' }
    }
    if (pageIds.length !== params.sourcePageIds.length) {
      // 部分越权：不静默丢弃（那会让溯源集合与模型申报的不一致）
      return { ok: false, error: '部分溯源页面不在本会话可见范围内，已拒绝整条提议' }
    }
    void visibleSpaceIds
    const result = wiki.skillProposerService.propose({
      scope: scopes[0]?.scope ?? 'user',
      scopeRef: scopes[0]?.scopeRef ?? null,
      name: params.name,
      purpose: params.purpose,
      skillMd: params.skillDraft,
      ...(params.description != null ? { description: params.description } : {}),
      ...(params.triggers != null ? { triggers: params.triggers } : {}),
      sourcePageIds: pageIds,
    })
    if (!result.ok || result.id == null) {
      return { ok: false, error: result.message ?? '提议失败' }
    }
    return {
      ok: true,
      id: result.id,
      name: params.name,
      superseded: result.superseded ?? [],
      rejectionHistory: result.rejectionHistory ?? [],
    }
  }

  /** 会话可见空间 id 集合（读/写共用的越权防线）。 */
  private resolveWikiVisibleSpaceIds(scopes: WikiSpaceScopeFilter[]): string[] {
    const repo = new WikiSpaceRepository(this.db)
    return repo.listByScopes(scopes).map((r) => r.id)
  }

  /** 页面是否落在会话可见空间内（页面本身不存在时同样返回 false）。 */
  private isWikiPageVisible(
    wiki: { pageRepo: WikiPageRepository; scopes: WikiSpaceScopeFilter[] },
    pageId: string,
  ): boolean {
    const page = wiki.pageRepo.getById(pageId)
    if (page == null) return false
    return this.resolveWikiVisibleSpaceIds(wiki.scopes).includes(page.space_id)
  }

  /** 检索空间收窄：显式 spaceId 必须在会话可见集合内（防越权探测）。 */
  private resolveWikiSearchableSpaceIds(visible: string[], requested?: string): string[] {
    if (requested == null || requested.length === 0) return visible
    return visible.includes(requested) ? [requested] : []
  }

  private resolveMemoryScopesForSession(
    sessionId: string,
    agentIdOverride?: string,
  ): MemoryScopeFilter[] {
    const scopes: MemoryScopeFilter[] = [{ scope: 'user', scopeRef: null }]
    try {
      const sessionRepo = new SessionRepository(this.db)
      const session = sessionRepo.get(sessionId)
      if (session != null) {
        let workspaceIds: string[] = []
        try {
          workspaceIds = session.workspace_ids_json ? JSON.parse(session.workspace_ids_json) : []
        } catch {
          // ignore parse error
        }
        const workspaceId = workspaceIds[0]
        if (workspaceId != null && workspaceId.length > 0) {
          scopes.push({ scope: 'project', scopeRef: workspaceId })
        }
        const agentId = agentIdOverride?.trim() || session.agent_id
        if (agentId != null && agentId.length > 0) {
          scopes.push({ scope: 'agent', scopeRef: agentId })
        }
      }
    } catch {
      // session 不在 / 表未就绪 → 仅返回 user scope
    }
    return scopes
  }

  /**
   * 记忆检索桥（codex CLI / claude CLI stdio spark_memory MCP 子进程走这条路径）。
   * 与 runFirstTurn 内 claude SDK in-process MCP 的 search_memory 工具行为一致：
   * FTS5+向量 RRF 检索 + 一跳实体扩展。
   */
  async bridgeMemorySearch(params: {
    sessionId: string
    agentId?: string
    query: string
    type?: 'user' | 'feedback' | 'project' | 'reference'
    limit?: number
  }): Promise<{
    hits: Array<{ id: string; name: string; type: string; description: string }>
    related: Array<{ id: string; name: string; type: string; description: string }>
    degraded?: boolean
  }> {
    const scopes = this.resolveMemoryScopesForSession(params.sessionId, params.agentId)
    const settingsRepo = new SettingsRepository(this.db)
    const settingsGet = (c: string, k: string) => settingsRepo.get(c, k)
    const searchRepo = new MemorySearchRepository(this.db)
    const modelService = new ModelService(
      new ModelProfileRepository(this.db),
      new ProviderProfileRepository(this.db),
      settingsGet,
      () => this.activeChatModelBySession.get(params.sessionId) ?? null,
    )
    const embeddingService = new EmbeddingService(modelService, searchRepo, settingsGet)
    const searchService = new MemorySearchService(searchRepo, embeddingService, settingsGet)
    const opts = {
      scopes,
      ...(params.type != null ? { type: params.type } : {}),
      limit: params.limit ?? 8,
    }
    const hits = await searchService.search(params.query, opts)
    if (hits == null) {
      return { hits: [], related: [], degraded: true }
    }
    const hitIds = new Set(hits.map((h) => h.entry.id))
    const relatedMap = new Map<
      string,
      { id: string; name: string; type: string; description: string }
    >()
    try {
      const entityRepo = new MemoryEntityRepository(this.db)
      for (const h of hits.slice(0, 3)) {
        for (const r of entityRepo.findRelated(h.entry.id, 3)) {
          if (!hitIds.has(r.id) && !relatedMap.has(r.id)) {
            relatedMap.set(r.id, {
              id: r.id,
              name: r.name,
              type: r.type,
              description: r.description,
            })
          }
        }
      }
    } catch {
      // entity 表未就绪 → 静默跳过扩展
    }
    return {
      hits: hits.map((h) => ({
        id: h.entry.id,
        name: h.entry.name,
        type: h.entry.type,
        description: h.entry.description,
      })),
      related: [...relatedMap.values()].slice(0, 5),
    }
  }

  /**
   * 记忆正文读取桥（codex CLI / claude CLI stdio spark_memory MCP 子进程用）。
   * 与 claude SDK in-process MCP 的 recall_memory 工具行为一致：读完整 markdown + bumpHit。
   */
  async bridgeMemoryRecall(params: { sessionId: string; id: string }): Promise<{
    content: string
    error?: string
  }> {
    const settingsRepo = new SettingsRepository(this.db)
    const settingsGet = (c: string, k: string) => settingsRepo.get(c, k)
    const repo = new MemoryRepository(this.db)
    // 从 sessionId 解析 workspaceRootPath（recall 读 markdown 文件需要），
    // 并构造该会话允许的 scope 集合（【S1A.2】E7：bridge recall 也要带访问上下文）。
    // scopes 从 session 行派生（user + 首workspace + agent），不信任子进程传参。
    let workspaceRootPath: string | undefined
    const allowedScopes: MemoryScopeFilter[] = [{ scope: 'user', scopeRef: null }]
    try {
      const sessionRepo = new SessionRepository(this.db)
      const session = sessionRepo.get(params.sessionId)
      if (session != null) {
        let workspaceIds: string[] = []
        try {
          workspaceIds = session.workspace_ids_json ? JSON.parse(session.workspace_ids_json) : []
        } catch {
          // ignore
        }
        const workspaceId = workspaceIds[0]
        if (workspaceId != null && workspaceId.length > 0) {
          allowedScopes.push({ scope: 'project', scopeRef: workspaceId })
          const wsRepo = new WorkspaceRepository(this.db)
          const workspace = wsRepo.get(workspaceId)
          workspaceRootPath =
            workspace == null
              ? undefined
              : await ensureSessionWorkspaceRootPath(workspace, params.sessionId)
        }
        const agentId = session.agent_id?.trim()
        if (agentId != null && agentId.length > 0) {
          allowedScopes.push({ scope: 'agent', scopeRef: agentId })
        }
      }
    } catch {
      // ignore → recall 用默认路径（scopes 仅剩 user）
    }
    const store = new MemoryStoreService(undefined, workspaceRootPath)
    const reader = new MemoryReaderService(
      repo,
      store,
      settingsGet,
      null as unknown as MemorySearchService,
    )
    const r = await reader.recall(params.id, {
      allowedScopes,
      caller: `bridge:${params.sessionId}`,
    })
    if (r.error != null) return { content: '', error: r.error }
    return { content: r.content }
  }

  /**
   * 画布工具桥（codex CLI / claude CLI stdio spark_canvas MCP 子进程走这条路径）。
   * 真实画布状态和 renderer IPC 仍由主进程 CanvasHostBridge 持有；这里仅按 sessionId
   * 找到已 attach 的桥并转发工具调用，保持 attach/detach 边界不变。
   */
  async bridgeCanvasToolCall(params: {
    sessionId: string
    toolName: string
    args: unknown
  }): Promise<unknown> {
    if (this.canvasMcpProvider == null) {
      throw new Error('Canvas MCP provider is not configured')
    }
    const canvas = await this.canvasMcpProvider(params.sessionId)
    if (canvas?.callTool == null) {
      throw new Error(`Canvas session ${params.sessionId} is not attached`)
    }
    return canvas.callTool(params.sessionId, params.toolName, params.args)
  }

  /**
   * 解析当前可用的原生技能插件目录列表。
   * 仅当目录存在且含合法 plugin.json 时返回，否则返回 null（回落到 skills_load 工具路径）。
   */
  private resolveNativeSkillPlugins(): string[] | null {
    const dir = this.skillsPluginDir
    if (dir == null) return null
    if (!existsSync(path.join(dir, '.claude-plugin', 'plugin.json'))) return null
    return [dir]
  }

  recoverInterruptedSessions(): { recovered: number } {
    const sessionRepo = new SessionRepository(this.db)
    const eventRepo = new EventRepository(this.db)

    // 回收上次进程残留的、卡在 pending/working 的 team dispatch（设计文档 §15）。
    // 单进程应用启动时不会有真正进行中的 dispatch，因此 now 之前的全部回收。
    try {
      const reclaimed = new TeamDispatchRepository(this.db).markStaleAsFailed(
        new Date().toISOString(),
      )
      if (reclaimed > 0)
        log.info(`Reclaimed ${reclaimed} stale team dispatch(es) after app restart`)
    } catch {
      // 团队功能未启用/表不存在时忽略
    }

    const { sessions } = sessionRepo.list({
      status: 'running',
      includeArchived: true,
      limit: RECOVERY_SESSION_LIMIT,
    })

    let recovered = 0
    for (const session of sessions) {
      if (this.turnRegistry.hasActiveSession(session.id)) continue

      // 断流轮按轮补齐终态（含挂起的 delta 段落定），多轮断流一次修完。
      appendInterruptedTurnEventsForSession(eventRepo, session.id)

      sessionRepo.updateStatus(session.id, 'idle')
      // 中断恢复按 cancelled 收口（与补写的 agent_status cancelled 事件一致）。
      sessionRepo.patchMetadata(session.id, { lastRunOutcome: 'cancelled' })
      this.pendingTurns.delete(session.id)
      this.onApprovalCancel?.(session.id)
      this.emitQueueChanged(session.id)
      recovered += 1
    }

    if (recovered > 0) {
      log.info(`Recovered ${recovered} interrupted running session(s) after app restart`)
    }
    return { recovered }
  }

  /**
   * 僵尸 running 会话的懒恢复：sessions.status='running' 但主进程已无该会话的
   * 任何执行（host executor / starting 过渡 / team dispatch 全部不在）。典型成因：
   * 应用退出或崩溃硬杀执行器、执行器异常死亡、以及启动时 recoverInterruptedSessions
   * 未覆盖到的会话。不修的话渲染端每次打开该会话都显示「运行中」，重放出的消息
   * 永远停留在 streaming（思考/工具日志持续转圈，重开会话也无法恢复）。
   * 在 history / queue / cancel 权威入口做幂等校验：补齐断流轮终态事件、状态落回
   * idle——数据一次治愈、对所有视图生效。判定源与 reconcileSessionExecutionStatus
   * 完全一致（queueSnapshot().running），不会误伤正在执行的会话。
   */
  private reconcileZombieRunningSession(sessionId: string): {
    reconciled: boolean
    appendedTurns: number
  } {
    try {
      if (this.queueSnapshot(sessionId).running) return { reconciled: false, appendedTurns: 0 }
      const sessionRepo = new SessionRepository(this.db)
      const session = sessionRepo.get(sessionId)
      if (session == null || session.status !== 'running') {
        return { reconciled: false, appendedTurns: 0 }
      }
      const eventRepo = new EventRepository(this.db)
      const appended = appendInterruptedTurnEventsForSession(eventRepo, sessionId)
      sessionRepo.updateStatus(sessionId, 'idle')
      // 僵尸会话回收按 cancelled 收口（与补写的 agent_status cancelled 事件一致）。
      sessionRepo.patchMetadata(sessionId, { lastRunOutcome: 'cancelled' })
      this.deferredHostTerminalStatus.delete(sessionId)
      this.emitQueueChanged(sessionId)
      log.info('reconciled zombie running session', {
        sessionId,
        appendedTurns: appended,
      })
      return { reconciled: true, appendedTurns: appended }
    } catch (err) {
      // 权威健康核对失败不能影响历史加载、队列查询或取消主流程。
      log.warn('failed to reconcile zombie running session', {
        sessionId,
        error: err instanceof Error ? err.message : String(err),
      })
      return { reconciled: false, appendedTurns: 0 }
    }
  }

  private recoverAcceptedTurnRequests(): void {
    const repo = new TurnRequestRepository(this.db)
    const sessionRepo = new SessionRepository(this.db)
    const eventRepo = new EventRepository(this.db)
    const sessionsToStart = new Set<string>()
    for (const row of repo.listRecoverable()) {
      if (row.status === 'running') {
        // 执行连续性（Phase 1，方案 §14）：running 不再直接失败——
        // 先把关联 Run 标记为 orphaned，由 Supervisor 启动扫描做恢复规划：
        //   可证明未派发副作用 → 自动 L1 恢复 Turn；否则 needs_attention（恢复中心处理）。
        const run = this.executionSupervisor.getRunByRootTurnIdForRecovery(row.id)
        repo.markFailed(row.id, 'Turn interrupted by application restart')
        if (run != null) {
          log.info('interrupted running turn routed to recovery planning', {
            turnId: row.id,
            runId: run.id,
          })
        } else {
          // 功能开启前的存量 running 请求（无 Run 记录）：保持旧的失败语义。
        }
        continue
      }
      try {
        const payload = JSON.parse(row.payload_json) as PendingTurn
        if (typeof payload.message !== 'string') throw new Error('Invalid turn request payload')
        this.enqueueTurn(row.session_id, {
          ...payload,
          turnId: row.id,
          enqueuedAt: row.created_at,
        })
        sessionsToStart.add(row.session_id)
      } catch (error) {
        repo.markFailed(row.id, error instanceof Error ? error.message : String(error))
      }
    }
    for (const sessionId of sessionsToStart) {
      const session = sessionRepo.get(sessionId)
      if (session?.status === 'error') {
        const rows = eventRepo.queryBySession({
          sessionId,
          eventType: 'agent_status',
          limit: 32,
        }).events
        this.getQueueErrorPauseGate().pause(
          sessionId,
          recoverQueueErrorPause(rows, session.updated_at),
        )
      }
      setTimeout(() => this.startNextQueuedTurn(sessionId), 0)
    }
    // 执行连续性启动扫描：过期租约 → orphaned、恢复规划、媒体任务投影。
    // auto_resume 的 Run 经委托生成恢复 Turn；needs_attention 留给恢复中心。
    try {
      this.executionSupervisor.startupScan({
        replayAcceptedTurn: () => undefined,
      })
    } catch (error) {
      log.warn('execution continuity startup scan failed', {
        error: error instanceof Error ? error.message : String(error),
      })
    }
    // 执行连续性（Phase 3B，方案 §11.1）：恢复 active Goal —— 不再等用户再发消息。
    try {
      this.recoverActiveGoals()
    } catch (error) {
      log.warn('active goal recovery failed', {
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  /**
   * 启动时恢复 active Goal（Phase 3B，方案 §11.1）：
   *   - 为每个 active goal 建/复用 goal Run（迭代水位 = 已提交 step / progressLog）；
   *   - spark-loop 且无中断迭代 → 重新泵迭代（预算计数来自持久 progressLog，不重复计）；
   *   - 存在中断迭代（迭代 turn Run 非终态）→ goal Run 标 needs_attention，
   *     由恢复中心处理迭代后再继续（不自动叠加新一轮迭代）。
   *   - paused/stopped_by_budget/pending_contract 只登记 Run，不自动泵（用户显式恢复）。
   */
  private recoverActiveGoals(): void {
    if (!this.executionSupervisor.config.enabled) return
    const repo = new GoalRepository(this.db)
    for (const goal of repo.listActiveGoals()) {
      try {
        const run = this.executionSupervisor.ensureGoalRun({
          goalId: goal.id,
          sessionId: goal.sessionId,
          objective: goal.objective,
          mode: goal.mode,
        })
        if (run == null) continue
        const hasInterruptedIteration = this.executionSupervisor.hasNonTerminalChildRuns(run.id)
        if (hasInterruptedIteration) {
          this.executionSupervisor.markGoalRunNeedsAttention(goal.id, 'goal_iteration_interrupted')
          log.info('active goal awaits recovery of interrupted iteration', {
            goalId: goal.id,
            sessionId: goal.sessionId,
          })
          continue
        }
        if (
          goal.status === 'active' &&
          goal.mode === 'spark-loop' &&
          // 与 turn/media 同口径：goal 自动恢复受 autoRecoveryKinds 白名单灰度控制
          //（方案 §14-Phase 4）；不在白名单时登记 Run 但不自动泵，用户经恢复中心/对话继续。
          this.executionSupervisor.config.autoRecoveryKinds.includes('goal')
        ) {
          log.info('active goal resumed at startup', {
            goalId: goal.id,
            sessionId: goal.sessionId,
            committedIterations: goal.progressLog.length,
          })
          void this.startGoalLoop(goal.sessionId)
        }
      } catch (error) {
        log.warn('goal recovery entry failed', {
          goalId: goal.id,
          error: error instanceof Error ? error.message : String(error),
        })
      }
    }
  }

  async createSession(
    params: {
      providerProfileId: string
      modelId?: string
      agentId?: string
      agentAdapter?: AgentAdapterKind
      permissionMode?: SessionPermissionMode
      chatMode?: SessionChatMode
      reasoningEffort?: SparkReasoningEffort
      fastMode?: boolean
      debugMode?: boolean
      cliSparkOverride?: CliSparkOverride | null
      title?: string
      workspaceId?: string
      workflowBinding?: SessionWorkflowBindingCreate
      /**
       * WorkflowSessionLauncher 内部启动来源：跳过面向用户的挂载 Preflight
       * （launcher 已自行校验），并把启动入口原子写入会话元数据供 Run 审计。
       * 仅限服务端内部调用，不经 session:create IPC 暴露。
       */
      workflowBindingSource?: 'editor-test' | 'tool-package'
    },
    dispatch?: { sessionId: string; dispatchFingerprint: string; origin?: 'scheduled-task' },
  ): Promise<SessionCreateResponse> {
    const sessionRepo = new SessionRepository(this.db)
    const id = dispatch?.sessionId ?? crypto.randomUUID()
    if (params.workspaceId != null) {
      const workspace = new WorkspaceRepository(this.db).get(params.workspaceId)
      if (workspace != null) await ensureSessionWorkspaceRootPath(workspace, id)
    }
    const agent = this.resolveAgent(params.agentId)
    assertSessionWorkflowBindingCreationReady(this.db, params.workflowBinding, agent.id, {
      scheduledTaskSession: dispatch?.origin === 'scheduled-task',
      ...(params.workflowBindingSource != null
        ? { launchSource: params.workflowBindingSource }
        : {}),
    })
    const row = createSessionAndBindingAtomically({
      db: this.db,
      binding: params.workflowBinding,
      createSession: () =>
        sessionRepo.create({
          id,
          kind: 'agent',
          title: params.title?.trim() || '新会话',
          status: 'idle',
          projectId: params.workspaceId ?? 'default',
          workspaceIds: params.workspaceId != null ? [params.workspaceId] : [],
          providerProfileId: params.providerProfileId ?? agent.providerProfileId ?? '',
          ...(params.modelId !== undefined
            ? { modelId: params.modelId }
            : agent.modelId != null
              ? { modelId: agent.modelId }
              : {}),
          agentId: agent.id,
          agentAdapter: params.agentAdapter ?? normalizeAgentAdapter(agent.agentAdapter),
          permissionMode: params.permissionMode ?? normalizePermissionMode(agent.permissionMode),
          ...(params.chatMode !== undefined ? { chatMode: params.chatMode } : {}),
          reasoningEffort:
            params.reasoningEffort ?? normalizeReasoningEffort(agent.reasoningEffort),
        }),
      applyMetadata: (created) => {
        if (dispatch != null) {
          sessionRepo.patchMetadata(created.id, {
            dispatchFingerprint: dispatch.dispatchFingerprint,
          })
        }
        if (params.debugMode !== undefined) {
          sessionRepo.patchMetadata(created.id, { debugMode: params.debugMode })
        }
        if (params.fastMode !== undefined) {
          sessionRepo.patchMetadata(created.id, { fastMode: params.fastMode })
        }
        if (params.cliSparkOverride !== undefined) {
          sessionRepo.patchMetadata(created.id, {
            cliSparkOverride: normalizeCliSparkOverride(params.cliSparkOverride),
          })
        }
        if (params.workflowBindingSource != null) {
          sessionRepo.patchMetadata(created.id, {
            workflowLaunchSource: params.workflowBindingSource,
          })
        }
      },
    })
    const { session } = await this.updateSession({ sessionId: row.id })
    return { sessionId: row.id as SessionId, createdAt: row.created_at, session }
  }

  /** 装配层注入梦境整理触发器（/dream 命令；透传给命令控制器，见其说明） */
  setCommandDreamRunner(fn: import('./session/session-commands.js').DreamRunnerFn | null): void {
    this.commandController.setDreamRunner(fn)
  }

  async executeCommand(params: { sessionId: string; message: string }): Promise<
    | {
        isCommand: true
        result: { success: boolean; message: string; data?: Record<string, unknown> }
      }
    | { isCommand: false }
  > {
    return this.commandController.executeCommand(params)
  }

  async executeCommandAsEvents(
    params: {
      sessionId: string
      message: string
      attachments?: SessionAttachment[]
      sessionReferences?: SessionReferenceInput[]
    } & SessionRuntimePatch,
  ): Promise<{
    isCommand: boolean
    forwardToAgent?: boolean
    started?: boolean
    queued?: boolean
  }> {
    // 会话有活跃执行（executor loop / team dispatch / starting 过渡态）时，命令作为
    // 命令 turn 进入会话队列，等当前 turn 结束后由 startNextQueuedTurn 出队执行——
    // 与普通消息的排队语义一致。goal 生命周期控制命令豁免（排队等目标结束 =
    // pause 永不生效，见 isGoalControlCommand）。
    if (
      !isGoalControlCommand(params.message) &&
      (this.hasActiveSessionExecution(params.sessionId) ||
        this.turnRegistry.isSessionStarting(params.sessionId))
    ) {
      // makePendingTurn 的参数面服务于普通 turn；命令 turn 字段少，直接构造
      // （attachments/sessionReferences 归一化规则与 dispatchTurn 保持一致）。
      const commandAttachments = normalizeTurnAttachments(params.attachments)
      const commandReferences = params.sessionReferences?.slice(0, 10) ?? []
      const commandRuntimePatch = getRuntimePatch(params)
      const commandTurn: PendingTurn = {
        turnId: crypto.randomUUID(),
        message: params.message,
        enqueuedAt: new Date().toISOString(),
        isCommandTurn: true,
        ...(commandRuntimePatch != null ? { runtimePatch: commandRuntimePatch } : {}),
        ...(commandAttachments != null ? { attachments: commandAttachments } : {}),
        ...(commandReferences.length > 0 ? { sessionReferences: commandReferences } : {}),
      }
      this.enqueueTurn(params.sessionId, commandTurn)
      return { isCommand: true, forwardToAgent: false, queued: true }
    }
    const runtimePatch = getRuntimePatch(params)
    applySessionRuntimePatch(new SessionRepository(this.db), params.sessionId, runtimePatch)
    return this.commandController.executeCommandAsEvents({
      sessionId: params.sessionId,
      message: params.message,
      ...(params.attachments != null ? { attachments: params.attachments } : {}),
      ...(params.sessionReferences != null ? { sessionReferences: params.sessionReferences } : {}),
      ...(runtimePatch != null ? { runtimePatch } : {}),
    })
  }

  listCommands(sessionId?: string): CommandListItem[] {
    return this.commandController.listCommands(sessionId)
  }

  /** 列出会话工作区项目技能目录扫描到的项目级技能（供 skill:list 附带返回）。 */
  listProjectSkills(sessionId: string): ProjectSkillSummaryItem[] {
    return this.commandController.listProjectSkills(sessionId)
  }

  // ── SessionCommandHost 窄回调（P1-W3-S2 命令系统迁出）───

  clearSessionEventSequencer(sessionId: string): void {
    this.eventSequencer.clear(sessionId)
  }

  reserveEventSeqs(sessionId: string, eventRepo: EventRepository, count: number): number {
    return this.eventSequencer.reserve(sessionId, eventRepo, count)
  }

  persistAndPublishCommandEvents(eventRepo: EventRepository, events: AgentEvent[]): void {
    persistAndPublishAgentEvents(eventRepo, events, this.onEvent)
  }

  notifySessionRenamed(sessionId: string, title: string): void {
    this.onSessionRenamed?.(sessionId, title)
  }

  getMcpStatusSummary(): Array<{
    id: string
    name: string
    enabled: boolean
    connected: boolean
    toolCount: number
    error?: string
  }> {
    return this.mcpService.listServers().map((server) => ({
      id: server.id,
      name: server.name,
      enabled: server.enabled,
      ...this.mcpService.getServerStatus(server.id),
    }))
  }

  hasActiveTurnLoop(sessionId: string): boolean {
    return this.turnRegistry.hasActiveSession(sessionId)
  }

  startCommandFollowUpTurn(params: {
    sessionId: string
    message: string
    attachments?: SessionAttachment[]
    skillId?: string
    skillParams?: Record<string, unknown>
    runtimePatch?: SessionRuntimePatch
  }): Promise<{ started: boolean }> {
    return this.sendTurn({
      ...COMMAND_FOLLOW_UP_TURN_PRESENTATION,
      sessionId: params.sessionId,
      message: params.message,
      ...(params.attachments != null ? { attachments: params.attachments } : {}),
      ...(params.skillId != null ? { skillId: params.skillId } : {}),
      ...(params.skillParams != null ? { skillParams: params.skillParams } : {}),
      ...(params.runtimePatch ?? {}),
    })
  }

  async sendTurn(params: SendTurnParams): Promise<{ turnId: string; started: boolean }> {
    return this.dispatchTurn(params, false)
  }

  async submitTurn(
    params: SendTurnParams,
    options: { startAfter?: Promise<unknown>; onAccepted?: (turnId: string) => void } = {},
  ): Promise<{ turnId: string; accepted: true; started: boolean }> {
    const result = await this.dispatchTurn(params, true, options.startAfter, options.onAccepted)
    return { ...result, accepted: true }
  }

  private async dispatchTurn(
    params: SendTurnParams,
    durable: boolean,
    startAfter?: Promise<unknown>,
    onAccepted?: (turnId: string) => void,
  ): Promise<{ turnId: string; started: boolean }> {
    if (this.disposing) throw new Error('Session service is shutting down')
    const { sessionId, message, skillId, skillParams, mentionAgentId, invocationObserver } = params
    const userMessagePresentation = pickUserMessagePresentation(params)
    const attachments = normalizeTurnAttachments(params.attachments)
    const runtimePatch = getRuntimePatch(params)
    const sessionReferences = params.sessionReferences?.slice(0, 10) ?? []
    const turnId = crypto.randomUUID()
    const isVisibleUserTurn = userMessagePresentation.userMessageVisibility !== 'hidden'
    const pausedQueue = isVisibleUserTurn
      ? this.getQueueErrorPauseGate().getPause(
          sessionId,
          this.pendingTurns.get(sessionId)?.length ?? 0,
        )
      : null
    if (isVisibleUserTurn) {
      // A new visible user turn supersedes any pending internal continuation.
      this.resetTeamDispatchAutoContinuation(sessionId)
      this.removeQueuedTeamDispatchAutoContinuations(sessionId)
    }
    // 团队配置随 turn 提交时，写入 session.metadata.team（startTurn 以此为单一真相源，
    // 无需穿过排队路径）。
    if (params.teamConfig != null) {
      new SessionRepository(this.db).patchMetadata(sessionId, { team: params.teamConfig })
    }
    if (params.cliSparkOverride !== undefined) {
      new SessionRepository(this.db).patchMetadata(sessionId, {
        cliSparkOverride: normalizeCliSparkOverride(params.cliSparkOverride),
      })
    }
    // 用户提交新 turn = 已对计划做出响应（批准/继续提问/拒绝后再次发送）。
    // 解除 plan 审批闸门，让被阻塞的队列后续可以恢复自动起跑。
    this.pendingPlanApprovals.delete(sessionId)
    const pendingTurn = this.makePendingTurn(
      turnId,
      message,
      runtimePatch,
      skillId,
      skillParams,
      attachments,
      mentionAgentId,
      userMessagePresentation,
      sessionReferences.length > 0 ? sessionReferences : undefined,
    )
    const collaboration =
      sessionReferences.length > 0 ? new SessionCollaborationRepository(this.db) : null
    const turnRequestRepository = durable ? new TurnRequestRepository(this.db) : null
    const resumedErrorQueue = pausedQueue != null
    if (resumedErrorQueue) {
      // Re-snapshot the already accepted queue before accepting the new user turn. If this write
      // fails, the pause remains in place and no orphaned retry request is created.
      this.rebaseQueuedRuntimeSelection(sessionId, runtimePatch)
    }
    // Reference attachment and durable acceptance form one database boundary.
    // A bad reference or a failed turn-request insert therefore leaves neither
    // a partial authorization nor an orphaned accepted turn behind.
    const persistTurn = () => {
      if (collaboration != null) {
        collaboration.attachReferencesInTransaction({
          references: sessionReferences.map((reference) => ({
            targetSessionId: sessionId,
            sourceSessionId: reference.sourceSessionId,
            ...(reference.snapshotSeq !== undefined ? { snapshotSeq: reference.snapshotSeq } : {}),
            actor: 'user' as const,
          })),
        })
      }
      if (turnRequestRepository != null) {
        const request = {
          id: turnId,
          sessionId,
          payloadJson: JSON.stringify(pendingTurn),
          createdAt: pendingTurn.enqueuedAt,
        }
        // A few lightweight SessionService tests provide a repository double
        // that predates createInTransaction; keep that double compatible while
        // the real repository remains atomic in production.
        if (typeof turnRequestRepository.createInTransaction === 'function') {
          turnRequestRepository.createInTransaction(request)
        } else {
          turnRequestRepository.create(request)
        }
        // Persist dispatch's idempotency receipt in the turn acceptance transaction.
        onAccepted?.(turnId)
        // 执行连续性（Phase 1）：与 turn_request 同事务登记 execution_run，
        // 保证 accepted 之后强杀不丢任务（RPO 0）。
        try {
          const session = new SessionRepository(this.db).get(sessionId)
          const runtimeKind =
            params.agentAdapter != null
              ? this.resolveContinuityRuntimeKind(params.agentAdapter)
              : session != null
                ? this.resolveContinuityRuntimeKind(
                    normalizeAgentAdapter(session.agent_adapter as AgentAdapterKind | null),
                  )
                : 'claude'
          this.executionSupervisor.ensureTurnRun({
            turnId,
            sessionId,
            runtimeKind,
            runtimeBinding: {
              engine: runtimeKind,
              ...(session?.provider_profile_id != null && session.provider_profile_id !== ''
                ? { providerProfileId: session.provider_profile_id }
                : {}),
              ...(session?.model_id != null ? { modelId: session.model_id } : {}),
            },
            inputRef: `turn_request:${turnId}`,
          })
        } catch (error) {
          // Run 登记失败不阻断用户消息接受（turn_request 已是接受边界）。
          log.warn('execution run registration failed', {
            turnId,
            error: error instanceof Error ? error.message : String(error),
          })
        }
      }
    }
    if (collaboration != null || turnRequestRepository != null) {
      const database = this.db as unknown as {
        raw?: { transaction?: (work: () => void) => () => void }
      }
      if (typeof database.raw?.transaction === 'function') database.raw.transaction(persistTurn)()
      else persistTurn()
    }
    // Hook V2：Turn 注册持久化完成后发射 turn.started（turnId 确定性事件 ID）。
    this.hookLifecycleBridge?.turnStarted(sessionId, turnId)
    if (resumedErrorQueue) {
      this.getQueueErrorPauseGate().resolve(sessionId)
      new SessionRepository(this.db).updateStatus(sessionId, 'idle')
      this.emitQueueChanged(sessionId)
    }
    const enqueueDispatchedTurn = (): void => {
      this.enqueueTurn(
        sessionId,
        pendingTurn,
        resumedErrorQueue && params.resumePausedQueue === true ? 'front' : 'back',
      )
    }
    const currentGoal = new GoalRepository(this.db).getCurrent(sessionId)
    // spark-loop 目标活跃时用户消息入队，由下一轮迭代排空注入（drainQueuedUserTurnsForGoalIteration）。
    // codex-native 目标由 codex 侧自驱循环，Spark 不泵迭代——用户消息按普通流程执行
    // （若恰有 turn 在跑会落入下方 hasActiveSessionExecution 的常规排队，turn 结束即排空）。
    const goalOwnsDispatch = currentGoal?.status === 'active' && currentGoal.mode === 'spark-loop'
    if (goalOwnsDispatch || this.pendingUserQuestionGate.isBlocked(sessionId)) {
      enqueueDispatchedTurn()
      // goal 仍 active 但会话已无任何执行在跑（中断/异常释放后）：迭代 turn 这个
      // 排水泵已不存在，入队消息会永久滞留（表现为中断后发"继续"无响应）。
      // 入队后补一次泵：spark-loop 由 startGoalLoop 把刚入队的消息注入下一轮迭代；
      // goal 已失效时 continueGoalOrQueue 退化为普通队列排空。仅 goal 分支需要——
      // question gate 的解除路径自带起跑；starting 过渡态由 startTurn 收尾链接续。
      if (
        goalOwnsDispatch &&
        !this.pendingUserQuestionGate.isBlocked(sessionId) &&
        !this.hasActiveSessionExecution(sessionId) &&
        !this.turnRegistry.isSessionStarting(sessionId)
      ) {
        void this.continueGoalOrQueue(sessionId)
      }
      return { turnId, started: false }
    }

    if (this.hasActiveSessionExecution(sessionId)) {
      if (params.interruptActive === true) {
        // 显式中断当前 loop（与 sendQueuedTurnNow 同模式），让批准消息立即起跑，
        // 不再依赖上一个 plan turn 的 finally 兜底（时机不可控，会被用户感知为"卡住"）。
        const loop = this.turnRegistry.executorFor(sessionId)
        const eventRepo = new EventRepository(this.db)
        const interruptedTurnId =
          this.turnRegistry.runningTurnId(sessionId) ??
          getLatestTurnIdFromEvents(eventRepo, sessionId)
        this.turnRegistry.markTurnCancelled(interruptedTurnId)
        this.onApprovalCancel?.(sessionId)
        // 仅收本会话的 team dispatch（原为 cancelAll，会误伤其他会话的协作）
        this.teamDispatchService?.cancelBySession(sessionId)
        loop?.cancel()
        this.turnRegistry.forceRelease(sessionId, interruptedTurnId)
        this.emitAndPersist(
          sessionId,
          interruptedTurnId,
          createUserCancelledTurnEvent(sessionId, interruptedTurnId),
          eventRepo,
        )
        const interruptRepo = new SessionRepository(this.db)
        interruptRepo.updateStatus(sessionId, 'idle')
        // 显式中断（插队/停止）按 cancelled 收口（与补发的 cancelled 事件一致）。
        interruptRepo.patchMetadata(sessionId, { lastRunOutcome: 'cancelled' })
      } else {
        enqueueDispatchedTurn()
        return { turnId, started: false }
      }
    }

    if (durable) {
      enqueueDispatchedTurn()
      const scheduleStart = () => setTimeout(() => this.startNextQueuedTurn(sessionId), 0)
      if (startAfter == null) {
        scheduleStart()
      } else {
        void startAfter
          .catch((error) => {
            log.warn('Turn workspace preparation failed; runtime preflight will report the error', {
              sessionId,
              turnId,
              error: error instanceof Error ? error.message : String(error),
            })
          })
          .finally(scheduleStart)
      }
      return { turnId, started: true }
    }

    try {
      await this.startTurn(
        sessionId,
        turnId,
        message,
        userMessagePresentation,
        runtimePatch,
        skillId,
        skillParams,
        attachments,
        mentionAgentId,
        invocationObserver,
        false,
        sessionReferences.length > 0 ? sessionReferences : undefined,
      )
    } catch (error) {
      this.handleQueuedTurnStartFailure(sessionId, pendingTurn, error)
      throw error
    }
    return { turnId, started: true }
  }

  private async startTurn(
    sessionId: string,
    turnId: string,
    message: string,
    userMessagePresentation?: UserMessagePresentation,
    runtimePatch?: SessionRuntimePatch,
    skillId?: string,
    skillParams?: Record<string, unknown>,
    attachments?: SessionAttachment[],
    mentionAgentId?: string,
    invocationObserver?: (snapshot: SDKInvocationSnapshot) => void,
    /** true = 派发额度续跑的内部 turn；进入队列时必须保留该标记。 */
    isTeamDispatchAutoContinuation = false,
    sessionReferences?: SessionReferenceInput[],
  ): Promise<void> {
    if (this.hasActiveSessionExecution(sessionId)) {
      this.enqueueTurn(
        sessionId,
        this.makePendingTurn(
          turnId,
          message,
          runtimePatch,
          skillId,
          skillParams,
          attachments,
          mentionAgentId,
          userMessagePresentation,
          sessionReferences,
          isTeamDispatchAutoContinuation,
        ),
      )
      return
    }
    // 全局并发上限兜底：startNextQueuedTurn 已有检查，但 sendTurn（非 durable 路径）、
    // 命令 follow-up、goal 迭代等直接调 startTurn 的路径会绕过它。这里统一拦截，
    // 超限时入队等待槽位释放（continueGoalOrQueue → schedulePendingQueuesGlobally 会重新调度）。
    //
    // goal 迭代不受误伤：它在该 session 的 turn 刚结束（activeLoops 已删、释放一个槽位）
    // 后发起，此时全局数 = max-1，不会触发这个检查。
    const existingStartingTurnId = this.turnRegistry.getStartingTurnId(sessionId)
    const ownsExistingStartingTurn = existingStartingTurnId === turnId
    const inflightSessions =
      this.turnRegistry.inflightSessionCount() - (ownsExistingStartingTurn ? 1 : 0)
    if (inflightSessions >= this.maxConcurrentSessions) {
      this.enqueueTurn(
        sessionId,
        this.makePendingTurn(
          turnId,
          message,
          runtimePatch,
          skillId,
          skillParams,
          attachments,
          mentionAgentId,
          userMessagePresentation,
          sessionReferences,
          isTeamDispatchAutoContinuation,
        ),
      )
      return
    }

    if (existingStartingTurnId != null && existingStartingTurnId !== turnId) {
      this.enqueueTurn(
        sessionId,
        this.makePendingTurn(
          turnId,
          message,
          runtimePatch,
          skillId,
          skillParams,
          attachments,
          mentionAgentId,
          userMessagePresentation,
          sessionReferences,
          isTeamDispatchAutoContinuation,
        ),
      )
      return
    }
    const ownsStartingTurn = existingStartingTurnId == null
    if (ownsStartingTurn) {
      this.turnRegistry.beginStarting(sessionId, turnId)
    }

    try {
      await this.startTurnExecution(
        sessionId,
        turnId,
        message,
        runtimePatch,
        skillId,
        skillParams,
        attachments,
        mentionAgentId,
        invocationObserver,
        userMessagePresentation,
        sessionReferences,
      )
    } finally {
      if (ownsStartingTurn && this.turnRegistry.getStartingTurnId(sessionId) === turnId) {
        this.turnRegistry.finishStarting(sessionId, turnId)
        if (!this.turnRegistry.hasActiveSession(sessionId)) this.startNextQueuedTurn(sessionId)
      }
    }
  }

  private async startTurnExecution(
    sessionId: string,
    turnId: string,
    message: string,
    runtimePatch?: SessionRuntimePatch,
    skillId?: string,
    skillParams?: Record<string, unknown>,
    attachments?: SessionAttachment[],
    mentionAgentId?: string,
    invocationObserver?: (snapshot: SDKInvocationSnapshot) => void,
    userMessagePresentation?: UserMessagePresentation,
    sessionReferences?: SessionReferenceInput[],
  ): Promise<void> {
    const sessionRepo = new SessionRepository(this.db)
    const providerRepo = new ProviderProfileRepository(this.db)
    const eventRepo = new EventRepository(this.db)
    // 单轮 wiki 注入记账按 turn 归零（总闸防的是"单轮失控"，不跨轮累计）
    resetTurnWikiBudget(sessionId)
    // 吞吐口径落库（turn_perf_metrics，每 turn 一行）：provider/model 在下方解析，
    // 回调触发（终态）时闭包变量已定值；写入失败不阻塞事件流（非致命）。
    // 显式 undefined 初始化：变量在模型定值处唯一一次覆盖（闭包在终态时读取）。
    let effectiveRuntimeModelId: string | undefined = undefined
    const runtimeMetrics = new TurnRuntimeMetricsTracker({
      emit: (metrics) => {
        this.emitAndPersist(
          sessionId,
          turnId,
          {
            id: crypto.randomUUID(),
            type: 'turn_runtime_metrics',
            sessionId,
            turnId,
            timestamp: new Date().toISOString(),
            seq: 0,
            metrics,
          },
          eventRepo,
        )
      },
      onFinalized: (summary) => {
        try {
          new TurnPerfRepository(this.db).recordFinal({
            sessionId,
            turnId,
            providerId: effectiveRuntimeProviderProfileId ?? 'unknown',
            modelId: effectiveRuntimeModelId ?? session.model_id ?? 'unknown',
            terminalStatus: summary.terminalStatus,
            ttftMs: summary.requestToFirstOutputMs,
            streamActiveMs: summary.streamActiveMs,
            turnDurationMs: summary.turnDurationMs,
            outputTokens: summary.outputTokens,
            outputTokensPerSecond: summary.outputTokensPerSecond,
          })
        } catch (err) {
          log.warn('failed to persist turn perf metrics', { sessionId, turnId, error: err })
        }
      },
    })

    applySessionRuntimePatch(sessionRepo, sessionId, runtimePatch)

    const session = sessionRepo.findByIdOrFail(sessionId)
    const turnRuntimeSelection = captureTurnRuntimeSelectionSnapshot(session)
    const automation = getAutomationMetadata(session.metadata_json)
    // ── Mention 路由：解析"实际执行 turn 的 agent"。
    // mentionAgentId 必须命中当前会话团队成员（hostAgentId 等同未指定，回退主循环）。
    const sessionTeamConfig = readSessionTeamConfig(session)
    const isMentionTurn =
      mentionAgentId != null &&
      sessionTeamConfig?.enabled === true &&
      mentionAgentId !== sessionTeamConfig.hostAgentId &&
      sessionTeamConfig.memberAgentIds.includes(mentionAgentId)
    const agent = isMentionTurn
      ? this.resolveAgent(mentionAgentId)
      : this.resolveAgent(session.agent_id)
    // 团队 Host 的实际配置优先于会话里上一次单 Agent 的运行时快照；没有配置的字段再回落到会话值。
    const runtimeAgent =
      !isMentionTurn && sessionTeamConfig?.enabled === true
        ? (new AgentRepository(this.db).get(sessionTeamConfig.hostAgentId) ?? agent)
        : agent
    let workflow =
      runtimeAgent.workflowId != null
        ? new WorkflowRepository(this.db).get(runtimeAgent.workflowId)
        : null
    let workflowGraph = workflow != null ? normalizeWorkflowGraph(workflow.graph) : undefined
    let workflowMembers =
      workflowGraph != null ? this.resolveWorkflowMembers(workflowGraph, agent) : []
    let enabledWorkflowWorkerIds = new Set(workflowMembers.map((member) => member.id))
    // Provider / model：会话运行时是普通 turn 的唯一权威，保证 UI 当前选择与实际执行一致。
    // Agent 绑定只用于 @mention、团队 Host，或旧会话缺少 provider 时的兼容兜底。
    const explicitProviderProfileId = isMentionTurn
      ? undefined
      : runtimePatch?.providerProfileId?.trim()
    const sessionProviderProfileId = session.provider_profile_id?.trim()
    const runtimeAgentSelectionTakesPrecedence =
      isMentionTurn || sessionTeamConfig?.enabled === true
    const runtimeAgentProviderProfileId = runtimeAgent.providerProfileId?.trim()
    const runtimeAgentProviderIsStale =
      !isMentionTurn &&
      (runtimeAgentSelectionTakesPrecedence || !sessionProviderProfileId) &&
      runtimeAgentProviderProfileId != null &&
      runtimeAgentProviderProfileId.length > 0 &&
      providerRepo.get(runtimeAgentProviderProfileId) == null
    const availableRuntimeAgentProviderProfileId = runtimeAgentProviderIsStale
      ? undefined
      : runtimeAgentProviderProfileId
    if (runtimeAgentProviderIsStale) {
      log.warn('agent provider profile is missing; falling back to session provider', {
        sessionId,
        agentId: runtimeAgent.id,
        providerProfileId: runtimeAgentProviderProfileId,
        fallbackProviderProfileId: session.provider_profile_id,
      })
    }
    const effectiveProviderProfileId =
      explicitProviderProfileId ||
      (runtimeAgentSelectionTakesPrecedence
        ? availableRuntimeAgentProviderProfileId || sessionProviderProfileId
        : sessionProviderProfileId || availableRuntimeAgentProviderProfileId)
    if (effectiveProviderProfileId == null) {
      throw new Error(`Session ${sessionId} has no provider profile`)
    }

    const existingEventCount = eventRepo.countBySession(sessionId)
    // Team Mode：构造 agentId→displayName 映射，让 conversation history 把 team_member_message
    // 也纳入历史（每条 member 发言前缀 [<name>]）。Mention 路径继承上下文的关键步骤。
    const agentNameById: Record<string, string> = {}
    if (sessionTeamConfig?.enabled === true) {
      const agentRepo = new AgentRepository(this.db)
      const hostAgent = agentRepo.get(sessionTeamConfig.hostAgentId)
      if (hostAgent != null) agentNameById[hostAgent.id] = hostAgent.name
      for (const memberId of sessionTeamConfig.memberAgentIds) {
        const m = agentRepo.get(memberId)
        if (m != null) agentNameById[m.id] = m.name
      }
    }
    // W1.1b：history 加载延后到 sdkResume 判定后，避免 SDK resume 路径下重复摘要写入。
    // 远程创建的会话标题带「 · 远程创建」后缀，派生时一并保留（见 withRemoteCreatedTitleSuffix）。
    const shouldGenerateSessionTitle =
      existingEventCount === 0 &&
      userMessagePresentation?.userMessageVisibility !== 'hidden' &&
      shouldDeriveSessionTitleOrRemote(session.title)
    if (shouldGenerateSessionTitle) {
      const derivedTitle = withRemoteCreatedTitleSuffix(
        session.title,
        deriveSessionTitle(resolveUserMessageDisplayText(userMessagePresentation, message)),
      )
      sessionRepo.updateTitle(sessionId, derivedTitle)
      this.onSessionRenamed?.(sessionId, derivedTitle)
    }
    const authoritativeUserMessage = createAuthoritativeUserMessageEvent({
      sessionId,
      turnId,
      message,
      ...(attachments != null ? { attachments } : {}),
      ...(sessionReferences != null ? { sessionReferences } : {}),
      ...(userMessagePresentation != null ? { presentation: userMessagePresentation } : {}),
    })
    const userMessageAlreadyPersisted = authoritativeUserMessage != null
    if (authoritativeUserMessage != null) {
      this.emitAndPersist(sessionId, turnId, authoritativeUserMessage, eventRepo)
    }
    let effectiveRuntimeProviderProfileId = effectiveProviderProfileId
    const explicitModelId = isMentionTurn ? undefined : runtimePatch?.modelId?.trim()
    const loadProvider = (providerProfileId: string) => {
      const row = providerRepo.get(providerProfileId)
      if (row == null) {
        throw new Error(
          `会话绑定的渠道已不存在（id=${providerProfileId}），可能已被删除。请在会话中重新选择渠道后重试。`,
        )
      }
      if (row.enabled === 0) {
        throw new Error(
          `会话绑定的渠道「${row.name}」已被停用，请在渠道管理中启用它，或在会话中切换其他渠道。`,
        )
      }
      return row
    }
    // 旧 Auto Router 伪 provider（魔法 id）已下线：引用它的存量会话回退默认渠道，
    // 保证轮次可继续执行（配置废弃策略见 todo/2026-09-21 AutoRouter 重构方案 3.6）。
    if (isLegacyAutoRouterProviderId(effectiveRuntimeProviderProfileId)) {
      const fallbackRow = resolveLegacyRouterFallbackProviderRow(providerRepo.listAll())
      log.warn('legacy auto-router provider fell back to default provider', {
        sessionId,
        turnId,
        oldProviderId: effectiveRuntimeProviderProfileId,
        fallbackProviderId: fallbackRow?.id ?? null,
      })
      if (fallbackRow == null) {
        throw new Error(
          '原 Auto Router 已下线，且当前没有可用的默认渠道；请在渠道管理中选择模型后重试',
        )
      }
      effectiveRuntimeProviderProfileId = fallbackRow.id
    }
    let provider: ProviderProfileRow
    let isLocalCli: boolean

    let config: {
      defaultModel?: string
      model?: string
      modelIds?: string[]
      apiEndpoint?: string
      /** 渠道声明的 apiEndpoint 是完整请求地址：执行链路跳过自动拼裁，原样请求。 */
      apiEndpointFullUrl?: boolean
      maxTokens?: number
      temperature?: number
      /** 'chat' (default, chat.completions) or 'responses' (OpenAI Responses API; Codex models) */
      codexApiKind?: 'chat' | 'responses'
      supportsMillionContext?: boolean
      contextWindow?: number
      modelContextWindows?: Record<string, number>
      /** 模型级设置覆盖（推理默认/选择器显隐）；模型级上下文见 modelContextWindows。 */
      modelSettings?: Record<string, ProviderModelSettingStored>
      modelType?: 'image' | 'text' | 'multimodal' | 'voice' | 'video'
      haikuModel?: string
      sonnetModel?: string
      opusModel?: string
      /** SDK resume 灰度开关（默认关）：显式 true 时允许第三方 Anthropic 兼容端点续会话。 */
      sdkResumeOptIn?: boolean
    }
    let model: string

    // AutoRouter（重构版）：provider 为 router 行（provider_type='auto-router'）时，
    // 先由分流器模型分析当轮任务强度，再原地替换为对应强度执行器的渠道与模型。
    // 四变量（id/provider/config/model）同步替换：下游标题精炼/分支名/性能统计/
    // 记忆抽取回退拿到的均为具体执行器。router 会话 modelId 恒为空（分流器决定执行模型）。
    let autoRouterTierModels: { haiku: string; sonnet: string; opus: string } | null = null
    // router 执行器显式配置的推理强度（非空时覆盖会话 reasoning_effort，见下方
    // effectiveReasoningEffort 的推导说明）。
    let autoRouterReasoningEffort: SparkReasoningEffort | null = null
    // decomposed 模式（Phase 3）：分流器判定可拆分时，为每个子任务合成一次性强度
    // worker（直接绑定该强度执行器，不经过 router 行 → 成员侧不再二次分流），
    // 并入本轮派发花名册，Host 经 agent_dispatch / agent_dispatch_batch 自主派发。
    let autoRouterSubtaskWorkers: AgentItem[] = []
    let autoRouterDispatchPrompt: string = ''
    {
      provider = loadProvider(effectiveRuntimeProviderProfileId)
      let autoRouterRouting: AutoRouterRouteResult | null = null
      if (provider.provider_type === AUTO_ROUTER_PROVIDER_TYPE) {
        // 会话引擎信号（adapterMismatch 判定）：这里只传会话自身的原始 adapter /
        // chat_mode，不做 engine-kinds 兜底推导——router 行没有渠道 protocol 可依，
        // 由 routeAutoRouterTurn 在解析出 router 声明引擎后统一推导（P5 修正）。
        const autoRouterOutcome = await this.routeAutoRouterTurn({
          routerRow: provider,
          sessionId,
          turnId,
          message,
          eventCount: existingEventCount,
          sessionAdapterValue: isMentionTurn
            ? (agent.agentAdapter ?? session.agent_adapter)
            : sessionTeamConfig?.enabled === true
              ? runtimeAgent.agentAdapter
              : session.agent_adapter,
          sessionChatMode: session.chat_mode,
          isTurnCancelled: () => this.turnRegistry.isTurnCancelled(turnId),
          eventRepo,
        })
        autoRouterRouting = autoRouterOutcome.routing
        autoRouterTierModels = autoRouterOutcome.tierModels
        autoRouterReasoningEffort = autoRouterOutcome.routing.reasoningEffort ?? null
        // decomposed：合成一次性强度 worker + 派发建议 prompt（并发上限截断 + 预算治理）
        if (
          autoRouterRouting.ok &&
          autoRouterRouting.decompose &&
          autoRouterRouting.subtasks.length > 0 &&
          autoRouterOutcome.config != null
        ) {
          const capped = autoRouterRouting.subtasks.slice(
            0,
            Math.min(
              autoRouterOutcome.config.maxConcurrentSubtasks,
              AUTO_ROUTER_MAX_SUBTASK_BUDGET,
            ),
          )
          autoRouterSubtaskWorkers = this.buildAutoRouterSubtaskWorkers({
            routerId: provider.id,
            turnId,
            config: autoRouterOutcome.config,
            subtasks: capped,
            hostAgent: runtimeAgent,
            fallback: {
              providerProfileId: autoRouterRouting.resolvedProviderId,
              modelId: autoRouterRouting.resolvedModelId,
              reasoningEffort: autoRouterRouting.reasoningEffort ?? null,
            },
          })
          if (capped.length < autoRouterRouting.subtasks.length) {
            log.warn('auto-router subtasks capped by concurrency budget', {
              sessionId,
              turnId,
              proposed: autoRouterRouting.subtasks.length,
              capped: capped.length,
            })
          }
          autoRouterDispatchPrompt = buildAutoRouterDispatchPrompt(
            provider.name,
            autoRouterRouting.intensity,
            capped,
            autoRouterSubtaskWorkers,
          )
          log.info('auto-router subtask workers composed', {
            sessionId,
            turnId,
            workerCount: autoRouterSubtaskWorkers.length,
            workers: autoRouterSubtaskWorkers.map((worker) => ({
              workerId: worker.id,
              intensity: (worker.metadata as { autoRouterIntensity?: string }).autoRouterIntensity,
              providerId: worker.providerProfileId,
              modelId: worker.modelId,
            })),
          })
        }
        // P2：分流期间用户点了「停止」。这不是配置故障，必须先把取消单独收口，
        // 否则会落到下面的"没有可用执行模型"报错（提示用户去改配置），并经
        // handleQueuedTurnStartFailure 写成 agent_error + 会话 error。
        // cancelTurn 的 starting 分支已写入 user_cancelled_turn 终态、把会话复位为
        // idle 并标记 lastRunOutcome=cancelled，这里安静结束本轮启动即可。
        if (autoRouterRouting.cancelled) {
          log.info('auto-router turn cancelled during dispatch; executor swap skipped', {
            sessionId,
            turnId,
            routerId: provider.id,
            routerName: provider.name,
            routingMs: autoRouterRouting.latencyMs,
          })
          return
        }
        if (autoRouterRouting.resolvedProviderId.length === 0) {
          throw new Error(
            `自动路由「${provider.name}」没有可用执行模型：${autoRouterRouting.reason}。请在渠道管理 → 自动路由中检查配置`,
          )
        }
        log.info('auto-router executor swap applied', {
          sessionId,
          turnId,
          from: { providerId: provider.id, model: '' },
          to: {
            providerId: autoRouterRouting.resolvedProviderId,
            model: autoRouterRouting.resolvedModelId,
          },
          tierEnvInjected: autoRouterTierModels,
        })
        runtimeMetrics.recordAutoRouterRouting({
          routingMs: autoRouterRouting.latencyMs,
          routerId: provider.id,
          intensity: autoRouterRouting.intensity,
        })
        // 换绑前捕获 router 身份（换绑后 provider 已是执行器渠道行）
        const autoRouterOrigin = { routerId: provider.id, routerName: provider.name }
        effectiveRuntimeProviderProfileId = autoRouterRouting.resolvedProviderId
        provider = loadProvider(effectiveRuntimeProviderProfileId)
        // 登记本轮 auto-router 上下文：终态失败时冻结该执行器，并在「未产出任何
        // 用户可见输出」时武装一次故障切换重派发（重派发轮自身不再武装，防循环）。
        this.autoRouterSupervisor.registerTurn({
          turnId,
          sessionId,
          routerId: autoRouterOrigin.routerId,
          routerName: autoRouterOrigin.routerName,
          providerId: autoRouterRouting.resolvedProviderId,
          modelId: autoRouterRouting.resolvedModelId,
          isRedispatch:
            userMessagePresentation != null &&
            userMessagePresentation.turnSource === 'auto_router_redispatch',
          // 故障切换白名单：仅用户聊天入口（IPC 层显式标记 turnSource='user'）的
          // 轮次允许武装重派发；画布/工作流等编排型轮次静默重跑会注入重复执行。
          turnSource: userMessagePresentation?.turnSource,
          seed: {
            sessionId,
            message,
            ...(skillId != null ? { skillId } : {}),
            ...(skillParams != null ? { skillParams } : {}),
            ...(attachments != null && attachments.length > 0 ? { attachments } : {}),
            ...(mentionAgentId != null ? { mentionAgentId } : {}),
            ...(sessionReferences != null && sessionReferences.length > 0
              ? { sessionReferences }
              : {}),
          },
        })
      }
      // 本轮生效推理强度：router 执行器显式配置最具体（用户在 router 里为该模型指定
      // 了思考深度），优先于会话 reasoning_effort；均缺省时走 SDK 默认（undefined）。
      // claude/spark/codex 三条执行路径的 config 组装点统一取该值。
      isLocalCli = isBuiltInLocalCliProvider(provider)
      config = JSON.parse(provider.config_json) as typeof config
      if (autoRouterRouting != null) {
        model = autoRouterRouting.resolvedModelId
      } else {
        const configuredAgentModel =
          (isMentionTurn
            ? agent.modelId
            : runtimeAgentProviderIsStale ||
                (!runtimeAgentSelectionTakesPrecedence && sessionProviderProfileId)
              ? null
              : runtimeAgent.modelId
          )?.trim() ?? ''
        const sessionModel = session.model_id?.trim() ?? ''
        const configuredModels = Array.isArray(config.modelIds)
          ? config.modelIds.filter((item): item is string => typeof item === 'string')
          : []
        const inheritedModel =
          sessionModel.length > 0 &&
          (configuredModels.length === 0 || configuredModels.includes(sessionModel))
            ? sessionModel
            : ''
        model = isLocalCli
          ? getLocalCliDefaultModel(provider)
          : explicitModelId ||
            (runtimeAgentSelectionTakesPrecedence
              ? configuredAgentModel || inheritedModel
              : inheritedModel || configuredAgentModel) ||
            config.defaultModel ||
            config.model ||
            ''
      }
      if (model.length === 0) {
        throw new Error(`Provider ${provider.id} has no default model configured`)
      }
    }
    // 本轮生效推理强度：router 执行器显式配置最具体（用户在 router 里为该模型指定
    // 了思考深度），优先于会话 reasoning_effort；均缺省时走 SDK 默认（undefined）。
    // claude/spark/codex 三条执行路径的 config 组装点统一取该值（函数级作用域）。
    let effectiveReasoningEffort =
      autoRouterReasoningEffort ??
      (session.reasoning_effort != null
        ? normalizeReasoningEffort(session.reasoning_effort)
        : undefined)
    const cliProvider = provider
    const activeCliSparkOverride = isLocalCli
      ? getCliSparkOverrideFromMetadata(session.metadata_json)
      : null
    let apiKey = ''
    if (activeCliSparkOverride != null) {
      const overrideProvider = loadProvider(activeCliSparkOverride.providerProfileId)
      const overrideConfig = JSON.parse(overrideProvider.config_json) as typeof config
      if (
        isBuiltInLocalCliProvider(overrideProvider) ||
        overrideProvider.provider_type === AUTO_ROUTER_PROVIDER_TYPE ||
        !isCliSparkOverrideCompatible(cliProvider, overrideProvider, overrideConfig)
      ) {
        throw new Error(
          `Provider ${overrideProvider.id} is not compatible with local CLI ${cliProvider.id}`,
        )
      }
      const validModels = getProviderModelIds(overrideProvider.config_json)
      if (!validModels.includes(activeCliSparkOverride.modelId)) {
        throw new Error(
          `Model ${activeCliSparkOverride.modelId} is not configured for provider ${overrideProvider.id}`,
        )
      }
      if (overrideProvider.keystore_ref == null) {
        throw new Error(`Provider ${overrideProvider.id} has no keystore ref`)
      }
      apiKey = await resolveProviderApiKey(overrideProvider)
      if (apiKey.length === 0) {
        throw new Error(`API key not found for provider ${overrideProvider.id}`)
      }
      provider = overrideProvider
      config = overrideConfig
      model = activeCliSparkOverride.modelId
      effectiveRuntimeProviderProfileId = overrideProvider.id
    } else if (!isLocalCli) {
      if (provider.keystore_ref == null) {
        throw new Error(`Provider ${provider.id} has no keystore ref`)
      }
      apiKey = await resolveProviderApiKey(provider)
      if (apiKey.length === 0) {
        throw new Error(`API key not found for provider ${provider.id}`)
      }
    }

    // 峰谷定时禁用硬校验：provider/model 至此定值（普通 / Auto Router / CLI override 分支均覆盖）。
    assertModelNotScheduledBlocked(provider.config_json, model)
    // 模型级默认推理强度兜底：router 显式档位与会话级 reasoning_effort 均缺省时，用「模型设置」
    // 中该模型的默认值（覆盖定时任务 / 工作流等不经过 Composer 的链路；Composer 切换模型另有即时应用）。
    effectiveReasoningEffort ??= resolveModelDefaultReasoningEffort(config, model)
    const effectiveFastMode =
      getFastModeFromMetadata(session.metadata_json) &&
      supportsOpenAIFastMode({
        isLocalCli,
        isLocalCodexCli: isLocalCodexCliProvider(cliProvider),
        hasCliSparkOverride: activeCliSparkOverride != null,
        providerType: provider.provider_type,
        ...(config.codexApiKind != null ? { codexApiKind: config.codexApiKind } : {}),
      })

    // 记忆抽取 settings 未配时回退：本 turn 该会话 / @mention agent 实际生效的对话模型。
    // team 主持 agent 走 session 默认值；@mention 切到成员 agent 时切到成员自己的
    // providerProfileId + agent.modelId。
    this.activeChatModelBySession.set(sessionId, { providerId: provider.id, model })
    // 供终态性能落库回调（tracker onFinalized）读取；provider/model 至此均已定值。
    effectiveRuntimeModelId = model

    const agentAdapter = getAgentAdapterFromSession(
      isMentionTurn
        ? (agent.agentAdapter ?? session.agent_adapter)
        : sessionTeamConfig?.enabled === true
          ? runtimeAgent.agentAdapter
          : session.agent_adapter,
      session.chat_mode,
      provider.provider_type,
      getProviderUseSparkExecutor(provider.config_json),
    )
    const adapterKind = resolveEngineKind(agentAdapter)
    // 引擎×协议硬校验：codex×Anthropic 会得到误导性的 /responses 403，
    // claude×OpenAI 系会得到 404/401 噪声；在 turn 起点快速失败并给出修复指引。
    assertEngineProviderCompatible({
      adapterKind,
      providerType: provider.provider_type,
      providerName: provider.name,
    })
    const resumeProviderProfileId =
      activeCliSparkOverride != null
        ? `${cliProvider.id}::${effectiveRuntimeProviderProfileId}`
        : effectiveRuntimeProviderProfileId
    let workflowCanUseManagedExecutor =
      workflowGraph != null &&
      hasWorkflowExecutableNodes(workflowGraph, enabledWorkflowWorkerIds, runtimeAgent.id)
    let workflowExecutionMode = resolveWorkflowExecutionModeCapability({
      agentAdapter,
      hasWorkflowGraph: workflowGraph != null,
      managedExecutorAvailable: workflowCanUseManagedExecutor,
      isMentionTurn,
    })
    // 非 mention turn 保持现有 hash（向后兼容续会话）；
    // mention turn 把被 @ 的 agent.id 加入 hash，避免与 Host SDK session 冲突且让重复 @ 同一 member 可续会话。
    const nativeThreadGeneration = readCodexNativeThreadGeneration(session.metadata_json)
    const workflowRuntimeIdentityInput = {
      makeRuntimeSessionId: this.resumeGate.makeRuntimeSessionId.bind(this.resumeGate),
      sessionId,
      providerProfileId: resumeProviderProfileId,
      model,
      agentAdapter,
      turnId,
      nativeThreadGeneration,
      agentId: agent.id,
      isMentionTurn,
    }
    const legacyStableSdkSessionId = isMentionTurn
      ? this.resumeGate.makeRuntimeSessionId(
          sessionId,
          resumeProviderProfileId,
          model,
          agentAdapter,
          scopeRuntimeSessionIdentity(`mention:${agent.id}`, nativeThreadGeneration),
        )
      : this.resumeGate.makeRuntimeSessionId(
          sessionId,
          resumeProviderProfileId,
          model,
          agentAdapter,
          scopeRuntimeSessionIdentity(undefined, nativeThreadGeneration),
        )
    const legacyTurnSdkSessionId = this.resumeGate.makeRuntimeSessionId(
      sessionId,
      resumeProviderProfileId,
      model,
      agentAdapter,
      isMentionTurn ? `mention:${agent.id}:${turnId}` : turnId,
    )
    const legacyCodexNativeThreadBindingKey = scopeCodexNativeThreadBindingKey(
      this.resumeGate.makeRuntimeSessionId(
        sessionId,
        resumeProviderProfileId,
        model,
        agentAdapter,
        buildCodexNativeThreadIdentityScope({ agentId: agent.id, isMentionTurn }),
      ),
      nativeThreadGeneration,
    )
    const legacySparkLedgerBindingKey = legacyStableSdkSessionId
    const legacyRuntimeIdentity = {
      stableSdkSessionId: legacyStableSdkSessionId,
      turnSdkSessionId: legacyTurnSdkSessionId,
      codexNativeThreadBindingKey: legacyCodexNativeThreadBindingKey,
      sparkLedgerBindingKey: legacySparkLedgerBindingKey,
    }
    const legacyWorkflow = workflow
    const legacyWorkflowGraph = workflowGraph
    const legacyWorkflowMembers = workflowMembers
    const legacyWorkflowExecutionMode = workflowExecutionMode
    const workflowRuntimeFlags = readSessionWorkflowFeatureFlags(new SettingsRepository(this.db))
    const workflowRuntimeBinding = isMentionTurn
      ? null
      : new SessionWorkflowBindingRepository(this.db).get(sessionId)
    observeEffectiveWorkflowResolutionShadow({
      db: this.db,
      sessionId,
      hostAgent: runtimeAgent,
      isMentionTurn,
      agentAdapter,
      legacyWorkflowMembers,
      resolveWorkflowMembers: (candidateGraph) =>
        candidateGraph === legacyWorkflowGraph
          ? legacyWorkflowMembers
          : this.resolveWorkflowMembers(candidateGraph, runtimeAgent),
      runtimeIdentity: workflowRuntimeIdentityInput,
      legacyRuntimeIdentity,
      legacyWorkflow,
      legacyGraph: legacyWorkflowGraph ?? null,
      legacyExecutionMode: legacyWorkflowExecutionMode,
    })
    let effectiveWorkflowContext: EffectiveWorkflowExecutionContext | null = null
    // Runtime takeover is intentionally limited to sessions that have an
    // explicit Binding row. Legacy sessions keep the pre-stage-4 resolver,
    // Run lookup, graph and identity semantics even when the flag is on.
    if (workflowRuntimeFlags.runtimeEnabled && workflowRuntimeBinding != null) {
      effectiveWorkflowContext = new EffectiveWorkflowResolver(
        new SessionWorkflowBindingRepository(this.db),
        new WorkflowRepository(this.db),
        new WorkflowRunRepository(this.db),
      ).resolve({
        sessionId,
        hostAgent: runtimeAgent,
        isMentionTurn,
        agentAdapter,
        resolveWorkflowMembers: (candidateGraph) =>
          candidateGraph === legacyWorkflowGraph
            ? legacyWorkflowMembers
            : this.resolveWorkflowMembers(candidateGraph, runtimeAgent),
        runtimeIdentity: workflowRuntimeIdentityInput,
        legacyWorkflow,
        legacyGraph: legacyWorkflowGraph ?? null,
      })
      // Prompt、成员与执行器必须描述同一张图：恢复冻结 Run 时
      // workflowSnapshot 携带 run 的 name/version/graph 快照，禁止回查当前
      // 定义（否则系统 Prompt 描述编辑后步骤而执行器跑冻结图，见方案 6.4）。
      workflow = effectiveWorkflowContext.workflowSnapshot
      workflowGraph = effectiveWorkflowContext.graph ?? undefined
      workflowMembers =
        workflowGraph == null ? [] : this.resolveWorkflowMembers(workflowGraph, runtimeAgent)
      enabledWorkflowWorkerIds = new Set(workflowMembers.map((member) => member.id))
      workflowCanUseManagedExecutor =
        workflowGraph != null &&
        hasWorkflowExecutableNodes(workflowGraph, enabledWorkflowWorkerIds, runtimeAgent.id)
      workflowExecutionMode =
        effectiveWorkflowContext.executionMode === 'none'
          ? 'guided'
          : effectiveWorkflowContext.executionMode
    }
    const activeRuntimeIdentity = effectiveWorkflowContext?.runtimeIdentity ?? legacyRuntimeIdentity
    const {
      stableSdkSessionId,
      turnSdkSessionId,
      codexNativeThreadBindingKey,
      sparkLedgerBindingKey,
    } = activeRuntimeIdentity
    const sdkResumeSafe = this.resumeGate.isSafe({
      providerType: provider.provider_type,
      model,
      agentAdapter,
      ...(config.sdkResumeOptIn === true ? { providerOptIn: true } : {}),
      ...(config.apiEndpoint != null ? { apiEndpoint: config.apiEndpoint } : {}),
    })
    const previousPromptSnapshot = getLatestMatchingTurnPromptSnapshot(eventRepo, sessionId, {
      adapterKind,
      model,
      providerProfileId: effectiveRuntimeProviderProfileId,
      sdkSessionId: stableSdkSessionId,
    })
    const canResumeSdkSession = sdkResumeSafe && previousPromptSnapshot != null
    const usePersistentCodexAppServer = shouldUsePersistentCodexAppServer({
      enabled: isPersistentCodexRuntimeEnabled(),
      adapterKind,
      useLocalConfig: isLocalCli,
      ...(config.codexApiKind != null ? { codexApiKind: config.codexApiKind } : {}),
      hasImageAttachments: (attachments ?? []).some((attachment) => attachment.type === 'image'),
    })
    const codexRuntimeLeaseKey = `host:${sessionId}`
    const sdkSessionId = sdkResumeSafe ? stableSdkSessionId : turnSdkSessionId
    // Spark 引擎续跑：bindingKey 复用 stableSdkSessionId（含 provider/model/adapter 与
    // mention 身份）；ledger binding 存在即允许 resume——引擎原生 openSession 重放，
    // 账本缺失时执行器自动降级新会话并回写，不走 claude 口径的 sdkResumeSafe 白名单。
    const sparkLedgerSessionId =
      adapterKind === 'spark'
        ? readSparkLedgerSessionId(session.metadata_json, sparkLedgerBindingKey)
        : null
    const contextWindowTokens = resolveModelContextWindowForProvider(
      model,
      config.supportsMillionContext === true,
      config.contextWindow,
      config.modelContextWindows,
    )
    const storedContinuitySummary = new SessionSummaryRepository(this.db).getLatest(sessionId)
    // Provider 原生 resume 管理逐轮历史；Spark 的结构化胶囊 + 精确近期历史只服务
    // fresh 路径或 resume 失败恢复。成功 resume 时不再重复注入近期对话。
    const conversationContext = buildConversationHistory(eventRepo, sessionId, {
      agentNameById,
      excludeTurnId: turnId,
      historyTokenBudget: computeHistoryTokenBudget(contextWindowTokens),
      entryTokenBudget: computeHistoryEntryTokenBudget(contextWindowTokens),
      ...(storedContinuitySummary != null
        ? {
            continuitySummary: {
              summaryText: storedContinuitySummary.summary_text,
              summarizedToSeq: storedContinuitySummary.summarized_to_seq,
            },
          }
        : {}),
      ...(canResumeSdkSession || usePersistentCodexAppServer || sparkLedgerSessionId != null
        ? { deferForSdkResume: true }
        : {}),
    })
    const conversationHistoryPrompt = conversationContext.prompt
    const resumeRecoveryHistoryPrompt = conversationContext.recoveryPrompt
    // 选中的模式即唯一权威：mention turn 用被 @ 成员自身的模式，否则用会话存储的模式。
    // 不再叠加 /approval override 层——bypass 一旦选中就不会被任何旁路降级。
    const permissionMode = isMentionTurn
      ? normalizePermissionMode(agent.permissionMode)
      : getPermissionModeFromSession(session.permission_mode, agentAdapter)

    log.debug('Resolved runtime for turn', {
      sparkSessionId: sessionId,
      turnId,
      providerProfileId: session.provider_profile_id,
      providerType: provider.provider_type,
      providerName: provider.name,
      model,
      apiEndpoint: config.apiEndpoint ?? null,
      agentAdapter,
      adapterKind,
      sdkSessionId,
      stableSdkSessionId,
      sdkResumeSafe,
      existingEventCount,
      canResumeSdkSession,
      previousSnapshot: previousPromptSnapshot,
      runtimePatch: runtimePatch ?? null,
      permissionMode,
    })

    // Workspace root path for tools
    let workspaceRootPath = process.cwd()
    let workspaceInfo:
      | {
          name: string
          rootPath: string
          projectKind: string
          worktreeMeta?: WorktreePromptMeta
        }
      | undefined
    const softContextLimitTokens = resolveSoftContextLimitForWindow(contextWindowTokens)
    const projectContextBudgetTokens = Math.max(
      2_000,
      Math.min(60_000, Math.floor(softContextLimitTokens * 0.25)),
    )
    const projectContextService = new ProjectContextService()
    let projectContextOverrides: Pick<ProjectContextOptions, 'pinnedPaths' | 'excludedPaths'> = {}
    const workspaceIds = sessionRepo.getWorkspaceIds(sessionId)
    const primaryWorkspaceId = workspaceIds[0]
    if (workspaceIds.length > 0) {
      const wsRepo = new WorkspaceRepository(this.db)
      const ws = wsRepo.get(primaryWorkspaceId ?? '')
      if (ws != null) {
        workspaceRootPath = await ensureSessionWorkspaceRootPath(ws, sessionId)
        const worktreeMeta =
          typeof ws.worktree_meta_json === 'string' && ws.worktree_meta_json.trim().length > 0
            ? parseWorktreePromptMeta(ws.worktree_meta_json)
            : undefined
        workspaceInfo = {
          name: ws.name,
          rootPath: workspaceRootPath,
          projectKind: ws.project_kind,
          ...(worktreeMeta ? { worktreeMeta } : {}),
        }
        // Load Context Governor pin/exclude overrides for this workspace
        const ctxPrefRepo = new ContextPreferenceRepository(this.db)
        projectContextOverrides = ctxPrefRepo.getOverrides(primaryWorkspaceId ?? '')
      }
    }
    // Keep the user's turn authoritative. Image capability is decided by the selected model;
    // the session host must not replace image attachments with a synthetic vision-tool result.
    const turnAttachments = prepareTurnAttachments(attachments, workspaceRootPath)
    const attachmentDirectories = getAttachmentAdditionalDirectories(
      turnAttachments,
      workspaceRootPath,
    )

    // Query active rules (system + current project scope) and append workspace files.
    const rulesRepo = new RulesRepository(this.db)
    const activeRules = rulesRepo
      .list({ scope: 'system' })
      .concat(
        rulesRepo
          .list({ scope: 'project' })
          .filter(
            (r) =>
              r.scope_ref == null ||
              primaryWorkspaceId == null ||
              r.scope_ref === primaryWorkspaceId,
          ),
      )
      .filter((r) => r.enabled === 1)
      .map((r) => r.content)
    const managedRules = collectManagedRuleContents(rulesRepo, agent, workflow)
    const runtimeRulesPrompt = buildRuntimeRulesPrompt([...activeRules, ...managedRules])

    // Build explicit skill prompt if skillId is provided; available skills are composed below.
    let explicitSkillPrompt: string | undefined
    const skillRepo = new SkillRepository(this.db)
    if (skillId != null) {
      const loader = new SkillLoader(skillRepo)
      const projectSkillPrompt = projectContextService.buildSkillSystemPrompt(
        workspaceRootPath,
        skillId,
      )
      const sp = projectSkillPrompt ?? loader.buildSystemPrompt(skillId, skillParams ?? {})
      if (sp) explicitSkillPrompt = projectSkillPrompt ?? formatSelectedSkillPrompt(skillId, sp)
    }
    const runtimeComposition = new RuntimeCompositionService(
      skillRepo,
      new SettingsRepository(this.db),
    )
    const runtimeContext = runtimeComposition.composeRuntimeContext(
      {
        ...(primaryWorkspaceId != null ? { workspaceId: primaryWorkspaceId } : {}),
        sessionId,
        agentId: runtimeAgent.id,
      },
      explicitSkillPrompt,
      {
        agentSkillIds: runtimePatch?.skillIds ?? runtimeAgent.skillIds,
        agentDisabledSkillIds: runtimeAgent.disabledSkillIds,
        ...(runtimePatch?.skillIds !== undefined ? { replaceAgentSkills: true } : {}),
      },
    )
    // 提示词注入过滤（项目级/会话级，会话层显式接管，见 prompt-injection-filter.ts）：
    // 一次解析全程复用；空集 = 不过滤 = 与现状一致。
    const promptFilterDisabled = runtimeContext.promptFilter?.effectiveDisabled ?? EMPTY_SOURCE_SET
    // inject:projectContext 被过滤时跳过平台侧项目上下文段（CLAUDE.md/AGENTS.md/
    // .claude/rules 等规则文件 + 项目内 agent 定义）。注意引擎侧原生读取是独立
    // 行为：claude 引擎经 settingSources 联动（见 claude-sdk-executor），codex 引擎
    // 仍会原生读取 cwd 的 AGENTS.md（引擎无禁用口，属已知局限）。
    const projectContextDisabled = isPromptSourceDisabled(
      promptFilterDisabled,
      'inject:projectContext',
    )
    const projectContext = projectContextService.discover(workspaceInfo?.rootPath, {
      mode: 'project-smart',
      budgetTokens: projectContextBudgetTokens,
      ...projectContextOverrides,
      enabled: !projectContextDisabled,
    })
    runtimeMetrics.markMcpConfigurationStarted()
    // P5 缝隙(b)：注册本 turn 生效技能面（与提示词目录同源），供 bridge 对
    // skills_list / skills_load 做会话级收敛与越权拒绝；内置平台管理 agent
    // 豁免（D8：repo 已强制其技能面）。注册失败不影响会话主链路。
    try {
      this.getPlatformBridge().registerSessionSkillFace(
        sessionId,
        runtimeContext.skillConfig.effectiveSkillIds,
        // D8 豁免收敛到平台管理 agent 本身（审查 D-5）：builtIn 布尔会把画布助手等
        // 其他内置 agent 的宿主会话（含其全体成员）整体豁免技能硬校验——豁免的
        // 依据是「repo 已强制其技能面」，只有 platform-manager-agent 满足。
        { reset: true, exempt: runtimeAgent.id === 'platform-manager-agent' },
      )
    } catch {
      // bridge 未启动等场景：回落现状（skills 工具无会话面约束）
    }
    // Agent 级 MCP 选择（「空=全量、部分点选=白名单」，见 agent-mcp-policy.ts）：
    // 共享段一次解析、三路径共用；可选档重型内置在此统一门控（未勾选即不
    // resolve，省子进程），提示词段与 allowedTools 随实际挂载自动收敛。
    const agentMcpSelection = splitAgentMcpSelection(runtimeAgent.mcpServerIds)
    const promptFilterDisabledBuiltinNames = extractDisabledBuiltinNames(promptFilterDisabled)
    // 原生技能插件可用性：claude-sdk 引擎下允许摘除 spark_platform 的前提是原生
    // Skill 工具兜底可用（D5）；插件目录解析失败时强制保留 spark_platform 维持
    // skills_list / skills_load 通道，避免「技能目录可见却无任何加载手段」（M-1）。
    // （前置解析：capabilityLoadAvailable 供下方 media/image statusPrompt 决定
    // 尾行是否给出 capability_load 指引——目录可见必须有加载手段，M-1 同型纪律。）
    const nativeSkillPlugins = this.resolveNativeSkillPlugins()
    const platformMcpServer =
      shouldMountBuiltinMcp(
        'spark_platform',
        adapterKind,
        agentMcpSelection,
        promptFilterDisabledBuiltinNames,
      ) ||
      (adapterKind === 'claude-sdk' && nativeSkillPlugins == null)
        ? await this.getMcpTooling().resolvePlatformManagementMcpServer(sessionId)
        : null
    const capabilityLoadAvailable = platformMcpServer != null
    const mediaGenerationContext = shouldMountBuiltinMcp(
      'spark_media',
      adapterKind,
      agentMcpSelection,
      promptFilterDisabledBuiltinNames,
    )
      ? await this.getMcpTooling().resolveMediaGenerationContext(workspaceRootPath, {
          capabilityLoadAvailable,
        })
      : null
    const imageGenerationContext =
      mediaGenerationContext == null &&
      shouldMountBuiltinMcp(
        'spark_image',
        adapterKind,
        agentMcpSelection,
        promptFilterDisabledBuiltinNames,
      )
        ? await this.getMcpTooling().resolveImageGenerationContext(workspaceRootPath, {
            capabilityLoadAvailable,
          })
        : null
    const pluginRuntimeMcp = shouldMountBuiltinMcp(
      'spark_plugins',
      adapterKind,
      agentMcpSelection,
      promptFilterDisabledBuiltinNames,
    )
      ? await this.resolvePluginRuntimeMcpServer(
          turnId,
          usePersistentCodexAppServer ? codexRuntimeLeaseKey : undefined,
          {
            sessionId,
            turnId,
            ...(primaryWorkspaceId != null ? { projectId: primaryWorkspaceId } : {}),
            agentId: runtimeAgent.id,
            ...(workflow?.id != null ? { workflowId: workflow.id } : {}),
          },
        )
      : null
    const webSearchMcpServer = shouldMountBuiltinMcp(
      'spark_search',
      adapterKind,
      agentMcpSelection,
      promptFilterDisabledBuiltinNames,
    )
      ? await this.getMcpTooling().resolveWebSearchMcpServer(workspaceRootPath)
      : null
    const subAppMcpServer = shouldMountBuiltinMcp(
      'spark_app',
      adapterKind,
      agentMcpSelection,
      promptFilterDisabledBuiltinNames,
    )
      ? await this.getMcpTooling().resolveSubAppMcpServer(sessionId, workspaceRootPath)
      : null
    // 语音会话应用控制（spark_voice）：仅语音路由绑定会话 resolve 出 server；
    // 同时注入使用引导 prompt（挂载成功的 turn 才有）
    const voiceControlMcpServer = await this.getMcpTooling()
      .resolveVoiceControlMcpServer(sessionId)
      .catch(() => null)
    const voiceControlSystemPrompt =
      voiceControlMcpServer != null ? VOICE_CONTROL_SYSTEM_PROMPT : undefined
    const presentFilesMcpServer = resolvePresentFilesMcpServer(workspaceRootPath)
    const quickRepliesMcpServer = resolveQuickRepliesMcpServer(workspaceRootPath)
    const toolResultReaderAvailable = resolveToolResultReaderMcpServer(workspaceRootPath) != null
    // 调试模式（per-session 能力开关）：开启时挂载 spark_debug + 注入状态机 prompt。
    const debugModeEnabled = getDebugModeFromMetadata(session.metadata_json)
    const debugMcpServer = debugModeEnabled
      ? await this.getMcpTooling().resolveDebugMcpServer(sessionId, workspaceRootPath)
      : null
    const browserAutomationMcpServer =
      this.browserAutomationMcpProvider != null &&
      shouldMountBuiltinMcp(
        'spark_browser',
        adapterKind,
        agentMcpSelection,
        promptFilterDisabledBuiltinNames,
      )
        ? await this.browserAutomationMcpProvider(sessionId, workspaceRootPath)
        : null
    let computerUseMcp: Awaited<ReturnType<ComputerUseMcpProvider>> = null
    if (
      shouldMountBuiltinMcp(
        'spark_computer',
        adapterKind,
        agentMcpSelection,
        promptFilterDisabledBuiltinNames,
      ) &&
      this.computerUseMcpProvider != null
    ) {
      try {
        computerUseMcp = await this.computerUseMcpProvider(sessionId, workspaceRootPath, {
          turnId,
          providerProfileId: effectiveRuntimeProviderProfileId,
          modelId: model,
          permissionMode,
        })
      } catch (error) {
        log.warn(
          `spark_computer MCP setup failed closed: ${error instanceof Error ? error.message : String(error)}`,
        )
      }
    }
    runtimeMetrics.pauseMcpConfiguration()
    const sparkWebToolEnabled =
      runtimeContext.skillConfig.effectiveSkillIds.includes('builtin:spark-web-tool')
    const managedAgentPrompt = buildManagedAgentSystemPrompt(
      runtimeAgent,
      workflow,
      workflowExecutionMode,
    )

    // 会话输入框托管（override 绑定）→ 运行时强制接管：turn 起跑前直接以用户消息
    // 为 objective 跑完工作流（在下方 createTeamMcpServer 内、与模型调用共用同一
    // 条 workflow_run 执行链），终态后宿主只做收尾综合；失败回退现行「工具+引导
    // 提示词」路径，由 agent 自主决策完成本轮。agent 身上挂载（legacy-agent）不强制。
    // 终态守卫（实测修复）：绑定代次下已有 completed/canceled run 时不再自动重跑
    // 整图（用户追问总结/继续对话不该触发第二遍完整执行），改为注入最近运行状态
    // （buildWorkflowRecentRunPrompt）由宿主基于结果对话；failed 保持续跑重试语义。
    let recentTerminalWorkflowRun: import('@spark/storage').WorkflowRunRow | null = null
    if (
      workflowCanUseManagedExecutor &&
      workflow?.id != null &&
      effectiveWorkflowContext?.source === 'session-override'
    ) {
      try {
        const runRepo = new WorkflowRunRepository(this.db)
        recentTerminalWorkflowRun =
          effectiveWorkflowContext.bindingInstanceId != null
            ? runRepo.findLatestTerminalByBinding(
                sessionId,
                effectiveWorkflowContext.bindingInstanceId,
                workflow.id,
              )
            : runRepo.findLatestTerminal(sessionId, workflow.id)
      } catch (error) {
        log.warn('forced workflow takeover: terminal run lookup failed', {
          sessionId,
          workflowId: workflow.id,
          error: error instanceof Error ? error.message : String(error),
        })
      }
    }
    const forcedWorkflowTakeoverHolder: ForcedWorkflowTakeoverHolder = {}
    const forceWorkflowTakeover = shouldForceWorkflowTakeover({
      isMentionTurn,
      workflowCanUseManagedExecutor,
      ...(effectiveWorkflowContext?.source != null
        ? { bindingSource: effectiveWorkflowContext.source }
        : {}),
      hasTerminalRun: recentTerminalWorkflowRun != null,
    })

    // ── Team Mode：解析会话团队配置，构建 spark_team in-process MCP server + 花名册 ──
    // Mention 路由：被 @ 的 Member 直接响应，不注入 spark_team（不允许它再 dispatch，符合"互调暂缓"原则）。
    const teamConfig = sessionTeamConfig
    let teamMcpServer: SDKMcpServerConfig | undefined
    let teamRosterPrompt = ''
    let teamInstructionsPrompt = ''
    let orchestrationModePrompt = ''
    if (!isMentionTurn) {
      const teamMembers = teamConfig?.enabled
        ? this.resolveTeamMembers(teamConfig.memberAgentIds, runtimeAgent.id)
        : []
      const hasDispatchableTeamMembers = teamMembers.length > 0
      // decomposed（Phase 3）：一次性强度 worker 并入派发花名册，普通 router 会话
      // 也能获得 agent_dispatch / agent_dispatch_batch 工具面（方案 3.4 模式二）。
      const hasAutoRouterSubtasks = autoRouterSubtaskWorkers.length > 0
      let activeDiscussionId: string | undefined
      let activeDiscussionRound = 0
      const hasWorkflowExecutionPlan = workflowCanUseManagedExecutor
      if (teamConfig?.enabled) {
        teamRosterPrompt = buildTeamRosterPrompt(agent, teamMembers, teamConfig)
      }
      // 若会话由某个长期团队（ManagedTeam）应用而来，则把团队专属 prompt 作为
      // [Team Instructions] 段注入，紧跟在 [Team Roster] 之后。即使长期团队被删除
      // 或被禁用，此处也按当前 DB 状态读取一次：缺失则跳过，不报错。
      if (teamConfig?.enabled && teamConfig.teamId != null) {
        try {
          const team = new TeamDefinitionRepository(this.db).get(teamConfig.teamId)
          if (team != null && team.prompt.trim().length > 0) {
            teamInstructionsPrompt = `[Team Instructions]\n${team.prompt.trim()}`
          }
        } catch {
          // 静默：长期团队 prompt 是可选增强，DB 读取失败时降级为无 prompt 模式
        }
      }
      if (hasDispatchableTeamMembers || hasWorkflowExecutionPlan || hasAutoRouterSubtasks) {
        if (teamConfig?.enabled && hasDispatchableTeamMembers) {
          const discussionRepo = this.getTeamDiscussionRepository()
          const activeDiscussion =
            discussionRepo.findActiveBySession(sessionId) ??
            discussionRepo.createDiscussion({
              id: crypto.randomUUID(),
              sessionId,
              hostAgentId: runtimeAgent.id,
              topic: message.slice(0, 240).trim() || null,
              maxRounds:
                teamConfig.maxDiscussionRounds ??
                TeamDiscussionRepository.clampMaxRounds(undefined),
            })
          activeDiscussionId = activeDiscussion.id
          activeDiscussionRound = activeDiscussion.round_index
        }
        const dispatchMembers = [
          ...new Map(
            [...teamMembers, ...workflowMembers, ...autoRouterSubtaskWorkers].map((member) => [
              member.id,
              member,
            ]),
          ).values(),
        ]
        const dispatchTeamConfig =
          hasDispatchableTeamMembers && teamConfig?.enabled
            ? teamConfig
            : {
                enabled: true,
                hostAgentId: runtimeAgent.id,
                memberAgentIds: [
                  ...enabledWorkflowWorkerIds,
                  ...autoRouterSubtaskWorkers.map((worker) => worker.id),
                ],
                maxDepth: 1,
                allowNesting: false,
              }
        teamMcpServer =
          (await this.createTeamMcpServer({
            sessionId,
            turnId,
            hostAgent: runtimeAgent,
            members: dispatchMembers,
            teamConfig: dispatchTeamConfig,
            workspaceRootPath,
            eventRepo,
            runtimeSelectionSnapshot: turnRuntimeSelection,
            hostPermissionMode: permissionMode,
            consumerAdapter: agentAdapter,
            codexConsumerIsOpenAi: isOpenAiOnlyCodexConsumer({
              isCodex: resolveEngineKind(agentAdapter) === 'codex',
              isLocalCli,
              providerType: provider.provider_type,
              codexApiKind: config.codexApiKind,
            }),
            exposeTeamDispatchTools: shouldExposeDispatchTools({
              hasDispatchableTeamMembers,
              hasAutoRouterSubtasks,
            }),
            ...(hasWorkflowExecutionPlan
              ? {
                  workflowGraph: workflowGraph as NormalizedWorkflowGraph,
                  workflowWorkerIds: enabledWorkflowWorkerIds,
                  ...(workflow?.id != null ? { workflowId: workflow.id } : {}),
                  ...(effectiveWorkflowContext != null
                    ? {
                        ...(effectiveWorkflowContext.bindingInstanceId != null
                          ? {
                              workflowBindingInstanceId: effectiveWorkflowContext.bindingInstanceId,
                            }
                          : {}),
                        workflowGraphDigest:
                          effectiveWorkflowContext.graphDigest ??
                          digestNormalizedWorkflowGraph(workflowGraph as NormalizedWorkflowGraph),
                        ...(effectiveWorkflowContext.workflowName != null
                          ? { workflowNameSnapshot: effectiveWorkflowContext.workflowName }
                          : {}),
                        ...(effectiveWorkflowContext.workflowVersion != null
                          ? { workflowVersionSnapshot: effectiveWorkflowContext.workflowVersion }
                          : {}),
                        ...(() => {
                          // 启动器会话（编辑器试跑/Tool Package）以启动入口为
                          // Run 审计来源，替代泛化的 session-override。
                          if (effectiveWorkflowContext.source === 'session-override') {
                            const launchSource = readWorkflowLaunchSource(session.metadata_json)
                            if (launchSource != null) {
                              return { workflowBindingSource: launchSource }
                            }
                          }
                          return effectiveWorkflowContext.source === 'session-inherit' ||
                            effectiveWorkflowContext.source === 'session-override' ||
                            effectiveWorkflowContext.source === 'legacy-agent'
                            ? { workflowBindingSource: effectiveWorkflowContext.source }
                            : {}
                        })(),
                      }
                    : {}),
                  ...(attachments != null && attachments.length > 0
                    ? { workflowAttachments: mapSessionAttachmentsToDispatch(attachments) }
                    : {}),
                  ...(forceWorkflowTakeover
                    ? {
                        forceWorkflowTakeover: {
                          objective: message,
                          holder: forcedWorkflowTakeoverHolder,
                        },
                      }
                    : {}),
                }
              : {}),
            ...(activeDiscussionId != null
              ? {
                  discussionId: activeDiscussionId,
                  discussionRoundIndex: activeDiscussionRound,
                }
              : {}),
            ledgerActorAuthority: 'system-observed',
            onDispatchBudgetExceeded: () => this.markTeamDispatchBudgetExhausted(sessionId, turnId),
            ...(usePersistentCodexAppServer ? { codexRuntimeLeaseKey } : {}),
          })) ?? undefined
        // 本轮编排来源（互斥）：团队成员 > AutoRouter 一次性 worker > 托管工作流。
        // 与上面的工具面判据同源，保证 orchestration_status 事件、编排提示词与
        // agent_dispatch 工具面三处口径一致。
        const orchestrationSource = resolveOrchestrationSource({
          hasDispatchableTeamMembers,
          hasAutoRouterSubtasks,
        })
        // 告诉 UI（及下面拼进系统提示词的编排提示）：本轮宿主进入编排模式（保留全量
        // 工具，提示词引导「优先派发」——不再剥离 Edit/Write/Bash，产品决策 2026-07-04）。
        if (teamMcpServer != null) {
          this.emitAndPersist(
            sessionId,
            turnId,
            {
              id: crypto.randomUUID(),
              type: 'orchestration_status',
              sessionId,
              turnId,
              timestamp: new Date().toISOString(),
              seq: 0,
              active: true,
              source: orchestrationSource,
              hostAgentId: runtimeAgent.id,
              hostAgentName: runtimeAgent.name,
              memberCount: dispatchMembers.length,
            },
            eventRepo,
          )
          orchestrationModePrompt = buildOrchestrationModeSystemPrompt(
            orchestrationSource,
            dispatchMembers.length,
          )
        }
      }
    }
    // Mention 路由：注入"被 @ 的 Member 视角"，告诉它自己身份 + 上下文继承策略。
    let teamMemberContextPrompt = ''
    if (isMentionTurn && teamConfig?.enabled) {
      const hostName = agentNameById[teamConfig.hostAgentId] ?? teamConfig.hostAgentId
      teamMemberContextPrompt = [
        '[Team Member Context]',
        `You are ${agent.name} (${agent.id}), a member of the team led by ${hostName}.`,
        'The user explicitly @-mentioned you in the latest message — respond as yourself, inheriting the prior session context (including conversations with the host and other members above).',
        'Stay in character: do NOT impersonate the host or other members; do NOT prefix replies with their names. End the turn after addressing what the user asked you.',
      ].join('\n')
      // peer messaging 开启时，被 @ 的成员同样要拿到「花名册 + agent_message 工具 + 讨论线程」——
      // 否则用户直接 @ 成员并让它找队友协作时，成员既不知道团队里有谁、也没有任何联系工具，
      // 只能回答"找不到那个成员"。exposeTeamDispatchTools=false：被 @ 成员可对话，不可派发。
      // 信息与能力分离（2026-07-04 空会话实测修正）：
      //  - 花名册（信息）**无条件**注入——peer messaging 关着时成员也必须知道团队里有谁，
      //    否则会答"当前会话只有我一个角色"甚至拿 agents_create 瞎凑方案；
      //  - agent_message 工具 + 讨论线程（能力）仍受 enablePeerMessaging 门控。
      const mentionTeamMembers = this.resolveTeamMembers(
        teamConfig.memberAgentIds,
        teamConfig.hostAgentId,
      )
      if (mentionTeamMembers.length > 0) {
        const mentionPeerOn = teamConfig.enablePeerMessaging === true
        let mentionDiscussion: { id: string; round_index: number } | undefined
        let mentionThreadSnippet: string | undefined
        if (mentionPeerOn) {
          const discussionRepo = this.getTeamDiscussionRepository()
          const activeDiscussion =
            discussionRepo.findActiveBySession(sessionId) ??
            discussionRepo.createDiscussion({
              id: crypto.randomUUID(),
              sessionId,
              hostAgentId: teamConfig.hostAgentId,
              topic: message.slice(0, 240).trim() || null,
              maxRounds:
                teamConfig.maxDiscussionRounds ??
                TeamDiscussionRepository.clampMaxRounds(undefined),
            })
          mentionDiscussion = activeDiscussion
          mentionThreadSnippet = discussionRepo.renderThreadForPrompt(
            activeDiscussion.id,
            teamConfig.threadContextTokenBudget,
            agent.id,
          )
        }
        const hostAgentItem = new AgentRepository(this.db).get(teamConfig.hostAgentId) ?? agent
        teamRosterPrompt = buildTeamRosterPrompt(hostAgentItem, mentionTeamMembers, teamConfig, {
          perspective: 'member',
          viewingMember: agent,
          enablePeerMessaging: mentionPeerOn,
          // mention 直答路径保留 SDK 原生 Task/SendMessage（用户点名的成员是完整 turn），
          // 提示词消歧两套通信系统，而不是禁用原生能力。
          nativeSubagentToolsAvailable: true,
          ...(mentionThreadSnippet != null ? { threadSnippet: mentionThreadSnippet } : {}),
        })
        if (mentionPeerOn && mentionDiscussion != null) {
          teamMcpServer =
            (await this.createTeamMcpServer({
              sessionId,
              turnId,
              hostAgent: agent,
              members: mentionTeamMembers,
              teamConfig,
              workspaceRootPath,
              eventRepo,
              runtimeSelectionSnapshot: turnRuntimeSelection,
              hostPermissionMode: permissionMode,
              consumerAdapter: agentAdapter,
              codexConsumerIsOpenAi: isOpenAiOnlyCodexConsumer({
                isCodex: resolveEngineKind(agentAdapter) === 'codex',
                isLocalCli,
                providerType: provider.provider_type,
                codexApiKind: config.codexApiKind,
              }),
              exposeTeamDispatchTools: false,
              discussionId: mentionDiscussion.id,
              discussionRoundIndex: mentionDiscussion.round_index,
              ledgerActorAuthority: 'agent-inferred',
              ...(usePersistentCodexAppServer ? { codexRuntimeLeaseKey } : {}),
            })) ?? undefined
        }
      }
    }

    // inject:memory 被过滤时跳过记忆块加载（三段一开关：块 + 行为引导 + 来源
    // 说明，拆开会产生「有块无规则」的不连贯中间态）。连带跳过该轮的记忆抽取
    // 触发（consolidation）——记忆 store 不受损，下一个未过滤会话会再触发；
    // spark_memory MCP 属必需档，检索工具仍可用。
    const memoryBlock = isPromptSourceDisabled(promptFilterDisabled, 'inject:memory')
      ? undefined
      : await this.loadMemoryBlockForTurn(
          sessionId,
          workspaceRootPath,
          primaryWorkspaceId,
          runtimeAgent,
        )
    // 提示词注入过滤的快捷口径：未过滤时保持各段原条件表达式不变（字节级兼容）。
    const toolGuidancePrompt = isPromptSourceDisabled(promptFilterDisabled, 'prompt:toolGuidance')
      ? undefined
      : TOOL_GUIDANCE_SYSTEM_PROMPT
    const workspaceDirsDisabled = isPromptSourceDisabled(
      promptFilterDisabled,
      'prompt:workspaceDirs',
    )
    const subagentHintPrompt =
      resolveEngineKind(agentAdapter) === 'claude-sdk' &&
      !isPromptSourceDisabled(promptFilterDisabled, 'prompt:subagentHint')
        ? SUBAGENT_USAGE_HINT_SYSTEM_PROMPT
        : undefined

    const systemPromptSections = [
      APPLICATION_FOUNDATION_SYSTEM_PROMPT,
      toolGuidancePrompt,
      managedAgentPrompt,
      teamMemberContextPrompt,
      orchestrationModePrompt,
      teamRosterPrompt,
      teamInstructionsPrompt,
      // prompt:workspaceDirs 一个开关覆盖 worktree 三段（主题重叠：worktree 会话
      // 提示、worktree 状态上报工具说明、平台临时目录 git 处理规则）。
      workspaceDirsDisabled ? undefined : buildWorktreeSessionSystemPrompt(workspaceInfo),
      workspaceDirsDisabled ? undefined : SESSION_WORKTREE_STATE_SYSTEM_PROMPT,
      // 平台临时目录的 git 处理规则只在会话挂了工作区时才有意义（无工作区不注入）。
      workspaceDirsDisabled || !(workspaceInfo != null && workspaceInfo.rootPath.trim().length > 0)
        ? undefined
        : WORKSPACE_TEMP_DIRS_SYSTEM_PROMPT,
      // Task 子代理是 Claude Agent SDK 的原生能力，Codex CLI 路径没有对应工具，
      // 引导语只在 claude-sdk/claude adapter 下注入，避免对 Codex 会话产生误导。
      subagentHintPrompt,
      automation.unattended ? UNATTENDED_AUTOMATION_SYSTEM_PROMPT : undefined,
      runtimeRulesPrompt,
      runtimeContext.systemPrompt,
      runtimeContext.envSystemPrompt,
    ]
    const trailingSystemPromptSections = [
      workflow != null ? buildWorkflowBindingAuthorityPrompt(workflow) : undefined,
      // 终态守卫生效（已有 completed/canceled run、本轮不强制接管）时注入最近运行
      // 状态：宿主基于结果对话/汇报进度，用户明确要求才重跑 workflow_run。
      !forceWorkflowTakeover && recentTerminalWorkflowRun != null && workflow != null
        ? buildWorkflowRecentRunPrompt({
            run: recentTerminalWorkflowRun,
            workflowName: workflow.name,
          })
        : undefined,
      // 强制接管结果作为最尾部权威段：成功时覆盖前面的 workflow_run 引导词（本轮
      // 工具已摘除、宿主只做收尾综合）；失败时说明回退，交由 agent 自主决策。
      forcedWorkflowTakeoverHolder.outcome != null
        ? buildForcedWorkflowTakeoverResultPrompt(forcedWorkflowTakeoverHolder.outcome)
        : undefined,
    ]
    const memoryDisabled = isPromptSourceDisabled(promptFilterDisabled, 'inject:memory')
    const wikiL0Prompt = isPromptSourceDisabled(promptFilterDisabled, 'prompt:wikiL0')
      ? undefined
      : WIKI_L0_PROMPT
    const composedSystemPrompt = joinDistinctPromptSections(
      ...systemPromptSections,
      projectContextDisabled ? undefined : projectContext.systemPrompt,
      // 记忆三段紧邻对话历史（内容不变，仅段序调整）：memoryBlock 每轮可能因记忆
      // 抽取/更新而变化，原先排在项目上下文之前会连带废掉其后（可能很大的）
      // CLAUDE.md/AGENTS.md 段的前缀缓存；挪到项目上下文之后，变化只影响对话历史
      // 等本就逐轮变化的尾部段。记忆行为引导紧跟 memoryBlock：先让 agent 看到具体
      // 记忆摘要，再说明两套记忆的区别与"记住"路由规则。无条件注入（所有 adapter
      // 都挂载了应用记忆工具）。
      memoryBlock,
      memoryDisabled ? undefined : MEMORY_BEHAVIOR_SYSTEM_PROMPT,
      memoryDisabled ? undefined : MEMORY_PROVENANCE_SYSTEM_PROMPT,
      // 知识库 L0 能力声明：只说明"有这么一个可检索知识库以及取用顺序"，
      // 不含任何知识内容（§8 零预注入第一原则）。所有知识仍须 wiki_* 主动取用。
      wikiL0Prompt,
      // decomposed（Phase 3）：分流决策预填的子任务派发建议（仅 router 拆分轮次注入）
      autoRouterDispatchPrompt,
      // 语音会话应用控制引导（仅语音路由绑定会话挂载 spark_voice 工具的轮次注入）
      voiceControlSystemPrompt,
      conversationHistoryPrompt,
      ...trailingSystemPromptSections,
    )
    // context_ledger 的各段必须互斥。实际运行 prompt 仍保持上面的原始顺序，
    // 这里只为账本把项目上下文和对话历史从 System Prompt 分类中排除。
    const contextLedgerSystemPrompt = joinDistinctPromptSections(
      ...systemPromptSections,
      // 记忆三段实际渲染在项目上下文之后（见 composedSystemPrompt），账本计量
      // 仍归入 System Prompt 分类——各段按类别字符串独立计 token，与顺序无关。
      memoryBlock,
      memoryDisabled ? undefined : MEMORY_BEHAVIOR_SYSTEM_PROMPT,
      memoryDisabled ? undefined : MEMORY_PROVENANCE_SYSTEM_PROMPT,
      wikiL0Prompt,
      ...trailingSystemPromptSections,
    )
    // 能力引导渐进式披露：Tier B 能力手册（image/media 手册、浏览器自动化、
    // computer-use 手册、定时任务、render_html/diagram）不再常驻注入，改为
    // `[Capability Catalog]` 目录条目 + `capability_load` 按需加载（与技能目录
    // 同构，注册表见 capability-disclosure.ts）。动态状态行仍常驻：模型首轮
    // 即可判断能力边界（媒体路由、computer-use 可用性），且首调前有 load 指引。
    // 条目与当轮实际挂载一一对应，未挂载的能力不出现；且仅当 capability_load
    // 真实可用（spark_platform 已挂载）才出现——目录可见必须有加载手段（M-1）。
    // 不可用时各能力回退为改造前的全文常驻注入（status 段 + 手册），保证任何
    // MCP 白名单组合下使用手册都不丢失。
    const capabilityCatalogIds: CapabilityId[] = []
    if (capabilityLoadAvailable && imageGenerationContext != null) {
      capabilityCatalogIds.push('image-generation')
    }
    if (capabilityLoadAvailable && mediaGenerationContext != null) {
      capabilityCatalogIds.push('media-generation')
    }
    if (platformMcpServer != null) capabilityCatalogIds.push('session-schedule')
    if (capabilityLoadAvailable && quickRepliesMcpServer != null) {
      capabilityCatalogIds.push('render-html', 'render-diagram')
    }
    if (capabilityLoadAvailable && browserAutomationMcpServer != null) {
      capabilityCatalogIds.push('browser-automation')
    }
    if (capabilityLoadAvailable && computerUseMcp != null) {
      capabilityCatalogIds.push('computer-use')
    }
    const capabilityCatalogPrompt = buildCapabilityCatalogPrompt(capabilityCatalogIds)
    // 显式过滤 spark_platform 时的全文手册回退抑制：capability_load 不可用时各能力
    // 会回退为全文常驻注入（M-1「手册不丢失」纪律防的是 agent 白名单的意外组合）；
    // 但用户显式过滤 platform 后若仍注入全文手册，等于把省掉的声明段换成更大的
    // 手册正文，与过滤意图相反。显式过滤是用户主权选择：status 状态行与工具
    // schema 保留，可发现性不归零，仅抑制全文回退。agent 白名单导致 platform
    // 未挂的场景不在此列（保持既有回退，字节级兼容）。
    const platformFilteredByUser =
      promptFilterDisabledBuiltinNames.has('spark_platform') && platformMcpServer == null
    const composedSkillSystemPrompt = joinDistinctPromptSections(
      runtimeContext.skillSystemPrompt,
      // 项目内技能目录段（[Project Local Skills Catalog]）随 inject:projectContext
      // 一起过滤（与规则文件同源，都是 ProjectContextService.discover 的产物）。
      projectContextDisabled ? undefined : projectContext.skillSystemPrompt,
      capabilityCatalogPrompt,
      imageGenerationContext?.statusPrompt,
      !capabilityLoadAvailable && !platformFilteredByUser && imageGenerationContext != null
        ? IMAGE_GENERATION_GUIDE_PROMPT
        : undefined,
      mediaGenerationContext?.statusPrompt,
      !capabilityLoadAvailable && !platformFilteredByUser && mediaGenerationContext != null
        ? MEDIA_GENERATION_GUIDE_PROMPT
        : undefined,
      platformMcpServer != null ? PLATFORM_MANAGEMENT_SYSTEM_PROMPT : undefined,
      platformMcpServer != null ? SESSION_HISTORY_SYSTEM_PROMPT : undefined,
      webSearchMcpServer != null ? WEB_SEARCH_SYSTEM_PROMPT : undefined,
      presentFilesMcpServer != null ? PRESENT_FILES_SYSTEM_PROMPT : undefined,
      toolResultReaderAvailable ? TOOL_RESULT_SYSTEM_PROMPT : undefined,
      quickRepliesMcpServer != null ? QUICK_REPLIES_SYSTEM_PROMPT : undefined,
      !capabilityLoadAvailable && !platformFilteredByUser && quickRepliesMcpServer != null
        ? RENDER_HTML_SYSTEM_PROMPT
        : undefined,
      !capabilityLoadAvailable && !platformFilteredByUser && quickRepliesMcpServer != null
        ? RENDER_DIAGRAM_SYSTEM_PROMPT
        : undefined,
      computerUseMcp?.systemPrompt,
      !capabilityLoadAvailable && !platformFilteredByUser && computerUseMcp != null
        ? buildComputerUsePlaybookPrompt()
        : undefined,
      !capabilityLoadAvailable && !platformFilteredByUser && browserAutomationMcpServer != null
        ? BROWSER_AUTOMATION_SYSTEM_PROMPT
        : undefined,
      debugMcpServer != null ? DEBUG_MODE_SYSTEM_PROMPT : undefined,
      sparkWebToolEnabled ? SPARK_WEB_TOOL_SYSTEM_PROMPT : undefined,
    )

    // ── SDK Execution Path ─────────────────────────────────────────────────
    // Claude execution is SDK-only. If the SDK is missing or cannot load, fail
    // the turn with an actionable error instead of falling back to direct API.
    this.emitAndPersist(
      sessionId,
      turnId,
      {
        id: crypto.randomUUID(),
        type: 'project_context_loaded',
        sessionId,
        turnId,
        timestamp: new Date().toISOString(),
        seq: 0,
        ...(workspaceInfo?.rootPath != null ? { workspaceRoot: workspaceInfo.rootPath } : {}),
        sources: projectContext.sources,
        ...(projectContext.budget != null ? { budget: projectContext.budget } : {}),
        counts: {
          rules: projectContext.sources.filter(
            (source) => source.kind === 'rule' && source.included !== false,
          ).length,
          skills: projectContext.sources.filter(
            (source) => source.kind === 'skill' && source.included !== false,
          ).length,
          agents: projectContext.sources.filter(
            (source) => source.kind === 'agent' && source.included !== false,
          ).length,
        },
      },
      eventRepo,
    )

    // ── 白盒提示词快照 ─────────────────────────────────────────────────────
    // 捕获本轮完整提示词组成，发送到 Renderer 供审计面板展示。
    // 运行时日志开关（telemetry.data.runtimeLogEnabled，默认关闭）：关闭时仅保留续会话
    // 所需元数据，丢弃 systemPromptSections / userMessage / runtimeLoadStatus 三大
    // 文本块，避免每轮几十 KB 的提示词快照长期累积撑大 spark.db。
    {
      const runtimeLogEnabled = readRuntimeLogEnabled(new SettingsRepository(this.db))
      const promptSections: PromptSectionSnapshot[] = []
      if (composedSkillSystemPrompt && composedSkillSystemPrompt.trim().length > 0) {
        promptSections.push({
          label: 'Skill Prompt',
          content: composedSkillSystemPrompt,
          charCount: composedSkillSystemPrompt.length,
          estimatedTokens: estimateTokensBounded(composedSkillSystemPrompt),
        })
      }
      if (composedSystemPrompt && composedSystemPrompt.trim().length > 0) {
        promptSections.push({
          label: 'System Prompt',
          content: composedSystemPrompt,
          charCount: composedSystemPrompt.length,
          estimatedTokens: estimateTokensBounded(composedSystemPrompt),
        })
      }
      // 只统计本轮由 Spark 实际注入的 System / Skill 提示词，不估算 SDK 内置预设。
      promptSections.push(createAppliedPromptSummary(promptSections))
      const toolCountEstimate = 12 // built-in coding agent tools (Read, Write, Edit, Bash, Glob, Grep, ...)
      const runtimeLoadStatus = [
        makeRuntimeLoadStatus('managed-agent', 'Managed Agent Prompt', managedAgentPrompt),
        makeRuntimeLoadStatus('team-member', 'Team Member Context', teamMemberContextPrompt),
        makeRuntimeLoadStatus(
          'team-roster',
          'Team Roster',
          teamRosterPrompt,
          teamConfig?.memberAgentIds.length,
        ),
        makeRuntimeLoadStatus('team-instructions', 'Team Instructions', teamInstructionsPrompt),
        makeRuntimeLoadStatus(
          'rules',
          'Rules',
          runtimeRulesPrompt,
          activeRules.length + managedRules.length,
        ),
        makeRuntimeLoadStatus('memory', 'Memory', memoryBlock),
        makeRuntimeLoadStatus(
          'system-prompt',
          'System Prompt Layer',
          runtimeContext.promptConfig.system.content,
        ),
        makeRuntimeLoadStatus(
          'agent-prompt',
          'Agent Prompt Layer',
          runtimeContext.promptConfig.agent.content,
        ),
        makeRuntimeLoadStatus(
          'project-prompt',
          'Project Prompt Layer',
          runtimeContext.promptConfig.project.content,
        ),
        makeRuntimeLoadStatus(
          'session-prompt',
          'Session Prompt Layer',
          runtimeContext.promptConfig.session.content,
        ),
        makeRuntimeLoadStatus(
          'project-context',
          'Project Context',
          projectContext.systemPrompt,
          projectContext.sources.length,
        ),
        makeRuntimeLoadStatus('selected-skill', 'Selected Skill Prompt', explicitSkillPrompt),
        makeRuntimeLoadStatus(
          'available-skills',
          'Available Skills Catalog',
          runtimeContext.skillSystemPrompt,
          runtimeContext.skillConfig.effectiveSkillIds.length,
        ),
        makeRuntimeLoadStatus(
          'capability-catalog',
          'Capability Catalog',
          capabilityCatalogPrompt,
          capabilityCatalogIds.length,
        ),
        makeRuntimeLoadStatus(
          'conversation-history',
          'Conversation History',
          conversationHistoryPrompt,
        ),
      ]
      this.emitAndPersist(
        sessionId,
        turnId,
        {
          id: crypto.randomUUID(),
          type: 'turn_prompt_snapshot',
          sessionId,
          turnId,
          timestamp: new Date().toISOString(),
          seq: 0,
          userMessage: runtimeLogEnabled ? buildUserMessageSnapshot(message, turnAttachments) : '',
          systemPromptSections: runtimeLogEnabled ? promptSections : [],
          model,
          providerProfileId: effectiveRuntimeProviderProfileId,
          adapterKind,
          permissionMode,
          toolCount: toolCountEstimate,
          sdkSessionId,
          ...userMessagePresentation,
          ...(runtimeLogEnabled ? { runtimeLoadStatus } : {}),
          ...(resolveEngineKind(agentAdapter) === 'claude-sdk' ? { sdkPreset: 'claude_code' } : {}),
        },
        eventRepo,
      )
    }

    // ── Context Ledger ──────────────────────────────────────────────────
    // Emit a detailed token breakdown of all context sections for UI display
    {
      const attachmentPromptLedger = buildAttachmentPromptLedger(turnAttachments)
      // 原生 resume / 常驻 app-server 路径：历史由 runtime 内部维护、不注入 Spark
      // prompt，若账本缺历史段，「上下文用量」会恒等于静态 prompt 规模冻结不动。
      // 用上一轮最后一次真实请求的 prompt 规模反推展示用历史段（clamp 到窗口）。
      const runtimeManagedHistory = canResumeSdkSession || usePersistentCodexAppServer
      const codexRuntimeContext = usePersistentCodexAppServer
        ? getLastCodexRuntimeContextSnapshot(eventRepo, sessionId)
        : undefined
      // Codex SDK 的 turn.completed.usage 是整轮多请求累计消耗，不能回填窗口。
      // 只有 app-server 的独立快照可作为 Codex native history；Claude resume 保持
      // 原有 per-call usage 选择逻辑，不进入 Codex 分支。
      const lastRealPromptTokens = usePersistentCodexAppServer
        ? codexRuntimeContext?.usedTokens
        : canResumeSdkSession && adapterKind !== 'codex'
          ? getLastRealPromptTokens(eventRepo, sessionId)
          : undefined
      const { sections: ledgerSections, totalEstimatedTokens } = buildContextLedger({
        skillPrompt: composedSkillSystemPrompt,
        systemPrompt: contextLedgerSystemPrompt,
        projectContextPrompt: projectContext.systemPrompt,
        ...(projectContext.budget?.usedTokens != null
          ? { projectContextUsedTokens: projectContext.budget.usedTokens }
          : {}),
        projectContextTruncated: projectContext.budget?.truncated ?? false,
        // resume 成功路径不注入 Spark 历史；SDK 内部维护完整 history。
        // resumeRecoveryHistoryPrompt 是 standby，不计入本轮实际 prompt ledger。
        conversationHistoryLabel: runtimeManagedHistory
          ? 'Conversation History (native resume)'
          : storedContinuitySummary != null
            ? 'Continuity Capsule + Recent Exact History'
            : 'Conversation History',
        conversationHistoryPrompt,
        ...(lastRealPromptTokens != null
          ? {
              conversationHistoryUsedTokens: Math.min(lastRealPromptTokens, contextWindowTokens),
            }
          : {}),
        userMessage: message,
        attachmentPrompt: attachmentPromptLedger,
      })
      runtimeMetrics.recordPromptEstimate(totalEstimatedTokens)

      this.emitAndPersist(
        sessionId,
        turnId,
        {
          id: crypto.randomUUID(),
          type: 'context_ledger',
          sessionId,
          turnId,
          timestamp: new Date().toISOString(),
          seq: 0,
          sections: ledgerSections,
          totalEstimatedTokens,
          softLimitTokens: softContextLimitTokens,
          contextWindowTokens,
          usagePercent:
            softContextLimitTokens > 0
              ? Math.round((totalEstimatedTokens / softContextLimitTokens) * 100)
              : 0,
        },
        eventRepo,
      )
    }

    const activeGoalForTurn = new GoalRepository(this.db).getCurrent(sessionId)
    // goal 包装策略：
    // - spark-loop：迭代 turn 的 prompt 已自包含完整契约（buildGoalIterationPrompt），
    //   不再叠加执行器侧的 Goal Contract 包装（避免双份 prompt）；普通用户 turn 在
    //   goal 活跃期间执行（典型：sendQueuedTurnNow 打断迭代）时仍包装，驱动其输出
    //   spark-goal-status 块供循环解析续跑。
    // - codex-native：只有迭代 turn（startGoalLoop 派发）才翻译为 /goal <objective>；
    //   普通用户消息保持原文，避免每条消息都重述一遍目标。
    const isGoalIterationTurn = userMessagePresentation?.turnSource === 'goal_iteration'
    const shouldAttachGoalConfig =
      activeGoalForTurn?.status === 'active' &&
      (activeGoalForTurn.mode === 'codex-native' ? isGoalIterationTurn : !isGoalIterationTurn)
    const goalConfig = shouldAttachGoalConfig
      ? {
          id: activeGoalForTurn.id,
          objective: activeGoalForTurn.objective,
          mode: activeGoalForTurn.mode,
          successCriteria: activeGoalForTurn.successCriteria,
          progressLog: activeGoalForTurn.progressLog,
        }
      : undefined

    if (resolveEngineKind(agentAdapter) === 'claude-sdk') {
      const iterationOverride = this.iterationOverrides.get(sessionId)
      const observedInvocation = (snapshot: SDKInvocationSnapshot): void => {
        runtimeMetrics.markRequestSent()
        invocationObserver?.(snapshot)
      }
      const sdkConfig: SDKExecutorConfig = {
        apiKey,
        ...(automation.unattended ? { unattended: true } : {}),
        ...(isLocalCli && activeCliSparkOverride == null ? { useLocalConfig: true } : {}),
        model,
        workspaceRootPath,
        // worktree 会话：项目配置树（hooks/permissions/.claude）从主仓库根读取，
        // 不随分支漂移（Claude SDK 0.3.278+ projectConfigRoot）。
        ...(workspaceInfo?.worktreeMeta?.baseRepoRoot != null &&
        workspaceInfo.worktreeMeta.baseRepoRoot.trim().length > 0
          ? { projectConfigRoot: workspaceInfo.worktreeMeta.baseRepoRoot }
          : {}),
        permissionMode,
        ...(config.apiEndpoint != null ? { apiEndpoint: config.apiEndpoint } : {}),
        ...(config.apiEndpointFullUrl === true ? { apiEndpointFullUrl: true } : {}),
        ...(config.haikuModel != null ? { haikuModel: config.haikuModel } : {}),
        ...(config.sonnetModel != null ? { sonnetModel: config.sonnetModel } : {}),
        ...(config.opusModel != null ? { opusModel: config.opusModel } : {}),
        // AutoRouter 子代理档位映射优先于执行器渠道自带档位：
        // SDK 原生 Task 子代理（含 Explore/Plan）按 router 强度分级执行。
        ...(autoRouterTierModels != null
          ? {
              haikuModel: autoRouterTierModels.haiku,
              sonnetModel: autoRouterTierModels.sonnet,
              opusModel: autoRouterTierModels.opus,
            }
          : {}),
        ...(composedSystemPrompt != null ? { systemPrompt: composedSystemPrompt } : {}),
        ...(resumeRecoveryHistoryPrompt != null
          ? { resumeFallbackSystemPrompt: resumeRecoveryHistoryPrompt }
          : {}),
        ...(composedSkillSystemPrompt != null
          ? { skillSystemPrompt: composedSkillSystemPrompt }
          : {}),
        ...(runtimeContext.customEnv != null ? { customEnv: runtimeContext.customEnv } : {}),
        promptFilterMcpSignature: promptFilterMcpSignature(promptFilterDisabled),
        projectSettingsEnabled: !projectContextDisabled,
        ...((): { skillPlugins?: string[]; nativeSkills?: string[] | 'all' } => {
          // Claude 原生渐进式披露：以本地插件加载托管技能目录，SDK 注入 name+desc
          // 并提供原生 Skill 工具自主加载完整指令。失败/无插件时回落 skills_load 工具
          // （此时共享段已强制保留 spark_platform，见 M-1 回落）。
          // 白名单模式下改传生效技能名单（SDK 原生语义：未列出技能从目录隐藏且被
          // Skill 工具拒绝），与提示词目录同源收敛（native-skill-filter.ts）。
          return nativeSkillPlugins != null
            ? {
                skillPlugins: nativeSkillPlugins,
                nativeSkills: buildNativeSkillsFilter(runtimeContext.skillConfig),
              }
            : {}
        })(),
        ...(agentMcpSelection.userServerIds != null
          ? { agentMcpAllowList: agentMcpSelection.userServerIds }
          : {}),
        agentMcpSelectionSignature: agentMcpSelectionSignature(runtimeAgent.mcpServerIds),
        agentSkillFaceSignature: buildSkillFaceSignature(runtimeContext.skillConfig),
        ...(imageGenerationContext != null
          ? { imageGenerationMcpServer: imageGenerationContext.mcpServer }
          : {}),
        ...(mediaGenerationContext != null
          ? { mediaGenerationMcpServer: mediaGenerationContext.mcpServer }
          : {}),
        ...(teamMcpServer != null ? { teamMcpServer } : {}),
        ...(platformMcpServer != null ? { platformManagementMcpServer: platformMcpServer } : {}),
        ...(pluginRuntimeMcp != null
          ? {
              pluginRuntimeMcpServer: pluginRuntimeMcp.server,
              pluginRuntimeToolNames: pluginRuntimeMcp.toolNames,
            }
          : {}),
        ...(webSearchMcpServer != null ? { webSearchMcpServer } : {}),
        ...(subAppMcpServer != null ? { subAppMcpServer } : {}),
        ...(voiceControlMcpServer != null ? { voiceControlMcpServer } : {}),
        ...(presentFilesMcpServer != null ? { presentFilesMcpServer } : {}),
        ...(quickRepliesMcpServer != null ? { quickRepliesMcpServer } : {}),
        ...(browserAutomationMcpServer != null ? { browserAutomationMcpServer } : {}),
        ...(computerUseMcp != null
          ? {
              computerUseMcpServer: computerUseMcp.server,
              computerUseAllowedTools: computerUseMcp.allowedTools,
              allowedTools: computerUseMcp.allowedTools,
            }
          : {}),
        ...(debugMcpServer != null ? { debugMcpServer } : {}),
        ...(iterationOverride != null ? { maxTurnCount: iterationOverride } : {}),
        ...(config.maxTokens != null ? { maxTokens: config.maxTokens } : {}),
        contextWindowTokens,
        ...(effectiveReasoningEffort != null ? { reasoningEffort: effectiveReasoningEffort } : {}),
        ...(normalizeReasoningBudgetTokens(agent.metadata.reasoningBudgetTokens) != null
          ? {
              reasoningBudgetTokens: normalizeReasoningBudgetTokens(
                agent.metadata.reasoningBudgetTokens,
              ),
            }
          : {}),
        // SDK 0.3.280+ verbatimPrompts：metadata 显式 true 才透传，默认不传保持现状。
        ...(agent.metadata.verbatimPrompts === true ? { verbatimPrompts: true } : {}),
        ...(turnAttachments.length > 0 ? { attachments: turnAttachments } : {}),
        ...(attachmentDirectories.length > 0
          ? { additionalDirectories: attachmentDirectories }
          : {}),
        enableCheckpoints: true,
        sdkSessionId,
        continueSession: canResumeSdkSession,
        ...(this.onHookTrigger != null ? { applicationHookCallback: this.onHookTrigger } : {}),
        ...(this.onApproval != null
          ? {
              approvalCallback: async (
                sid: string,
                toolName: string,
                toolInput: Record<string, unknown>,
                context: SDKPermissionRequestContext,
              ) => {
                this.emitAgentStatusEvent(sid, turnId, eventRepo, 'waiting_permission')
                // 执行连续性（Phase 3A）：权限请求先落 execution_waits 再推 UI（方案 §11.4）。
                const continuityWaitId = this.executionSupervisor.recordWaitOpened(
                  turnId,
                  'permission',
                  { toolName, requestId: context.requestId ?? null },
                  `permission:${toolName}`,
                )
                try {
                  const decision = await this.onApproval!(sid, toolName, toolInput, {
                    ...context,
                    turnId,
                  })
                  if (continuityWaitId != null) {
                    const denied =
                      decision === false ||
                      (decision != null &&
                        typeof decision === 'object' &&
                        (('behavior' in decision && decision.behavior === 'deny') ||
                          ('allowed' in decision && decision.allowed === false)))
                    this.executionSupervisor.recordWaitAnswered(
                      continuityWaitId,
                      denied ? 'denied' : 'answered',
                      { toolName, decision: decision as unknown },
                    )
                  }
                  return decision
                } finally {
                  this.emitAgentStatusEvent(sid, turnId, eventRepo, 'thinking')
                }
              },
            }
          : {}),
        ...(this.onQuestion != null && !automation.unattended
          ? {
              questionCallback: async (
                sid: string,
                questions: UserQuestionPrompt[],
                context: SDKQuestionRequestContext,
              ) => {
                const releaseQuestionGate = this.pendingUserQuestionGate.enter(sid)
                this.emitAgentStatusEvent(sid, turnId, eventRepo, 'waiting_user')
                // Hook V2：提问进入等待即发射（questionId 为稳定源；缺省时桥内生成）。
                this.hookLifecycleBridge?.questionRequested(sid, turnId, {
                  ...(context.questionId != null ? { questionId: context.questionId } : {}),
                  ...(context.requestId != null ? { requestId: context.requestId } : {}),
                  questions: questions.map((question) => ({
                    title: question.header,
                    description: question.question,
                  })),
                })
                // 执行连续性（Phase 3A）：提问先落 execution_waits 再推 UI；
                // 回答先落库（幂等去重）再由原控制流唤醒（方案 §6.5/§11.4）。
                const continuityWaitId = this.executionSupervisor.recordWaitOpened(
                  turnId,
                  'question',
                  {
                    questionId: context.questionId ?? null,
                    requestId: context.requestId ?? null,
                    questions,
                  },
                )
                try {
                  const answers = await this.onQuestion!(sid, questions, { ...context, turnId })
                  if (continuityWaitId != null) {
                    this.executionSupervisor.recordWaitAnswered(continuityWaitId, 'answered', {
                      questionId: context.questionId ?? null,
                      answers: answers as unknown,
                    })
                  }
                  return answers
                } finally {
                  releaseQuestionGate()
                  this.emitAgentStatusEvent(sid, turnId, eventRepo, 'thinking')
                  if (!this.pendingUserQuestionGate.isBlocked(sid)) {
                    setTimeout(() => this.startNextQueuedTurn(sid), 0)
                  }
                }
              },
            }
          : {}),
        ...(goalConfig != null ? { goal: goalConfig } : {}),
        invocationObserver: observedInvocation,
      }
      const turnOptions: TryStartSDKTurnOptions = {
        ...(isMentionTurn ? { mentionAgentId: agent.id } : {}),
        primaryWorkspaceId: primaryWorkspaceId ?? '',
        agentId: agent.id,
        workspaceRootPath,
        ...userMessagePresentation,
        runtimeMetrics,
        ...(userMessageAlreadyPersisted ? { userMessageAlreadyPersisted: true } : {}),
        ...(sessionReferences != null && sessionReferences.length > 0 ? { sessionReferences } : {}),
      }
      // 首轮标题精炼：远程渠道直接用当前凭据；本地 CLI 渠道（宿主 OAuth 无直连
      // key）借 resolveSessionTitleTarget 的默认渠道回退链出标题，无可用渠道则跳过。
      // Mention turn 不参与首轮标题精炼（会话已有上下文）。
      if (shouldGenerateSessionTitle && !isMentionTurn) {
        const titleCtx = await this.buildFirstTurnTitleContext({
          provider,
          config,
          apiKey,
          model,
          userMessage: resolveUserMessageDisplayText(userMessagePresentation, message),
        })
        if (titleCtx != null) turnOptions.firstTurnTitleContext = titleCtx
      }
      await this.tryStartSDKTurn(
        sessionId,
        turnId,
        message,
        eventRepo,
        sessionRepo,
        sdkConfig,
        turnOptions,
      )
      return
    }

    const observedInvocation = (snapshot: SDKInvocationSnapshot): void => {
      runtimeMetrics.markRequestSent()
      invocationObserver?.(snapshot)
    }
    // ---- Spark 引擎分支（adapter 'spark'）----
    // Spark 引擎消费宿主提示词、技能快照、customEnv、MCP 与模型预算；所有外部
    // 注入仍经 Spark 自己的 schema、权限和事件账本边界收敛。
    if (adapterKind === 'spark') {
      const sparkRoute = resolveSparkUpstreamProtocol(provider.provider_type, config.codexApiKind)
      const persistUserMessage = (): void => {
        if (userMessageAlreadyPersisted) return
        this.emitAndPersist(
          sessionId,
          turnId,
          {
            ...makeEventBase(sessionId, turnId),
            type: 'user_message',
            content: message,
            ...userMessagePresentation,
            ...(sessionReferences != null && sessionReferences.length > 0
              ? { sessionReferences }
              : {}),
          },
          eventRepo,
        )
      }
      if (!sparkRoute.ok) {
        // 组装期协议不可映射（如 chat/completions 渠道）：以明确错误终态收束本轮。
        persistUserMessage()
        this.emitAndPersist(
          sessionId,
          turnId,
          {
            ...makeEventBase(sessionId, turnId),
            type: 'agent_error',
            code: 'SPARK_PROTOCOL_UNMAPPABLE',
            message: sparkRoute.reason,
            retryable: false,
          },
          eventRepo,
        )
        this.emitAndPersist(
          sessionId,
          turnId,
          {
            ...makeEventBase(sessionId, turnId),
            type: 'agent_status',
            status: 'error',
            message: 'Spark 引擎无法使用该渠道',
          },
          eventRepo,
        )
        sessionRepo.updateStatus(sessionId, 'error')
        return
      }
      const sparkCustomMcpServers = await this.getMcpTooling().buildMcpServersForSDK(
        agentMcpSelection.userServerIds,
        sessionId,
      )
      const sparkMemoryMcpServer = await this.getMcpTooling().resolveSparkMemoryMcpServer(
        sessionId,
        workspaceRootPath,
        runtimeAgent.id,
      )
      const sparkWikiMcpServer = await this.getMcpTooling()
        .resolveSparkWikiMcpServer(sessionId)
        .catch(() => null)
      const sparkSessionMcpServer = await this.resolveSparkSessionMcpServer(sessionId)
      const sparkVoiceControlServer = await this.getMcpTooling()
        .resolveVoiceControlMcpServer(sessionId)
        .catch(() => null)
      const sparkToolResultServer = resolveToolResultReaderMcpServer(workspaceRootPath)
      const sparkMcpRuntime = buildSparkEngineMcpRuntime({
        customServers: sparkCustomMcpServers,
        ...(imageGenerationContext != null
          ? { imageServer: imageGenerationContext.mcpServer }
          : {}),
        ...(mediaGenerationContext != null
          ? { mediaServer: mediaGenerationContext.mcpServer }
          : {}),
        ...(teamMcpServer != null
          ? {
              teamServer: teamMcpServer,
              teamToolNames: [
                ...(this.teamMcpToolNames.get(teamMcpServer) ??
                  new Set(['agent_dispatch', 'agent_dispatch_batch'])),
              ].map((name) => `mcp__${SPARK_TEAM_MCP_SERVER_NAME}__${name}`),
            }
          : {}),
        ...(platformMcpServer != null ? { platformServer: platformMcpServer } : {}),
        ...(pluginRuntimeMcp != null
          ? { pluginServer: pluginRuntimeMcp.server, pluginToolNames: pluginRuntimeMcp.toolNames }
          : {}),
        ...(webSearchMcpServer != null ? { searchServer: webSearchMcpServer } : {}),
        ...(subAppMcpServer != null ? { subAppServer: subAppMcpServer } : {}),
        ...(presentFilesMcpServer != null ? { filesServer: presentFilesMcpServer } : {}),
        ...(quickRepliesMcpServer != null ? { uiServer: quickRepliesMcpServer } : {}),
        ...(browserAutomationMcpServer != null
          ? { browserServer: browserAutomationMcpServer }
          : {}),
        ...(computerUseMcp != null
          ? {
              computerServer: computerUseMcp.server,
              computerToolNames: computerUseMcp.allowedTools,
            }
          : {}),
        ...(debugMcpServer != null ? { debugServer: debugMcpServer } : {}),
        ...(sparkMemoryMcpServer != null ? { memoryServer: sparkMemoryMcpServer } : {}),
        ...(sparkWikiMcpServer != null ? { wikiServer: sparkWikiMcpServer } : {}),
        ...(sparkSessionMcpServer != null ? { sessionServer: sparkSessionMcpServer } : {}),
        ...(sparkVoiceControlServer != null ? { voiceControlServer: sparkVoiceControlServer } : {}),
        ...(sparkToolResultServer != null ? { toolResultServer: sparkToolResultServer } : {}),
      })
      const governedSparkMcpServers = governMcpServers(sparkMcpRuntime.servers, {
        workspaceRootPath,
        nodeExecutable: tryResolveMcpNodeRuntimeExecutable(),
        proxyServerPath: resolveToolResultProxyMcpServerPath(),
        readerServer: sparkToolResultServer,
      })
      runtimeMetrics.recordMcpConfiguration(
        Object.keys(governedSparkMcpServers),
        this.mcpService.getConnectedToolCatalogs(),
      )
      runtimeMetrics.pauseMcpConfiguration()
      // spark-auto 危险性评估：仅交互会话注入宿主 LLM 分类器（灰区命令判危险 →
      // 引擎 ask → approvalCallback 弹卡）。unattended 定时任务无人值守不弹卡，
      // 不注入，维持引擎「无 classifier 兜底放行」语义。
      const settingsRepoForDanger = new SettingsRepository(this.db)
      const dangerModelService =
        this.onApproval != null && automation.unattended !== true
          ? new ModelService(
              new ModelProfileRepository(this.db),
              new ProviderProfileRepository(this.db),
              (category: string, key: string) => settingsRepoForDanger.get(category, key),
              () => this.activeChatModelBySession.get(sessionId) ?? null,
            )
          : null
      const sparkConfig: SDKExecutorConfig = {
        apiKey,
        model,
        workspaceRootPath,
        permissionMode,
        contextWindowTokens,
        ...(composedSystemPrompt != null ? { systemPrompt: composedSystemPrompt } : {}),
        ...(composedSkillSystemPrompt != null
          ? { skillSystemPrompt: composedSkillSystemPrompt }
          : {}),
        ...(runtimeContext.customEnv != null ? { customEnv: runtimeContext.customEnv } : {}),
        promptFilterMcpSignature: promptFilterMcpSignature(promptFilterDisabled),
        ...(Object.keys(governedSparkMcpServers).length > 0
          ? { mcpServers: governedSparkMcpServers }
          : {}),
        ...(sparkMcpRuntime.allowedTools.length > 0
          ? { allowedTools: [...sparkMcpRuntime.allowedTools] }
          : {}),
        ...(config.maxTokens != null ? { maxTokens: config.maxTokens } : {}),
        ...(effectiveReasoningEffort != null ? { reasoningEffort: effectiveReasoningEffort } : {}),
        ...(normalizeReasoningBudgetTokens(agent.metadata.reasoningBudgetTokens) != null
          ? {
              reasoningBudgetTokens: normalizeReasoningBudgetTokens(
                agent.metadata.reasoningBudgetTokens,
              ),
            }
          : {}),
        // SDK 0.3.280+ verbatimPrompts：metadata 显式 true 才透传，默认不传保持现状。
        ...(agent.metadata.verbatimPrompts === true ? { verbatimPrompts: true } : {}),
        ...(config.apiEndpoint != null ? { apiEndpoint: config.apiEndpoint } : {}),
        ...(config.apiEndpointFullUrl === true ? { apiEndpointFullUrl: true } : {}),
        sparkUpstreamProtocol: sparkRoute.protocol,
        ...(sparkLedgerSessionId != null
          ? { sdkSessionId: sparkLedgerSessionId, continueSession: true }
          : {}),
        sparkSessionIdObserver: (sparkSessionId) => {
          sessionRepo.patchMetadata(
            sessionId,
            createSparkLedgerBindingPatch(sessionRepo.getMetadata(sessionId), {
              bindingKey: sparkLedgerBindingKey,
              sparkSessionId,
            }),
          )
        },
        // 执行连续性（Phase 2 深化 / L3）：账本重放后按三态证据精确调和 Effect
        // （confirmed / unknown / 未派发跳过），替代纯保守的人工确认。作用域为
        // 会话级 —— 崩溃 Run 与本次恢复 Turn 是不同 turnId，必须按会话定位目标。
        sparkLedgerRecoveredObserver: (evidence) => {
          this.executionSupervisor.reconcileEffectsFromEngineLedger(sessionId, {
            resultCallIds: evidence.resultCallIds,
            orphanIntentCallIds: evidence.orphanIntentCallIds,
            undeliveredCallIds: evidence.undeliveredCallIds,
          })
        },
        ...(dangerModelService != null
          ? {
              dangerClassifier: createSparkDangerClassifierFromComplete({
                complete: (prompt, opts) => dangerModelService.complete(prompt, opts),
                sessionId,
              }),
            }
          : {}),
        ...(this.onApproval != null
          ? {
              // 审批桥（M3）：与 claude 分支同构——弹卡等待前后切换 waiting_permission
              // 状态；卡片/规则/超时由 desktop 侧 permission service 统一处理。
              approvalCallback: async (
                sid: string,
                toolName: string,
                toolInput: Record<string, unknown>,
                context: SDKPermissionRequestContext,
              ) => {
                this.emitAgentStatusEvent(sid, turnId, eventRepo, 'waiting_permission')
                // 执行连续性（Phase 3A）：权限请求先落 execution_waits 再推 UI（方案 §11.4）。
                const continuityWaitId = this.executionSupervisor.recordWaitOpened(
                  turnId,
                  'permission',
                  { toolName, requestId: context.requestId ?? null },
                  `permission:${toolName}`,
                )
                try {
                  const decision = await this.onApproval!(sid, toolName, toolInput, {
                    ...context,
                    turnId,
                  })
                  if (continuityWaitId != null) {
                    const denied =
                      decision === false ||
                      (decision != null &&
                        typeof decision === 'object' &&
                        (('behavior' in decision && decision.behavior === 'deny') ||
                          ('allowed' in decision && decision.allowed === false)))
                    this.executionSupervisor.recordWaitAnswered(
                      continuityWaitId,
                      denied ? 'denied' : 'answered',
                      { toolName, decision: decision as unknown },
                    )
                  }
                  return decision
                } finally {
                  this.emitAgentStatusEvent(sid, turnId, eventRepo, 'thinking')
                }
              },
            }
          : {}),
        invocationObserver: observedInvocation,
      }
      const sparkTurnOptions: TryStartSDKTurnOptions = {
        ...(isMentionTurn ? { mentionAgentId: agent.id } : {}),
        primaryWorkspaceId: primaryWorkspaceId ?? '',
        agentId: agent.id,
        workspaceRootPath,
        ...userMessagePresentation,
        runtimeMetrics,
        ...(userMessageAlreadyPersisted ? { userMessageAlreadyPersisted: true } : {}),
        ...(sessionReferences != null && sessionReferences.length > 0 ? { sessionReferences } : {}),
      }
      if (shouldGenerateSessionTitle && !isMentionTurn) {
        const titleCtx = await this.buildFirstTurnTitleContext({
          provider,
          config,
          apiKey,
          model,
          userMessage: resolveUserMessageDisplayText(userMessagePresentation, message),
        })
        if (titleCtx != null) sparkTurnOptions.firstTurnTitleContext = titleCtx
      }
      await this.tryStartSparkEngineTurn(
        sessionId,
        turnId,
        message,
        eventRepo,
        sessionRepo,
        sparkConfig,
        sparkTurnOptions,
      )
      return
    }
    const openAIChatTools =
      config.codexApiKind === 'chat'
        ? (
            await this.listUnifiedTools({
              sessionId,
              turnId,
              ...(primaryWorkspaceId != null ? { projectId: primaryWorkspaceId } : {}),
              agentId: runtimeAgent.id,
              ...(workflow?.id != null ? { workflowId: workflow.id } : {}),
            })
          ).map((entry) => ({
            name: entry.qualifiedName,
            description: entry.tool.description,
            inputSchema: entry.tool.inputSchema,
            risk: entry.tool.risk,
            invoke: entry.invoke,
          }))
        : []
    const codexConfig: SDKExecutorConfig = {
      apiKey,
      ...(automation.unattended ? { unattended: true } : {}),
      ...(isLocalCli ? { useLocalConfig: true } : {}),
      ...(isLocalCli && resolveEngineKind(agentAdapter) === 'codex'
        ? { disableCodexNativeSkills: true }
        : {}),
      model,
      supportsVision: providerModelSupportsCodexVision(config.modelType),
      workspaceRootPath,
      permissionMode,
      ...(config.apiEndpoint != null ? { apiEndpoint: config.apiEndpoint } : {}),
      ...(config.apiEndpointFullUrl === true ? { apiEndpointFullUrl: true } : {}),
      ...(config.codexApiKind != null ? { codexApiKind: config.codexApiKind } : {}),
      ...(openAIChatTools.length > 0 ? { openAIChatTools } : {}),
      ...(activeCliSparkOverride != null || (!isLocalCli && provider.provider_type !== 'anthropic')
        ? {
            codexCliProvider: buildCodexCliModelProviderConfig({
              providerProfileId: effectiveRuntimeProviderProfileId,
              providerName: provider.name,
              apiKind: config.codexApiKind ?? 'responses',
              apiKey,
              ...(config.apiEndpoint !== undefined ? { apiEndpoint: config.apiEndpoint } : {}),
              apiEndpointFullUrl: config.apiEndpointFullUrl === true,
            }),
          }
        : {}),
      ...(composedSystemPrompt != null ? { systemPrompt: composedSystemPrompt } : {}),
      ...(usePersistentCodexAppServer
        ? buildPersistentCodexAppServerConfig({
            runtimeLeaseKey: codexRuntimeLeaseKey,
            bindingKey: codexNativeThreadBindingKey,
            metadataJson: session.metadata_json,
            ...(resumeRecoveryHistoryPrompt != null
              ? { resumeFallbackSystemPrompt: resumeRecoveryHistoryPrompt }
              : {}),
            onBinding: (binding) => {
              const patch = createCodexNativeThreadMetadataPatch(
                sessionRepo.getMetadata(sessionId),
                binding,
              )
              sessionRepo.patchMetadata(sessionId, patch)
            },
          })
        : {}),
      ...(composedSkillSystemPrompt != null
        ? { skillSystemPrompt: composedSkillSystemPrompt }
        : {}),
      ...(runtimeContext.customEnv != null ? { customEnv: runtimeContext.customEnv } : {}),
      promptFilterMcpSignature: promptFilterMcpSignature(promptFilterDisabled),
      ...(agentMcpSelection.userServerIds != null
        ? { agentMcpAllowList: agentMcpSelection.userServerIds }
        : {}),
      agentMcpSelectionSignature: agentMcpSelectionSignature(runtimeAgent.mcpServerIds),
      agentSkillFaceSignature: buildSkillFaceSignature(runtimeContext.skillConfig),
      ...(imageGenerationContext != null
        ? { imageGenerationMcpServer: imageGenerationContext.mcpServer }
        : {}),
      ...(mediaGenerationContext != null
        ? { mediaGenerationMcpServer: mediaGenerationContext.mcpServer }
        : {}),
      // FR-0b：codex Host 的团队工具面——createTeamMcpServer 对 codex consumer 返回
      // http 桥接型 server（Codex SDK chat-wire provider 同样可用），这里透传给
      // tryStartCodexCliTurn 挂载。漏掉此字段会导致 roster prompt 声称有工具而实际没有。
      ...(teamMcpServer != null ? { teamMcpServer } : {}),
      ...(platformMcpServer != null ? { platformManagementMcpServer: platformMcpServer } : {}),
      ...(pluginRuntimeMcp != null
        ? {
            pluginRuntimeMcpServer: pluginRuntimeMcp.server,
            pluginRuntimeToolNames: pluginRuntimeMcp.toolNames,
          }
        : {}),
      ...(usePersistentCodexAppServer
        ? this.codexRuntimeMcpResources.buildConfig([teamMcpServer, pluginRuntimeMcp?.server])
        : {}),
      ...(webSearchMcpServer != null ? { webSearchMcpServer } : {}),
      ...(subAppMcpServer != null ? { subAppMcpServer } : {}),
      ...(voiceControlMcpServer != null ? { voiceControlMcpServer } : {}),
      ...(presentFilesMcpServer != null ? { presentFilesMcpServer } : {}),
      ...(quickRepliesMcpServer != null ? { quickRepliesMcpServer } : {}),
      ...(browserAutomationMcpServer != null ? { browserAutomationMcpServer } : {}),
      ...(computerUseMcp != null
        ? {
            computerUseMcpServer: computerUseMcp.server,
            computerUseAllowedTools: computerUseMcp.allowedTools,
            allowedTools: computerUseMcp.allowedTools,
          }
        : {}),
      ...(debugMcpServer != null ? { debugMcpServer } : {}),
      ...(config.maxTokens != null ? { maxTokens: config.maxTokens } : {}),
      contextWindowTokens,
      ...(effectiveReasoningEffort != null ? { reasoningEffort: effectiveReasoningEffort } : {}),
      fastMode: effectiveFastMode,
      ...(turnAttachments.length > 0 ? { attachments: turnAttachments } : {}),
      ...(attachmentDirectories.length > 0 ? { additionalDirectories: attachmentDirectories } : {}),
      enableCheckpoints: false,
      sdkSessionId,
      continueSession: canResumeSdkSession,
      ...(userMessagePresentation?.clientMessageId != null
        ? { clientUserMessageId: userMessagePresentation.clientMessageId }
        : {}),
      ...(goalConfig != null ? { goal: goalConfig } : {}),
      invocationObserver: observedInvocation,
      runtimeMetricsObserver: (metrics) => runtimeMetrics.recordAdapterMetrics(metrics),
      // app-server 载具的交互审批回路（P2-1）：codex 原生审批请求（命令/文件变更）
      // 经 approvalCallback 走用户审批卡；载具侧负责 waiting_permission 状态与
      // 确定性兜底（无回调/unattended/回调异常 → deny，杜绝上游 turn 挂起）。
      ...(this.onApproval != null
        ? {
            approvalCallback: async (
              sid: string,
              toolName: string,
              toolInput: Record<string, unknown>,
              context: SDKPermissionRequestContext,
            ) => {
              // 执行连续性（Phase 3A）：codex app-server 审批先落 execution_waits。
              const continuityWaitId = this.executionSupervisor.recordWaitOpened(
                turnId,
                'permission',
                { toolName, requestId: context.requestId ?? null },
                `permission:${toolName}`,
              )
              const decision = await this.onApproval!(sid, toolName, toolInput, {
                ...context,
                turnId,
              })
              if (continuityWaitId != null) {
                const denied =
                  decision === false ||
                  (decision != null &&
                    typeof decision === 'object' &&
                    (('behavior' in decision && decision.behavior === 'deny') ||
                      ('allowed' in decision && decision.allowed === false)))
                this.executionSupervisor.recordWaitAnswered(
                  continuityWaitId,
                  denied ? 'denied' : 'answered',
                  { toolName, decision: decision as unknown },
                )
              }
              return decision
            },
          }
        : {}),
    }
    const codexTurnOptions: TryStartSDKTurnOptions = {
      ...(isMentionTurn ? { mentionAgentId: agent.id } : {}),
      primaryWorkspaceId: primaryWorkspaceId ?? '',
      agentId: agent.id,
      workspaceRootPath,
      ...userMessagePresentation,
      runtimeMetrics,
      ...(userMessageAlreadyPersisted ? { userMessageAlreadyPersisted: true } : {}),
      ...(sessionReferences != null && sessionReferences.length > 0 ? { sessionReferences } : {}),
    }
    // 与 claude 分支同款首轮标题精炼上下文（W2-D3 行为补齐：此前仅 claude 路径
    // 携带，codex 会话首轮永远拿不到 LLM 精炼标题）。本地 CLI 渠道借默认渠道。
    if (shouldGenerateSessionTitle && !isMentionTurn) {
      const titleCtx = await this.buildFirstTurnTitleContext({
        provider,
        config,
        apiKey,
        model,
        userMessage: resolveUserMessageDisplayText(userMessagePresentation, message),
      })
      if (titleCtx != null) codexTurnOptions.firstTurnTitleContext = titleCtx
    }
    await this.tryStartCodexCliTurn(
      sessionId,
      turnId,
      message,
      eventRepo,
      sessionRepo,
      codexConfig,
      codexTurnOptions,
    )
  }

  /**
   * Run the turn through the Claude Agent SDK, or fail explicitly when the SDK
   * is unavailable. Spark no longer falls back to direct Anthropic API.
   */
  private emitSdkRequiredError(params: {
    sessionId: string
    turnId: string
    message: string
    eventRepo: EventRepository
    sessionRepo: SessionRepository
    sdkName: string
    statusMessage: string
    detail: string
    rawError?: string
    sessionReferences?: SessionReferenceInput[]
  }): void {
    const makeBase = () => ({
      id: crypto.randomUUID(),
      sessionId: params.sessionId,
      turnId: params.turnId,
      timestamp: new Date().toISOString(),
      seq: 0,
    })

    this.emitAndPersist(
      params.sessionId,
      params.turnId,
      {
        ...makeBase(),
        type: 'user_message',
        content: params.message,
        ...(params.sessionReferences != null && params.sessionReferences.length > 0
          ? { sessionReferences: params.sessionReferences }
          : {}),
      },
      params.eventRepo,
    )
    this.emitAndPersist(
      params.sessionId,
      params.turnId,
      {
        ...makeBase(),
        type: 'agent_error',
        code: 'SDK_REQUIRED',
        message: `${params.sdkName} is required. ${params.detail}`,
        retryable: false,
        ...(params.rawError != null ? { rawError: params.rawError } : {}),
      },
      params.eventRepo,
    )
    this.emitAndPersist(
      params.sessionId,
      params.turnId,
      {
        ...makeBase(),
        type: 'agent_status',
        status: 'error',
        message: params.statusMessage,
      },
      params.eventRepo,
    )
    params.sessionRepo.updateStatus(params.sessionId, 'error')
  }

  // ─── W2-D2 turn 收尾提炼：两引擎执行体逐字节对称的生命周期段 ────────────────
  // 以下四个方法从 tryStartSDKTurn / tryStartCodexCliTurn 的 promise 收尾链提炼，
  // 提炼前两引擎各自逐字节相同；then 成功分支的后处理差异（resume 熔断 / 标题精炼 /
  // goal 解析 / 收尾顺序）留在调用点，待 W2-D3 统一管道时显式处理。

  /**
   * 成功分支的统一后处理（W2-D3 归一后两引擎完全一致）：
   * 引擎前置钩子（claude：resume 熔断重置）→ 完整正文归并 → 首轮标题精炼/重试
   * → goal 状态与契约块解析 → continuity 胶囊 → 记忆写入 → 成功尾段收尾。
   */
  private runTurnPostProcessing(args: {
    sessionId: string
    turnId: string
    executor: ActiveExecution
    sessionRepo: SessionRepository
    eventRepo: EventRepository
    config: SDKExecutorConfig
    options: TryStartSDKTurnOptions
    message: string
    completeAssistantEvents: AssistantMessageEvent[]
    emitUnpresentedMedia: () => void
    settleTerminalStatus: () => AgentStatusEvent['status'] | null
    /** claude 路径传：成功完成后重置 SDK resume 熔断器。 */
    onTurnSucceeded?: () => void
    /** 本轮文件变更数（claude 闭包现成；codex / spark 暂缺省，wiki milestone 关键词兜底）。 */
    fileChangeCount?: number
  }): void {
    args.onTurnSucceeded?.()
    // auto-router 轮次成功：清零执行器失败计数（半开恢复探针通过）。未登记为 no-op。
    this.autoRouterSupervisor.onTurnSuccess(args.turnId)
    const { sessionId, turnId } = args
    const assistantTurnText = collectCompleteAssistantTurnText(args.completeAssistantEvents)
    const titleCtx = args.options.firstTurnTitleContext
    if (titleCtx != null) {
      void this.refineSessionTitleAsync(sessionId, args.sessionRepo, {
        ...titleCtx,
        assistantMessage: assistantTurnText,
      }).then((retryWorthy) => {
        if (retryWorthy) {
          this.pendingTitleRefinements.set(sessionId, {
            ctx: { ...titleCtx, assistantMessage: assistantTurnText },
            retries: 0,
          })
        }
      })
    } else {
      this.maybeRetrySessionTitleRefinement(sessionId, args.sessionRepo)
    }
    if (assistantTurnText.length > 0) {
      this.updateGoalFromAssistantBlock(sessionId, assistantTurnText)
      this.updateGoalContractFromAssistantBlock(sessionId, assistantTurnText)
    }

    // Context Architecture V2：异步推进结构化会话胶囊。成功 resume 不读取它，
    // 但 Provider 切换、fresh 路径或 resume 失败恢复时可用；失败不影响主 turn。
    this.continuityCoordinator.schedule(sessionId, turnId, args.config.model)

    // ── Memory System：turn 完成后异步写入记忆（fire-and-forget） ──
    // 来源绑定（S2.1）：真实 turnId + 本轮 user_message 事件锚点（系统侧从
    // 事件流取得；此时刻 complete 行已持久化，事件可查）。
    void this.maybeWriteMemoryFromTurn(
      sessionId,
      args.options.primaryWorkspaceId ?? '',
      args.options.agentId ?? '',
      args.options.workspaceRootPath,
      args.message,
      assistantTurnText,
      {
        turnId,
        sourceEventId: args.eventRepo.findLastEventIdByTurn(sessionId, turnId, 'user_message'),
        authorRole: 'host_agent',
      },
    ).catch(() => {
      /* swallow — never affect main flow */
    })

    // ── Wiki milestone：交付信号 + 防抖后的自动沉淀（fire-and-forget，绝不阻塞主链）──
    // 触发评估 / 防抖 / 护栏 / 蒸馏全部在独立模块内消化，此处只投递信号。
    this.getWikiMilestoneTrigger().onTurnSettled({
      sessionId,
      turnId,
      assistantTurnText,
      primaryWorkspaceId: args.options.primaryWorkspaceId,
      ...(args.fileChangeCount != null ? { fileChangeCount: args.fileChangeCount } : {}),
    })

    this.settleTurnSuccessTail({
      sessionId,
      turnId: args.turnId,
      executor: args.executor,
      sessionRepo: args.sessionRepo,
      eventRepo: args.eventRepo,
      emitUnpresentedMedia: args.emitUnpresentedMedia,
      settleTerminalStatus: args.settleTerminalStatus,
    })
  }

  /**
   * 终态守恒兜底：executor 结束（then/catch）但从未发出终态 agent_status 时，
   * 事件流会缺一段收尾——历史重放时该轮消息永远停留在 streaming（UI 上
   * 「思考日志/工具」持续显示运行中，且重开会话也无法恢复）。此处合成一条
   * 终态事件补上，其余收尾（块落定、耗时、汇总）由渲染端对终态事件的
   * 既有处理完成。仅在仍持有会话所有权时补发；被 forceRelease 的路径
   * （插队/停止/删除）由各自入口负责补发 cancelled，避免双重终态。
   */
  private emitSyntheticTurnTerminalStatus(args: {
    sessionId: string
    turnId: string
    eventRepo: EventRepository
    status: 'completed' | 'error'
  }): void {
    const event: AgentStatusEvent = {
      id: crypto.randomUUID(),
      type: 'agent_status',
      sessionId: args.sessionId,
      turnId: args.turnId,
      timestamp: new Date().toISOString(),
      seq: 0,
      status: args.status,
      ...(args.status === 'error' ? { message: 'Turn ended without a terminal status' } : {}),
    }
    this.emitAndPersist(args.sessionId, args.turnId, event, args.eventRepo)
  }

  /**
   * 无后处理收尾（shouldRunTurnPostProcessing=false 的 then 分支）：
   * 媒体兜底 → computer-use 回收 → 终态补发（仍持有所有权时）。
   * executor 正常 resolve 却没发过终态时，合成 completed 补上（守恒兜底）。
   */
  private settleTurnWithoutPostProcessing(args: {
    sessionId: string
    turnId: string
    executor: ActiveExecution
    sessionRepo: SessionRepository
    eventRepo: EventRepository
    emitUnpresentedMedia: () => void
    settleTerminalStatus: () => AgentStatusEvent['status'] | null
    /**
     * 首轮标题上下文：cancelled/error 终态不跑成功后处理，精炼从未发起；
     * 登记进 pendingTitleRefinements，下一次 turn 成功完成时补精炼。
     */
    firstTurnTitleContext?: FirstTurnTitleContext | undefined
    /** 已收尾的 assistant 事件（被取消的首轮常为空数组，允许缺省）。 */
    completeAssistantEvents?: AssistantMessageEvent[] | undefined
  }): void {
    args.emitUnpresentedMedia()
    this.revokeComputerUseSession(args.sessionId)
    this.registerTitleRefinementForRetry(
      args.sessionId,
      args.firstTurnTitleContext,
      args.completeAssistantEvents,
    )
    const ownsSession = this.turnRegistry.isActiveExecutor(args.sessionId, args.executor)
    const terminalStatus = ownsSession ? args.settleTerminalStatus() : null
    if (ownsSession && terminalStatus == null) {
      this.emitSyntheticTurnTerminalStatus({
        sessionId: args.sessionId,
        turnId: args.turnId,
        eventRepo: args.eventRepo,
        status: 'completed',
      })
    }
    if (
      ownsSession &&
      (terminalStatus == null || terminalStatus === 'completed' || terminalStatus === 'cancelled')
    ) {
      this.updateStatusAfterHostTerminal(args.sessionRepo, args.sessionId, 'completed')
    }
    if (ownsSession && (terminalStatus == null || terminalStatus === 'completed')) {
      // executor 正常 resolve 的守恒兜底路径同样视为成功探针：清执行器失败计数，
      // 并作废本轮已武装的故障切换种子（防瞬时 error 武装后的成功轮被收尾重跑）。
      this.autoRouterSupervisor.onTurnSuccess(args.turnId)
    }
  }

  /**
   * 成功分支的收尾尾段（后处理跑完后的终态补发）。
   * claude 路径在后处理（标题/goal/continuity/memory）之后调用；
   * codex 路径在后处理（continuity/memory）之前调用 —— 顺序差异待 W2-D3 统一。
   */
  private settleTurnSuccessTail(args: {
    sessionId: string
    turnId: string
    executor: ActiveExecution
    sessionRepo: SessionRepository
    eventRepo: EventRepository
    emitUnpresentedMedia: () => void
    settleTerminalStatus: () => AgentStatusEvent['status'] | null
  }): void {
    args.emitUnpresentedMedia()
    this.revokeComputerUseSession(args.sessionId)
    const ownsSession = this.turnRegistry.isActiveExecutor(args.sessionId, args.executor)
    const terminalStatus = ownsSession ? args.settleTerminalStatus() : null
    if (ownsSession && terminalStatus == null) {
      this.emitSyntheticTurnTerminalStatus({
        sessionId: args.sessionId,
        turnId: args.turnId,
        eventRepo: args.eventRepo,
        status: 'completed',
      })
    }
    if (
      ownsSession &&
      (terminalStatus == null || terminalStatus === 'completed' || terminalStatus === 'cancelled')
    ) {
      this.updateStatusAfterHostTerminal(args.sessionRepo, args.sessionId, 'completed')
    }
    if (ownsSession && (terminalStatus == null || terminalStatus === 'completed')) {
      // 成功尾段同样作成功探针（codex 路径先于后处理调用，幂等）：清失败计数并
      // 作废本轮已武装的故障切换种子，防瞬时 error 武装后的成功轮被收尾重跑。
      this.autoRouterSupervisor.onTurnSuccess(args.turnId)
    }
  }

  /**
   * 异常收尾（catch 分支）：非 completed/cancelled 终态时会话标错。
   * executor 异常退出却没发过终态时，合成 error 补上（守恒兜底）。
   */
  private settleTurnFailure(args: {
    sessionId: string
    turnId: string
    executor: ActiveExecution
    sessionRepo: SessionRepository
    eventRepo: EventRepository
    emitUnpresentedMedia: () => void
    settleTerminalStatus: () => AgentStatusEvent['status'] | null
    /** 首轮标题上下文：executor 异常同样登记补偿重试，语义与 cancelled/error 终态一致。 */
    firstTurnTitleContext?: FirstTurnTitleContext | undefined
    completeAssistantEvents?: AssistantMessageEvent[] | undefined
  }): void {
    args.emitUnpresentedMedia()
    this.revokeComputerUseSession(args.sessionId)
    this.registerTitleRefinementForRetry(
      args.sessionId,
      args.firstTurnTitleContext,
      args.completeAssistantEvents,
    )
    const ownsSession = this.turnRegistry.isActiveExecutor(args.sessionId, args.executor)
    const terminalStatus = ownsSession ? args.settleTerminalStatus() : null
    if (ownsSession && terminalStatus == null) {
      this.emitSyntheticTurnTerminalStatus({
        sessionId: args.sessionId,
        turnId: args.turnId,
        eventRepo: args.eventRepo,
        status: 'error',
      })
    }
    if (ownsSession && terminalStatus !== 'completed' && terminalStatus !== 'cancelled') {
      this.updateStatusAfterHostTerminal(args.sessionRepo, args.sessionId, 'error')
    }
  }

  /**
   * turn 终结回收（finally 分支）：解除执行追踪与取消标记 → 团队/文件键/桥接
   * 句柄回收 → 守恒释放所有权 → 状态归并 → 队列/续跑推进。
   */
  private settleTurnFinally(args: {
    sessionId: string
    turnId: string
    executor: ActiveExecution
  }): void {
    const { sessionId, turnId, executor } = args
    this.turnRegistry.untrackExecution(executor)
    this.turnRegistry.forgetTurnCancelled(turnId)
    const shouldAutoContinue = this.teamDispatchBudgetExhaustedTurns.get(sessionId) === turnId
    this.teamDispatchService?.clearTurn(turnId)
    this.clearTurnFileChangeKeys(sessionId, turnId)
    this.closeTeamMcpHandlesForTurn(turnId)
    if (this.turnRegistry.isActiveExecutor(sessionId, executor)) {
      this.turnRegistry.releaseExecutorIfOwned(sessionId, turnId, executor)
      this.reconcileSessionExecutionStatus(sessionId)
      // auto-router 故障切换优先于队列推进/团队续跑：用户消息尚未被服务，且原轮
      // 未产出任何内容（armed 时已判定），静默改派重试是用户预期内的"智能"。
      const failoverSeed = this.autoRouterSupervisor.consumeFailover(sessionId, turnId)
      if (failoverSeed != null) {
        this.resetTeamDispatchAutoContinuation(sessionId)
        this.dispatchAutoRouterFailover(failoverSeed)
      } else if (shouldAutoContinue) {
        void this.continueAfterTeamDispatchBudget(sessionId, turnId)
      } else {
        this.resetTeamDispatchAutoContinuation(sessionId)
        void this.continueGoalOrQueue(sessionId)
      }
    }
    // 轮次上下文回收（无论是否拥有所有权都要遗忘，防泄漏）
    this.autoRouterSupervisor.forgetTurn(turnId)
  }

  private async tryStartSDKTurn(
    sessionId: string,
    turnId: string,
    message: string,
    eventRepo: EventRepository,
    sessionRepo: SessionRepository,
    config: SDKExecutorConfig,
    options: TryStartSDKTurnOptions = {},
  ): Promise<void> {
    const userMessagePresentation = pickUserMessagePresentation(options)
    const sessionReferences = options.sessionReferences
    const makeBase = () => ({
      id: crypto.randomUUID(),
      sessionId,
      turnId,
      timestamp: new Date().toISOString(),
      seq: 0,
    })

    const emitSdkRequiredError = (rawError?: string) => {
      if (options.userMessageAlreadyPersisted !== true) {
        this.emitAndPersist(
          sessionId,
          turnId,
          {
            ...makeBase(),
            type: 'user_message',
            content: message,
            ...userMessagePresentation,
            ...(sessionReferences != null && sessionReferences.length > 0
              ? { sessionReferences }
              : {}),
          },
          eventRepo,
        )
      }
      this.emitAndPersist(
        sessionId,
        turnId,
        {
          ...makeBase(),
          type: 'agent_error',
          code: 'SDK_REQUIRED',
          message:
            'Claude Agent SDK is required for Claude execution. Open Settings and install or repair the Claude Agent SDK.',
          retryable: false,
          ...(rawError != null ? { rawError } : {}),
        },
        eventRepo,
      )
      this.emitAndPersist(
        sessionId,
        turnId,
        {
          ...makeBase(),
          type: 'agent_status',
          status: 'error',
          message: 'Claude Agent SDK is not available',
        },
        eventRepo,
      )
      sessionRepo.updateStatus(sessionId, 'error')
    }

    const workspaceIssue = await getWorkspaceRootIssue(config.workspaceRootPath)
    if (workspaceIssue != null) {
      if (options.userMessageAlreadyPersisted !== true) {
        this.emitAndPersist(
          sessionId,
          turnId,
          {
            ...makeBase(),
            type: 'user_message',
            content: message,
            ...userMessagePresentation,
            ...(sessionReferences != null && sessionReferences.length > 0
              ? { sessionReferences }
              : {}),
          },
          eventRepo,
        )
      }
      this.emitAndPersist(
        sessionId,
        turnId,
        {
          ...makeBase(),
          type: 'agent_error',
          code: 'WORKSPACE_UNAVAILABLE',
          message:
            `Workspace path is not available: ${config.workspaceRootPath}. ` +
            'Reopen the workspace or update the session workspace before running Claude.',
          retryable: false,
          rawError: workspaceIssue,
        },
        eventRepo,
      )
      this.emitAndPersist(
        sessionId,
        turnId,
        {
          ...makeBase(),
          type: 'agent_status',
          status: 'error',
          message: 'Workspace path is not available',
        },
        eventRepo,
      )
      sessionRepo.updateStatus(sessionId, 'error')
      return
    }

    try {
      const { isSDKAvailable: checkSDK } = await import('../sdk/index.js')
      if (!(await checkSDK())) {
        emitSdkRequiredError()
        return
      }
    } catch (err) {
      emitSdkRequiredError(err instanceof Error ? `${err.name}: ${err.message}` : String(err))
      return
    }

    // Build MCP server config from our McpService for the SDK
    options.runtimeMetrics?.markMcpConfigurationStarted()
    let mcpServers = await this.getMcpTooling().buildMcpServersForSDK(
      config.agentMcpAllowList,
      sessionId,
    )
    if (config.imageGenerationMcpServer != null) {
      mcpServers.spark_image = config.imageGenerationMcpServer
    }
    if (config.mediaGenerationMcpServer != null) {
      mcpServers.spark_media = config.mediaGenerationMcpServer
    }
    if (config.teamMcpServer != null) {
      mcpServers.spark_team = config.teamMcpServer
    }

    // Platform management MCP server — auto-registered for all sessions
    if (config.platformManagementMcpServer != null) {
      mcpServers.spark_platform = config.platformManagementMcpServer
    }
    if (config.pluginRuntimeMcpServer != null) {
      mcpServers.spark_plugins = config.pluginRuntimeMcpServer
    }

    // Built-in web search MCP server — auto-registered for all sessions
    if (config.webSearchMcpServer != null) {
      mcpServers.spark_search = config.webSearchMcpServer
    }
    // Built-in sub app management MCP server (spark_app) — auto-registered for all sessions
    if (config.subAppMcpServer != null) {
      mcpServers.spark_app = config.subAppMcpServer
    }
    // Voice session app-control MCP server (spark_voice) — only the voice-routed session
    if (config.voiceControlMcpServer != null) {
      mcpServers.spark_voice = config.voiceControlMcpServer
    }
    if (config.presentFilesMcpServer != null) {
      mcpServers.spark_files = config.presentFilesMcpServer
    }
    if (config.quickRepliesMcpServer != null) {
      mcpServers.spark_ui = config.quickRepliesMcpServer
    }

    // Visible in-app browser MCP server (spark_browser) — desktop main process bridge.
    if (config.browserAutomationMcpServer != null) {
      mcpServers.spark_browser = config.browserAutomationMcpServer
    }
    if (config.computerUseMcpServer != null) {
      mcpServers.spark_computer = config.computerUseMcpServer
    }

    // Debug mode MCP server (spark_debug) — only when the session enabled debug mode
    if (config.debugMcpServer != null) {
      mcpServers.spark_debug = config.debugMcpServer
    }

    // Canvas Agent in-process MCP server — only when session is attached to a canvas modal
    let canvasAllowedTools: string[] | undefined
    let canvasSetupFailure: string | null = null
    if (this.canvasMcpProvider != null) {
      try {
        // M4：透传工作区根与 in-process 治理阈值，桥侧据此接线 toolResultGovernance。
        const canvas = await this.canvasMcpProvider(sessionId, {
          workspaceRootPath: config.workspaceRootPath,
          toolResultMaxChars: this.getInProcessToolResultGovernance().inProcessMaxChars,
        })
        if (canvas?.server != null) {
          mcpServers.spark_canvas = canvas.server
          canvasAllowedTools = canvas.allowedTools
        } else if (canvas != null) {
          canvasSetupFailure = 'The attached canvas MCP runtime could not be created.'
        }
      } catch (err) {
        log.warn(`canvas mcp provider failed: ${err instanceof Error ? err.message : String(err)}`)
      }
    }
    if (canvasSetupFailure != null) {
      for (const event of createCanvasMcpUnavailableEvents({
        sessionId,
        turnId,
        userMessage: message,
        rawError: canvasSetupFailure,
      })) {
        if (options.userMessageAlreadyPersisted === true && event.type === 'user_message') continue
        this.emitAndPersist(
          sessionId,
          turnId,
          event.type === 'user_message'
            ? {
                ...event,
                ...userMessagePresentation,
                ...(sessionReferences != null && sessionReferences.length > 0
                  ? { sessionReferences }
                  : {}),
              }
            : event,
          eventRepo,
        )
      }
      sessionRepo.updateStatus(sessionId, 'error')
      return
    }

    // Workflow Agent in-process MCP server — only when the session is attached to
    // the workflow editor agent panel. E2-1 提供 SDK 路径；CLI stdio 瘦桥接对称件
    // 随 E2-2 双内核验收补齐。与画布不同：面板 UI E2-2 才存在，setup 失败暂不
    // fail-closed 终止本轮（无 unavailable 事件可告知用户），仅 log.warn 降级为
    // 无工作流工具状态继续，避免基础管道问题放大成整轮失败。
    let workflowAllowedTools: string[] | undefined
    if (this.workflowMcpProvider != null) {
      try {
        const workflow = await this.workflowMcpProvider(sessionId, {
          workspaceRootPath: config.workspaceRootPath,
          toolResultMaxChars: this.getInProcessToolResultGovernance().inProcessMaxChars,
        })
        if (workflow?.server != null) {
          mcpServers.spark_workflow = workflow.server
          workflowAllowedTools = workflow.allowedTools
        } else if (workflow != null) {
          log.warn('the attached workflow MCP runtime could not be created')
        }
      } catch (err) {
        log.warn(
          `workflow mcp provider failed: ${err instanceof Error ? err.message : String(err)}`,
        )
      }
    }

    // MCP hot-reload: if the MCP set changed since the last SDK query was built,
    // force a fresh SDK session so the new tool inventory takes effect. The SDK
    // freezes the tool list at query start (ClaudeSDKExecutor passes mcpServers
    // into sdk.query once), so we can't mutate an in-flight session — but we can
    // guarantee the NEXT turn starts cleanly.
    // Agent MCP 选择（mcpServerIds）同样参与快照保护：选择变化时强制重建会话，
    // 防止 resume 会话工具面漂移（计划 7.8）。按会话比对（审查 H-1）。
    if (
      this.shouldRebuildSdkSession(
        sessionId,
        config.agentMcpSelectionSignature ?? '',
        config.agentSkillFaceSignature ?? '',
        'rebuild',
        config.promptFilterMcpSignature ?? '',
      )
    ) {
      config.continueSession = false
    }

    if (this.turnRegistry.isTurnCancelled(turnId)) return
    const executor = this.engineRegistry.get('claude-sdk').createExecutor(config)
    this.toolAuditRecorder.noteTurnRuntime(sessionId, turnId, 'claude', config.workspaceRootPath)
    const changedFiles = new Set<string>()
    const workspaceRootPath = config.workspaceRootPath
    const observedFileChangeKeys = this.getTurnFileChangeKeys(sessionId, turnId)
    const mediaPresentationCollector = new MediaPresentationCollector(workspaceRootPath)
    const emitUnpresentedMedia = (): void => {
      const files = mediaPresentationCollector.takeUnpresented()
      if (files.length === 0) return
      this.emitAndPersist(
        sessionId,
        turnId,
        { ...makeBase(), type: 'presented_files', files },
        eventRepo,
      )
    }
    // 即时发出本轮新观察到的媒体：让生图/截图等产物紧跟对应工具调用就地展示，
    // 而不是攒到 turn 末尾的 emitUnpresentedMedia 统一发（那样会被堆到消息流末尾、
    // 与「在这里生成」的上下文脱节）。drainPending 内部按 emitted 去重，不会与
    // agent 主动 present_files 或 turn 末兜底重复。
    const emitPendingMedia = (): void => {
      const files = mediaPresentationCollector.drainPending()
      if (files.length === 0) return
      this.emitAndPersist(
        sessionId,
        turnId,
        { ...makeBase(), type: 'presented_files', files },
        eventRepo,
      )
    }
    // 验证建议卡不再固定在轮末自动弹出——改为下面注册的 spark_verify 工具，
    // 由 agent 自主判断本轮是否值得建议验证后主动调用。
    let validationSuggestionEmitted = false
    const emitValidationSuggestion = (): { emitted: boolean; reason?: string } => {
      if (validationSuggestionEmitted)
        return { emitted: false, reason: 'Already shown once this turn.' }
      if (changedFiles.size === 0)
        return { emitted: false, reason: 'No file changes recorded yet this turn.' }
      // 调试模式下不弹通用「建议验证」卡：此时正确的下一步是让用户去复现（由调试快捷回复
      // 与 spark_debug 状态机驱动），提示跑 typecheck/test 反而打断闭环、属于噪声。
      if (config.debugMcpServer != null) {
        return {
          emitted: false,
          reason: 'Debug mode session — validation suggestions are suppressed.',
        }
      }
      const suggestion = new ValidationSuggestionService().suggest({
        workspaceRootPath: config.workspaceRootPath,
        changedFiles: Array.from(changedFiles),
      })
      if (suggestion == null) {
        return { emitted: false, reason: 'No matching validation scripts for the changed files.' }
      }
      validationSuggestionEmitted = true
      this.emitAndPersist(
        sessionId,
        turnId,
        {
          ...makeBase(),
          type: 'validation_suggestion',
          summary: suggestion.summary,
          changedFiles: suggestion.changedFiles,
          commands: suggestion.commands,
        },
        eventRepo,
      )
      return { emitted: true }
    }

    // spark_verify: agent-invoked tool for suggesting a validation pass. Needs
    // `changedFiles`/`workspaceRootPath` from this turn's closure, so it's built
    // inline here rather than pre-resolved onto SDKExecutorConfig like the other
    // built-in MCP servers.
    if (workspaceRootPath != null && workspaceRootPath.length > 0) {
      const verifyFactory = await loadSdkMcpFactory()
      if (verifyFactory != null) {
        const { createSdkMcpServer, tool } = verifyFactory
        const suggestValidationTool = tool(
          'suggest_validation',
          VALIDATION_SUGGESTION_TOOL_DESCRIPTION,
          { reason: z.string().max(200).optional() } as Record<string, unknown>,
          async () => {
            const result = emitValidationSuggestion()
            const text = result.emitted
              ? 'Validation suggestion card shown to the user.'
              : `No validation suggestion shown: ${result.reason}`
            return { content: [{ type: 'text' as const, text }] }
          },
        )
        mcpServers.spark_verify = createSdkMcpServer({
          name: 'spark_verify',
          version: '1.0.0',
          tools: [suggestValidationTool],
        })
      }
    }

    // spark_notify: agent 主动推送通知（远程渠道聊天 → 桌面通知回落）。desktop 注入
    // provider 后所有会话默认挂载；CLI 等非 desktop 环境为 null 不挂载。与 spark_verify
    // 同为进程内 type=sdk server，仅 claude-sdk 引擎路径（本方法）可用。
    if (this.remotePushProvider != null) {
      const notifyFactory = await loadSdkMcpFactory()
      if (notifyFactory != null) {
        mcpServers.spark_notify = buildNotifyMcpServer(notifyFactory, this.remotePushProvider, {
          sessionId,
        })
      }
    }

    // spark_memory（in-process 版，claude SDK 路径）：agent 可调用的 search_memory /
    // recall_memory 工具，进程内 MCP server（无子进程 / 无 bridge HTTP），直接闭包访问
    // this.db。CLI 路径（codex CLI / claude CLI）在 tryStartCodexCliTurn 里走 stdio
    // resolveSparkMemoryMcpServer；本方法（tryStartSDKTurn）只处理 SDK 路径。
    await this.attachSparkMemoryMcpServer(
      sessionId,
      {
        workspaceRootPath: config.workspaceRootPath,
        ...(options.primaryWorkspaceId != null
          ? { primaryWorkspaceId: options.primaryWorkspaceId }
          : {}),
        ...(options.agentId != null ? { agentId: options.agentId } : {}),
      },
      mcpServers,
    )

    // spark_wiki（in-process 版，claude SDK 路径）：S1 挂载集 = 5 只读 + 5 写
    // （只读免审批、写入走 canUseTool），返回经 WikiContextBudget 强制裁剪；
    // 工具瘦身开启时低频工具收进 wiki_admin 二级入口（逐轮按设置解析）。
    // CLI 路径在 tryStartCodexCliTurn 走 stdio 版（择一挂载，绝不同时挂两份）。
    await this.attachSparkWikiMcpServer(
      sessionId,
      { workspaceRootPath: config.workspaceRootPath },
      mcpServers,
    )

    // spark_session（in-process 版）—— agent 上报引擎级 worktree 状态的工具
    await this.attachSparkSessionMcpServer(sessionId, mcpServers)
    mcpServers = governMcpServers(mcpServers, {
      workspaceRootPath,
      nodeExecutable: tryResolveMcpNodeRuntimeExecutable(),
      proxyServerPath: resolveToolResultProxyMcpServerPath(),
      readerServer: resolveToolResultReaderMcpServer(workspaceRootPath),
    })
    options.runtimeMetrics?.pauseMcpConfiguration()

    const completeAssistantEvents: AssistantMessageEvent[] = []
    // 标题精炼、目标契约/进度解析、记忆抽取都依赖完整 assistant 正文。
    // Codex SDK 现会先发各 segment 的 complete，再发整 turn 的 isFinal 汇总 complete；
    // 这里收集整轮 complete 事件，turn 结束后统一归并，避免只拿到第一段正文。
    let pendingTerminalStatus: AgentStatusEvent | null = null
    // 当前 pending 终态是否已即时广播（未广播时收尾须补发，保证终态守恒）。
    let pendingTerminalBroadcast = false
    // completed 终态本轮是否已广播过（防 result + 偶发流内 idle 双发）。
    let completedBroadcast = false
    // 终态事件在收到时即时广播（见下方 onEvent），这里只保留状态值供收尾使用：
    // 会话级状态落定（updateStatusAfterHostTerminal）仍等 executor promise 收尾，
    // 与队列推进（settleTurnFinally）保持同一时序；轮次级 UI 收尾则不再被扣留。
    const settlePendingTerminalStatus = (): AgentStatusEvent['status'] | null => {
      if (pendingTerminalStatus == null) return null
      const status = pendingTerminalStatus.status
      // 被扣留的终态（流中途可重试 error）在收尾时补发，保证每轮事件流必有终态。
      if (!pendingTerminalBroadcast) {
        this.emitAndPersist(sessionId, turnId, pendingTerminalStatus, eventRepo)
      }
      this.updateStatusAfterHostTerminal(sessionRepo, sessionId, status)
      pendingTerminalStatus = null
      return status
    }
    // Mention 路由：把 assistant_message 重写为 team_member_message（驱动 TeamMemberBubble + 进入历史时带 [name]）。
    // dispatchId 复用 turnId（mention 没有 dispatch 概念，UI 只需稳定标识对 delta 流聚合）。
    const mentionAgentId = options.mentionAgentId
    const mentionMemberContext =
      mentionAgentId != null
        ? { dispatchId: `mention:${turnId}`, memberAgentId: mentionAgentId }
        : undefined
    const turnAgent = this.resolveAgent(options.agentId)
    executor.onEvent((event) => {
      if (options.userMessageAlreadyPersisted === true && event.type === 'user_message') return
      if (
        !shouldAcceptSessionExecutorEvent({
          activeLoops: this.turnRegistry.activeLoops,
          cancelledTurnIds: this.turnRegistry.cancelledTurns,
          sessionId,
          turnId,
          executor,
        })
      ) {
        return
      }
      options.runtimeMetrics?.observe(event)
      if (
        event.type === 'agent_status' &&
        (event.status === 'completed' || event.status === 'cancelled' || event.status === 'error')
      ) {
        // completed 只广播一次：result 消息与（偶发的）流内 idle 都会映射 completed，
        // 第一条已即时广播，后续重复直接吞掉；error → completed 的恢复序列不受影响。
        if (event.status === 'completed' && completedBroadcast) return
        if (event.status === 'completed') completedBroadcast = true
        // 终态即时广播：result 消息即真实完成信号，扣留到流关闭/后处理结束会让
        // UI 在内容已完成后继续显示「进行中」数秒。事件流中终态之后的 presented_files /
        // context_summarized 等追加事件渲染端均按独立块处理（此前 context_summarized
        // 就已落在终态之后），顺序不受影响。
        // 即时广播仅限 result 派生的真实终态（terminalSource 标记）；流中途的可重试
        // error（assistant 消息带 error 字段，SDK 可能续流）扣留到收尾补发定稿，
        // 避免一轮出现两个终态事件。
        const terminalEvent = withAgentSnapshot(event, turnAgent) as AgentStatusEvent
        pendingTerminalStatus = terminalEvent
        const broadcastNow = event.status !== 'error' || event.terminalSource === 'result'
        pendingTerminalBroadcast = broadcastNow
        if (broadcastNow) {
          this.emitAndPersist(sessionId, turnId, terminalEvent, eventRepo)
        }
        return
      }
      mediaPresentationCollector.observe(event)
      if (event.type === 'file_change') {
        changedFiles.add(event.path)
        const key = workspaceRelativeChangeKey(workspaceRootPath, event.path)
        if (key != null) observedFileChangeKeys.add(key)
      }
      let outgoing: AgentEvent = withAgentSnapshot(event, turnAgent)
      if (event.type === 'user_message') {
        outgoing = {
          ...outgoing,
          ...userMessagePresentation,
          ...(sessionReferences != null && sessionReferences.length > 0
            ? { sessionReferences }
            : {}),
        } as UserMessageEvent
      }
      if (mentionAgentId != null) {
        if (event.type === 'assistant_message' && typeof event.content === 'string') {
          outgoing = {
            id: event.id,
            type: 'team_member_message',
            sessionId: event.sessionId,
            turnId: event.turnId,
            timestamp: event.timestamp,
            seq: event.seq,
            dispatchId: `mention:${turnId}`,
            memberAgentId: mentionAgentId,
            mode: event.mode,
            content: event.content,
            isFinal: event.isFinal,
            ...(event.segmentId != null ? { segmentId: event.segmentId } : {}),
          }
        } else if (event.type === 'user_message') {
          outgoing = { ...(outgoing as UserMessageEvent), mentionAgentId }
        } else if (
          mentionMemberContext != null &&
          (event.type === 'tool_call' ||
            event.type === 'tool_result' ||
            event.type === 'file_change' ||
            event.type === 'terminal_output')
        ) {
          outgoing = { ...event, teamMemberContext: mentionMemberContext }
        }
      }
      outgoing = governAgentToolResultEvent(outgoing, workspaceRootPath)
      this.emitAndPersist(sessionId, turnId, outgoing, eventRepo)
      // 媒体产物（生图/截图等）紧跟其工具调用发出，而非堆到 turn 末尾
      emitPendingMedia()
      const reportedChanges = extractReportedFileChanges(event, workspaceRootPath)
      if (reportedChanges != null) {
        for (const change of reportedChanges) {
          const key = workspaceRelativeChangeKey(workspaceRootPath, change.path)
          if (key == null || observedFileChangeKeys.has(key)) continue
          observedFileChangeKeys.add(key)
          changedFiles.add(change.path)
          const fileChangeEvent: AgentEvent = {
            ...makeBase(),
            type: 'file_change',
            path: change.path,
            changeType: change.changeType,
            ...(change.oldPath != null ? { oldPath: change.oldPath } : {}),
            collectionSource: 'agent_manifest',
            ...(mentionMemberContext != null ? { teamMemberContext: mentionMemberContext } : {}),
          }
          mediaPresentationCollector.observe(fileChangeEvent)
          this.emitAndPersist(sessionId, turnId, fileChangeEvent, eventRepo)
          emitPendingMedia()
        }
      }
      const presentedFiles = extractPresentedFiles(event, workspaceRootPath)
      if (presentedFiles != null) {
        // agent 主动展示：丢弃已被即时发出（emitPendingMedia）的相同文件，避免重复卡片
        const deduped = mediaPresentationCollector.markAgentPresented(presentedFiles)
        if (deduped.length > 0) {
          this.emitAndPersist(
            sessionId,
            turnId,
            { ...makeBase(), type: 'presented_files', files: deduped },
            eventRepo,
          )
        }
      }
      // Plan 模式：agent 递交计划后，turn 即将完成。为避免 finally 里的
      // startNextQueuedTurn 把"用户审批前残留在队列里的旧 turn"自动顶出来执行
      // （这会让审批弹窗还没确认就执行了下一条用户消息），在这里只标记本 session
      // 处于"等待计划审批"状态，由 startNextQueuedTurn 的 pendingPlanApprovals
      // 拦截分支（L3590）阻断自动起跑；用户已排队的 turn 继续保留，等审批通过
      // 或被取消/拒绝后再决定继续执行还是丢弃。
      if (event.type === 'plan_proposed') {
        const justBlocked = !this.pendingPlanApprovals.has(sessionId)
        this.pendingPlanApprovals.add(sessionId)
        if (justBlocked) this.emitQueueChanged(sessionId)
      }
      if (
        event.type === 'assistant_message' &&
        event.mode === 'complete' &&
        typeof event.content === 'string'
      ) {
        completeAssistantEvents.push(event)
      }
    })

    this.turnRegistry.registerExecutor(sessionId, turnId, executor)
    sessionRepo.updateStatus(sessionId, 'running')
    this.emitQueueChanged(sessionId)

    // Compute allowed tools: merge image-gen / media / team / platform tools into config defaults
    let sdkAllowedTools = config.allowedTools
    if (config.imageGenerationMcpServer != null) {
      sdkAllowedTools = mergeUniqueStrings(sdkAllowedTools, ['mcp__spark_image__generate_image'])
    }
    if (config.mediaGenerationMcpServer != null) {
      sdkAllowedTools = mergeUniqueStrings(sdkAllowedTools, [...SPARK_MEDIA_TOOL_NAMES])
    }
    if (config.teamMcpServer != null) {
      const teamToolNames =
        this.teamMcpToolNames.get(config.teamMcpServer) ??
        new Set(['agent_dispatch', 'agent_dispatch_batch'])
      sdkAllowedTools = mergeUniqueStrings(
        sdkAllowedTools,
        [...teamToolNames].map((name) => `mcp__${SPARK_TEAM_MCP_SERVER_NAME}__${name}`),
      )
    }
    if (config.platformManagementMcpServer != null) {
      sdkAllowedTools = mergeUniqueStrings(sdkAllowedTools, PLATFORM_TOOL_NAMES)
    }
    if (config.pluginRuntimeToolNames != null) {
      sdkAllowedTools = mergeUniqueStrings(sdkAllowedTools, config.pluginRuntimeToolNames)
    }
    if (config.webSearchMcpServer != null) {
      sdkAllowedTools = mergeUniqueStrings(sdkAllowedTools, SEARCH_TOOL_NAMES)
    }
    if (config.subAppMcpServer != null) {
      sdkAllowedTools = mergeUniqueStrings(sdkAllowedTools, SUB_APP_TOOL_NAMES)
    }
    if (config.voiceControlMcpServer != null) {
      // 语音应用控制：全部 list/switch/new 导航级操作，白名单免审批
      sdkAllowedTools = mergeUniqueStrings(sdkAllowedTools, VOICE_CONTROL_TOOL_NAMES)
    }
    if (config.presentFilesMcpServer != null) {
      sdkAllowedTools = mergeUniqueStrings(sdkAllowedTools, PRESENT_FILES_TOOL_NAMES)
    }
    if (config.quickRepliesMcpServer != null) {
      sdkAllowedTools = mergeUniqueStrings(sdkAllowedTools, QUICK_REPLIES_TOOL_NAMES)
      sdkAllowedTools = mergeUniqueStrings(sdkAllowedTools, RENDER_HTML_TOOL_NAMES)
      sdkAllowedTools = mergeUniqueStrings(sdkAllowedTools, RENDER_DIAGRAM_TOOL_NAMES)
    }
    if (config.browserAutomationMcpServer != null) {
      sdkAllowedTools = mergeUniqueStrings(sdkAllowedTools, BROWSER_TOOL_NAMES)
    }
    if (config.computerUseAllowedTools != null) {
      sdkAllowedTools = mergeUniqueStrings(sdkAllowedTools, config.computerUseAllowedTools)
    }
    if (mcpServers.spark_verify != null) {
      sdkAllowedTools = mergeUniqueStrings(sdkAllowedTools, VALIDATION_SUGGESTION_TOOL_NAMES)
    }
    if (mcpServers.spark_notify != null) {
      // 主动推送免逐调用审批（设计要求：用户不在电脑前时弹审批即失去意义）；
      // 滥用由渠道 proactivePush 能力位 + 每轮频控兜底。
      sdkAllowedTools = mergeUniqueStrings(sdkAllowedTools, NOTIFY_USER_TOOL_NAMES)
    }
    if (mcpServers.spark_memory != null) {
      sdkAllowedTools = mergeUniqueStrings(sdkAllowedTools, [
        'mcp__spark_memory__search_memory',
        'mcp__spark_memory__recall_memory',
      ])
    }
    if (mcpServers.spark_tool_results != null) {
      sdkAllowedTools = mergeUniqueStrings(sdkAllowedTools, TOOL_RESULT_TOOL_NAMES)
    }
    if (mcpServers.spark_wiki != null) {
      // 只读工具免审批（与 spark_memory 同范式）；写工具不进白名单 → 走 canUseTool 审批。
      sdkAllowedTools = mergeUniqueStrings(
        sdkAllowedTools,
        WIKI_READ_TOOL_NAMES.map((name) => `mcp__spark_wiki__${name}`),
      )
    }
    if (config.debugMcpServer != null) {
      sdkAllowedTools = mergeUniqueStrings(sdkAllowedTools, DEBUG_TOOL_NAMES)
    }
    if (canvasAllowedTools != null) {
      sdkAllowedTools = mergeUniqueStrings(sdkAllowedTools, canvasAllowedTools)
    }
    if (workflowAllowedTools != null) {
      sdkAllowedTools = mergeUniqueStrings(sdkAllowedTools, workflowAllowedTools)
    }

    // 编排宿主不再硬剥离 Edit/Write/Bash 等工具（产品决策 2026-07-04）：每个 agent
    // （含团队 Host / 挂工作流的 agent）保留全量工具权限，「优先派发、不要单干」
    // 只靠 [Orchestration Mode] + [Team Roster] 提示词引导，不用禁用来强制。
    const sdkConfig: SDKExecutorConfig = {
      ...config,
      ...(Object.keys(mcpServers).length > 0 ? { mcpServers } : {}),
      ...(sdkAllowedTools != null ? { allowedTools: sdkAllowedTools } : {}),
    }
    options.runtimeMetrics?.markMcpConfigurationStarted()
    options.runtimeMetrics?.recordMcpConfiguration(
      Object.keys(mcpServers),
      this.mcpService.getConnectedToolCatalogs(),
    )

    // Checkpoint（会话开启时）：在 agent 改动文件前捕获本轮起始状态作为可还原点，
    // 仅当工作区相对上个 checkpoint 有实际变更时才真正快照（gating 见 maybeCaptureCheckpoint）。
    if (workspaceRootPath != null && workspaceRootPath.length > 0) {
      await this.maybeCaptureCheckpoint(sessionId, turnId, workspaceRootPath, eventRepo, message)
    }

    if (this.disposing || !this.turnRegistry.isActiveExecutor(sessionId, executor)) {
      if (this.turnRegistry.isActiveExecutor(sessionId, executor)) {
        this.turnRegistry.releaseExecutorIfOwned(sessionId, turnId, executor)
        sessionRepo.updateStatus(sessionId, 'idle')
        this.emitQueueChanged(sessionId)
      }
      this.teamDispatchService?.clearTurn(turnId)
      this.closeTeamMcpHandlesForTurn(turnId)
      this.clearTurnFileChangeKeys(sessionId, turnId)
      return
    }

    // Fire-and-forget
    const executionPromise = executor.executeTurn(sessionId, turnId, message, sdkConfig)
    this.turnRegistry.trackExecution(executor, { sessionId, promise: executionPromise })
    executionPromise
      .then(async () => {
        if (!shouldRunTurnPostProcessing(pendingTerminalStatus?.status ?? null)) {
          this.settleTurnWithoutPostProcessing({
            sessionId,
            turnId,
            executor,
            sessionRepo,
            eventRepo,
            emitUnpresentedMedia,
            settleTerminalStatus: settlePendingTerminalStatus,
            firstTurnTitleContext: options.firstTurnTitleContext,
            completeAssistantEvents,
          })
          return
        }
        this.runTurnPostProcessing({
          sessionId,
          turnId,
          executor,
          sessionRepo,
          eventRepo,
          config,
          options,
          message,
          completeAssistantEvents,
          emitUnpresentedMedia,
          settleTerminalStatus: settlePendingTerminalStatus,
          // Reset resume circuit breaker on successful turn completion（claude 专属）
          onTurnSucceeded: () => getResumeCircuitBreaker().recordSuccess(sessionId),
          fileChangeCount: changedFiles.size,
        })
      })
      .catch(() => {
        this.settleTurnFailure({
          sessionId,
          turnId,
          executor,
          sessionRepo,
          eventRepo,
          emitUnpresentedMedia,
          settleTerminalStatus: settlePendingTerminalStatus,
          firstTurnTitleContext: options.firstTurnTitleContext,
          completeAssistantEvents,
        })
      })
      .finally(() => {
        this.settleTurnFinally({ sessionId, turnId, executor })
      })
  }

  private async tryStartCodexCliTurn(
    sessionId: string,
    turnId: string,
    message: string,
    eventRepo: EventRepository,
    sessionRepo: SessionRepository,
    config: SDKExecutorConfig,
    options: TryStartSDKTurnOptions = {},
  ): Promise<void> {
    const userMessagePresentation = pickUserMessagePresentation(options)
    const sessionReferences = options.sessionReferences
    const makeBase = () => ({
      id: crypto.randomUUID(),
      sessionId,
      turnId,
      timestamp: new Date().toISOString(),
      seq: 0,
    })

    const workspaceIssue = await getWorkspaceRootIssue(config.workspaceRootPath)
    if (workspaceIssue != null) {
      this.closeTeamMcpHandlesForTurn(turnId)
      if (options.userMessageAlreadyPersisted !== true) {
        this.emitAndPersist(
          sessionId,
          turnId,
          {
            ...makeBase(),
            type: 'user_message',
            content: message,
            ...userMessagePresentation,
            ...(sessionReferences != null && sessionReferences.length > 0
              ? { sessionReferences }
              : {}),
          },
          eventRepo,
        )
      }
      this.emitAndPersist(
        sessionId,
        turnId,
        {
          ...makeBase(),
          type: 'agent_error',
          code: 'WORKSPACE_UNAVAILABLE',
          message:
            `Workspace path is not available: ${config.workspaceRootPath}. ` +
            'Reopen the workspace or update the session workspace before running Codex CLI.',
          retryable: false,
          rawError: workspaceIssue,
        },
        eventRepo,
      )
      this.emitAndPersist(
        sessionId,
        turnId,
        {
          ...makeBase(),
          type: 'agent_status',
          status: 'error',
          message: 'Workspace path is not available',
        },
        eventRepo,
      )
      sessionRepo.updateStatus(sessionId, 'error')
      return
    }

    options.runtimeMetrics?.markMcpConfigurationStarted()
    let mcpServers = await this.getMcpTooling().buildMcpServersForSDK(
      config.agentMcpAllowList,
      sessionId,
    )
    if (config.imageGenerationMcpServer != null) {
      mcpServers.spark_image = config.imageGenerationMcpServer
    }
    if (config.mediaGenerationMcpServer != null) {
      mcpServers.spark_media = config.mediaGenerationMcpServer
    }
    if (config.platformManagementMcpServer != null) {
      mcpServers.spark_platform = config.platformManagementMcpServer
    }
    if (config.pluginRuntimeMcpServer != null) {
      mcpServers.spark_plugins = config.pluginRuntimeMcpServer
    }
    // FR-0b：codex Host 的 spark_team 是 http 桥接型 server（url+headers），
    // filterCliCompatibleMcpServers 对 url 型放行，CodexCli/CodexSdk 均可消费。
    if (config.teamMcpServer != null) {
      mcpServers.spark_team = config.teamMcpServer
    }
    if (config.webSearchMcpServer != null) {
      mcpServers.spark_search = config.webSearchMcpServer
    }
    // Built-in sub app management MCP server (spark_app) — auto-registered for all sessions
    if (config.subAppMcpServer != null) {
      mcpServers.spark_app = config.subAppMcpServer
    }
    // Voice session app-control MCP server (spark_voice) — only the voice-routed session
    if (config.voiceControlMcpServer != null) {
      mcpServers.spark_voice = config.voiceControlMcpServer
    }
    if (config.presentFilesMcpServer != null) {
      mcpServers.spark_files = config.presentFilesMcpServer
    }
    if (config.quickRepliesMcpServer != null) {
      mcpServers.spark_ui = config.quickRepliesMcpServer
    }
    if (config.browserAutomationMcpServer != null) {
      mcpServers.spark_browser = config.browserAutomationMcpServer
    }
    if (config.computerUseMcpServer != null) {
      mcpServers.spark_computer = config.computerUseMcpServer
    }

    let canvasSetupFailure: string | null = null
    let canvasAttached = false
    if (this.canvasMcpProvider != null) {
      try {
        const canvas = await this.canvasMcpProvider(sessionId)
        if (canvas != null) {
          canvasAttached = true
          const canvasServer = await this.getMcpTooling().resolveSparkCanvasMcpServer(
            sessionId,
            canvas,
          )
          if (canvasServer != null) {
            mcpServers.spark_canvas = canvasServer
          } else {
            canvasSetupFailure = 'The attached canvas MCP runtime could not be resolved or started.'
          }
        }
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err)
        if (canvasAttached) canvasSetupFailure = detail
        else log.warn(`spark_canvas provider lookup failed (non-fatal): ${detail}`)
      }
    }

    // 已绑定画布的会话必须真正拿到 spark_canvas 工具。若在这里静默降级，模型仍可能
    // 借助 Bash 直接改持久化文件并声称“已添加节点”，但 renderer 不会收到实时快照，
    // 造成必须重开画布才看见结果。这里 fail closed，明确告知用户本轮没有执行修改。
    if (canvasSetupFailure != null) {
      log.error(`spark_canvas stdio MCP setup failed: ${canvasSetupFailure}`)
      for (const event of createCanvasMcpUnavailableEvents({
        sessionId,
        turnId,
        userMessage: message,
        rawError: canvasSetupFailure,
      })) {
        if (options.userMessageAlreadyPersisted === true && event.type === 'user_message') continue
        this.emitAndPersist(
          sessionId,
          turnId,
          event.type === 'user_message'
            ? {
                ...event,
                ...userMessagePresentation,
                ...(sessionReferences != null && sessionReferences.length > 0
                  ? { sessionReferences }
                  : {}),
              }
            : event,
          eventRepo,
        )
      }
      sessionRepo.updateStatus(sessionId, 'error')
      this.closeTeamMcpHandlesForTurn(turnId)
      return
    }

    // spark_memory（CLI 路径专用）—— stdio 子进程通过 PlatformBridgeService HTTP RPC 回到
    // 主进程的 bridgeMemorySearch / bridgeMemoryRecall。claude SDK 路径（tryStartSDKTurn）
    // 用 in-process SDK MCP；二者工具名/语义/检索后端完全一致。必须在 filterCliCompatibleMcpServers
    // 之前注入：本路径（tryStartCodexCliTurn）下方会用 filter 过滤掉 type='sdk' 的 server，
    // stdio 版本不受影响。
    try {
      const memServer = await this.getMcpTooling().resolveSparkMemoryMcpServer(
        sessionId,
        config.workspaceRootPath,
      )
      if (memServer != null) mcpServers.spark_memory = memServer
    } catch (err) {
      log.warn(
        `spark_memory stdio MCP setup failed (non-fatal): ${err instanceof Error ? err.message : String(err)}`,
      )
    }

    // spark_wiki（CLI 路径专用）—— stdio 子进程经 PlatformBridge RPC 回到
    // bridgeWikiListSpaces / bridgeWikiSearch / bridgeWikiRead。claude SDK 路径
    // （tryStartSDKTurn）用 in-process SDK MCP；两形态择一挂载，工具名/语义一致。
    try {
      const wikiServer = await this.getMcpTooling().resolveSparkWikiMcpServer(sessionId)
      if (wikiServer != null) mcpServers.spark_wiki = wikiServer
    } catch (err) {
      log.warn(
        `spark_wiki stdio MCP setup failed (non-fatal): ${err instanceof Error ? err.message : String(err)}`,
      )
    }

    // spark_session（CLI 路径专用）—— agent 上报引擎级 worktree 状态的工具，
    // stdio 子进程经 PlatformBridgeService RPC 回到 setSessionRuntimeWorktree。
    try {
      const sessionServer = await this.resolveSparkSessionMcpServer(sessionId)
      if (sessionServer != null) mcpServers.spark_session = sessionServer
    } catch (err) {
      log.warn(
        `spark_session stdio MCP setup failed (non-fatal): ${
          err instanceof Error ? err.message : String(err)
        }`,
      )
    }

    // Debug mode MCP server (spark_debug) — only when the session enabled debug mode
    if (config.debugMcpServer != null) {
      mcpServers.spark_debug = config.debugMcpServer
    }
    mcpServers = governMcpServers(mcpServers, {
      workspaceRootPath: config.workspaceRootPath,
      nodeExecutable: tryResolveMcpNodeRuntimeExecutable(),
      proxyServerPath: resolveToolResultProxyMcpServerPath(),
      readerServer: resolveToolResultReaderMcpServer(config.workspaceRootPath),
    })
    options.runtimeMetrics?.pauseMcpConfiguration()

    // MCP hot-reload: same as Claude SDK path — force a fresh session if the MCP
    // set changed since the last build. Agent MCP 选择变化同样触发重建（计划 7.8，
    // 按会话比对，审查 H-1）。
    if (
      this.shouldRebuildSdkSession(
        sessionId,
        config.agentMcpSelectionSignature ?? '',
        config.agentSkillFaceSignature ?? '',
        'rebuild',
        config.promptFilterMcpSignature ?? '',
      )
    ) {
      config.continueSession = false
    }

    const useCodexCli = config.useLocalConfig === true || config.codexCliProvider != null
    if (this.turnRegistry.isTurnCancelled(turnId)) {
      this.closeTeamMcpHandlesForTurn(turnId)
      return
    }
    const executor = this.engineRegistry.get('codex').createExecutor(config)
    this.toolAuditRecorder.noteTurnRuntime(sessionId, turnId, 'codex', config.workspaceRootPath)
    const completeAssistantEvents: AssistantMessageEvent[] = []
    const mentionAgentId = options.mentionAgentId
    const mentionMemberContext =
      mentionAgentId != null
        ? { dispatchId: `mention:${turnId}`, memberAgentId: mentionAgentId }
        : undefined
    const turnAgent = this.resolveAgent(options.agentId)
    const observedFileChangeKeys = this.getTurnFileChangeKeys(sessionId, turnId)
    const mediaPresentationCollector = new MediaPresentationCollector(config.workspaceRootPath)
    const emitUnpresentedMedia = (): void => {
      const files = mediaPresentationCollector.takeUnpresented()
      if (files.length === 0) return
      this.emitAndPersist(
        sessionId,
        turnId,
        { ...makeBase(), type: 'presented_files', files },
        eventRepo,
      )
    }
    // 即时发出本轮新观察到的媒体：让生图/截图等产物紧跟对应工具调用就地展示，
    // 而不是攒到 turn 末尾的 emitUnpresentedMedia 统一发（那样会被堆到消息流末尾、
    // 与「在这里生成」的上下文脱节）。drainPending 内部按 emitted 去重，不会与
    // agent 主动 present_files 或 turn 末兜底重复。
    const emitPendingMedia = (): void => {
      const files = mediaPresentationCollector.drainPending()
      if (files.length === 0) return
      this.emitAndPersist(
        sessionId,
        turnId,
        { ...makeBase(), type: 'presented_files', files },
        eventRepo,
      )
    }
    let pendingTerminalStatus: AgentStatusEvent | null = null
    // 当前 pending 终态是否已即时广播（未广播时收尾须补发，保证终态守恒）。
    let pendingTerminalBroadcast = false
    // completed 终态本轮是否已广播过（防重复完成信号双发）。
    let completedBroadcast = false
    // 终态事件在收到时即时广播（见下方 onEvent）；这里只保留状态值供收尾使用，
    // 会话级状态落定（updateStatusAfterHostTerminal）仍与队列推进保持同一时序。
    const settlePendingTerminalStatus = (): AgentStatusEvent['status'] | null => {
      if (pendingTerminalStatus == null) return null
      const status = pendingTerminalStatus.status
      // 被扣留的终态（无 result 标记的 error）在收尾时补发，保证每轮事件流必有终态。
      if (!pendingTerminalBroadcast) {
        this.emitAndPersist(sessionId, turnId, pendingTerminalStatus, eventRepo)
      }
      this.updateStatusAfterHostTerminal(sessionRepo, sessionId, status)
      pendingTerminalStatus = null
      return status
    }

    executor.onEvent((event) => {
      if (options.userMessageAlreadyPersisted === true && event.type === 'user_message') return
      if (
        !shouldAcceptSessionExecutorEvent({
          activeLoops: this.turnRegistry.activeLoops,
          cancelledTurnIds: this.turnRegistry.cancelledTurns,
          sessionId,
          turnId,
          executor,
        })
      ) {
        return
      }
      options.runtimeMetrics?.observe(event)
      if (
        event.type === 'agent_status' &&
        (event.status === 'completed' || event.status === 'cancelled' || event.status === 'error')
      ) {
        // completed 只广播一次，重复完成信号直接吞掉（与 claude 路径同因）。
        if (event.status === 'completed' && completedBroadcast) return
        if (event.status === 'completed') completedBroadcast = true
        // 终态即时广播（与 claude 路径同因）：完成信号一到即收尾 UI，
        // 不再扣留到流关闭/后处理结束。
        // 与 claude 路径一致：即时广播仅限 result 派生的真实终态（terminalSource
        // 标记）；无标记的 error 扣留到收尾补发，防御未来 adapter 出现流中途
        // 可重试 error 时破坏「每轮一个终态」守恒。
        const terminalEvent = withAgentSnapshot(event, turnAgent) as AgentStatusEvent
        pendingTerminalStatus = terminalEvent
        const broadcastNow = event.status !== 'error' || event.terminalSource === 'result'
        pendingTerminalBroadcast = broadcastNow
        if (broadcastNow) {
          this.emitAndPersist(sessionId, turnId, terminalEvent, eventRepo)
        }
        return
      }
      mediaPresentationCollector.observe(event)
      if (event.type === 'file_change') {
        const key = workspaceRelativeChangeKey(config.workspaceRootPath, event.path)
        if (key != null) observedFileChangeKeys.add(key)
      }
      let outgoing: AgentEvent = withAgentSnapshot(event, turnAgent)
      if (event.type === 'user_message') {
        outgoing = {
          ...outgoing,
          ...userMessagePresentation,
          ...(sessionReferences != null && sessionReferences.length > 0
            ? { sessionReferences }
            : {}),
        } as UserMessageEvent
      }
      if (mentionAgentId != null) {
        if (event.type === 'assistant_message' && typeof event.content === 'string') {
          outgoing = {
            id: event.id,
            type: 'team_member_message',
            sessionId: event.sessionId,
            turnId: event.turnId,
            timestamp: event.timestamp,
            seq: event.seq,
            dispatchId: `mention:${turnId}`,
            memberAgentId: mentionAgentId,
            mode: event.mode,
            content: event.content,
            isFinal: event.isFinal,
            ...(event.segmentId != null ? { segmentId: event.segmentId } : {}),
          }
        } else if (event.type === 'user_message') {
          outgoing = {
            ...event,
            ...userMessagePresentation,
            ...(sessionReferences != null && sessionReferences.length > 0
              ? { sessionReferences }
              : {}),
            mentionAgentId,
          }
        } else if (
          mentionMemberContext != null &&
          (event.type === 'tool_call' ||
            event.type === 'tool_result' ||
            event.type === 'file_change' ||
            event.type === 'terminal_output')
        ) {
          outgoing = { ...event, teamMemberContext: mentionMemberContext }
        }
      }
      outgoing = governAgentToolResultEvent(outgoing, config.workspaceRootPath)
      this.emitAndPersist(sessionId, turnId, outgoing, eventRepo)
      // 媒体产物（生图/截图等）紧跟其工具调用发出，而非堆到 turn 末尾
      emitPendingMedia()
      const reportedChanges = extractReportedFileChanges(event, config.workspaceRootPath)
      if (reportedChanges != null) {
        for (const change of reportedChanges) {
          const key = workspaceRelativeChangeKey(config.workspaceRootPath, change.path)
          if (key == null || observedFileChangeKeys.has(key)) continue
          observedFileChangeKeys.add(key)
          const fileChangeEvent: AgentEvent = {
            ...makeBase(),
            type: 'file_change',
            path: change.path,
            changeType: change.changeType,
            ...(change.oldPath != null ? { oldPath: change.oldPath } : {}),
            collectionSource: 'agent_manifest',
            ...(mentionMemberContext != null ? { teamMemberContext: mentionMemberContext } : {}),
          }
          mediaPresentationCollector.observe(fileChangeEvent)
          this.emitAndPersist(sessionId, turnId, fileChangeEvent, eventRepo)
          emitPendingMedia()
        }
      }
      const presentedFiles = extractPresentedFiles(event, config.workspaceRootPath)
      if (presentedFiles != null) {
        // agent 主动展示：丢弃已被即时发出（emitPendingMedia）的相同文件，避免重复卡片
        const deduped = mediaPresentationCollector.markAgentPresented(presentedFiles)
        if (deduped.length > 0) {
          this.emitAndPersist(
            sessionId,
            turnId,
            { ...makeBase(), type: 'presented_files', files: deduped },
            eventRepo,
          )
        }
      }
      // Plan 模式：与 claude 路径（tryStartSDKTurn）对称 —— agent 递交计划后标记本
      // session 处于"等待计划审批"状态，由 startNextQueuedTurn 的 pendingPlanApprovals
      // 拦截分支阻断自动起跑；排队的 turn 等审批通过或被拒绝后再决定执行/丢弃。
      // （此前仅 claude 路径有此检查：codex 会话递交计划后，排队 turn 会跨越审批
      // 弹窗自动执行 —— W2-D0 行为锁 ⑧ 抓到的引擎不对称缺口。）
      if (event.type === 'plan_proposed') {
        const justBlocked = !this.pendingPlanApprovals.has(sessionId)
        this.pendingPlanApprovals.add(sessionId)
        if (justBlocked) this.emitQueueChanged(sessionId)
      }
      if (
        event.type === 'assistant_message' &&
        event.mode === 'complete' &&
        typeof event.content === 'string'
      ) {
        completeAssistantEvents.push(event)
      }
    })

    this.turnRegistry.registerExecutor(sessionId, turnId, executor)
    sessionRepo.updateStatus(sessionId, 'running')
    this.emitQueueChanged(sessionId)

    options.runtimeMetrics?.markMcpConfigurationStarted()
    const cliMcpServers = useCodexCli ? filterCliCompatibleMcpServers(mcpServers) : mcpServers
    options.runtimeMetrics?.recordMcpConfiguration(
      Object.keys(cliMcpServers),
      this.mcpService.getConnectedToolCatalogs(),
    )
    const cliConfig: SDKExecutorConfig = {
      ...config,
      ...(Object.keys(cliMcpServers).length > 0 ? { mcpServers: cliMcpServers } : {}),
    }

    // Checkpoint（会话开启时）：codex 路径同样在 executor 改动文件前捕获本轮起始状态作为可还原点。
    if (config.workspaceRootPath != null && config.workspaceRootPath.length > 0) {
      await this.maybeCaptureCheckpoint(
        sessionId,
        turnId,
        config.workspaceRootPath,
        eventRepo,
        message,
      )
    }

    if (this.disposing || !this.turnRegistry.isActiveExecutor(sessionId, executor)) {
      if (this.turnRegistry.isActiveExecutor(sessionId, executor)) {
        this.turnRegistry.releaseExecutorIfOwned(sessionId, turnId, executor)
        sessionRepo.updateStatus(sessionId, 'idle')
        this.emitQueueChanged(sessionId)
      }
      this.teamDispatchService?.clearTurn(turnId)
      this.closeTeamMcpHandlesForTurn(turnId)
      this.clearTurnFileChangeKeys(sessionId, turnId)
      return
    }

    const executionPromise = executor.executeTurn(sessionId, turnId, message, cliConfig)
    this.turnRegistry.trackExecution(executor, { sessionId, promise: executionPromise })
    executionPromise
      .then(async () => {
        if (!shouldRunTurnPostProcessing(pendingTerminalStatus?.status ?? null)) {
          this.settleTurnWithoutPostProcessing({
            sessionId,
            turnId,
            executor,
            sessionRepo,
            eventRepo,
            emitUnpresentedMedia,
            settleTerminalStatus: settlePendingTerminalStatus,
            firstTurnTitleContext: options.firstTurnTitleContext,
            completeAssistantEvents,
          })
          return
        }
        // W2-D3：与 claude 路径共用统一后处理（含此前缺失的标题精炼与 goal 解析）。
        this.runTurnPostProcessing({
          sessionId,
          turnId,
          executor,
          sessionRepo,
          eventRepo,
          config,
          options,
          message,
          completeAssistantEvents,
          emitUnpresentedMedia,
          settleTerminalStatus: settlePendingTerminalStatus,
        })
      })
      .catch(() => {
        this.settleTurnFailure({
          sessionId,
          turnId,
          executor,
          sessionRepo,
          eventRepo,
          emitUnpresentedMedia,
          settleTerminalStatus: settlePendingTerminalStatus,
          firstTurnTitleContext: options.firstTurnTitleContext,
          completeAssistantEvents,
        })
      })
      .finally(() => {
        this.settleTurnFinally({ sessionId, turnId, executor })
      })
  }

  /**
   * Spark 引擎 turn 启动（对照 tryStartCodexCliTurn 骨架，使用 Spark 自己的事件收敛）。
   *
   * 差异点：
   * - Host MCP 由上游按 stdio / Streamable HTTP 组装后注入，unsupported transport 在组装期跳过；
   * - 无媒体产物即时展示（mediaPresentationCollector）：spark 引擎 M2 事件流不产生
   *   file_change / 媒体类事件，待引擎侧工具产物上抛通道打通后接入；
   * - 终态语义与 codex 路径一致：completed 即时广播、无 result 标记的 error 扣留到
   *   收尾补发（spark mapper 的事件均无 terminalSource，error 走扣留路径）。
   */
  private async tryStartSparkEngineTurn(
    sessionId: string,
    turnId: string,
    message: string,
    eventRepo: EventRepository,
    sessionRepo: SessionRepository,
    config: SDKExecutorConfig,
    options: TryStartSDKTurnOptions = {},
  ): Promise<void> {
    const userMessagePresentation = pickUserMessagePresentation(options)
    const sessionReferences = options.sessionReferences
    const makeBase = () => makeEventBase(sessionId, turnId)
    const persistUserMessage = (): void => {
      if (options.userMessageAlreadyPersisted === true) return
      this.emitAndPersist(
        sessionId,
        turnId,
        {
          ...makeBase(),
          type: 'user_message',
          content: message,
          ...userMessagePresentation,
          ...(sessionReferences != null && sessionReferences.length > 0
            ? { sessionReferences }
            : {}),
        },
        eventRepo,
      )
    }
    const failTurn = (code: string, errorMessage: string, statusMessage: string): void => {
      persistUserMessage()
      this.emitAndPersist(
        sessionId,
        turnId,
        { ...makeBase(), type: 'agent_error', code, message: errorMessage, retryable: false },
        eventRepo,
      )
      this.emitAndPersist(
        sessionId,
        turnId,
        { ...makeBase(), type: 'agent_status', status: 'error', message: statusMessage },
        eventRepo,
      )
      sessionRepo.updateStatus(sessionId, 'error')
    }

    const workspaceIssue = await getWorkspaceRootIssue(config.workspaceRootPath)
    if (workspaceIssue != null) {
      failTurn(
        'WORKSPACE_UNAVAILABLE',
        `Workspace path is not available: ${config.workspaceRootPath}. ` +
          'Reopen the workspace or update the session workspace before running the Spark engine.',
        'Workspace path is not available',
      )
      return
    }

    try {
      const { isSparkEngineAvailable } = await import('../sdk/index.js')
      if (!(await isSparkEngineAvailable())) {
        failTurn(
          'SPARK_ENGINE_UNAVAILABLE',
          'Spark engine SDK (@spark/agent) is not loadable in this runtime.',
          'Spark 引擎不可用',
        )
        return
      }
    } catch (err) {
      failTurn(
        'SPARK_ENGINE_UNAVAILABLE',
        `Spark engine SDK failed to load: ${
          err instanceof Error ? `${err.name}: ${err.message}` : String(err)
        }`,
        'Spark 引擎不可用',
      )
      return
    }

    const executor = this.engineRegistry.resolveExecutor('spark', config)
    this.toolAuditRecorder.noteTurnRuntime(sessionId, turnId, 'spark', config.workspaceRootPath)
    let pendingTerminalStatus: AgentStatusEvent | null = null
    let pendingTerminalBroadcast = false
    let completedBroadcast = false
    const settlePendingTerminalStatus = (): AgentStatusEvent['status'] | null => {
      if (pendingTerminalStatus == null) return null
      const status = pendingTerminalStatus.status
      if (!pendingTerminalBroadcast) {
        this.emitAndPersist(sessionId, turnId, pendingTerminalStatus, eventRepo)
      }
      this.updateStatusAfterHostTerminal(sessionRepo, sessionId, status)
      pendingTerminalStatus = null
      return status
    }
    const mentionAgentId = options.mentionAgentId
    const mentionMemberContext =
      mentionAgentId != null
        ? { dispatchId: `mention:${turnId}`, memberAgentId: mentionAgentId }
        : undefined
    const turnAgent = this.resolveAgent(options.agentId)
    const observedFileChangeKeys = this.getTurnFileChangeKeys(sessionId, turnId)
    const completeAssistantEvents: AssistantMessageEvent[] = []
    executor.onEvent((event) => {
      if (options.userMessageAlreadyPersisted === true && event.type === 'user_message') return
      if (
        !shouldAcceptSessionExecutorEvent({
          activeLoops: this.turnRegistry.activeLoops,
          cancelledTurnIds: this.turnRegistry.cancelledTurns,
          sessionId,
          turnId,
          executor,
        })
      ) {
        return
      }
      options.runtimeMetrics?.observe(event)
      if (
        event.type === 'agent_status' &&
        (event.status === 'completed' || event.status === 'cancelled' || event.status === 'error')
      ) {
        if (event.status === 'completed' && completedBroadcast) return
        if (event.status === 'completed') completedBroadcast = true
        const terminalEvent = withAgentSnapshot(event, turnAgent) as AgentStatusEvent
        pendingTerminalStatus = terminalEvent
        const broadcastNow = event.status !== 'error' || event.terminalSource === 'result'
        pendingTerminalBroadcast = broadcastNow
        if (broadcastNow) {
          this.emitAndPersist(sessionId, turnId, terminalEvent, eventRepo)
        }
        return
      }
      if (event.type === 'file_change') {
        const key = workspaceRelativeChangeKey(config.workspaceRootPath, event.path)
        if (key != null) observedFileChangeKeys.add(key)
      }
      let outgoing: AgentEvent = withAgentSnapshot(event, turnAgent)
      if (event.type === 'user_message') {
        outgoing = {
          ...outgoing,
          ...userMessagePresentation,
          ...(sessionReferences != null && sessionReferences.length > 0
            ? { sessionReferences }
            : {}),
        } as UserMessageEvent
      }
      if (mentionAgentId != null) {
        if (event.type === 'assistant_message' && typeof event.content === 'string') {
          outgoing = {
            id: event.id,
            type: 'team_member_message',
            sessionId: event.sessionId,
            turnId: event.turnId,
            timestamp: event.timestamp,
            seq: event.seq,
            dispatchId: `mention:${turnId}`,
            memberAgentId: mentionAgentId,
            mode: event.mode,
            content: event.content,
            isFinal: event.isFinal,
            ...(event.segmentId != null ? { segmentId: event.segmentId } : {}),
          }
        } else if (event.type === 'user_message') {
          outgoing = { ...(outgoing as UserMessageEvent), mentionAgentId }
        } else if (
          mentionMemberContext != null &&
          (event.type === 'tool_call' ||
            event.type === 'tool_result' ||
            event.type === 'file_change' ||
            event.type === 'terminal_output')
        ) {
          outgoing = { ...event, teamMemberContext: mentionMemberContext }
        }
      }
      outgoing = governAgentToolResultEvent(outgoing, config.workspaceRootPath)
      this.emitAndPersist(sessionId, turnId, outgoing, eventRepo)
      if (
        event.type === 'assistant_message' &&
        event.mode === 'complete' &&
        typeof event.content === 'string'
      ) {
        completeAssistantEvents.push(event)
      }
    })

    this.turnRegistry.registerExecutor(sessionId, turnId, executor)
    sessionRepo.updateStatus(sessionId, 'running')
    this.emitQueueChanged(sessionId)

    // Checkpoint（会话开启时）：与 codex 路径一致，在 executor 改动文件前捕获起始状态。
    if (config.workspaceRootPath != null && config.workspaceRootPath.length > 0) {
      await this.maybeCaptureCheckpoint(
        sessionId,
        turnId,
        config.workspaceRootPath,
        eventRepo,
        message,
      )
    }

    if (this.disposing || !this.turnRegistry.isActiveExecutor(sessionId, executor)) {
      if (this.turnRegistry.isActiveExecutor(sessionId, executor)) {
        this.turnRegistry.releaseExecutorIfOwned(sessionId, turnId, executor)
        sessionRepo.updateStatus(sessionId, 'idle')
        this.emitQueueChanged(sessionId)
      }
      this.teamDispatchService?.clearTurn(turnId)
      this.closeTeamMcpHandlesForTurn(turnId)
      this.clearTurnFileChangeKeys(sessionId, turnId)
      return
    }

    const executionPromise = executor.executeTurn(sessionId, turnId, message, config)
    this.turnRegistry.trackExecution(executor, { sessionId, promise: executionPromise })
    executionPromise
      .then(async () => {
        if (!shouldRunTurnPostProcessing(pendingTerminalStatus?.status ?? null)) {
          this.settleTurnWithoutPostProcessing({
            sessionId,
            turnId,
            executor,
            sessionRepo,
            eventRepo,
            emitUnpresentedMedia: () => {},
            settleTerminalStatus: settlePendingTerminalStatus,
            firstTurnTitleContext: options.firstTurnTitleContext,
            completeAssistantEvents,
          })
          return
        }
        this.runTurnPostProcessing({
          sessionId,
          turnId,
          executor,
          sessionRepo,
          eventRepo,
          config,
          options,
          message,
          completeAssistantEvents,
          emitUnpresentedMedia: () => {},
          settleTerminalStatus: settlePendingTerminalStatus,
        })
      })
      .catch(() => {
        this.settleTurnFailure({
          sessionId,
          turnId,
          executor,
          sessionRepo,
          eventRepo,
          emitUnpresentedMedia: () => {},
          settleTerminalStatus: settlePendingTerminalStatus,
          firstTurnTitleContext: options.firstTurnTitleContext,
          completeAssistantEvents,
        })
      })
      .finally(() => {
        this.settleTurnFinally({ sessionId, turnId, executor })
      })
  }

  /**
   * Memory System：turn 结束后异步调用 MemoryWriterService。
   * 全过程 try/catch，任何异常仅 log，绝不向上抛（fire-and-forget）。
   */
  private async maybeWriteMemoryFromTurn(
    sessionId: string,
    workspaceId: string,
    agentId: string,
    workspaceRootPath: string | undefined,
    userMessage: string,
    assistantMessage: string,
    /**
     * 来源绑定（S2.1）：真实装配上下文。Host 路径传 turnId + user_message
     * 事件锚点；member 路径传 team_member 身份。缺省时来源字段为空（如实
     * 标注未知来源，不补造）。
     */
    source?: {
      turnId: string
      sourceEventId: string | null
      authorRole: 'host_agent' | 'team_member'
    },
  ): Promise<void> {
    // 入口日志（info）：让"抽取是否被触发"在默认日志级别下可见。审查反馈：用户配错
    // 抽取模型后只能从"记忆静默不生成"被动发现，根因是诊断日志都在 debug 级。
    const settingsRepo0 = new SettingsRepository(this.db)
    const extractionProviderId = settingsRepo0.get('memory', 'extractionProviderId')
    const extractionModel = settingsRepo0.get('memory', 'extractionModel')
    const settingsAbsent =
      (extractionProviderId == null || extractionProviderId === undefined) &&
      (extractionModel == null || extractionModel === undefined)
    const fallback = settingsAbsent ? (this.activeChatModelBySession.get(sessionId) ?? null) : null
    log.info(
      `memory extraction triggered for session=${sessionId} agent=${agentId} ` +
        `(source=${settingsAbsent ? (fallback != null ? 'fallback' : 'none') : 'settings'}, ` +
        `user=${userMessage.length} chars, assistant=${assistantMessage.length} chars)`,
    )
    try {
      const settingsRepo = new SettingsRepository(this.db)
      const settingsGet = (cat: string, key: string) => settingsRepo.get(cat, key)
      const memoryRepo = new MemoryRepository(this.db)
      const memoryStore = new MemoryStoreService(undefined, workspaceRootPath)
      const eventRepo = new EventRepository(this.db)
      // 远距离指代修复：本轮用户消息携带后向指代（"刚才那个方式"、"按之前定的架构"）时
      // 放大近期上下文窗口；同时排除当前轮事件——本轮 USER/ASSISTANT 已单独进抽取
      // prompt，默认 1000 token 窗口不应被本轮重复内容挤占，要留给更早的历史。
      const recentSummary = buildMemoryExtractionRecentContext(eventRepo, sessionId, {
        // exactOptionalPropertyTypes：可选属性不接受显式 undefined，条件展开注入
        ...(source?.turnId != null && source.turnId.length > 0
          ? { excludeTurnId: source.turnId }
          : {}),
        ...(shouldExpandMemoryExtractionContext(userMessage)
          ? { maxTokens: MEMORY_EXTRACTION_CONTEXT_MAX_TOKENS_EXPANDED }
          : {}),
      })
      // 真实 LLM 抽取：走 ModelService.complete()（OpenAI 兼容 /chat/completions 或 anthropic /v1/messages）。
      // 未配置 extraction 模型 / 调用失败 → complete 返回 unavailable，这里降级为 '[]'，
      // 写入静默跳过（与原 stub 行为一致，绝不阻塞主对话）。
      const modelService = new ModelService(
        new ModelProfileRepository(this.db),
        new ProviderProfileRepository(this.db),
        settingsGet,
        () => this.activeChatModelBySession.get(sessionId) ?? null,
      )
      const callExtractionLLM = async (prompt: string): Promise<string> => {
        const result = await modelService.complete(prompt)
        if (!result.available) {
          // 提级到 info：让用户能看到"抽取为什么没发生"（unavailable 的 reason 通常是
          // 'no extraction model configured' / 'HTTP 401' / 'provider not found' 等可操作信息）
          log.info(
            `memory extraction LLM unavailable (turn will produce no new memories): ${result.reason}`,
          )
          return '[]'
        }
        return result.text
      }
      // V2 演化决策服务：FTS+向量混合召回相似 + LLM 判定 ADD/UPDATE/DELETE/NOOP。
      // 【P2-C】改用共享 repo/embedding 实例：复用 vec0 加载状态与 provider 宕机负缓存
      //（每次 turn 新建实例会重复尝试加载 vec 扩展、绕开 5 分钟负缓存）
      const memorySearchRepo = this.getMemorySearchRepo()
      const evolutionService = new MemoryEvolutionService(
        memorySearchRepo,
        callExtractionLLM,
        this.getMemoryEmbeddingService(),
      )
      // V2 实体关联图：抽取 prompt 的 entities 落库，供检索一跳扩展
      const entityRepo = new MemoryEntityRepository(this.db)
      const writer = new MemoryWriterService(
        memoryRepo,
        memoryStore,
        settingsGet,
        callExtractionLLM,
        evolutionService,
        entityRepo,
        // commitService 传 undefined 触发构造器默认值（repo+store 内部构造，
        // 与装配前的行为一致）
        undefined,
        // 【P2-A】冲突写入守卫依赖：演化判定 UPDATE/DELETE 且目标是手动创建/用户明确
        // 表达的记忆时转候选区等确认，不再全自动执行
        new MemoryCandidateRepository(this.db),
      )
      await writer.maybeWriteFromTurn({
        sessionId,
        workspaceId,
        agentId,
        userMessage,
        assistantMessage,
        recentSummary,
        // 来源绑定（S2.1）：系统侧真实值。extractionModel 是本轮实际调用的
        // 提取模型（settings 配置或 fallback），非 LLM 自报。
        ...(source != null
          ? {
              turnId: source.turnId,
              sourceEventId: source.sourceEventId,
              authorRole: source.authorRole,
              extractionModel:
                typeof extractionModel === 'string'
                  ? extractionModel
                  : fallback != null
                    ? fallback.model
                    : null,
            }
          : {}),
      })
    } catch (err) {
      log.warn(
        `maybeWriteMemoryFromTurn failed (non-fatal): ${err instanceof Error ? err.message : String(err)}`,
      )
    }
  }

  /**
   * 首轮标题精炼上下文构造（claude / spark / codex 三引擎共用）。
   * - 远程渠道（apiKey 已解析）：直接用当前 provider 凭据同步构造，零额外开销；
   * - 本地 CLI 渠道（apiKey 为空，走宿主 OAuth 无直连凭据）：借
   *   resolveSessionTitleTarget 的默认渠道回退链解析标题模型（消耗默认渠道
   *   token，见 session-title-target）；无任何可用渠道时返回 null，跳过精炼、
   *   保留本地派生标题。同时收口三引擎的 apiEndpointFullUrl 透传（历史上
   *   codex 分支漏传导致「完整 URL」渠道标题必 404）。
   */
  private async buildFirstTurnTitleContext(args: {
    provider: ProviderProfileRow
    config: { apiEndpoint?: string; apiEndpointFullUrl?: boolean }
    apiKey: string
    model: string
    userMessage: string
  }): Promise<FirstTurnTitleContext | null> {
    if (args.apiKey.length > 0) {
      return {
        providerType: args.provider.provider_type,
        apiKey: args.apiKey,
        model: args.model,
        ...(args.config.apiEndpoint != null ? { apiEndpoint: args.config.apiEndpoint } : {}),
        ...(args.config.apiEndpointFullUrl === true ? { apiEndpointFullUrl: true } : {}),
        userMessage: args.userMessage,
      }
    }
    const resolved = await resolveSessionTitleTarget({
      db: this.db,
      session: { provider_profile_id: args.provider.id, model_id: args.model },
    })
    if (!resolved.ok) return null
    return {
      providerType: resolved.target.providerType,
      apiKey: resolved.target.apiKey,
      ...(resolved.target.apiEndpoint != null ? { apiEndpoint: resolved.target.apiEndpoint } : {}),
      ...(resolved.target.apiEndpointFullUrl === true ? { apiEndpointFullUrl: true } : {}),
      model: resolved.target.model,
      userMessage: args.userMessage,
    }
  }

  /**
   * cancelled/error 终态的首轮标题补偿登记：首轮 turn 没跑到成功后处理
   * （runTurnPostProcessing），LLM 精炼从未发起；把上下文挂进
   * pendingTitleRefinements，待该会话下一次任意 turn 成功完成时由
   * maybeRetrySessionTitleRefinement 补跑。用户手动改名仍由
   * refineSessionTitleAsync 内部守卫拦截，不会被覆盖。
   */
  private registerTitleRefinementForRetry(
    sessionId: string,
    titleCtx: FirstTurnTitleContext | undefined,
    assistantEvents: AssistantMessageEvent[] | undefined,
  ): void {
    if (titleCtx == null) return
    this.pendingTitleRefinements.set(sessionId, {
      ctx: {
        ...titleCtx,
        assistantMessage:
          assistantEvents != null ? collectCompleteAssistantTurnText(assistantEvents) : '',
      },
      retries: 0,
    })
  }

  /**
   * @returns true 表示本次 LLM 精炼失败、值得后续 turn 重试（LLM 返回空/异常）；
   *   false 表示无需重试（成功、会话已删除、用户已手动改名、或 LLM 成功但结果与现标题相同）。
   */
  private async refineSessionTitleAsync(
    sessionId: string,
    sessionRepo: SessionRepository,
    ctx: FirstTurnTitleContext & { assistantMessage: string },
  ): Promise<boolean> {
    try {
      const current = sessionRepo.get(sessionId)
      if (current == null) return false
      // Skip if user has manually renamed the session in the meantime
      // 远程创建的标题带后缀，比较前先剥掉，否则必然判成「用户改过名」而放弃精炼
      const currentBase = stripRemoteCreatedTitle(current.title)
      const derivedFromFirst = deriveSessionTitle(ctx.userMessage)
      if (
        currentBase !== derivedFromFirst &&
        !isTitlePrefixOfMessage(currentBase, ctx.userMessage) &&
        !shouldDeriveSessionTitle(currentBase)
      ) {
        return false
      }
      const refined = await generateSessionTitle({
        providerType: ctx.providerType,
        apiKey: ctx.apiKey,
        ...(ctx.apiEndpoint != null ? { apiEndpoint: ctx.apiEndpoint } : {}),
        ...(ctx.apiEndpointFullUrl === true ? { apiEndpointFullUrl: true } : {}),
        model: ctx.model,
        userMessage: ctx.userMessage,
        assistantMessage: ctx.assistantMessage,
      })
      if (refined == null || refined.length === 0) return true
      const refinedTitle = withRemoteCreatedTitleSuffix(current.title, refined)
      if (refinedTitle === current.title) return false
      sessionRepo.updateTitle(sessionId, refinedTitle)
      this.onSessionRenamed?.(sessionId, refinedTitle)
      return false
    } catch (err) {
      log.warn(
        `refineSessionTitleAsync failed: ${err instanceof Error ? err.message : String(err)}`,
      )
      return true
    }
  }

  /**
   * goal 会话的标题精炼入口：用 goal objective 作为首条用户消息构造精炼上下文。
   * provider/apiKey 按会话当前配置解析；local CLI（无 keystore_ref）与配置缺失时静默跳过。
   * 智能路由会话从 router 配置挑标题模型（2026-09-29，见 resolveSessionTitleTarget）。
   */
  private async refineGoalSessionTitleAsync(sessionId: string, objective: string): Promise<void> {
    try {
      if (objective.trim().length === 0) return
      const sessionRepo = new SessionRepository(this.db)
      const session = sessionRepo.get(sessionId)
      if (session == null) return
      const resolved = await resolveSessionTitleTarget({ db: this.db, session })
      if (!resolved.ok) return
      await this.refineSessionTitleAsync(sessionId, sessionRepo, {
        providerType: resolved.target.providerType,
        apiKey: resolved.target.apiKey,
        ...(resolved.target.apiEndpoint != null && resolved.target.apiEndpoint.length > 0
          ? { apiEndpoint: resolved.target.apiEndpoint }
          : {}),
        ...(resolved.target.apiEndpointFullUrl === true ? { apiEndpointFullUrl: true } : {}),
        model: resolved.target.model,
        userMessage: objective,
        assistantMessage: '',
      })
    } catch (err) {
      log.warn(
        `refineGoalSessionTitleAsync failed: ${err instanceof Error ? err.message : String(err)}`,
      )
    }
  }

  /**
   * 首轮标题精炼失败的补偿重试：后续任意 turn 完成时，若该会话仍有待重试上下文，
   * 且标题未被用户手动改名（由 refineSessionTitleAsync 内部守卫），则再试一次；
   * 成功或达到 TITLE_REFINEMENT_MAX_RETRIES 上限后清除条目，防止 Map 无限增长。
   */
  private maybeRetrySessionTitleRefinement(
    sessionId: string,
    sessionRepo: SessionRepository,
  ): void {
    const pending = this.pendingTitleRefinements.get(sessionId)
    if (pending == null) return
    pending.retries += 1
    void this.refineSessionTitleAsync(sessionId, sessionRepo, pending.ctx).then((retryWorthy) => {
      if (!retryWorthy || pending.retries >= TITLE_REFINEMENT_MAX_RETRIES) {
        this.pendingTitleRefinements.delete(sessionId)
      }
    })
  }

  /**
   * Attach spark_memory MCP server (search_memory + recall_memory tools) to the
   * provided mcpServers map. Skipped silently if memory is disabled or setup fails.
   *
   * Extracted from tryStartSDKTurn (W4.3 B-2.1) — closure-free, pure instance method.
   */
  private async attachSparkMemoryMcpServer(
    sessionId: string,
    context: {
      workspaceRootPath: string
      primaryWorkspaceId?: string
      agentId?: string
    },
    mcpServers: Record<string, SDKMcpServerConfig>,
  ): Promise<void> {
    try {
      const memoryEnabled = new SettingsRepository(this.db).get('memory', 'enabled')
      if (memoryEnabled !== false && memoryEnabled !== 0) {
        const memFactory = await loadSdkMcpFactory()
        if (memFactory != null) {
          const { createSdkMcpServer: memCreateServer, tool: memTool } = memFactory
          const memSettingsRepo = new SettingsRepository(this.db)
          const memSettingsGet = (c: string, k: string) => memSettingsRepo.get(c, k)
          const memRepo = new MemoryRepository(this.db)
          const memStore = new MemoryStoreService(undefined, context.workspaceRootPath)
          const memSearchRepo = new MemorySearchRepository(this.db)
          const memEntityRepo = new MemoryEntityRepository(this.db)
          const memModelService = new ModelService(
            new ModelProfileRepository(this.db),
            new ProviderProfileRepository(this.db),
            memSettingsGet,
            () => this.activeChatModelBySession.get(sessionId) ?? null,
          )
          const memEmbeddingService = new EmbeddingService(
            memModelService,
            memSearchRepo,
            memSettingsGet,
          )
          const memSearchService = new MemorySearchService(
            memSearchRepo,
            memEmbeddingService,
            memSettingsGet,
          )
          const memReader = new MemoryReaderService(
            memRepo,
            memStore,
            memSettingsGet,
            memSearchService,
            new MemoryRevisionRepository(this.db),
          )
          const memScopes: MemoryScopeFilter[] = [{ scope: 'user', scopeRef: null }]
          if (context.primaryWorkspaceId != null && context.primaryWorkspaceId.length > 0) {
            memScopes.push({ scope: 'project', scopeRef: context.primaryWorkspaceId })
          }
          if (context.agentId != null && context.agentId.length > 0) {
            memScopes.push({ scope: 'agent', scopeRef: context.agentId })
          }

          // M4：in-process MCP 工具结果治理（recall_memory 返回记忆完整正文可能
          // 超 32KB，超限 envelope 化经 spark_tool_results 读回；未超限原样返回）。
          const memGovernanceOptions = {
            workspaceRootPath: context.workspaceRootPath,
            maxChars: this.getInProcessToolResultGovernance().inProcessMaxChars,
          }
          const searchMemoryTool = memTool(
            'search_memory',
            [
              '按语义/关键词搜索长期记忆（user/project/agent 三层，自动混合 FTS+向量检索）。',
              '返回匹配条目的 id + 摘要列表；需要某条的完整正文时再用 recall_memory。',
              '何时调用：system prompt 里的记忆摘要不足以决策、或想确认是否有相关历史记忆时。',
            ].join(' '),
            {
              query: z.string().min(1).max(500),
              type: z.enum(['user', 'feedback', 'project', 'reference']).optional(),
              limit: z.number().int().min(1).max(20).optional(),
            } as Record<string, unknown>,
            async (args: Record<string, unknown>) =>
              governInProcessToolResult(await runSearchMemory(args), {
                ...memGovernanceOptions,
                toolName: 'mcp__spark_memory__search_memory',
              }),
          )

          async function runSearchMemory(
            args: Record<string, unknown>,
          ): Promise<{ content: Array<{ type: 'text'; text: string }> }> {
            const query = typeof args.query === 'string' ? args.query : ''
            const type = typeof args.type === 'string' ? args.type : undefined
            const limit = typeof args.limit === 'number' ? args.limit : 8
            const opts = {
              scopes: memScopes,
              ...(type != null ? { type } : {}),
              limit,
            }
            const hits = await memSearchService.search(query, opts)
            if (hits == null) {
              return {
                content: [{ type: 'text' as const, text: '记忆检索暂不可用（已降级）。' }],
              }
            }
            if (hits.length === 0) {
              return { content: [{ type: 'text' as const, text: '没有匹配的长期记忆。' }] }
            }
            const lines = hits.map(
              (h) => `- [${h.entry.id}] ${h.entry.name} (${h.entry.type}): ${h.entry.description}`,
            )
            const hitIds = new Set(hits.map((h) => h.entry.id))
            const relatedMap = new Map<
              string,
              { id: string; name: string; type: string; description: string }
            >()
            for (const h of hits.slice(0, 3)) {
              try {
                for (const r of memEntityRepo.findRelated(h.entry.id, 3)) {
                  if (!hitIds.has(r.id) && !relatedMap.has(r.id)) {
                    relatedMap.set(r.id, {
                      id: r.id,
                      name: r.name,
                      type: r.type,
                      description: r.description,
                    })
                  }
                }
              } catch {
                // entity 表未就绪（旧库未跑 043）→ 静默跳过扩展
              }
            }
            let text = lines.join('\n')
            if (relatedMap.size > 0) {
              const relLines = [...relatedMap.values()]
                .slice(0, 5)
                .map((r) => `- [${r.id}] ${r.name} (${r.type}): ${r.description}`)
              text += `\n\n经实体关联的其他记忆：\n${relLines.join('\n')}`
            }
            return { content: [{ type: 'text' as const, text }] }
          }

          const recallMemoryTool = memTool(
            'recall_memory',
            '读取一条长期记忆的完整正文（含 Why / How to apply）。传入 search_memory 返回或 system prompt 摘要里方括号内的 id。',
            { id: z.string().min(1) } as Record<string, unknown>,
            async (args: Record<string, unknown>) =>
              governInProcessToolResult(await runRecallMemory(args), {
                ...memGovernanceOptions,
                toolName: 'mcp__spark_memory__recall_memory',
              }),
          )

          async function runRecallMemory(
            args: Record<string, unknown>,
          ): Promise<{ content: Array<{ type: 'text'; text: string }> }> {
            const id = typeof args.id === 'string' ? args.id : ''
            // 【S1A.2】recall 携带本会话 scope 集合（与 search/注入同源），越范围拒绝
            const r = await memReader.recall(id, {
              allowedScopes: memScopes,
              caller: `session:${sessionId}`,
            })
            const text = r.error != null ? `recall 失败：${r.error}` : r.content
            return { content: [{ type: 'text' as const, text }] }
          }

          mcpServers.spark_memory = memCreateServer({
            name: 'spark_memory',
            version: '1.0.0',
            tools: [searchMemoryTool, recallMemoryTool],
          })
        }
      }
    } catch (err) {
      log.warn(
        `spark_memory MCP server setup failed (non-fatal): ${
          err instanceof Error ? err.message : String(err)
        }`,
      )
    }
  }

  /**
   * Attach spark_wiki MCP server（in-process 版，claude SDK 路径）。
   *
   * 挂载集由设置的「工具瘦身」档位决定（§8.3）：
   *   - 关闭（默认）：5 只读 + 6 写全部挂载；
   *   - 开启：核心六件套常驻，低频工具（backlinks/archive/restore/delete/link）收进 wiki_admin。
   * 写工具**不进 allowedTools**，因此由 SDK 走 canUseTool 审批；只读工具在
   * spark-engine-runtime 的白名单里免审批。
   *
   * 所有返回经 WikiContextBudget 服务端裁剪（L1/L2/L3/L4 渐进披露），正文只在
   * wiki_read 分页出现；写入一律经 WikiWriteService 统一原语。CLI 路径
   * （codex / claude CLI）走 stdio resolveSparkWikiMcpServer → PlatformBridge →
   * bridgeWiki*，同一套服务层。
   */
  private async attachSparkWikiMcpServer(
    sessionId: string,
    context: { workspaceRootPath: string },
    mcpServers: Record<string, SDKMcpServerConfig>,
  ): Promise<void> {
    try {
      const factory = await loadSdkMcpFactory()
      if (factory == null) return
      const { createSdkMcpServer, tool } = factory
      const wiki = this.buildWikiServices(sessionId, context.workspaceRootPath)
      const plan = wiki.mountPlan
      const governanceOptions = {
        workspaceRootPath: context.workspaceRootPath,
        maxChars: this.getInProcessToolResultGovernance().inProcessMaxChars,
      }

      type ToolRunner = (args: Record<string, unknown>) => Promise<string>
      const runners: Record<
        string,
        { description: string; schema: Record<string, unknown>; run: ToolRunner }
      > = {
        wiki_list_spaces: {
          description: WIKI_TOOL_DEFINITIONS.find((d) => d.name === 'wiki_list_spaces')!
            .description,
          schema: {},
          run: async () =>
            this.summarizeWikiListSpaces(await this.bridgeWikiListSpaces({ sessionId })),
        },
        wiki_list: {
          description: WIKI_TOOL_DEFINITIONS.find((d) => d.name === 'wiki_list')!.description,
          schema: {
            space_id: z.string().min(1).max(64),
            parent_id: z.string().min(1).max(64).optional(),
          },
          run: async (args) =>
            this.summarizeWikiList(
              await this.bridgeWikiList({
                sessionId,
                spaceId: typeof args.space_id === 'string' ? args.space_id : '',
                ...(typeof args.parent_id === 'string' && args.parent_id.length > 0
                  ? { parentId: args.parent_id }
                  : {}),
              }),
            ),
        },
        wiki_search: {
          description: WIKI_TOOL_DEFINITIONS.find((d) => d.name === 'wiki_search')!.description,
          schema: {
            query: z.string().min(1).max(500),
            space_id: z.string().min(1).max(64).optional(),
            limit: z.number().int().min(1).max(20).optional(),
          },
          run: async (args) =>
            this.summarizeWikiSearch(
              await this.bridgeWikiSearch({
                sessionId,
                query: typeof args.query === 'string' ? args.query : '',
                ...(typeof args.space_id === 'string' && args.space_id.length > 0
                  ? { spaceId: args.space_id }
                  : {}),
                ...(typeof args.limit === 'number' ? { limit: args.limit } : {}),
              }),
            ),
        },
        wiki_read: {
          description: WIKI_TOOL_DEFINITIONS.find((d) => d.name === 'wiki_read')!.description,
          schema: { id: z.string().min(1).max(64), offset: z.number().int().min(0).optional() },
          run: async (args) =>
            this.summarizeWikiRead(
              await this.bridgeWikiRead({
                sessionId,
                pageId: typeof args.id === 'string' ? args.id : '',
                ...(typeof args.offset === 'number' && args.offset > 0
                  ? { offset: args.offset }
                  : {}),
              }),
            ),
        },
        wiki_backlinks: {
          description: WIKI_TOOL_DEFINITIONS.find((d) => d.name === 'wiki_backlinks')!.description,
          schema: { id: z.string().min(1).max(64) },
          run: async (args) =>
            this.summarizeWikiBacklinks(
              await this.bridgeWikiBacklinks({
                sessionId,
                pageId: typeof args.id === 'string' ? args.id : '',
              }),
            ),
        },
        wiki_write: {
          description: WIKI_TOOL_DEFINITIONS.find((d) => d.name === 'wiki_write')!.description,
          schema: {
            space_id: z.string().min(1).max(64),
            title: z.string().min(1).max(200),
            body: z.string().max(2_000_000).optional(),
            kind: z
              .enum(['knowledge', 'experience', 'pattern', 'reference', 'note', 'folder'])
              .optional(),
            parent_id: z.string().min(1).max(64).optional(),
            summary: z.string().max(600).optional(),
            tags: z.array(z.string().min(1).max(40)).max(20).optional(),
          },
          run: async (args) =>
            this.summarizeWikiWriteReceipt(
              'wiki_write',
              await this.bridgeWikiWrite({
                sessionId,
                spaceId: typeof args.space_id === 'string' ? args.space_id : '',
                title: typeof args.title === 'string' ? args.title : '',
                ...(typeof args.body === 'string' ? { body: args.body } : {}),
                ...(typeof args.kind === 'string' ? { kind: args.kind } : {}),
                ...(typeof args.parent_id === 'string' ? { parentId: args.parent_id } : {}),
                ...(typeof args.summary === 'string' ? { summary: args.summary } : {}),
                ...(Array.isArray(args.tags)
                  ? { tags: args.tags.filter((t): t is string => typeof t === 'string') }
                  : {}),
              }),
            ),
        },
        wiki_update: {
          description: WIKI_TOOL_DEFINITIONS.find((d) => d.name === 'wiki_update')!.description,
          schema: {
            id: z.string().min(1).max(64),
            expected_version: z.number().int().min(1),
            title: z.string().min(1).max(200).optional(),
            body: z.string().optional(),
            // nullable 放在 optional 前：null=移回根层（服务层三态语义），缺省=不动
            parent_id: z.string().min(1).max(64).nullable().optional(),
            summary: z.string().max(600).optional(),
            tags: z.array(z.string().min(1).max(40)).max(20).optional(),
          },
          run: async (args) =>
            this.summarizeWikiWriteReceipt(
              'wiki_update',
              await this.bridgeWikiUpdate({
                sessionId,
                pageId: typeof args.id === 'string' ? args.id : '',
                expectedVersion:
                  typeof args.expected_version === 'number' ? args.expected_version : 0,
                ...(typeof args.title === 'string' ? { title: args.title } : {}),
                ...(typeof args.body === 'string' ? { body: args.body } : {}),
                ...(args.parent_id === null || typeof args.parent_id === 'string'
                  ? { parentId: args.parent_id }
                  : {}),
                ...(typeof args.summary === 'string' ? { summary: args.summary } : {}),
                ...(Array.isArray(args.tags)
                  ? { tags: args.tags.filter((t): t is string => typeof t === 'string') }
                  : {}),
              }),
            ),
        },
        wiki_archive: {
          description: WIKI_TOOL_DEFINITIONS.find((d) => d.name === 'wiki_archive')!.description,
          schema: { id: z.string().min(1).max(64) },
          run: async (args) =>
            this.summarizeWikiWriteReceipt(
              'wiki_archive',
              await this.bridgeWikiArchive({
                sessionId,
                pageId: typeof args.id === 'string' ? args.id : '',
              }),
            ),
        },
        wiki_restore: {
          description: WIKI_TOOL_DEFINITIONS.find((d) => d.name === 'wiki_restore')!.description,
          schema: { id: z.string().min(1).max(64) },
          run: async (args) =>
            this.summarizeWikiWriteReceipt(
              'wiki_restore',
              await this.bridgeWikiRestore({
                sessionId,
                pageId: typeof args.id === 'string' ? args.id : '',
              }),
            ),
        },
        wiki_delete: {
          description: WIKI_TOOL_DEFINITIONS.find((d) => d.name === 'wiki_delete')!.description,
          schema: { id: z.string().min(1).max(64) },
          run: async (args) => {
            const receipt = await this.bridgeWikiDelete({
              sessionId,
              pageId: typeof args.id === 'string' ? args.id : '',
            })
            if (!receipt.ok) return `wiki_delete 失败：${receipt.error ?? '未知错误'}`
            return `已删除 [${receipt.id}] ${receipt.title}`
          },
        },
        wiki_link: {
          description: WIKI_TOOL_DEFINITIONS.find((d) => d.name === 'wiki_link')!.description,
          schema: {
            from_id: z.string().min(1).max(64),
            to_id: z.string().min(1).max(64),
            remove: z.boolean().optional(),
          },
          run: async (args) => {
            const receipt = await this.bridgeWikiLink({
              sessionId,
              fromPageId: typeof args.from_id === 'string' ? args.from_id : '',
              toPageId: typeof args.to_id === 'string' ? args.to_id : '',
              ...(args.remove === true ? { remove: true } : {}),
            })
            if (!receipt.ok) return `wiki_link 失败：${receipt.error ?? '未知错误'}`
            return receipt.changed ? '关联已更新。' : '关联已是最新状态（无变化）。'
          },
        },
        wiki_propose_skill: {
          description: WIKI_TOOL_DEFINITIONS.find((d) => d.name === 'wiki_propose_skill')!
            .description,
          schema: {
            name: z.string().min(1).max(120),
            purpose: z.string().min(1).max(4000),
            source_page_ids: z.array(z.string().min(1).max(64)).min(1).max(50),
            skill_draft: z.string().min(1).max(200_000),
          },
          run: async (args) => {
            const receipt = await this.bridgeWikiProposeSkill({
              sessionId,
              name: typeof args.name === 'string' ? args.name : '',
              purpose: typeof args.purpose === 'string' ? args.purpose : '',
              skillDraft: typeof args.skill_draft === 'string' ? args.skill_draft : '',
              sourcePageIds: Array.isArray(args.source_page_ids)
                ? args.source_page_ids.filter((v): v is string => typeof v === 'string')
                : [],
            })
            if (!receipt.ok || receipt.id == null) {
              return `wiki_propose_skill 失败：${receipt.error ?? '未知错误'}`
            }
            // 回执必须讲清"这只是草案"：不能让模型以为技能已经创建成功
            const lines = [
              `已记录技能提议 [${receipt.id}]「${receipt.name}」（待用户在界面确认）。`,
            ]
            if (receipt.rejectionHistory != null && receipt.rejectionHistory.length > 0) {
              lines.push(`该名称此前被拒，原因：${receipt.rejectionHistory.join('；')}`)
            }
            return lines.join('\n')
          },
        },
        wiki_set_ownership: {
          description: WIKI_TOOL_DEFINITIONS.find((d) => d.name === 'wiki_set_ownership')!
            .description,
          schema: {
            id: z.string().min(1).max(64),
            ownership: z.enum(['generated', 'manual', 'ignored']),
          },
          run: async (args) =>
            this.summarizeWikiOwnershipReceipt(
              await this.bridgeWikiSetOwnership({
                sessionId,
                pageId: typeof args.id === 'string' ? args.id : '',
                ownership:
                  args.ownership === 'manual' || args.ownership === 'ignored'
                    ? args.ownership
                    : 'generated',
              }),
            ),
        },
        wiki_repo_scan: {
          description: WIKI_TOOL_DEFINITIONS.find((d) => d.name === 'wiki_repo_scan')!.description,
          schema: { space_id: z.string().min(1).max(64) },
          run: async (args) =>
            this.summarizeWikiRepoScanReceipt(
              await this.bridgeWikiRepoScan({
                sessionId,
                spaceId: typeof args.space_id === 'string' ? args.space_id : '',
              }),
            ),
        },
        wiki_repo_status: {
          description: WIKI_TOOL_DEFINITIONS.find((d) => d.name === 'wiki_repo_status')!
            .description,
          schema: { space_id: z.string().min(1).max(64) },
          run: async (args) =>
            this.summarizeWikiRepoStatusReceipt(
              await this.bridgeWikiRepoStatus({
                sessionId,
                spaceId: typeof args.space_id === 'string' ? args.space_id : '',
              }),
            ),
        },
      }

      const mounted = plan.toolNames.map((name) => {
        const runner = runners[name]
        if (runner == null) throw new Error(`未知的 wiki 工具定义：${name}`)
        return tool(
          name,
          runner.description,
          runner.schema as Record<string, unknown>,
          async (args: Record<string, unknown>) =>
            governInProcessToolResult(
              { content: [{ type: 'text' as const, text: await runner.run(args) }] },
              { ...governanceOptions, toolName: `mcp__spark_wiki__${name}` },
            ),
        )
      })

      // 工具瘦身：低频工具收进单一二级入口（能力不消失，只是不再各占常驻 schema）
      if (plan.admin) {
        mounted.push(
          tool(
            WIKI_ADMIN_TOOL_NAME,
            WIKI_TOOL_DEFINITIONS.find((d) => d.name === WIKI_ADMIN_TOOL_NAME)!.description,
            {
              tool: z.enum(WIKI_DEFERRED_TOOL_NAMES as unknown as [string, ...string[]]),
              args: z.record(z.string(), z.unknown()).optional(),
            } as Record<string, unknown>,
            async (args: Record<string, unknown>) => {
              const target = typeof args.tool === 'string' ? args.tool : ''
              const runner = runners[target]
              if (runner == null) {
                return {
                  content: [{ type: 'text' as const, text: `未知的 wiki 低频工具：${target}` }],
                }
              }
              const inner =
                args.args != null && typeof args.args === 'object'
                  ? (args.args as Record<string, unknown>)
                  : {}
              return governInProcessToolResult(
                { content: [{ type: 'text' as const, text: await runner.run(inner) }] },
                { ...governanceOptions, toolName: `mcp__spark_wiki__${target}` },
              )
            },
          ),
        )
      }

      mcpServers.spark_wiki = createSdkMcpServer({
        name: 'spark_wiki',
        version: '1.1.0',
        tools: mounted,
      })
    } catch (err) {
      log.warn(
        `spark_wiki MCP server setup failed (non-fatal): ${
          err instanceof Error ? err.message : String(err)
        }`,
      )
    }
  }

  /** wiki 工具结果 → agent 可读文本（与 spark-wiki-mcp-server.mjs 的 summarize 同义）。 */
  private summarizeWikiListSpaces(data: {
    items: Array<{ id: string; name: string; spaceType: string; pageCount: number }>
    truncated: boolean
  }): string {
    if (data.items.length === 0) return '当前会话没有可访问的知识库空间。'
    const lines = data.items.map((s) => `- [${s.id}] ${s.name} (${s.spaceType}, ${s.pageCount} 页)`)
    let text = lines.join('\n')
    if (data.truncated) text += `\n（仅显示前 ${data.items.length} 个空间）`
    return text
  }

  private summarizeWikiSearch(
    data:
      | { items: WikiBridgeSearchItem[]; total: number; truncated: boolean }
      | { gateExceeded: true; usedTokens: number },
  ): string {
    if ('gateExceeded' in data) {
      return `本会话 wiki 注入已达上限（已用 ${data.usedTokens} token），请先总结已读内容再继续检索。`
    }
    if (data.items.length === 0) return '没有匹配的知识页面。'
    return data.items
      .map(
        (h) =>
          `- [${h.id}] ${h.title} (${h.kind}): ${h.summary}${h.tags.length > 0 ? ` [${h.tags.join(',')}]` : ''}`,
      )
      .join('\n')
  }

  private summarizeWikiRead(data: WikiBridgeReadResult): string {
    if ('error' in data && data.error != null) return `wiki_read 失败：${data.error}`
    // 头行透出 id/标题/版本：wiki_update 的 CAS 需要 expected_version，
    // 没有 version 的正文对 Agent 是"只能读不能改"的死数据
    let text = `[${data.id}] ${data.title}（v${data.version}${repoOwnershipNote(data.repoOwnership)}）`
    // AI 导读插在头行与正文之间（信任标注：【AI 导读】标明出处，正文骨架在后）
    if (data.repoEnrich != null) {
      text += `\n【AI 导读】\n${data.repoEnrich.section}\n---`
    }
    text += data.body && data.body.length > 0 ? `\n${data.body}` : '\n(空正文)'
    if (data.truncated && data.nextOffset != null) {
      text += `\n\n[truncated] 正文超单页上限，已返回前 ${data.tokens} token；续读请传 offset=${data.nextOffset}`
    }
    return text
  }

  private summarizeWikiList(data: {
    items: WikiBridgeListItem[]
    total: number
    truncated: boolean
  }): string {
    if (data.items.length === 0) return '该层级下没有页面。'
    const lines = data.items.map(
      (p) =>
        `- [${p.id}] ${p.title} (${p.kind}${p.hasChildren ? ', 含子页面' : ''}${repoOwnershipTag(p.repoOwnership)})`,
    )
    let text = lines.join('\n')
    // 所有权徽章词表：仅当本层确实出现标记时输出一次（每次调用固定成本，不随
    // 节点数放大；不写进工具描述——slim 档预算 798/800 无余量，词表放在用到
    // 它的回执里，语义恰在出现处自解释）。
    if (data.items.some((p) => p.repoOwnership != null)) {
      text =
        '（标记：repo生成=重建会覆写改动，repo人工=用户接管·重建不覆写，repo忽略=重建跳过）\n' +
        text
    }
    if (data.truncated)
      text += `\n（该层共 ${data.total} 个节点，仅显示前 ${data.items.length} 个）`
    return text
  }

  private summarizeWikiBacklinks(data: {
    items: WikiBridgeBacklinkItem[]
    total: number
    truncated: boolean
  }): string {
    if (data.items.length === 0) return '没有页面引用该页。'
    let text = data.items
      .map(
        (b) =>
          `- [${b.id}] ${b.title} (${b.kind}${b.linkType === 'reference' ? ', 显式关联' : ''})`,
      )
      .join('\n')
    if (data.truncated) text += `\n（共 ${data.total} 条引用，仅显示前 ${data.items.length} 条）`
    return text
  }

  /** 所有权设置回执 → agent 可读文本（与 spark-wiki-mcp-server.mjs 同义）。 */
  private summarizeWikiOwnershipReceipt(receipt: WikiBridgeOwnershipReceipt): string {
    if (!receipt.ok) {
      return `wiki_set_ownership 失败：${receipt.error ?? '未知错误'}`
    }
    const v = receipt.version != null ? `（当前版本 v${receipt.version}，` : '（'
    if (receipt.ownership === 'manual') {
      return `已接管 [${receipt.id}] ${receipt.title ?? ''}${v}重建不再覆写，后续 wiki_update 以该版本为 expected_version）`
    }
    if (receipt.ownership === 'ignored') {
      return `已忽略 [${receipt.id}] ${receipt.title ?? ''}${v}重建跳过该页）`
    }
    return `已回归生成态 [${receipt.id}] ${receipt.title ?? ''}${v}下次重建将覆写现有内容）`
  }

  /** repo 扫描回执 → agent 可读文本（与 spark-wiki-mcp-server.mjs 的 summarize 同义）。 */
  private summarizeWikiRepoScanReceipt(receipt: WikiBridgeRepoScanReceipt): string {
    if (!receipt.ok) {
      return `repo 扫描失败：${receipt.error ?? '未知错误'}`
    }
    let text =
      `repo 扫描完成 ${receipt.spaceId ?? '未知'}：rev=${receipt.repoRev ?? '未知'}，` +
      `新建 ${receipt.pagesCreated}，更新 ${receipt.pagesUpdated}，` +
      `跳过 ${receipt.pagesSkipped}，文件 ${receipt.filesScanned}`
    if (receipt.archivedStale > 0) text += `，归档陈旧页 ${receipt.archivedStale}`
    if (receipt.truncated) text += '（文件数达上限已截断）'
    return text
  }

  /** repo 漂移状态回执 → agent 可读文本（与 spark-wiki-mcp-server.mjs 的 summarize 同义）。 */
  private summarizeWikiRepoStatusReceipt(receipt: WikiBridgeRepoStatusReceipt): string {
    if (!receipt.ok) {
      return `repo 状态查询失败：${receipt.error ?? '未知错误'}`
    }
    const s = receipt.status
    if (s == null) return '空间不存在'
    if (s.repoPath == null) return '该空间未关联仓库路径（非 repo 空间）'
    return (
      `repo 状态 ${s.spaceId}：路径 ${s.repoPath}，` +
      `已扫描 rev=${s.generatedRev ?? '未知'}，当前 HEAD=${s.currentRev ?? '未知'}，` +
      `落后 ${s.commitsBehind ?? '未知'} 提交，stale=${s.stale}（阈值 ${s.threshold}）`
    )
  }

  /**
   * 写入类回执的 agent 可读文本。回执**只含 id/标题/版本/索引状态**，
   * 绝不复述正文（§7.2 回执瘦身 ≤40 token）。
   */
  private summarizeWikiWriteReceipt(kind: string, receipt: WikiBridgeWriteReceipt): string {
    if (!receipt.ok) {
      // CAS 失配必须给出当前版本：契约承诺"失配拒绝并回传当前版本"，
      // 没有版本号的冲突信息会让 Agent 陷入盲猜重试
      const conflictNote =
        receipt.currentVersion != null
          ? `（当前版本 v${receipt.currentVersion}，请以它为 expected_version 重试）`
          : ''
      return `${kind} 失败：${receipt.error ?? '未知错误'}${conflictNote}`
    }
    const indexNote = receipt.indexReady === false ? '，检索索引未就绪' : ''
    if (kind === 'wiki_archive') {
      return `已归档 [${receipt.id}] ${receipt.title}`
    }
    if (kind === 'wiki_restore') {
      return `已取消归档 [${receipt.id}] ${receipt.title}（v${receipt.version}${indexNote}）`
    }
    return `已写入 [${receipt.id}] ${receipt.title}（v${receipt.version}${indexNote}）`
  }

  /**
   * spark_session（in-process 版，claude SDK 路径）：agent 可调用的
   * set_worktree_state 工具，用于上报引擎级 worktree 状态（进入/退出）。
   * 与 stdio 版（resolveSparkSessionMcpServer）同名同语义。
   */
  private async attachSparkSessionMcpServer(
    sessionId: string,
    mcpServers: Record<string, SDKMcpServerConfig>,
  ): Promise<void> {
    try {
      const factory = await loadSdkMcpFactory()
      if (factory == null) return
      const { createSdkMcpServer, tool } = factory
      const setWorktreeStateTool = tool(
        'set_worktree_state',
        SPARK_SESSION_WORKTREE_TOOL_DESCRIPTION,
        {
          action: z
            .enum(['enter', 'exit'])
            .describe('enter=进入/已在 worktree 开发；exit=退出 worktree 回到主仓库。'),
          path: z
            .string()
            .describe('worktree 根目录的绝对路径（action=enter 时必填）。')
            .optional(),
          branch: z
            .string()
            .describe('可选分支名；缺省由应用从 path 解析，仅在 detached HEAD 时用于展示。')
            .optional(),
        } as Record<string, unknown>,
        async (args: Record<string, unknown>) => {
          const action = args.action === 'exit' ? 'exit' : args.action === 'enter' ? 'enter' : null
          if (action == null) {
            return {
              content: [{ type: 'text' as const, text: 'action 必须是 "enter" 或 "exit"。' }],
              isError: true,
            }
          }
          const r = await this.setSessionRuntimeWorktree(sessionId, {
            action,
            ...(typeof args.path === 'string' && args.path !== '' ? { path: args.path } : {}),
            ...(typeof args.branch === 'string' && args.branch !== ''
              ? { branch: args.branch }
              : {}),
          })
          const text = !r.ok
            ? `更新失败：${r.error ?? '未知原因'}。请确认 path 是存在的 git worktree 目录绝对路径后重试。`
            : r.worktree == null
              ? '已清除会话 worktree 状态。'
              : `会话 worktree 状态已更新：${r.worktree.path}${r.worktree.branch ? `（分支 ${r.worktree.branch}）` : ''}`
          return { content: [{ type: 'text' as const, text }], isError: !r.ok }
        },
      )
      mcpServers.spark_session = createSdkMcpServer({
        name: 'spark_session',
        version: '1.0.0',
        tools: [setWorktreeStateTool],
      })
    } catch (err) {
      log.warn(
        `spark_session MCP server setup failed (non-fatal): ${
          err instanceof Error ? err.message : String(err)
        }`,
      )
    }
  }

  /**
   * 解析 stdio 版 spark_session MCP server（codex / claude CLI 路径）。
   * 子进程通过 PlatformBridgeService HTTP RPC 回调 setSessionRuntimeWorktree，
   * 与 in-process 版语义一致。
   */
  private async resolveSparkSessionMcpServer(
    sessionId: string,
  ): Promise<SDKMcpServerConfig | null> {
    const serverPath = resolveSparkSessionMcpServerPath()
    if (serverPath == null) {
      log.warn('Spark session MCP server script not found')
      return null
    }
    try {
      const port = await this.getMcpTooling().ensurePlatformBridge()
      return {
        type: 'stdio',
        command: resolveMcpNodeRuntimeExecutable(),
        args: [serverPath],
        env: {
          SPARK_PLATFORM_BRIDGE_PORT: String(port),
          SPARK_SESSION_SID: sessionId,
        },
      }
    } catch (err) {
      log.warn(
        `Failed to start spark_session MCP server: ${err instanceof Error ? err.message : String(err)}`,
      )
      return null
    }
  }

  /**
   * Load long-term memory block to inject into system prompt for the current turn.
   * Returns undefined if memory is disabled, not configured, or load failed (non-fatal).
   *
   * Extracted from startTurn (W4.3 B-2.2) — closure-free, pure instance method.
   * Fires memory consolidation job as fire-and-forget when enabled.
   */
  private async loadMemoryBlockForTurn(
    sessionId: string,
    workspaceRootPath: string | undefined,
    primaryWorkspaceId: string | undefined,
    runtimeAgent: { id: string; name: string; description?: string },
  ): Promise<string | undefined> {
    try {
      const settingsRepo = new SettingsRepository(this.db)
      const settingsGet = (cat: string, key: string) => settingsRepo.get(cat, key)
      const memoryEnabled = settingsGet('memory', 'enabled')
      const memoryDisabled = memoryEnabled === false || memoryEnabled === 0
      const memoryRepo = new MemoryRepository(this.db)
      const memoryStore = new MemoryStoreService(undefined, workspaceRootPath)
      const memorySearchRepo = this.getMemorySearchRepo()
      const embeddingService = this.getMemoryEmbeddingService()
      const modelService = new ModelService(
        new ModelProfileRepository(this.db),
        new ProviderProfileRepository(this.db),
        settingsGet,
        () => this.activeChatModelBySession.get(sessionId) ?? null,
      )
      const memorySearchService = new MemorySearchService(
        memorySearchRepo,
        embeddingService,
        settingsGet,
      )
      if (!memoryDisabled) {
        try {
          memorySearchRepo.backfillFtsIfNeeded()
        } catch (err) {
          log.debug(
            `memory FTS backfill skipped: ${err instanceof Error ? err.message : String(err)}`,
          )
        }
        void embeddingService.backfillMissingVectors()
        try {
          const memModelService = modelService
          const memCallLLM = async (prompt: string): Promise<string> => {
            const r = await memModelService.complete(prompt)
            return r.available ? r.text : '[]'
          }
          const memEntityRepo = new MemoryEntityRepository(this.db)
          const consolidationService = new MemoryConsolidationService(
            memoryRepo,
            memoryStore,
            settingsGet,
            memCallLLM,
            memEntityRepo,
            (c: string, k: string, v: unknown) => settingsRepo.set(c, k, v),
            new MemoryRevisionRepository(this.db),
            // commitService 缺省内部构造；候选仓库注入后 ELEVATE 进候选区（S2.3）
            undefined,
            new MemoryCandidateRepository(this.db),
          )
          const consoScopes: Array<{
            scope: 'user' | 'project' | 'agent'
            scopeRef: string | null
          }> = [{ scope: 'user', scopeRef: null }]
          if (primaryWorkspaceId != null && primaryWorkspaceId.length > 0) {
            consoScopes.push({ scope: 'project', scopeRef: primaryWorkspaceId })
          }
          consoScopes.push({ scope: 'agent', scopeRef: runtimeAgent.id })
          log.info(
            `memory consolidation trigger fired for agent=${runtimeAgent.id} (fire-and-forget)`,
          )
          void consolidationService.maybeConsolidate(consoScopes)
        } catch (err) {
          log.warn(
            `memory consolidation trigger failed: ${err instanceof Error ? err.message : String(err)}`,
          )
        }
      }
      const memoryReader = new MemoryReaderService(
        memoryRepo,
        memoryStore,
        settingsGet,
        memorySearchService,
        new MemoryRevisionRepository(this.db),
      )
      const wsName = workspaceRootPath ? path.basename(workspaceRootPath) : ''
      const seedQuery = [runtimeAgent.name, runtimeAgent.description, wsName]
        .filter((s) => typeof s === 'string' && s.length > 0)
        .join(' ')
        .slice(0, 500)
      const memoryInjection = await memoryReader.loadForSession({
        workspaceId: primaryWorkspaceId ?? '',
        agentId: runtimeAgent.id,
        ...(seedQuery.length > 0 ? { seedQuery } : {}),
      })
      const memoryBlock = memoryInjection.block || undefined
      if (memoryBlock != null) {
        log.debug(`Memory injected: ${memoryInjection.injectedIds.length} entries`)
      }
      return memoryBlock
    } catch (err) {
      log.warn(
        `Memory injection failed (non-fatal): ${err instanceof Error ? err.message : String(err)}`,
      )
      return undefined
    }
  }

  /**
   * A-03 细致审查：构建 member turn 的 allowedTools 列表。
   *
   * 镜像 Host 路径（startTurn line 3253-3295）按 mcpServers 实际加载的 MCP
   * 推导免审批工具列表。否则 member 在 unattended dispatch 模式下会因工具
   * 未列入 allowedTools 而卡在 approval 等待。
   */
  private buildMemberAllowedTools(
    memberMcpServers: Record<string, SDKMcpServerConfig>,
    memberTeamServer: SDKMcpServerConfig | undefined,
  ): string[] {
    const tools: string[] = []
    if (memberMcpServers.spark_image != null) {
      tools.push('mcp__spark_image__generate_image')
    }
    if (memberMcpServers.spark_media != null) {
      tools.push(...SPARK_MEDIA_TOOL_NAMES)
    }
    if (memberTeamServer != null) {
      const teamToolNames =
        this.teamMcpToolNames.get(memberTeamServer) ??
        new Set<TeamToolName>(['agent_dispatch', 'agent_dispatch_batch'])
      tools.push(...[...teamToolNames].map((name) => qualifyTeamToolName(name as TeamToolName)))
    }
    if (memberMcpServers.spark_platform != null) tools.push(...PLATFORM_TOOL_NAMES)
    if (memberMcpServers.spark_search != null) tools.push(...SEARCH_TOOL_NAMES)
    if (memberMcpServers.spark_files != null) tools.push(...PRESENT_FILES_TOOL_NAMES)
    if (memberMcpServers.spark_browser != null) tools.push(...BROWSER_TOOL_NAMES)
    if (memberMcpServers.spark_memory != null) {
      tools.push('mcp__spark_memory__search_memory', 'mcp__spark_memory__recall_memory')
    }
    if (memberMcpServers.spark_debug != null) tools.push(...DEBUG_TOOL_NAMES)
    return Array.from(new Set(tools))
  }

  /**
   * Build MCP server configs in the SDK's expected format from our McpService.
   */

  // ── MCP 工具面装配（P1-W3-S5 迁出至 ./session/session-mcp-tooling.ts）───

  private getMcpTooling(): SessionMcpTooling {
    if (this.mcpTooling == null) {
      this.mcpTooling = new SessionMcpTooling(this.db, this)
    }
    return this.mcpTooling
  }

  // ── SessionMcpToolingHost 窄回调 ──

  getMcpService(): McpService {
    return this.mcpService
  }

  getMcpOAuthProvider(): McpOAuthTokenProvider | undefined {
    return this.mcpOAuthProvider
  }

  getPlatformBridge(): PlatformBridgeService {
    return this.platformBridge
  }

  getVoiceControlExecutor(): VoiceControlExecutor | null {
    return this.voiceControlExecutor
  }

  getSubAppRuntimeBridge(): NonNullable<PlatformBridgeDeps['subAppRuntime']> {
    const invoke = (
      method: keyof NonNullable<PlatformBridgeDeps['subAppRuntime']>,
      params: Record<string, unknown>,
    ) => {
      const runtime = this.subAppRuntimeBridge
      if (runtime == null) throw new Error('Sub-app desktop runtime is not initialized')
      return runtime[method](params)
    }
    return {
      serviceStatus: (params) => invoke('serviceStatus', params),
      serviceLogs: (params) => invoke('serviceLogs', params),
      serviceRestart: (params) => invoke('serviceRestart', params),
      jobCreate: (params) => invoke('jobCreate', params),
      jobGet: (params) => invoke('jobGet', params),
      jobList: (params) => invoke('jobList', params),
      jobCancel: (params) => invoke('jobCancel', params),
      diagnose: (params) => invoke('diagnose', params),
      releaseChanged: (params) => invoke('releaseChanged', params),
      preflightProject: (params) => invoke('preflightProject', params),
    }
  }

  setSubAppRuntimeBridge(bridge: PlatformBridgeDeps['subAppRuntime']): void {
    this.subAppRuntimeBridge = bridge
  }

  getPluginManager(): PluginManager | null {
    return this.pluginManager
  }

  async confirmScheduleOperation(sessionId: string, questionText: string): Promise<void> {
    const turnId = this.turnRegistry.runningTurnId(sessionId)
    if (this.onQuestion == null || turnId == null || this.turnRegistry.isTurnCancelled(turnId)) {
      throw new Error('Schedule approval requires an active interactive turn')
    }
    const question: UserQuestionPrompt = {
      id: crypto.randomUUID(),
      header: '计划任务授权',
      question: questionText,
      type: 'single_choice',
      options: [
        { label: '批准', value: 'approve' },
        { label: '拒绝', value: 'reject' },
      ],
    }
    const release = this.pendingUserQuestionGate.enter(sessionId)
    try {
      const answers = await this.onQuestion(sessionId, [question], { turnId })
      if (
        this.turnRegistry.runningTurnId(sessionId) !== turnId ||
        this.turnRegistry.isTurnCancelled(turnId) ||
        !isWorkflowApprovalApprovedImpl(answers, question, 0)
      ) {
        throw new Error('Schedule operation was not approved')
      }
    } finally {
      release()
    }
  }

  setScheduledTaskService(service: ScheduledTaskService): void {
    this.scheduledTaskService = service
  }

  getScheduledTaskService(): ScheduledTaskService | null {
    return this.scheduledTaskService
  }

  getCustomToolService(): CustomToolService | null {
    return this.customToolService
  }

  getToolPackageService(): ToolPackageService {
    return this.toolPackageService
  }

  listUnifiedTools(
    context: {
      sessionId?: string
      turnId?: string
      projectId?: string
      agentId?: string
      workflowId?: string
      correlationId?: string
      invocationSource?: 'model' | 'workflow' | 'test' | 'platform' | 'nested' | 'hook'
      hookAttribution?: { hookId: string; hookRunId: string; eventId: string }
    } = {},
  ) {
    return new UnifiedToolCatalog(
      this.pluginRuntimeBroker ?? undefined,
      this.customToolService == null
        ? undefined
        : new CustomToolRuntimeCatalog(this.customToolService),
      new ToolPackageRuntimeCatalog(this.toolPackageService),
      this.toolAuditRecorder,
    ).list(context)
  }

  getUserSkillsDir(): string | null {
    return this.userSkillsDir
  }

  getPlatformConfigChangedHandler(): PlatformConfigChangedHandler | undefined {
    return this.onPlatformConfigChanged
  }

  getSessionService(): SessionService {
    return this
  }

  /**
   * Build a bearer-protected MCP snapshot for connected plugin runtimes. Ordinary executions
   * revoke the session at turn end; persistent Codex runtimes retain the bearer/connection while
   * deactivating the turn-specific handler generation until the next acquire.
   */
  private async resolvePluginRuntimeMcpServer(
    turnId: string,
    codexRuntimeLeaseKey?: string,
    invocationContext: {
      sessionId: string
      turnId?: string
      projectId?: string
      agentId?: string
      workflowId?: string
    } = { sessionId: '' },
  ): Promise<{ server: SDKMcpServerConfig; toolNames: string[] } | null> {
    if (this.pluginManager != null) {
      this.pluginManagerInitialization ??= this.pluginManager.initialize()
      await this.pluginManagerInitialization
    }
    if (this.pluginRuntimeMcpBridge == null) {
      this.pluginRuntimeBroker = new RuntimeBroker({
        db: this.db,
        isPluginEnabled: (_pluginId, runtimeId) =>
          this.pluginManager?.isRuntimeEnabled(runtimeId) ?? true,
      })
      registerBuiltinRuntimeAdapters(this.pluginRuntimeBroker)
      this.pluginRuntimeMcpBridge = new PluginRuntimeMcpBridge(
        this.pluginRuntimeBroker,
        this.customToolService == null
          ? undefined
          : new CustomToolRuntimeCatalog(this.customToolService),
        new ToolPackageRuntimeCatalog(this.toolPackageService),
        this.toolAuditRecorder,
      )
    }
    try {
      const handle = await this.pluginRuntimeMcpBridge.serve({
        ...(codexRuntimeLeaseKey != null ? { runtimeLeaseKey: codexRuntimeLeaseKey } : {}),
        invocationContext,
      })
      if (handle == null) return null
      const handles =
        this.pluginRuntimeMcpHandlesByTurn.get(turnId) ?? new Set<PluginRuntimeMcpHandle>()
      handles.add(handle)
      this.pluginRuntimeMcpHandlesByTurn.set(turnId, handles)
      if (handle.runtimeResource != null) {
        this.codexRuntimeMcpResources.register(handle.config, handle.runtimeResource)
      }
      return { server: handle.config, toolNames: handle.toolNames }
    } catch (error) {
      log.warn(
        `Plugin runtime MCP setup failed: ${error instanceof Error ? error.message : String(error)}`,
      )
      return null
    }
  }

  private resolveAgent(agentId: string | undefined): AgentItem {
    const repo = new AgentRepository(this.db)
    return (
      repo.get(agentId ?? 'platform-manager-agent') ??
      repo.get('platform-manager-agent') ?? {
        id: 'platform-manager-agent',
        name: 'Spark助手',
        description: '系统内置通用助手，统一承担平台管理与全栈开发任务',
        builtIn: true,
        enabled: true,
        isDefault: true,
        providerProfileId: null,
        modelId: null,
        agentAdapter: 'claude-sdk',
        permissionMode: 'claude-auto',
        reasoningEffort: 'max',
        prompt: '',
        ruleIds: [],
        skillIds: [],
        disabledSkillIds: [],
        mcpServerIds: [],
        hookConfig: {},
        workflowId: null,
        metadata: {},
        createdAt: new Date(0).toISOString(),
        updatedAt: new Date(0).toISOString(),
      }
    )
  }

  // ── Team Mode (A2A) ────────────────────────────────────────────────────────

  /** 解析会话启用的成员 Agent（排除 Host 自身、不存在或已禁用的 Agent） */
  private resolveTeamMembers(memberAgentIds: string[], hostAgentId: string): AgentItem[] {
    const repo = new AgentRepository(this.db)
    const members: AgentItem[] = []
    for (const id of memberAgentIds) {
      if (id === hostAgentId) continue
      const agent = repo.get(id)
      if (agent != null && agent.enabled) members.push(agent)
    }
    return members
  }

  private resolveWorkflowMembers(
    graph: NormalizedWorkflowGraph,
    hostAgent: AgentItem,
  ): AgentItem[] {
    const repo = new AgentRepository(this.db)
    const membersById = new Map<string, AgentItem>()
    const nodes = getWorkflowNodesDeep(graph.nodes)
    // 先注册显式绑定成员（含节点覆盖），再按需补会话回退成员（宿主）：
    // 未绑定节点先注册原始宿主会覆盖掉「显式绑定宿主的节点」的覆盖配置。
    let needsSessionFallbackMember = false
    for (const node of nodes) {
      if (node.kind !== 'agent') continue
      const workerId = getWorkflowNodeWorkerId(node)
      const configuredMember = workerId != null ? repo.get(workerId) : null
      if (configuredMember == null || !configuredMember.enabled) {
        // agent 节点未绑定或绑定失效：标记需要会话回退成员（执行器 sessionAgentId
        // 运行级回退的派发目标），与进度元数据 / hasWorkflowExecutableNodes 的
        // fallback 参数同一语义。subagent 显式绑定失效不回退（保持既有的
        // missing_agent_id 显式失败语义），仅 agent 节点适用本回退。
        needsSessionFallbackMember = true
        continue
      }
      if (membersById.has(configuredMember.id)) continue
      membersById.set(configuredMember.id, applyWorkflowNodeOverrides(configuredMember, node))
    }
    if (needsSessionFallbackMember && !membersById.has(hostAgent.id)) {
      // 回退成员使用宿主原始配置（不套用节点覆盖），多个回退节点共享同一条记录；
      // 注册进花名册后 allowedWorkerIds 放行宿主 id，执行器回退派发才能到达。
      membersById.set(hostAgent.id, hostAgent)
    }
    for (const node of nodes) {
      if (node.kind !== 'subagent') continue
      const workerId = getWorkflowNodeWorkerId(node)
      if (workerId == null || workerId === hostAgent.id || membersById.has(workerId)) continue
      const configuredAgentId =
        typeof node.config.agentId === 'string' ? node.config.agentId.trim() : ''
      const configuredMember = configuredAgentId.length > 0 ? repo.get(configuredAgentId) : null
      // 显式绑定失效时不再静默继承宿主；不注册该 worker，让执行器以
      // missing_agent_id 明确失败。未绑定 subagent 仍按设计继承宿主生成临时 worker。
      if (configuredAgentId.length > 0 && (configuredMember == null || !configuredMember.enabled)) {
        continue
      }
      membersById.set(
        workerId,
        createWorkflowSubagentMember(
          node,
          configuredMember ?? hostAgent,
          workerId,
          // D1（已锁定）：仅节点显式配置 mcpServerIds 才走「配置化选择」语义
          // （显式空集 = 该成员不挂任何用户自定义 MCP；可选档内置不受影响）。
          // subagent 绑定存量 agent（字段为空）不再误入空集分支——agent 自身
          // 选择由 executeMemberTurn 的 splitAgentMcpSelection「空=全量」语义
          // 承接，主/子代理统一。
          Array.isArray(node.config.mcpServerIds),
        ),
      )
    }
    // 原子节点（skill/tool/mcp/plan/review/artifact）走真实执行时，也要有对应的临时 worker
    // 注册进花名册——TeamDispatchService 只放行 allowedWorkerIds（= 花名册 id 集）内的目标，
    // 不登记就无法经 runSingleDispatch 派发。每个原子 worker id 与节点一一对应（不会跨节点复用）。
    for (const node of nodes) {
      if (!shouldRunWorkflowAtomicNodeAsAgent(node)) continue
      const workerId = workflowAtomicMemberId(node.id)
      if (membersById.has(workerId)) continue
      membersById.set(workerId, createWorkflowAtomicMember(node, hostAgent))
    }
    return [...membersById.values()]
  }

  /** 构建 spark_team in-process MCP server（agent_dispatch 工具）。SDK 不可用时返回 null。 */
  private async createTeamMcpServer(ctx: {
    sessionId: string
    turnId: string
    hostAgent: AgentItem
    members: AgentItem[]
    teamConfig: TeamModeConfig
    workspaceRootPath: string
    eventRepo: EventRepository
    /** Host turn 起跑时冻结的会话运行时选择，供延迟/嵌套成员继承。 */
    runtimeSelectionSnapshot: TurnRuntimeSelectionSnapshot
    /** 本层 dispatch 的深度（Host=0，嵌套时递增） */
    currentDepth?: number
    /** 宿主会话的生效权限模式：宿主选 bypass/full-access 时，成员同样完全放行（用户已信任整个会话）。 */
    hostPermissionMode?: SessionPermissionMode
    /** Normalized managed workflow exposed through workflow_run. */
    workflowGraph?: NormalizedWorkflowGraph
    /** Enabled explicit workflow workers authorized for this turn. */
    workflowWorkerIds?: ReadonlySet<string>
    /** Managed workflow id, for run persistence/resume. */
    workflowId?: string
    /** Binding generation frozen for this Host turn; omitted for legacy callers. */
    workflowBindingInstanceId?: string
    /** Digest of the normalized graph frozen for this Host turn. */
    workflowGraphDigest?: string
    /** Definition metadata captured with a newly-created run. */
    workflowNameSnapshot?: string
    workflowVersionSnapshot?: string
    /** Source of the workflow selection used by a newly-created run. */
    workflowBindingSource?: WorkflowRunBindingSource
    /**
     * 会话 override 绑定的运行时强制接管：构建 workflow_run 工具后就地以 objective
     * 执行并回写 holder.outcome；成功则本轮不暴露 workflow_run（防重复执行），
     * 失败则保留工具走 agent 自主回退。仅 session-override 绑定轮次传入。
     */
    forceWorkflowTakeover?: {
      objective: string
      holder: ForcedWorkflowTakeoverHolder
    }
    /** 真实团队讨论上下文（workflow-only 合成 teamConfig 路径为空）。 */
    discussionId?: string
    discussionRoundIndex?: number
    /** Whether real team dispatch tools should be exposed. */
    exposeTeamDispatchTools: boolean
    /** 触发本轮的用户消息自带的附件，workflow_run 会原样转发给每个被派发节点。 */
    workflowAttachments?: WorkflowDispatchAttachment[]
    /** FR-0b：目标消费者 adapter——claude 用 in-process sdk server，codex 用 HTTP 桥接。调用方解析后传入。 */
    consumerAdapter?: AgentAdapterKind
    /** FR-0b：turn 取消信号；codex HTTP 桥接在 abort 时吊销 token。 */
    signal?: AbortSignal
    /** 外层 dispatch 的绝对截止时间，成员同步咨询队友时逐层传递。 */
    deadlineAt?: number
    /** Legacy flag kept for old callers; Codex API providers now use SDK-backed MCP-capable routing. */
    codexConsumerIsOpenAi?: boolean
    /** Trusted runtime authority for ledger mutations; member turns are agent-inferred. */
    ledgerActorAuthority?: import('@spark/storage').RoomLedgerAuthority
    /** Host-only notification used to schedule a hidden continuation after cleanup. */
    onDispatchBudgetExceeded?: () => void
    /** Persistent Codex runtime lease that should own the HTTP bridge bearer/session. */
    codexRuntimeLeaseKey?: string
  }): Promise<SDKMcpServerConfig | null> {
    // 独立进程消费者（Codex / Spark）使用 HTTP 桥接；Claude 消费者走 in-process。
    // 两形态共用下方 tool 定义，避免实现漂移。
    const isExternalMcpConsumer =
      ctx.consumerAdapter != null &&
      ['codex', 'spark'].includes(resolveEngineKind(ctx.consumerAdapter))
    const discussionId = ctx.discussionId
    const discussionRepo = discussionId != null ? this.getTeamDiscussionRepository() : null
    const ledgerAdapter =
      discussionId != null
        ? new TeamLedgerRuntimeAdapter(this.db, {
            sessionId: ctx.sessionId,
            discussionId,
            actorId: ctx.hostAgent.id,
            actorAuthority: ctx.ledgerActorAuthority ?? 'system-observed',
            ...(ctx.teamConfig.threadContextTokenBudget != null
              ? {
                  maxEntries: 50,
                  maxChars: Math.min(6000, ctx.teamConfig.threadContextTokenBudget * 4),
                }
              : {}),
          })
        : null
    // Task Graph / Deliberation 与 Ledger 共用当前 turn 的可信 session + discussion
    // scope。工具参数只承载操作数据，身份由此处绑定；成员 turn 使用 agent capability，
    // 因而不会获得转派或最终裁决权限。
    const runtimeCapability: 'agent' | 'system' =
      ctx.ledgerActorAuthority === 'agent-inferred' ? 'agent' : 'system'
    const runtimeAdapters =
      discussionId != null
        ? createTeamRuntimeAdapters(
            this.db,
            {
              sessionId: ctx.sessionId,
              discussionId,
              actorId: ctx.hostAgent.id,
              capability: runtimeCapability,
            },
            ledgerAdapter ?? undefined,
          )
        : null
    let currentDiscussionRound = ctx.discussionRoundIndex ?? 0
    let discussionConcludedReason: 'concluded' | 'canceled' | 'max_rounds' | null = null

    const governanceHooks = createTeamDispatchGovernanceHooks(this.db, {
      sessionId: ctx.sessionId,
      ...(discussionId != null ? { discussionId } : {}),
      actorId: ctx.hostAgent.id,
    })

    // targetAgentId 容错解析：模型经常拿显示名（如 "Rust Coder"）当 id 用——精确 id 优先，
    // 其次唯一的大小写不敏感名称匹配；解析失败由调用处报错并列出可用名单。
    const resolveMemberRef = (ref: string): AgentItem | undefined => {
      const trimmed = ref.trim()
      if (trimmed.length === 0) return undefined
      const byId = ctx.members.find((m) => m.id === trimmed)
      if (byId != null) return byId
      const lower = trimmed.toLowerCase()
      const byName = ctx.members.filter((m) => m.name.toLowerCase() === lower)
      return byName.length === 1 ? byName[0] : undefined
    }
    const rosterHint = (): string => ctx.members.map((m) => `${m.id} (${m.name})`).join(', ')

    // 线程增量回流：取 since 之后新写入的对等消息，过滤掉发起者自己发的，格式化成一段
    // 附加文本。无讨论 / 无新消息时返回 null。见 formatPeerBroadcastDelta 的场景说明。
    const collectPeerBroadcastDelta = (sinceIso: string, callerAgentId: string): string | null => {
      if (discussionId == null || discussionRepo == null) return null
      const fresh = discussionRepo.listPeerMessagesSince(discussionId, sinceIso)
      return formatPeerBroadcastDelta(fresh, callerAgentId)
    }
    const appendDelta = (text: string, delta: string | null): string =>
      delta == null ? text : `${text}\n\n${delta}`

    // 单次 dispatch 的实际执行：构造 task 并交给 TeamDispatchService。
    // parallel=true 时绕过 turn 串行队列，由 batch 工具使用。
    // dispatchSource（M0 additive）：host/member 由 currentDepth 语义决定（0=Host
    // 主循环，>0=成员发起），workflow 由 coordinator 侧包装注入——不靠启发式。
    const runSingleDispatch = async (
      args: Record<string, unknown>,
      parallel = false,
      dispatchSource: 'host' | 'member' | 'workflow' = (ctx.currentDepth ?? 0) > 0
        ? 'member'
        : 'host',
    ): Promise<import('@spark/protocol').TeamA2AReply> => {
      if (discussionConcludedReason != null) {
        return {
          taskId: crypto.randomUUID(),
          memberAgentId: String(args.targetAgentId ?? ''),
          state: 'failed',
          content: '',
          error: {
            code: 'internal',
            message: `Discussion has already ended (${discussionConcludedReason}); dispatch is no longer allowed.`,
          },
        } as unknown as import('@spark/protocol').TeamA2AReply
      }
      const targetRef = String(args.targetAgentId ?? '')
      const task: TeamA2ATask = {
        taskId: crypto.randomUUID(),
        hostAgentId: ctx.hostAgent.id,
        // 名称→id 容错；解析失败原样透传，由 run() 的 member_disabled 报错并列出可用 id。
        memberAgentId: resolveMemberRef(targetRef)?.id ?? targetRef,
        rootTurnId: ctx.turnId,
        instruction: String(args.instruction ?? ''),
        ...(args.inputs != null ? { inputs: args.inputs as Record<string, unknown> } : {}),
        ...(Array.isArray(args.attachments)
          ? { attachments: args.attachments as NonNullable<TeamA2ATask['attachments']> }
          : {}),
        ...(args.expectedOutput != null
          ? { expectedOutput: args.expectedOutput as NonNullable<TeamA2ATask['expectedOutput']> }
          : {}),
        ...(typeof args.timeoutMs === 'number' ? { timeoutMs: args.timeoutMs } : {}),
      }
      if (ctx.discussionId != null && discussionRepo != null) {
        discussionRepo.appendMessage({
          id: crypto.randomUUID(),
          discussionId: ctx.discussionId,
          senderAgentId: ctx.hostAgent.id,
          targetAgentId: task.memberAgentId,
          roundIndex: currentDiscussionRound,
          kind: 'host_dispatch',
          content: task.instruction,
        })
      }
      return this.getTeamDispatchService().run(
        task,
        {
          sessionId: ctx.sessionId,
          turnId: ctx.turnId,
          hostAgentId: ctx.hostAgent.id,
          callerAgentId: ctx.hostAgent.id,
          dispatchSource,
          ...(ctx.discussionId != null ? { discussionId: ctx.discussionId } : {}),
          roundIndex: currentDiscussionRound,
          members: ctx.members,
          teamConfig: ctx.teamConfig,
          allowedWorkerIds: new Set(ctx.members.map((member) => member.id)),
          currentDepth: ctx.currentDepth ?? 0,
          emitEvent: (event) =>
            this.emitAndPersist(ctx.sessionId, ctx.turnId, event, ctx.eventRepo),
          onActivityChange: (sessionId) => this.handleTeamDispatchActivityChange(sessionId),
          ...(ctx.onDispatchBudgetExceeded != null
            ? { onDispatchBudgetExceeded: ctx.onDispatchBudgetExceeded }
            : {}),
          ...(ctx.deadlineAt != null ? { deadlineAt: ctx.deadlineAt } : {}),
          ...governanceHooks,
          executeMember: ({
            member,
            task: memberTask,
            dispatchId,
            signal,
            memberDepth,
            deadlineAt,
          }) =>
            this.executeMemberTurn({
              member,
              task: memberTask,
              dispatchId,
              sessionId: ctx.sessionId,
              turnId: ctx.turnId,
              workspaceRootPath: ctx.workspaceRootPath,
              eventRepo: ctx.eventRepo,
              runtimeSelectionSnapshot: ctx.runtimeSelectionSnapshot,
              signal,
              memberDepth,
              deadlineAt,
              members: ctx.members,
              teamConfig: ctx.teamConfig,
              ...(ctx.discussionId != null
                ? {
                    discussionId: ctx.discussionId,
                    discussionRoundIndex: currentDiscussionRound,
                  }
                : {}),
              ledgerActorAuthority: 'agent-inferred',
              ...(ctx.hostPermissionMode != null
                ? { hostPermissionMode: ctx.hostPermissionMode }
                : {}),
            }),
        },
        // 嵌套派发（currentDepth > 0，发起者是成员）必须绕过 turn 串行队列：发起者
        // 自身往往正占着同 turn 的队列槽位在执行，串行入队会形成「等自己结束」的死锁，
        // 直到外层超时才解锁（与 recordPeerMessage 传 parallel:true 的理由相同）。
        // Host 侧（depth 0）单发保持串行语义不变；batch 已显式传 parallel=true。
        { parallel: parallel || (ctx.currentDepth ?? 0) > 0 },
      )
    }

    // 单次 dispatch 工具：串行场景（前一结果决定下一步）
    const dispatchDef: TeamToolDefinition = {
      name: 'agent_dispatch',
      description: TEAM_DISPATCH_TOOL_DESCRIPTION,
      schema: {
        targetAgentId: z
          .string()
          .describe('One of the team member IDs visible to you. Use the exact id.'),
        instruction: z
          .string()
          .max(8000)
          .describe('Clear, self-contained description of what the member should do.'),
        inputs: z.record(z.string(), z.unknown()).optional(),
        attachments: z
          .array(z.object({ type: z.enum(['text', 'file_ref', 'image_ref']), value: z.string() }))
          .max(10)
          .optional(),
        expectedOutput: z.enum(['text', 'json', 'code', 'mixed']).optional(),
        timeoutMs: z
          .number()
          .int()
          .min(5000)
          .max(MAX_DISPATCH_TIMEOUT_MS)
          .optional()
          .describe(
            'Per-dispatch timeout in milliseconds. Defaults to 10 minutes. Omit it for quick subtasks; pass a larger value (up to 1800000 = 30 minutes) only for long-running work such as large refactors, full test suite runs, or deep multi-file research.',
          ),
      },
      handler: async (args: Record<string, unknown>) => {
        const since = new Date().toISOString()
        const reply = await runSingleDispatch(args)
        const delta = collectPeerBroadcastDelta(since, ctx.hostAgent.id)
        return {
          content: [{ type: 'text' as const, text: appendDelta(formatReplyForHost(reply), delta) }],
          structuredContent: reply as unknown as { [x: string]: unknown },
        }
      },
    }

    // 批量 dispatch 工具：并行场景（多个相互独立的任务）
    const dispatchBatchDef: TeamToolDefinition = {
      name: 'agent_dispatch_batch',
      description: TEAM_DISPATCH_BATCH_TOOL_DESCRIPTION,
      schema: {
        dispatches: z
          .array(
            z.object({
              targetAgentId: z.string(),
              instruction: z.string().max(8000),
              inputs: z.record(z.string(), z.unknown()).optional(),
              attachments: z
                .array(
                  z.object({ type: z.enum(['text', 'file_ref', 'image_ref']), value: z.string() }),
                )
                .max(10)
                .optional(),
              expectedOutput: z.enum(['text', 'json', 'code', 'mixed']).optional(),
              timeoutMs: z
                .number()
                .int()
                .min(5000)
                .max(MAX_DISPATCH_TIMEOUT_MS)
                .optional()
                .describe(
                  'Per-item timeout in milliseconds. Defaults to 10 minutes. Omit it for quick subtasks; pass a larger value (up to 1800000 = 30 minutes) only for long-running work.',
                ),
            }),
          )
          .min(1)
          .max(10)
          .describe('A list of independent tasks to run in parallel. Each item is one dispatch.'),
      },
      handler: async (args: Record<string, unknown>) => {
        const items = Array.isArray(args.dispatches)
          ? (args.dispatches as Array<Record<string, unknown>>)
          : []
        const since = new Date().toISOString()
        // parallel=true 绕过 turn 串行队列，items 真正并发执行；
        // Promise.allSettled 保证一个失败不影响其他（service.run 自身已把失败转 reply，几乎总 fulfilled）。
        const settled = await Promise.allSettled(items.map((item) => runSingleDispatch(item, true)))
        const replies = settled.map((s, index) =>
          s.status === 'fulfilled'
            ? s.value
            : ({
                taskId: crypto.randomUUID(),
                memberAgentId: String(items[index]?.targetAgentId ?? ''),
                state: 'failed' as const,
                content: '',
                error: {
                  code: 'internal' as const,
                  message: s.reason instanceof Error ? s.reason.message : String(s.reason),
                },
              } satisfies import('@spark/protocol').TeamA2AReply),
        )
        const text = replies
          .map((r, i) => `[${i + 1}/${replies.length}] ${formatReplyForHost(r)}`)
          .join('\n\n---\n\n')
        const delta = collectPeerBroadcastDelta(since, ctx.hostAgent.id)
        return {
          content: [{ type: 'text' as const, text: appendDelta(text, delta) }],
          structuredContent: { replies } as unknown as { [x: string]: unknown },
        }
      },
    }

    const agentMessageDef: TeamToolDefinition | null =
      discussionId != null && ctx.teamConfig.enablePeerMessaging === true
        ? {
            name: 'agent_message',
            description: [
              'Send a message into the shared team discussion thread.',
              'Mode call (default): set targetAgentId to consult a teammate synchronously; they run immediately and their answer returns in this tool result.',
              'Mode note: set mode:"note" with targetAgentId to leave a targeted async note; the teammate sees [NOTE FOR YOU] next time they run and nobody is interrupted.',
              'Broadcast note: omit targetAgentId to leave an async note for everyone; nobody runs immediately.',
              `Use ${qualifyTeamToolName('agent_message')} mode "call" when your current answer depends on the teammate's reply; use mode "note" only when they do not need to act right now.`,
            ].join('\n'),
            schema: {
              content: z
                .string()
                .max(8000)
                .describe('The message to send into the shared discussion thread.'),
              targetAgentId: z
                .string()
                .optional()
                .describe(
                  'Optional teammate id. Required for a synchronous call or targeted note; omit to broadcast a note to everyone.',
                ),
              mode: z
                .enum(AGENT_MESSAGE_DELIVERY_MODES)
                .optional()
                .describe(
                  'call = trigger the target immediately (default); note = async targeted note only.',
                ),
            },
            handler: async (args: Record<string, unknown>) => {
              const content = String(args.content ?? '').trim()
              if (content.length === 0) {
                return {
                  content: [
                    { type: 'text' as const, text: 'agent_message requires non-empty content.' },
                  ],
                  isError: true,
                }
              }
              if (discussionConcludedReason != null) {
                return {
                  content: [
                    {
                      type: 'text' as const,
                      text: `Discussion has already ended (${discussionConcludedReason}).`,
                    },
                  ],
                  isError: true,
                }
              }
              // 名称→id 容错解析；解析失败直接报可用名单，不进 dispatch 链路。
              const targetRefRaw =
                typeof args.targetAgentId === 'string' ? args.targetAgentId.trim() : ''
              const resolvedTarget =
                targetRefRaw.length > 0 ? resolveMemberRef(targetRefRaw) : undefined
              const mode: AgentMessageDeliveryMode = args.mode === 'note' ? 'note' : 'call'
              if (targetRefRaw.length > 0 && resolvedTarget == null) {
                return {
                  content: [
                    {
                      type: 'text' as const,
                      text: `Unknown teammate "${targetRefRaw}". Use one of: ${rosterHint()}. Pass the exact id in targetAgentId.`,
                    },
                  ],
                  isError: true,
                }
              }
              const senderAgentId = ctx.hostAgent.id
              const since = new Date().toISOString()
              const result = await this.getTeamDispatchService().recordPeerMessage(
                {
                  content,
                  senderAgentId,
                  ...(resolvedTarget != null ? { targetAgentId: resolvedTarget.id } : {}),
                  delivery: resolvedTarget == null ? 'note' : mode,
                  discussionId,
                  roundIndex: currentDiscussionRound,
                },
                {
                  sessionId: ctx.sessionId,
                  turnId: ctx.turnId,
                  hostAgentId: ctx.teamConfig.hostAgentId,
                  callerAgentId: senderAgentId,
                  discussionId,
                  roundIndex: currentDiscussionRound,
                  members: ctx.members,
                  teamConfig: ctx.teamConfig,
                  allowedWorkerIds: new Set(ctx.members.map((member) => member.id)),
                  currentDepth: ctx.currentDepth ?? 0,
                  emitEvent: (event) =>
                    this.emitAndPersist(ctx.sessionId, ctx.turnId, event, ctx.eventRepo),
                  onActivityChange: (sessionId) => this.handleTeamDispatchActivityChange(sessionId),
                  ...(ctx.signal != null ? { signal: ctx.signal } : {}),
                  ...(ctx.deadlineAt != null ? { deadlineAt: ctx.deadlineAt } : {}),
                  ...governanceHooks,
                  executeMember: ({
                    member,
                    task: memberTask,
                    dispatchId,
                    signal,
                    memberDepth,
                    deadlineAt,
                  }) =>
                    this.executeMemberTurn({
                      member,
                      task: memberTask,
                      dispatchId,
                      sessionId: ctx.sessionId,
                      turnId: ctx.turnId,
                      workspaceRootPath: ctx.workspaceRootPath,
                      eventRepo: ctx.eventRepo,
                      runtimeSelectionSnapshot: ctx.runtimeSelectionSnapshot,
                      signal,
                      memberDepth,
                      deadlineAt,
                      members: ctx.members,
                      teamConfig: ctx.teamConfig,
                      ...(discussionId != null
                        ? {
                            discussionId,
                            discussionRoundIndex: currentDiscussionRound,
                          }
                        : {}),
                      ledgerActorAuthority: 'agent-inferred',
                      ...(ctx.hostPermissionMode != null
                        ? { hostPermissionMode: ctx.hostPermissionMode }
                        : {}),
                    }),
                },
              )
              if (!result.ok) {
                return {
                  content: [{ type: 'text' as const, text: result.message }],
                  isError: true,
                }
              }
              const text =
                resolvedTarget != null
                  ? mode === 'note'
                    ? `Note left for ${resolvedTarget.id}.`
                    : result.reply != null
                      ? formatReplyForHost(result.reply)
                      : `Message sent to ${resolvedTarget.id}.`
                  : 'Broadcast note added to the shared discussion thread.'
              // 同步 call 期间目标可能又向群里广播（现场 bug）：把这些同期广播回流给发起者。
              const delta = collectPeerBroadcastDelta(since, senderAgentId)
              return {
                content: [{ type: 'text' as const, text: appendDelta(text, delta) }],
                ...(result.reply != null
                  ? { structuredContent: result.reply as unknown as { [x: string]: unknown } }
                  : {}),
              }
            },
          }
        : null

    const roundAdvanceDef: TeamToolDefinition | null =
      discussionId != null && ctx.hostAgent.id === ctx.teamConfig.hostAgentId
        ? {
            name: 'team_round_advance',
            description:
              'Advance the shared team discussion to the next round and optionally store a short round summary.',
            schema: {
              summary: z
                .string()
                .max(8000)
                .optional()
                .describe('Optional round summary to anchor future prompt context.'),
            },
            handler: async (args: Record<string, unknown>) => {
              if (discussionRepo == null) {
                return {
                  content: [
                    {
                      type: 'text' as const,
                      text: 'Round control is unavailable without an active discussion.',
                    },
                  ],
                  isError: true,
                }
              }
              if (discussionConcludedReason != null) {
                return {
                  content: [
                    {
                      type: 'text' as const,
                      text: `Discussion has already ended (${discussionConcludedReason}).`,
                    },
                  ],
                  isError: true,
                }
              }
              const summary = String(args.summary ?? '')
              const advanced = discussionRepo.advanceRound(
                discussionId,
                summary,
                crypto.randomUUID(),
              )
              if (advanced == null) {
                const discussion = discussionRepo.getById(discussionId)
                const nextRound = currentDiscussionRound + 1
                if (discussion != null && nextRound > discussion.max_rounds) {
                  discussionRepo.conclude(discussionId, { reason: 'max_rounds' })
                  this.getTeamDispatchService().clearDiscussion(discussionId)
                  discussionConcludedReason = 'max_rounds'
                  this.emitAndPersist(
                    ctx.sessionId,
                    ctx.turnId,
                    {
                      id: crypto.randomUUID(),
                      type: 'team_discussion_concluded',
                      sessionId: ctx.sessionId,
                      turnId: ctx.turnId,
                      timestamp: new Date().toISOString(),
                      seq: 0,
                      discussionId,
                      reason: 'max_rounds',
                    },
                    ctx.eventRepo,
                  )
                  return {
                    content: [
                      {
                        type: 'text' as const,
                        text: `Max discussion rounds (${discussion.max_rounds}) reached. Discussion concluded.`,
                      },
                    ],
                    isError: true,
                  }
                }
                return {
                  content: [
                    { type: 'text' as const, text: 'Unable to advance the discussion round.' },
                  ],
                  isError: true,
                }
              }
              currentDiscussionRound = advanced.discussion.round_index
              this.emitAndPersist(
                ctx.sessionId,
                ctx.turnId,
                {
                  id: crypto.randomUUID(),
                  type: 'team_round_advanced',
                  sessionId: ctx.sessionId,
                  turnId: ctx.turnId,
                  timestamp: new Date().toISOString(),
                  seq: 0,
                  discussionId,
                  round: advanced.discussion.round_index,
                  maxRounds: advanced.discussion.max_rounds,
                },
                ctx.eventRepo,
              )
              return {
                content: [
                  {
                    type: 'text' as const,
                    text: `Discussion advanced to round ${advanced.discussion.round_index}/${advanced.discussion.max_rounds}.`,
                  },
                ],
              }
            },
          }
        : null

    const concludeDef: TeamToolDefinition | null =
      discussionId != null && ctx.hostAgent.id === ctx.teamConfig.hostAgentId
        ? {
            name: 'team_conclude',
            description:
              'Conclude the shared team discussion. After this, no more dispatch or peer messages are allowed in the current discussion.',
            schema: {},
            handler: async () => {
              if (discussionRepo == null) {
                return {
                  content: [
                    {
                      type: 'text' as const,
                      text: 'Conclude is unavailable without an active discussion.',
                    },
                  ],
                  isError: true,
                }
              }
              if (discussionConcludedReason != null) {
                return {
                  content: [
                    {
                      type: 'text' as const,
                      text: `Discussion already ended (${discussionConcludedReason}).`,
                    },
                  ],
                }
              }
              discussionRepo.conclude(discussionId, { reason: 'concluded' })
              this.getTeamDispatchService().clearDiscussion(discussionId)
              discussionConcludedReason = 'concluded'
              this.emitAndPersist(
                ctx.sessionId,
                ctx.turnId,
                {
                  id: crypto.randomUUID(),
                  type: 'team_discussion_concluded',
                  sessionId: ctx.sessionId,
                  turnId: ctx.turnId,
                  timestamp: new Date().toISOString(),
                  seq: 0,
                  discussionId,
                  reason: 'concluded',
                },
                ctx.eventRepo,
              )
              return {
                content: [{ type: 'text' as const, text: 'Discussion concluded.' }],
              }
            },
          }
        : null

    // 只读线程查询：凡有真实讨论（discussionId 非空）即注入给 Host 与全体成员，
    // **不**受 enablePeerMessaging / host 身份门控——注入进 prompt 的共享讨论快照是截断
    // 预览，任何参与者都可能需要翻聊天记录看某条被省略的全文或更早的历史。
    const threadReadDef: TeamToolDefinition | null =
      discussionId != null && discussionRepo != null
        ? {
            name: 'team_thread_read',
            description: [
              'Read the shared team discussion thread (the group chat log).',
              'Use this when the injected "[Discussion So Far]" snapshot is not enough: a message was truncated with 〔省略 …〕, you need the full text a teammate posted, or you want to see earlier history/another round that scrolled out of the snapshot.',
              'Two modes:',
              '  • Full one message: pass messageId (copy the id shown in a listing result) to get that single message UNtruncated.',
              '  • Browse the log: omit messageId to page through messages — filter by round and/or fromAgentId, use limit/offset to paginate, order "asc" (oldest first, default) or "desc" (newest first).',
              'This is READ-ONLY; it never notifies anyone. To actually talk to a teammate use agent_message instead.',
            ].join('\n'),
            schema: {
              messageId: z
                .string()
                .optional()
                .describe(
                  'Fetch this single message in full (untruncated). Copy the id from a prior listing result. When set, other filters are ignored.',
                ),
              round: z
                .number()
                .int()
                .min(0)
                .optional()
                .describe('Only messages from this discussion round.'),
              fromAgentId: z
                .string()
                .optional()
                .describe(
                  'Only messages sent by this participant (agent id or unique name; host id also works).',
                ),
              limit: z
                .number()
                .int()
                .min(1)
                .max(50)
                .optional()
                .describe('Max messages to return in browse mode (default 15, max 50).'),
              offset: z
                .number()
                .int()
                .min(0)
                .optional()
                .describe('Skip this many messages (for paging through a long thread).'),
              order: z
                .enum(['asc', 'desc'])
                .optional()
                .describe('asc = oldest first (default), desc = newest first.'),
            },
            handler: async (args: Record<string, unknown>) => {
              // 单条全文模式
              const messageIdRaw = typeof args.messageId === 'string' ? args.messageId.trim() : ''
              if (messageIdRaw.length > 0) {
                const msg = discussionRepo.findMessageById(messageIdRaw)
                if (msg == null || msg.discussion_id !== discussionId) {
                  return {
                    content: [
                      {
                        type: 'text' as const,
                        text: `No message "${messageIdRaw}" in this discussion. Browse the thread (omit messageId) to find valid ids.`,
                      },
                    ],
                    isError: true,
                  }
                }
                return { content: [{ type: 'text' as const, text: formatThreadMessageFull(msg) }] }
              }

              // 浏览模式
              const fromRaw = typeof args.fromAgentId === 'string' ? args.fromAgentId.trim() : ''
              const resolvedFrom =
                fromRaw.length > 0
                  ? (resolveMemberRef(fromRaw)?.id ??
                    (fromRaw === ctx.teamConfig.hostAgentId ? fromRaw : fromRaw))
                  : undefined
              const limit =
                typeof args.limit === 'number'
                  ? Math.min(Math.max(Math.trunc(args.limit), 1), 50)
                  : 15
              const offset =
                typeof args.offset === 'number' ? Math.max(Math.trunc(args.offset), 0) : 0
              const order: 'asc' | 'desc' = args.order === 'desc' ? 'desc' : 'asc'
              const { messages, total } = discussionRepo.queryMessages({
                discussionId,
                limit,
                offset,
                order,
                ...(typeof args.round === 'number' ? { roundIndex: Math.trunc(args.round) } : {}),
                ...(resolvedFrom != null ? { senderAgentId: resolvedFrom } : {}),
              })
              if (messages.length === 0) {
                return {
                  content: [
                    {
                      type: 'text' as const,
                      text: `No messages match (total in thread: ${total}).`,
                    },
                  ],
                }
              }
              const shownEnd = offset + messages.length
              const header = `Showing ${offset + 1}–${shownEnd} of ${total} message(s)${shownEnd < total ? ` — increase offset to ${shownEnd} for more.` : '.'}`
              const body = messages.map((m) => formatThreadMessageBrowse(m)).join('\n\n')
              return { content: [{ type: 'text' as const, text: `${header}\n\n${body}` }] }
            },
          }
        : null

    // 阶段 7 行为保持式抽取：workflow_run 的 Run 建档/按代次续跑、进度事件与
    // 原子节点执行已迁入 WorkflowRunCoordinator；此处只保留上下文装配与宿主
    // 能力接线（事件持久化通道 + approval/tool-invocation/artifact 节点执行器）。
    // M0：coordinator 侧 dispatch 统一标 workflow 来源（治理诊断/降级矩阵用），
    // governance 从会话级治理配置读取（settings 热更新自然跟随，缺省不治理）。
    const workflowGovernance = this.getWorkflowExecutionGovernance()
    const workflowMemoryGovernance = this.getWorkflowMemoryGovernance()
    const workflowDef = new WorkflowRunCoordinator({
      db: this.db,
      ctx,
      runSingleDispatch: (args, parallel) => runSingleDispatch(args, parallel, 'workflow'),
      ...(workflowGovernance != null ? { governance: workflowGovernance } : {}),
      ...(workflowMemoryGovernance != null ? { memoryGovernance: workflowMemoryGovernance } : {}),
      hooks: {
        emitAndPersist: (sessionId, turnId, event, eventRepo) =>
          this.emitAndPersist(sessionId, turnId, event, eventRepo),
        executeApprovalNode: (request) =>
          this.runWorkflowApprovalNode(ctx.sessionId, request, ctx.turnId),
        executeToolInvocationNode: (request, spec, dispatch, invocationContext) =>
          this.runWorkflowToolInvocationNode(request, spec, dispatch, invocationContext),
        finalizeArtifactContent: (request, content) =>
          this.finalizeWorkflowArtifactContent(request, content, ctx.workspaceRootPath),
        // 执行连续性（Phase 3A 剩余）：workflow Run 建档/节点提交/终态/图漂移。
        executionContinuity: this.executionSupervisor.config.enabled
          ? {
              ensureWorkflowRun: (params) => {
                this.executionSupervisor.ensureWorkflowRun(params)
              },
              currentWorkflowGraphDigest: (workflowId) => {
                try {
                  const definition = new WorkflowRepository(this.db).get(workflowId)
                  if (definition == null) return null
                  return digestNormalizedWorkflowGraph(normalizeWorkflowGraph(definition.graph))
                } catch {
                  return null
                }
              },
              noteWorkflowGraphDrift: (workflowRunId, frozen, current) => {
                this.executionSupervisor.noteWorkflowGraphDrift(workflowRunId, frozen, current)
              },
              onWorkflowNodeCommitted: (workflowRunId, nodeId) => {
                this.executionSupervisor.onWorkflowNodeCommitted(workflowRunId, nodeId)
              },
              onWorkflowTerminal: (workflowRunId, status, reason) => {
                this.executionSupervisor.onWorkflowTerminal(workflowRunId, status, reason)
              },
            }
          : null,
      },
    }).buildToolDefinition()

    // 强制接管（session-override 绑定）：与模型调用共用同一条 handler 执行链，在
    // 宿主 turn 起跑前跑到终态；成功则本轮不再暴露 workflow_run（防重复执行），
    // 失败则保留工具回退 agent 自主决策。结果经 holder 回写 startTurn 做收尾注入。
    let effectiveWorkflowDef = workflowDef
    if (ctx.forceWorkflowTakeover != null && workflowDef != null) {
      const outcome = await runForcedWorkflowTakeover({
        tool: workflowDef,
        objective: ctx.forceWorkflowTakeover.objective,
        sessionId: ctx.sessionId,
        turnId: ctx.turnId,
      })
      ctx.forceWorkflowTakeover.holder.outcome = outcome
      if (outcome.kind === 'completed') {
        log.info('forced workflow takeover: completed', {
          sessionId: ctx.sessionId,
          turnId: ctx.turnId,
        })
        effectiveWorkflowDef = null
      } else {
        log.warn('forced workflow takeover: failed, fallback to agent-driven path', {
          sessionId: ctx.sessionId,
          turnId: ctx.turnId,
          stage: outcome.stage,
          ...(outcome.failedNodeId != null ? { failedNodeId: outcome.failedNodeId } : {}),
        })
      }
    }

    const defs: TeamToolDefinition[] = [
      ...(ctx.exposeTeamDispatchTools ? [dispatchDef, dispatchBatchDef] : []),
      ...(ledgerAdapter != null
        ? ledgerAdapter
            .buildToolDefinitions()
            .filter(
              (def) =>
                ctx.ledgerActorAuthority !== 'agent-inferred' ||
                def.name === 'team_ledger_read' ||
                def.name === 'team_ledger_propose',
            )
        : []),
      ...(runtimeAdapters != null ? buildTeamRuntimeToolDefinitions(runtimeAdapters) : []),
      ...(agentMessageDef != null ? [agentMessageDef] : []),
      ...(roundAdvanceDef != null ? [roundAdvanceDef] : []),
      ...(concludeDef != null ? [concludeDef] : []),
      ...(threadReadDef != null ? [threadReadDef] : []),
      ...(effectiveWorkflowDef != null ? [effectiveWorkflowDef] : []),
    ]
    if (defs.length === 0) return null

    // M4 in-process 工具结果治理：团队工具（含 workflow_run）超
    // toolResult.inProcessMaxChars 即 envelope 化（stdio 治理代理显式排除的
    // 空洞）。包装在 defs 层，in-process SDK server 与 HTTP 桥（codex 消费者）
    // 两种形态同时覆盖；未超限结果原样返回。
    const governedDefs = wrapTeamToolDefinitionsWithGovernance(defs, {
      workspaceRootPath: ctx.workspaceRootPath,
      maxChars: this.getInProcessToolResultGovernance().inProcessMaxChars,
    })

    if (isExternalMcpConsumer) {
      // 独立进程消费者使用 HTTP MCP bridge，避免依赖主进程 in-process SDK server。
      const handle = await getTeamMcpHttpBridge().serve(
        governedDefs,
        ctx.signal != null || ctx.codexRuntimeLeaseKey != null
          ? {
              ...(ctx.signal != null ? { signal: ctx.signal } : {}),
              ...(ctx.codexRuntimeLeaseKey != null
                ? { runtimeLeaseKey: ctx.codexRuntimeLeaseKey }
                : {}),
            }
          : undefined,
      )
      // FR-0b 修复（审查 B-1）：登记 handle 以便 turn 结束清理（防 codex Host 每 turn leak 一个 ServedSession）。
      const handleSet = this.teamMcpHandlesByTurn.get(ctx.turnId) ?? new Set<TeamMcpBridgeHandle>()
      handleSet.add(handle)
      this.teamMcpHandlesByTurn.set(ctx.turnId, handleSet)
      const server: SDKMcpServerConfig = {
        type: 'http',
        url: handle.url,
        headers: { Authorization: `Bearer ${handle.token}` },
      }
      if (handle.runtimeResource != null) {
        this.codexRuntimeMcpResources.register(server, handle.runtimeResource)
      }
      this.teamMcpToolNames.set(server, new Set(defs.map((d) => d.name)))
      return server
    }

    // claude 消费者：in-process（现状）
    const factory = await loadSdkMcpFactory()
    if (factory == null) return null
    const tools = governedDefs.map((d) => factory.tool(d.name, d.description, d.schema, d.handler))
    // 注：server 名保留 'spark_team' 以兼容现有代码/测试/文档；它现已是 goal/workflow/team
    // 通用的编排派发通道（agent_dispatch / agent_dispatch_batch / workflow_run），非仅团队模式。
    const server = factory.createSdkMcpServer({
      name: SPARK_TEAM_MCP_SERVER_NAME,
      version: '0.2.0',
      tools,
    }) as SDKMcpServerConfig
    this.teamMcpToolNames.set(server, new Set(defs.map((d) => d.name)))
    return server
  }

  /**
   * approval 原子节点：暂停工作流，经 onQuestion 向用户请求「批准/拒绝 + 修改意见」。
   * - 无问询通道（onQuestion 为空，例如无人值守自动化）时：默认放行并记审计，不阻塞自动化。
   * - 用户拒绝（或问询失败/未明确批准）时：节点失败，停止工作流。
   * - 批准时若附带修改意见：拼到 content 末尾（`[审批修改意见] ...`），随 outputKey 自动流向下游。
   *   零协议改动——复用现有 UserQuestionPrompt 一次问询两个 question（decision + comment）。
   */
  private async runWorkflowApprovalNode(
    sessionId: string,
    request: { title: string; objective: string; config: Record<string, unknown> },
    ctxTurnId?: string,
  ): Promise<import('./workflow-executor.js').WorkflowAtomicNodeExecutionReply> {
    const content = getDefaultWorkflowAtomicContent(request)
    // 无人值守 / 无问询通道时：不阻塞自动化，默认放行并记审计。
    if (this.onQuestion == null) {
      log.info('workflow approval: auto-approved (no question handler)', {
        sessionId,
        node: request.title,
      })
      return { content }
    }
    const decisionQuestion: UserQuestionPrompt = {
      id: 'workflow-approval-decision',
      header: '工作流审批',
      question: `工作流节点「${request.title}」请求继续：\n${content}`,
      type: 'single_choice',
      options: [
        { label: '批准', value: 'approve' },
        { label: '拒绝', value: 'reject' },
      ],
    }
    const commentQuestion: UserQuestionPrompt = {
      id: 'workflow-approval-comment',
      header: '修改意见（可选）',
      question: '附带修改意见，将随审批结果传递给下游节点',
      type: 'text',
      multiline: true,
      placeholder: '可选：附带修改意见，将随审批结果传递给下游节点',
      allowSkip: true,
    }
    try {
      // 等待开始即记审计（实测排查经验：审批节点曾出现 11 分钟等待却无任何决策
      // 日志的悬案，此行保证「问询已发出」这一事实始终可从日志追溯）。
      log.info('workflow approval: waiting for user decision', {
        sessionId,
        node: request.title,
      })
      const answers = await this.onQuestion(sessionId, [decisionQuestion, commentQuestion], {
        ...(ctxTurnId != null ? { turnId: ctxTurnId } : {}),
      })
      if (isWorkflowApprovalCancelledImpl(answers)) {
        log.info('workflow approval: canceled by session interruption', {
          sessionId,
          node: request.title,
        })
        return {
          state: 'canceled',
          content,
          error: {
            code: 'cancelled',
            message: `审批节点「${request.title}」因会话取消或应用退出而中断。`,
          },
        }
      }
      // 决策按既有 onQuestion 答案解析方式判断（参见 claude-sdk-executor 的
      // findRawQuestionAnswer / extractQuestionAnswerText）：answers.answers 可能是
      // 以 question/id/index 定位的对象数组，单条答案的取值候选为 answer/text/optionLabel/optionValue/value。
      const approved = this.isWorkflowApprovalApproved(answers, decisionQuestion, 0)
      if (!approved) {
        log.warn('workflow approval: rejected by user', { sessionId, node: request.title })
        // 拒绝=用户主动终止意图，run 终态标 canceled 而非 failed：
        // failed 会被按代次续跑语义自动重试（下一轮再弹一次审批），canceled 则被
        // 终态守卫（findLatestTerminal）拦住——后续消息只注入运行状态，不再自动跑。
        return {
          state: 'canceled',
          content,
          error: { code: 'denied', message: `用户拒绝了审批节点「${request.title}」。` },
        }
      }
      const comment = this.extractWorkflowApprovalComment(answers, commentQuestion, 1)
      log.info('workflow approval: approved', {
        sessionId,
        node: request.title,
        hasComment: comment.length > 0,
      })
      if (comment.length > 0) {
        return { content: `${content}\n\n[审批修改意见] ${comment}` }
      }
      return { content }
    } catch (err) {
      log.warn('workflow approval: error, treating as rejected', {
        sessionId,
        node: request.title,
        error: err instanceof Error ? err.message : String(err),
      })
      return {
        state: 'failed',
        content,
        error: { code: 'internal', message: '审批节点处理失败。' },
      }
    }
  }

  /**
   * 从 onQuestion 答案里提取审批修改意见（comment 问题的 answer/text/value 字段）。
   * 与 isWorkflowApprovalApproved 相对的「按 question 引用 + 数组下标」定位方式，
   * 取值候选：answer/text/value/optionValue/optionLabel；空串或 skipped/declined 视为无意见。
   */
  private extractWorkflowApprovalComment(
    answers: Record<string, unknown>,
    question: UserQuestionPrompt,
    index: number,
  ): string {
    return extractWorkflowApprovalCommentImpl(answers, question, index)
  }

  /**
   * artifact 节点收尾：配了 config.exportPath（工作区相对路径且不穿越）时，把最终内容写入 host
   * 工作区文件并在返回内容里追加导出提示；未配置或非 artifact 节点则原样透传内容。
   * 写盘失败不让整个节点失败——产物内容本身已经产出，导出只是附带副作用，失败降级为提示。
   */
  private async finalizeWorkflowArtifactContent(
    request: {
      nodeId: string
      kind: import('@spark/protocol').WorkflowNodeKind
      config: Record<string, unknown>
    },
    content: string,
    workspaceRootPath: string,
  ): Promise<import('./workflow-executor.js').WorkflowAtomicNodeExecutionReply> {
    if (request.kind !== 'artifact') return { content }
    const resolved = resolveWorkflowArtifactExportPath(request.config, workspaceRootPath)
    if (!resolved.ok) {
      // 只在「配了但非法」时提示；完全没配 exportPath（reason 为空）时静默透传。
      if (resolved.reason != null) {
        log.warn('workflow artifact: invalid exportPath', {
          node: request.nodeId,
          reason: resolved.reason,
        })
        return { content: `${content}\n\n[artifact 导出跳过：${resolved.reason}]` }
      }
      return { content }
    }
    try {
      const { writeFile, mkdir } = await import('node:fs/promises')
      await mkdir(path.dirname(resolved.absolutePath), { recursive: true })
      await writeFile(resolved.absolutePath, content, 'utf8')
      log.info('workflow artifact: exported', { node: request.nodeId, path: resolved.absolutePath })
      return { content: `${content}\n\n[artifact 已导出到 ${resolved.absolutePath}]` }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      log.warn('workflow artifact: export failed', { node: request.nodeId, error: message })
      return { content: `${content}\n\n[artifact 导出失败：${message}]` }
    }
  }

  /**
   * 工具节点确定性调用（config.toolSource + config.toolName 齐备时）：
   * - mcp 源：经 McpService 原生直调目标服务器上的工具（不经 LLM，参数即配置+插值结果）；
   * - platform 源：直调平台自定义工具 / 工具包工具（两个运行时目录的 invoke，不经 LLM；
   *   名字含 `/` 的按 `packageId/toolName` 查工具包目录，否则按 id 查自定义工具目录）；
   * - builtin 源：派发给已锁定单工具的临时 worker（metadata.toolIds=[toolName]，其余可限制
   *   工具全被禁用），指令携带预渲染参数，LLM 自由度被压到「怎么呈现结果」。
   * 失败（服务器不可用 / 工具报错 / isError / 平台工具不存在）返回 workflow_tool_invoke_failed，
   * 可按 retryCount 重试。
   */
  private async runWorkflowToolInvocationNode(
    request: {
      nodeId: string
      title: string
      objective: string
      inputs: Record<string, unknown>
      config: Record<string, unknown>
    },
    spec: import('./session-workflow-helpers.js').WorkflowToolInvocationSpec,
    runSingleDispatch: (
      args: Record<string, unknown>,
      parallel?: boolean,
    ) => Promise<import('@spark/protocol').TeamA2AReply>,
    invocationContext: {
      sessionId: string
      turnId?: string
      workflowId?: string
    },
  ): Promise<import('./workflow-executor.js').WorkflowAtomicNodeExecutionReply> {
    if (spec.source === 'platform') {
      try {
        const entry = await this.findWorkflowPlatformToolEntry(spec.toolName, invocationContext)
        if (entry == null) {
          return {
            state: 'failed',
            content: `未找到已启用的平台工具 ${spec.toolName}（工具可能已被禁用或卸载，重新启用后可重试）`,
            error: {
              code: 'workflow_tool_invoke_failed',
              message: `平台工具 ${spec.toolName} 不在已启用目录中（自定义工具需已发布并启用；工具包需已安装并启用）`,
            },
          }
        }
        const result = await entry.invoke(spec.args)
        return { content: formatWorkflowPlatformToolResult(result) }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        log.warn('workflow tool: platform invocation failed', {
          node: request.nodeId,
          tool: spec.toolName,
          error: message,
        })
        return {
          state: 'failed',
          content: message,
          error: { code: 'workflow_tool_invoke_failed', message: `平台工具调用失败：${message}` },
        }
      }
    }
    if (spec.source === 'mcp') {
      try {
        // 审计采集点 3（设计 §5.3）：workflow mcp 节点确定性直调不经事件漏斗，单独入账。
        const result = await this.toolAuditRecorder.wrapDirectInvocation(
          {
            sourceKind: 'mcp',
            sourceId: spec.serverId ?? '',
            toolName: spec.toolName,
            ...(spec.serverId != null ? { mcpServerId: spec.serverId } : {}),
          },
          {
            sessionId: invocationContext.sessionId,
            ...(invocationContext.turnId != null ? { turnId: invocationContext.turnId } : {}),
            ...(invocationContext.workflowId != null
              ? { workflowId: invocationContext.workflowId }
              : {}),
            invocationSource: 'workflow',
          },
          spec.args,
          () => this.mcpService.callTool(spec.serverId ?? '', spec.toolName, spec.args),
          // 审查 F2：MCP isError:true 时 callTool 正常 resolve 不 throw——账本
          // 若固定记 ok 会与下方节点失败口径矛盾，按结果分类入账。
          {
            classifyResult: (mcpResult) =>
              mcpResult.isError === true
                ? {
                    status: 'error',
                    errorMessage: `MCP tool ${spec.toolName} failed: ${formatWorkflowMcpToolResult(mcpResult)}`,
                  }
                : null,
          },
        )
        const content = formatWorkflowMcpToolResult(result)
        if (result.isError === true) {
          return {
            state: 'failed',
            content,
            error: {
              code: 'workflow_tool_invoke_failed',
              message: `MCP 工具 ${spec.toolName} 返回错误：${content}`,
            },
          }
        }
        return { content }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        log.warn('workflow tool: mcp invocation failed', {
          node: request.nodeId,
          serverId: spec.serverId,
          tool: spec.toolName,
          error: message,
        })
        return {
          state: 'failed',
          content: message,
          error: { code: 'workflow_tool_invoke_failed', message: `MCP 工具调用失败：${message}` },
        }
      }
    }
    const instruction = buildWorkflowToolInvocationInstruction(request, spec)
    const reply = await runSingleDispatch({
      targetAgentId: workflowAtomicMemberId(request.nodeId),
      instruction,
      inputs: request.inputs,
    })
    if (reply.state !== 'completed') {
      return {
        state: reply.state,
        content: reply.content,
        error: {
          ...(reply.error?.code != null ? { code: reply.error.code } : {}),
          message:
            reply.error?.message ??
            `Workflow tool node ${request.nodeId} (${spec.toolName}) did not complete successfully.`,
        },
      }
    }
    return { content: reply.content }
  }

  /**
   * 在平台工具运行时目录中按标识查找已启用的工具，供工作流 platform 源确定性直调。
   * 标识含 `/` → 按 `packageId/toolName` 查工具包目录；否则按 id 查自定义工具目录
   * （自定义工具 id 是 slug 正则，不含 `/`，两类标识天然无歧义）。
   * 每次调用即时读取目录：工作流节点执行频率低，工具启用/禁用状态变化即时生效更安全。
   */
  private async findWorkflowPlatformToolEntry(
    toolName: string,
    invocationContext: { sessionId: string; turnId?: string; workflowId?: string },
  ): Promise<{ invoke: (input: Record<string, unknown>) => Promise<unknown> } | null> {
    const entries = await this.listUnifiedTools({
      ...invocationContext,
      invocationSource: 'workflow',
    })
    const entry = entries.find(
      (candidate) =>
        candidate.sourceKind !== 'builtin' &&
        (candidate.tool.name === toolName || candidate.qualifiedName === toolName),
    )
    return entry ?? null
  }

  /**
   * 解析 onQuestion 返回的答案，判断审批节点是否被「明确批准」。
   * 防御式：取消/拒绝/跳过，或取不到明确的 approve/批准 取值，一律视为未批准。
   * 复用 claude-sdk-executor 中相同的定位与取值约定。
   *
   * 现在 onQuestion 一次问两个问题（decision + comment），decision 在数组下标 0、comment 在 1。
   * index 显式传入定位（默认 0 兼容历史单问询调用），id/question 引用仍优先匹配。
   */
  private isWorkflowApprovalApproved(
    answers: Record<string, unknown>,
    question: UserQuestionPrompt,
    index = 0,
  ): boolean {
    return isWorkflowApprovalApprovedImpl(answers, question, index)
  }

  /** 在 answers.answers（对象数组或映射）里按 question 引用 + 数组下标定位原始答案条目。 */
  private findWorkflowApprovalAnswer(
    rawAnswers: unknown,
    question: UserQuestionPrompt,
    index = 0,
  ): unknown {
    return findWorkflowApprovalAnswerImpl(rawAnswers, question, index)
  }

  /** 从单条答案里取出可读文本（候选：answer/text/optionLabel/optionValue/value）。 */
  private extractWorkflowApprovalText(raw: unknown): string {
    return extractWorkflowApprovalTextImpl(raw)
  }

  /** 用某个成员 Agent 的配置运行一次 one-shot turn，流式输出 rebrand 为 team_member_message。 */
  private async executeMemberTurn(args: {
    member: AgentItem
    task: TeamA2ATask
    dispatchId: string
    sessionId: string
    turnId: string
    workspaceRootPath: string
    eventRepo: EventRepository
    runtimeSelectionSnapshot: TurnRuntimeSelectionSnapshot
    signal: AbortSignal
    /** member 自身 dispatch 的深度（用于嵌套判定） */
    memberDepth: number
    /** 外层 dispatch deadline，成员同步咨询队友时继续传给 agent_message call。 */
    deadlineAt?: number
    members: AgentItem[]
    teamConfig: TeamModeConfig
    discussionId?: string
    discussionRoundIndex?: number
    ledgerActorAuthority?: import('@spark/storage').RoomLedgerAuthority
    /** 宿主会话的生效权限模式（用于成员继承 bypass/full-access） */
    hostPermissionMode?: SessionPermissionMode
  }): Promise<TeamMemberExecutionResult> {
    const {
      member,
      task,
      dispatchId,
      sessionId,
      turnId,
      workspaceRootPath,
      eventRepo,
      runtimeSelectionSnapshot,
      signal,
      memberDepth,
      deadlineAt,
      members,
      teamConfig,
      discussionId,
      discussionRoundIndex,
      ledgerActorAuthority,
      hostPermissionMode,
    } = args

    if (signal.aborted || this.disposing) return { content: '', partial: true }

    // 团队模式下成员权限固定为自动放行策略（自动接受编辑、不向用户弹审批窗），避免多成员
    // 并发时审批窗互相打断。会话框的权限切换只对 host 生效。
    // FR-0a：成员按 member.agentAdapter 选择执行器——claude 成员走 ClaudeSDKExecutor +
    // claude-auto，codex 成员走 createCodexExecutorForConfig + codex-auto-review（对齐各自
    // 体系“自动放行”档位）。hostIsFullAccess 仅用于向下层嵌套团队透传“宿主已完全放行”标记。
    const hostIsFullAccess =
      hostPermissionMode === 'claude-bypass' || hostPermissionMode === 'codex-full-access'

    // 解析 member 的 provider/apiKey/model；member 未配置 provider 时回落到会话 provider。
    // FR-0a：isLocalCli/apiKey 校验与 providerConfig 字段与 Host 主循环（~1131-1176）对齐，
    // 使 codex（含本地 codex CLI）成员可被 dispatch。
    const sessionRepo = new SessionRepository(this.db)
    const providerRepo = new ProviderProfileRepository(this.db)
    const session = sessionRepo.findByIdOrFail(sessionId)
    let providerProfileId = member.providerProfileId ?? runtimeSelectionSnapshot.providerProfileId
    if (providerProfileId == null)
      throw new Error('Member has no provider profile and session has none')
    const loadProvider = (id: string) => {
      const row = providerRepo.get(id)
      if (row == null) throw new Error(`Member provider profile not found: ${id}`)
      if (row.enabled === 0) throw new Error(`Member provider profile is disabled: ${id}`)
      return row
    }
    const memberRouteMessage = buildMemberUserMessage(task)
    // AutoRouter：成员 provider 指向 router 行时同样分流（与主循环解析对称），
    // 四变量替换为对应强度执行器；成员 adapter 取 member.agentAdapter 回落会话快照。
    let memberAutoRouterTierModels: { haiku: string; sonnet: string; opus: string } | null = null
    // 成员 router 执行器显式推理强度（非空时覆盖成员/宿主继承的 reasoningEffort）。
    let memberAutoRouterReasoningEffort: SparkReasoningEffort | null = null
    let memberRoutedModelId: string | null = null
    let provider: ProviderProfileRow
    let isLocalCli: boolean
    let providerConfig: {
      defaultModel?: string
      model?: string
      modelIds?: string[]
      apiEndpoint?: string
      /** 渠道声明的 apiEndpoint 是完整请求地址：执行链路跳过自动拼裁，原样请求。 */
      apiEndpointFullUrl?: boolean
      /** 'chat' (chat.completions) or 'responses' (OpenAI Responses API; Codex models) */
      codexApiKind?: 'chat' | 'responses'
      /** SDK resume 灰度开关（默认关）：显式 true 时允许第三方 Anthropic 兼容端点续会话。 */
      sdkResumeOptIn?: boolean
      haikuModel?: string
      sonnetModel?: string
      opusModel?: string
    }
    let model: string

    // 旧 Auto Router 魔法 id 已下线：成员引用回退默认渠道，与主循环解析保持一致。
    if (isLegacyAutoRouterProviderId(providerProfileId)) {
      const fallbackRow = resolveLegacyRouterFallbackProviderRow(providerRepo.listAll())
      log.warn('member legacy auto-router provider fell back to default provider', {
        sessionId,
        providerProfileId,
        fallbackProviderId: fallbackRow?.id ?? null,
      })
      if (fallbackRow == null) {
        throw new Error(
          '原 Auto Router 已下线，且当前没有可用的默认渠道；请在渠道管理中选择模型后重试',
        )
      }
      providerProfileId = fallbackRow.id
    }
    {
      provider = loadProvider(providerProfileId)
      // 成员未显式配置渠道而继承宿主会话渠道时，先校验成员引擎×渠道协议：
      // host 与成员引擎不同（如 claude host + codex 成员）时，继承的渠道协议可能
      // 对不上，原先会一路走到 turn 起点硬校验抛错——而团队模式隐藏了会话级模型
      // 选择器，用户无从自救。这里直接回退到按成员引擎可用的文本渠道（默认渠道
      // 优先）；成员显式配置的渠道不匹配仍交给下方硬校验报配置错误，不静默替换。
      const memberEngineKind = member.agentAdapter ?? runtimeSelectionSnapshot.agentAdapter
      if (
        member.providerProfileId == null &&
        provider.provider_type !== AUTO_ROUTER_PROVIDER_TYPE &&
        !isEngineProviderCompatible({
          adapterKind: memberEngineKind,
          providerType: provider.provider_type,
        })
      ) {
        const inheritedProvider = provider
        provider = resolveIncompatibleMemberInheritedProviderRow({
          inheritedProvider,
          rows: providerRepo.listAll(),
          adapterKind: memberEngineKind,
          memberName: member.name,
        })
        log.warn('member inherited provider incompatible with member engine, falling back', {
          sessionId,
          turnId,
          memberId: member.id,
          inheritedProviderId: providerProfileId,
          fallbackProviderId: provider.id,
        })
        providerProfileId = provider.id
      }
      if (provider.provider_type === AUTO_ROUTER_PROVIDER_TYPE) {
        const memberOutcome = await this.routeAutoRouterTurn({
          routerRow: provider,
          sessionId,
          turnId,
          message: memberRouteMessage,
          eventCount: eventRepo.countBySession(sessionId),
          sessionAdapterValue: member.agentAdapter ?? runtimeSelectionSnapshot.agentAdapter,
          sessionChatMode: runtimeSelectionSnapshot.chatMode,
          isTurnCancelled: () => signal.aborted || this.turnRegistry.isTurnCancelled(turnId),
          eventRepo,
        })
        memberAutoRouterTierModels = memberOutcome.tierModels
        memberAutoRouterReasoningEffort = memberOutcome.routing.reasoningEffort ?? null
        // P2：成员分流期间宿主轮次被取消/成员被中止时安静收尾，不把取消报成
        // "没有可用执行模型"（与 executeMemberTurn 开头的 abort 早退语义一致）。
        if (memberOutcome.routing.cancelled || signal.aborted) {
          log.info('member auto-router turn cancelled during dispatch', {
            sessionId,
            turnId,
            memberId: member.id,
            routerId: provider.id,
            routingMs: memberOutcome.routing.latencyMs,
          })
          return { content: '', partial: true }
        }
        if (memberOutcome.routing.resolvedProviderId.length === 0) {
          throw new Error(
            `成员自动路由「${provider.name}」没有可用执行模型：${memberOutcome.routing.reason}`,
          )
        }
        log.info('auto-router member executor swap applied', {
          sessionId,
          turnId,
          memberId: member.id,
          from: { providerId: provider.id, model: '' },
          to: {
            providerId: memberOutcome.routing.resolvedProviderId,
            model: memberOutcome.routing.resolvedModelId,
          },
        })
        providerProfileId = memberOutcome.routing.resolvedProviderId
        provider = loadProvider(providerProfileId)
        memberRoutedModelId = memberOutcome.routing.resolvedModelId
      }
      isLocalCli = isBuiltInLocalCliProvider(provider)
      providerConfig = JSON.parse(provider.config_json) as typeof providerConfig
      const sessionModel = runtimeSelectionSnapshot.modelId?.trim() ?? ''
      const configuredModels = Array.isArray(providerConfig.modelIds)
        ? providerConfig.modelIds.filter((item): item is string => typeof item === 'string')
        : []
      const inheritedModel =
        sessionModel.length > 0 &&
        (configuredModels.length === 0 || configuredModels.includes(sessionModel))
          ? sessionModel
          : ''
      model = (
        isLocalCli
          ? getLocalCliDefaultModel(provider)
          : memberRoutedModelId ||
            member.modelId?.trim() ||
            inheritedModel ||
            providerConfig.defaultModel ||
            providerConfig.model ||
            ''
      ).trim()
      if (!model) throw new Error('Member has no resolvable model')
    }
    const cliProvider = provider
    const activeCliSparkOverride = isLocalCli ? runtimeSelectionSnapshot.cliSparkOverride : null
    let appliedCliSparkOverride: CliSparkOverride | null = null
    let apiKey = ''
    if (activeCliSparkOverride != null) {
      const overrideProvider = loadProvider(activeCliSparkOverride.providerProfileId)
      const overrideConfig = JSON.parse(overrideProvider.config_json) as typeof providerConfig
      const incompatible =
        isBuiltInLocalCliProvider(overrideProvider) ||
        overrideProvider.provider_type === AUTO_ROUTER_PROVIDER_TYPE ||
        !isCliSparkOverrideCompatible(cliProvider, overrideProvider, overrideConfig)
      if (!incompatible) {
        const validModels = getProviderModelIds(overrideProvider.config_json)
        if (!validModels.includes(activeCliSparkOverride.modelId)) {
          throw new Error(
            `Member model ${activeCliSparkOverride.modelId} is not configured for provider ${overrideProvider.id}`,
          )
        }
        if (overrideProvider.keystore_ref == null)
          throw new Error(`Member provider ${overrideProvider.id} has no keystore ref`)
        apiKey = await resolveProviderApiKey(overrideProvider)
        if (apiKey.length === 0)
          throw new Error(`Member provider API key not found for ${overrideProvider.id}`)
        provider = overrideProvider
        providerConfig = overrideConfig
        model = activeCliSparkOverride.modelId
        providerProfileId = overrideProvider.id
        appliedCliSparkOverride = activeCliSparkOverride
      }
    } else if (!isLocalCli) {
      if (provider.keystore_ref == null) throw new Error('Member provider has no keystore ref')
      apiKey = await resolveProviderApiKey(provider)
      if (apiKey.length === 0) throw new Error('Member provider API key not found')
    }
    // 峰谷定时禁用硬校验：member 的 provider/model 至此定值（含 override 分支）。
    assertModelNotScheduledBlocked(provider.config_json, model)
    // 成员 adapter：member 显式配置优先，否则回落会话级（与 Host mention 分支同款取数）。
    const memberAdapter = getAgentAdapterFromSession(
      member.agentAdapter ?? runtimeSelectionSnapshot.agentAdapter,
      runtimeSelectionSnapshot.chatMode,
      provider.provider_type,
      getProviderUseSparkExecutor(provider.config_json),
    )
    // 引擎×协议硬校验（与 Host 主循环同款）：成员引擎与渠道协议不匹配的组合
    // 在派发起点快速失败，替代远端协议错误。
    assertEngineProviderCompatible({
      adapterKind: memberAdapter,
      providerType: provider.provider_type,
      providerName: provider.name,
    })
    // FR-0a：按 adapter 解析执行器档位 + codex sdkConfig 扩展字段（抽纯函数
    // resolveCodexMemberExecutionProfile 便于单测、防 Host/member 漂移）。
    const memberProfile = resolveCodexMemberExecutionProfile({
      memberAdapter,
      isLocalCli,
      cliSparkOverride: appliedCliSparkOverride != null,
      providerType: provider.provider_type,
      providerProfileId,
      providerName: provider.name,
      apiKey,
      codexApiKind: providerConfig.codexApiKind,
      apiEndpoint: providerConfig.apiEndpoint,
      apiEndpointFullUrl: providerConfig.apiEndpointFullUrl,
    })
    const { isCodexMember } = memberProfile
    const effectiveMemberMode = memberProfile.permissionMode
    const effectiveMemberFastMode =
      isCodexMember &&
      getFastModeFromMetadata(session.metadata_json) &&
      supportsOpenAIFastMode({
        isLocalCli,
        isLocalCodexCli: isLocalCodexCliProvider(cliProvider),
        hasCliSparkOverride: appliedCliSparkOverride != null,
        providerType: provider.provider_type,
        ...(providerConfig.codexApiKind != null
          ? { codexApiKind: providerConfig.codexApiKind }
          : {}),
      })
    // Workflow 的只读语义必须由显式能力标记表达，不能从 toolIds 是否非空反推。
    // tool/mcp 节点和普通 Agent 都可能主动配置 toolIds，但它们仍是可执行成员。
    const isReadonlyAtomicMember = member.metadata?.workflowCapability === 'readonly'

    // 团队成员运行在同一会话内，沿用 host 会话/项目级自定义环境变量：注入真实值供其工具引用，
    // 并把脱敏清单追加进成员系统提示词，避免成员泄露敏感信息。
    let memberCustomEnv: Record<string, string> | undefined
    let memberEnvPrompt = ''
    let memberSkillSystemPrompt: string | undefined
    // 成员生效技能配置（nativeSkills 列表过滤同源用，P4；compose 失败时保持
    // undefined → 回落 'all' 与旧行为一致）。
    let memberSkillConfig: RuntimeSkillConfig | undefined
    // 提示词注入过滤（member）：compose 失败时保持空集（不过滤，与旧行为一致）。
    let memberPromptFilterDisabled: ReadonlySet<string> = EMPTY_SOURCE_SET
    let memberPromptFilterDisabledBuiltinNames: ReadonlySet<string> = EMPTY_SOURCE_SET
    let memberRulesPrompt: string | undefined
    try {
      memberRulesPrompt = buildRuntimeRulesPrompt(
        collectManagedRuleContents(new RulesRepository(this.db), member, null),
      )
    } catch (err) {
      log.warn(
        `Member rule injection failed (non-fatal): ${
          err instanceof Error ? err.message : String(err)
        }`,
      )
    }
    try {
      // 三轮联合场景审查修复（Skill + Team）：member 也走 composeRuntimeContext 加载
      // 自己的 skillIds 对应的 skill system prompt，否则 member 看不到自己 agent 配置内
      // 启用的 skills（如 web-search / canvas-studio 等），无法主动调用。
      // 之前只调 getEnvConfig（env），完全忽略 skill 链路。
      // workspaceIds 读取容错（审查修复）：旧库 / 精简仓储无该 helper 时按无
      // project scope 处理——此前该调用抛错会让整个成员 env + skill 注入链路
      // 被外层 catch 吞掉（成员技能面/提示词/签名全丢），与下方同款容错对齐。
      let memberWorkspaceIds: Array<string | null> = []
      try {
        memberWorkspaceIds = sessionRepo.getWorkspaceIdsFromRow(session)
      } catch {
        // 旧库/精简测试仓储无该 helper 时按无 project scope 处理。
      }
      const memberRuntimeContext = new RuntimeCompositionService(
        new SkillRepository(this.db),
        new SettingsRepository(this.db),
      ).composeRuntimeContext(
        {
          ...(memberWorkspaceIds[0] != null ? { workspaceId: memberWorkspaceIds[0] } : {}),
          sessionId,
          agentId: member.id,
        },
        undefined,
        {
          agentSkillIds: member.skillIds,
          agentDisabledSkillIds: member.disabledSkillIds,
        },
      )
      if (memberRuntimeContext.customEnv != null) {
        memberCustomEnv = memberRuntimeContext.customEnv
      }
      memberSkillConfig = memberRuntimeContext.skillConfig
      // 提示词注入过滤（member 路径）：member 的 composeRuntimeContext 已传宿主
      // sessionId → 纯提示词段（技能目录/env 等）自动继承宿主过滤；MCP 组在此
      // 显式取同一集合约束成员挂载——成员在宿主会话内执行，「本会话不用浏览器」
      // 应同样约束成员，语义自洽。
      memberPromptFilterDisabled =
        memberRuntimeContext.promptFilter?.effectiveDisabled ?? EMPTY_SOURCE_SET
      memberPromptFilterDisabledBuiltinNames = extractDisabledBuiltinNames(
        memberPromptFilterDisabled,
      )
      // P5：member 生效面并集注册（与 host 的面可能不同，并集防误杀并行成员的
      // 合法加载；host turn 的 reset 注册先于 member 派发发生）。独立保护，
      // 注册失败不牵连技能提示词注入。
      try {
        this.getPlatformBridge().registerSessionSkillFace(
          sessionId,
          memberRuntimeContext.skillConfig.effectiveSkillIds,
        )
      } catch {
        // bridge 未启动等场景：回落现状
      }
      if (memberRuntimeContext.envSystemPrompt != null) {
        memberEnvPrompt = memberRuntimeContext.envSystemPrompt
      }
      if (
        memberRuntimeContext.skillSystemPrompt != null &&
        memberRuntimeContext.skillSystemPrompt.trim().length > 0
      ) {
        memberSkillSystemPrompt = memberRuntimeContext.skillSystemPrompt
      }
    } catch (err) {
      log.warn(
        `Member env + skill injection failed (non-fatal): ${
          err instanceof Error ? err.message : String(err)
        }`,
      )
    }
    // Member turn 注入 memory block（按 member.id scope），并在下方挂载与 Host 同源的
    // spark_memory MCP。提示词与真实工具能力必须一致，不能宣称存在 search/recall 却不提供。
    let memberWorkspaceId: string | undefined
    try {
      memberWorkspaceId = sessionRepo.getWorkspaceIdsFromRow(session)[0]
    } catch {
      // 旧库/精简测试仓储无该 helper 时按无 project scope 处理。
    }
    let memberMemoryBlock: string | undefined
    // inject:memory 被宿主会话过滤时成员同样跳过记忆注入（与宿主同口径）。
    if (!isPromptSourceDisabled(memberPromptFilterDisabled, 'inject:memory')) {
      try {
        memberMemoryBlock = await this.loadMemoryBlockForTurn(
          sessionId,
          workspaceRootPath,
          memberWorkspaceId,
          member,
        )
      } catch (err) {
        log.warn(
          `Member memory injection failed (non-fatal): ${err instanceof Error ? err.message : String(err)}`,
        )
      }
    }
    const hostAgentForPrompt = new AgentRepository(this.db).get(teamConfig.hostAgentId) ?? member
    const memberCanUseNestedTeamTools = teamConfig.allowNesting && memberDepth < teamConfig.maxDepth
    // peer messaging（agent_message）与嵌套派发（agent_dispatch）是两个独立能力：
    // 前者只看 enablePeerMessaging + 真实讨论存在，不要求 allowNesting/maxDepth——
    // 否则默认配置（allowNesting=false, maxDepth=1）下成员永远拿不到 agent_message，
    // 表现为「成员知道讨论上下文却只能把话带回 Host 转发」的假 A2A。
    const memberCanPeerMessage = discussionId != null && teamConfig.enablePeerMessaging === true
    // 信息与能力分离（2026-07-04）：花名册 + 讨论线程（信息）只要是真实团队讨论
    // （discussionId 非空；workflow 合成 teamConfig 无 discussion，天然排除）就注入——
    // peer messaging 关着时成员也必须知道团队里有谁；agent_message 工具（能力）按开关。
    const memberTeamPrompt =
      discussionId != null
        ? buildTeamRosterPrompt(hostAgentForPrompt, members, teamConfig, {
            perspective: 'member',
            viewingMember: member,
            enablePeerMessaging: memberCanPeerMessage,
          })
        : undefined
    // P1-2（缓存命中）：讨论线程快照与 ledger 摘要随讨论增长逐轮变化，原先拼进 member
    // system prompt，会让 canContinueDiscussionSession 续上的 SDK session 前缀每轮整体
    // 作废（continuity key 的设计意图被自身抵消）。现改为 per-dispatch 载荷——追加到发
    // 给执行器的 user message 尾部，内容逐字保留仅位置后移：member system 收敛为
    // (member, teamConfig, roster) 级稳定（member 记忆块已后置到段尾，记忆更新只影响
    // 尾部）。刻意不并入 memberRouteMessage：memory 抽取
    // （见 maybeWriteMemoryFromTurn）只看任务本身，不看讨论上下文。
    const memberThreadContext =
      discussionId != null
        ? buildMemberDispatchThreadContext(
            this.getTeamDiscussionRepository().renderThreadForPrompt(
              discussionId,
              teamConfig.threadContextTokenBudget,
              member.id,
            ),
            new TeamLedgerRuntimeAdapter(this.db, {
              sessionId,
              discussionId,
              actorId: member.id,
              actorAuthority: 'agent-inferred',
              ...(teamConfig.threadContextTokenBudget != null
                ? { maxChars: Math.min(6000, teamConfig.threadContextTokenBudget * 4) }
                : {}),
            }).renderActiveSummary(),
          )
        : undefined
    const userMessage =
      memberThreadContext != null
        ? `${memberRouteMessage}\n\n${memberThreadContext}`
        : memberRouteMessage
    const canContinueDiscussionSession =
      discussionId != null &&
      !isCodexMember &&
      this.resumeGate.isSafe({
        ...(providerConfig.sdkResumeOptIn === true ? { providerOptIn: true } : {}),
        providerType: provider.provider_type,
        model,
        agentAdapter: memberAdapter,
        ...(providerConfig.apiEndpoint != null ? { apiEndpoint: providerConfig.apiEndpoint } : {}),
      })
    const stableMemberSessionId =
      discussionId != null
        ? this.resumeGate.makeRuntimeSessionId(
            sessionId,
            appliedCliSparkOverride != null
              ? `${cliProvider.id}::${providerProfileId}`
              : providerProfileId,
            model,
            memberAdapter,
            scopeRuntimeSessionIdentity(
              buildMemberContinuityKey(buildTeamContinuityScope(discussionId), member.id),
              readCodexNativeThreadGeneration(session.metadata_json),
            ),
          )
        : null
    const memberSdkSessionId =
      canContinueDiscussionSession && stableMemberSessionId != null
        ? stableMemberSessionId
        : crypto.randomUUID()
    const usePersistentMemberCodexAppServer =
      stableMemberSessionId != null &&
      shouldUsePersistentCodexAppServer({
        enabled: isPersistentCodexRuntimeEnabled(),
        adapterKind: resolveEngineKind(memberAdapter),
        useLocalConfig: isLocalCli,
        ...(providerConfig.codexApiKind != null
          ? { codexApiKind: providerConfig.codexApiKind }
          : {}),
        hasImageAttachments: false,
      })
    const memberCodexRuntimeLeaseKey =
      usePersistentMemberCodexAppServer && stableMemberSessionId != null
        ? `member:${sessionId}:${stableMemberSessionId}`
        : null
    // 显式 readonly 原子节点从空能力集开始，避免在判断前加载用户自定义（可能写入型）MCP。
    // 普通 Team/Workflow tool/mcp 成员则与 Host 一致加载已启用的应用 MCP。
    // 节点/工作流显式配置（workflowMcpSelectionConfigured，含「显式空集」语义）原样
    // 优先；未配置时回落 agent 自身 mcpServerIds 的统一「空=全量、部分=白名单」语义
    // （R3 与主会话对齐，agent-mcp-policy.ts）。可选档重型内置按同一选择门控。
    const memberMcpSelection = splitAgentMcpSelection(member.mcpServerIds)
    const workflowMcpSelection =
      member.metadata?.workflowMcpSelectionConfigured === true
        ? new Set(member.mcpServerIds)
        : memberMcpSelection.userServerIds
    let memberMcpServers = isReadonlyAtomicMember
      ? {}
      : await this.getMcpTooling().buildMcpServersForSDK(workflowMcpSelection)
    try {
      if (!isReadonlyAtomicMember) {
        const memberEngineKind = resolveEngineKind(memberAdapter)
        const memberWebSearchServer = shouldMountBuiltinMcp(
          'spark_search',
          memberEngineKind,
          memberMcpSelection,
          memberPromptFilterDisabledBuiltinNames,
        )
          ? await this.getMcpTooling().resolveWebSearchMcpServer(workspaceRootPath)
          : null
        if (memberWebSearchServer != null) memberMcpServers.spark_search = memberWebSearchServer
        const memberMediaContext = shouldMountBuiltinMcp(
          'spark_media',
          memberEngineKind,
          memberMcpSelection,
          memberPromptFilterDisabledBuiltinNames,
        )
          ? await this.getMcpTooling().resolveMediaGenerationContext(workspaceRootPath)
          : null
        const memberImageContext =
          memberMediaContext == null &&
          shouldMountBuiltinMcp(
            'spark_image',
            memberEngineKind,
            memberMcpSelection,
            memberPromptFilterDisabledBuiltinNames,
          )
            ? await this.getMcpTooling().resolveImageGenerationContext(workspaceRootPath)
            : null
        // M-1 回落（成员路径同款）：claude-sdk 成员摘除 spark_platform 的前提是
        // 原生技能兜底可用；插件目录解析失败时强制保留，维持 skills_load 通道。
        const memberPlatformServer =
          shouldMountBuiltinMcp(
            'spark_platform',
            memberEngineKind,
            memberMcpSelection,
            memberPromptFilterDisabledBuiltinNames,
          ) ||
          (memberEngineKind === 'claude-sdk' && this.resolveNativeSkillPlugins() == null)
            ? await this.getMcpTooling().resolvePlatformManagementMcpServer(sessionId)
            : null
        const memberPresentFilesServer = resolvePresentFilesMcpServer(workspaceRootPath)
        if (memberMediaContext != null) {
          memberMcpServers.spark_media = memberMediaContext.mcpServer
        }
        if (memberImageContext != null) {
          memberMcpServers.spark_image = memberImageContext.mcpServer
        }
        if (memberPlatformServer != null) {
          memberMcpServers.spark_platform = memberPlatformServer
        }
        if (memberPresentFilesServer != null) {
          memberMcpServers.spark_files = memberPresentFilesServer
        }
        // 浏览器自动化：仅当 desktop 注入了 browserAutomationMcpProvider
        if (this.browserAutomationMcpProvider != null) {
          const memberBrowserServer = shouldMountBuiltinMcp(
            'spark_browser',
            memberEngineKind,
            memberMcpSelection,
            memberPromptFilterDisabledBuiltinNames,
          )
            ? await this.browserAutomationMcpProvider(sessionId, workspaceRootPath)
            : null
          if (memberBrowserServer != null) memberMcpServers.spark_browser = memberBrowserServer
        }
      }
      // spark_debug 对所有 member（含 readonly atomic）保持挂载——debug session 内
      // readonly atomic 也可能需要查询调试状态（如 spark_debug.get_hypotheses）。
      const memberDebugModeEnabled = getDebugModeFromMetadata(session.metadata_json)
      if (memberDebugModeEnabled) {
        const memberDebugServer = await this.getMcpTooling().resolveDebugMcpServer(
          sessionId,
          workspaceRootPath,
        )
        if (memberDebugServer != null) memberMcpServers.spark_debug = memberDebugServer
      }
    } catch (err) {
      log.warn(
        `Member conditional MCP load failed (non-fatal): ${
          err instanceof Error ? err.message : String(err)
        }`,
      )
    }

    // Memory 是只读检索能力。Claude SDK 使用进程内 MCP；Codex/CLI 使用 stdio bridge。
    if (isCodexMember) {
      const memoryServer = await this.getMcpTooling().resolveSparkMemoryMcpServer(
        sessionId,
        workspaceRootPath,
        member.id,
      )
      if (memoryServer != null) memberMcpServers.spark_memory = memoryServer
    } else {
      await this.attachSparkMemoryMcpServer(
        sessionId,
        {
          workspaceRootPath,
          ...(memberWorkspaceId != null ? { primaryWorkspaceId: memberWorkspaceId } : {}),
          agentId: member.id,
        },
        memberMcpServers,
      )
    }
    // 普通成员可以进入 worktree 开发；只读 workflow 原子节点不能获得会改变
    // 会话/worktree 状态的 spark_session MCP，否则 Plan/Review 的只读语义会失效。
    if (shouldAttachWorkflowSessionMcp(member) && isCodexMember) {
      try {
        const memberSessionServer = await this.resolveSparkSessionMcpServer(sessionId)
        if (memberSessionServer != null) memberMcpServers.spark_session = memberSessionServer
      } catch (err) {
        log.warn(
          `member spark_session MCP setup failed (non-fatal): ${
            err instanceof Error ? err.message : String(err)
          }`,
        )
      }
    } else if (shouldAttachWorkflowSessionMcp(member)) {
      await this.attachSparkSessionMcpServer(sessionId, memberMcpServers)
    }
    // 成员的 spark_team 工具面，三个独立触发条件（满足其一即注入 server）：
    //  - 嵌套派发（agent_dispatch/agent_dispatch_batch）：allowNesting && memberDepth < maxDepth；
    //  - 对等消息（agent_message）：enablePeerMessaging && 真实讨论存在（memberCanPeerMessage）；
    //  - 只读线程查询（team_thread_read）：只要是真实讨论（discussionId != null）——注入的讨论
    //    快照是截断预览，成员即便在 peer messaging 关着时也可能要翻聊天记录读被省略的全文。
    // exposeTeamDispatchTools 只跟嵌套条件走——peer/thread 开而嵌套关时，成员只拿到
    // agent_message / team_thread_read（createTeamMcpServer 按 defs 动态组装），不会越权获得 dispatch 能力。
    const memberCanReadThread = discussionId != null
    let memberTeamServer: SDKMcpServerConfig | undefined
    if (memberCanUseNestedTeamTools || memberCanPeerMessage || memberCanReadThread) {
      memberTeamServer =
        (await this.createTeamMcpServer({
          sessionId,
          turnId,
          hostAgent: member,
          members,
          teamConfig,
          workspaceRootPath,
          eventRepo,
          runtimeSelectionSnapshot,
          currentDepth: memberDepth,
          ...(deadlineAt != null ? { deadlineAt } : {}),
          consumerAdapter: memberAdapter,
          signal,
          codexConsumerIsOpenAi: isOpenAiOnlyCodexConsumer({
            isCodex: isCodexMember,
            isLocalCli,
            providerType: provider.provider_type,
            codexApiKind: providerConfig.codexApiKind,
          }),
          exposeTeamDispatchTools: memberCanUseNestedTeamTools,
          ...(discussionId != null
            ? {
                discussionId,
                discussionRoundIndex,
              }
            : {}),
          ...(hostIsFullAccess && hostPermissionMode != null ? { hostPermissionMode } : {}),
          ...(ledgerActorAuthority != null ? { ledgerActorAuthority } : {}),
          ...(memberCodexRuntimeLeaseKey != null
            ? { codexRuntimeLeaseKey: memberCodexRuntimeLeaseKey }
            : {}),
        })) ?? undefined
      if (memberTeamServer != null) memberMcpServers.spark_team = memberTeamServer
    }

    memberMcpServers = governMcpServers(memberMcpServers, {
      workspaceRootPath,
      nodeExecutable: tryResolveMcpNodeRuntimeExecutable(),
      proxyServerPath: resolveToolResultProxyMcpServerPath(),
      readerServer: resolveToolResultReaderMcpServer(workspaceRootPath),
    })

    const memberSystemPrompt =
      joinPromptSections(
        APPLICATION_FOUNDATION_SYSTEM_PROMPT,
        buildManagedAgentSystemPrompt(member, null),
        memberRulesPrompt,
        memberTeamPrompt,
        memberEnvPrompt || undefined,
        memberMcpServers.spark_files != null ? PRESENT_FILES_SYSTEM_PROMPT : undefined,
        memberMcpServers.spark_tool_results != null ? TOOL_RESULT_SYSTEM_PROMPT : undefined,
        memberMcpServers.spark_platform != null ? PLATFORM_MANAGEMENT_SYSTEM_PROMPT : undefined,
        // 成员路径同步渐进式披露：session-schedule 手册不再常驻，改为目录条目
        //（成员挂了 spark_platform 即有 capability_load 加载手段，与 host 同构）。
        memberMcpServers.spark_platform != null
          ? buildCapabilityCatalogPrompt(['session-schedule'])
          : undefined,
        memberMcpServers.spark_platform != null ? SESSION_HISTORY_SYSTEM_PROMPT : undefined,
        memberMcpServers.spark_debug != null ? DEBUG_MODE_SYSTEM_PROMPT : undefined,
        // 记忆三段后置到段尾（与 host 路径同构，内容不变仅段序）：member 记忆在
        // dispatch 完成后可能被抽取更新，放中段会让 member system 从中部开始前缀
        // 作废、抵消续会话收益；后置后记忆变化只影响尾部。
        memberMemoryBlock,
        !isPromptSourceDisabled(memberPromptFilterDisabled, 'inject:memory') &&
          memberMcpServers.spark_memory != null
          ? MEMORY_BEHAVIOR_SYSTEM_PROMPT
          : undefined,
        !isPromptSourceDisabled(memberPromptFilterDisabled, 'inject:memory') &&
          memberMcpServers.spark_memory != null
          ? MEMORY_PROVENANCE_SYSTEM_PROMPT
          : undefined,
      ) ?? ''

    const sdkConfig: SDKExecutorConfig = {
      apiKey,
      model,
      workspaceRootPath,
      permissionMode: effectiveMemberMode,
      ...(providerConfig.apiEndpoint != null ? { apiEndpoint: providerConfig.apiEndpoint } : {}),
      ...(providerConfig.apiEndpointFullUrl === true ? { apiEndpointFullUrl: true } : {}),
      // FR-0a：codex 扩展字段（useLocalConfig/codexApiKind/codexCliProvider）来自 memberProfile.extras。
      ...memberProfile.extras,
      ...(providerConfig.haikuModel != null ? { haikuModel: providerConfig.haikuModel } : {}),
      ...(providerConfig.sonnetModel != null ? { sonnetModel: providerConfig.sonnetModel } : {}),
      ...(providerConfig.opusModel != null ? { opusModel: providerConfig.opusModel } : {}),
      // AutoRouter 子代理档位映射优先于渠道自带档位（与主循环同规则）。
      ...(memberAutoRouterTierModels != null
        ? {
            haikuModel: memberAutoRouterTierModels.haiku,
            sonnetModel: memberAutoRouterTierModels.sonnet,
            opusModel: memberAutoRouterTierModels.opus,
          }
        : {}),
      ...(memberSystemPrompt.trim().length > 0 ? { systemPrompt: memberSystemPrompt } : {}),
      ...(!isReadonlyAtomicMember && memberSkillSystemPrompt != null
        ? { skillSystemPrompt: memberSkillSystemPrompt }
        : {}),
      ...(memberCustomEnv != null ? { customEnv: memberCustomEnv } : {}),
      promptFilterMcpSignature: promptFilterMcpSignature(memberPromptFilterDisabled),
      projectSettingsEnabled: !isPromptSourceDisabled(
        memberPromptFilterDisabled,
        'inject:projectContext',
      ),
      ...(Object.keys(memberMcpServers).length > 0 ? { mcpServers: memberMcpServers } : {}),
      ...(memberCodexRuntimeLeaseKey != null
        ? this.codexRuntimeMcpResources.buildConfig([memberTeamServer])
        : {}),
      ...(!isCodexMember && !isReadonlyAtomicMember
        ? (() => {
            // Claude 原生渐进式披露（成员路径，P4）：白名单模式下传生效技能名单，
            // 与 host 路径同源收敛（native-skill-filter.ts）；compose 失败未拿到
            // skillConfig 时回落 'all' 保持旧行为。
            const plugins = this.resolveNativeSkillPlugins()
            return plugins != null
              ? {
                  skillPlugins: plugins,
                  nativeSkills:
                    memberSkillConfig != null
                      ? buildNativeSkillsFilter(memberSkillConfig)
                      : ('all' as const),
                }
              : {}
          })()
        : {}),
      // 三轮联合场景审查修复（Reasoning + Member）：member 继承 agent 配置的
      // reasoningEffort，否则 member 用 SDK 默认（standard），违背用户在 agent 上
      // 配置 max/high 的意图。createWorkflowSubagentMember 已让 atomic member
      // 继承 hostAgent.reasoningEffort，真实 team member 自己有 reasoningEffort 字段。
      // 成员经 router 分流时，执行器显式推理强度最具体，优先于成员/宿主继承值。
      ...(memberAutoRouterReasoningEffort != null
        ? { reasoningEffort: memberAutoRouterReasoningEffort }
        : member.reasoningEffort != null
          ? { reasoningEffort: normalizeReasoningEffort(member.reasoningEffort) }
          : {}),
      fastMode: effectiveMemberFastMode,
      ...(normalizeReasoningBudgetTokens(member.metadata.reasoningBudgetTokens) != null
        ? {
            reasoningBudgetTokens: normalizeReasoningBudgetTokens(
              member.metadata.reasoningBudgetTokens,
            ),
          }
        : {}),
      // SDK 0.3.280+ verbatimPrompts：metadata 显式 true 才透传，默认不传保持现状。
      ...(member.metadata.verbatimPrompts === true ? { verbatimPrompts: true } : {}),
      // 三轮功能逻辑审查修复（产品逻辑维度）：member dispatch 必须有 iteration limit。
      // SDK 默认 maxTurns=200，单个 member dispatch 跑 200 turn 会消耗巨量 token，
      // 且 dispatch timeout 限制总时间但不限制 iterations。设 maxTurnCount=30 让单个
      // member 任务最多 30 turn，足够完成多数子任务，避免 member 失控。
      // 节点级覆盖：node config.maxTurnCount 优先（如 review/input 节点可能需要更少）。
      maxTurnCount:
        typeof member.metadata?.maxTurnCount === 'number' &&
        Number.isFinite(member.metadata.maxTurnCount) &&
        member.metadata.maxTurnCount > 0
          ? Math.min(50, Math.floor(member.metadata.maxTurnCount))
          : 30,
      // A-03 细致审查修复：member allowedTools 必须包含所有已加载 MCP 的工具，否则
      // SDK 视为非免审批 → member 在 unattended dispatch 时卡在 approval 等待。
      // 镜像 Host 路径（line 3253-3295）按 mcpServers 实际加载的工具构建 allowedTools。
      allowedTools: mergeUniqueStrings(
        this.buildMemberAllowedTools(memberMcpServers, memberTeamServer),
        memberMcpServers.spark_tool_results != null ? TOOL_RESULT_TOOL_NAMES : [],
      ),
      // 始终禁用 Task；节点配了 toolIds（工作流「工具」选择器）时额外收窄到白名单——
      // 用 disallowedTools = 全量可限制工具 - toolIds，而不是直接把 toolIds 当 allowedTools，
      // 因为 allowedTools 在 SDK 里只是"免审批"名单，不是"仅允许"名单，压根挡不住其它工具。
      // SendMessage 是 Claude Agent SDK 原生子代理（Task 体系）的通信工具，与 spark_team
      // 的团队编排是两套系统——成员的 Task 已禁用，SendMessage 在成员上下文里零合法目标，
      // 只会诱导模型拿队友名字去调然后报 "No agent named X is currently addressable"，
      // 抢走本该走 mcp__spark_team__agent_message 的 A2A 流量，故一并禁用（真实线上误用案例 2026-07-04）。
      disallowedTools: mergeUniqueStrings(
        ['Task', 'SendMessage'],
        memberDisallowedToolsFromConfig(member),
      ),
      enableCheckpoints: false,
      sdkSessionId: memberSdkSessionId,
      // 成员续会话工具面保护（审查 D-3，与 host 的 shouldRebuildSdkSession 同构）：
      // 成员 MCP 选择 / 生效技能面 / 全局 MCP 版本任一变化时强制重建，防止讨论
      // 连续性复用 stable id 续上陈旧工具面（提示词按新面拼装、SDK 冻结旧面）。
      continueSession:
        canContinueDiscussionSession &&
        !this.shouldRebuildSdkSession(
          `member:${memberSdkSessionId}`,
          agentMcpSelectionSignature(member.mcpServerIds),
          memberSkillConfig != null ? buildSkillFaceSignature(memberSkillConfig) : '',
          'continue',
          promptFilterMcpSignature(memberPromptFilterDisabled),
        ),
      ...(memberCodexRuntimeLeaseKey != null && stableMemberSessionId != null
        ? buildPersistentCodexAppServerConfig({
            runtimeLeaseKey: memberCodexRuntimeLeaseKey,
            bindingKey: scopeCodexNativeThreadBindingKey(
              stableMemberSessionId,
              readCodexNativeThreadGeneration(session.metadata_json),
            ),
            metadataJson: session.metadata_json,
            onBinding: (binding) => {
              const patch = createCodexNativeThreadMetadataPatch(
                sessionRepo.getMetadata(sessionId),
                binding,
              )
              sessionRepo.patchMetadata(sessionId, patch)
            },
          })
        : isCodexMember
          ? { codexRuntimeLeaseKey: `member:${sessionId}:${dispatchId}` }
          : {}),
      ...(this.onHookTrigger != null ? { applicationHookCallback: this.onHookTrigger } : {}),
      ...(this.onApproval != null
        ? {
            approvalCallback: async (
              sid: string,
              toolName: string,
              toolInput: Record<string, unknown>,
              context: SDKPermissionRequestContext,
            ) => {
              this.emitAgentStatusEvent(sid, turnId, eventRepo, 'waiting_permission')
              // 执行连续性（Phase 3A）：权限请求先落 execution_waits 再推 UI。
              const continuityWaitId = this.executionSupervisor.recordWaitOpened(
                turnId,
                'permission',
                { toolName, requestId: context.requestId ?? null },
                `permission:${toolName}`,
              )
              try {
                const decision = await this.onApproval!(sid, toolName, toolInput, {
                  ...context,
                  turnId,
                })
                if (continuityWaitId != null) {
                  const denied =
                    decision === false ||
                    (decision != null &&
                      typeof decision === 'object' &&
                      (('behavior' in decision && decision.behavior === 'deny') ||
                        ('allowed' in decision && decision.allowed === false)))
                  this.executionSupervisor.recordWaitAnswered(
                    continuityWaitId,
                    denied ? 'denied' : 'answered',
                    { toolName, decision: decision as unknown },
                  )
                }
                return decision
              } finally {
                this.emitAgentStatusEvent(sid, turnId, eventRepo, 'thinking')
              }
            },
          }
        : {}),
      ...(this.onQuestion != null
        ? {
            questionCallback: async (
              sid: string,
              questions: UserQuestionPrompt[],
              context: SDKQuestionRequestContext,
            ) => {
              const releaseQuestionGate = this.pendingUserQuestionGate.enter(sid)
              this.emitAgentStatusEvent(sid, turnId, eventRepo, 'waiting_user')
              // Hook V2：提问进入等待即发射（questionId 为稳定源；缺省时桥内生成）。
              this.hookLifecycleBridge?.questionRequested(sid, turnId, {
                ...(context.questionId != null ? { questionId: context.questionId } : {}),
                ...(context.requestId != null ? { requestId: context.requestId } : {}),
                questions: questions.map((question) => ({
                  title: question.header,
                  description: question.question,
                })),
              })
              // 执行连续性（Phase 3A）：提问先落 execution_waits 再推 UI（方案 §6.5）。
              const continuityWaitId = this.executionSupervisor.recordWaitOpened(
                turnId,
                'question',
                {
                  questionId: context.questionId ?? null,
                  requestId: context.requestId ?? null,
                  questions,
                },
              )
              try {
                const answers = await this.onQuestion!(sid, questions, { ...context, turnId })
                if (continuityWaitId != null) {
                  this.executionSupervisor.recordWaitAnswered(continuityWaitId, 'answered', {
                    questionId: context.questionId ?? null,
                    answers: answers as unknown,
                  })
                }
                return answers
              } finally {
                releaseQuestionGate()
                this.emitAgentStatusEvent(sid, turnId, eventRepo, 'thinking')
                if (!this.pendingUserQuestionGate.isBlocked(sid)) {
                  setTimeout(() => this.startNextQueuedTurn(sid), 0)
                }
              }
            },
          }
        : {}),
    }

    // FR-0a：按成员 adapter 经引擎注册表解析执行器（P1-W1-D5；codex 载具三选一
    // 收敛在 codex descriptor 内）。四执行器 onEvent/cancel/executeTurn 签名一致，监听复用。
    const executor = this.engineRegistry.resolveExecutor(memberAdapter, sdkConfig)
    // 成员轮审计归因：成员不挂 spark_plugins（无目录工具），账本行来自事件漏斗，
    // 引擎按成员 adapter 归一（claude-sdk → 'claude'）。
    const memberEngineKind = resolveEngineKind(memberAdapter)
    this.toolAuditRecorder.noteTurnRuntime(
      sessionId,
      turnId,
      memberEngineKind === 'claude-sdk' ? 'claude' : memberEngineKind,
      workspaceRootPath,
    )

    // 显示点 4：AutoRouter 一次性强度 worker 的展示信息（普通成员为 null）。
    // worker 是每轮临时合成、不入 Agent 表，渲染端无法反查其模型，必须随事件下发。
    const memberAutoRouterInfo = buildAutoRouterMemberDisplayInfo(member)

    // 按 segment 收集 member 多段正文（被工具调用分隔的每段文本）。
    // 给 Host 的最终 content 拼接所有段，避免最后一段 result 覆盖前面段。
    const segments: Array<{ id: string | undefined; text: string }> = []
    let finalResultText = ''
    let deltaText = ''
    let inputTokens: number | undefined
    let outputTokens: number | undefined
    let memberError: string | undefined
    const memberObservedFileChangeKeys = this.getTurnFileChangeKeys(sessionId, turnId)
    const makeBase = () => ({
      id: crypto.randomUUID(),
      sessionId,
      turnId,
      timestamp: new Date().toISOString(),
      seq: 0,
    })
    executor.onEvent((event) => {
      if (event.type === 'file_change') {
        const key = workspaceRelativeChangeKey(workspaceRootPath, event.path)
        if (key != null) memberObservedFileChangeKeys.add(key)
      }
      if (event.type === 'assistant_message') {
        this.emitAndPersist(
          sessionId,
          turnId,
          {
            ...makeBase(),
            type: 'team_member_message',
            dispatchId,
            memberAgentId: member.id,
            mode: event.mode,
            content: event.content,
            isFinal: event.isFinal,
            // 透传 segmentId：让 UI/历史按段聚合 member 的多段正文（与 Host 一致）
            ...(event.segmentId != null ? { segmentId: event.segmentId } : {}),
            // 显示点 4：子任务气泡头部展示「强度色点 · 模型名 · 摘要」
            ...(memberAutoRouterInfo != null ? { autoRouter: memberAutoRouterInfo } : {}),
          },
          eventRepo,
        )
        if (event.mode === 'complete') {
          if (event.isFinal) {
            finalResultText = event.content
          } else if (event.content.length > 0) {
            const existing =
              event.segmentId != null ? segments.find((s) => s.id === event.segmentId) : undefined
            if (existing) existing.text = event.content
            else segments.push({ id: event.segmentId, text: event.content })
          }
        } else if (event.mode === 'delta') deltaText += event.content
      } else if (event.type === 'usage_update') {
        inputTokens = event.inputTokens
        outputTokens = event.outputTokens
        // SDK usage_update 是累计快照；按 dispatch 隔离 delta 状态，避免多次快照重复计费，
        // 也避免覆盖同一 Host turn 的累计基线。Provider/Model 必须使用成员实际路由结果。
        this.usageLedger.recordUpdate(sessionId, turnId, event, {
          sourceKey: `member:${dispatchId}`,
          providerId: providerProfileId,
          modelId: model,
        })
      } else if (event.type === 'agent_error') {
        memberError = event.message
      } else if (
        event.type === 'agent_thinking' ||
        event.type === 'tool_call' ||
        event.type === 'tool_result' ||
        event.type === 'file_change' ||
        event.type === 'terminal_output'
      ) {
        // 透传时重写 base 字段（seq 由 emitAndPersist 覆盖），保留原事件 payload
        const outgoing = governAgentToolResultEvent(
          {
            ...event,
            sessionId,
            turnId,
            seq: 0,
            teamMemberContext: buildTeamMemberContextWithAutoRouter(
              member,
              dispatchId,
              memberAutoRouterInfo,
            ),
          },
          workspaceRootPath,
        )
        this.emitAndPersist(sessionId, turnId, outgoing, eventRepo)
      }
      const reportedChanges = extractReportedFileChanges(event, workspaceRootPath)
      if (reportedChanges != null) {
        for (const change of reportedChanges) {
          const key = workspaceRelativeChangeKey(workspaceRootPath, change.path)
          if (key == null || memberObservedFileChangeKeys.has(key)) continue
          memberObservedFileChangeKeys.add(key)
          this.emitAndPersist(
            sessionId,
            turnId,
            {
              ...makeBase(),
              type: 'file_change',
              path: change.path,
              changeType: change.changeType,
              ...(change.oldPath != null ? { oldPath: change.oldPath } : {}),
              collectionSource: 'agent_manifest',
              teamMemberContext: buildTeamMemberContextWithAutoRouter(
                member,
                dispatchId,
                memberAutoRouterInfo,
              ),
            },
            eventRepo,
          )
        }
      }
    })

    let aborted = false
    try {
      // 第二参数是 Spark 内部 turnId（仅用于 executor 内部日志/事件归属），不传给 SDK；
      // 用全新 UUID 避免与 Host 的 turnId 冲突（emit 时仍用 host turnId，见 makeBase）。
      const started = await runMemberExecutorIfActive({
        signal,
        isDisposing: () => this.disposing,
        cancel: () => executor.cancel(),
        execute: () => executor.executeTurn(sessionId, crypto.randomUUID(), userMessage, sdkConfig),
      })
      if (!started) aborted = true
    } catch (err) {
      // 被超时/取消（signal abort）打断：不抛错，回传已累积的部分产出（partial）。
      // 真实执行错误才向上抛出，交由 TeamDispatchService 标记 failed。
      if (!signal.aborted) throw err
      aborted = true
    }

    // 优先拼接各段正文；无分段（result-only / 纯 delta provider）时依次回落。
    const segmentText = segments
      .map((s) => s.text)
      .filter((t) => t.trim().length > 0)
      .join('\n\n')
    const content = segmentText || finalResultText || deltaText

    // 真实错误（非 abort）才抛；abort 即便伴随 memberError 也走 partial 返回。
    if (memberError != null && !aborted) {
      throw new Error(memberError)
    }
    // 三轮联合场景审查修复（Memory + Team）：member turn 完成后触发 memory 抽取
    // （按 member scope）。之前 member 回复不被 maybeWriteMemoryFromTurn 捕获——
    // Host 路径的 collectCompleteAssistantTurnText 只聚合 assistant_message 事件，
    // 不含 team_member_message。结果：member 的技术决策、用户偏好发现等不被记忆。
    // 这里按 member.id scope 触发抽取，与 Host 路径独立（不冲突，scope 不同）。
    if (content.trim().length > 0) {
      void this.maybeWriteMemoryFromTurn(
        sessionId,
        sessionRepo.getWorkspaceIdsFromRow(session)[0] ?? '',
        member.id,
        workspaceRootPath,
        memberRouteMessage,
        content,
        // 来源绑定（S2.1）：member 身份 + 本轮 member 消息事件锚点（emit 用
        // host turnId 归属，见上方 makeBase；complete 行此时已持久化）。
        {
          turnId,
          sourceEventId: eventRepo.findLastEventIdByTurn(sessionId, turnId, 'team_member_message'),
          authorRole: 'team_member',
        },
      ).catch(() => {
        /* swallow — never affect member dispatch flow */
      })
    }
    return {
      content,
      ...(aborted ? { partial: true } : {}),
      ...(inputTokens != null ? { inputTokens } : {}),
      ...(outputTokens != null ? { outputTokens } : {}),
    }
  }

  /** 清除用量累计基线；委托 session-usage-ledger（P1-W3-S6）。命令系统 host 回调沿用此公共入口。 */
  clearUsageLedgerTurnState(sessionId: string, turnId?: string): void {
    this.usageLedger.clearTurnState(sessionId, turnId)
  }

  /**
   * AutoRouter 分流决策（主/成员侧共用）：解析 router 行配置 → AutoRouterService
   * 分流（LLM → 规则兜底 → 强度粘性）→ 落 auto_router_decision 事件 → 计算子代理
   * 档位映射（仅 claude 引擎且 router 开启）。任何内部分流失败都不抛异常，由
   * result.ok / resolvedProviderId 为空表示（调用方决定报错文案）。
   */
  /**
   * decomposed 模式：为分流器建议的子任务合成一次性强度 worker。
   * 仿 createWorkflowAtomicMember 语义：以 Host agent 为基底、覆盖 provider/model
   * 为子任务强度对应执行器（直接绑定执行器渠道，成员侧不再二次分流）；
   * id 形如 autorouter:${routerId}:${turnId}:${idx}，一次性（不污染 Agent 表与 resume 链）。
   */
  private buildAutoRouterSubtaskWorkers(params: {
    routerId: string
    turnId: string
    config: AutoRouterConfig
    subtasks: AutoRouterRouteResult['subtasks']
    hostAgent: AgentItem
    /** 本轮分流已解析出的执行器（子任务强度档缺配置执行器时的回落目标）。 */
    fallback: {
      providerProfileId: string
      modelId: string
      reasoningEffort: SparkReasoningEffort | null
    }
  }): AgentItem[] {
    return params.subtasks.map((subtask, index) => {
      const binding = resolveAutoRouterWorkerBinding({
        config: params.config,
        intensity: subtask.intensity,
        fallback: params.fallback,
      })
      const workerId = `autorouter:${params.routerId}:${params.turnId}:${index}`
      return {
        ...params.hostAgent,
        id: workerId,
        name: `子任务${index + 1}`,
        description: subtask.summary.slice(0, 200),
        builtIn: false,
        isDefault: false,
        enabled: true,
        workflowId: null,
        hookConfig: {},
        providerProfileId: binding.providerProfileId,
        modelId: binding.modelId,
        // 执行器显式推理强度跟随子任务档位执行器（成员侧 config 组装点统一消费）；
        // null 时不写，成员侧继续走「继承 hostAgent.reasoningEffort」的既有链。
        ...(binding.reasoningEffort != null ? { reasoningEffort: binding.reasoningEffort } : {}),
        metadata: {
          ...params.hostAgent.metadata,
          temporaryAutoRouterWorker: true,
          autoRouterIntensity: subtask.intensity,
          autoRouterParallelizable: subtask.parallelizable,
          autoRouterSubtaskSummary: subtask.summary,
        },
      }
    })
  }

  private async routeAutoRouterTurn(params: {
    routerRow: ProviderProfileRow
    sessionId: string
    turnId: string
    message: string
    eventCount: number
    /** 会话显式 adapter 原始值（不做兜底推导，见 resolveRouterSessionAdapter）。 */
    sessionAdapterValue: string | null | undefined
    /** 会话 chat_mode（历史 adapter 落点）。 */
    sessionChatMode: string | null | undefined
    isTurnCancelled: () => boolean
    eventRepo: EventRepository
  }): Promise<{
    routing: AutoRouterRouteResult
    tierModels: { haiku: string; sonnet: string; opus: string } | null
    /** 解析后的 router 配置（worker 合成需要；config 无效时为 null）。 */
    config: AutoRouterConfig | null
  }> {
    let routerConfig = parseAutoRouterConfig(safeJsonParseLoose(params.routerRow.config_json))
    // 会话引擎（adapterMismatch 判定）：会话显式 adapter/chat_mode 优先；两者都缺省时
    // 按 router 声明的 adapter 假定（P5 修正，理由见 resolveRouterSessionAdapter）。
    const sessionAdapter = resolveRouterSessionAdapter({
      sessionAdapter: params.sessionAdapterValue,
      chatMode: params.sessionChatMode,
      routerAdapter: routerConfig?.adapter ?? null,
    })
    if (routerConfig == null) {
      log.warn('auto-router config invalid; routing degraded', {
        sessionId: params.sessionId,
        turnId: params.turnId,
        routerId: params.routerRow.id,
        routerName: params.routerRow.name,
      })
      routerConfig = null
    }
    const providerRepoForRouter = new ProviderProfileRepository(this.db)
    const settingsRepoForRouter = new SettingsRepository(this.db)
    const modelServiceForRouter = new ModelService(
      new ModelProfileRepository(this.db),
      providerRepoForRouter,
      (category: string, key: string) => settingsRepoForRouter.get(category, key),
    )
    // router 行配置失效：构造空结果（no_executor 兜底由调用方处理报错文案）
    const emptyResult: AutoRouterRouteResult = {
      ok: false,
      intensity: 'balanced',
      resolvedProviderId: '',
      resolvedModelId: '',
      modelDisplayName: '',
      reason: '路由器配置无效（config_json 解析失败）',
      fallbackUsed: true,
      fallbackStage: 'no_executor',
      latencyMs: 0,
      prevIntensity: null,
      keptPrevIntensity: false,
      decompose: false,
      subtasks: [],
      cancelled: false,
      invalidEntries: [],
    }
    const routing =
      routerConfig == null
        ? emptyResult
        : await new AutoRouterService({
            complete: (prompt, opts) => modelServiceForRouter.complete(prompt, opts),
            getProviderRow: (providerId) => providerRepoForRouter.get(providerId),
            getLatestDecision: (sessionId) => {
              const latest = params.eventRepo.getLatestByType(sessionId, 'auto_router_decision')
              if (latest == null) return null
              const parsed = safeJsonParseLoose(latest.event_json) as {
                intensity?: unknown
                routerId?: unknown
              } | null
              const intensity = parsed?.intensity
              const routerId = parsed?.routerId
              return {
                intensity:
                  intensity === 'high' || intensity === 'balanced' || intensity === 'low'
                    ? intensity
                    : null,
                // 旧事件 payload 可能缺 routerId（缺省 = 未知来源，快路径不启用）
                routerId: typeof routerId === 'string' ? routerId : null,
              }
            },
          }).routeTurn({
            sessionId: params.sessionId,
            turnId: params.turnId,
            routerId: params.routerRow.id,
            routerName: params.routerRow.name,
            config: routerConfig,
            userMessage: params.message,
            eventCount: params.eventCount,
            // 有界估算：用户消息长度无上界，BPE 对长同字符串（分隔线墙等最坏
            // 情况）超线性慢（35k 字符 >120s 会冻结本会话进程）；超 6k 字符退化
            // 为字符数，阈值判断只会偏保守（大文本 → 强模型）。
            estimatedTokens: estimateTokensBounded(params.message) + params.eventCount * 400,
            recentUserMessages: params.eventRepo
              .listRecentByType(params.sessionId, 'user_message', 3)
              .filter((row) => row.turn_id !== params.turnId)
              .map((row) => {
                const parsed = safeJsonParseLoose(row.event_json) as { content?: unknown } | null
                return typeof parsed?.content === 'string' ? parsed.content : ''
              })
              .filter((text) => text.length > 0),
            sessionAdapter,
            isTurnCancelled: params.isTurnCancelled,
          })

    // 落决策事件（事件 payload 自渲染所需全量字段，渲染端免二次反查）
    this.emitAndPersist(
      params.sessionId,
      params.turnId,
      {
        id: crypto.randomUUID(),
        type: 'auto_router_decision',
        sessionId: params.sessionId,
        turnId: params.turnId,
        timestamp: new Date().toISOString(),
        seq: 0,
        routerId: params.routerRow.id,
        routerName: params.routerRow.name,
        intensity: routing.intensity,
        resolvedProviderId: routing.resolvedProviderId,
        resolvedModelId: routing.resolvedModelId,
        modelDisplayName: routing.modelDisplayName,
        reason: routing.reason,
        fallbackUsed: routing.fallbackUsed,
        ...(routing.fallbackStage != null ? { fallbackStage: routing.fallbackStage } : {}),
        ...(routing.adapterMismatch === true ? { adapterMismatch: true } : {}),
        latencyMs: routing.latencyMs,
        prevIntensity: routing.prevIntensity,
        ...(routing.reasoningEffort != null ? { reasoningEffort: routing.reasoningEffort } : {}),
        decompose: routing.decompose,
        ...(routing.subtasks.length > 0 ? { subtasks: routing.subtasks } : {}),
        ...(routing.skippedFrozenExecutors != null && routing.skippedFrozenExecutors.length > 0
          ? { skippedFrozenExecutors: routing.skippedFrozenExecutors }
          : {}),
        ...(routing.healthFallbackUsed === true ? { healthFallbackUsed: true } : {}),
        ...(routing.fastPathUsed === true ? { fastPathUsed: true } : {}),
      },
      params.eventRepo,
    )

    // 子代理档位映射（仅 claude 引擎 + router 开启）：低/平衡/高执行模型注入
    // SDK tier env；未配置档位回退当轮主强度模型（防第三方渠道 invalid_model）。
    const tierModels =
      routerConfig != null &&
      routerConfig.subagentIntensityMapping &&
      sessionAdapter === 'claude' &&
      routing.ok
        ? {
            haiku:
              findExecutorByIntensity(routerConfig, 'low')?.modelId.trim() ||
              routing.resolvedModelId,
            sonnet:
              findExecutorByIntensity(routerConfig, 'balanced')?.modelId.trim() ||
              routing.resolvedModelId,
            opus:
              findExecutorByIntensity(routerConfig, 'high')?.modelId.trim() ||
              routing.resolvedModelId,
          }
        : null

    return { routing, tierModels, config: routerConfig }
  }

  private emitAndPersist(
    sessionId: string,
    turnId: string,
    event: AgentEvent,
    eventRepo: EventRepository,
  ): void {
    // cancelTurn 先登记 turn，再取消 executor；这样同步/异步回调都不能在用户取消
    // 之后继续写入旧 turn。唯一允许穿过闸门的是我们自己补发的 cancelled 终态事件。
    if (
      this.turnRegistry.isTurnCancelled(turnId) &&
      !(event.type === 'agent_status' && event.status === 'cancelled')
    ) {
      return
    }
    const seq = this.eventSequencer.reserve(sessionId, eventRepo)
    const sequenced = { ...event, seq }
    // 工具执行审计（设计 §5.1 采集点 1）：全引擎模型路径的 tool_call/tool_result
    // 在事件漏斗统一入账（成员路径事件重写后同样流经此处）。目录工具（spark_plugins）
    // 由采集点 2 的目录包装层负责，漏斗侧按名册去重跳过；审计故障不冒泡到事件管线。
    if (event.type === 'tool_call' || event.type === 'tool_result') {
      this.toolAuditRecorder.recordEventFunnel(sessionId, turnId, event)
    }
    try {
      persistAndPublishAgentEvent(eventRepo, sequenced, this.onEvent)
    } catch (err) {
      if (err instanceof AgentEventPersistenceError) {
        log.error('Failed to persist session event', {
          sessionId,
          turnId,
          eventId: sequenced.id,
          eventType: sequenced.type,
          seq,
          error: err.message,
        })
      }
      throw err
    }
    // 执行连续性（Phase 2）：统一工具事件入口的副作用信封（仅 tool 事件有开销）。
    // 必须在持久化 try 之外：信封记录失败只降级日志，不得中断事件管线。
    if (event.type === 'tool_call' || event.type === 'tool_result') {
      this.executionSupervisor.recordToolEffectFromEvent(
        turnId,
        event as unknown as { type: string } & Record<string, unknown>,
      )
    }
    // auto-router 轮次终态失败：冻结执行器并判定一次性故障切换（未登记轮次为 no-op）。
    // 位于取消闸门之后 → 只有真实落库的 agent_error 才触发（取消后的残留错误不会）。
    if (event.type === 'agent_error') {
      this.handleAutoRouterTerminalError(sessionId, turnId, event, eventRepo)
    }
    if (event.type === 'usage_update') {
      this.usageLedger.recordUpdate(sessionId, turnId, event)
    }
    // Hook V2：最终可见回答成功持久化（assistant_message complete + isFinal）后发射
    // response.committed；messageId 即事件 id，finalText 只含最终展示正文。
    if (event.type === 'assistant_message' && event.mode === 'complete' && event.isFinal) {
      this.hookLifecycleBridge?.responseCommitted(sessionId, turnId, event.id, event.content)
    }

    // 触发 hook：检测 agent_status 事件的关键状态变化
    if (event.type === 'agent_status') {
      const status = event.status
      this.updateQueueErrorPauseFromStatus(sessionId, turnId, event)
      const turnRequests = new TurnRequestRepository(this.db)
      if (status === 'completed' || status === 'idle') {
        turnRequests.markCompleted(turnId)
        // 执行连续性（Phase 1）：Run 终态收口（Effect→unknown 调和、Wait 关闭、outbox）。
        this.executionSupervisor.onTurnTerminal(turnId, 'completed', null)
      } else if (status === 'cancelled') {
        turnRequests.cancel(turnId)
        this.executionSupervisor.onTurnTerminal(turnId, 'cancelled', event.message ?? null)
      } else if (status === 'error') {
        turnRequests.markFailed(turnId, event.message ?? 'Turn failed')
        this.executionSupervisor.onTurnTerminal(turnId, 'failed', event.message ?? 'Turn failed')
      }
      if (status === 'completed') {
        this.onHookTrigger?.(sessionId, 'session_end', {
          title: 'Spark Agent - 任务完成',
          body: '当前任务已完成',
        })
      } else if (status === 'error' || status === 'cancelled') {
        this.onHookTrigger?.(sessionId, 'session_fail', {
          title: status === 'cancelled' ? 'Spark Agent - 任务已取消' : 'Spark Agent - 任务失败',
          body:
            event.message ?? (status === 'cancelled' ? '当前任务已取消' : '任务执行出错，请检查'),
        })
      } else if (status === 'waiting_user') {
        this.onHookTrigger?.(sessionId, 'ask_user_question', {
          title: 'Spark Agent - 需要您的输入',
          body: event.message ?? 'Agent 需要您提供更多信息',
        })
      }
      // Hook V2：Turn 终态首次持久化后发射（turnId 确定性事件 ID 去重重复状态）。
      if (status === 'completed') {
        this.hookLifecycleBridge?.turnTerminal(sessionId, turnId, 'completed')
      } else if (status === 'error') {
        this.hookLifecycleBridge?.turnTerminal(sessionId, turnId, 'failed', event.message)
      } else if (status === 'cancelled') {
        this.hookLifecycleBridge?.turnTerminal(sessionId, turnId, 'cancelled', event.message)
      }
      if (TERMINAL_AGENT_STATUSES.has(status)) {
        this.usageLedger.clearTurnState(sessionId, turnId)
      }
    }
  }

  /**
   * auto-router 轮次终态失败处理（emitAndPersist 的 agent_error 钩子）：
   * 归类 → 冻结执行器 → 判定一次性故障切换，并落 runtime_signal 让用户知道
   * 「为什么这轮换了模型 / 为什么建议直接重试」。environment 类失败（与执行
   * 模型上游无关）不冻结、不重派发、不发信号。
   */
  private handleAutoRouterTerminalError(
    sessionId: string,
    turnId: string,
    event: Extract<AgentEvent, { type: 'agent_error' }>,
    eventRepo: EventRepository,
  ): void {
    const errorText = `${event.message ?? ''} ${event.rawError ?? ''}`.trim()
    let outcome: ReturnType<typeof this.autoRouterSupervisor.onTerminalError> = null
    try {
      outcome = this.autoRouterSupervisor.onTerminalError({
        turnId,
        errorText,
        errorCode: event.code,
        // 惰性求值：未登记轮次（非 auto-router 会话）在监督器早退时不触发这次 DB 查询。
        hasProducedSideEffects: () => eventRepo.hasTurnProducedSideEffects(sessionId, turnId),
      })
    } catch (err) {
      // 健康判定失败不改变错误呈现本身：只降级日志，事件流照常。
      // outcome 保持 null，落到底部守卫直接结束（等同原 catch 内 return）。
      log.warn('auto-router terminal error handling failed', {
        sessionId,
        turnId,
        error: err,
      })
    }
    if (outcome == null) return
    const modelLabel = outcome.failoverArmed ? '原执行模型' : '执行模型'
    const freezeMinutes = Math.max(1, Math.round(outcome.freezeMs / 60_000))
    const makeSignalBase = () => ({
      id: crypto.randomUUID(),
      sessionId,
      turnId,
      timestamp: new Date().toISOString(),
      seq: 0,
    })
    if (outcome.failoverArmed) {
      // info 信号（「正在自动改派重试」）不在错误时刻发，推迟到重派发点过完
      // 队列暂停闸门之后再发（见 dispatchAutoRouterFailover）：错误时刻承诺
      // 自动重试，随后可能被 pause 闸门（用户排了消息在等）静默丢弃，承诺
      // 落空还会连带抑制错误卡的手动重试按钮——先确认能派，再承诺。
      return
    }
    if (outcome.frozen) {
      try {
        this.emitAndPersist(
          sessionId,
          turnId,
          {
            ...makeSignalBase(),
            type: 'runtime_signal',
            signal: 'executor_failover',
            level: 'warning',
            title: '自动路由执行模型已短期冻结',
            message: `${modelLabel}终态失败，已冻结 ${freezeMinutes} 分钟（期间新轮次自动避让；到期自动恢复）。${
              event.message != null && event.message.length > 0
                ? `失败摘要：${event.message.slice(0, 160)}`
                : ''
            }`,
            details: [
              { label: '失败归类', value: outcome.kind },
              { label: '冻结时长', value: `${freezeMinutes} 分钟` },
            ],
          },
          eventRepo,
        )
      } catch (err) {
        log.warn('auto-router failover signal persist failed', { sessionId, turnId, error: err })
      }
    }
  }

  /**
   * 消费已武装的 auto-router 故障切换种子并重派发一次（settleTurnFinally 处调用，
   * 此时原轮所有权已释放、会话已复位）。错误暂停闸门激活（用户排了消息在等处理）
   * 时放弃自动重跑，交回用户手动重试——重试将自动避让被冻结的执行模型。
   */
  private dispatchAutoRouterFailover(armed: ArmedAutoRouterFailover): void {
    if (this.disposing) return
    const emitFailoverSignal = (
      level: 'info' | 'warning',
      title: string,
      message: string,
      details: Array<{ label: string; value: string }>,
    ): void => {
      try {
        this.emitAndPersist(
          armed.sessionId,
          armed.turnId,
          {
            id: crypto.randomUUID(),
            sessionId: armed.sessionId,
            turnId: armed.turnId,
            timestamp: new Date().toISOString(),
            seq: 0,
            type: 'runtime_signal',
            signal: 'executor_failover',
            level,
            title,
            message,
            details,
          },
          new EventRepository(this.db),
        )
      } catch (err) {
        // 信号是增强信息，落库失败不得影响重派发本身。
        log.warn('auto-router failover signal persist failed', {
          sessionId: armed.sessionId,
          turnId: armed.turnId,
          error: err,
        })
      }
    }
    if (
      this.getQueueErrorPauseGate().isBlocked(
        armed.sessionId,
        this.pendingTurns.get(armed.sessionId)?.length ?? 0,
      )
    ) {
      this.autoRouterSupervisor.discardFailover(armed.sessionId)
      log.info('auto-router failover skipped: queue error pause active', {
        sessionId: armed.sessionId,
      })
      // 与错误时刻不再预发 info 对应：此处发 warning 补偿，明确告知自动重试
      // 已取消（warning 级不抑制错误卡的手动重试按钮）。
      emitFailoverSignal(
        'warning',
        '自动重试已取消：队列中有等待消息',
        '原执行模型失败已冻结，但检测到队列中有等待处理的消息，自动改派重试已取消以免与排队消息交错。手动重试将自动避让被冻结的执行模型。',
        [{ label: '失败归类', value: armed.kind }],
      )
      return
    }
    log.info('auto-router failover redispatching turn', {
      sessionId: armed.sessionId,
      messageLength: armed.message.length,
    })
    const freezeMinutes = Math.max(1, Math.round(armed.freezeMs / 60_000))
    // 过闸门后才承诺「正在自动改派」：此刻重派发确定会启动（info 级会抑制
    // 原错误卡的手动重试按钮，防双执行）。
    emitFailoverSignal(
      'info',
      '自动路由已切换执行模型',
      `原执行模型上游失败（${armed.kind === 'deterministic' ? '鉴权/配额类错误' : '限流/服务异常'}，已冻结 ${freezeMinutes} 分钟），本轮尚未产出任何内容，正在自动改派其他健康执行模型重试。`,
      [
        { label: '失败归类', value: armed.kind },
        { label: '冻结时长', value: `${freezeMinutes} 分钟` },
      ],
    )
    void this.sendTurn({
      sessionId: armed.sessionId,
      message: armed.message,
      ...(armed.skillId != null ? { skillId: armed.skillId } : {}),
      ...(armed.skillParams != null ? { skillParams: armed.skillParams } : {}),
      ...(armed.attachments != null && armed.attachments.length > 0
        ? { attachments: armed.attachments }
        : {}),
      ...(armed.mentionAgentId != null ? { mentionAgentId: armed.mentionAgentId } : {}),
      ...(armed.sessionReferences != null && armed.sessionReferences.length > 0
        ? { sessionReferences: armed.sessionReferences }
        : {}),
      // 面向模型的输入与原 turn 一致；用户消息隐藏（原 turn 已展示过），轮次来源
      // 标记为 auto_router_redispatch：注册上下文时不再武装下一次故障切换。
      ...AUTO_ROUTER_REDISPATCH_TURN_PRESENTATION,
    }).catch((err) => {
      log.error('auto-router failover redispatch failed', {
        sessionId: armed.sessionId,
        error: err,
      })
    })
  }

  private updateQueueErrorPauseFromStatus(
    sessionId: string,
    turnId: string,
    event: AgentStatusEvent,
  ): void {
    this.getQueueErrorPauseGate().updateFromStatus(
      sessionId,
      turnId,
      event,
      this.pendingTurns.get(sessionId)?.length ?? 0,
    )
  }

  /**
   * 发送瞬态 agent_status 事件（waiting_user / waiting_permission / thinking 等），
   * 经 emitAndPersist 走统一的序列化、持久化与 hook 触发通路——这样 waiting_user
   * 既会点亮侧边栏状态符，也会触发 ask_user_question 桌面通知 hook。
   * 用于 executor 阻塞等待用户作答/授权时点亮会话状态。
   */
  private emitAgentStatusEvent(
    sessionId: string,
    turnId: string,
    eventRepo: EventRepository,
    status: AgentStatusEvent['status'],
    message?: string,
  ): void {
    if (
      !TERMINAL_AGENT_STATUSES.has(status) &&
      (this.turnRegistry.isTurnCancelled(turnId) || !this.turnRegistry.hasActiveSession(sessionId))
    ) {
      return
    }
    const event: AgentStatusEvent = {
      id: crypto.randomUUID(),
      type: 'agent_status',
      sessionId,
      turnId,
      timestamp: new Date().toISOString(),
      seq: 0,
      status,
      ...(message != null ? { message } : {}),
    }
    this.emitAndPersist(sessionId, turnId, event, eventRepo)
  }

  /**
   * Clean up resources held by SessionService (platform bridge, etc.).
   * Call on application shutdown.
   */
  async dispose(): Promise<void> {
    if (this.disposePromise != null) return this.disposePromise
    this.disposing = true
    this.disposePromise = (async () => {
      // 执行连续性（Phase 1，方案 §10.1）：先 drain — 写 shutdown Checkpoint、
      // 活跃 Run 转 paused/needs_attention、释放租约；再取消执行器。
      try {
        this.executionSupervisor.drainSync('app_shutdown')
      } catch (error) {
        log.warn('execution continuity drain failed', {
          error: error instanceof Error ? error.message : String(error),
        })
      }
      const trackedExecutions = this.turnRegistry.trackedExecutions()
      const executions = new Set<ActiveExecution>([
        ...trackedExecutions.map((tracked) => tracked.executor),
        ...this.turnRegistry.snapshotExecutors(),
      ])
      const sessionIds = new Set([
        ...trackedExecutions.map((tracked) => tracked.sessionId),
        ...this.turnRegistry.activeLoops.keys(),
      ])

      for (const sessionId of sessionIds) this.onApprovalCancel?.(sessionId)
      const teamDispatchShutdown = this.teamDispatchService?.cancelAllAndWait()
      for (const execution of executions) execution.cancel()
      this.turnRegistry.clearAll()
      this.teamDispatchBudgetExhaustedTurns.clear()
      this.teamDispatchAutoContinuationTracker.clear()
      this.pendingTurns.clear()
      this.pendingPlanApprovals.clear()
      this.pendingUserQuestionGate.clear()
      this.getQueueErrorPauseGate().clear()

      const pending = [
        ...trackedExecutions.map((tracked) => tracked.promise),
        ...(teamDispatchShutdown != null ? [teamDispatchShutdown] : []),
      ]
      if (pending.length > 0) {
        await new Promise<void>((resolve) => {
          const timeout = setTimeout(resolve, 5_000)
          void Promise.allSettled(pending).then(() => {
            clearTimeout(timeout)
            resolve()
          })
        })
      }

      await this.engineRegistry.dispose()
      // M0：并发闸门随会话服务关停（拒绝全部排队等待者，唤醒在逃 permit 的清理路径）。
      this.dispatchGovernor?.dispose()
      // M1：资源监控随会话服务关停（停采样 timer 与事件循环直方图）。
      this.resourceMonitor?.stop()
      this.customToolRuntimeUnsubscribe?.()
      this.customToolRuntimeUnsubscribe = null
      this.toolPackageRuntimeUnsubscribe?.()
      this.toolPackageRuntimeUnsubscribe = null
      await this.toolPackageService.dispose()
      await this.platformBridge.stop()
      // FR-0b 修复（审查 B-3）：进程退出时关停所有残留桥接会话 + HTTP server。
      for (const turnId of this.teamMcpHandlesByTurn.keys()) {
        this.closeTeamMcpHandlesForTurn(turnId)
      }
      await getTeamMcpHttpBridge().dispose()
      await this.pluginRuntimeMcpBridge?.dispose()
      // 工具审计：关停 flusher 前排空队列，避免退出丢账。
      this.toolAuditRecorder.dispose()
      // 执行连续性：Supervisor 心跳定时器与租约缓存随服务关停。
      this.executionSupervisor.dispose()
      // wiki 里程碑触发器：清防抖定时器与频次护栏内存 Map。
      this.wikiMilestoneTrigger?.dispose()
    })()
    return this.disposePromise
  }

  /** FR-0b 修复（审查 B-1）：关闭某 turn 期间创建的所有 codex HTTP 桥接 handle（防 leak）。 */
  private closeTeamMcpHandlesForTurn(turnId: string): void {
    const handles = this.teamMcpHandlesByTurn.get(turnId)
    if (handles != null) {
      this.teamMcpHandlesByTurn.delete(turnId)
      for (const handle of handles) {
        void handle.close().catch((err: unknown) => {
          log.warn('team MCP bridge handle close failed during turn cleanup', err)
        })
      }
    }
    this.closePluginRuntimeMcpHandlesForTurn(turnId)
  }

  private closePluginRuntimeMcpHandlesForTurn(turnId: string): void {
    const handles = this.pluginRuntimeMcpHandlesByTurn.get(turnId)
    if (handles == null) return
    this.pluginRuntimeMcpHandlesByTurn.delete(turnId)
    for (const handle of handles) {
      void handle.close().catch((err: unknown) => {
        log.warn('plugin runtime MCP bridge handle close failed during turn cleanup', err)
      })
    }
  }

  getQueueState(params: { sessionId: string }): SessionGetQueueResponse {
    // queueSnapshot 是当前主进程的执行权威。若库中仍残留 running，在返回给 UI 前
    // 一次性补齐断流终态并复位，避免历史会话长期显示无法取消的幽灵 spinner。
    this.reconcileZombieRunningSession(params.sessionId)
    return this.queueSnapshot(params.sessionId)
  }

  getCodexRuntimeDiagnostics() {
    return this.engineRegistry.getCodexRuntimeDiagnostics()
  }

  restartIdleCodexRuntimes(leaseKey?: string) {
    return this.engineRegistry.restartIdleCodexRuntimes(leaseKey)
  }

  cancelQueuedTurn(params: { sessionId: string; turnId: string }): SessionCancelQueuedTurnResponse {
    const queue = this.pendingTurns.get(params.sessionId) ?? []
    const nextQueue = queue.filter((turn) => turn.turnId !== params.turnId)
    const cancelled = nextQueue.length !== queue.length
    if (nextQueue.length === 0) this.pendingTurns.delete(params.sessionId)
    else this.pendingTurns.set(params.sessionId, nextQueue)
    if (cancelled) {
      new TurnRequestRepository(this.db).cancel(params.turnId)
      this.emitQueueChanged(params.sessionId)
    }
    return {
      cancelled,
      queuedTurns: this.queueSnapshot(params.sessionId).queuedTurns,
    }
  }

  /**
   * 清空当前会话尚未启动的队列。这里只移除 pendingTurns，并将对应的持久化请求标记为
   * cancelled；activeLoops / team dispatch 不在此操作范围内，因此不会中断正在执行的任务。
   */
  clearQueuedTurns(params: { sessionId: string }): SessionClearQueuedTurnsResponse {
    const queue = this.pendingTurns.get(params.sessionId) ?? []
    if (queue.length === 0) {
      return { cancelledCount: 0, queuedTurns: this.queueSnapshot(params.sessionId).queuedTurns }
    }

    // 清空后不应因本轮团队预算耗尽状态再次自动补入隐藏 continuation。
    this.resetTeamDispatchAutoContinuation(params.sessionId)
    this.pendingTurns.delete(params.sessionId)
    const requestRepo = new TurnRequestRepository(this.db)
    for (const turn of queue) requestRepo.cancel(turn.turnId)
    this.emitQueueChanged(params.sessionId)

    return {
      cancelledCount: queue.length,
      queuedTurns: this.queueSnapshot(params.sessionId).queuedTurns,
    }
  }

  /**
   * Reorders only turns that are still pending. The active executor is not part of pendingTurns,
   * so changing this order cannot interrupt or replace the currently running turn.
   */
  reorderQueuedTurns(params: {
    sessionId: string
    turnIds: string[]
  }): SessionReorderQueuedTurnsResponse {
    const queue = this.pendingTurns.get(params.sessionId) ?? []
    const currentIds = queue.map((turn) => turn.turnId)
    const requestedIds = params.turnIds
    const currentIdSet = new Set(currentIds)
    const requestedIdSet = new Set(requestedIds)
    const isValidOrder =
      requestedIds.length === currentIds.length &&
      requestedIdSet.size === currentIdSet.size &&
      requestedIds.every((turnId) => currentIdSet.has(turnId))

    if (!isValidOrder) {
      const snapshot = this.queueSnapshot(params.sessionId)
      return {
        changed: false,
        running: snapshot.running,
        queuedTurns: snapshot.queuedTurns,
      }
    }

    const changed = requestedIds.some((turnId, index) => turnId !== currentIds[index])
    if (changed) {
      const turnsById = new Map(queue.map((turn) => [turn.turnId, turn]))
      const reorderedQueue = requestedIds.flatMap((turnId) => {
        const turn = turnsById.get(turnId)
        return turn == null ? [] : [turn]
      })
      this.pendingTurns.set(params.sessionId, reorderedQueue)
      this.emitQueueChanged(params.sessionId)
    }

    const snapshot = this.queueSnapshot(params.sessionId)
    return { changed, running: snapshot.running, queuedTurns: snapshot.queuedTurns }
  }

  resumeQueue(params: {
    sessionId: string
    runtimePatch?: SessionQueueRuntimeSelection
  }): SessionResumeQueueResponse {
    const queue = this.pendingTurns.get(params.sessionId) ?? []
    if (this.getQueueErrorPauseGate().getPause(params.sessionId, queue.length) == null) {
      return { resumed: false, queuedTurns: this.toQueuedTurns(queue) }
    }

    this.rebaseQueuedRuntimeSelection(params.sessionId, params.runtimePatch)
    this.getQueueErrorPauseGate().resolve(params.sessionId)
    new SessionRepository(this.db).updateStatus(params.sessionId, 'idle')
    this.emitQueueChanged(params.sessionId)
    setTimeout(() => void this.continueGoalOrQueue(params.sessionId), 0)
    return {
      resumed: true,
      queuedTurns: this.queueSnapshot(params.sessionId).queuedTurns,
    }
  }

  /**
   * 立即执行队列中的某个 turn：中断当前任务，将该 turn 提到最前面执行，其余排队保持原序。
   * 上下文（会话历史事件）天然保留在 DB 中，新 turn 的 startTurn 会正常读取。
   */
  async sendQueuedTurnNow(params: {
    sessionId: string
    turnId: string
    runtimePatch?: SessionQueueRuntimeSelection
  }): Promise<SessionSendQueuedTurnNowResponse> {
    const { sessionId, turnId } = params
    const wasErrorPaused = this.getQueueErrorPauseGate().isBlocked(
      sessionId,
      this.pendingTurns.get(sessionId)?.length ?? 0,
    )
    this.resetTeamDispatchAutoContinuation(sessionId)
    let queue = this.pendingTurns.get(sessionId) ?? []
    let targetIdx = queue.findIndex((t) => t.turnId === turnId)
    if (targetIdx === -1) {
      return { started: false, queuedTurns: this.queueSnapshot(sessionId).queuedTurns }
    }
    // Explicitly prioritizing a visible queued turn also cancels any older
    // continuation that was waiting behind the concurrency/member-dispatch gate.
    if (queue[targetIdx]?.isTeamDispatchAutoContinuation !== true) {
      this.removeQueuedTeamDispatchAutoContinuations(sessionId)
      queue = this.pendingTurns.get(sessionId) ?? []
      targetIdx = queue.findIndex((t) => t.turnId === turnId)
      if (targetIdx === -1) {
        return { started: false, queuedTurns: this.queueSnapshot(sessionId).queuedTurns }
      }
    }
    const targetTurn = queue.splice(targetIdx, 1)[0]!
    if (wasErrorPaused) {
      this.pendingTurns.set(sessionId, queue)
      this.rebaseQueuedRuntimeSelection(sessionId, params.runtimePatch)
      queue = this.pendingTurns.get(sessionId) ?? []
      this.getQueueErrorPauseGate().resolve(sessionId)
      new SessionRepository(this.db).updateStatus(sessionId, 'idle')
    }

    // 没有正在执行的任务 → 直接启动
    if (!this.turnRegistry.hasActiveSession(sessionId)) {
      queue.unshift(targetTurn)
      this.pendingTurns.set(sessionId, queue)
      this.pendingPlanApprovals.delete(sessionId)
      this.emitQueueChanged(sessionId)
      setTimeout(() => this.startNextQueuedTurn(sessionId), 0)
      return { started: true, queuedTurns: this.queueSnapshot(sessionId).queuedTurns }
    }

    // 中断当前正在执行的任务（不清理队列）
    const loop = this.turnRegistry.executorFor(sessionId)!
    const eventRepo = new EventRepository(this.db)
    const interruptedTurnId =
      this.turnRegistry.runningTurnId(sessionId) ?? getLatestTurnIdFromEvents(eventRepo, sessionId)
    this.turnRegistry.markTurnCancelled(interruptedTurnId)
    this.onApprovalCancel?.(sessionId)
    // 仅收本会话的 team dispatch，避免误伤其他会话（原为 cancelAll）
    this.teamDispatchService?.cancelBySession(sessionId)
    loop.cancel()
    this.turnRegistry.forceRelease(sessionId, interruptedTurnId)

    // 被插队打断的那一轮必须留下终结事件，否则时间线上是一段无解释的断尾：
    // 消息停在半截、没有终态 agent_status，回放时还会被当成"仍在运行"。
    this.emitAndPersist(
      sessionId,
      interruptedTurnId,
      createUserCancelledTurnEvent(sessionId, interruptedTurnId),
      eventRepo,
    )

    // 将目标 turn 放回队首，其余保持原序
    queue.unshift(targetTurn)
    this.pendingTurns.set(sessionId, queue)
    this.pendingPlanApprovals.delete(sessionId)

    const sessionRepo = new SessionRepository(this.db)
    sessionRepo.updateStatus(sessionId, 'idle')

    // 队首 turn 立即启动（旧 executor 的 finally 里 activeLoops 已删除，
    // 其 startNextQueuedTurn 不会重复触发）
    this.startNextQueuedTurn(sessionId)
    return { started: true, queuedTurns: this.queueSnapshot(sessionId).queuedTurns }
  }

  private rebaseQueuedRuntimeSelection(
    sessionId: string,
    runtimePatch: SessionRuntimePatch | undefined,
  ): boolean {
    const selection = pickQueueRuntimeSelection(runtimePatch)
    const queue = this.pendingTurns.get(sessionId)
    if (selection == null || queue == null || queue.length === 0) return false
    const nextQueue = queue.map((turn) => applyQueueRuntimeSelection(turn, selection))
    const requestRepo = new TurnRequestRepository(this.db)
    const persist = () => {
      for (const turn of nextQueue) {
        requestRepo.updateAcceptedPayload(turn.turnId, JSON.stringify(turn))
      }
    }
    const database = this.db as unknown as {
      raw?: { transaction?: (work: () => void) => () => void }
    }
    if (typeof database.raw?.transaction === 'function') database.raw.transaction(persist)()
    else persist()
    this.pendingTurns.set(sessionId, nextQueue)
    return true
  }

  private enqueueTurn(
    sessionId: string,
    turn: PendingTurn,
    placement: 'front' | 'back' = 'back',
  ): void {
    const queue = this.pendingTurns.get(sessionId) ?? []
    if (placement === 'front') queue.unshift(turn)
    else queue.push(turn)
    this.pendingTurns.set(sessionId, queue)
    this.emitQueueChanged(sessionId)
  }

  /** Remove queued internal continuations without touching visible/user turns. */
  private removeQueuedTeamDispatchAutoContinuations(sessionId: string): boolean {
    const queue = this.pendingTurns.get(sessionId)
    if (queue == null || queue.length === 0) return false
    const nextQueue = queue.filter((turn) => turn.isTeamDispatchAutoContinuation !== true)
    if (nextQueue.length === queue.length) return false
    if (nextQueue.length === 0) this.pendingTurns.delete(sessionId)
    else this.pendingTurns.set(sessionId, nextQueue)
    this.emitQueueChanged(sessionId)
    return true
  }

  private makePendingTurn(
    turnId: string,
    message: string,
    runtimePatch?: SessionRuntimePatch,
    skillId?: string,
    skillParams?: Record<string, unknown>,
    attachments?: SessionAttachment[],
    mentionAgentId?: string,
    userMessagePresentation?: UserMessagePresentation,
    sessionReferences?: SessionReferenceInput[],
    isTeamDispatchAutoContinuation = false,
  ): PendingTurn {
    return {
      turnId,
      message,
      enqueuedAt: new Date().toISOString(),
      ...(attachments != null && attachments.length > 0 ? { attachments } : {}),
      ...(sessionReferences != null && sessionReferences.length > 0 ? { sessionReferences } : {}),
      ...(runtimePatch != null ? { runtimePatch } : {}),
      ...(skillId != null ? { skillId } : {}),
      ...(skillParams != null ? { skillParams } : {}),
      ...(mentionAgentId != null ? { mentionAgentId } : {}),
      ...(isTeamDispatchAutoContinuation ? { isTeamDispatchAutoContinuation: true } : {}),
      ...userMessagePresentation,
    }
  }

  private startNextQueuedTurn(sessionId: string): void {
    if (this.disposing) return
    // Plan 模式审批未完成前，队列暂停自动起跑：用户必须先批准/拒绝/切换权限模式，
    // 否则后续 turn 会跨越审批弹窗自行执行，破坏用户预期。
    if (this.pendingPlanApprovals.has(sessionId)) {
      this.emitQueueChanged(sessionId)
      return
    }
    if (this.pendingUserQuestionGate.isBlocked(sessionId)) {
      this.emitQueueChanged(sessionId)
      return
    }
    if (
      this.getQueueErrorPauseGate().isBlocked(
        sessionId,
        this.pendingTurns.get(sessionId)?.length ?? 0,
      )
    ) {
      this.emitQueueChanged(sessionId)
      return
    }
    if (
      this.hasActiveSessionExecution(sessionId) ||
      this.turnRegistry.isSessionStarting(sessionId)
    ) {
      this.emitQueueChanged(sessionId)
      return
    }
    // 全局并发上限：跨所有会话统计正在跑的执行器。超限时本 session 的 turn 留在
    // 队列里，等任意一个执行器结束（continueGoalOrQueue → schedulePendingQueuesGlobally）时重新调度。
    // 不阻断同一 session 自己的队列推进——上面那个 activeLoops.has 检查已经保证了
    // 单 session 串行；这里只压全局并行度。
    //
    // startingSessions 也要算：那是"已决定起跑、执行器尚未注册进 activeLoops"的过渡态，
    // 窗口虽短（一次事件循环），但多 session 同时被调度时会让实际并行度短暂超限。
    const inflight = this.turnRegistry.inflightSessionCount()
    if (inflight >= this.maxConcurrentSessions) {
      this.emitQueueChanged(sessionId)
      return
    }
    const queue = this.pendingTurns.get(sessionId)
    const next = queue?.shift()
    if (queue == null || next == null) {
      this.pendingTurns.delete(sessionId)
      this.getQueueErrorPauseGate().resolve(sessionId)
      this.emitQueueChanged(sessionId)
      return
    }
    if (queue.length === 0) this.pendingTurns.delete(sessionId)
    const requestRepo = new TurnRequestRepository(this.db)
    const durableRequest = requestRepo.get(next.turnId)
    if (durableRequest != null && !requestRepo.markRunning(next.turnId)) {
      this.emitQueueChanged(sessionId)
      setTimeout(() => this.startNextQueuedTurn(sessionId), 0)
      return
    }
    // 执行连续性（Phase 1）：Run → running + 租约 + accepted checkpoint。
    if (durableRequest != null) {
      try {
        const session = new SessionRepository(this.db).get(sessionId)
        this.executionSupervisor.onTurnStarted(next.turnId, {
          engine:
            session != null
              ? this.resolveContinuityRuntimeKind(
                  normalizeAgentAdapter(session.agent_adapter as AgentAdapterKind | null),
                )
              : 'claude',
          ...(session?.provider_profile_id != null && session.provider_profile_id !== ''
            ? { providerProfileId: session.provider_profile_id }
            : {}),
          ...(session?.model_id != null ? { modelId: session.model_id } : {}),
        })
      } catch (error) {
        log.warn('execution run start hook failed', {
          turnId: next.turnId,
          error: error instanceof Error ? error.message : String(error),
        })
      }
    }
    this.turnRegistry.beginStarting(sessionId, next.turnId)
    this.emitQueueChanged(sessionId)
    // 命令 turn 不跑 executor loop，出队后直接执行命令本体；同样借用 starting
    // 过渡态占位，防止命令执行期间新 turn/新命令插队（startTurn 的
    // existingStartingTurnId 检查会把它们压回队列），UI 的 running 也保持连续。
    if (next.isCommandTurn === true) {
      void this.executeQueuedCommandTurn(sessionId, next)
        .catch((error) => this.handleQueuedCommandFailure(sessionId, next, error))
        .finally(() => {
          this.turnRegistry.finishStartingForce(sessionId, next.turnId)
          if (!this.turnRegistry.hasActiveSession(sessionId)) this.startNextQueuedTurn(sessionId)
        })
      return
    }
    void this.startTurn(
      sessionId,
      next.turnId,
      next.message,
      pickUserMessagePresentation(next),
      next.runtimePatch,
      next.skillId,
      next.skillParams,
      next.attachments,
      next.mentionAgentId,
      undefined,
      next.isTeamDispatchAutoContinuation === true,
      next.sessionReferences,
    )
      .catch((error) => this.handleQueuedTurnStartFailure(sessionId, next, error))
      .finally(() => {
        this.turnRegistry.finishStartingForce(sessionId, next.turnId)
        if (!this.turnRegistry.hasActiveSession(sessionId)) this.startNextQueuedTurn(sessionId)
      })
  }

  /**
   * 出队执行排队的命令 turn。直接调 controller 完整走命令执行（handler + 结果
   * 事件注入 + follow-up），不经 SessionService.executeCommandAsEvents 的排队闸——
   * 出队时刻已无活跃执行，且 starting 占位是本 turn 自己的。
   *
   * forwardToAgent 命令（典型 /compact）在渲染器直发路径由前端把原文转普通消息
   * 发送；出队路径没有前端参与，这里等价地把命令原文作为可见消息发给 Agent。
   */
  private async executeQueuedCommandTurn(sessionId: string, turn: PendingTurn): Promise<void> {
    applySessionRuntimePatch(new SessionRepository(this.db), sessionId, turn.runtimePatch)
    const result = await this.commandController.executeCommandAsEvents({
      sessionId,
      message: turn.message,
      ...(turn.runtimePatch != null ? { runtimePatch: turn.runtimePatch } : {}),
      ...(turn.attachments != null ? { attachments: turn.attachments } : {}),
      ...(turn.sessionReferences != null ? { sessionReferences: turn.sessionReferences } : {}),
    })
    if (result.isCommand && result.forwardToAgent === true) {
      await this.sendTurn({
        sessionId,
        message: turn.message,
        ...(turn.runtimePatch ?? {}),
        ...(turn.attachments != null ? { attachments: turn.attachments } : {}),
        ...(turn.sessionReferences != null ? { sessionReferences: turn.sessionReferences } : {}),
      })
    }
  }

  /**
   * 排队命令出队执行失败：IPC 调用早已返回 queued，用户看不到异常，必须把失败
   * 以命令结果事件的形状注入聊天流（与命令成功时的 ✅/❌ 气泡一致），避免排队的
   * 命令无声消失。队列推进由调用方的 finally 兜底，不会卡死后续 turn。
   */
  private handleQueuedCommandFailure(sessionId: string, turn: PendingTurn, error: unknown): void {
    const message = error instanceof Error ? error.message : String(error)
    log.error('queued command turn failed', {
      sessionId,
      message: turn.message,
      error: message,
    })
    const turnId = crypto.randomUUID()
    const eventRepo = new EventRepository(this.db)
    const seq0 = this.eventSequencer.reserve(sessionId, eventRepo, 3)
    const cmdName = turn.message.replace(/^\//, '').split(' ')[0]
    const failureEvents: AgentEvent[] = [
      {
        id: crypto.randomUUID(),
        type: 'user_message',
        sessionId,
        turnId,
        timestamp: new Date().toISOString(),
        seq: seq0,
        content: turn.message,
        ...(turn.attachments != null ? { attachments: turn.attachments } : {}),
      },
      {
        id: crypto.randomUUID(),
        type: 'assistant_message',
        sessionId,
        turnId,
        timestamp: new Date().toISOString(),
        seq: seq0 + 1,
        mode: 'complete',
        content: `❌ **/${cmdName}**\n\n命令执行失败：${message}`,
        provider: 'spark' as const,
        isFinal: true,
      },
      {
        id: crypto.randomUUID(),
        type: 'agent_status',
        sessionId,
        turnId,
        timestamp: new Date().toISOString(),
        seq: seq0 + 2,
        status: 'error',
        message: `/${cmdName} failed`,
      },
    ]
    try {
      persistAndPublishAgentEvents(eventRepo, failureEvents, this.onEvent)
    } catch (persistError) {
      log.error('failed to persist queued command failure events', {
        sessionId,
        turnId,
        error: persistError instanceof Error ? persistError.message : String(persistError),
      })
    }
  }

  private handleQueuedTurnStartFailure(sessionId: string, turn: PendingTurn, error: unknown): void {
    const eventRepo = new EventRepository(this.db)
    const sessionRepo = new SessionRepository(this.db)
    // 启动失败路径不走 settleTurnFinally：这里回收 auto-router 轮次上下文防泄漏。
    // TURN_START_FAILED 归类为 environment（不冻结不重派发），无需消费故障切换。
    this.autoRouterSupervisor.forgetTurn(turn.turnId)
    // startTurn 可能在 executor 注册为 active 后、真正 executeTurn 前的异步预处理阶段失败。
    // 此时若只写错误事件，activeLoops 会一直让 renderer 认为会话仍在运行。
    const activeLoop = this.turnRegistry.executorFor(sessionId)
    if (activeLoop != null) {
      activeLoop.cancel()
      this.turnRegistry.forceRelease(sessionId, turn.turnId)
    }
    this.teamDispatchService?.clearTurn(turn.turnId)
    this.closeTeamMcpHandlesForTurn(turn.turnId)
    const existing = eventRepo.queryBySession({ sessionId, turnId: turn.turnId, limit: 200 }).events
    const eventTypes = new Set(existing.map((item) => item.event_type))
    const hasTerminalStatus = existing.some((item) => {
      if (item.event_type !== 'agent_status') return false
      try {
        const status = (JSON.parse(item.event_json) as { status?: string }).status
        return status === 'completed' || status === 'error' || status === 'cancelled'
      } catch {
        return false
      }
    })
    const message = error instanceof Error ? error.message : String(error)
    const isPlatformCredentialError =
      message.includes('平台模型') ||
      message.includes('平台账户') ||
      message.includes('spark-platform-newapi')
    const base = () => ({
      id: crypto.randomUUID(),
      sessionId,
      turnId: turn.turnId,
      timestamp: new Date().toISOString(),
      seq: 0,
    })
    if (!eventTypes.has('user_message')) {
      this.emitAndPersist(
        sessionId,
        turn.turnId,
        {
          ...base(),
          type: 'user_message',
          content: turn.message,
          ...(turn.attachments ? { attachments: turn.attachments } : {}),
          ...(turn.sessionReferences != null && turn.sessionReferences.length > 0
            ? { sessionReferences: turn.sessionReferences }
            : {}),
          ...pickUserMessagePresentation(turn),
        },
        eventRepo,
      )
    }
    if (!eventTypes.has('agent_error')) {
      this.emitAndPersist(
        sessionId,
        turn.turnId,
        {
          ...base(),
          type: 'agent_error',
          code: isPlatformCredentialError ? 'PLATFORM_CREDENTIAL_UNAVAILABLE' : 'TURN_START_FAILED',
          message,
          retryable: true,
        },
        eventRepo,
      )
    }
    if (!hasTerminalStatus) {
      this.emitAndPersist(
        sessionId,
        turn.turnId,
        {
          ...base(),
          type: 'agent_status',
          status: 'error',
          message: isPlatformCredentialError
            ? '平台模型凭据暂不可用，请在账号中心选择“在本机继续”后重试'
            : 'Queued turn failed to start',
        },
        eventRepo,
      )
    }
    sessionRepo.updateStatus(sessionId, 'error')
    new TurnRequestRepository(this.db).markFailed(turn.turnId, message)
    // stack 一并落日志：同步崩溃类错误（如 undefined.trim()）只有拿到堆栈才能定位。
    log.error('queued turn failed to start', {
      sessionId,
      turnId: turn.turnId,
      error: message,
      ...(error instanceof Error && error.stack != null ? { stack: error.stack } : {}),
    })
  }

  private queueSnapshot(sessionId: string): SessionGetQueueResponse {
    const queue = this.pendingTurns.get(sessionId) ?? []
    const running =
      this.turnRegistry.hasActiveSession(sessionId) ||
      this.turnRegistry.isSessionStarting(sessionId) ||
      this.teamDispatchService?.hasActiveDispatches(sessionId) === true
    return {
      sessionId: sessionId as SessionId,
      running,
      queuedTurns: this.toQueuedTurns(queue),
      paused: running ? null : this.getQueueErrorPauseGate().getPause(sessionId, queue.length),
    }
  }

  private hasActiveSessionExecution(sessionId: string): boolean {
    return (
      this.turnRegistry.hasActiveSession(sessionId) ||
      this.teamDispatchService?.hasActiveDispatches(sessionId) === true
    )
  }

  private handleTeamDispatchActivityChange(sessionId: string): void {
    this.reconcileSessionExecutionStatus(sessionId)
    if (!this.queueSnapshot(sessionId).running) {
      setTimeout(() => this.startNextQueuedTurn(sessionId), 0)
    }
  }

  private reconcileSessionExecutionStatus(sessionId: string): void {
    const snapshot = this.queueSnapshot(sessionId)
    const sessionRepo = new SessionRepository(this.db)
    if (sessionRepo.get(sessionId) == null) return
    if (snapshot.running) {
      sessionRepo.updateStatus(sessionId, 'running')
    } else {
      const deferredTerminalStatus = this.deferredHostTerminalStatus.get(sessionId)
      this.deferredHostTerminalStatus.delete(sessionId)
      if (deferredTerminalStatus === 'error') {
        sessionRepo.updateStatus(sessionId, 'error')
      } else if (sessionRepo.get(sessionId)?.status === 'running') {
        sessionRepo.updateStatus(sessionId, 'idle')
      }
      // 延迟落定的终态在此收口：把运行结果写入 metadata，供侧栏状态筛选消费。
      const outcome = toLastRunOutcome(deferredTerminalStatus)
      if (outcome != null) sessionRepo.patchMetadata(sessionId, { lastRunOutcome: outcome })
    }
    this.onQueueChanged?.(snapshot)
  }

  private updateStatusAfterHostTerminal(
    sessionRepo: SessionRepository,
    sessionId: string,
    status: AgentStatusValue,
  ): void {
    if (this.teamDispatchService?.hasActiveDispatches(sessionId) === true) {
      this.deferredHostTerminalStatus.set(sessionId, status)
      sessionRepo.updateStatus(sessionId, 'running')
      return
    }
    this.deferredHostTerminalStatus.delete(sessionId)
    sessionRepo.updateStatus(sessionId, status === 'error' ? 'error' : 'idle')
    // 运行结果落定到 metadata（completed/cancelled/error；idle 等瞬态保持原值），
    // 供侧栏状态筛选「运行中/已完成/中止」真实生效。
    const outcome = toLastRunOutcome(status)
    if (outcome != null) sessionRepo.patchMetadata(sessionId, { lastRunOutcome: outcome })
  }

  private toQueuedTurns(turns: PendingTurn[]): SessionQueuedTurn[] {
    return turns.map((turn) => ({
      turnId: turn.turnId,
      message: turn.message,
      enqueuedAt: turn.enqueuedAt,
      ...(turn.attachments != null ? { attachments: turn.attachments } : {}),
      ...(turn.sessionReferences != null
        ? {
            sessionReferences: turn.sessionReferences.map((reference) => ({
              sourceSessionId: reference.sourceSessionId as SessionId,
              ...(reference.snapshotSeq !== undefined
                ? { snapshotSeq: reference.snapshotSeq }
                : {}),
            })),
          }
        : {}),
      ...(() => {
        const runtime = pickQueueRuntimeSelection(turn.runtimePatch)
        return runtime == null ? {} : { runtime }
      })(),
      ...pickUserMessagePresentation(turn),
    }))
  }

  private emitQueueChanged(sessionId: string): void {
    this.onQueueChanged?.(this.queueSnapshot(sessionId))
  }

  /**
   * `/approval on|off` 的实现：直接改写会话的 permission_mode（唯一权威），
   * 而不是维护一个会与下拉选择冲突的并行 override 开关。
   *   - off → 完全放行（claude-bypass / codex-full-access）
   *   - on  → 逐次审批（claude-ask / codex-default）
   * 适配器按当前 stored mode 的前缀判断，避免再查 agent 配置。
   * updateSession 会同时持久化并热切换正在运行的 executor。
   */
  applyApprovalToggle(sessionId: string, enabled: boolean): void {
    const sessionRepo = new SessionRepository(this.db)
    const isCodex = isCodexPermissionMode(sessionRepo.get(sessionId)?.permission_mode)
    const mode: SessionPermissionMode = enabled
      ? isCodex
        ? 'codex-default'
        : 'claude-ask'
      : isCodex
        ? 'codex-full-access'
        : 'claude-bypass'
    void this.updateSession({ sessionId, permissionMode: mode }).catch((err) => {
      log.warn(`/approval toggle failed for ${sessionId}: ${String(err)}`)
    })
  }

  private async continueGoalOrQueue(sessionId: string): Promise<void> {
    if (this.disposing) return
    if (
      this.getQueueErrorPauseGate().isBlocked(
        sessionId,
        this.pendingTurns.get(sessionId)?.length ?? 0,
      )
    ) {
      this.emitQueueChanged(sessionId)
      this.schedulePendingQueuesGlobally()
      return
    }
    const goal = new GoalRepository(this.db).getCurrent(sessionId)
    if (goal?.status === 'active') {
      // 仅 spark-loop 由 Spark 泵迭代。codex-native 的目标循环由 codex 侧自驱
      // （features.goals=true），Spark 若每轮 turn 结束都再派发一次 /goal <objective>，
      // 会无限重复派发（codex 不产出 spark-goal-status 块，goal 永远停在 active）。
      // codex-native：单次派发后不再自动续跑，用户消息按普通队列排空。
      if (goal.mode === 'spark-loop') {
        await this.startGoalLoop(sessionId)
        return
      }
    }
    this.startNextQueuedTurn(sessionId)
    // 全局并发上限可能让其他 session 的队列被阻塞；本 turn 结束腾出一个槽位，
    // 扫一遍所有有待发队列的 session，让它们重新尝试调度。
    this.schedulePendingQueuesGlobally()
  }

  /**
   * 全局队列调度：在并发上限内让每个有待发队列的 session 都有机会起跑。
   *
   * startNextQueuedTurn 本身有上限检查（activeLoops.size >= max），所以这里
   * 只是无脑遍历——超限的 session 会在自己的 startNextQueuedTurn 里被挡住并保留队列。
   * 用 setTimeout(0) 避免在 finally 链里同步触发大量 IPC 推送。
   */
  private schedulePendingQueuesGlobally(): void {
    if (this.disposing) return
    if (this.pendingTurns.size === 0) return
    setTimeout(() => {
      if (this.disposing) return
      // 排序保证可预测：按入队时间最早的 turn 优先（FIFO 跨 session 公平）
      const candidates: Array<{ sessionId: string; enqueuedAt: number }> = []
      for (const [sid, queue] of this.pendingTurns.entries()) {
        if (queue.length === 0) continue
        if (this.getQueueErrorPauseGate().isBlocked(sid, queue.length)) continue
        const first = queue[0]
        if (first == null) continue
        candidates.push({ sessionId: sid, enqueuedAt: Date.parse(first.enqueuedAt) || 0 })
      }
      candidates.sort((a, b) => a.enqueuedAt - b.enqueuedAt)
      for (const { sessionId: sid } of candidates) {
        // 必须算上 startingSessions：startNextQueuedTurn 调完后 startingSessions.add 是同步的，
        // 但 activeLoops.set 要等异步 startTurn 内部才发生。只看 activeLoops.size 会让循环
        // 放行全部 candidates——全局上限形同虚设。
        if (this.turnRegistry.inflightSessionCount() >= this.maxConcurrentSessions) break
        this.startNextQueuedTurn(sid)
      }
    }, 0)
  }

  private updateGoalFromAssistantBlock(sessionId: string, content: string): void {
    const repo = new GoalRepository(this.db)
    const goal = repo.getCurrent(sessionId)
    if (goal == null || goal.status !== 'active') return
    const parsed = parseGoalStatusBlock(content)
    if (parsed == null) return
    const nextStatus: GoalStatus | 'continue' | 'blocked' =
      parsed.status === 'completed'
        ? 'completed'
        : parsed.status === 'failed'
          ? 'failed'
          : parsed.status === 'blocked'
            ? 'blocked'
            : 'continue'
    const progressPatch = {
      iteration: goal.progressLog.length + 1,
      phase: parsed.phase,
      status: nextStatus,
      summary: parsed.summary,
      ...(parsed.evidence != null ? { evidence: parsed.evidence } : {}),
      ...(parsed.nextStep != null ? { nextStep: parsed.nextStep } : {}),
    }
    const updated = repo.appendProgress(goal.id, progressPatch) ?? goal
    // 执行连续性（Phase 3B）：迭代结果提交（step committed + checkpoint）——
    // 与 progress append 同边界，预算/失败计数以 progressLog 持久事实为准。
    this.executionSupervisor.onGoalIterationCommitted(
      goal.id,
      progressPatch.iteration,
      parsed.phase,
    )
    this.emitGoalEvent(
      sessionId,
      updated,
      'goal_progress',
      'active',
      parsed.summary,
      {
        phase: parsed.phase,
        ...(parsed.evidence != null ? { evidence: parsed.evidence } : {}),
        ...(parsed.nextStep != null ? { nextStep: parsed.nextStep } : {}),
      },
      undefined,
      'iteration_result',
    )
    if (parsed.status === 'completed') {
      const done = repo.updateStatus(goal.id, 'completed') ?? updated
      this.executionSupervisor.onGoalTerminal(goal.id, 'completed')
      this.emitGoalEvent(sessionId, done, 'goal_completed', 'completed', parsed.summary)
    } else if (parsed.status === 'failed') {
      const failed = repo.updateStatus(goal.id, 'failed', { lastError: parsed.summary }) ?? updated
      this.executionSupervisor.onGoalTerminal(goal.id, 'failed')
      this.emitGoalEvent(sessionId, failed, 'goal_failed', 'failed', parsed.summary)
    } else if (parsed.status === 'blocked') {
      const paused = repo.updateStatus(goal.id, 'paused', { lastError: parsed.summary }) ?? updated
      this.executionSupervisor.onGoalTerminal(goal.id, 'paused')
      this.emitGoalEvent(sessionId, paused, 'goal_paused', 'paused', parsed.summary)
    }
  }

  /**
   * 契约旁路：目标处于 pending_contract 时，从起草 turn 的助手输出里解析 spark-goal-contract，
   * 写入目标契约并 emit goal_contract_proposed（仍保持 pending_contract，等待用户确认）。
   */
  private updateGoalContractFromAssistantBlock(sessionId: string, content: string): void {
    const repo = new GoalRepository(this.db)
    const goal = repo.getCurrent(sessionId)
    if (goal == null || goal.status !== 'pending_contract') return
    const contract = parseGoalContractBlock(content)
    if (contract == null) return
    const updated =
      repo.updateContract(goal.id, {
        successCriteria: contract.successCriteria,
        constraints: contract.constraints,
        validation: contract.validation,
      }) ?? goal
    this.emitGoalEvent(
      sessionId,
      updated,
      'goal_contract_proposed',
      'pending_contract',
      'Acceptance contract proposed; awaiting confirmation',
      {},
      contract,
    )
    log.info('goal gate: contract proposed', {
      sessionId,
      goalId: goal.id,
      criteria: contract.successCriteria.length,
    })
  }

  getGoal(sessionId: string): SessionGoalResponse {
    return { goal: toProtocolGoal(new GoalRepository(this.db).getCurrent(sessionId)) }
  }

  async setGoal(params: {
    sessionId: string
    objective: string
    attachments?: SessionAttachment[]
    successCriteria?: string[]
    constraints?: string[]
    validation?: { commands?: string[]; checklist?: string[] }
    budget?: {
      maxIterations?: number
      maxRuntimeMinutes?: number
      maxBudgetUsd?: number
      maxConsecutiveFailures?: number
      noProgressLimit?: number
    }
    mode?: 'spark-loop' | 'codex-native' | 'auto'
  }): Promise<SessionGoalResponse> {
    const repo = new GoalRepository(this.db)
    const goalAttachments = normalizeTurnAttachments(params.attachments)
    const session = new SessionRepository(this.db).get(params.sessionId)
    const mode =
      params.mode === 'codex-native' ||
      (params.mode === 'auto' && session?.agent_adapter === 'codex')
        ? 'codex-native'
        : 'spark-loop'
    const goal = repo.createOrReplaceActiveGoal({
      sessionId: params.sessionId,
      objective: params.objective.trim(),
      successCriteria: params.successCriteria ?? [],
      constraints: params.constraints ?? [],
      validation: params.validation ?? {},
      // 默认不设轮次上限（对齐 Codex 等主流「模型自驱完成」）：目标自决跑到完成，
      // 仅保留连续失败/无进展两类卡死熔断；显式传入 budget 时按调用方配置生效。
      budget: params.budget ?? { maxConsecutiveFailures: 3, noProgressLimit: 3 },
      mode,
    })
    // /goal 命令走 executeCommandAsEvents，不经过 dispatchTurn 的首轮标题派生与
    // firstTurnTitleContext 捕获——goal 会话的 LLM 标题精炼在此主动补挂一次
    //（fire-and-forget；标题已被手动改名时由 refineSessionTitleAsync 内部守卫拦截）。
    void this.refineGoalSessionTitleAsync(params.sessionId, goal.objective)
    // 验收门槛（Gate）：spark-loop 且未显式提供验收标准时，先起草一份待确认契约，
    // 不直接起跑——目标进入 pending_contract，跑一次起草 turn 产出 spark-goal-contract 块，
    // 由 updateGoalContractFromAssistantBlock 解析并 emit goal_contract_proposed，等待用户 /goal confirm。
    const needsContract = mode === 'spark-loop' && (params.successCriteria?.length ?? 0) === 0
    if (needsContract) {
      const pending = repo.updateStatus(goal.id, 'pending_contract') ?? goal
      this.emitGoalEvent(
        params.sessionId,
        pending,
        'goal_contract_drafting',
        'pending_contract',
        'Drafting acceptance contract for confirmation',
      )
      log.info('goal gate: drafting contract', { sessionId: params.sessionId, goalId: goal.id })
      const draftTurnId = crypto.randomUUID()
      await this.startTurn(
        params.sessionId,
        draftTurnId,
        buildGoalContractDraftPrompt(pending.objective),
        GOAL_CONTRACT_DRAFT_TURN_PRESENTATION,
        this.goalSyntheticTurnRuntimePatch(params.sessionId),
        undefined,
        undefined,
        goalAttachments,
      )
      return { goal: toProtocolGoal(repo.getCurrent(params.sessionId)) }
    }
    this.emitGoalEvent(params.sessionId, goal, 'goal_started', 'active', 'Goal started')
    await this.startGoalLoop(params.sessionId, goalAttachments)
    return { goal: toProtocolGoal(goal) }
  }

  /**
   * 确认验收契约：把 pending_contract 目标转为 active 并启动循环。
   * 可选传入用户编辑后的契约（CLI MVP 不传，直接确认起草稿）。
   * 契约缺少 successCriteria 时拒绝启动、保持 pending_contract。
   */
  async confirmGoalContract(params: {
    sessionId: string
    contract?: {
      successCriteria?: string[]
      constraints?: string[]
      validation?: { commands?: string[]; checklist?: string[] }
    }
  }): Promise<SessionGoalResponse> {
    const repo = new GoalRepository(this.db)
    const goal = repo.getCurrent(params.sessionId)
    if (goal == null || goal.status !== 'pending_contract') return { goal: toProtocolGoal(goal) }
    if (params.contract != null) repo.updateContract(goal.id, params.contract)
    const refreshed = repo.getCurrent(params.sessionId) ?? goal
    if (refreshed.successCriteria.length === 0) {
      // 契约不完整，拒绝起跑，保持待确认
      log.warn('goal gate: confirm rejected (no success criteria)', {
        sessionId: params.sessionId,
        goalId: refreshed.id,
      })
      return { goal: toProtocolGoal(refreshed) }
    }
    const activated = repo.updateStatus(refreshed.id, 'active') ?? refreshed
    this.emitGoalEvent(
      params.sessionId,
      activated,
      'goal_started',
      'active',
      'Goal confirmed and started',
    )
    log.info('goal gate: contract confirmed, starting loop', {
      sessionId: params.sessionId,
      goalId: activated.id,
    })
    await this.startGoalLoop(params.sessionId)
    return { goal: toProtocolGoal(activated) }
  }

  /** 拒绝验收契约：清除 pending_contract 目标。 */
  async rejectGoalContract(params: { sessionId: string }): Promise<SessionGoalResponse> {
    const repo = new GoalRepository(this.db)
    const goal = repo.getCurrent(params.sessionId)
    if (goal == null || goal.status !== 'pending_contract') return { goal: toProtocolGoal(goal) }
    this.turnRegistry.executorFor(params.sessionId)?.cancel()
    const cleared = repo.clearCurrent(params.sessionId)
    this.emitGoalEvent(
      params.sessionId,
      cleared ?? goal,
      'goal_cleared',
      'cleared',
      'Acceptance contract rejected; goal cleared',
    )
    log.info('goal gate: contract rejected, cleared', { sessionId: params.sessionId })
    return { goal: toProtocolGoal(cleared) }
  }

  async controlGoal(params: {
    sessionId: string
    action: 'pause' | 'resume' | 'clear' | 'complete' | 'confirm' | 'reject'
    summary?: string
  }): Promise<SessionGoalResponse> {
    const repo = new GoalRepository(this.db)
    const goal = repo.getCurrent(params.sessionId)
    if (goal == null) return { goal: null }
    // 契约确认/拒绝复用 goal-control 通道，渲染端内联契约卡片按钮直接调用。
    if (params.action === 'confirm') {
      return this.confirmGoalContract({ sessionId: params.sessionId })
    }
    if (params.action === 'reject') {
      return this.rejectGoalContract({ sessionId: params.sessionId })
    }
    if (params.action === 'pause') {
      const updated = repo.updateStatus(goal.id, 'paused')
      this.executionSupervisor.onGoalTerminal(goal.id, 'paused')
      this.emitGoalEvent(
        params.sessionId,
        updated ?? goal,
        'goal_paused',
        'paused',
        params.summary ?? 'Goal paused',
      )
      return { goal: toProtocolGoal(updated) }
    }
    if (params.action === 'resume') {
      // 从预算/熔断停机恢复时显式说明「开启新周期」，否则时间线上只有一次停机 + 后续
      // 迭代，用户无法判断之前触顶的预算为何重新可用。
      const budgetStopped = goal.status === 'stopped_by_budget'
      const updated = repo.updateStatus(goal.id, 'active')
      this.emitGoalEvent(
        params.sessionId,
        updated ?? goal,
        'goal_resumed',
        'active',
        params.summary ??
          (budgetStopped ? 'Goal resumed with a fresh budget cycle' : 'Goal resumed'),
      )
      await this.startGoalLoop(params.sessionId)
      return { goal: toProtocolGoal(updated) }
    }
    if (params.action === 'complete') {
      const updated = repo.updateStatus(goal.id, 'completed')
      this.executionSupervisor.onGoalTerminal(goal.id, 'completed')
      this.emitGoalEvent(
        params.sessionId,
        updated ?? goal,
        'goal_completed',
        'completed',
        params.summary ?? 'Goal completed',
      )
      return { goal: toProtocolGoal(updated) }
    }
    this.turnRegistry.executorFor(params.sessionId)?.cancel()
    const updated = repo.clearCurrent(params.sessionId)
    this.executionSupervisor.onGoalTerminal(goal.id, 'cleared')
    this.emitGoalEvent(
      params.sessionId,
      updated ?? goal,
      'goal_cleared',
      'cleared',
      params.summary ?? 'Goal cleared',
    )
    return { goal: toProtocolGoal(updated) }
  }

  /**
   * 累计目标暂停时长（ms）：按 goal_paused → goal_resumed 事件配对求和。
   * 未闭合的暂停（当前仍处于 paused）计到当前时刻。事件按 goalId 过滤，
   * 同会话旧目标的暂停不计入新目标。
   * sinceMs 传预算周期起点时只累计该时刻之后的暂停（跨周期的暂停按边界裁剪），
   * 默认 0 即全量累计，与旧行为一致。
   */
  private computeGoalPausedMs(sessionId: string, goal: StoredSessionGoal, sinceMs = 0): number {
    try {
      const eventRepo = new EventRepository(this.db)
      const collectTimestamps = (eventType: string): number[] =>
        eventRepo
          .queryBySession({ sessionId, eventType, limit: 1000 })
          .events.flatMap((row) => {
            try {
              const parsed = JSON.parse(row.event_json) as { goalId?: unknown; timestamp?: unknown }
              if (parsed.goalId !== goal.id || typeof parsed.timestamp !== 'string') return []
              const ts = Date.parse(parsed.timestamp)
              return Number.isFinite(ts) ? [ts] : []
            } catch {
              return []
            }
          })
          .sort((a, b) => a - b)
      const pauses = collectTimestamps('goal_paused')
      if (pauses.length === 0) return 0
      const resumes = collectTimestamps('goal_resumed')
      let pausedMs = 0
      for (const pauseTs of pauses) {
        const resumeIdx = resumes.findIndex((resumeTs) => resumeTs >= pauseTs)
        const endTs = resumeIdx === -1 ? Date.now() : resumes[resumeIdx]!
        if (resumeIdx !== -1) resumes.splice(resumeIdx, 1)
        pausedMs += Math.max(0, endTs - Math.max(pauseTs, sinceMs))
        if (resumeIdx === -1) break
      }
      return Math.max(0, pausedMs)
    } catch {
      // 事件查询失败（旧测试 double 等）按无暂停处理，保持向后兼容。
      return 0
    }
  }

  private getGoalLoopBudgetStopSummary(
    sessionId: string,
    goal: StoredSessionGoal,
    cycleStartMs: number,
  ): string | null {
    const budget = goal.budget ?? {}
    // 预算按「周期」结算（周期起点由调用方经 getGoalBudgetCycleStartMs 算出）：停机不是
    // 死刑——停机后用户「继续」即开启新周期（轮次/时长/成本/熔断都重新起算），否则
    // startGoalLoop 会立刻被同一条件再次停车，目标只能清除重建。暂停→恢复不算新周期，
    // 这类目标周期起点仍是 createdAt，与旧行为一致。
    const cycleProgressLog = goal.progressLog.filter((entry) =>
      isGoalProgressEntryInBudgetCycle(entry, cycleStartMs),
    )
    // maxIterations 未设置时不再按轮次停车：完成判定交给模型自驱（或由
    // maxConsecutiveFailures / noProgressLimit 卡死熔断兜底）；显式设置仍生效。
    if (
      budget.maxIterations != null &&
      budget.maxIterations > 0 &&
      cycleProgressLog.length >= budget.maxIterations
    ) {
      return `Goal stopped after ${budget.maxIterations} iterations.`
    }

    if (budget.maxBudgetUsd != null && Number.isFinite(budget.maxBudgetUsd)) {
      try {
        // 预算只统计目标自身当前周期的消耗，不含目标开始前的会话聊天；
        // createdAt 不可解析时保持旧口径（createdAt 原值），不让预算判定失效。
        const ledger = new UsageLedgerRepository(this.db)
        const usage =
          typeof ledger.getSessionUsageSince === 'function'
            ? ledger.getSessionUsageSince(
                sessionId,
                cycleStartMs > 0 ? new Date(cycleStartMs).toISOString() : goal.createdAt,
              )
            : ledger.getSessionUsage(sessionId)
        if (usage.totalCostUsd >= budget.maxBudgetUsd) {
          return `Goal stopped after reaching budget limit: $${usage.totalCostUsd.toFixed(4)} >= $${budget.maxBudgetUsd.toFixed(4)}.`
        }
      } catch {
        // Older test doubles or partially migrated databases may not expose the ledger yet.
      }
    }

    if (budget.maxRuntimeMinutes != null && Number.isFinite(budget.maxRuntimeMinutes)) {
      if (cycleStartMs > 0) {
        // 运行时长只累计当前周期，并排除周期内的暂停：goal_paused → goal_resumed 的
        // 间隔不计入，否则暂停一小时会直接吃掉 maxRuntimeMinutes 的全部额度。
        const pausedMs = this.computeGoalPausedMs(sessionId, goal, cycleStartMs)
        const activeMinutes = (Date.now() - cycleStartMs - pausedMs) / 60_000
        if (activeMinutes >= budget.maxRuntimeMinutes) {
          const pausedMinutes = pausedMs / 60_000
          const pausedNote =
            pausedMinutes >= 0.05 ? ` (excludes ${pausedMinutes.toFixed(1)} minutes paused)` : ''
          return `Goal stopped after reaching runtime limit: ${activeMinutes.toFixed(1)} active minutes${pausedNote} >= ${budget.maxRuntimeMinutes} minutes.`
        }
      }
    }

    if (budget.maxConsecutiveFailures != null && budget.maxConsecutiveFailures > 0) {
      const trailingFailures = this.countTrailingFailureLikeGoalProgress(cycleProgressLog)
      if (trailingFailures >= budget.maxConsecutiveFailures) {
        return `Goal stopped after ${trailingFailures} consecutive failed or blocked iterations.`
      }
    }

    if (budget.noProgressLimit != null && budget.noProgressLimit > 0) {
      const trailingNoProgress =
        this.countTrailingContinueEntriesWithoutProgressEvidence(cycleProgressLog)
      if (trailingNoProgress >= budget.noProgressLimit) {
        return `Goal stopped after ${trailingNoProgress} consecutive iterations without progress evidence.`
      }
    }

    return null
  }

  /**
   * 当前预算周期起点（ms）：目标创建时刻，或最近一次 goal_resumed 时刻。
   * 只有「预算/熔断停机之后的第一次继续」才开启新周期：暂停 → 恢复属于同一运行周期，
   * 不能借它重置预算（maxRuntimeMinutes「排除暂停时长但继续累计」的语义正建立在这点上）。
   * 事件来源与 computeGoalPausedMs 同源，并按 goalId 过滤（同会话旧目标的事件不计入）；
   * 事件读取失败（旧库、测试 double）按「未停机过」处理，保持向后兼容；
   * createdAt 不可解析时回落到 0，调用方据此保持旧口径而不是让预算判定失效。
   */
  private getGoalBudgetCycleStartMs(sessionId: string, goal: StoredSessionGoal): number {
    const createdMs = Date.parse(goal.createdAt)
    const fallbackMs = Number.isFinite(createdMs) ? createdMs : 0
    try {
      const eventRepo = new EventRepository(this.db)
      const collectTimestamps = (eventType: string): number[] =>
        eventRepo
          .queryBySession({ sessionId, eventType, limit: 1000 })
          .events.flatMap((row) => {
            try {
              const parsed = JSON.parse(row.event_json) as { goalId?: unknown; timestamp?: unknown }
              if (parsed.goalId !== goal.id || typeof parsed.timestamp !== 'string') return []
              const ts = Date.parse(parsed.timestamp)
              return Number.isFinite(ts) ? [ts] : []
            } catch {
              return []
            }
          })
          .sort((a, b) => a - b)
      let cycleStartMs = fallbackMs
      const resumes = collectTimestamps('goal_resumed')
      for (const stopTs of collectTimestamps('goal_budget_stopped')) {
        const nextResume = resumes.find((resumeTs) => resumeTs > stopTs)
        if (nextResume != null) cycleStartMs = Math.max(cycleStartMs, nextResume)
      }
      return cycleStartMs
    } catch {
      return fallbackMs
    }
  }

  private countTrailingFailureLikeGoalProgress(progressLog: GoalProgressEntry[]): number {
    let count = 0
    for (let index = progressLog.length - 1; index >= 0; index -= 1) {
      const status = progressLog[index]?.status
      if (status !== 'failed' && status !== 'blocked' && status !== 'paused') break
      count += 1
    }
    return count
  }

  private countTrailingContinueEntriesWithoutProgressEvidence(
    progressLog: GoalProgressEntry[],
  ): number {
    let count = 0
    for (let index = progressLog.length - 1; index >= 0; index -= 1) {
      const entry = progressLog[index]
      if (entry == null || entry.status !== 'continue') break
      if (this.hasGoalProgressEvidence(entry)) break
      if (this.hasGoalProgressNextStepChanged(progressLog, index)) break
      count += 1
    }
    return count
  }

  private hasGoalProgressEvidence(entry: GoalProgressEntry): boolean {
    if ((entry.evidence?.length ?? 0) > 0) return true
    if (entry.validation != null && Object.keys(entry.validation).length > 0) return true
    return false
  }

  private hasGoalProgressNextStepChanged(progressLog: GoalProgressEntry[], index: number): boolean {
    const current = progressLog[index]?.nextStep?.trim() ?? ''
    const previous = index > 0 ? (progressLog[index - 1]?.nextStep?.trim() ?? '') : ''
    return current !== previous
  }

  private stopGoalLoopByBudget(
    repo: GoalRepository,
    sessionId: string,
    goal: StoredSessionGoal,
    summary: string,
  ): void {
    const stopped = repo.updateStatus(goal.id, 'stopped_by_budget') ?? goal
    this.executionSupervisor.onGoalTerminal(goal.id, 'stopped_by_budget')
    this.emitGoalEvent(sessionId, stopped, 'goal_budget_stopped', 'stopped_by_budget', summary)
    // 预算停止发生在 startGoalLoop 内（continueGoalOrQueue 派发它后直接 return），
    // 若队列还压着 goal 运行期间排队的用户消息，没有任何后续泵会来排空——
    // 补一次常规起跑让遗留消息按普通 turn 执行（startNextQueuedTurn 自带全部门闩）。
    setTimeout(() => this.startNextQueuedTurn(sessionId), 0)
  }

  /**
   * 排空 goal 运行期间排队的用户插话，注入下一轮迭代 prompt（P0-2 反饥饿）。
   *
   * 只内联「纯文本用户消息」：不带附件/skill/会话参考/mention 的 turn。Composer
   * 每条消息携带完整运行时快照；仅当 Agent/adapter/权限/模式/推理档位与当前
   * 会话相同，才仍视为纯文本等价。排空时允许最后一条 provider/model/CLI 选择
   * 对下一轮迭代生效；stable 字段确有变化或含 skillIds 时保留到目标结束后执行。
   * 被内联的 turn：emit user_message 保留时间线可见性 + turn_requests 标记 completed。
   */
  private drainQueuedUserTurnsForGoalIteration(sessionId: string): string[] {
    const queue = this.pendingTurns.get(sessionId)
    if (queue == null || queue.length === 0) return []
    const requestRepo = new TurnRequestRepository(this.db)
    const eventRepo = new EventRepository(this.db)
    const sessionRepo = new SessionRepository(this.db)
    const currentSession = sessionRepo.get(sessionId)
    const currentRuntime: SessionRuntimePatch =
      currentSession == null ? {} : captureGoalDrainableRuntimeBaseline(currentSession)
    const remaining: PendingTurn[] = []
    const drainedMessages: string[] = []
    let drainedCount = 0
    let latestRuntimeSelection: SessionRuntimePatch | null = null
    for (const turn of queue) {
      const runtimeOnlyPatch = pickGoalDrainableRuntimeSelection(turn.runtimePatch, currentRuntime)
      const isPlainUserTurn =
        turn.isTeamDispatchAutoContinuation !== true &&
        // 命令 turn 必须留给 startNextQueuedTurn 出队执行：内联进迭代 prompt 会把
        // "/xxx" 当作用户插话文本发给 Agent，命令本身永远不会执行。
        turn.isCommandTurn !== true &&
        turn.userMessageVisibility !== 'hidden' &&
        (turn.attachments == null || turn.attachments.length === 0) &&
        turn.skillId == null &&
        runtimeOnlyPatch !== false &&
        (turn.sessionReferences == null || turn.sessionReferences.length === 0) &&
        turn.mentionAgentId == null &&
        turn.message.trim().length > 0
      // 超出单轮注入上限的纯文本消息留在队列（下一轮迭代再排空），避免撑爆迭代 prompt。
      if (!isPlainUserTurn || drainedCount >= GOAL_SUPPLEMENTARY_MESSAGE_MAX_COUNT) {
        remaining.push(turn)
        continue
      }
      drainedCount += 1
      if (runtimeOnlyPatch != null) latestRuntimeSelection = runtimeOnlyPatch
      drainedMessages.push(truncateGoalSupplementaryMessage(turn.message))
      // 时间线上仍要呈现用户发过这条消息：以原 turnId emit user_message，
      // 紧随其后的 goal 迭代 turn 会给出回应，不会留下无终态的悬挂 turn 预期。
      this.emitAndPersist(
        sessionId,
        turn.turnId,
        {
          id: crypto.randomUUID(),
          type: 'user_message',
          sessionId,
          turnId: turn.turnId,
          timestamp: new Date().toISOString(),
          seq: 0,
          content: turn.message,
        },
        eventRepo,
      )
      // 消息已被迭代消费，持久化请求闭环为 completed（durable=true 才有对应行，
      // cancel/markCompleted 都是无则 no-op）。
      try {
        requestRepo.markCompleted(turn.turnId)
      } catch {
        // 测试 double 或旧库可能没有对应行；闭环失败不影响迭代注入。
      }
    }
    if (drainedCount === 0) return []
    if (remaining.length === 0) this.pendingTurns.delete(sessionId)
    else this.pendingTurns.set(sessionId, remaining)
    // 用户在插话里切换了 provider/model/CLI：以最后一条安全快照为准写入会话运行时，
    // 让紧随其后的迭代 turn（goalSyntheticTurnRuntimePatch 读会话快照）真正用上新选择。
    if (latestRuntimeSelection != null) {
      applySessionRuntimePatch(sessionRepo, sessionId, latestRuntimeSelection)
    }
    this.emitQueueChanged(sessionId)
    log.info('goal loop: drained queued user messages into iteration', {
      sessionId,
      drainedCount,
      remainingQueued: remaining.length,
    })
    return drainedMessages
  }

  /**
   * goal 合成 turn（契约起草/迭代）由服务端自发派发，不像普通 turn 那样携带
   * 渲染端 runtimePatch，provider 解析会落到 Agent 自身绑定——出现「UI 选了 A，
   * goal turn 却跑 Agent 绑定的 B」（codex 会话绑到 anthropic 端点时直接 404 失败）。
   * 这里显式继承会话当前运行时选择（= 用户最近一次 UI 选择，由普通 turn 的
   * runtimePatch / updateSession 持久化），与普通 turn 的 explicit patch 语义对齐。
   * 团队会话例外：Host Agent 配置是既定路由语义，不继承会话快照。
   */
  private goalSyntheticTurnRuntimePatch(sessionId: string): SessionRuntimePatch | undefined {
    const session = new SessionRepository(this.db).get(sessionId)
    if (session == null) return undefined
    if (readSessionTeamConfig(session)?.enabled === true) return undefined
    const providerProfileId = session.provider_profile_id?.trim()
    const modelId = session.model_id?.trim()
    const patch: SessionRuntimePatch = {}
    if (providerProfileId != null && providerProfileId.length > 0) {
      patch.providerProfileId = providerProfileId
    }
    if (modelId != null && modelId.length > 0) patch.modelId = modelId
    patch.cliSparkOverride = getCliSparkOverrideFromMetadata(session.metadata_json)
    return Object.keys(patch).length > 0 ? patch : undefined
  }

  private async startGoalLoop(sessionId: string, attachments?: SessionAttachment[]): Promise<void> {
    const repo = new GoalRepository(this.db)
    const goal = repo.getCurrent(sessionId)
    if (goal == null || goal.status !== 'active') return
    if (this.hasActiveSessionExecution(sessionId)) return
    // [queue-pause] 错误暂停闸门（与 continueGoalOrQueue 同一约定）：暂停期间既不泵
    // 迭代也不排空队列。startGoalLoop 有绕过 continueGoalOrQueue 的直连调用方
    //（重启 goal 自动恢复、恢复委托 resumeGoalLoop、goal CRUD），若不设闸，
    // drainQueuedUserTurnsForGoalIteration 会把暂停中的排队消息静默注入迭代 prompt，
    // 绕过用户「重试/跳过」决策，暂停态也随队列被排空而失效。暂停解除后由
    // continueGoalOrQueue → startGoalLoop 自然恢复泵送，goal 不丢失。
    if (
      this.getQueueErrorPauseGate().isBlocked(
        sessionId,
        this.pendingTurns.get(sessionId)?.length ?? 0,
      )
    ) {
      log.info('[queue-pause] goal loop pump deferred: queue error pause active', { sessionId })
      this.emitQueueChanged(sessionId)
      return
    }
    // 预算周期起点（创建或最近一次「继续」）在一次泵运行内只解析一次：停车判定与迭代
    // prompt 的轮次口径必须同源，否则两者会给出互相矛盾的轮次。
    const cycleStartMs = this.getGoalBudgetCycleStartMs(sessionId, goal)
    const cycleIterations =
      goal.progressLog.filter((entry) => isGoalProgressEntryInBudgetCycle(entry, cycleStartMs))
        .length + 1
    const budgetStopSummary = this.getGoalLoopBudgetStopSummary(sessionId, goal, cycleStartMs)
    if (budgetStopSummary != null) {
      log.warn('goal loop: stopped by budget', { sessionId, goalId: goal.id })
      this.stopGoalLoopByBudget(repo, sessionId, goal, budgetStopSummary)
      return
    }
    log.info('goal loop: iteration', {
      sessionId,
      iteration: goal.progressLog.length + 1,
      cycleIteration: cycleIterations,
      budgetCycleStartMs: cycleStartMs,
    })
    const turnId = crypto.randomUUID()
    const goalAttachments = attachments ?? this.findGoalSourceAttachments(sessionId, goal.objective)
    const supplementaryUserMessages = this.drainQueuedUserTurnsForGoalIteration(sessionId)
    const prompt = buildGoalIterationPrompt(goal, supplementaryUserMessages, cycleStartMs)
    // 执行连续性（Phase 3B）：goal 根 Run 建档 + 本轮迭代 step（stableKey=
    // goal_iteration:N，崩溃重启后迭代水位可从 step/progressLog 恢复，§11.1），
    // 并为迭代 turn 建 kind=turn Run —— 否则迭代内工具副作用没有信封归属。
    if (this.executionSupervisor.config.enabled) {
      const goalSession = new SessionRepository(this.db).get(sessionId)
      const goalRuntime =
        goalSession != null
          ? this.resolveContinuityRuntimeKind(
              normalizeAgentAdapter(goalSession.agent_adapter as AgentAdapterKind | null),
            )
          : 'claude'
      this.executionSupervisor.ensureGoalRun({
        goalId: goal.id,
        sessionId,
        objective: goal.objective,
        mode: goal.mode,
      })
      this.executionSupervisor.ensureTurnRun({
        turnId,
        sessionId,
        runtimeKind: goalRuntime,
      })
      this.executionSupervisor.onTurnStarted(turnId)
      this.executionSupervisor.onGoalIterationStarted(goal.id, goal.progressLog.length + 1, turnId)
    }
    // 启动只发事件、不写 progressLog：真实进度条目唯一来源是 turn 结束时解析的
    // spark-goal-status 块。此前每轮先 append 一条固定 nextStep 的"启动占位条目"，
    // 导致 progressLog 每轮 +2——迭代计数双倍（maxIterations 减半生效）、
    // noProgress 检测被占位文案隔断而几乎永远不触发、迭代 prompt 的进度摘要混入噪音。
    this.emitGoalEvent(
      sessionId,
      goal,
      'goal_progress',
      'active',
      `Started iteration ${goal.progressLog.length + 1}`,
      { phase: 'review', iteration: goal.progressLog.length + 1 },
      undefined,
      'iteration_start',
    )
    await this.startTurn(
      sessionId,
      turnId,
      prompt,
      GOAL_ITERATION_TURN_PRESENTATION,
      this.goalSyntheticTurnRuntimePatch(sessionId),
      undefined,
      undefined,
      goalAttachments,
    )
  }

  private findGoalSourceAttachments(
    sessionId: string,
    objective: string,
  ): SessionAttachment[] | undefined {
    try {
      const rows = new EventRepository(this.db).queryBySession({
        sessionId,
        eventType: 'user_message',
        limit: 200,
      }).events
      const expectedMessage = `/goal ${objective}`
      for (const row of rows) {
        const event = JSON.parse(row.event_json) as {
          content?: unknown
          attachments?: SessionAttachment[]
        }
        if (event.content !== expectedMessage || event.attachments == null) continue
        return normalizeTurnAttachments(event.attachments)
      }
    } catch {
      // Historical sessions and old test doubles may not expose command attachments.
    }
    return undefined
  }

  private emitGoalEvent(
    sessionId: string,
    goal: StoredSessionGoal,
    type:
      | 'goal_started'
      | 'goal_progress'
      | 'goal_paused'
      | 'goal_resumed'
      | 'goal_completed'
      | 'goal_failed'
      | 'goal_cleared'
      | 'goal_budget_stopped'
      | 'goal_contract_drafting'
      | 'goal_contract_proposed',
    status: GoalStatus,
    summary: string,
    extra: Partial<GoalProgressEntry> = {},
    proposedContract?: ProposedGoalContract,
    progressKind?: 'iteration_start' | 'iteration_result',
  ): void {
    const eventRepo = new EventRepository(this.db)
    const turnId = crypto.randomUUID()
    this.emitAndPersist(
      sessionId,
      turnId,
      {
        id: crypto.randomUUID(),
        type,
        sessionId,
        turnId,
        timestamp: new Date().toISOString(),
        seq: 0,
        goalId: goal.id,
        objective: goal.objective,
        status,
        ...(extra.iteration != null
          ? { iteration: extra.iteration }
          : { iteration: goal.progressLog.length }),
        summary,
        ...(extra.phase != null ? { phase: extra.phase } : {}),
        ...(extra.evidence != null ? { evidence: extra.evidence } : {}),
        ...(extra.nextStep != null ? { nextStep: extra.nextStep } : {}),
        ...(extra.validation != null ? { validation: extra.validation } : {}),
        ...(proposedContract != null ? { proposedContract } : {}),
        ...(progressKind != null ? { progressKind } : {}),
        budget: goal.budget as Record<string, unknown>,
      },
      eventRepo,
    )
  }

  /**
   * 为指定 session 设置临时的 maxTurnIterations 上限。
   * 用于 UI「调高迭代上限」按钮 / `/setiter` 命令。
   * 传入 null 清除 override。
   */
  setMaxIterations(sessionId: string, max: number | null): void {
    if (max == null) {
      this.iterationOverrides.delete(sessionId)
      return
    }
    if (!Number.isFinite(max) || max < 1 || max > 1000) {
      throw new Error(`maxTurnIterations must be 1~1000, got ${max}`)
    }
    this.iterationOverrides.set(sessionId, Math.floor(max))
  }

  async cancelTurn(
    sessionId: string,
    expectedTurnId?: string,
  ): Promise<{ cancelled: boolean; turnId?: string }> {
    if (expectedTurnId != null) {
      const loop = this.turnRegistry.executorFor(sessionId)
      const startingTurnId = this.turnRegistry.getStartingTurnId(sessionId)
      const eventRepo = new EventRepository(this.db)
      const activeTurnId =
        loop != null
          ? (this.turnRegistry.runningTurnId(sessionId) ??
            getLatestTurnIdFromEvents(eventRepo, sessionId))
          : startingTurnId
      if (activeTurnId !== expectedTurnId) return { cancelled: false }
    }
    this.resetTeamDispatchAutoContinuation(sessionId)
    const removedQueuedContinuation = this.removeQueuedTeamDispatchAutoContinuations(sessionId)
    const loop = this.turnRegistry.executorFor(sessionId)
    const startingTurnId = this.turnRegistry.getStartingTurnId(sessionId)
    const eventRepo = new EventRepository(this.db)
    const activeTurnId =
      loop != null
        ? (this.turnRegistry.runningTurnId(sessionId) ??
          getLatestTurnIdFromEvents(eventRepo, sessionId))
        : null
    const cancelledTurnId = activeTurnId ?? startingTurnId
    const wasAlreadyCancelled =
      cancelledTurnId != null && this.turnRegistry.isTurnCancelled(cancelledTurnId)
    if (cancelledTurnId != null && !wasAlreadyCancelled) {
      this.turnRegistry.markTurnCancelled(cancelledTurnId)
    }
    this.stopComputerUseSession(sessionId)
    this.pendingPlanApprovals.delete(sessionId)
    // 先取消挂起的 approval（如果 agent 正卡在用户审批弹窗上）
    this.onApprovalCancel?.(sessionId)
    // 只取消**本会话**进行中的 team dispatch（连同其 member 执行器）。
    // 这里曾经是 cancelAll()，会把其他会话正在跑的团队协作一并打断。
    const cancelledTeamDispatches = this.teamDispatchService?.cancelBySession(sessionId) ?? 0
    if (loop == null) {
      if (startingTurnId != null) {
        if (!wasAlreadyCancelled) {
          this.emitAndPersist(
            sessionId,
            startingTurnId,
            createUserCancelledTurnEvent(sessionId, startingTurnId),
            eventRepo,
          )
        }
        const startingRepo = new SessionRepository(this.db)
        startingRepo.updateStatus(sessionId, 'idle')
        // 尚未起跑的 turn 被取消同样按 cancelled 收口（与补发的 cancelled 事件一致）。
        startingRepo.patchMetadata(sessionId, { lastRunOutcome: 'cancelled' })
        this.emitQueueChanged(sessionId)
        return { cancelled: true, turnId: startingTurnId }
      }
      if (cancelledTeamDispatches > 0) {
        const dispatchRepo = new SessionRepository(this.db)
        dispatchRepo.updateStatus(sessionId, 'idle')
        // 团队派发被取消按 cancelled 收口（与补发的 cancelled 事件一致）。
        dispatchRepo.patchMetadata(sessionId, { lastRunOutcome: 'cancelled' })
        this.emitQueueChanged(sessionId)
        return { cancelled: true }
      }
      if (removedQueuedContinuation) {
        this.emitQueueChanged(sessionId)
        return { cancelled: true }
      }
      // UI 可能仍依据持久化 running / 历史 agent_status 显示停止按钮，但内存执行
      // 已不存在。把这次停止视为成功收口，补齐断流终态并复位，而不是误报
      // “没有运行中的任务”。真实 starting/executor/Team dispatch 已由前面分支保护。
      const zombie = this.reconcileZombieRunningSession(sessionId)
      if (zombie.reconciled) return { cancelled: true }
      this.emitQueueChanged(sessionId)
      return { cancelled: false }
    }
    const turnId = activeTurnId ?? getLatestTurnIdFromEvents(eventRepo, sessionId)
    this.turnRegistry.markTurnCancelled(turnId)
    loop.cancel()
    this.turnRegistry.forceRelease(sessionId, turnId)
    const sessionRepo = new SessionRepository(this.db)
    this.emitAndPersist(
      sessionId,
      turnId,
      createUserCancelledTurnEvent(sessionId, turnId),
      eventRepo,
    )
    sessionRepo.updateStatus(sessionId, 'idle')
    // 用户停止按 cancelled 收口（与补发的 cancelled 事件一致），
    // 否则重启后「中止」筛选读不到该会话的终态。
    sessionRepo.patchMetadata(sessionId, { lastRunOutcome: 'cancelled' })
    // 终止当前任务后，自动执行队列中的下一个任务
    this.startNextQueuedTurn(sessionId)
    return { cancelled: true, turnId }
  }

  /**
   * 用户拒绝当前会话的待审批计划（plan_proposed）。
   *
   * 与 cancelTurn 不同：这是针对 plan 审批的精准操作，**不会**触发全局的
   * teamDispatchService.cancelAll()，因此不会误伤其他会话进行中的 team 协作。
   *
   * 行为：
   *   1. 解除该会话的 plan 审批闸门（pendingPlanApprovals），让被阻塞的排队 turn
   *      恢复自动起跑——无需用户先手动发一条消息。
   *   2. 写入一条持久化的 plan_rejected 标记（归到该计划所属 turn），使历史回放
   *      （切换/重开会话）时能据此清空待审批态，避免已拒绝的计划重新弹出审批面板。
   */
  rejectPlan(sessionId: string): { rejected: boolean } {
    const wasPending = this.pendingPlanApprovals.has(sessionId)
    this.pendingPlanApprovals.delete(sessionId)
    if (!wasPending) return { rejected: false }

    const eventRepo = new EventRepository(this.db)
    // 把 plan_rejected 归到最近一条 plan_proposed 所在 turn，确保两者总是一起被
    // queryRenderableTurns 加载，回放时 MessageBuilder 才能可靠地清空待审批态。
    const latestPlan = eventRepo.getLatestByType(sessionId, 'plan_proposed')
    const turnId = latestPlan?.turn_id ?? crypto.randomUUID()
    this.emitAndPersist(
      sessionId,
      turnId,
      {
        id: crypto.randomUUID(),
        type: 'plan_rejected',
        sessionId,
        turnId,
        timestamp: new Date().toISOString(),
        seq: 0,
      },
      eventRepo,
    )

    // 闸门解除后恢复队列：无活跃 loop 时主动起跑下一个排队 turn。
    if (this.turnRegistry.hasActiveSession(sessionId)) {
      this.emitQueueChanged(sessionId)
    } else {
      this.startNextQueuedTurn(sessionId)
    }
    return { rejected: wasPending }
  }

  /**
   * 审批超时/取消时往会话事件流写一条可解释的时间线记录。
   *
   * 没有这条记录时，审批超时被拒的操作在会话历史里完全不可见——toast 10 秒后消失，
   * 用户翻历史只看到 agent 莫名跳过了某步。这条 agent_error 让"为什么跳过"可追溯。
   *
   * 不在 permission.service 里直接写：permission.service 是纯权限决策层，不持有
   * EventRepository/SessionService 引用；由调用方（ipc handler）在 onExpire 时调用本方法。
   */
  recordPermissionOutcome(
    sessionId: string,
    params: {
      reason: 'timeout' | 'cancelled'
      toolName: string
      timeoutMs?: number
    },
  ): void {
    const eventRepo = new EventRepository(this.db)
    // session 已不存在时不写——避免给已删除的会话留垃圾事件
    const sessionRepo = new SessionRepository(this.db)
    if (sessionRepo.get(sessionId) == null) return
    const turnId = getLatestTurnIdFromEvents(eventRepo, sessionId)
    const minutes = params.timeoutMs != null ? Math.round(params.timeoutMs / 60000) : 0
    const message =
      params.reason === 'timeout'
        ? `权限审批「${params.toolName}」等待超过 ${minutes} 分钟已自动拒绝，已跳过该操作`
        : `权限审批「${params.toolName}」因会话取消而失效`
    this.emitAndPersist(
      sessionId,
      turnId,
      {
        id: crypto.randomUUID(),
        type: 'agent_error',
        sessionId,
        turnId,
        timestamp: new Date().toISOString(),
        seq: 0,
        code: params.reason === 'timeout' ? 'PERMISSION_TIMEOUT' : 'PERMISSION_CANCELLED',
        message,
        retryable: true,
      },
      eventRepo,
    )
  }

  /**
   * Session 删除/清空时调用：终止在跑的执行器并清理 session 相关的内存状态。
   * 由 deleteSession / clearEvents 内部调用，避免 long-lived 进程内存泄漏。
   *
   * 关键：必须先 `cancel()` 再从 activeLoops 摘除。activeLoops 里存的是唯一能停掉
   * Claude SDK query / Codex CLI 子进程的句柄——只 delete 不 cancel 会让执行器变成
   * 孤儿：继续跑工具（Write/Edit/Bash 会真的改用户磁盘）、继续计费、继续往已删除的
   * session 写事件，而 UI 已经认为该会话不存在/已空闲。
   *
   * @returns 是否终止了一个正在运行的执行器（调用方据此决定要不要写取消事件）。
   */
  private clearSessionMemory(sessionId: string): boolean {
    this.resetTeamDispatchAutoContinuation(sessionId)
    const activeLoop = this.turnRegistry.executorFor(sessionId)
    const startingTurnId = this.turnRegistry.getStartingTurnId(sessionId)
    const runningTurnId = this.turnRegistry.runningTurnId(sessionId)
    if (runningTurnId != null) this.turnRegistry.markTurnCancelled(runningTurnId)
    if (startingTurnId != null) this.turnRegistry.markTurnCancelled(startingTurnId)
    this.stopComputerUseSession(sessionId)
    if (activeLoop != null) {
      try {
        activeLoop.cancel()
      } catch (error) {
        log.warn('failed to cancel active executor while clearing session', {
          sessionId,
          error: error instanceof Error ? error.message : String(error),
        })
      }
    }
    this.turnRegistry.forceRelease(sessionId, runningTurnId)
    // 同一会话下正在进行的团队成员执行也要一起收掉，否则 member executor 会成为孤儿。
    const cancelledTeamDispatches = this.teamDispatchService?.cancelBySession(sessionId) ?? 0
    this.turnRegistry.clearStartingEntries(sessionId)
    this.pendingTurns.delete(sessionId)
    this.pendingPlanApprovals.delete(sessionId)
    this.pendingUserQuestionGate.releaseSession(sessionId)
    this.getQueueErrorPauseGate().resolve(sessionId)
    this.eventSequencer.clear(sessionId)
    this.iterationOverrides.delete(sessionId)
    this.pendingTitleRefinements.delete(sessionId)
    TodoStore.clear(sessionId)
    getDebugLogServer().deleteSession(sessionId)
    // Runtime state is session-owned and must not survive a deleted session.
    deleteTeamRuntimeState(this.db, sessionId)
    this.onApprovalCancel?.(sessionId)
    this.emitQueueChanged(sessionId)
    return activeLoop != null || startingTurnId != null || cancelledTeamDispatches > 0
  }

  // ── 会话 CRUD / 引用 / fork（P1-W3-S4 迁出至 ./session/session-crud.ts）───

  private getCrudController(): SessionCrudController {
    if (this.crudController == null) {
      this.crudController = new SessionCrudController(this.db, this)
    }
    return this.crudController
  }

  async forkSession(params: {
    sourceSessionId: string
    anchorTurnId?: string
    title?: string
  }): Promise<import('@spark/protocol').SessionForkResponse> {
    const result = await this.getCrudController().forkSession(params)
    const sessionRepo = new SessionRepository(this.db)
    const workspaceId = sessionRepo.getWorkspaceIds(result.sessionId)[0]
    if (workspaceId != null) {
      const workspace = new WorkspaceRepository(this.db).get(workspaceId)
      if (workspace != null) await ensureSessionWorkspaceRootPath(workspace, result.sessionId)
    }
    return result
  }

  async getSessionLineage(
    sessionId: string,
  ): Promise<import('@spark/protocol').SessionLineageResponse> {
    return this.getCrudController().getSessionLineage(sessionId)
  }

  async listSessionReferenceCandidates(params: {
    targetSessionId: string
    workspaceId?: string
    query?: string
    includeArchived?: boolean
    limit?: number
  }): Promise<{ candidates: SessionReferenceCandidate[] }> {
    return this.getCrudController().listSessionReferenceCandidates(params)
  }

  async attachSessionReference(params: {
    targetSessionId: string
    sourceSessionId: string
    snapshotSeq?: number
  }): Promise<{ reference: SessionReference }> {
    return this.getCrudController().attachSessionReference(params)
  }

  async listSessionReferences(sessionId: string): Promise<{ references: SessionReference[] }> {
    return this.getCrudController().listSessionReferences(sessionId)
  }

  async listActiveSessionReferences(
    sessionId: string,
  ): Promise<{ references: SessionReference[] }> {
    return this.getCrudController().listActiveSessionReferences(sessionId)
  }

  async updateSessionReference(params: {
    targetSessionId: string
    referenceId: string
  }): Promise<{ reference: SessionReference }> {
    return this.getCrudController().updateSessionReference(params)
  }

  async revokeSessionReference(params: {
    targetSessionId: string
    referenceId: string
  }): Promise<{ revoked: boolean }> {
    return this.getCrudController().revokeSessionReference(params)
  }

  async readReferencedSession(params: {
    targetSessionId: string
    referenceId: string
    cursor?: number
    turnLimit?: number
    detail?: 'transcript' | 'user_visible_activity'
    actor?: 'user' | 'agent' | 'system'
  }): Promise<import('@spark/protocol').SessionReadReferenceResponse> {
    return this.getCrudController().readReferencedSession(params)
  }

  async searchReferencedSession(params: {
    targetSessionId: string
    referenceId: string
    query: string
    limit?: number
    actor?: 'user' | 'agent' | 'system'
  }): Promise<import('@spark/protocol').SessionSearchReferenceResponse> {
    return this.getCrudController().searchReferencedSession(params)
  }

  async getHistory(params: {
    sessionId: string
    full?: boolean
    limit?: number
    turnLimit?: number
    eventLimit?: number
    beforeSeq?: number
  }): Promise<{ events: AgentEvent[]; hasMore: boolean }> {
    // 首页加载（无 beforeSeq）时顺带做僵尸 running 会话懒恢复：断流轮在此补齐
    // 终态事件后，本次返回的事件里已包含收尾，渲染端正常重放即可复位 streaming。
    if (params.beforeSeq == null) {
      this.reconcileZombieRunningSession(params.sessionId)
    }
    return this.getCrudController().getHistory(params)
  }

  async listSessions(params?: {
    workspaceId?: string
    status?: 'idle' | 'running' | 'error'
    limit?: number
    offset?: number
    includeArchived?: boolean
  }): Promise<SessionListResponse> {
    return this.getCrudController().listSessions(params)
  }

  async searchSessions(params: {
    query: string
    workspaceId?: string
    limit?: number
  }): Promise<SessionSearchResponse> {
    return this.getCrudController().searchSessions(params)
  }

  async updateSession(params: {
    sessionId: string
    title?: string
    pinned?: boolean
    archived?: boolean
    providerProfileId?: string
    modelId?: string | null
    agentId?: string
    agentAdapter?: AgentAdapterKind
    permissionMode?: SessionPermissionMode
    chatMode?: SessionChatMode
    reasoningEffort?: SparkReasoningEffort
    fastMode?: boolean
    debugMode?: boolean
    /** null 取消标记；undefined 不修改 */
    sessionLabel?: SessionLabelKey | null
    cliSparkOverride?: CliSparkOverride | null
  }): Promise<{ session: SessionListResponse['sessions'][number] }> {
    return this.getCrudController().updateSession(params)
  }

  async extractSessionTitle(sessionId: string): Promise<SessionExtractTitleResponse> {
    return this.getCrudController().extractSessionTitle(sessionId)
  }

  getWorkflowBinding(sessionId: string): SessionGetWorkflowBindingResponse {
    return new WorkflowBindingService(this.db, {
      getInMemoryChangeBlockers: (id) => this.getWorkflowBindingChangeBlockers(id),
      onBindingChanged: (id) => this.handleWorkflowBindingChanged(id),
    }).get(sessionId)
  }

  setWorkflowBinding(request: SessionSetWorkflowBindingRequest): SessionSetWorkflowBindingResponse {
    return new WorkflowBindingService(this.db, {
      getInMemoryChangeBlockers: (id) => this.getWorkflowBindingChangeBlockers(id),
      onBindingChanged: (id) => this.handleWorkflowBindingChanged(id),
    }).set(request)
  }

  abandonWorkflowRun(request: SessionAbandonWorkflowRunRequest): SessionAbandonWorkflowRunResponse {
    return new WorkflowBindingService(this.db, {
      getInMemoryChangeBlockers: (id) => this.getWorkflowBindingChangeBlockers(id),
      onBindingChanged: (id) => this.handleWorkflowBindingChanged(id),
    }).abandonRun(request)
  }

  async getSessionRuntimeState(sessionId: string): Promise<Record<string, unknown>> {
    return this.getCrudController().getSessionRuntimeState(sessionId)
  }

  async deleteSession(sessionId: string): Promise<{ deleted: boolean }> {
    const result = await this.getCrudController().deleteSession(sessionId)
    if (result.deleted) {
      // 会话删除后作废可能滞留的故障切换种子（含完整用户消息文本），防内存滞留。
      this.autoRouterSupervisor.discardFailover(sessionId)
    }
    return result
  }

  // ── SessionCrudHost 窄回调 ──

  bumpMcpVersion(): void {
    this.mcpVersion += 1
  }

  private getWorkflowBindingChangeBlockers(sessionId: string): BindingChangeBlocker[] {
    const blockers: BindingChangeBlocker[] = []
    if (
      this.turnRegistry.hasActiveSession(sessionId) ||
      this.turnRegistry.isSessionStarting(sessionId) ||
      this.teamDispatchService?.hasActiveDispatches(sessionId) === true
    ) {
      blockers.push({ code: 'session_busy' })
    }
    if ((this.pendingTurns.get(sessionId)?.length ?? 0) > 0) {
      blockers.push({ code: 'turn_queue_not_empty' })
    }
    if (this.pendingPlanApprovals.has(sessionId)) blockers.push({ code: 'approval_pending' })
    if (this.pendingUserQuestionGate.isBlocked(sessionId)) {
      blockers.push({ code: 'question_pending' })
    }
    return blockers
  }

  private handleWorkflowBindingChanged(sessionId: string): void {
    // binding_instance_id is the per-session runtime generation. Changing it
    // rotates SDK/native/ledger identity only for this session on the next turn.
    // Idle Codex app-server leases are recycled narrowly; no global MCP bump.
    this.restartIdleCodexRuntimes(`host:${sessionId}`)
  }

  applyPermissionModeChange(sessionId: string, permissionMode: SessionPermissionMode): void {
    // 切换 permissionMode 通常意味着用户对 plan 模式审批弹窗做了选择
    // （批准会切到 claude-auto-edits）。此时解除闸门，让被阻塞的队列恢复推进。
    if (this.pendingPlanApprovals.has(sessionId)) {
      this.pendingPlanApprovals.delete(sessionId)
      if (!this.turnRegistry.hasActiveSession(sessionId)) {
        this.startNextQueuedTurn(sessionId)
      }
    }
    // Hot-swap: propagate permission-mode change to the running executor so it
    // takes effect on the very next tool call within the current turn.
    // 经能力接口判定（W2-D4）：只有声明了热切换能力的执行器（claude）才会被调用，
    // 第三引擎带该能力即自动获得热切换，无需改这里。
    const active = this.turnRegistry.executorFor(sessionId)
    if (active != null && isPermissionModeAware(active)) {
      void active.setPermissionMode(permissionMode)
    }
  }

  /**
   * 设置会话的引擎级 worktree 状态（agent 工具上报 / 运行时检测共用入口）。
   *
   * 校验 + 持久化由 SessionWorktreeStateService 负责；发生变化时通过
   * sessionWorktreeChangedHandler 通知主进程推流 stream:session:worktree-changed。
   */
  async setSessionRuntimeWorktree(
    sessionId: string,
    input: SessionWorktreeStateInput,
  ): Promise<{ ok: boolean; worktree: SessionRuntimeWorktreeState | null; error?: string }> {
    let result: Awaited<ReturnType<SessionWorktreeStateService['apply']>>
    try {
      result = await this.getWorktreeStateService().apply(sessionId, input)
    } catch (err) {
      log.warn(
        `set session runtime worktree failed: ${err instanceof Error ? err.message : String(err)}`,
      )
      return {
        ok: false,
        worktree: null,
        error: err instanceof Error ? err.message : String(err),
      }
    }
    if (result.changed) {
      try {
        this.sessionWorktreeChangedHandler?.(sessionId, result.worktree)
      } catch (err) {
        log.warn(
          `session worktree changed handler failed: ${
            err instanceof Error ? err.message : String(err)
          }`,
        )
      }
    }
    return {
      ok: result.ok,
      worktree: result.worktree,
      ...(result.error ? { error: result.error } : {}),
    }
  }

  /** 读取会话当前引擎级 worktree 状态（无则 null）。 */
  getSessionRuntimeWorktree(sessionId: string): SessionRuntimeWorktreeState | null {
    return this.getWorktreeStateService().get(sessionId)
  }

  // ── checkpoint / 事件清理（P1-W3-S3 迁出至 ./session/checkpoint.ts）───

  private getCheckpointManager(): SessionCheckpointManager {
    if (this.checkpointManager == null) {
      this.checkpointManager = new SessionCheckpointManager(this.db, this)
    }
    return this.checkpointManager
  }

  cleanupSessionEventsInBackground(sessionId: string): void {
    this.getCheckpointManager().cleanupSessionEventsInBackground(sessionId)
  }

  cleanupOrphanedSessionEventsInBackground(): void {
    this.getCheckpointManager().cleanupOrphanedSessionEventsInBackground()
  }

  async clearEvents(sessionId: string): Promise<{ cleared: boolean }> {
    return this.getCheckpointManager().clearEvents(sessionId)
  }

  async deleteMessage(sessionId: string, eventIds: string[]): Promise<{ deleted: number }> {
    return this.getCheckpointManager().deleteMessage(sessionId, eventIds)
  }

  async rewindLastTurnForEdit(sessionId: string, turnId: string) {
    return this.getCheckpointManager().rewindLastTurnForEdit(sessionId, turnId)
  }

  listCheckpoints(sessionId: string): CheckpointSnapshot[] {
    return this.getCheckpointManager().listCheckpoints(sessionId)
  }

  async listCheckpointsWithStatus(sessionId: string) {
    return this.getCheckpointManager().listCheckpointsWithStatus(sessionId)
  }

  async previewCheckpointRestore(sessionId: string, checkpointRef: string) {
    return this.getCheckpointManager().previewCheckpointRestore(sessionId, checkpointRef)
  }

  async listCheckpointFiles(sessionId: string, checkpointRef: string) {
    return this.getCheckpointManager().listCheckpointFiles(sessionId, checkpointRef)
  }

  getSessionCheckpointEnabled(sessionId: string): boolean {
    return this.getCheckpointManager().getSessionCheckpointEnabled(sessionId)
  }

  async getSessionCheckpointAvailable(sessionId: string): Promise<boolean> {
    return this.getCheckpointManager().getSessionCheckpointAvailable(sessionId)
  }

  setSessionCheckpointEnabled(sessionId: string, enabled: boolean): boolean {
    return this.getCheckpointManager().setSessionCheckpointEnabled(sessionId, enabled)
  }

  async restoreCheckpointViaSnapshot(
    sessionId: string,
    checkpointRef: string,
    opts?: { force?: boolean },
  ): Promise<CheckpointRestoreResult> {
    return this.getCheckpointManager().restoreCheckpointViaSnapshot(sessionId, checkpointRef, opts)
  }

  private async maybeCaptureCheckpoint(
    sessionId: string,
    turnId: string,
    workspaceRootPath: string,
    eventRepo: EventRepository,
    label: string,
  ): Promise<void> {
    return this.getCheckpointManager().maybeCaptureCheckpoint(
      sessionId,
      turnId,
      workspaceRootPath,
      eventRepo,
      label,
    )
  }

  // ── SessionCheckpointHost 窄回调 ──

  emitCheckpointEvent(
    sessionId: string,
    turnId: string,
    event: AgentEvent,
    eventRepo: EventRepository,
  ): void {
    this.emitAndPersist(sessionId, turnId, event, eventRepo)
  }

  clearSessionMemoryForEvents(sessionId: string): boolean {
    return this.clearSessionMemory(sessionId)
  }

  listActiveSessionIds(): string[] {
    return Array.from(this.turnRegistry.activeLoops.keys())
  }
}

/** 容错 JSON.parse：任何输入不合法都返回 null（AutoRouter 配置/事件反查用）。 */
function safeJsonParseLoose(text: string | null | undefined): unknown {
  if (typeof text !== 'string' || text.length === 0) return null
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/** decomposed 模式每轮子任务预算上限（与方案派发预算治理一致）。 */
const AUTO_ROUTER_MAX_SUBTASK_BUDGET = 10

/**
 * AutoRouter 一次性强度 worker 的展示信息（子任务摘要 · 强度 · 实际模型名）。
 * 非 AutoRouter 临时 worker 返回 null（普通团队成员不展示该标识）。
 */
function buildAutoRouterMemberDisplayInfo(member: AgentItem): AutoRouterMemberDisplayInfo | null {
  const metadata = member.metadata as {
    temporaryAutoRouterWorker?: boolean
    autoRouterIntensity?: RouterIntensity
    autoRouterSubtaskSummary?: string
  }
  if (metadata.temporaryAutoRouterWorker !== true) return null
  return {
    intensity: metadata.autoRouterIntensity ?? 'balanced',
    modelDisplayName: member.modelId ?? '',
    summary: metadata.autoRouterSubtaskSummary ?? '',
    // worker 名（「子任务N」）随事件下发：worker 不入 Agent 表，渲染端无法反查
    workerName: member.name,
  }
}

/**
 * 成员事件上下文：一次性强度 worker 时附加 autoRouter 展示信息
 * （子任务摘要 · 强度 · 实际模型名 → 渲染端显示点 4）；普通成员保持两字段形态。
 */
function buildTeamMemberContextWithAutoRouter(
  member: AgentItem,
  dispatchId: string,
  autoRouterInfo: AutoRouterMemberDisplayInfo | null,
): { dispatchId: string; memberAgentId: string } & {
  autoRouter?: AutoRouterMemberDisplayInfo
} {
  return {
    dispatchId,
    memberAgentId: member.id,
    ...(autoRouterInfo != null ? { autoRouter: autoRouterInfo } : {}),
  }
}

/**
 * decomposed 模式 Host 派发建议 prompt：分流决策预填，Host 模型自主调用
 * agent_dispatch / agent_dispatch_batch 完成同轮多模型协作（可并行的用 batch）。
 */
function buildAutoRouterDispatchPrompt(
  routerName: string,
  mainIntensity: RouterIntensity,
  subtasks: AutoRouterRouteResult['subtasks'],
  workers: AgentItem[],
): string {
  const lines = subtasks.map((subtask, index) => {
    const worker = workers[index]
    const parallelHint = subtask.parallelizable ? '（可并行）' : '（串行）'
    return `- ${worker?.id ?? `子任务${index + 1}`}：${subtask.summary}${parallelHint}`
  })
  return [
    `[AutoRouter 拆分建议]`,
    `路由器「${routerName}」判定本轮任务可拆分（主强度：${mainIntensity}，由你主持统筹）。`,
    `建议把以下子任务经 agent_dispatch（或可并行子任务用 agent_dispatch_batch）派发给对应一次性 worker 执行，`,
    `等待结果汇总后由你完成最终回答；无需派发时可忽略本建议并直接作答。`,
    ...lines,
  ].join('\n')
}
