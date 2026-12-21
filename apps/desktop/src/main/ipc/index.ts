/**
 * IPC Handlers 注册入口
 *
 * 将所有 IPC channel handlers 注册到 ipcMain
 * 在应用启动时（main/index.ts）调用 registerAllIpcHandlers()
 *
 * 每个 handler 通过 typedIpcHandle() 注册，自动获得：
 *   - 类型安全的 request/response
 *   - zod schema 校验
 *   - 统一错误处理
 */

import { typedIpcHandle, pushStreamEvent } from './typed-ipc.js'
import {
  assertWorkflowGraphSchema,
  assertWorkflowGraphValid,
  validateWorkflowGraph,
} from './workflow-graph-guard.js'
import { MAIN_WINDOW_MIN_WIDTH } from '../../window-sizing.js'
import { CanvasSnapshotWriteCoordinator } from './canvasSnapshotWriteCoordinator.js'
import { registerOutcomeRoomIpc } from './registerOutcomeRoomIpc.js'
import { registerTeamP1Ipc } from './registerTeamP1Ipc.js'
import { registerTeamOutcomeIpc } from './registerTeamOutcomeIpc.js'
import { createWorkspaceInfoMapper } from './workspace-info.js'
import { resolveSessionScopedWorkspaceRoot } from './sessionWorkspaceRoot.js'
import { readTextFileForRenderer } from './file-read.js'
import {
  buildCanvasMediaProviderPrompt,
  buildCanvasRuntimeRequest,
  buildCanvasSystemPrompt,
  resolveCanvasAgentTurnResult,
  resolveCanvasRuntimeImages,
} from './canvas-prompt-runtime.js'
import {
  buildCanvasTextRawResponse,
  resolveCanvasTextTokenBudget,
} from './canvasTextTaskDiagnostics.js'
import {
  CanvasTextAdaptiveGenerationError,
  generateCanvasTextWithAdaptiveOutput,
  type CanvasTextOutputLimitRetryDiagnostics,
} from './canvasTextAdaptiveGeneration.js'
import {
  CanvasTextOutputCapabilityCache,
  type CanvasTextOutputCapabilityKey,
} from './canvasTextOutputCapability.js'
import {
  buildCanvasTextOutputBudgetInstruction,
  resolveCanvasTextExecutionAdapter,
  resolveCanvasTextModel,
} from './canvasTextTaskRuntime.js'
import {
  buildCanvasSessionRuntimeRequestCall,
  CanvasSessionRuntimeInvocationError,
} from './canvasTextTaskRequestCall.js'
import {
  mapCanvasMediaTaskInputFiles,
  validateCanvasMediaTaskParams,
} from './canvasMediaTaskValidation.js'
import { saveDialogPresentation } from './saveFileDialogPresentation.js'
import {
  CANVAS_TASK_LOG_NAMESPACE_PREFIXES,
  canvasTaskLogger,
  createCanvasTaskLifecycleLog,
} from './canvas-task-lifecycle-log.js'
import { resolveTelemetryLogLevel } from './telemetry-settings.js'
import { PendingUserQuestionStore } from './user-question-store.js'
import { RemoteUserQuestionBridge } from './remote-user-question-bridge.js'
import {
  RemotePermissionApprovalBridge,
  parseRemotePermissionApprovalCommand,
} from './remote-permission-approval-bridge.js'
import {
  buildDetachedQuestionContinuationMessage,
  recoverDetachedQuestionAttachments,
} from './user-question-recovery.js'
import { getCanvasHostBridge } from '../canvas-host-bridge.js'
import { getWorkflowHostBridge } from '../workflow-host-bridge.js'
import { getCanvasWindowService } from '../services/CanvasWindowService.js'
import { getQuickCreateWindowService } from '../services/QuickCreateWindowService.js'
import { registerRemoteControlWindowIpc } from '../services/RemoteControlWindowService.js'
import { getBrowserPanelWindowService } from '../services/BrowserPanelWindowService.js'
import { startProviderScheduleWatcher } from '../services/ProviderScheduleWatcher.js'
import { encodeTextFileContent, parseTextFileEncoding } from '../services/TextFileEncoding.js'
import {
  CANVAS_SNAPSHOT_KEEP_ON_EXIT,
  pruneCanvasSnapshots,
} from '../services/CanvasSnapshotRetention.js'
import { openHtmlInExternalBrowser, openHtmlViewerWindow } from '../services/HtmlViewerService.js'
import { getSubAppBrowserService } from '../services/SubAppBrowserService.js'
import { fetchLinkMetadata } from '../services/LinkMetadataService.js'
import {
  resolveCompatibleSessionAdapter,
  isSameEngineKind,
  toAdapterCompatProvider,
  type AdapterCompatProviderInput,
} from '../services/session-adapter-compat.js'
import { resolveProviderRebindPlan } from '../services/provider-delete-cascade.js'
import {
  isSessionServiceShutdownStarted,
  registerSessionServiceForShutdown,
} from '../session-service-shutdown.js'
import { app, clipboard, shell, Notification, screen } from 'electron'
import { showTrackedOpenDialog, showTrackedSaveDialog } from '../services/DialogPathMemory.js'
import crypto from 'node:crypto'
import * as fs from 'node:fs/promises'
import path from 'node:path'
import {
  createLogger,
  deriveTeamAvatar,
  normalizeEduAssetUrl,
  resolveModelContextWindowForProvider,
  setLogLevel,
  initFileLogger,
  readLogTail,
  clearLogFile,
  getLogInfo,
  SparkError,
} from '@spark/shared'
import { getAppSkillsManager } from '../services/AppSkillsManager.js'
import { shouldSuppressSessionNotification } from '../services/AppUnreadBadgeService.js'
import { deliverProactivePush } from '../services/proactiveRemotePush.js'
import { HistoryImportService } from '../services/HistoryImport/HistoryImportService.js'
import type { ImportProviderResolution } from '../services/HistoryImport/HistoryImportService.js'
import { registerAuthIpc } from '../services/Auth/registerAuthIpc.js'
import { registerAccountSyncIpc } from '../services/AccountSync/registerAccountSyncIpc.js'
import { getMobileBridgeDeviceId, registerMobileBridgeIpc } from './registerMobileBridgeIpc.js'
import { registerRemoteAgentIpc } from './registerRemoteAgentIpc.js'
import { getAuthService } from '../services/Auth/AuthService.js'
import type { MobileBridgeSessionSummary } from '@spark/protocol'
import { isCommand, parseCommand } from '@spark/agent-runtime'
import {
  EventRepository,
  ProviderProfileRepository,
  MediaModelManifestRepository,
  MediaGenerationTaskRepository,
  CanvasProjectRepository,
  CanvasSnapshotRepository,
  RulesRepository,
  SessionRepository,
  WorkspaceRepository,
  PermissionProfileRepository,
  ModelProfileRepository,
  McpServerRepository,
  TeamAssetPinsRepository,
  SkillRepository,
  SettingsRepository,
  UsageLedgerRepository,
  TurnPerfRepository,
  ContextPreferenceRepository,
  AgentRepository,
  WorkflowRepository,
  TeamDispatchRepository,
  TeamDefinitionRepository,
  DEFAULT_MAX_DISCUSSION_ROUNDS,
  ScheduledTaskRepository,
  TaskExecutionRepository,
  MemoryRepository,
  MemoryEntityRepository,
  MemorySearchRepository,
  MemoryOperationRepository,
  MemoryRevisionRepository,
  MemoryCandidateRepository,
  DreamAuditRepository,
  buildRevisionCoverage,
} from '@spark/storage'
import type {
  AgentItem as StorageAgentItem,
  WorkflowItem as StorageWorkflowItem,
  AgentTeamItem as StorageAgentTeamItem,
  MemoryEntryRow,
} from '@spark/storage'
import {
  ProviderService,
  resolveProviderApiKeyForProfile,
  RulesService,
  RuleCompositionEngine,
  SessionService,
  WorkspaceService,
  GitWorktreeService,
  generateWorktreeName,
  sanitizeBranchSlug,
  PermissionService,
  ModelService,
  McpService,
  SkillService,
  SkillRegistryService,
  TeamRegistryConfigStore,
  TeamRegistryService,
  TeamMcpService,
  SettingsService,
  UsageLedgerService,
  RuntimeCompositionService,
  MediaRouterService,
  MediaModelCatalogService,
  MediaTaskRuntimeService,
  buildVariables,
  CanvasTextProviderError,
  CanvasTextTimeoutError,
  generateCanvasText,
  resolveCanvasTextRequestTimeoutMs,
  resolveProfileMediaModels,
  MemoryStoreService,
  MemoryWriterService,
  MemoryLifecycleService,
  MemoryCandidateService,
  MemoryCommitService,
  isMemorySensitive,
  EmbeddingService,
  DreamOrchestrationService,
  type DreamRunHandle,
  DreamRunStateStore,
  DreamMemoryProposalSink,
  DreamWikiProposalSink,
  createWikiServiceStack,
  ensureSessionWorkspaceRootPath,
  NO_PROJECT_WORKSPACE_NAME,
  SCHEDULED_TASK_SESSION_TITLE_PREFIX,
  HookLegacyMigrationService,
} from '@spark/agent-runtime'
import type {
  MediaProviderProfile as MediaProviderProfileRuntime,
  MediaTaskRecord,
  MediaProviderError,
  SDKInvocationSnapshot,
} from '@spark/agent-runtime'
import * as keystore from '@spark/shared/keystore'
import { ScheduledTaskService, isValidCronExpression } from '@spark/agent-runtime'
import { AutoRouterService, autoRouterHealthRegistry } from '@spark/agent-runtime'
import { DEFAULT_DISPATCH_GOVERNANCE_CONFIG } from '@spark/agent-runtime'
import { buildBridgeSessionTitle } from '../services/mobile-bridge-session-title.js'
import type { TaskExecutorFn } from '@spark/agent-runtime'
import { runSessionScheduledTaskTurn } from './scheduled-task-executor.js'
import { resolveScheduledTaskTeam } from './scheduled-task-team.js'
import {
  compileInvocationRequest,
  compileMediaRequest,
  legacyInvocationRequest,
} from '@spark/agent-runtime'
import type {
  CommandParseResponse,
  SessionAgentAdapter,
  SessionPermissionMode,
  SessionReasoningEffort,
  HookNode,
  PlaywrightInstallProgress,
  ManagedAgent,
  WorkflowItem as ProtocolWorkflowItem,
  WorkflowEdgeCondition,
  WorkflowGraph,
  WorkflowOrientation,
  ProviderExportPayload,
  ScheduledTaskExportPayload,
  TeamModeConfig,
  TeamMemberCard,
  ManagedTeam,
  TeamA2ATask,
  TeamA2AReply,
  HistoryImportSource,
  HistoryImportProgress,
  CanvasMediaModelSummary,
  ProviderIconConfig,
  CanvasMediaTaskCreateResponse,
  CanvasTextTaskCreateResponse,
  BoardTask,
  BoardComment,
  BoardTaskAttachment,
  MediaModelManifest,
  ProviderProfile,
  MemoryEntry,
  MemoryScope,
  MemoryType,
  SkillInstallJobSource,
  SkillInstallStatusItem,
  FfmpegInstallProgress,
  VideoProcessRequest,
  VideoProcessResponse,
  VideoProcessProgress,
  CanvasMediaPreviewTemplateInvocationResponse,
  CanvasMediaTaskGetResponse,
  MediaCapabilityId,
  SessionId,
  RemoteConnectionConfig,
  UserQuestionRequest,
} from '@spark/protocol'
// 值导入：把渠道同步到的动态参数候选并入下发的参数 schema。
import { mergeDynamicParamOptions, type MediaDynamicParamOption } from '@spark/protocol'
import type {
  CanvasAssetDownloadBatchResultItem,
  PermissionApprovalDecision,
  PermissionApprovalRequest,
  PermissionApprovalResolved,
  ProjectSkillSummaryItem,
  SessionAttachment,
  SessionListResponse,
  SystemNotificationNavigateRequest,
  WorkflowPlatformToolsResponse,
} from '@spark/protocol'
import {
  MediaModelManifestSchema,
  AUTO_ROUTER_PROVIDER_TYPE,
  migrateMediaModelManifestToV2,
  createScheduledTaskTurnPresentation,
  validateMediaModelManifestSemantics,
  WIKI_SETTINGS_CATEGORY,
  validateWikiSettingValue,
  parseAutoRouterConfig,
  normalizeVoiceAssistantRouteBinding,
  VOICE_ASSISTANT_ROUTE_KEY,
  VOICE_ASSISTANT_SETTINGS_CATEGORY,
  isConversationalProviderCandidate,
  isAutoRouterProviderProfile,
  isBuiltInLocalCliProvider,
  executorHealthKey,
} from '@spark/protocol'
import { McpOAuthService } from '../services/mcp-oauth/McpOAuthService.js'
import type {
  SessionEventHandler,
  ApprovalHandler,
  SessionQueueChangedHandler,
  QuestionHandler,
  HookTriggerHandler,
  SessionRenamedHandler,
  PlatformConfigChangedHandler,
  BrowserAutomationMcpProvider,
  ComputerUseMcpProvider,
} from '@spark/agent-runtime'
import { getFileWatcherService } from '../services/FileWatcherService.js'
import { isSafeFilePathAllowed, toSafeFileUrl } from '../services/SafeFileProtocol.js'
import { writeFileAtomic } from '../services/atomicFileWrite.js'
import { downloadCanvasRemoteImage } from '../services/canvasRemoteImageImport.js'
import { isPathStrictlyInsideRoot } from '../services/CanvasProjectPath.js'
import {
  preserveCanvasProjectPrompts,
  PROMPT_LIBRARY_SETTINGS_CATEGORY,
  PROMPT_LIBRARY_SETTINGS_KEY,
  type CanvasPromptSnapshot,
} from '../services/CanvasPromptLibraryPersistence.js'
import { PASTED_IMAGE_MAX_EDGE, resizePastedImageBuffer } from '../services/PastedImageResizer.js'
import { collectCanvasVideoWorkbenchPaths } from '../services/canvasVideoWorkbenchPaths.js'
import { getUpdateService } from '../services/UpdateService.js'
import { detectExternalTools, openProjectInTool } from '../services/ExternalToolService.js'
import { getTerminalService } from '../services/TerminalService.js'
import { registerTerminalIpc } from './registerTerminalIpc.js'
import { registerProviderFilesIpc } from './registerProviderFilesIpc.js'
import { registerProviderVoiceIpc } from './registerProviderVoiceIpc.js'
import { registerVideoChannelTaskIpc } from './registerVideoChannelTaskIpc.js'
import { registerCanvasMediaRepollIpc } from './registerCanvasMediaRepollIpc.js'
import { registerFontAssetIpc } from './registerFontAssetIpc.js'
import { registerVoiceIpc } from './registerVoiceIpc.js'
import {
  getVoiceAssistantService,
  getVoiceControlExecutor,
  handleVoiceAssistantTurnEvent,
  registerVoiceAssistantIpc,
} from './registerVoiceAssistantIpc.js'
import type { CreateVoiceSessionOptions } from '../services/voice-assistant/VoiceRouteBinding.js'
import { installVoicePack } from '../services/VoiceIntegrityService.js'
import { registerAppShutdownCleanup } from '../app-shutdown.js'

// 语音助手状态 → 托盘刷新桥（托盘菜单在 main/index.ts；由其注入回调避免循环依赖）
let voiceAssistantTrayRefreshHandler: (() => void) | null = null
export function setVoiceAssistantTrayRefreshHandler(handler: (() => void) | null): void {
  voiceAssistantTrayRefreshHandler = handler
}
function scheduleVoiceAssistantTrayRefresh(): void {
  try {
    voiceAssistantTrayRefreshHandler?.()
  } catch {
    // 托盘刷新失败不影响语音助手
  }
}
import { registerCanvasWorkflowIpc } from './registerCanvasWorkflowIpc.js'
import { registerWorkflowRunIpc } from './registerWorkflowRunIpc.js'
import { registerWorkflowTestRunIpc } from './registerWorkflowTestRunIpc.js'
import { registerCanvasDepthTaskIpc } from './registerCanvasDepthTaskIpc.js'
import { registerCanvasAudioExtractIpc } from './registerCanvasAudioExtractIpc.js'
import { registerCanvasFrameExtractIpc } from './registerCanvasFrameExtractIpc.js'
import {
  getOptionalCapabilityManager,
  registerOptionalCapabilityIpc,
} from './registerOptionalCapabilityIpc.js'
import { registerSdkIntegrityIpc } from './registerSdkIntegrityIpc.js'
import { registerCodexRuntimeIpc } from './registerCodexRuntimeIpc.js'
import { registerToolchainIpc } from './registerToolchainIpc.js'
import { registerResourceMonitorIpc } from './registerResourceMonitorIpc.js'
import { registerComputerUseIpc } from './registerComputerUseIpc.js'
import { registerApplicationSnapshotIpc } from './registerApplicationSnapshotIpc.js'
import { registerSidebarOrderIpc } from './registerSidebarOrderIpc.js'
import { registerHooksV2Ipc } from './registerHooksV2Ipc.js'
import { registerWorkspaceSearchIpc } from './registerWorkspaceSearchIpc.js'
import { getPluginManager, registerPluginIpc } from './registerPluginIpc.js'
import { registerFilePreviewIpc } from './registerFilePreviewIpc.js'
import { registerChatFileActionIpc } from './registerChatFileActionIpc.js'
import { registerFileOperationsIpc } from './registerFileOperationsIpc.js'
import { registerSkillFilesIpc } from './registerSkillFilesIpc.js'
import { registerQuickCreateIpc } from './registerQuickCreateIpc.js'
import { registerPromptLibraryPackageIpc } from './registerPromptLibraryPackageIpc.js'
import { registerWorkflowBundleIpc } from './registerWorkflowBundleIpc.js'
import { registerTeamAssetIpc } from './registerTeamAssetIpc.js'
import { registerTeamRegistryIpc } from './registerTeamRegistryIpc.js'
import { registerPastedTextIpc } from './registerPastedTextIpc.js'
import { registerGreetingIpc } from './registerGreetingIpc.js'
import { registerSessionImageOptimizerIpc } from './registerSessionImageOptimizerIpc.js'
import { registerSessionWorkflowBindingIpc } from './registerSessionWorkflowBindingIpc.js'
import { registerExecutionContinuityIpc } from './registerExecutionContinuityIpc.js'
import { registerWikiIpc } from './registerWikiIpc.js'
import { registerToolAuditIpc } from './registerToolAuditIpc.js'
import { registerSessionJourneyIpc } from './registerSessionJourneyIpc.js'
import { createComputerUseMcpProvider } from '../services/computer-use/ComputerUseMcpProvider.js'
import { ComputerUseAgentController } from '../services/computer-use/ComputerUseAgentController.js'
import { sparkMediaUploader } from '../services/media/SparkMediaUploader.js'
import { registerPlatformModelIpc } from '../services/PlatformModel/registerPlatformModelIpc.js'
import {
  getWorkspaceBranches,
  getWorkspaceGitCommitFiles,
  getWorkspaceGitFileDiff,
  getWorkspaceGitFileHistory,
  getWorkspaceGitLog,
  getWorkspaceGitStatus,
  discardWorkspacePaths,
  dropWorkspaceStash,
  popWorkspaceStash,
  pullWorkspaceBranch,
  pushWorkspaceBranch,
  syncWorkspaceBranch,
  stageWorkspacePaths,
  stashWorkspaceChanges,
  unstageWorkspacePaths,
  tryGitStdout,
  workspaceGitStateFromError,
} from './workspace-git-status.js'
import { scheduleWorkspaceBackgroundFetch } from './workspace-git-background-fetch.js'
import {
  asSparkGitError,
  assertWorkspaceGitReady,
  assertWorkspaceGitWorktree,
} from './workspace-git-errors.js'
import { getGitCommandService } from '../services/GitRuntimeService.js'
import {
  getShellEnvironmentStatus,
  recheckRuntimeTools,
} from '../services/ShellEnvironmentService.js'
import {
  detectIntegrity,
  installMcp,
  installBrowser,
  invalidateCache,
} from '../services/PlaywrightIntegrityService.js'
import {
  detectFfmpegIntegrity,
  installFfmpeg,
  getCachedFfmpegIntegrity,
} from '../services/FfmpegIntegrityService.js'
import { handleVideoProcess } from '../services/videoProcessHandler.js'
import {
  ensureRegistered,
  readRegistration,
  setEnabled as setPlaywrightEnabled,
} from '../services/PlaywrightMcpRegistration.js'
import { getBrowserBridgeServer } from '../services/BrowserBridgeServer.js'
import { registerImageProcessIpc } from './registerImageProcessIpc.js'
import { resolveBrowserAutomationMcpServerPath } from '../services/BrowserAutomationMcpRuntime.js'
import { resolveStandaloneNodeRuntimePath } from '../services/StandaloneNodeRuntime.js'
import { RemoteConnectionService } from '../services/RemoteConnectionService.js'
import {
  createRemoteVoiceTranscriber,
  type RemoteVoiceTranscriber,
} from '../services/remoteVoiceTranscription.js'
import { formatRemoteConnectionCapabilityStatus } from '../services/remoteConnectionStatus.js'
import { deliverRemoteTurnReply } from '../services/remoteTurnReply.js'
import {
  canBindRemoteRouteSession,
  canShareRemoteSession,
  remoteConnectionsForSession,
  remoteRouteKey,
  remoteRouteSessionOwners,
  resolveScheduledRemoteRoute,
  withRemoteRouteDefaults,
} from '../services/remoteSessionIsolation.js'
import { createRemoteUserTurn, extractExplicitRemoteImageSendPath } from './remote-user-turn.js'
import type {
  RemoteInboundMessage,
  RemoteInboundResponse,
} from '../services/RemoteConnectionService.js'
import {
  buildRemoteDeliveryFailureNotice,
  buildRemoteErrorGuidance,
  buildRemoteProviderModelRows,
  buildRemoteSelectionActions,
  buildRemoteSessionActions,
  defaultRemotePermissionMode,
  filterRemoteProviderCandidates,
  formatRemoteSelectionList,
  formatRows,
  getRemotePermissionRows,
  normalizeRemotePermissionInput,
  paginateRemoteSelection,
  parseRemotePage,
  parseRemoteSessionFilter,
  REMOTE_REASONING_ROWS,
  resolveRemoteEffectiveModelSelection,
  resolveRemoteModelProvider,
  resolveRemoteSelection,
} from './remote-command-utils.js'
import { describeDeliveryError } from '../services/remoteDeliveryRetry.js'
import {
  assertWorkspaceCreateReservedName,
  assertWorkspaceUpdateReservedName,
} from './workspace-reserved-name.js'
import type {
  RemoteSelectionKind,
  RemoteSelectionRow,
  RemoteSessionStatus,
} from './remote-command-utils.js'
import { appendRemoteContextSummary, type RemoteContextSummary } from './remote-context-summary.js'
import { registerGitHubConnectorIpc } from '../services/GitHubConnector/registerGitHubConnectorIpc.js'
import { registerPluginRuntimeIpc } from '../services/PluginRuntime/registerPluginRuntimeIpc.js'
import { registerSubAppPlatformIpc } from './registerSubAppPlatformIpc.js'
import { getCustomToolService, registerCustomToolsIpc } from './registerCustomToolsIpc.js'
import { registerToolPackagesIpc } from './registerToolPackagesIpc.js'
import { createDesktopToolPackageCapabilities } from './toolPackageExtendedCapabilities.js'
import { registerHtmlRuntimeDocIpc } from './registerHtmlRuntimeDocIpc.js'
import { getDatabase, getDatabasePath } from '../db.js'
import { WorkflowReferenceGuardError } from '@spark/storage'
import { getMainWindow } from '../windows/index.js'
import { getHookSystemV2 } from '../hooks/hook-system-v2.js'
import { getWindowForIpcSender } from './window-controls.js'
import { applyHunkPatch } from '../services/FilePatchService.js'
import { getDefaultSystemTempRoots, healBoardTasks } from './board-tasks-heal.js'
import { resolvePastedImageRootDir } from './pastedImageStorage.js'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'

const log = createLogger('ipc:register')
const canvasSnapshotWriteCoordinator = new CanvasSnapshotWriteCoordinator()
const AUTO_WINDOW_WIDTH_TOLERANCE = 12
const RUNTIME_PERMISSION_SETTINGS_CATEGORY = 'runtime-permissions'
const RUNTIME_PERMISSION_SETTINGS_KEY = 'defaults'
const skillInstallStatusByKey = new Map<string, SkillInstallStatusItem>()

function skillInstallStatusKey(source: SkillInstallJobSource, slug: string): string {
  return `${source}:${slug}`
}

function setSkillInstallStatus(status: SkillInstallStatusItem): void {
  skillInstallStatusByKey.set(skillInstallStatusKey(status.source, status.slug), status)
}

function updateSkillInstallProgress(
  source: SkillInstallJobSource,
  slug: string,
  downloaded: number,
  total: number,
): void {
  const existing = skillInstallStatusByKey.get(skillInstallStatusKey(source, slug))
  setSkillInstallStatus({
    slug,
    source,
    state: 'installing',
    downloaded,
    total,
    updatedAt: new Date().toISOString(),
    ...(existing?.skillId ? { skillId: existing.skillId } : {}),
    ...(existing?.skillName ? { skillName: existing.skillName } : {}),
  })
}

const browserAutomationMcpProvider: BrowserAutomationMcpProvider = async (
  sessionId,
  workspaceRootPath,
) => {
  const remoteConnections = getRemoteConnectionService()
    .list()
    .connections.filter(
      (connection) =>
        connection.defaultSessionId === sessionId ||
        connection.routeBindings?.some((route) => route.defaultSessionId === sessionId),
    )
  const browserBlockedBy = remoteConnections.filter(
    (connection) => connection.capabilities.useInternalBrowser !== true,
  )
  if (browserBlockedBy.length > 0) {
    log.info(
      `spark_browser disabled for remote session=${sessionId} connections=${browserBlockedBy.map((item) => item.id).join(',')}`,
    )
    return null
  }
  const serverPath = resolveBrowserAutomationMcpServerPath()
  if (serverPath == null) {
    log.warn('spark_browser MCP server script not found')
    return null
  }
  const bridge = getBrowserBridgeServer()
  const port = await bridge.start()
  bridge.allowSid(sessionId)
  return {
    type: 'stdio',
    command: resolveStandaloneNodeRuntimePath(),
    args: [serverPath],
    cwd: workspaceRootPath,
    env: {
      SPARK_BROWSER_PORT: String(port),
      SPARK_BROWSER_SID: sessionId,
    },
  }
}

const computerUseAgentController = new ComputerUseAgentController({
  resolveDecisionModel: (sessionId) => getSessionService().resolveComputerDecisionModel(sessionId),
})
const computerUseMcpProvider: ComputerUseMcpProvider = createComputerUseMcpProvider({
  controller: computerUseAgentController,
})

let autoWindowWidthState: { baselineWidth: number; managedWidth: number } | null = null

type ConfigChangedScope =
  | 'provider'
  | 'model'
  | 'agent'
  | 'team'
  | 'skill'
  | 'mcp'
  | 'workflow'
  | 'rule'
  | 'prompt'
  | 'scheduled-task'
type ConfigChangedAction = 'create' | 'update' | 'delete' | 'import'

function pushConfigChanged(
  scope: ConfigChangedScope,
  action: ConfigChangedAction,
  id?: string,
): void {
  pushStreamEvent('stream:config:changed', {
    scope,
    action,
    ...(id !== undefined ? { id } : {}),
  })
}

/** 默认 Provider 资格矫正只需在数据库就绪后跑一次（幂等；失败不阻断渠道 IPC）。 */
let defaultProviderEligibilityEnsured = false

function getProviderService(): ProviderService {
  const service = new ProviderService(new ProviderProfileRepository(getDatabase()))
  if (!defaultProviderEligibilityEnsured) {
    defaultProviderEligibilityEnsured = true
    try {
      // 默认仅限对话渠道：清理历史遗留的生图/向量渠道占用默认位的数据
      service.ensureDefaultProviderEligible()
    } catch (err) {
      log.error(`Provider default eligibility ensure failed: ${String(err)}`)
    }
  }
  return service
}

function getModelService(): ModelService {
  return new ModelService(new ModelProfileRepository(getDatabase()))
}

/** MediaRouterService 单例（无状态，可安全复用） */
let mediaRouterService: MediaRouterService | null = null
function getMediaRouterService(): MediaRouterService {
  if (mediaRouterService == null) mediaRouterService = new MediaRouterService()
  return mediaRouterService
}

/** 多媒体模型能力清单服务（seed 内置 manifest，供画布/工具查询） */
let mediaModelCatalogService: MediaModelCatalogService | null = null
let mediaModelCatalogSeeded = false
function getMediaModelCatalogService(): MediaModelCatalogService {
  if (mediaModelCatalogService == null) {
    mediaModelCatalogService = new MediaModelCatalogService(
      new MediaModelManifestRepository(getDatabase()),
    )
  }
  if (!mediaModelCatalogSeeded) {
    mediaModelCatalogService.seedBuiltinManifests()
    mediaModelCatalogSeeded = true
  }
  return mediaModelCatalogService
}

let mediaTaskRuntimeService: MediaTaskRuntimeService | null = null
function getMediaTaskRuntimeService(): MediaTaskRuntimeService {
  if (mediaTaskRuntimeService == null) {
    mediaTaskRuntimeService = new MediaTaskRuntimeService(
      new MediaGenerationTaskRepository(getDatabase()),
      getMediaRouterService(),
    )
  }
  return mediaTaskRuntimeService
}

/** 画布多媒体产物默认落盘根目录 */
function getDefaultCanvasMediaDir(): string {
  return path.join(app.getPath('userData'), '.spark-artifacts', 'media')
}

type CanvasAssetKind = 'image' | 'audio' | 'video' | 'file'

const CANVAS_SETTINGS_CATEGORY = 'canvas'
const CANVAS_SETTINGS_KEY = 'data'

function getCanvasSettingsValue(): { projectsRootPath?: string } {
  const raw = getSettingsService().get(CANVAS_SETTINGS_CATEGORY, CANVAS_SETTINGS_KEY)
  if (raw && typeof raw === 'object') return raw as { projectsRootPath?: string }
  return {}
}

function getDefaultCanvasProjectsRoot(): string {
  const configured = getCanvasSettingsValue().projectsRootPath?.trim()
  return configured
    ? path.resolve(configured)
    : path.join(app.getPath('userData'), 'canvas-projects')
}

function sanitizeCanvasPathSegment(value: string | undefined, fallback: string): string {
  const cleaned = (value ?? '')
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, '-')
    .replace(/^-+|-+$/g, '')
  return (cleaned || fallback).slice(0, 80)
}

function canvasAssetSubdir(kind: CanvasAssetKind | undefined): string {
  if (kind === 'image') return 'images'
  if (kind === 'video') return 'videos'
  if (kind === 'audio') return 'audio'
  return 'files'
}

function extensionFromMimeType(
  mimeType: string | undefined,
  kind: CanvasAssetKind | undefined,
): string {
  const mime = (mimeType ?? '').toLowerCase()
  if (mime.includes('jpeg') || mime.includes('jpg')) return 'jpg'
  if (mime.includes('png')) return 'png'
  if (mime.includes('webp')) return 'webp'
  if (mime.includes('gif')) return 'gif'
  if (mime.includes('mp4')) return 'mp4'
  if (mime.includes('quicktime')) return 'mov'
  if (mime.includes('webm')) return 'webm'
  if (mime.includes('mpeg')) return kind === 'audio' ? 'mp3' : 'mpg'
  if (mime.includes('wav')) return 'wav'
  if (kind === 'video') return 'mp4'
  if (kind === 'audio') return 'mp3'
  if (kind === 'image') return 'png'
  return 'bin'
}

function guessAssetKindFromPath(filePath: string): CanvasAssetKind {
  const ext = path.extname(filePath).toLowerCase()
  if (['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.tiff', '.heic', '.heif'].includes(ext))
    return 'image'
  if (['.mp4', '.mov', '.webm', '.m4v'].includes(ext)) return 'video'
  if (['.mp3', '.wav', '.m4a', '.aac', '.flac', '.ogg', '.opus'].includes(ext)) return 'audio'
  return 'file'
}

function decodeSafeFileUrl(url: string | undefined): string | null {
  if (!url?.startsWith('safe-file://')) return null
  try {
    const rest = url.slice('safe-file://'.length)
    const slashIdx = rest.indexOf('/')
    if (slashIdx < 0) return null
    const encoded = rest.slice(slashIdx + 1)
    const base64 = encoded.replace(/-/g, '+').replace(/_/g, '/')
    const padding = base64.length % 4 === 0 ? '' : '='.repeat(4 - (base64.length % 4))
    const decoded = Buffer.from(base64 + padding, 'base64').toString('utf8')
    return path.isAbsolute(decoded) ? decoded : null
  } catch {
    return null
  }
}

async function ensureCanvasProjectDirectory(input: {
  projectId: string
  title?: string
  parentDirectory?: string
  rootPath?: string | null
}): Promise<{ rootPath: string; created: boolean; assetsDir: string; snapshotsDir: string }> {
  const existing = input.rootPath?.trim()
  const rootPath = existing
    ? path.resolve(existing)
    : path.join(
        path.resolve(input.parentDirectory?.trim() || getDefaultCanvasProjectsRoot()),
        `${sanitizeCanvasPathSegment(input.title, 'canvas-project')}-${input.projectId}`,
      )
  let created = false
  try {
    await fs.access(rootPath)
  } catch {
    created = true
  }
  const assetsDir = path.join(rootPath, 'assets')
  const snapshotsDir = path.join(rootPath, 'snapshots')
  await fs.mkdir(path.join(assetsDir, 'images'), { recursive: true })
  await fs.mkdir(path.join(assetsDir, 'videos'), { recursive: true })
  await fs.mkdir(path.join(assetsDir, 'audio'), { recursive: true })
  await fs.mkdir(path.join(assetsDir, 'files'), { recursive: true })
  await fs.mkdir(path.join(rootPath, 'thumbnails'), { recursive: true })
  await fs.mkdir(path.join(rootPath, 'tasks'), { recursive: true })
  await fs.mkdir(path.join(rootPath, 'exports'), { recursive: true })
  await fs.mkdir(snapshotsDir, { recursive: true })
  return { rootPath, created, assetsDir, snapshotsDir }
}

async function ensureCanvasProjectDirectoryById(
  projectId: string,
  rootPath?: string | null,
  title?: string,
): Promise<{ rootPath: string; created: boolean; assetsDir: string; snapshotsDir: string }> {
  const row = getCanvasProjectRepo().get(projectId)
  return ensureCanvasProjectDirectory({
    projectId,
    title: title ?? row?.title ?? projectId,
    rootPath: rootPath ?? row?.root_path ?? null,
  })
}

/**
 * 判断 rootPath 是否严格位于 canvas-projects 根目录之下。
 *
 * 仅这一层校验通过才允许删除 —— 防止 root_path 被篡改或迁移残留时
 * 误删用户其他目录（如 userData 根、用户主目录）。
 *
 * 纯路径比较逻辑见 {@link CanvasProjectPath.isPathStrictlyInsideRoot}（已抽出便于单测）。
 */
export function isInsideCanvasProjectsRoot(rootPath: string | null | undefined): boolean {
  return isPathStrictlyInsideRoot(rootPath, getDefaultCanvasProjectsRoot())
}

/**
 * 递归删除画布项目目录。
 *
 * 安全约束：rootPath 必须位于 canvas-projects 根之下（{@link isInsideCanvasProjectsRoot}），
 * 否则拒绝删除。文件系统错误不抛出 —— DB 删除仍要继续，仅日志记录失败。
 * 返回是否实际移除了目录（不存在视为未移除）。
 */
async function removeCanvasProjectDirectory(rootPath: string | null | undefined): Promise<boolean> {
  if (!isInsideCanvasProjectsRoot(rootPath)) {
    if (rootPath && rootPath.trim()) {
      log.warn(`canvas:project:delete refused to remove path outside projects root: ${rootPath}`)
    }
    return false
  }
  const resolved = path.resolve(rootPath!.trim())
  try {
    await fs.access(resolved)
  } catch {
    return false // 目录不存在，视为无需删除
  }
  try {
    await fs.rm(resolved, { recursive: true, force: true })
    return true
  } catch (err) {
    log.error(`canvas:project:delete failed to remove project directory: ${resolved}`, err)
    return false
  }
}

async function readCanvasSnapshotForProjectDeletion(
  projectId: string,
  rootPath: string | null | undefined,
): Promise<CanvasPromptSnapshot | null> {
  let snapshotJson: string | null = null
  if (rootPath?.trim()) {
    try {
      snapshotJson = await fs.readFile(
        path.join(path.resolve(rootPath), 'snapshots', 'latest.json'),
        'utf8',
      )
    } catch {
      // Fall through to the SQLite compatibility snapshot below.
    }
  }
  if (!snapshotJson) snapshotJson = getCanvasSnapshotRepo().get(projectId)?.snapshot_json ?? null
  if (!snapshotJson) return null
  try {
    const parsed: unknown = JSON.parse(snapshotJson)
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      !Array.isArray(parsed) &&
      'snapshot' in parsed &&
      typeof parsed.snapshot === 'object' &&
      parsed.snapshot !== null &&
      !Array.isArray(parsed.snapshot)
    ) {
      return parsed.snapshot as CanvasPromptSnapshot
    }
    return parsed as CanvasPromptSnapshot
  } catch {
    throw new Error('项目快照无法读取，已中止项目删除以保护提示词资产')
  }
}

function parseDataUrl(
  dataUrl: string,
  fallbackMimeType?: string,
): { buffer: Buffer; mimeType: string } {
  const match = dataUrl.match(/^data:([^;,]+)?;base64,(.+)$/)
  if (match == null) throw new Error('Invalid data URL')
  const mimeType = (match[1] ?? fallbackMimeType ?? 'application/octet-stream').toLowerCase()
  const payload = match[2]
  if (!payload) throw new Error('Data URL is empty')
  const buffer = Buffer.from(payload, 'base64')
  if (buffer.length === 0) throw new Error('Data URL is empty')
  return { buffer, mimeType }
}

async function writeCanvasAssetDataUrl(input: {
  projectId: string
  projectRootPath?: string | null
  dataUrl: string
  mimeType?: string
  suggestedBaseName?: string
  type?: CanvasAssetKind
}): Promise<{ filePath: string; fileName: string; relativePath: string }> {
  const parsed = parseDataUrl(input.dataUrl, input.mimeType)
  const kind =
    input.type ??
    (parsed.mimeType.startsWith('image/')
      ? 'image'
      : parsed.mimeType.startsWith('video/')
        ? 'video'
        : parsed.mimeType.startsWith('audio/')
          ? 'audio'
          : 'file')
  const directory = await ensureCanvasProjectDirectoryById(input.projectId, input.projectRootPath)
  const fileName = `${sanitizeCanvasPathSegment(input.suggestedBaseName, 'asset')}-${crypto.randomUUID()}.${extensionFromMimeType(parsed.mimeType, kind)}`
  const relativePath = path.join('assets', canvasAssetSubdir(kind), fileName)
  const filePath = path.join(directory.rootPath, relativePath)
  await fs.mkdir(path.dirname(filePath), { recursive: true })
  await fs.writeFile(filePath, parsed.buffer)
  return { filePath, fileName, relativePath }
}

async function copyCanvasAssetToProject(input: {
  projectId: string
  projectRootPath?: string | null
  sourcePath?: string
  sourceUrl?: string
  suggestedBaseName?: string
  type?: CanvasAssetKind
}): Promise<{
  copied: boolean
  filePath?: string
  fileName?: string
  relativePath?: string
  fileSize?: number
  error?: string
}> {
  const decodedSource = decodeSafeFileUrl(input.sourceUrl)
  const sourcePath = input.sourcePath ?? decodedSource ?? undefined
  if (!sourcePath) return { copied: false, error: 'sourcePath is required' }
  const resolvedSource = path.resolve(sourcePath)
  try {
    const stat = await fs.stat(resolvedSource)
    if (!stat.isFile()) return { copied: false, error: 'source is not a file' }
    const directory = await ensureCanvasProjectDirectoryById(input.projectId, input.projectRootPath)
    if (
      resolvedSource === directory.rootPath ||
      resolvedSource.startsWith(directory.rootPath + path.sep)
    ) {
      return {
        copied: false,
        filePath: resolvedSource,
        fileName: path.basename(resolvedSource),
        relativePath: path.relative(directory.rootPath, resolvedSource),
        fileSize: stat.size,
      }
    }
    const kind = input.type ?? guessAssetKindFromPath(resolvedSource)
    const ext = path.extname(resolvedSource) || `.${extensionFromMimeType(undefined, kind)}`
    const fileName = `${sanitizeCanvasPathSegment(input.suggestedBaseName ?? path.basename(resolvedSource, ext), 'asset')}-${crypto.randomUUID()}${ext}`
    const relativePath = path.join('assets', canvasAssetSubdir(kind), fileName)
    const filePath = path.join(directory.rootPath, relativePath)
    await fs.mkdir(path.dirname(filePath), { recursive: true })
    await fs.copyFile(resolvedSource, filePath)
    return { copied: true, filePath, fileName, relativePath, fileSize: stat.size }
  } catch (err) {
    return { copied: false, error: err instanceof Error ? err.message : String(err) }
  }
}

type CanvasAssetDownloadKind = CanvasAssetKind | 'text' | 'prompt'

type CanvasAssetDownloadSource =
  | { kind: 'file'; sourcePath: string }
  | { kind: 'buffer'; buffer: Buffer; mimeType?: string }

type CanvasMigratedAssetRef = {
  id?: string
  url?: string
  thumbnailUrl?: string
  storageKey?: string
}

function kindFromCanvasDownloadType(
  type: CanvasAssetDownloadKind | undefined,
): CanvasAssetKind | undefined {
  if (type === 'image' || type === 'audio' || type === 'video' || type === 'file') return type
  return undefined
}

function fileExtensionFromUrl(url: string | undefined): string {
  if (!url) return ''
  try {
    const parsed = new URL(url)
    return path.extname(parsed.pathname)
  } catch {
    return path.extname(url.split(/[?#]/)[0] ?? '')
  }
}

function ensureFileNameExtension(
  value: string | undefined,
  input: {
    mimeType?: string | null
    type?: CanvasAssetDownloadKind
    sourcePath?: string
    sourceUrl?: string
  },
): string {
  const baseName = sanitizeCanvasPathSegment(value?.replace(/\.[^.]+$/, ''), 'canvas-asset')
  const existingExt =
    path.extname(value ?? '') ||
    path.extname(input.sourcePath ?? '') ||
    fileExtensionFromUrl(input.sourceUrl)
  const ext =
    existingExt ||
    `.${extensionFromMimeType(input.mimeType ?? undefined, kindFromCanvasDownloadType(input.type))}`
  return `${baseName}${ext}`
}

function canvasAssetDownloadFilters(
  type: CanvasAssetDownloadKind | undefined,
): Electron.FileFilter[] {
  if (type === 'image') {
    return [
      { name: '图片', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg'] },
      { name: '所有文件', extensions: ['*'] },
    ]
  }
  if (type === 'video') {
    return [
      { name: '视频', extensions: ['mp4', 'mov', 'webm', 'm4v'] },
      { name: '所有文件', extensions: ['*'] },
    ]
  }
  if (type === 'audio') {
    return [
      { name: '音频', extensions: ['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'opus'] },
      { name: '所有文件', extensions: ['*'] },
    ]
  }
  if (type === 'text' || type === 'prompt') {
    return [
      { name: '文本', extensions: ['txt', 'md'] },
      { name: '所有文件', extensions: ['*'] },
    ]
  }
  return [{ name: '所有文件', extensions: ['*'] }]
}

async function resolveCanvasAssetDownloadSource(input: {
  sourcePath?: string
  sourceUrl?: string
  contentText?: string
  mimeType?: string | null
}): Promise<CanvasAssetDownloadSource> {
  const decodedPath = decodeSafeFileUrl(input.sourceUrl)
  const sourcePath = input.sourcePath ?? decodedPath ?? undefined
  if (sourcePath) {
    const resolvedSource = path.resolve(sourcePath)
    const stat = await fs.stat(resolvedSource)
    if (!stat.isFile()) throw new Error('源文件不是文件')
    if (!isSafeFilePathAllowed(resolvedSource)) throw new Error('源文件不在允许范围内')
    return { kind: 'file', sourcePath: resolvedSource }
  }

  const sourceUrl = input.sourceUrl?.trim()
  if (sourceUrl?.startsWith('data:')) {
    const parsed = parseDataUrl(sourceUrl, input.mimeType ?? undefined)
    return { kind: 'buffer', buffer: parsed.buffer, mimeType: parsed.mimeType }
  }

  if (sourceUrl?.startsWith('http://') || sourceUrl?.startsWith('https://')) {
    const response = await fetch(sourceUrl)
    if (!response.ok) throw new Error(`下载远程资产失败：HTTP ${response.status}`)
    const buffer = Buffer.from(await response.arrayBuffer())
    if (buffer.length === 0) throw new Error('远程资产为空')
    const mimeType = response.headers.get('content-type') ?? input.mimeType ?? undefined
    return {
      kind: 'buffer',
      buffer,
      ...(mimeType !== undefined ? { mimeType } : {}),
    }
  }

  if (input.contentText != null) {
    const mimeType = input.mimeType ?? 'text/plain'
    return {
      kind: 'buffer',
      buffer: Buffer.from(input.contentText, 'utf8'),
      mimeType,
    }
  }

  throw new Error('资产没有可下载内容')
}

/**
 * 批量下载时为文件名去重：若 baseName 已在 used 中，在扩展名前插入 -1/-2/… 序号，
 * 直到不冲突。比较统一走小写以兼容大小写不敏感的文件系统。
 */
function dedupeBatchFileName(baseName: string, used: Set<string>): string {
  const lowerBase = baseName.toLowerCase()
  if (!used.has(lowerBase)) return baseName
  const dotIndex = baseName.lastIndexOf('.')
  const stem = dotIndex > 0 ? baseName.slice(0, dotIndex) : baseName
  const ext = dotIndex > 0 ? baseName.slice(dotIndex) : ''
  let seq = 1
  let candidate: string
  let candidateLower: string
  do {
    candidate = `${stem}-${seq}${ext}`
    candidateLower = candidate.toLowerCase()
    seq += 1
  } while (used.has(candidateLower))
  return candidate
}

function collectCanvasSnapshotLocalPaths(snapshot: any): Set<string> {
  const paths = new Set<string>()
  const add = (value: unknown) => {
    if (typeof value !== 'string' || value.length === 0) return
    const decoded = decodeSafeFileUrl(value)
    if (decoded) paths.add(path.resolve(decoded))
    else if (path.isAbsolute(value)) paths.add(path.resolve(value))
  }
  for (const asset of Array.isArray(snapshot?.assets) ? snapshot.assets : []) {
    add(asset?.storageKey)
    add(asset?.thumbnailKey)
    add(asset?.url)
    add(asset?.thumbnailUrl)
    add(asset?.metadata?.filePath)
  }
  for (const node of Array.isArray(snapshot?.nodes) ? snapshot.nodes : []) {
    add(node?.data?.url)
    add(node?.data?.thumbnailUrl)
    for (const value of collectCanvasVideoWorkbenchPaths(node?.data?.videoWorkbench)) add(value)
  }
  return paths
}

function rewriteCanvasSnapshotRootPaths(value: unknown, fromRoot: string, toRoot: string): unknown {
  if (typeof value === 'string') {
    const decoded = decodeSafeFileUrl(value)
    if (decoded && path.resolve(decoded).startsWith(fromRoot + path.sep)) {
      return toSafeFileUrl(path.join(toRoot, path.relative(fromRoot, path.resolve(decoded))))
    }
    if (path.isAbsolute(value) && path.resolve(value).startsWith(fromRoot + path.sep)) {
      return path.join(toRoot, path.relative(fromRoot, path.resolve(value)))
    }
    return value
  }
  if (Array.isArray(value))
    return value.map((item) => rewriteCanvasSnapshotRootPaths(item, fromRoot, toRoot))
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, child]) => [
      key,
      rewriteCanvasSnapshotRootPaths(child, fromRoot, toRoot),
    ]),
  )
}

async function writeCanvasProjectPackageFiles(input: {
  projectId: string
  rootPath: string
  snapshotJson: string
  exportedAt?: string
}): Promise<void> {
  const exportedAt = input.exportedAt ?? new Date().toISOString()
  const parsed = JSON.parse(input.snapshotJson)
  const snapshot =
    parsed?.kind === 'spark.canvas.project' && parsed.snapshot ? parsed.snapshot : parsed
  if (snapshot?.project) snapshot.project.rootPath = input.rootPath
  const payload = {
    kind: 'spark.canvas.project',
    version: 2,
    exportedAt,
    app: 'Spark-Agent',
    projectRootPath: input.rootPath,
    snapshot,
  }
  const directory = await ensureCanvasProjectDirectory({
    projectId: input.projectId,
    title: snapshot?.project?.title,
    rootPath: input.rootPath,
  })
  // 三份文件都走「临时文件 + rename」原子写：读方不会看到写到一半的截断 JSON。
  // 顺序上把加载时的首选来源 latest.json 放到最后：前面的文件写失败时，磁盘上的
  // latest.json 仍停留在上一个完整版本，不会出现新旧混杂。
  const stamp = exportedAt.replace(/[:.]/g, '-')
  await writeFileAtomic(
    path.join(directory.snapshotsDir, `${stamp}.json`),
    JSON.stringify(snapshot, null, 2),
  )
  await writeFileAtomic(
    path.join(directory.rootPath, 'project.json'),
    JSON.stringify(payload, null, 2),
  )
  await writeFileAtomic(
    path.join(directory.snapshotsDir, 'latest.json'),
    JSON.stringify(snapshot, null, 2),
  )
  // 每次保存追加一份全量时间戳快照，必须同步修剪否则无限膨胀；失败不影响保存流程。
  pruneCanvasSnapshots(directory.snapshotsDir).catch((error) => {
    log.warn(`Failed to prune canvas snapshots for ${input.projectId}: ${String(error)}`)
  })
}

/** Canvas 持久化 Repository（SQLite-backed，见 migration 027） */
function getCanvasProjectRepo(): CanvasProjectRepository {
  return new CanvasProjectRepository(getDatabase())
}
function getCanvasSnapshotRepo(): CanvasSnapshotRepository {
  return new CanvasSnapshotRepository(getDatabase())
}

/**
 * 解析所有已启用且声明了多媒体能力的 provider，附带从 Keychain 读取的 apiKey。
 * 失败的（无 key / 无能力）静默跳过。
 */
async function resolveCanvasMediaProviders(): Promise<MediaProviderProfileRuntime[]> {
  const profiles = await getProviderService().listProviders()
  const catalog = getMediaModelCatalogService()
  const result: MediaProviderProfileRuntime[] = []
  for (const profile of profiles) {
    const caps = profile.mediaCapabilities ?? []
    const mediaModelManifests = resolveProfileMediaModels(profile, catalog, {
      enabledOnly: true,
    }).map((resolved) => resolved.manifest)
    const isMediaModel =
      profile.modelType === 'image' ||
      profile.modelType === 'voice' ||
      profile.modelType === 'video'
    if (!isMediaModel && caps.length === 0 && mediaModelManifests.length === 0) continue
    if (!profile.keystoreRef) continue
    try {
      const apiKey = await resolveProviderApiKeyForProfile(profile)
      if (!apiKey || apiKey.trim().length === 0) continue
      result.push({
        id: profile.id,
        name: profile.name,
        defaultModel: profile.defaultModel,
        ...(profile.modelIds ? { modelIds: profile.modelIds } : {}),
        ...((profile.mediaApiEndpoint ?? profile.apiEndpoint)
          ? { apiEndpoint: profile.mediaApiEndpoint ?? profile.apiEndpoint }
          : {}),
        ...(profile.apiEndpointFullUrl === true ? { apiEndpointFullUrl: true } : {}),
        mediaProvider: profile.mediaProvider ?? null,
        mediaApiType: profile.mediaApiType ?? 'auto',
        mediaCapabilities: caps,
        ...(mediaModelManifests.length > 0 ? { mediaModelManifests } : {}),
        ...(profile.mediaDefaults ? { mediaDefaults: profile.mediaDefaults } : {}),
        ...(profile.managedType ? { managedType: profile.managedType } : {}),
        apiKey,
      })
    } catch {
      // 单个 provider 解析失败不阻断整体
    }
  }
  return result
}

function toCanvasMediaModelSummary(
  manifest: MediaModelManifest,
  options?: {
    providerProfileId?: string
    providerName?: string
    providerIcon?: ProviderIconConfig
    effectiveModelId?: string
    defaults?: Record<string, unknown>
    enabled?: boolean
    dynamicParamOptions?: Record<string, MediaDynamicParamOption[]>
  },
): CanvasMediaModelSummary {
  const capabilities = manifest.capabilities.map((capability) => {
    const item: CanvasMediaModelSummary['capabilities'][number] = {
      id: capability.id,
      label: capability.label,
      input: capability.input,
      ...(capability.rolePolicy ? { rolePolicy: capability.rolePolicy } : {}),
      output: capability.output,
      // 渠道同步到的动态候选（如音色目录）在此并入 examples，消费端无需感知来源。
      paramSchema: mergeDynamicParamOptions(capability.paramSchema, options?.dynamicParamOptions),
    }
    if (capability.defaults !== undefined) item.defaults = capability.defaults
    return item
  })
  const summary: CanvasMediaModelSummary = {
    manifestId: manifest.id,
    providerKind: manifest.providerKind,
    modelId: manifest.modelId,
    effectiveModelId: options?.effectiveModelId ?? manifest.modelId,
    displayName: manifest.displayName,
    domains: manifest.domains,
    invocationMode: manifest.invocation.mode,
    capabilities,
    sourceUrls: manifest.docs.sourceUrls,
    enabled: options?.enabled !== false,
  }
  if (options?.providerProfileId !== undefined)
    summary.providerProfileId = options.providerProfileId
  if (options?.providerName !== undefined) summary.providerName = options.providerName
  if (options?.providerIcon !== undefined) summary.providerIcon = options.providerIcon
  if (options?.defaults !== undefined) summary.defaults = options.defaults
  return summary
}

function profileMediaModelSummaries(
  profile: ProviderProfile,
  catalog: MediaModelCatalogService,
  filters?: { capability?: string; providerKind?: string; enabledOnly?: boolean },
): CanvasMediaModelSummary[] {
  // 解析（含自定义 ref 合成、modelIds 回退守卫）下沉到 agent-runtime 的纯函数，
  // 这里只负责把解析结果映射成画布 IPC 摘要。
  return resolveProfileMediaModels(profile, catalog, filters).map((resolved) => {
    const options: Parameters<typeof toCanvasMediaModelSummary>[1] = {
      providerProfileId: profile.id,
      providerName: profile.name,
      ...(profile.providerIcon ? { providerIcon: profile.providerIcon } : {}),
      effectiveModelId: resolved.effectiveModelId,
      enabled: resolved.enabled,
    }
    if (resolved.defaults !== undefined) options.defaults = resolved.defaults
    const dynamicParamOptions = profile.mediaDynamicParamOptions?.[resolved.manifest.id]
    if (dynamicParamOptions !== undefined) options.dynamicParamOptions = dynamicParamOptions
    return toCanvasMediaModelSummary(resolved.manifest, options)
  })
}

/** 把图片文件读取为 data URL，供 renderer 预览（仅小图，限制 2MB） */
async function readImagePreviewDataUrl(
  filePath: string,
  mimeType: string | undefined,
): Promise<string | undefined> {
  try {
    const stat = await fs.stat(filePath)
    if (stat.size > 2 * 1024 * 1024) return undefined
    const buffer = await fs.readFile(filePath)
    const mime = mimeType ?? 'image/png'
    return `data:${mime};base64,${buffer.toString('base64')}`
  } catch {
    return undefined
  }
}

async function canvasResponseFromMediaTaskRecord(
  record: MediaTaskRecord,
): Promise<CanvasMediaTaskCreateResponse> {
  const assets: CanvasMediaTaskCreateResponse['assets'] = await Promise.all(
    record.assets.map(async (asset) => {
      const base = {
        type: asset.type,
        ...(asset.filePath != null ? { filePath: asset.filePath } : {}),
        ...(asset.url != null ? { url: normalizeEduAssetUrl(asset.url) } : {}),
        ...(asset.mimeType != null ? { mimeType: asset.mimeType } : {}),
        ...(asset.width != null ? { width: asset.width } : {}),
        ...(asset.height != null ? { height: asset.height } : {}),
        ...(asset.durationMs != null ? { durationMs: asset.durationMs } : {}),
        ...(asset.contentText != null ? { contentText: asset.contentText } : {}),
      }
      if (asset.type === 'image' && asset.filePath) {
        const previewDataUrl = await readImagePreviewDataUrl(asset.filePath, asset.mimeType)
        if (previewDataUrl) return { ...base, previewDataUrl }
      }
      return base
    }),
  )
  const status: NonNullable<CanvasMediaTaskCreateResponse['status']> =
    record.status === 'succeeded'
      ? 'succeeded'
      : record.status === 'pending'
        ? 'running'
        : record.status
  return {
    runtimeTaskId: record.id,
    status,
    providerProfileId: record.providerProfileId ?? '',
    provider: record.providerKind ?? '',
    model: record.modelId ?? '',
    mode: record.mode ?? 'sync',
    assets,
    ...(record.requestId != null ? { requestId: record.requestId } : {}),
    ...(record.providerTaskId != null ? { providerTaskId: record.providerTaskId } : {}),
    pollingAvailable: record.polling != null,
    ...(record.polling == null && record.mode === 'async'
      ? { pollingUnavailableReason: '该历史任务没有保存可恢复的渠道轮询协议' }
      : {}),
    ...(record.submitResponse != null ? { submitResponse: record.submitResponse } : {}),
    ...(record.rawResponse != null ? { rawResponse: record.rawResponse } : {}),
    ...(record.requestCall != null ? { requestCall: record.requestCall } : {}),
    ...(record.error != null ? { error: record.error } : {}),
  }
}

function getPersistentProjectsDir(): string {
  return path.join(app.getPath('userData'), 'projects')
}

function getPersistentNoProjectRootPath(): string {
  return path.join(getPersistentProjectsDir(), 'no-project')
}

function isWithinDirectory(targetPath: string, directory: string): boolean {
  const relative = path.relative(directory, targetPath)
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))
}

function isInsideDownloads(filePath: string): boolean {
  const downloadsDir = path.resolve(app.getPath('downloads'))
  const targetPath = path.resolve(filePath)
  return targetPath !== downloadsDir && isWithinDirectory(targetPath, downloadsDir)
}

function isTemporaryWorkspaceRoot(rootPath: string): boolean {
  const resolved = path.resolve(rootPath)
  const appTempDir = path.resolve(app.getPath('temp'))
  return isWithinDirectory(resolved, appTempDir)
}

async function pathExists(targetPath: string): Promise<boolean> {
  try {
    await fs.stat(targetPath)
    return true
  } catch {
    return false
  }
}

// ─── Board Task Store (shared with MCP platform bridge) ─────────────────────

const BOARD_TASKS_FILE = path.join(homedir(), '.spark-agent', 'board-tasks.json')
const BOARD_ATTACHMENTS_DIR = path.join(path.dirname(BOARD_TASKS_FILE), 'board-attachments')

interface BoardTaskRecord {
  id: string
  title: string
  description: string
  status: 'todo' | 'in-progress' | 'done' | 'accepted' | 'closed' | 'bug-fix'
  priority: 'low' | 'medium' | 'high' | 'urgent'
  assignee: string
  project: string
  tags: string[]
  dueDate: string
  processingAgent: string
  acceptanceCriteria: string
  testAgent: string
  commentsJson: string
  attachmentsJson: string
  sortOrder: number
  createdAt: string
  updatedAt: string
  deletedAt: string | null
}

/** 安全 parse JSON 字段，失败返回 fallback */
function safeParseJson<T>(raw: string | undefined | null, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

/** BoardTaskRecord（内部存储，comments/attachments 为 JSON 字符串）→ protocol BoardTask（对象） */
function boardRecordToTask(r: BoardTaskRecord): BoardTask {
  return {
    id: r.id,
    title: r.title,
    description: r.description,
    status: r.status,
    priority: r.priority,
    assignee: r.assignee,
    project: r.project,
    tags: r.tags,
    dueDate: r.dueDate,
    processingAgent: r.processingAgent,
    acceptanceCriteria: r.acceptanceCriteria,
    testAgent: r.testAgent,
    comments: safeParseJson<BoardComment[]>(r.commentsJson, []),
    attachments: safeParseJson<BoardTaskAttachment[]>(r.attachmentsJson, []),
    sortOrder: r.sortOrder,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    deletedAt: r.deletedAt,
  }
}

function readBoardTasks(): BoardTaskRecord[] {
  try {
    if (!existsSync(BOARD_TASKS_FILE)) return []
    const raw: Array<Record<string, unknown>> = JSON.parse(readFileSync(BOARD_TASKS_FILE, 'utf-8'))
    let needsMigration = false
    const tasks = raw.map((t, i) => {
      if (t.sortOrder == null || typeof t.sortOrder !== 'number') {
        needsMigration = true
        return { ...t, sortOrder: i * 100 } as unknown as BoardTaskRecord
      }
      return t as unknown as BoardTaskRecord
    })
    // 历史数据自愈：剔除指向已被 macOS 清理的系统临时目录的死链接附件，
    // 避免打开面板时渲染端加载坏 path 刷 404。幂等，仅 changed 才写盘。
    const healResult = healBoardTasks(tasks, { tempRoots: getBoardTaskHealTempRoots() })
    const healedTasks = healResult.tasks
    // heal 会删除数据 → 走备份原子写；纯 sortOrder 迁移（仅补字段）维持原写法。
    if (healResult.changed) writeBoardTasksWithBackup(healedTasks)
    else if (needsMigration) writeBoardTasks(healedTasks)
    return healedTasks
  } catch {
    return []
  }
}

function writeBoardTasks(tasks: BoardTaskRecord[]): void {
  const dir = path.dirname(BOARD_TASKS_FILE)
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  writeFileSync(BOARD_TASKS_FILE, JSON.stringify(tasks), 'utf-8')
}

/**
 * 自愈专用写盘：先备份 board-tasks.json → .bak（覆盖式，只留最近一份），
 * 再写 .tmp 后 rename 原子替换。仅自愈路径调用，避免改动既有 writeBoardTasks 的回归面。
 * 备份/原子写任一环节失败都只记日志、不抛出——自愈是尽力而为，不应阻断任务读取。
 */
function writeBoardTasksWithBackup(tasks: BoardTaskRecord[]): void {
  const dir = path.dirname(BOARD_TASKS_FILE)
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  try {
    if (existsSync(BOARD_TASKS_FILE)) copyFileSync(BOARD_TASKS_FILE, `${BOARD_TASKS_FILE}.bak`)
  } catch (err) {
    log.warn(`board-tasks self-heal backup failed: ${String(err)}`)
  }
  const tmp = `${BOARD_TASKS_FILE}.tmp`
  try {
    writeFileSync(tmp, JSON.stringify(tasks), 'utf-8')
    renameSync(tmp, BOARD_TASKS_FILE)
  } catch (err) {
    log.warn(`board-tasks self-heal atomic write failed: ${String(err)}`)
  }
}

/**
 * 自愈用的系统临时目录根集合：在默认根（os.tmpdir() + 硬编码前缀）基础上，
 * 追加当前 app temp 目录（通常等价于 os.tmpdir()，但显式纳入更稳妥）。
 * app.getPath 在启动早期可能抛出，try 包裹兜底。
 */
function getBoardTaskHealTempRoots(): string[] {
  const roots = new Set(getDefaultSystemTempRoots())
  try {
    roots.add(path.resolve(app.getPath('temp')))
  } catch {
    /* app 未就绪时忽略，默认根已覆盖 os.tmpdir() */
  }
  return Array.from(roots)
}

function boardTaskUid(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
}

function getBoardTaskAttachmentDir(taskId: string): string {
  return path.join(BOARD_ATTACHMENTS_DIR, taskId)
}

function isWithinBoardTaskAttachmentDir(taskId: string, targetPath: string): boolean {
  return isWithinDirectory(
    path.resolve(targetPath),
    path.resolve(getBoardTaskAttachmentDir(taskId)),
  )
}

function sanitizeBoardAttachmentBaseName(value: string | undefined, fallback: string): string {
  return sanitizeCanvasPathSegment(value?.replace(/\.[^.]+$/, ''), fallback)
}

async function persistBoardAttachment(
  taskId: string,
  attachment: BoardTaskAttachment,
): Promise<BoardTaskAttachment> {
  const candidatePaths = [attachment.path?.trim(), attachment.previewPath?.trim()].filter(
    (value, index, list): value is string => Boolean(value) && list.indexOf(value) === index,
  )

  let sourcePath: string | null = null
  for (const candidatePath of candidatePaths) {
    if (await pathExists(candidatePath)) {
      sourcePath = candidatePath
      break
    }
  }
  if (sourcePath == null) return attachment

  const resolvedSource = path.resolve(sourcePath)
  if (isWithinBoardTaskAttachmentDir(taskId, resolvedSource)) {
    return attachment.type === 'image'
      ? { ...attachment, path: resolvedSource, previewPath: resolvedSource }
      : { ...attachment, path: resolvedSource }
  }

  const targetDir = getBoardTaskAttachmentDir(taskId)
  await fs.mkdir(targetDir, { recursive: true })
  const ext =
    path.extname(attachment.name ?? '') ||
    path.extname(resolvedSource) ||
    (attachment.type === 'image' ? '.png' : '')
  const baseName = sanitizeBoardAttachmentBaseName(
    attachment.name ?? path.basename(resolvedSource),
    attachment.type === 'image' ? 'board-image' : 'board-file',
  )
  const storedPath = path.join(targetDir, `${baseName}-${crypto.randomUUID()}${ext}`)
  await fs.copyFile(resolvedSource, storedPath)

  return attachment.type === 'image'
    ? { ...attachment, path: storedPath, previewPath: storedPath }
    : { ...attachment, path: storedPath }
}

async function persistBoardAttachments(
  taskId: string,
  attachments: BoardTaskAttachment[] | undefined,
): Promise<BoardTaskAttachment[]> {
  if (!Array.isArray(attachments) || attachments.length === 0) return []
  return Promise.all(attachments.map((attachment) => persistBoardAttachment(taskId, attachment)))
}

async function removeBoardTaskAttachments(taskId: string): Promise<void> {
  try {
    await fs.rm(getBoardTaskAttachmentDir(taskId), { recursive: true, force: true })
  } catch (err) {
    log.warn(`Failed to remove board attachments for task ${taskId}: ${String(err)}`)
  }
}

async function ensureNoProjectWorkspacePath(workspaceId: string): Promise<void> {
  const repo = new WorkspaceRepository(getDatabase())
  const workspace = repo.get(workspaceId)
  if (workspace == null || workspace.name !== NO_PROJECT_WORKSPACE_NAME) return

  const workspaceService = getWorkspaceService()
  const currentRoot = path.resolve(workspace.root_path)
  const desiredRoot = getPersistentNoProjectRootPath()
  const currentExists = await pathExists(currentRoot)
  const shouldRelocate =
    currentRoot !== desiredRoot && (!currentExists || isTemporaryWorkspaceRoot(currentRoot))

  if (shouldRelocate) {
    await fs.mkdir(getPersistentProjectsDir(), { recursive: true })
    const updated = await workspaceService.relocateWorkspace(workspace.id, {
      rootPath: desiredRoot,
      relocatedFrom: [currentRoot],
    })
    log.info(
      `Relocated no-project workspace ${workspace.id} to persistent path ${updated.root_path}`,
    )
    return
  }

  if (!currentExists) {
    await fs.mkdir(currentRoot, { recursive: true })
    log.info(`Recreated missing no-project workspace directory: ${currentRoot}`)
  }
}

/**
 * Ensure the persistent no-project workspace directory exists on disk,
 * even if no no-project workspace record has been created in the DB yet.
 * This prevents "directory does not exist" errors on first app launch.
 *
 * Uses a module-level flag to skip redundant fs.mkdir calls after the first
 * successful invocation — safe because ensureNoProjectWorkspacePath() still
 * guards against runtime directory deletion for existing DB workspaces.
 */
let _noProjectDirEnsured = false
export async function ensureNoProjectDirectoryExists(): Promise<void> {
  if (_noProjectDirEnsured) return
  const projectsDir = getPersistentProjectsDir()
  const noProjectDir = getPersistentNoProjectRootPath()
  try {
    await fs.mkdir(projectsDir, { recursive: true })
    await fs.mkdir(noProjectDir, { recursive: true })
    _noProjectDirEnsured = true
    log.info(`Ensured no-project directory: ${noProjectDir}`)
  } catch (err) {
    log.warn(
      `Failed to ensure no-project directory: ${err instanceof Error ? err.message : String(err)}`,
    )
  }
}

async function ensureSessionWorkspacePaths(sessionId: string): Promise<void> {
  const sessionRepo = new SessionRepository(getDatabase())
  const session = sessionRepo.get(sessionId)
  if (session == null) return
  const workspaceIds = sessionRepo.getWorkspaceIds(sessionId)
  await Promise.all(
    workspaceIds.map(async (workspaceId) => {
      await ensureNoProjectWorkspacePath(workspaceId)
      const workspace = new WorkspaceRepository(getDatabase()).get(workspaceId)
      if (workspace != null) await ensureSessionWorkspaceRootPath(workspace, sessionId)
    }),
  )
}

/**
 * Look up the no-project workspace id by name ('不使用项目').
 *
 * Used as a fallback when a scheduled task has no workspaceId set, so triggered
 * sessions land in the same default workspace as ad-hoc chats and remain visible
 * in the session sidebar. Returns null if no such workspace exists yet.
 */
function getNoProjectWorkspaceId(): string | null {
  const rows = new WorkspaceRepository(getDatabase()).listAll(100, 0, { includeArchived: true })
  const found = rows.find((w) => w.name === NO_PROJECT_WORKSPACE_NAME)
  return found?.id ?? null
}

let _mcpService: McpService | null = null
export function getMcpService(): McpService {
  if (_mcpService == null) {
    _mcpService = new McpService(new McpServerRepository(getDatabase()), getMcpOAuthService())
  }
  return _mcpService
}

let _mcpOAuthService: McpOAuthService | null = null
function getMcpOAuthService(): McpOAuthService {
  if (_mcpOAuthService == null) {
    _mcpOAuthService = new McpOAuthService({
      get: (id) => {
        const row = new McpServerRepository(getDatabase()).get(id)
        return row == null ? null : { id: row.id, configJson: row.config_json }
      },
    })
  }
  return _mcpOAuthService
}

function extractMcpOAuthStaticClient(configJson: string): {
  configJson: string
  clientId?: string
  clientSecret?: string
  hasClientSecret: boolean
} {
  try {
    const config = JSON.parse(configJson) as Record<string, unknown>
    const auth =
      config.auth != null && typeof config.auth === 'object'
        ? (config.auth as Record<string, unknown>)
        : null
    if (auth?.type !== 'oauth2') return { configJson, hasClientSecret: false }
    const clientId = typeof auth.clientId === 'string' ? auth.clientId : undefined
    const clientSecret = typeof auth.clientSecret === 'string' ? auth.clientSecret : undefined
    if (clientSecret != null) delete auth.clientSecret
    if (clientSecret != null || auth.hasClientSecret != null)
      auth.hasClientSecret = clientSecret != null && clientSecret.length > 0
    return {
      configJson: JSON.stringify(config),
      ...(clientId != null ? { clientId } : {}),
      ...(clientSecret != null ? { clientSecret } : {}),
      hasClientSecret: clientSecret != null && clientSecret.length > 0,
    }
  } catch {
    return { configJson, hasClientSecret: false }
  }
}

let _skillService: SkillService | null = null
function getSkillService(): SkillService {
  if (_skillService == null) {
    const { bundledDir } = getAppSkillsManager()
    _skillService = new SkillService(new SkillRepository(getDatabase()), bundledDir)
  }
  return _skillService
}

/**
 * 用当前已启用的技能重建 SDK 原生托管插件目录。
 * 仅纳入磁盘上真实存在 SKILL.md 的技能（内置/用户/软链/已落盘市场技能）。
 */
let _lastManagedPluginFingerprint: string | null = null

export function rebuildManagedSkillsPlugin(): void {
  try {
    const manager = getAppSkillsManager()
    const enabled = getSkillService()
      .listSkills()
      .filter((s) => s.enabled && s.rootPath != null && !s.rootPath.includes('://'))
      .map((s) => ({ name: s.name, rootPath: s.rootPath }))
    // 托管插件目录内容只由 (name, rootPath) 的符号链接集合决定（SKILL.md 实时读盘）。
    // 集合未变化时跳过重建，避免 skill:list 等高频入口反复 rmSync+symlinkSync 阻塞主进程。
    const fingerprint = JSON.stringify(enabled)
    if (fingerprint === _lastManagedPluginFingerprint) return
    manager.buildManagedPluginDir(enabled)
    _lastManagedPluginFingerprint = fingerprint
  } catch (err) {
    log.warn(`rebuildManagedSkillsPlugin failed: ${String(err)}`)
  }
}

/** 宿主技能增量发现的时间节流间隔（毫秒） */
const HOST_SKILL_REFRESH_INTERVAL_MS = 30_000
let _lastHostSkillRefreshAt = 0

/** 内置技能同步的时间节流间隔（毫秒）：resources/ 内置目录与 TS 内置定义仅在应用升级后才会变化 */
const BUILTIN_SKILLS_SYNC_INTERVAL_MS = 30_000
let _lastBuiltinSkillsSyncAt = 0

/**
 * 高频入口（skill:list 等）用的内置技能同步：带时间节流。
 * 启动时 initializeAppSkills 已全量同步过一次；运行期内置内容不变，
 * 每次列技能都全量扫描 + 比对会白白阻塞主进程。
 */
function ensureBuiltInSkillsThrottled(): void {
  const now = Date.now()
  if (now - _lastBuiltinSkillsSyncAt < BUILTIN_SKILLS_SYNC_INTERVAL_MS) return
  _lastBuiltinSkillsSyncAt = now
  getSkillService().ensureBuiltInSkills()
}

/**
 * 应用启动时初始化技能系统：
 *   1. 自动软链宿主机 ~/.claude|~/.codex 技能到 _links 并登记入库（默认可用）
 *   2. 登记/刷新内置技能
 *   3. 重建 SDK 原生托管插件目录
 *   4. 把托管插件目录注入 SessionService，启用 Claude 原生渐进式披露
 */
export function initializeAppSkills(): void {
  try {
    const manager = getAppSkillsManager()
    const skillService = getSkillService()

    // 1. 内置技能登记/刷新（先做，保证 builtin:* 行存在，参与后续去重的"规范名"集合）
    skillService.ensureBuiltInSkills()

    // 2. 宿主机 Claude/Codex 技能自动软链 + 登记（默认启用）
    const hostLinks = manager.autoImportHostSkills()
    for (const link of hostLinks) {
      try {
        skillService.importLocalDirectory(link.linkPath, 'linked')
      } catch (err) {
        log.warn(`Failed to register host skill ${link.linkPath}: ${String(err)}`)
      }
    }

    // 3. 清理重复的宿主软链行（与内置/已装/本地导入同名，或软链彼此同名）
    const pruned = skillService.pruneDuplicateLinkedSkills()

    // 4. 重建托管插件目录（仅含去重后的已启用技能）
    rebuildManagedSkillsPlugin()

    // 5. 注入插件目录（Claude 原生渐进式披露）
    getSessionService().setSkillsPluginDir(manager.managedPluginDir)
    // 6. 注入用户技能落盘目录：bridge（agent 经 MCP skills_install）安装技能时据此落盘真实磁盘，
    //    否则 SkillRegistryService 会回落虚拟 registry:// 路径，导致 agent 装了也用不上。
    getSessionService().setUserSkillsDir(manager.userDir)
    log.info(
      `App skills initialized: ${hostLinks.length} host skill(s) linked, ${pruned} duplicate(s) pruned`,
    )
    // 启动刚全量导入过，把节流窗口起点设在现在，避免启动后首次打开面板立即重扫
    _lastHostSkillRefreshAt = Date.now()
    // 同理：内置技能启动时刚全量同步过，重置节流窗口
    _lastBuiltinSkillsSyncAt = Date.now()
  } catch (err) {
    log.warn(`initializeAppSkills failed: ${String(err)}`)
  }
}

/**
 * 运行期间增量发现宿主机技能（~/.claude/skills、~/.codex/skills）。
 *
 * 启动时 initializeAppSkills 只跑一次；agent 会话中新建到宿主目录的技能
 * 此后不会被发现，需重启应用。本函数挂在 command:list / skill:list 等
 * 高频入口顺带执行（带时间节流），补上这个缺口：
 *   1. autoImportHostSkills 幂等补建缺失的软链
 *   2. 仅对数据库尚未登记（按 rootPath 比对）的新软链技能入库
 *      ——不重刷已登记技能：importLocalDirectory 会以 enabled:true 覆盖
 *        用户手动禁用状态
 *   3. 有新增时去重同名软链行并重建托管插件，让当前会话后续 turn 立即可见
 *
 * @returns 本次是否登记了新技能
 */
function refreshHostSkillsIncrementally(): boolean {
  const now = Date.now()
  if (now - _lastHostSkillRefreshAt < HOST_SKILL_REFRESH_INTERVAL_MS) return false
  _lastHostSkillRefreshAt = now
  try {
    const skillService = getSkillService()
    const existingRoots = new Set(
      skillService
        .listSkills()
        .map((s) => s.rootPath)
        .filter((p): p is string => p != null),
    )
    const hostLinks = getAppSkillsManager().autoImportHostSkills()
    let added = 0
    for (const link of hostLinks) {
      // 与 importLocalDirectory 的 existing 判定同口径（resolve 后的 rootPath）
      if (existingRoots.has(path.resolve(link.linkPath))) continue
      try {
        skillService.importLocalDirectory(link.linkPath, 'linked')
        added += 1
      } catch (err) {
        log.warn(`Failed to register host skill ${link.linkPath}: ${String(err)}`)
      }
    }
    if (added > 0) {
      skillService.pruneDuplicateLinkedSkills()
      rebuildManagedSkillsPlugin()
      log.info(`Host skills incremental import: ${added} new skill(s)`)
    }
    return added > 0
  } catch (err) {
    log.warn(`refreshHostSkillsIncrementally failed: ${String(err)}`)
    return false
  }
}

function getAgentRepository(): AgentRepository {
  return new AgentRepository(getDatabase())
}

function getWorkflowRepository(): WorkflowRepository {
  return new WorkflowRepository(getDatabase())
}

/** 守卫错误 → 结构化 blockedReason（取首个阻断项，携带引用明细供 UI 展示）。 */
function toWorkflowBlockedReason(
  error: InstanceType<typeof WorkflowReferenceGuardError>,
): import('@spark/protocol').WorkflowDeleteBlockedReason {
  const blocker = error.blockers[0]
  if (blocker == null) throw new Error('workflow reference guard error had no blockers')
  switch (blocker.code) {
    case 'workflow_referenced_by_agents':
      return { code: blocker.code, agentIds: blocker.agentIds }
    case 'workflow_referenced_by_bindings':
      return { code: blocker.code, sessionIds: blocker.sessionIds }
    case 'workflow_run_resumable':
      return { code: blocker.code, runIds: blocker.runIds }
    case 'workflow_in_installed_bundle':
      return { code: blocker.code, bundleId: blocker.bundleId }
  }
}

function getRuntimeCompositionService(): RuntimeCompositionService {
  return new RuntimeCompositionService(
    new SkillRepository(getDatabase()),
    new SettingsRepository(getDatabase()),
  )
}

let _settingsService: SettingsService | null = null
function getSettingsService(): SettingsService {
  if (_settingsService == null) {
    _settingsService = new SettingsService(new SettingsRepository(getDatabase()))
  }
  return _settingsService
}

let _canvasTextOutputCapabilityCache: CanvasTextOutputCapabilityCache | null = null
function getCanvasTextOutputCapabilityCache(): CanvasTextOutputCapabilityCache {
  if (_canvasTextOutputCapabilityCache == null) {
    _canvasTextOutputCapabilityCache = new CanvasTextOutputCapabilityCache(
      new SettingsRepository(getDatabase()),
    )
  }
  return _canvasTextOutputCapabilityCache
}

let _remoteConnectionService: RemoteConnectionService | null = null
let _remoteConnectionChangeHookRegistered = false
function getRemoteConnectionService(): RemoteConnectionService {
  if (_remoteConnectionService == null) {
    _remoteConnectionService = new RemoteConnectionService(
      getSettingsService(),
      path.join(app.getPath('userData'), 'attachments', 'remote', 'telegram'),
      // 入站语音转写：本地 SenseVoice 优先，云端 audio.transcription 兜底
      createRemoteVoiceTranscriber({
        resolveMediaProviders: resolveCanvasMediaProviders,
        mediaRouter: getMediaRouterService(),
        workDir: path.join(app.getPath('userData'), 'attachments', 'remote', 'voice-transcribe'),
      }),
    )
  }
  if (!_remoteConnectionChangeHookRegistered) {
    _remoteConnectionChangeHookRegistered = true
    _remoteConnectionService.onChange((event) => {
      pushStreamEvent('stream:remote:changed', event)
    })
  }
  return _remoteConnectionService
}

let _usageLedgerService: UsageLedgerService | null = null
function getUsageLedgerService(): UsageLedgerService {
  if (_usageLedgerService == null) {
    _usageLedgerService = new UsageLedgerService(new UsageLedgerRepository(getDatabase()))
  }
  return _usageLedgerService
}

let _teamRegistryService: TeamRegistryService | null = null
function getTeamRegistryService(): TeamRegistryService {
  if (_teamRegistryService == null) {
    _teamRegistryService = new TeamRegistryService(new TeamRegistryConfigStore(getDatabase()))
  }
  return _teamRegistryService
}

let _teamMcpService: TeamMcpService | null = null
function getTeamMcpService(): TeamMcpService {
  if (_teamMcpService == null) {
    _teamMcpService = new TeamMcpService(
      new TeamRegistryConfigStore(getDatabase()),
      new McpServerRepository(getDatabase()),
      new TeamAssetPinsRepository(getDatabase()),
    )
  }
  return _teamMcpService
}

let _skillRegistryService: SkillRegistryService | null = null
function getSkillRegistryService(): SkillRegistryService {
  if (_skillRegistryService == null) {
    const binaryDir = path.join(app.getPath('userData'), 'bin')
    _skillRegistryService = new SkillRegistryService(
      getDatabase(),
      getAppSkillsManager().userDir,
      binaryDir,
      getTeamRegistryService(),
    )
    _skillRegistryService.initialize()
  }
  return _skillRegistryService
}

function getRulesService(): RulesService {
  return new RulesService(new RulesRepository(getDatabase()))
}

let _scheduledTaskService: ScheduledTaskService | null = null
/**
 * 供系统托盘菜单（Tray）使用：列出最近活跃会话。
 *
 * 与 IPC handler `session:list` 共享同一 SessionService 实例，避免重复初始化；
 * 默认取 8 条、按 updatedAt 倒序。
 */
export async function getRecentSessionsForTray(
  limit = 8,
): Promise<SessionListResponse['sessions']> {
  const result = await getSessionService().listSessions({ includeArchived: false, limit })
  return result.sessions
}

export function getScheduledTaskService(): ScheduledTaskService {
  if (_scheduledTaskService == null) {
    _scheduledTaskService = new ScheduledTaskService(
      new ScheduledTaskRepository(getDatabase()),
      new TaskExecutionRepository(getDatabase()),
    )
    // Inject executor: creates a session and sends the prompt
    _scheduledTaskService.setExecutor(scheduledTaskExecutor)
    _scheduledTaskService.setSessionTaskStateReader((sessionId) => {
      const sessionRepo = new SessionRepository(getDatabase())
      const session = sessionRepo.get(sessionId)
      if (session == null) return { kind: 'missing' as const }
      const queue = getSessionService().getQueueState({ sessionId: sessionId as SessionId })
      return {
        kind: 'available' as const,
        // submitTurn returns after durable enqueue, so queuedTurns is part of
        // the busy state even if the executor has not started yet.
        running: queue.running || queue.queuedTurns.length > 0,
        status: session.status,
      }
    })
  }
  return _scheduledTaskService
}

/**
 * 把定时任务表单的 permissionMode ('auto' / 'bypass') 映射到会话级别的
 * SessionPermissionMode；非法值返回 undefined，让 createSession / sendTurn
 * 各自回退到 agent / 运行时默认。
 */
function mapTaskPermissionMode(
  mode: string | null | undefined,
  adapter: SessionAgentAdapter,
): SessionPermissionMode | undefined {
  if (mode == null || mode === '') return undefined
  // 已经是合法的 SessionPermissionMode，直接透传
  if (
    mode === 'claude-ask' ||
    mode === 'claude-auto-edits' ||
    mode === 'claude-plan' ||
    mode === 'claude-auto' ||
    mode === 'claude-bypass' ||
    mode === 'codex-default' ||
    mode === 'codex-auto-review' ||
    mode === 'codex-full-access' ||
    mode === 'spark-default' ||
    mode === 'spark-accept-edits' ||
    mode === 'spark-plan' ||
    mode === 'spark-bypass' ||
    mode === 'spark-auto'
  ) {
    return mode
  }
  if (mode === 'bypass') {
    if (adapter === 'codex') return 'codex-full-access'
    if (adapter === 'spark') return 'spark-bypass'
    return 'claude-bypass'
  }
  if (mode === 'auto') {
    if (adapter === 'codex') return 'codex-auto-review'
    if (adapter === 'spark') return 'spark-auto'
    return 'claude-auto'
  }
  return undefined
}

/**
 * 解析定时任务的执行配置。优先级：
 *   1. 用户在任务里挑了 modelId → 用挑的 model，并定位到拥有这个 model 的 provider
 *   2. 否则用户挑了 agentId → 用 agent 自带的 model / provider
 *   3. 都没挑 → 解析默认 agent，沿用它的 provider / model
 *
 * 这样可以避免之前"executor 永远使用 defaultProfile 导致 provider 和 model 错配"
 * 的问题（例如挑了 OpenAI 的模型，但 defaultProfile 是 Anthropic，结果模型被 SDK
 * 当成 Anthropic 的请求或者被本地 CLI 兜底覆盖）。
 */
async function resolveScheduledTaskRuntime(params: {
  agentId: string | null | undefined
  modelId: string | null | undefined
}): Promise<{
  providerProfileId: string
  modelId: string | undefined
  agentId: string | undefined
  agentAdapter: SessionAgentAdapter
}> {
  const providerService = getProviderService()
  const agentRepo = getAgentRepository()
  const profiles = await providerService.listProviders()
  if (profiles.length === 0) {
    throw new Error('No provider profile available for scheduled task execution')
  }

  let providerProfileId: string | null = null
  let modelId: string | null = params.modelId ?? null
  const agentId: string | null = params.agentId ?? null
  let agentAdapterHint: SessionAgentAdapter | null = null
  /** AutoRouter 元渠道命中时的引擎声明（覆盖引擎兜底，避免把 claude router 跑成 codex）。 */
  let autoRouterAdapterHint: SessionAgentAdapter | null = null

  // 1. 任务里挑了 AutoRouter：定时任务表单的选项值即 router 的 provider id。
  //    命中则 modelId 置空——执行模型由分流器逐轮决定（与 Composer/画布口径一致）。
  if (modelId) {
    const routerOwner = profiles.find(
      (p) => p.id === modelId && p.providerType === AUTO_ROUTER_PROVIDER_TYPE,
    )
    if (routerOwner != null) {
      providerProfileId = routerOwner.id
      autoRouterAdapterHint =
        routerOwner.autoRouterConfig?.adapter === 'codex' ? 'codex' : 'claude-sdk'
      modelId = null
    }
  }

  // 2. 任务里挑了普通 modelId：找拥有这个 model 的 provider
  if (modelId && providerProfileId == null) {
    const owner = profiles.find((p) => p.defaultModel === modelId || p.modelIds.includes(modelId!))
    if (owner) providerProfileId = owner.id
  }

  // 3. 任务里挑了 agentId：补全 provider / model
  if (agentId) {
    const agent = agentRepo.get(agentId)
    if (agent != null) {
      if (modelId == null && agent.modelId != null) modelId = agent.modelId
      if (providerProfileId == null && agent.providerProfileId != null) {
        providerProfileId = agent.providerProfileId
      }
      if (agent.agentAdapter === 'claude' || agent.agentAdapter === 'claude-sdk') {
        agentAdapterHint = 'claude-sdk'
      } else if (agent.agentAdapter === 'codex') {
        agentAdapterHint = 'codex'
      }
    }
  }

  // 4. 兜底：沿用默认 agent + 默认 provider
  if (providerProfileId == null) {
    const def = profiles.find((p) => p.isDefault) ?? profiles[0]
    if (def == null) throw new Error('No provider profile available')
    providerProfileId = def.id
  }

  // 确认 providerProfileId 真的存在；不存在则回退到默认
  if (!profiles.some((p) => p.id === providerProfileId)) {
    const def = profiles.find((p) => p.isDefault) ?? profiles[0]
    providerProfileId = def?.id ?? providerProfileId
  }

  const runtimeDefaults = getRuntimePermissionDefaults()
  return {
    providerProfileId: providerProfileId!,
    modelId: modelId ?? undefined,
    agentId: agentId ?? undefined,
    agentAdapter: autoRouterAdapterHint ?? agentAdapterHint ?? runtimeDefaults.agentAdapter,
  }
}

/**
 * 【AutoDream S3（todo/2026-10-10 D3）】dream 定时任务的 prompt 约定与解析：
 * dream 轨任务由 ensureDreamSchedules 以固定 id 落库（tags=['dream','dream:<track>']，
 * prompt_template='[dream:track=<track>]'），触发时不走「拉起会话」路径，
 * 直接分发进梦境编排器。约定集中在此，executor 分支与 ensure 共用。
 */
const DREAM_TASK_TAG = 'dream'
function dreamTaskTrackTag(track: 'memory' | 'wiki'): string {
  return `dream:${track}`
}
/** 梦境会话的保守权限档：按默认 Agent（platform-manager-agent，与
 * SessionService.resolveAgent 缺省同源）档位的引擎前缀映射到最保守档，防止
 * 无人值守梦境继承 bypass / auto-edits 类免批准档位（写入只走提案通道）。 */
function dreamSafePermissionMode(): SessionPermissionMode {
  const agent = getAgentRepository().get('platform-manager-agent')
  const mode = agent?.permissionMode ?? 'claude-ask'
  if (mode.startsWith('claude')) return 'claude-ask'
  if (mode.startsWith('codex')) return 'codex-default'
  if (mode.startsWith('spark')) return 'spark-default'
  return mode.length > 0 ? (mode as SessionPermissionMode) : 'claude-ask'
}

/** dream 调度相关键（触发定时对齐的唯一键集）：与调度无关的 dream 键
 * （阈值/批量/模型等）变更不应触发对齐——updateTask 会重算 next_run_at。 */
function isDreamScheduleSettingKey(category: string, key: string): boolean {
  if (category === 'memory') {
    return (
      key === 'dreamEnabled' ||
      key === 'dreamScheduleTrigger' ||
      key === 'dreamScheduleIntervalMinutes' ||
      key === 'dreamScheduleCron'
    )
  }
  if (category === 'wiki') {
    return (
      key === 'dream/enabled' ||
      key === 'dream/scheduleTrigger' ||
      key === 'dream/scheduleIntervalMinutes' ||
      key === 'dream/scheduleCron'
    )
  }
  return false
}

function dreamTaskPrompt(track: 'memory' | 'wiki'): string {
  return `[dream:track=${track}]`
}
function parseDreamTrackFromTaskPrompt(
  promptTemplate: string,
  rawUserMessage?: string,
): 'memory' | 'wiki' | null {
  // ScheduledTaskService.executeTask 传入的 promptTemplate 是 buildExecutionPrompt
  // 包装后的文本（以 "[Scheduled Task Context]" 开头），裸模板在 userMessageDisplayContent；
  // 依次解析两者：主用裸模板，promptTemplate 兜底兼容直接调用 executor 的场景。
  for (const text of [rawUserMessage, promptTemplate]) {
    if (text == null) continue
    const m = /^\[dream:track=(memory|wiki)\]/.exec(text.trim())
    if (m != null) return m[1] as 'memory' | 'wiki'
  }
  return null
}

/**
 * 【AutoDream S3】dream 定时触发的模块级桥：编排器装配（含候选服务/会话控制
 * 依赖）在 registerAllIpcHandlers 内完成，模块级 executor 通过此桥转发。
 */
const dreamScheduledRunnerBridge: {
  fn: ((track: 'memory' | 'wiki') => DreamRunHandle) | null
} = { fn: null }

/** Executor function injected into ScheduledTaskService for running tasks */
const scheduledTaskExecutor: TaskExecutorFn = async (params) => {
  // Dream 任务分发：不创建会话，直接进梦境编排器（轨级互斥在编排器内）
  const dreamTrack = parseDreamTrackFromTaskPrompt(
    params.promptTemplate,
    params.userMessageDisplayContent,
  )
  if (dreamTrack != null) {
    const runner = dreamScheduledRunnerBridge.fn
    if (runner == null) {
      log.warn(`dream scheduled trigger skipped (track=${dreamTrack}): dream engine not ready`)
      return { error: `dream ${dreamTrack} skipped: dream engine not ready` }
    }
    const r = runner(dreamTrack)
    if (!r.ok) {
      log.warn(`dream scheduled trigger rejected (track=${dreamTrack}): ${r.message}`)
      return { error: `dream ${dreamTrack} rejected: ${r.message}` }
    }
    return { output: `dream ${dreamTrack} run ${r.runId} started` }
  }

  const sessionService = getSessionService()
  const sessionRepo = new SessionRepository(getDatabase())

  const registerScheduledRemoteTurn = (sessionId: string, turnId: string): void => {
    const connections = getRemoteConnectionService().list().connections
    const target = resolveScheduledRemoteRoute(connections, sessionId)
    if (target == null) {
      const routeCount = remoteRouteSessionOwners(connections, sessionId).filter(
        ({ connection }) => connection.enabled,
      ).length
      if (routeCount === 0) return
      log.warn(
        `Skipping scheduled remote delivery for session=${sessionId}; ${routeCount} remote routes are bound`,
      )
      return
    }
    registerRemoteTurn(turnId, sessionId, target)
  }

  if (params.sessionId != null) {
    const result = await runSessionScheduledTaskTurn(
      { ...params, sessionId: params.sessionId },
      {
        getSession: (sessionId) => sessionRepo.get(sessionId),
        submitTurn: (turn) => sessionService.submitTurn(turn),
        renameSessionTitle: (sessionId, title) => {
          sessionRepo.updateTitle(sessionId, title)
          pushStreamEvent('stream:session:renamed', { sessionId, title })
        },
      },
    )
    registerScheduledRemoteTurn(result.sessionId, result.turnId)
    return result
  }

  const team = resolveScheduledTaskTeam(
    params.agentId ? null : params.teamId,
    new TeamDefinitionRepository(getDatabase()),
    getAgentRepository(),
  )
  const executionAgentId = team?.hostAgentId ?? params.agentId
  // 按 user-selected model > agent's model > default 的优先级解析 provider/model
  const runtime = await resolveScheduledTaskRuntime({
    agentId: executionAgentId,
    modelId: params.modelId,
  })

  // Fall back to the no-project workspace so triggered sessions stay visible
  // in the session sidebar even when the task didn't specify one.
  const workspaceId = params.workspaceId ?? getNoProjectWorkspaceId() ?? undefined

  // agentAdapter / permissionMode：仅在解析到 agent 自身 adapter（非 runtime 兜底）时显式传，
  // 其余情况交给 createSession 按 agent.agentAdapter/permissionMode 回退，避免 runtime 默认覆盖 agent 配置。
  const isAgentAdapterFromAgent = runtime.agentId != null && executionAgentId != null
  const explicitAgentAdapter = isAgentAdapterFromAgent ? runtime.agentAdapter : undefined
  // mapTaskPermissionMode 仅在用户/任务显式指定时返回非 undefined；其余情况不传，让 createSession 按 agent 回退。
  const explicitPermissionMode = mapTaskPermissionMode(params.permissionMode, runtime.agentAdapter)

  // Create a new session for this execution
  await ensureNoProjectDirectoryExists()
  const created = await sessionService.createSession({
    providerProfileId: runtime.providerProfileId,
    ...(runtime.modelId != null ? { modelId: runtime.modelId } : {}),
    ...(runtime.agentId != null ? { agentId: runtime.agentId } : {}),
    ...(workspaceId != null ? { workspaceId } : {}),
    ...(explicitAgentAdapter != null ? { agentAdapter: explicitAgentAdapter } : {}),
    ...(explicitPermissionMode != null ? { permissionMode: explicitPermissionMode } : {}),
    title: `${SCHEDULED_TASK_SESSION_TITLE_PREFIX}${params.taskName}`,
  })

  if (team != null) sessionRepo.patchMetadata(created.sessionId, { team })

  // Notify renderer to refresh session list (same as session:create IPC handler)
  pushStreamEvent('stream:session:created', {
    sessionId: created.sessionId,
    session: created.session,
  })
  // 让 ScheduledTaskService 立即拿到 sessionId（运行 turn 之前），
  // 这样 runNow 可以在 turn 还在跑时就把 sessionId 返回给前端用于跳转。
  params.onSessionCreated?.(created.sessionId)

  // Send the prompt as a turn（session 已持久化 provider/model/adapter/permission，
  // sendTurn 会从 session 读回，无需重复传 agentAdapter/permissionMode）
  sessionRepo.patchMetadata(created.sessionId, {
    automation: {
      source: 'scheduled-task',
      unattended: true,
    },
  })

  try {
    const result = await sessionService.sendTurn({
      sessionId: created.sessionId,
      message: params.promptTemplate,
      ...createScheduledTaskTurnPresentation(params.userMessageDisplayContent),
      providerProfileId: runtime.providerProfileId,
      ...(runtime.modelId != null ? { modelId: runtime.modelId } : {}),
      ...(runtime.agentId != null ? { agentId: runtime.agentId } : {}),
    })
    registerScheduledRemoteTurn(created.sessionId, result.turnId)

    return {
      sessionId: created.sessionId,
      output: `Turn ${result.turnId} started`,
    }
  } finally {
    sessionRepo.patchMetadata(created.sessionId, { automation: null })
  }
}

let _permissionService: PermissionService | null = null
function getPermissionService(): PermissionService {
  if (_permissionService == null) {
    _permissionService = new PermissionService(new PermissionProfileRepository(getDatabase()))
    // Hook V2：真实权限请求进入等待时发射 permission.requested（运行时事实源）。
    getHookSystemV2({
      db: getDatabase(),
      getSessionService: () => _sessionService,
    }).attachPermissionService(_permissionService)
  }
  return _permissionService
}

function getSessionPermissionContext(sessionId: string): {
  projectId?: string
  workspaceIds?: string[]
} {
  const row = new SessionRepository(getDatabase()).get(sessionId)
  if (row == null) return {}
  let workspaceIds: string[] = []
  try {
    const parsed = JSON.parse(row.workspace_ids_json) as unknown
    if (Array.isArray(parsed)) {
      workspaceIds = parsed.filter((id): id is string => typeof id === 'string' && id.length > 0)
    }
  } catch {
    workspaceIds = []
  }
  return {
    projectId: row.project_id,
    workspaceIds,
  }
}

function applyRuntimePermissionDefaults<
  T extends {
    agentAdapter?: SessionAgentAdapter
    permissionMode?: SessionPermissionMode
    agentId?: string
  },
>(request: T): T {
  if (request.agentAdapter !== undefined && request.permissionMode !== undefined) return request

  // 感知 agent：传了 agentId 且该 agent 自身已有 agentAdapter/permissionMode 时，
  // 不用 runtime 默认覆盖——交给 createSession 内部按 agent 回退（避免 runtime 默认阻断 agent 配置）。
  if (request.agentId != null && request.agentId.length > 0) {
    const agent = getAgentRepository().get(request.agentId)
    if (agent != null) {
      const agentHasAdapter =
        request.agentAdapter !== undefined ||
        (agent.agentAdapter != null && agent.agentAdapter !== '')
      const agentHasPermission =
        request.permissionMode !== undefined ||
        (agent.permissionMode != null && agent.permissionMode !== '')
      if (agentHasAdapter && agentHasPermission) {
        return request
      }
      const defaults = getRuntimePermissionDefaults()
      return {
        ...request,
        ...(request.agentAdapter === undefined && !agentHasAdapter
          ? { agentAdapter: defaults.agentAdapter }
          : {}),
        ...(request.permissionMode === undefined && !agentHasPermission
          ? { permissionMode: defaults.permissionMode }
          : {}),
      }
    }
  }

  const defaults = getRuntimePermissionDefaults()
  return {
    ...request,
    agentAdapter: request.agentAdapter ?? defaults.agentAdapter,
    permissionMode: request.permissionMode ?? defaults.permissionMode,
  }
}

function getRuntimePermissionDefaults(): {
  agentAdapter: SessionAgentAdapter
  permissionMode: SessionPermissionMode
} {
  const value = getSettingsService().get(
    RUNTIME_PERMISSION_SETTINGS_CATEGORY,
    RUNTIME_PERMISSION_SETTINGS_KEY,
  )
  const adapter = readRuntimeAgentAdapter(value)
  const permissionMode = readRuntimePermissionMode(value, adapter)
  return { agentAdapter: adapter, permissionMode }
}

function readRuntimeAgentAdapter(value: unknown): SessionAgentAdapter {
  if (value != null && typeof value === 'object' && 'adapter' in value) {
    const adapter = (value as { adapter?: unknown }).adapter
    if (
      adapter === 'claude' ||
      adapter === 'claude-sdk' ||
      adapter === 'codex' ||
      adapter === 'spark'
    ) {
      return adapter
    }
  }
  return 'claude-sdk'
}

function readRuntimePermissionMode(
  value: unknown,
  adapter: SessionAgentAdapter,
): SessionPermissionMode {
  if (value != null && typeof value === 'object' && 'permissionMode' in value) {
    const mode = (value as { permissionMode?: unknown }).permissionMode
    if (typeof mode === 'string' && isPermissionModeForAdapter(mode, adapter)) return mode
  }
  if (adapter === 'codex') return 'codex-default'
  if (adapter === 'spark') return 'spark-default'
  return 'claude-ask'
}

function isPermissionModeForAdapter(
  value: string,
  adapter: SessionAgentAdapter,
): value is SessionPermissionMode {
  if (adapter === 'codex') {
    return (
      value === 'codex-default' || value === 'codex-auto-review' || value === 'codex-full-access'
    )
  }
  if (adapter === 'spark') {
    return (
      value === 'spark-default' ||
      value === 'spark-auto' ||
      value === 'spark-bypass' ||
      // 存量会话兼容：旧档位仍被识别，UI/引擎映射会回落到手动审批。
      value === 'spark-accept-edits' ||
      value === 'spark-plan'
    )
  }
  return (
    value === 'claude-ask' ||
    value === 'claude-auto-edits' ||
    value === 'claude-plan' ||
    value === 'claude-auto' ||
    value === 'claude-bypass'
  )
}

let _workspaceService: WorkspaceService | null = null
function getWorkspaceService(): WorkspaceService {
  if (_workspaceService == null) {
    _workspaceService = new WorkspaceService(new WorkspaceRepository(getDatabase()))
  }
  return _workspaceService
}

let _sessionService: SessionService | null = null
const pendingUserQuestions = new PendingUserQuestionStore({
  onRequest: (request) => {
    log.info('[QUESTION-DIAG] push stream:session:user-question', {
      sessionId: request.sessionId,
      questionId: request.questionId,
    })
    try {
      pushStreamEvent('stream:session:user-question', request)
    } catch (error) {
      log.error('[QUESTION-DIAG] push stream:session:user-question threw', {
        sessionId: request.sessionId,
        questionId: request.questionId,
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      })
      throw error
    }
    forwardUserQuestionToRemote(request)
  },
  onClose: (request, reason) => {
    log.info('[QUESTION-DIAG] push stream:session:user-question-closed', {
      sessionId: request.sessionId,
      questionId: request.questionId,
      reason,
    })
    try {
      pushStreamEvent('stream:session:user-question-closed', {
        questionId: request.questionId,
        sessionId: request.sessionId,
        reason,
      })
    } catch (error) {
      log.error('[QUESTION-DIAG] push stream:session:user-question-closed threw', {
        sessionId: request.sessionId,
        questionId: request.questionId,
        reason,
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      })
    }
    remoteQuestionBridge.notifyClosed(request, reason)
  },
  onDetachedAnswer: async (request, answers, context) => {
    const message = buildDetachedQuestionContinuationMessage(request, answers)
    const attachments = await recoverExistingDetachedQuestionAttachments(
      request.sessionId,
      context.sourceTurnId,
    )
    log.warn('User answered after the SDK question stream detached; enqueueing recovery turn', {
      sessionId: request.sessionId,
      questionId: request.questionId,
      sourceTurnId: context.sourceTurnId,
      attachmentCount: attachments?.length ?? 0,
    })
    await getSessionService().submitTurn({
      sessionId: request.sessionId,
      message,
      ...(attachments != null ? { attachments } : {}),
    })
  },
})

// ── 远程问答桥 ────────────────────────────────────────────────────────────────
// AskUserQuestion 触发的问题原本只推给本机渲染端；远程连接发起的回合会卡在
// 待答状态且远程端毫不知情。这里把问题转发到发起该回合的远程连接，并把远程
// 回复路由回 resolveUserQuestion，让回合继续（详见 remote-user-question-bridge.ts）。
const REMOTE_QUESTION_TARGET_TTL_MS = 30 * 60 * 1000
const lastRemoteTurnTargets = new Map<
  string,
  { connectionId: string; externalId: string; at: number }
>()
const remoteQuestionBridge = new RemoteUserQuestionBridge({
  resolveQuestion: (sessionId, questionId, answers) =>
    pendingUserQuestions.resolve(sessionId, questionId, answers),
  sendReply: async (target, text) => {
    await getRemoteConnectionService().sendReply(target.connectionId, target.externalId, text)
  },
})

function forwardUserQuestionToRemote(request: UserQuestionRequest): void {
  try {
    const target = lastRemoteTurnTargets.get(request.sessionId)
    if (target == null || Date.now() - target.at > REMOTE_QUESTION_TARGET_TTL_MS) return
    remoteQuestionBridge.forwardQuestion(request, {
      connectionId: target.connectionId,
      externalId: target.externalId,
    })
  } catch (error) {
    // 远程转发失败绝不能影响本地问答流程，否则会把本地弹卡也拖挂。
    log.warn('Failed to forward user question to remote connection', {
      sessionId: request.sessionId,
      questionId: request.questionId,
      error: error instanceof Error ? error.message : String(error),
    })
  }
}

function rememberRemoteTurnTarget(
  sessionId: string,
  target: {
    connectionId: string
    externalId: string
  },
): void {
  lastRemoteTurnTargets.set(sessionId, { ...target, at: Date.now() })
  if (lastRemoteTurnTargets.size <= 100) return
  let oldestKey: string | undefined
  let oldestAt = Number.POSITIVE_INFINITY
  for (const [key, value] of lastRemoteTurnTargets) {
    if (value.at < oldestAt) {
      oldestAt = value.at
      oldestKey = key
    }
  }
  if (oldestKey != null) lastRemoteTurnTargets.delete(oldestKey)
}
// ─────────────────────────────────────────────────────────────────────────────

type StoredRemoteTurnTarget = {
  sessionId: string
  connectionId: string
  externalId: string
  attachments: SessionAttachment[]
}

const remoteTurnTargets = new Map<string, StoredRemoteTurnTarget>()

function findRemoteApprovalTarget(
  request: PermissionApprovalRequest,
): StoredRemoteTurnTarget | null {
  if (request.turnId == null) return null
  const target = remoteTurnTargets.get(request.turnId)
  return target?.sessionId === request.sessionId ? target : null
}

const remotePermissionApprovalBridge = new RemotePermissionApprovalBridge({
  resolveApproval: (requestId, decision) =>
    getPermissionService().resolveApproval(requestId, decision),
  sendReply: async (target, text) => {
    await getRemoteConnectionService().sendReply(target.connectionId, target.externalId, text)
  },
})

function forwardPermissionApprovalToRemote(request: PermissionApprovalRequest): void {
  try {
    const target = findRemoteApprovalTarget(request)
    if (target == null) return
    const connection = getRemoteConnectionService()
      .list()
      .connections.find((item) => item.id === target.connectionId)
    if (connection == null || !connection.enabled) return
    remotePermissionApprovalBridge.forwardRequest(
      request,
      { connectionId: target.connectionId, externalId: target.externalId },
      {
        enabled: connection.capabilities.approvePermissions,
        commandPrefix: connection.commandPrefix,
      },
    )
  } catch (error) {
    // Remote delivery is best effort. A local approval must remain usable if routing fails.
    log.warn('Failed to forward permission approval to remote connection', {
      requestId: request.requestId,
      sessionId: request.sessionId,
      error: error instanceof Error ? error.message : String(error),
    })
  }
}

/**
 * 语音审批桥：语音轮次进行中的审批请求旁路给 VoiceAssistantService
 * （TTS 念问题 → 聆听「同意/拒绝」→ resolveApproval）。接手失败时本地审批卡
 * 仍然可用（stream 事件已推送），不阻塞任何路径。
 */
function forwardPermissionApprovalToVoiceAssistant(request: PermissionApprovalRequest): void {
  try {
    const service = getVoiceAssistantService()
    if (service == null) return
    service.handleApprovalRequest({
      requestId: request.requestId,
      sessionId: request.sessionId,
      toolName: request.toolName,
      action: request.action,
      riskLevel: request.riskLevel,
    })
  } catch (error) {
    log.warn('Failed to forward permission approval to voice assistant', {
      requestId: request.requestId,
      sessionId: request.sessionId,
      error: error instanceof Error ? error.message : String(error),
    })
  }
}

async function recoverExistingDetachedQuestionAttachments(
  sessionId: string,
  sourceTurnId: string | undefined,
): Promise<SessionAttachment[] | undefined> {
  try {
    const history = await getSessionService().getHistory({
      sessionId,
      limit: 200,
    })
    return await filterExistingSessionAttachments(
      recoverDetachedQuestionAttachments(history.events, sourceTurnId),
    )
  } catch (error) {
    log.warn(
      'Failed to recover attachments for detached question answer; continuing without them',
      {
        sessionId,
        sourceTurnId,
        error: error instanceof Error ? error.message : String(error),
      },
    )
    return undefined
  }
}

async function filterExistingSessionAttachments(
  attachments: SessionAttachment[] | undefined,
): Promise<SessionAttachment[] | undefined> {
  if (attachments == null || attachments.length === 0) return undefined
  const existing: SessionAttachment[] = []
  for (const attachment of attachments) {
    try {
      const stat = await fs.stat(attachment.path)
      if (attachment.type === 'directory' ? stat.isDirectory() : stat.isFile()) {
        existing.push(attachment)
      }
    } catch {
      // The original attachment may have lived in a temp directory that has since been cleaned.
    }
  }
  return existing.length > 0 ? existing : undefined
}

function registerRemoteTurn(
  turnId: string,
  sessionId: string,
  target: { connectionId: string; externalId: string },
): StoredRemoteTurnTarget {
  const stored = { ...target, sessionId, attachments: [] as SessionAttachment[] }
  remoteTurnTargets.set(turnId, stored)
  getRemoteConnectionService().startTurnFeedback(turnId, target.connectionId, target.externalId)
  if (remoteTurnTargets.size > 500) {
    const oldest = remoteTurnTargets.keys().next().value
    if (oldest != null) {
      remoteTurnTargets.delete(oldest)
      void getRemoteConnectionService().finishTurnFeedback(oldest)
    }
  }
  return stored
}

function handleRemoteTurnEvent(event: Parameters<SessionEventHandler>[0]): void {
  const target = remoteTurnTargets.get(event.turnId)
  if (target == null) return
  if (event.type === 'presented_files') {
    for (const file of event.files) {
      if (!target.attachments.some((attachment) => attachment.path === file.path)) {
        // 图片走既有图片链路；音频（如 TTS 生成的 MP3）作为文件附件收集，
        // 由 sendReply 映射到各渠道的语音投递（Telegram 语音条/飞书 opus/QQ SILK）
        if (/\.(?:png|jpe?g|webp|gif)$/iu.test(file.path)) {
          target.attachments.push({ type: 'image', path: file.path })
        } else if (/\.(?:mp3|wav|ogg|oga|opus|m4a|aac|flac|amr|slk|silk)$/iu.test(file.path)) {
          target.attachments.push({ type: 'file', path: file.path })
        }
      }
    }
  } else if (event.type === 'assistant_message' && !event.isFinal) {
    getRemoteConnectionService().updateTurnFeedback(event.turnId, {
      content: event.content,
      mode: event.mode,
      ...(event.segmentId == null ? {} : { segmentId: event.segmentId }),
    })
  } else if (event.type === 'assistant_message' && event.isFinal) {
    remoteTurnTargets.delete(event.turnId)
    void deliverRemoteTurnReply(
      getRemoteConnectionService(),
      event.turnId,
      target,
      event.content,
    ).catch((err) => {
      log.warn(`Failed to send remote assistant reply: ${describeDeliveryError(err)}`)
      notifyRemoteDeliveryFailure(target, err)
    })
  } else if (event.type === 'agent_error') {
    remoteTurnTargets.delete(event.turnId)
    const service = getRemoteConnectionService()
    const commandPrefix = service
      .list()
      .connections.find((connection) => connection.id === target.connectionId)?.commandPrefix
    void service
      .finishTurnFeedback(event.turnId)
      .then(() =>
        service.sendReply(
          target.connectionId,
          target.externalId,
          buildRemoteErrorGuidance(event.message, commandPrefix),
        ),
      )
      .catch((err) => {
        log.warn(`Failed to send remote error reply: ${describeDeliveryError(err)}`)
      })
  } else if (event.type === 'agent_status' && event.status === 'completed') {
    // A terminal status can precede the persisted final message. Give the final
    // event a moment, then recover it from history before retiring the target.
    const turnId = event.turnId
    const sessionId = event.sessionId
    void (async () => {
      await new Promise((resolve) => setTimeout(resolve, 300))
      if (remoteTurnTargets.get(turnId) !== target) return
      try {
        if (await sendRemoteTurnReplyFromHistory(sessionId, turnId, target)) return
      } catch (error) {
        log.warn(`Failed to recover completed remote reply: ${describeDeliveryError(error)}`)
        notifyRemoteDeliveryFailure(target, error)
        return
      }
      if (remoteTurnTargets.get(turnId) !== target) return
      remoteTurnTargets.delete(turnId)
      const service = getRemoteConnectionService()
      // 历史里找不到 final 事件时，用 Telegram 流式预览草稿兜底投递，
      // 避免「turn 完成但终态事件丢失」导致回复整体丢失。
      const draft = service.getTurnFeedbackDraft(turnId)
      if (draft != null) {
        await deliverRemoteTurnReply(service, turnId, target, draft).catch((err) => {
          log.warn(`Failed to send draft remote reply: ${describeDeliveryError(err)}`)
          notifyRemoteDeliveryFailure(target, err)
        })
        return
      }
      const settled = await service.finishTurnFeedback(turnId)
      if (!settled) {
        const commandPrefix = service
          .list()
          .connections.find((connection) => connection.id === target.connectionId)?.commandPrefix
        const prefix = commandPrefix?.trim() || '/'
        await service
          .sendReply(
            target.connectionId,
            target.externalId,
            `本轮任务已完成，但没有产生可发送的文本回复。发送 ${prefix}history 可查看本轮详情，发送 ${prefix}status 可检查连接状态。`,
          )
          .catch((err) => {
            log.error(
              `远程空回复通知投递失败: connection=${target.connectionId} ${describeDeliveryError(err)}`,
            )
          })
      }
    })().catch((error) => log.warn(`Failed to settle remote turn: ${describeDeliveryError(error)}`))
  } else if (
    event.type === 'agent_status' &&
    (event.status === 'cancelled' || event.status === 'error')
  ) {
    remoteTurnTargets.delete(event.turnId)
    void getRemoteConnectionService().finishTurnFeedback(event.turnId)
  }
}

/**
 * 回复投递失败后的最后一搏：把「投递失败」本身告知远程端。
 * sendReply 自带网络重试；这条通知的失败只落桌面日志，不再级联通知。
 */
function notifyRemoteDeliveryFailure(
  target: { connectionId: string; externalId: string },
  error: unknown,
): void {
  const service = getRemoteConnectionService()
  const commandPrefix = service
    .list()
    .connections.find((connection) => connection.id === target.connectionId)?.commandPrefix
  void service
    .sendReply(
      target.connectionId,
      target.externalId,
      buildRemoteDeliveryFailureNotice(
        error instanceof Error ? error.message : String(error),
        commandPrefix,
      ),
    )
    .catch((notifyErr) => {
      log.error(
        `远程投递失败通知也无法送达: connection=${target.connectionId} ` +
          `replyError=${describeDeliveryError(error)} notifyError=${describeDeliveryError(notifyErr)}`,
      )
    })
}

async function sendRemoteTurnReplyFromHistory(
  sessionId: string,
  turnId: string,
  target: { connectionId: string; externalId: string; attachments: SessionAttachment[] },
): Promise<boolean> {
  const history = await getSessionService().getHistory({ sessionId, limit: 200 })
  const final = history.events.find(
    (event) =>
      event.turnId === turnId &&
      event.type === 'assistant_message' &&
      event.isFinal &&
      event.content.trim().length > 0,
  )
  if (final == null || final.type !== 'assistant_message') return false
  if (remoteTurnTargets.get(turnId) !== target) return true
  remoteTurnTargets.delete(turnId)
  await deliverRemoteTurnReply(getRemoteConnectionService(), turnId, target, final.content)
  return true
}

function toSDKApprovalScope(
  decision: PermissionApprovalDecision | undefined,
): 'once' | 'session' | 'project' | 'global' | undefined {
  switch (decision) {
    case 'allow-once':
      return 'once'
    case 'allow-session':
      return 'session'
    case 'allow-project':
      return 'project'
    case 'allow-global':
      return 'global'
    default:
      return undefined
  }
}

function getSessionService(): SessionService {
  if (isSessionServiceShutdownStarted()) {
    throw new Error('Session service is shutting down')
  }
  if (_sessionService == null) {
    const onEvent: SessionEventHandler = (event) => {
      pushStreamEvent('stream:session:agent-event', event)
      handleRemoteTurnEvent(event)
      handleVoiceAssistantTurnEvent(event)
      if (event.type === 'agent_status' && event.status === 'error') {
        _scheduledTaskService?.handleSessionError(event.sessionId, event.message)
      }
    }
    const onApproval: ApprovalHandler = async (sessionId, toolName, toolInput, sdkContext) => {
      let selectedDecision: PermissionApprovalDecision | undefined
      const permissionContext = getSessionPermissionContext(sessionId)
      // 注意不要传 forcePrompt：SDK 升级到审批回调时，需要先经过当前权限 profile
      // 的规则判定（allow 自动放行 / deny 自动拦截），只有 ask/ask-twice 才弹卡。
      // 早期这里固定 forcePrompt:true，导致设置页改的规则从不生效。
      const allowed = await getPermissionService().requestApproval(
        sessionId,
        toolName,
        toolInput,
        (req) => {
          pushStreamEvent('stream:permission:approval-request', req)
          forwardPermissionApprovalToRemote(req)
          forwardPermissionApprovalToVoiceAssistant(req)
        },
        {
          ...permissionContext,
          sdkRequestId: sdkContext.requestId,
          ...(sdkContext.turnId != null ? { turnId: sdkContext.turnId } : {}),
          // 高危询问与 MCP 来源徽标（Claude SDK 0.3.278+）：从 canUseTool 回调
          // 上下文透传到审批卡数据结构。
          ...(sdkContext.defaultToNo === true ? { defaultToNo: true } : {}),
          ...(sdkContext.suppressAlwaysAllowRule === true ? { suppressAlwaysAllowRule: true } : {}),
          ...(sdkContext.mcpServer != null ? { mcpServer: sdkContext.mcpServer } : {}),
          onDecision: (decision) => {
            selectedDecision = decision
          },
          // 超时/会话取消导致审批失效时主动收回卡片，否则渲染端会一直挂着一张
          // 点了也没用的审批卡（resolveApproval 已经找不到这个 requestId）。
          onExpire: (expired) => {
            pushStreamEvent('stream:permission:approval-resolved', expired)
            remotePermissionApprovalBridge.notifyExpired(expired)
            // 语音审批桥：清除语音侧挂起态，防止劫持后续对话轮次
            try {
              getVoiceAssistantService()?.handleApprovalExpired()
            } catch {
              // 语音桥通知失败不影响过期流程
            }
            // 写一条会话时间线记录：toast 10 秒就消失，但用户翻历史时需要看到
            // 「为什么 agent 跳过了这一步」的可追溯解释。
            if (expired.reason === 'timeout' || expired.reason === 'cancelled') {
              getSessionService().recordPermissionOutcome(expired.sessionId, {
                reason: expired.reason,
                toolName: expired.toolName ?? '',
                ...(expired.timeoutMs != null ? { timeoutMs: expired.timeoutMs } : {}),
              })
            }
          },
        },
      )
      const scope = toSDKApprovalScope(selectedDecision)
      return {
        allowed,
        ...(scope != null ? { scope } : {}),
      }
    }
    const onApprovalCancel = (sessionId: string) => {
      getPermissionService().cancelPendingApprovals(sessionId)
      pendingUserQuestions.cancelSession(sessionId)
    }
    const onQueueChanged: SessionQueueChangedHandler = (snapshot) => {
      pushStreamEvent('stream:session:queue-changed', snapshot)
    }
    const onQuestion: QuestionHandler = async (sessionId, questions, context) => {
      log.info('[QUESTION-DIAG] QuestionHandler invoked by SDK executor', {
        sessionId,
        turnId: context.turnId ?? null,
        questionId: context.questionId ?? null,
        signalProvided: context.signal != null,
        signalAborted: context.signal?.aborted ?? null,
        requestId: context.requestId ?? null,
        questionCount: questions.length,
      })
      return pendingUserQuestions.request({
        questionId: context.questionId ?? crypto.randomUUID(),
        sessionId,
        questions,
        sourceTurnId: context.turnId,
        ...(context.signal != null ? { signal: context.signal } : {}),
      })
    }
    const onHookTrigger: HookTriggerHandler = (sessionId, node, context) => {
      // 异步触发 hook，不阻塞事件流
      triggerHook(sessionId, node, context).catch((err) => {
        log.warn(`Failed to trigger hook: ${String(err)}`)
      })
    }
    const onSessionRenamed: SessionRenamedHandler = (sessionId, title) => {
      pushStreamEvent('stream:session:renamed', { sessionId, title })
    }
    // 平台资源通过 MCP 工具发生变更时向 renderer 广播：常规配置走
    // stream:config:changed；sub-app 走既有专属目录流。常规分支与本文件
    // typedIpcHandle('agent:create'/...) 等内部调用的 pushConfigChanged 同语义。
    const onPlatformConfigChanged: PlatformConfigChangedHandler = (scope, action, id) => {
      if (scope === 'session-dispatch') {
        pushStreamEvent('stream:session:list-changed', {
          source: 'session-dispatch',
          ...(id != null ? { sessionId: id } : {}),
        })
        return
      }
      // 子应用目录变化走专属流（renderer 的 App.tsx 订阅后转发为
      // spark:sub-app-directory-changed renderer 事件，侧栏菜单、胶囊启动器、
      // 管理页与运行页统一刷新）；不进 stream:config:changed，避免无关心方误刷。
      if (scope === 'sub-app') {
        pushStreamEvent('stream:subapp:directory-changed', {})
        return
      }
      pushConfigChanged(scope, action, id)
      // bridge 通过 MCP 工具增删/切换技能（install/uninstall/toggle）后，
      // 原地重建 SDK 原生托管插件目录，使新装/启停的技能对当前及后续 session 的
      // Claude 原生渐进式披露立即可见（_plugin 为固定路径，每 turn 重新解析）。
      if (scope === 'skill') rebuildManagedSkillsPlugin()
    }
    _sessionService = new SessionService(
      getDatabase(),
      onEvent,
      onApproval,
      onApprovalCancel,
      onQueueChanged,
      onQuestion,
      onHookTrigger,
      onSessionRenamed,
      onPlatformConfigChanged,
      // 共享同一个 McpService 单例：UI 的 mcp:create/update/enable 走的就是
      // getMcpService()，boot 时也是在这个实例上调用 startAllEnabled()。若
      // SessionService 自建一份，agent 侧的 mcp_status / getServerStatus 会
      // 永远查到一个从未启动过连接的幽灵实例，无论真实服务器是否可用都报 disconnected。
      getMcpService(),
      getMcpOAuthService(),
    )
    const pluginManager = getPluginManager()
    void pluginManager.initialize().catch((error) => {
      log.warn(`Failed to initialize built-in plugins: ${String(error)}`)
    })
    _sessionService.setPluginManager(pluginManager)
    _sessionService.setCustomToolService(getCustomToolService())
    _sessionService.setScheduledTaskService(getScheduledTaskService())
    registerSessionServiceForShutdown(_sessionService)
    // 接入画布 Agent 桥：仅当 session 已 attach 到画布弹窗时返回 MCP server
    _sessionService.setCanvasMcpProvider(getCanvasHostBridge().asMcpProvider())
    // 接入工作流 Agent 桥：仅当 session 已 attach 到工作流编辑器 Agent 面板时返回 MCP server
    _sessionService.setWorkflowMcpProvider(getWorkflowHostBridge().asMcpProvider())
    _sessionService.setBrowserAutomationMcpProvider(browserAutomationMcpProvider)
    _sessionService.setComputerUseMcpProvider(computerUseMcpProvider)
    // 接入主动推送投递器：spark_notify.notify_user → 会话绑定远程路由逐条投递，
    // 未绑定（或渠道关闭 proactivePush）时回落桌面系统通知（点击跳转对应会话）。
    _sessionService.setRemotePushProvider({
      notifyUser: (sessionId, text, title) =>
        deliverProactivePush(getRemoteConnectionService(), sessionId, text, title, {
          showDesktopNotification: (request) =>
            showSystemNotification(request.title, request.body, request.navigationTarget),
        }),
    })
    // 会话引擎级 worktree 状态变化（agent 工具上报）→ 推流渲染层更新分支显示与徽标
    _sessionService.setSessionWorktreeChangedHandler((sessionId, worktree) => {
      pushStreamEvent('stream:session:worktree-changed', { sessionId, worktree })
    })
    // Wiki 里程碑沉淀产出候选 → 推流渲染层弹右上角 toast + 候选区徽标刷新
    _sessionService.setWikiCandidatesReadyHandler((sessionId, inserted) => {
      pushStreamEvent('stream:wiki:candidates-ready', { sessionId, inserted })
    })
    // Hook V2：挂生命周期桥（发射七类 MVP 事件）并启动崩溃恢复 + Worker 轮询
    getHookSystemV2({
      db: getDatabase(),
      getSessionService: () => _sessionService,
    }).attachSessionService(_sessionService)
  }
  return _sessionService
}

/**
 * 按来源解析导入会话使用的 Provider / adapter：
 *   claude-code → 本地 Claude CLI provider（不可用则任一 anthropic / 默认 provider）
 *   codex       → 本地 Codex CLI provider（不可用则任一 openai / 默认 provider）
 *   zcode       → 按会话后端引擎（providerHint）：claude→claude 分支、codex→codex 分支、
 *                 glm / 未知→claude-sdk + anthropic fallback（GLM coding plan 兼容 anthropic 协议）
 *   workbuddy / qoder → 均为 Claude Code 系 transcript（历史事件可被 claude-sdk 直接回放），
 *                 续聊统一走 claude-sdk + anthropic fallback；不复用本地 Claude CLI provider，
 *                 因其登录态与这两个 App 并不同源。
 */
async function resolveImportProvider(
  source: HistoryImportSource,
  providerHint?: string,
): Promise<ImportProviderResolution> {
  const svc = getProviderService()
  const profiles = await svc.listProviders()
  const pickFallback = (preferred: 'anthropic' | 'openai') =>
    profiles.find((p) => p.provider === preferred) ??
    profiles.find((p) => p.isDefault) ??
    profiles[0]

  if (source === 'claude-code' || (source === 'zcode' && providerHint === 'claude')) {
    let profileId: string | undefined
    if (await svc.isLocalCliAvailable()) {
      profileId = (await svc.ensureLocalCliProvider()).id
    } else {
      profileId = pickFallback('anthropic')?.id
    }
    if (profileId == null) throw new Error('没有可用的 Provider，请先在「Providers」中添加')
    return {
      providerProfileId: profileId,
      agentAdapter: 'claude-sdk',
      permissionMode: 'claude-ask',
    }
  }

  if (source === 'codex' || (source === 'zcode' && providerHint === 'codex')) {
    let profileId: string | undefined
    if (await svc.isLocalCodexCliAvailable()) {
      profileId = (await svc.ensureLocalCodexCliProvider()).id
    } else {
      profileId = pickFallback('openai')?.id
    }
    if (profileId == null) throw new Error('没有可用的 Provider，请先在「Providers」中添加')
    return { providerProfileId: profileId, agentAdapter: 'codex', permissionMode: 'codex-default' }
  }

  // zcode 的 glm / 未知后端，以及 WorkBuddy / Qoder：续聊走 claude-sdk + anthropic 协议
  // fallback（zcode 的默认后端为 GLM coding plan 的 anthropic 兼容端点；WorkBuddy / Qoder
  // 为 Claude Code 系 transcript，事件结构可直接被 claude-sdk 回放）。
  // 不复用本地 Claude CLI provider——其登录态与这些来源的会话并不同源。
  const profileId = pickFallback('anthropic')?.id
  if (profileId == null) throw new Error('没有可用的 Provider，请先在「Providers」中添加')
  return { providerProfileId: profileId, agentAdapter: 'claude-sdk', permissionMode: 'claude-ask' }
}

/** 构造一次性 HistoryImportService（可选进度回调） */
function createHistoryImportService(
  onProgress?: (progress: HistoryImportProgress) => void,
): HistoryImportService {
  const gitWorktreeService = new GitWorktreeService()
  return new HistoryImportService({
    db: getDatabase(),
    resolveProvider: resolveImportProvider,
    createSession: async (params) => {
      const created = await getSessionService().createSession({
        title: params.title,
        workspaceId: params.workspaceId,
        providerProfileId: params.providerProfileId,
        agentAdapter: params.agentAdapter,
        permissionMode: params.permissionMode,
        ...(params.modelId != null ? { modelId: params.modelId } : {}),
      })
      return { sessionId: created.sessionId }
    },
    // worktree 归一化：把 worktree cwd 推导为主仓库根，使 worktree 会话归并到主项目分组。
    // 非 git 目录或 git 不可用时返回 null，调用方回落到原始 cwd。
    resolveMainRepoRoot: async (cwd: string) => {
      try {
        return await gitWorktreeService.resolveMainRepoRoot(cwd)
      } catch {
        return null
      }
    },
    ...(onProgress != null ? { onProgress } : {}),
  })
}

/** Resolve a pending user question with the provided answers */
export function resolveUserQuestion(
  sessionId: string,
  questionId: string,
  answers: Record<string, unknown>,
): Promise<boolean> {
  return pendingUserQuestions.resolve(sessionId, questionId, answers)
}

function getSessionNotificationTitle(sessionId: string, fallback: string): string {
  try {
    const title = new SessionRepository(getDatabase()).get(sessionId)?.title?.trim()
    return title != null && title.length > 0 ? title : fallback
  } catch (err) {
    log.warn(`Failed to resolve session notification title: ${String(err)}`)
    return fallback
  }
}

/**
 * 触发 Hook
 * 内部函数，用于在 SessionService 中触发 hook
 */
async function triggerHook(
  sessionId: string,
  node: HookNode,
  context?: { title?: string; body?: string },
): Promise<boolean> {
  try {
    // Hooks V2 迁移后（所有权 v2），已迁移节点由 V2 定义接管，legacy 路径短路防双发；
    // permission_request 未迁移（plan 审批仍依赖本路径），继续走 legacy。
    if (isLegacyNodeTakenOverByHooksV2(node)) {
      return false
    }
    // 直接调用 hook 逻辑（不通过 IPC）
    // 迁移期双读：renderer 历史上写 ('hooks','data')，主进程读 ('hooks','config')。
    const hookConfigValue =
      getSettingsService().get('hooks', 'config') ?? getSettingsService().get('hooks', 'data')
    const globalHookConfig = parseHookConfig(hookConfigValue)
    const agentHookConfig = readAgentHookConfig(sessionId)
    const hookConfig = agentHookConfig.enabled ? agentHookConfig : globalHookConfig

    if (!hookConfig.enabled) {
      return false
    }

    const nodeConfig = hookConfig.nodes[node]
    if (!nodeConfig) {
      return false
    }

    let triggered = false

    // 播放提示音
    if (nodeConfig.sound) {
      try {
        shell.beep()
        triggered = true
      } catch (err) {
        log.warn(`Failed to play sound: ${String(err)}`)
      }
    }

    // 显示系统通知
    if (nodeConfig.notification) {
      try {
        const fallbackTitle = context?.title ?? getNodeDefaultTitle(node)
        const notificationTitle = getSessionNotificationTitle(sessionId, fallbackTitle)
        const notificationBody = context?.body ?? getNodeDefaultBody(node)
        showSystemNotification(notificationTitle, notificationBody, {
          target: 'session',
          sessionId,
          reason: node,
        })
        triggered = true
      } catch (err) {
        log.warn(`Failed to show notification: ${String(err)}`)
      }
    }

    return triggered
  } catch (err) {
    log.warn(`Failed to trigger hook: ${String(err)}`)
    return false
  }
}

function readAgentHookConfig(sessionId: string): HookConfigInternal {
  const session = new SessionRepository(getDatabase()).get(sessionId)
  if (session == null) return { ...DEFAULT_HOOK_CONFIG_INTERNAL, enabled: false }
  const agent = getAgentRepository().get(session.agent_id ?? 'platform-manager-agent')
  if (agent == null) return { ...DEFAULT_HOOK_CONFIG_INTERNAL, enabled: false }
  return parseHookConfig(agent.hookConfig, { ...DEFAULT_HOOK_CONFIG_INTERNAL, enabled: false })
}

/**
 * Hooks V2 所有权检查：迁移（§16）切到 v2 后，session_end / session_fail /
 * ask_user_question 由 V2 内置定义接管，legacy 触发路径短路防止双发。
 * permission_request 不迁移（plan 审批仍依赖 legacy 路径），永不由本函数短路。
 */
function isLegacyNodeTakenOverByHooksV2(node: HookNode): boolean {
  if (node !== 'session_end' && node !== 'session_fail' && node !== 'ask_user_question') {
    return false
  }
  try {
    return new HookLegacyMigrationService(getDatabase()).getOwnership() === 'v2'
  } catch (err) {
    log.warn(`hooks v2 ownership check failed: ${String(err)}`)
    return false
  }
}

function applyTelemetrySettings(value: unknown): void {
  setLogLevel(resolveTelemetryLogLevel(value))
}

/**
 * performance 组配置灌注（启动 seed + settings:set 热更新共用）。
 * data JSON 形态：{ monitor?, thresholds?, hysteresis?, governance?, workflow?,
 * workflowMemory?, toolResult? }；
 * monitor/thresholds/hysteresis → ResourceMonitor（百分比与系数，无字节），
 * governance → DispatchGovernor，workflow → 工作流执行治理，
 * workflowMemory → M4 state/executions 截断与快照节流，toolResult → M4
 * in-process 工具结果 envelope 化阈值。
 * 组缺失不触碰对应模块（保持当前配置）；session service 未就绪时跳过（启动期竞态兜底）。
 * 空对象 `{}` 为「恢复默认」信号：全模块灌注空配置，normalize 后回落各默认值
 * （渲染端 resetSettings 即写 `{}`）。
 */
function applyPerformanceSettings(value: unknown): void {
  if (_sessionService == null) return
  if (value == null || typeof value !== 'object') return
  const data = value as Record<string, unknown>
  const resetAll = Object.keys(data).length === 0
  if (resetAll || data.monitor != null || data.thresholds != null || data.hysteresis != null) {
    _sessionService.setResourceMonitorConfig({
      ...((data.monitor != null && typeof data.monitor === 'object' ? data.monitor : {}) as Record<
        string,
        unknown
      >),
      ...(data.thresholds != null ? { thresholds: data.thresholds } : {}),
      ...(data.hysteresis != null ? { hysteresis: data.hysteresis } : {}),
    })
  }
  if (resetAll || data.governance != null) {
    // governor.reconfigure 为合并语义（{...previous, ...raw}），空对象不会重置；
    // 恢复默认需显式灌默认配置。
    _sessionService.setDispatchGovernanceConfig(
      resetAll ? DEFAULT_DISPATCH_GOVERNANCE_CONFIG : data.governance,
    )
  }
  if (resetAll || data.workflow != null) {
    _sessionService.setWorkflowExecutionGovernance(resetAll ? {} : data.workflow)
  }
  if (resetAll || data.workflowMemory != null) {
    _sessionService.setWorkflowMemoryGovernance(resetAll ? {} : data.workflowMemory)
  }
  if (resetAll || data.toolResult != null) {
    _sessionService.setInProcessToolResultGovernance(resetAll ? {} : data.toolResult)
  }
}

function getStartupSettings(): { supported: boolean; openAtLogin: boolean; openAsHidden: boolean } {
  try {
    const settings = app.getLoginItemSettings()
    return {
      supported: true,
      openAtLogin: settings.openAtLogin,
      openAsHidden: settings.openAsHidden,
    }
  } catch (err) {
    log.warn(`Failed to read startup settings: ${String(err)}`)
    return { supported: false, openAtLogin: false, openAsHidden: false }
  }
}

function parseRemoteCommand(
  message: string,
  prefix: string,
): { name: string; args: string[]; text: string } {
  const trimmed = message.trim()
  const effectivePrefix = prefix.trim() || '/'
  const body = trimmed.startsWith(effectivePrefix)
    ? trimmed.slice(effectivePrefix.length).trim()
    : `send ${trimmed}`
  const [name = 'help', ...args] = body.split(/\s+/).filter(Boolean)
  return { name: name.toLowerCase().replace(/_/g, '-'), args, text: body }
}

function formatRemoteCommand(
  connection: Pick<RemoteConnectionConfig, 'commandPrefix'>,
  name: string,
  argument?: string,
): string {
  const prefix = connection.commandPrefix.trim() || '/'
  return `${prefix}${name}${argument == null ? '' : ` ${argument}`}`
}

function formatRemoteCommandUsage(
  usage: string,
  connection: Pick<RemoteConnectionConfig, 'commandPrefix'>,
): string {
  const prefix = connection.commandPrefix.trim() || '/'
  return usage.replace(/^\/([a-z][a-z-]*)/iu, `${prefix}$1`)
}

const REMOTE_SELECTION_CACHE_TTL_MS = 10 * 60_000
const remoteSelectionCache = new Map<string, { expiresAt: number; rows: RemoteSelectionRow[] }>()
const remoteSelectionActive = new Map<string, { kind: RemoteSelectionKind; expiresAt: number }>()
const remoteAuditLog: Array<{
  at: string
  connectionId: string
  command: string
  ok: boolean
  target?: string
  error?: string
}> = []

function cacheRemoteSelection(
  connectionId: string,
  kind: RemoteSelectionKind,
  rows: RemoteSelectionRow[],
): void {
  const expiresAt = Date.now() + REMOTE_SELECTION_CACHE_TTL_MS
  remoteSelectionCache.set(`${connectionId}:${kind}`, {
    expiresAt,
    rows,
  })
  if (rows.length === 0) remoteSelectionActive.delete(connectionId)
  else remoteSelectionActive.set(connectionId, { kind, expiresAt })
  if (remoteSelectionCache.size > 200) {
    for (const [key, value] of remoteSelectionCache) {
      if (value.expiresAt < Date.now()) remoteSelectionCache.delete(key)
    }
  }
}

function getCachedRemoteSelection(
  connectionId: string,
  kind: RemoteSelectionKind,
): RemoteSelectionRow[] | null {
  const cached = remoteSelectionCache.get(`${connectionId}:${kind}`)
  if (cached == null || cached.expiresAt < Date.now()) return null
  return cached.rows
}

function getActiveRemoteSelectionKind(connectionId: string): RemoteSelectionKind | null {
  const active = remoteSelectionActive.get(connectionId)
  if (active == null || active.expiresAt < Date.now()) {
    if (active != null) remoteSelectionActive.delete(connectionId)
    return null
  }
  if (getCachedRemoteSelection(connectionId, active.kind) == null) {
    remoteSelectionActive.delete(connectionId)
    return null
  }
  return active.kind
}

const REMOTE_SELECTION_COMMANDS: Record<RemoteSelectionKind, string> = {
  providers: 'use-provider',
  models: 'use-model',
  agents: 'use-agent',
  sessions: 'use-session',
  workspaces: 'use-project',
  permissions: 'use-permission',
  reasoning: 'use-reasoning',
  windows: 'focus',
}

function appendRemoteAudit(entry: Omit<(typeof remoteAuditLog)[number], 'at'>): void {
  remoteAuditLog.push({ at: new Date().toISOString(), ...entry })
  if (remoteAuditLog.length > 200) remoteAuditLog.splice(0, remoteAuditLog.length - 200)
}

async function createRemoteSession(
  connectionId: string,
  workspaceId?: string,
  externalId?: string,
): Promise<{ sessionId: string; connectionName: string }> {
  const remoteService = getRemoteConnectionService()
  const base = remoteService.list().connections.find((item) => item.id === connectionId)
  if (base == null) throw new Error('远程连接不存在')
  const connection =
    externalId == null
      ? base
      : withRemoteRouteDefaults(base, remoteService.ensureRouteBinding(connectionId, externalId))
  // 只在对话渠道中解析（与渲染端选择器同口径）：连接默认值若是多媒体/向量渠道
  // （历史遗留或删除级联前的旧数据），建出的远程会话 turn 必然失败。
  const providers = (await getProviderService().listProviders()).filter(
    isConversationalProviderCandidate,
  )
  const provider =
    connection.defaultProviderProfileId != null
      ? providers.find((item) => item.id === connection.defaultProviderProfileId)
      : (providers.find((item) => item.isDefault) ?? providers[0])
  if (provider == null) {
    throw new Error('没有可用 Provider，请先在设置中配置模型 Provider。')
  }
  const effectiveModelId =
    connection.defaultModelId != null && provider.modelIds.includes(connection.defaultModelId)
      ? connection.defaultModelId
      : provider.defaultModel
  await ensureNoProjectDirectoryExists()
  const defaults = getRuntimePermissionDefaults()
  const configuredAgent =
    connection.defaultAgentId != null
      ? getAgentRepository().get(connection.defaultAgentId)
      : undefined
  const configuredAdapter = configuredAgent?.agentAdapter
  const preferredAdapter: SessionAgentAdapter =
    configuredAdapter === 'claude' ||
    configuredAdapter === 'claude-sdk' ||
    configuredAdapter === 'codex' ||
    configuredAdapter === 'spark'
      ? configuredAdapter
      : defaults.agentAdapter
  // 与语音建会话同规则：引擎按渠道协议校准，防止 codex 引擎 + Anthropic 协议渠道
  // 这类注定 403 的组合（远程连接与语音一样不经渲染端兼容性校验）。
  const agentAdapter = resolveCompatibleSessionAdapter(
    toAdapterCompatProvider(provider),
    preferredAdapter,
  )
  if (agentAdapter !== preferredAdapter) {
    log.info(
      `[remote] session adapter ${preferredAdapter} incompatible with provider ${provider.name} (${provider.providerType ?? provider.provider}); remapped to ${agentAdapter}`,
    )
  }
  const permissionRows = getRemotePermissionRows(agentAdapter)
  const configuredPermission = permissionRows.some(
    (row) => row.id === connection.defaultPermissionMode,
  )
    ? connection.defaultPermissionMode
    : undefined
  const effectiveWorkspaceId = workspaceId ?? connection.defaultWorkspaceId
  const created = await getSessionService().createSession({
    providerProfileId: provider.id,
    ...(effectiveModelId.length > 0 ? { modelId: effectiveModelId } : {}),
    ...(connection.defaultAgentId != null ? { agentId: connection.defaultAgentId } : {}),
    agentAdapter,
    permissionMode: configuredPermission ?? defaultRemotePermissionMode(agentAdapter),
    reasoningEffort: connection.defaultReasoningEffort ?? 'max',
    ...(effectiveWorkspaceId != null ? { workspaceId: effectiveWorkspaceId } : {}),
    title: `远程会话 · ${connection.name}`,
  })
  pushStreamEvent('stream:session:created', {
    sessionId: created.sessionId,
    session: created.session,
  })
  const nextDefaults = {
    defaultSessionId: created.sessionId,
    defaultProviderProfileId: provider.id,
    ...(effectiveModelId.length > 0 ? { defaultModelId: effectiveModelId } : {}),
    ...(effectiveWorkspaceId != null ? { defaultWorkspaceId: effectiveWorkspaceId } : {}),
  }
  if (externalId == null) remoteService.updateConnectionDefaults(connection.id, nextDefaults)
  else remoteService.updateRouteDefaults(connection.id, externalId, nextDefaults)
  return { sessionId: created.sessionId, connectionName: connection.name }
}

/**
 * 移动桥接建会话（小程序「新建远程会话」）。
 *
 * 与 createRemoteSession 同规则（默认对话渠道 + 引擎协议校准 + 权限缺省），
 * 但不依赖远程连接配置——移动端会话的渠道/模型就是桌面端默认值。
 */
async function createMobileBridgeSession(
  title?: string,
  projectId?: string,
): Promise<MobileBridgeSessionSummary> {
  const providers = (await getProviderService().listProviders()).filter(
    isConversationalProviderCandidate,
  )
  const provider = providers.find((item) => item.isDefault) ?? providers[0]
  if (provider == null) {
    throw new Error('没有可用 Provider，请先在设置中配置模型 Provider。')
  }
  const defaults = getRuntimePermissionDefaults()
  const agentAdapter = resolveCompatibleSessionAdapter(
    toAdapterCompatProvider(provider),
    defaults.agentAdapter,
  )
  await ensureNoProjectDirectoryExists()
  const created = await getSessionService().createSession({
    providerProfileId: provider.id,
    modelId: provider.defaultModel,
    agentAdapter,
    permissionMode: defaultRemotePermissionMode(agentAdapter),
    reasoningEffort: 'max',
    // 标题：没给就落「新会话」（属于可派生占位，首轮会用用户首条消息改写，
    // 不再固定成「移动端会话」导致整屏同名）；末尾统一挂来源后缀，派生/精炼都会保留。
    title: buildBridgeSessionTitle(title),
    // 归属项目（workspace）：project_id 即主 workspace id，缺省落 default
    ...(projectId != null && projectId !== '' ? { workspaceId: projectId } : {}),
  })
  return {
    id: created.sessionId,
    title: created.session.title,
    status: created.session.status,
    updatedAt: created.session.updatedAt,
    preview: '',
    projectId: created.session.projectId,
    pinnedAt: created.session.pinnedAt ?? null,
  }
}

/**
 * 移动桥接账号校验：小程序持 edu-server JWT 配对，桌面端用同一 token 调 /me
 * 验明正身（同账号即授权，无需额外配对码）。
 */
async function validateMobileAccountToken(
  token: string,
): Promise<{ userId: string; account: string } | null> {
  const base = getAuthService().getEduClient().getBaseUrl().replace(/\/+$/, '')
  try {
    const res = await fetch(`${base}/api/v1/me`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(15_000),
    })
    if (!res.ok) return null
    const json = (await res.json()) as {
      code?: number
      data?: { id?: number | string; account?: string }
    }
    if (json.code !== 0 || json.data?.id == null) return null
    return {
      userId: String(json.data.id),
      account: json.data.account ?? '',
    }
  } catch (error) {
    log.warn(`mobile bridge account validation failed: ${(error as Error).message}`)
    return null
  }
}

const REMOTE_SESSION_QUERY_LIMIT = 1000

/**
 * 渠道删除级联：重绑名下会话到可用对话渠道 + 清理远程连接默认值中的悬空引用。
 * 此前删除渠道不处理引用方，绑定会话在远程/本地下一轮 turn 直接报
 * 「Provider profile not found」，远程默认值悬空则误报「没有可用 Provider」。
 */
async function cascadeProviderDeletion(deletedProviderId: string): Promise<void> {
  try {
    const providers = await getProviderService().listProviders()
    const sessionRepo = new SessionRepository(getDatabase())
    const dangling = sessionRepo.listByProviderProfileId(deletedProviderId)
    const plan = resolveProviderRebindPlan({ sessions: dangling, providers })
    for (const rebind of plan.rebinds) {
      sessionRepo.updateRuntime(rebind.sessionId, {
        providerProfileId: rebind.providerProfileId,
        modelId: rebind.modelId,
        // 重绑后引擎与新渠道协议不匹配时一并校准（否则下一轮 turn 撞引擎守卫）。
        ...(rebind.agentAdapter != null
          ? {
              agentAdapter: rebind.agentAdapter,
              permissionMode: defaultRemotePermissionMode(rebind.agentAdapter),
            }
          : {}),
      })
    }
    const remoteCleanup =
      getRemoteConnectionService().clearDeletedProviderReferences(deletedProviderId)
    if (dangling.length > 0 || remoteCleanup.connections > 0 || remoteCleanup.routes > 0) {
      log.info('provider delete cascade applied', {
        deletedProviderId,
        danglingSessions: dangling.length,
        reboundSessions: plan.rebinds.length,
        fallbackProviderId: plan.fallback?.id ?? null,
        remoteConnections: remoteCleanup.connections,
        remoteRoutes: remoteCleanup.routes,
      })
    }
  } catch (error) {
    // 级联是删除的收尾动作：失败不让删除报错，但必须落日志暴露。
    log.error('provider delete cascade failed', {
      deletedProviderId,
      error: error instanceof Error ? error.message : String(error),
    })
  }
}

/**
 * 语音助手惰性建会话：权限/适配器校验与远程链路一致
 * （getRemotePermissionRows 校验设置的权限模式，不支持时回落 adapter 的 auto 等价）。
 * 适配器还要按渠道协议校准（codex 引擎无法执行 Anthropic 协议渠道），
 * 不兼容时按渠道落到正确引擎，防止建出注定 403 的会话。
 */
async function createVoiceAssistantSession(
  options: CreateVoiceSessionOptions,
): Promise<{ sessionId: string }> {
  // 只在对话渠道中解析（与渲染端选择器同口径）：默认位/绑定值若是多媒体/向量
  // 渠道，语音会话会被绑到生图或 Embedding 模型上，turn 必然失败。
  const providers = (await getProviderService().listProviders()).filter(
    isConversationalProviderCandidate,
  )
  const provider =
    options.providerProfileId != null
      ? providers.find((item) => item.id === options.providerProfileId)
      : (providers.find((item) => item.isDefault) ?? providers[0])
  if (provider == null) {
    throw new Error('没有可用 Provider，请先在设置中配置模型 Provider。')
  }
  const effectiveModelId =
    options.modelId != null && provider.modelIds.includes(options.modelId)
      ? options.modelId
      : provider.defaultModel
  await ensureNoProjectDirectoryExists()
  const configuredAgent =
    options.agentId != null ? getAgentRepository().get(options.agentId) : undefined
  const configuredAdapter = configuredAgent?.agentAdapter
  const defaults = getRuntimePermissionDefaults()
  const preferredAdapter: SessionAgentAdapter =
    configuredAdapter === 'claude' ||
    configuredAdapter === 'claude-sdk' ||
    configuredAdapter === 'codex' ||
    configuredAdapter === 'spark'
      ? configuredAdapter
      : defaults.agentAdapter
  const agentAdapter = resolveCompatibleSessionAdapter(
    toAdapterCompatProvider(provider),
    preferredAdapter,
  )
  if (agentAdapter !== preferredAdapter) {
    log.info(
      `[voice-assistant] session adapter ${preferredAdapter} incompatible with provider ${provider.name} (${provider.providerType ?? provider.provider}); remapped to ${agentAdapter}`,
    )
  }
  const permissionRows = getRemotePermissionRows(agentAdapter)
  const permissionMode = permissionRows.some((row) => row.id === options.permissionMode)
    ? (options.permissionMode as SessionPermissionMode)
    : defaultRemotePermissionMode(agentAdapter)
  const created = await getSessionService().createSession({
    providerProfileId: provider.id,
    ...(effectiveModelId.length > 0 ? { modelId: effectiveModelId } : {}),
    ...(options.agentId != null ? { agentId: options.agentId } : {}),
    agentAdapter,
    permissionMode,
    ...(options.workspaceId != null ? { workspaceId: options.workspaceId } : {}),
    // 语音会话思考：以固定推理档创建（createSession 的 params.reasoningEffort
    // 优先于 agent 档位），缺省走 agent 默认
    ...(options.reasoningEffort != null ? { reasoningEffort: options.reasoningEffort } : {}),
    title: '语音会话',
  })
  pushStreamEvent('stream:session:created', {
    sessionId: created.sessionId,
    session: created.session,
  })
  return { sessionId: created.sessionId }
}

/**
 * 语音会话 Agent 适配器解析（设置页按适配器展示权限/推理选项）：
 * 绑定 Agent 优先，未绑定/已删除时回落默认 Agent 与运行时默认适配器，
 * 再按语音会话实际渠道协议校准引擎，与 createVoiceAssistantSession 的
 * 建会话解析保持一致（渠道解析为同步读行；本地 CLI 可用性探测是异步的，
 * 展示口径不重复探测，与创建口径允许存在该项差异）。
 */
function resolveVoiceAssistantAgentInfo(agentId: string | null): {
  adapter: SessionAgentAdapter
  agentName: string | null
} {
  const agentRepo = getAgentRepository()
  const configuredAgent = agentId != null && agentId.length > 0 ? agentRepo.get(agentId) : undefined
  const configuredAdapter = configuredAgent?.agentAdapter
  const defaults = getRuntimePermissionDefaults()
  const preferredAdapter: SessionAgentAdapter =
    configuredAdapter === 'claude' ||
    configuredAdapter === 'claude-sdk' ||
    configuredAdapter === 'codex' ||
    configuredAdapter === 'spark'
      ? configuredAdapter
      : defaults.agentAdapter
  const provider = resolveVoiceSessionProviderCompatInput()
  const agentAdapter =
    provider != null
      ? resolveCompatibleSessionAdapter(provider, preferredAdapter)
      : preferredAdapter
  return { adapter: agentAdapter, agentName: configuredAgent?.name ?? null }
}

/** 渠道行 config_json 中兼容性判定关心的字段（宽松解析，失败按缺省处理）。 */
interface ProviderRowConfigJson {
  codexApiKind?: 'chat' | 'responses' | 'embedding'
}

/**
 * 同步解析语音会话将使用的渠道（兼容性判定所需的最小信息）：
 * 绑定渠道 > 默认渠道 > 第一个启用渠道，与 createVoiceAssistantSession
 * 的渠道解析优先级一致。无可用渠道时返回 null（展示层保留偏好引擎）。
 */
function resolveVoiceSessionProviderCompatInput(): AdapterCompatProviderInput | null {
  const rows = new ProviderProfileRepository(getDatabase())
    .listAll()
    .filter((row) => row.enabled === 1)
  if (rows.length === 0) return null
  const binding = normalizeVoiceAssistantRouteBinding(
    getSettingsService().get(VOICE_ASSISTANT_SETTINGS_CATEGORY, VOICE_ASSISTANT_ROUTE_KEY),
  )
  const row =
    (binding.defaultProviderProfileId != null
      ? rows.find((item) => item.id === binding.defaultProviderProfileId)
      : undefined) ??
    rows.find((item) => item.is_default === 1) ??
    rows[0]
  if (row == null) return null
  let config: ProviderRowConfigJson | null = null
  try {
    config = JSON.parse(row.config_json) as ProviderRowConfigJson
  } catch {
    // 宽松解析：config_json 损坏时保持缺省 null（无 codexApiKind 口径）。
  }
  // router 行的 config_json 即配置对象本体（kind/version/adapter/...）。
  const autoRouter =
    row.provider_type === AUTO_ROUTER_PROVIDER_TYPE ? parseAutoRouterConfig(config) : null
  return {
    id: row.id,
    providerType: row.provider_type,
    ...(config?.codexApiKind != null ? { codexApiKind: config.codexApiKind } : {}),
    ...(autoRouter?.adapter != null ? { autoRouterAdapter: autoRouter.adapter } : {}),
  }
}

/** 语音轮次 completed 先于 isFinal 时的历史回捞（与远程链路同模式） */
async function recoverVoiceAssistantFinal(
  sessionId: string,
  turnId: string,
): Promise<string | null> {
  const history = await getSessionService().getHistory({ sessionId, limit: 200 })
  const final = history.events.find(
    (event) =>
      event.turnId === turnId &&
      event.type === 'assistant_message' &&
      event.isFinal &&
      event.content.trim().length > 0,
  )
  return final != null && final.type === 'assistant_message' ? final.content : null
}

function formatRemoteSessionStatus(status: RemoteSessionStatus): string {
  if (status === 'running') return '运行中'
  if (status === 'error') return '错误'
  return '空闲'
}

function supportsRemoteInteractiveLists(connection: RemoteConnectionConfig): boolean {
  return connection.channel === 'telegram' || connection.channel === 'feishu'
}

function listRemoteWorkspaceRows(): RemoteSelectionRow[] {
  return getWorkspaceService()
    .listWorkspaces(1_000, 0, { includeArchived: false })
    .map(createWorkspaceInfoMapper(getCanvasProjectRepo().list(0, true)))
    .map((item) => ({ id: item.id, label: item.name, meta: item.rootPath }))
}

async function getRemoteSession(
  sessionId: string | undefined,
): Promise<SessionListResponse['sessions'][number] | undefined> {
  if (sessionId == null) return undefined
  const result = await getSessionService().listSessions({
    includeArchived: false,
    limit: REMOTE_SESSION_QUERY_LIMIT,
  })
  return result.sessions.find((item) => item.id === sessionId)
}

async function resolveRemoteContextSummary(
  connectionId: string,
  preferredSessionId?: string,
  externalId?: string,
): Promise<RemoteContextSummary> {
  const service = getRemoteConnectionService()
  const base = service.list().connections.find((item) => item.id === connectionId)
  if (base == null) return {}
  const connection =
    externalId == null
      ? base
      : withRemoteRouteDefaults(base, service.ensureRouteBinding(connectionId, externalId))
  const session = await getRemoteSession(preferredSessionId ?? connection.defaultSessionId)
  const providers = await getProviderService().listProviders()
  const selection = resolveRemoteEffectiveModelSelection(
    session,
    {
      defaultProviderProfileId: connection.defaultProviderProfileId,
      defaultModelId: connection.defaultModelId,
    },
    providers,
  )
  const provider =
    selection.providerId != null
      ? providers.find((item) => item.id === selection.providerId)
      : undefined
  const workspaceId = session?.workspaceIds[0] ?? connection.defaultWorkspaceId
  const workspace = listRemoteWorkspaceRows().find((item) => item.id === workspaceId)
  return {
    ...(workspaceId != null ? { workspaceId } : {}),
    ...(workspace?.label != null ? { workspaceName: workspace.label } : {}),
    ...(session != null ? { sessionId: session.id, sessionTitle: session.title || '新会话' } : {}),
    ...(selection.providerId != null ? { providerId: selection.providerId } : {}),
    ...(provider != null ? { providerName: provider.name, providerKind: provider.provider } : {}),
    ...(selection.modelId != null ? { modelId: selection.modelId } : {}),
  }
}

async function listRemoteSessionRows(
  status?: RemoteSessionStatus,
  route?: { connection: RemoteConnectionConfig; externalId: string },
): Promise<{
  rows: RemoteSelectionRow[]
  total: number
}> {
  const result = await getSessionService().listSessions({
    includeArchived: false,
    limit: REMOTE_SESSION_QUERY_LIMIT,
    ...(status != null ? { status } : {}),
  })
  const connections = route == null ? [] : getRemoteConnectionService().list().connections
  const visibleSessions =
    route == null
      ? result.sessions
      : result.sessions.filter((item) =>
          canBindRemoteRouteSession(connections, route.connection, route.externalId, item.id),
        )
  return {
    total: route == null ? result.total : visibleSessions.length,
    rows: visibleSessions.map((item) => ({
      id: item.id,
      label: item.title || '新会话',
      meta: `${formatRemoteSessionStatus(item.status)} · ${item.messageCount} 条消息`,
    })),
  }
}

async function executeRemoteCommand(
  connectionId: string,
  message: string,
  explicitSessionId?: string,
  externalId?: string,
): Promise<{ ok: boolean } & RemoteInboundResponse> {
  const remoteService = getRemoteConnectionService()
  const store = remoteService.list()
  const base = store.connections.find((item) => item.id === connectionId)
  if (base == null) return { ok: false, title: '连接不存在', text: '请先在设置中创建远程连接。' }
  const connection =
    externalId == null
      ? base
      : withRemoteRouteDefaults(base, remoteService.ensureRouteBinding(connectionId, externalId))
  if (!connection.enabled) return { ok: false, title: '连接未启用', text: '请先启用该远程连接。' }

  const selectionScope =
    externalId == null ? connectionId : remoteRouteKey(connectionId, externalId)
  const updateDefaults = (
    patch: Parameters<typeof remoteService.updateConnectionDefaults>[1],
  ): void => {
    if (externalId == null) remoteService.updateConnectionDefaults(connectionId, patch)
    else remoteService.updateRouteDefaults(connectionId, externalId, patch)
  }

  const parsedCommand = parseRemoteCommand(message, connection.commandPrefix)
  const commandAliases: Record<string, string> = {
    providers: 'channels',
    'use-provider': 'use-channel',
    workspaces: 'projects',
    'open-workspace': 'add-project',
  }
  const command = {
    ...parsedCommand,
    name: commandAliases[parsedCommand.name] ?? parsedCommand.name,
  }
  const sessionId = explicitSessionId ?? connection.defaultSessionId
  const requireCapability = (
    capability: keyof typeof connection.capabilities,
  ): { ok: boolean; title: string; text: string } | null => {
    if (connection.capabilities[capability]) return null
    const hint =
      capability === 'switchSession'
        ? `请在设置中启用会话切换能力；启用后可使用 ${formatRemoteCommand(connection, 'sessions')} 和 ${formatRemoteCommand(connection, 'use-session')}。`
        : capability === 'switchModel'
          ? `请在设置中启用模型切换能力；启用后可使用 ${formatRemoteCommand(connection, 'channels')}、${formatRemoteCommand(connection, 'models')}、${formatRemoteCommand(connection, 'use-model')} 和 ${formatRemoteCommand(connection, 'reasoning')}。`
          : capability === 'switchAgent'
            ? `请在设置中启用 Agent 切换能力；启用后可使用 ${formatRemoteCommand(connection, 'agents')} 和 ${formatRemoteCommand(connection, 'use-agent')}。`
            : `请在设置中启用对应能力，或发送 ${formatRemoteCommand(connection, 'help')} 查看当前连接可用命令。`
    return { ok: false, title: '功能未授权', text: `该连接没有启用 ${capability} 能力。\n${hint}` }
  }

  if (command.name === 'start') {
    const byName = new Map(remoteService.getCommandCatalog().map((cmd) => [cmd.name, cmd]))
    const commonNames = [
      'sessions',
      'new-session',
      'projects',
      'channels',
      'models',
      'agents',
      'status',
      'help',
    ] as const
    // 引导语只展示当前连接已授权的常用命令，保证每一条提示都可直接执行。
    const enabledLines = commonNames
      .map((name) => byName.get(name))
      .filter((cmd): cmd is NonNullable<ReturnType<typeof byName.get>> => cmd != null)
      .filter((cmd) => cmd.capability === 'system' || connection.capabilities[cmd.capability])
      .map((cmd) => `· ${formatRemoteCommandUsage(cmd.usage, connection)} - ${cmd.description}`)
    return {
      ok: true,
      title: '欢迎使用 SparkWork 远程助手',
      text: [
        '我是 SparkWork 桌面端的远程入口：直接发送文字即可下发任务，也可以用命令管理会话、模型和项目。',
        `常用命令\n${enabledLines.join('\n')}`,
        `发送 ${formatRemoteCommand(connection, 'help')} 查看全部命令。`,
      ].join('\n\n'),
      ...(connection.capabilities.runCommands
        ? {
            actions: [
              { label: '查看会话', command: formatRemoteCommand(connection, 'sessions') },
              { label: '新建会话', command: formatRemoteCommand(connection, 'new-session') },
              { label: '渠道与模型', command: formatRemoteCommand(connection, 'channels') },
              { label: '全部命令', command: formatRemoteCommand(connection, 'help') },
            ],
          }
        : {}),
    }
  }

  if (command.name === 'help') {
    const commands = remoteService.getCommandCatalog()
    const grouped = [
      ['会话', ['sessions', 'use-session', 'new-session']],
      [
        '渠道与模型',
        ['channels', 'use-channel', 'models', 'use-model', 'reasoning', 'use-reasoning'],
      ],
      ['Agent', ['agents', 'use-agent']],
      ['项目', ['projects', 'use-project', 'add-project']],
      ['运行配置', ['permissions', 'use-permission']],
      ['权限审批', ['approve', 'deny']],
      ['远程桌面', ['screen', 'windows', 'focus', 'click', 'type', 'hotkey']],
      ['运行时', ['progress', 'queue', 'history', 'cancel', 'stop']],
      ['消息', ['send']],
      ['系统', ['start', 'status', 'help']],
    ] as const
    const byName = new Map(commands.map((cmd) => [cmd.name, cmd]))
    return {
      ok: true,
      title: '远程命令',
      text:
        grouped
          .map(([group, names]) => {
            const lines = names
              .map((name) => byName.get(name))
              .filter((cmd): cmd is NonNullable<ReturnType<typeof byName.get>> => cmd != null)
              .map((cmd) => {
                const enabled =
                  cmd.capability === 'system' || connection.capabilities[cmd.capability]
                return `${enabled ? '·' : '·（未授权）'} ${formatRemoteCommandUsage(cmd.usage, connection)} - ${cmd.description}`
              })
            return `${group}\n${lines.join('\n')}`
          })
          .join('\n\n') + `\n\n推荐直接点击按钮操作；Provider 旧命令仍可继续使用。`,
      ...(connection.capabilities.runCommands
        ? {
            actions: [
              { label: '查看会话', command: formatRemoteCommand(connection, 'sessions') },
              {
                label: '查看运行中',
                command: formatRemoteCommand(connection, 'sessions', 'running'),
              },
              { label: '项目', command: formatRemoteCommand(connection, 'projects') },
              { label: '渠道与模型', command: formatRemoteCommand(connection, 'channels') },
            ],
          }
        : {}),
    }
  }

  if (command.name === 'status') {
    const providers = await getProviderService().listProviders()
    const session = await getRemoteSession(sessionId)
    // 展示口径 = 执行口径：绑定会话时完全跟随会话记录；连接级默认只描述未绑定会话时的兜底。
    const selection = resolveRemoteEffectiveModelSelection(
      session,
      {
        defaultProviderProfileId: connection.defaultProviderProfileId,
        defaultModelId: connection.defaultModelId,
      },
      providers,
    )
    const provider =
      selection.providerId != null
        ? providers.find((item) => item.id === selection.providerId)
        : undefined
    const workspaceId = connection.defaultWorkspaceId ?? session?.workspaceIds[0]
    const workspace = listRemoteWorkspaceRows().find((item) => item.id === workspaceId)
    const agent =
      connection.defaultAgentId != null ? getAgentRepository().get(connection.defaultAgentId) : null
    const otherSessionBindings =
      externalId == null
        ? remoteConnectionsForSession(store.connections, sessionId, connection.id)
        : remoteRouteSessionOwners(store.connections, sessionId, { connectionId, externalId }).map(
            (item) => item.connection,
          )
    const intentionallyShared =
      otherSessionBindings.length > 0 && canShareRemoteSession(connection, otherSessionBindings)
    const statusActions = [
      {
        label: '会话',
        command: formatRemoteCommand(connection, 'sessions'),
        capability: 'switchSession' as const,
      },
      {
        label: '项目',
        command: formatRemoteCommand(connection, 'projects'),
        capability: 'manageWorkspace' as const,
      },
      {
        label: '渠道',
        command: formatRemoteCommand(connection, 'channels'),
        capability: 'switchModel' as const,
      },
      {
        label: '模型',
        command: formatRemoteCommand(connection, 'models'),
        capability: 'switchModel' as const,
      },
      {
        label: '推理强度',
        command: formatRemoteCommand(connection, 'reasoning'),
        capability: 'switchModel' as const,
      },
      {
        label: '权限模式',
        command: formatRemoteCommand(connection, 'permissions'),
        capability: 'approvePermissions' as const,
      },
    ].filter((item) => connection.capabilities[item.capability] === true)
    return {
      ok: true,
      title: connection.name,
      text: [
        `远程渠道：${connection.channel}`,
        ...formatRemoteConnectionCapabilityStatus(connection),
        `状态：${connection.status}`,
        `配对设备：${connection.pairedDevices.length}`,
        `当前项目：${workspace?.label ?? workspaceId ?? '不使用项目'}`,
        `默认会话：${session?.title ?? connection.defaultSessionId ?? '未设置'}`,
        `会话隔离：${intentionallyShared ? `与 ${otherSessionBindings.map((item) => item.name).join('、')} 显式共享` : '独立'}`,
        `模型渠道：${provider != null ? `${provider.name} (${provider.provider})` : (selection.providerId ?? '未设置')}`,
        `当前模型：${selection.modelId ?? '未设置'}`,
        `推理强度：${session?.reasoningEffort ?? connection.defaultReasoningEffort ?? 'max'}`,
        `权限模式：${session?.permissionMode ?? connection.defaultPermissionMode ?? '自动审批（新建远程会话默认）'}`,
        `默认 Agent：${agent != null ? `${agent.name} (${agent.id})` : (connection.defaultAgentId ?? '未设置')}`,
      ].join('\n'),
      actions: statusActions,
    }
  }

  if (command.name === 'sessions') {
    const blocked = requireCapability('switchSession')
    if (blocked != null) return blocked
    const filter = parseRemoteSessionFilter(command.args, connection.commandPrefix)
    if (filter.error != null) {
      return {
        ok: false,
        title: '状态筛选无效',
        text: `${filter.error}\n可用状态：all、idle、running、error。`,
      }
    }
    const result = await listRemoteSessionRows(
      filter.status,
      externalId == null ? undefined : { connection: base, externalId },
    )
    const page = paginateRemoteSelection(result.rows, filter.page)
    cacheRemoteSelection(selectionScope, 'sessions', page.rows)
    const statusText = filter.status == null ? '全部状态' : formatRemoteSessionStatus(filter.status)
    const interactive = supportsRemoteInteractiveLists(connection)
    return {
      ok: true,
      title: `主机会话 · ${statusText}`,
      text: formatRemoteSelectionList(
        page.rows,
        '暂无符合条件的会话',
        '会话',
        formatRemoteCommand(connection, 'use-session'),
        {
          interactive,
          page: page.page,
          totalPages: page.totalPages,
          total: page.total,
          ...(filter.status != null
            ? { listCommand: `${formatRemoteCommand(connection, 'sessions')} ${filter.status}` }
            : {}),
        },
      ),
      actions: buildRemoteSessionActions(page.rows, connection.commandPrefix, {
        page: page.page,
        totalPages: page.totalPages,
        ...(filter.status != null ? { status: filter.status } : {}),
        selectedId: sessionId,
      }),
    }
  }

  if (command.name === 'use-session') {
    const blocked = requireCapability('switchSession')
    if (blocked != null) return blocked
    const target = command.args.join(' ')
    if (target.length === 0) {
      return {
        ok: false,
        title: '缺少目标会话',
        text: `用法：${formatRemoteCommand(connection, 'use-session', '<序号|名称|sessionId>')}。请先发送 ${formatRemoteCommand(connection, 'sessions')} 查看会话。`,
      }
    }
    const result = await listRemoteSessionRows(
      undefined,
      externalId == null ? undefined : { connection: base, externalId },
    )
    const rows = result.rows
    const resolved = resolveRemoteSelection(target, rows, {
      kindLabel: '会话',
      listCommand: formatRemoteCommand(connection, 'sessions'),
      cachedRows: getCachedRemoteSelection(selectionScope, 'sessions'),
    })
    if (!resolved.ok) return resolved
    if (
      externalId != null &&
      !canBindRemoteRouteSession(store.connections, base, externalId, resolved.row.id)
    ) {
      return {
        ok: false,
        title: '会话已绑定到其他远程聊天',
        text: '请选择独立会话，或新建会话后重试。',
      }
    }
    const conflicts = remoteConnectionsForSession(store.connections, resolved.row.id, connection.id)
    if (
      externalId == null &&
      conflicts.length > 0 &&
      !canShareRemoteSession(connection, conflicts)
    ) {
      return {
        ok: false,
        title: '会话已被其他远程连接占用',
        text: `该会话绑定到“${conflicts.map((item) => item.name).join('、')}”。请选择其他会话；如确需共享，请先在所有相关连接中开启“跨连接共享会话”。`,
      }
    }
    // 同步该会话自身的渠道/模型/推理强度为连接/路由默认：后续远程新建会话从当前会话的配置出发，
    // 避免更早遗留的路由默认（可能是其他会话切换过的渠道）在新建会话时悄悄复活。
    const boundSession = await getRemoteSession(resolved.row.id)
    updateDefaults({
      defaultSessionId: resolved.row.id,
      ...(boundSession?.providerProfileId
        ? { defaultProviderProfileId: boundSession.providerProfileId }
        : {}),
      ...(boundSession?.modelId ? { defaultModelId: boundSession.modelId } : {}),
      ...(boundSession?.reasoningEffort
        ? { defaultReasoningEffort: boundSession.reasoningEffort }
        : {}),
    })
    const context = await resolveRemoteContextSummary(connection.id, resolved.row.id, externalId)
    return {
      ok: true,
      title: '已切换默认会话',
      text: appendRemoteContextSummary('后续手机消息会继续进入该会话。', context),
      actions: [
        { label: '查看状态', command: formatRemoteCommand(connection, 'status') },
        { label: '切换模型', command: formatRemoteCommand(connection, 'models') },
      ],
    }
  }

  if (command.name === 'models') {
    const blocked = requireCapability('switchModel')
    if (blocked != null) return blocked
    const parsedPage = parseRemotePage(
      command.args,
      `用法：${formatRemoteCommand(connection, 'models', '[页码]')}`,
    )
    if ('error' in parsedPage) return { ok: false, title: '页码无效', text: parsedPage.error }
    const currentSession = await getRemoteSession(sessionId)
    const providers = await getProviderService().listProviders()
    const { selection, provider } = resolveRemoteModelProvider(
      currentSession,
      {
        defaultProviderProfileId: connection.defaultProviderProfileId,
        defaultModelId: connection.defaultModelId,
      },
      providers,
    )
    if (provider == null) {
      return { ok: false, title: '暂无模型渠道', text: '请先在桌面端添加 Provider。' }
    }
    const selectedModelId = selection.modelId ?? provider.defaultModel
    const rows = buildRemoteProviderModelRows(provider)
    const page = paginateRemoteSelection(rows, parsedPage.page)
    cacheRemoteSelection(selectionScope, 'models', page.rows)
    const interactive = supportsRemoteInteractiveLists(connection)
    return {
      ok: true,
      title: `模型 · ${provider.name}`,
      text: formatRemoteSelectionList(
        page.rows,
        '暂无模型配置',
        '模型',
        formatRemoteCommand(connection, 'use-model'),
        { interactive, page: page.page, totalPages: page.totalPages, total: page.total },
      ),
      actions: buildRemoteSelectionActions(page.rows, {
        selectCommand: formatRemoteCommand(connection, 'use-model'),
        listCommand: formatRemoteCommand(connection, 'models'),
        page: page.page,
        totalPages: page.totalPages,
        selectedId: selectedModelId,
      }),
    }
  }

  if (command.name === 'channels') {
    const blocked = requireCapability('switchModel')
    if (blocked != null) return blocked
    const parsedPage = parseRemotePage(
      command.args,
      `用法：${formatRemoteCommand(connection, 'channels', '[页码]')}`,
    )
    if ('error' in parsedPage) return { ok: false, title: '页码无效', text: parsedPage.error }
    const providers = filterRemoteProviderCandidates(await getProviderService().listProviders())
    const rows = providers.map((item) => ({ id: item.id, label: item.name, meta: item.provider }))
    const page = paginateRemoteSelection(rows, parsedPage.page)
    cacheRemoteSelection(selectionScope, 'providers', page.rows)
    const currentSession = await getRemoteSession(sessionId)
    const channelSelection = resolveRemoteEffectiveModelSelection(
      currentSession,
      {
        defaultProviderProfileId: connection.defaultProviderProfileId,
        defaultModelId: connection.defaultModelId,
      },
      providers,
    )
    const selectedProviderId = channelSelection.providerId
    const interactive = supportsRemoteInteractiveLists(connection)
    return {
      ok: true,
      title: '模型渠道',
      text: formatRemoteSelectionList(
        page.rows,
        '暂无可用渠道',
        '渠道',
        formatRemoteCommand(connection, 'use-channel'),
        { interactive, page: page.page, totalPages: page.totalPages, total: page.total },
      ),
      actions: buildRemoteSelectionActions(page.rows, {
        selectCommand: formatRemoteCommand(connection, 'use-channel'),
        listCommand: formatRemoteCommand(connection, 'channels'),
        page: page.page,
        totalPages: page.totalPages,
        selectedId: selectedProviderId,
      }),
    }
  }

  if (command.name === 'agents') {
    const blocked = requireCapability('switchAgent')
    if (blocked != null) return blocked
    const parsedPage = parseRemotePage(
      command.args,
      `用法：${formatRemoteCommand(connection, 'agents', '[页码]')}`,
    )
    if ('error' in parsedPage) return { ok: false, title: '页码无效', text: parsedPage.error }
    const agents = getAgentRepository().list({ includeDisabled: false }).map(toManagedAgent)
    const rows = agents.map((item) => ({ id: item.id, label: item.name, meta: item.agentAdapter }))
    const page = paginateRemoteSelection(rows, parsedPage.page)
    cacheRemoteSelection(selectionScope, 'agents', page.rows)
    const interactive = supportsRemoteInteractiveLists(connection)
    return {
      ok: true,
      title: 'Agent',
      text: formatRemoteSelectionList(
        page.rows,
        '暂无 Agent',
        'Agent',
        formatRemoteCommand(connection, 'use-agent'),
        { interactive, page: page.page, totalPages: page.totalPages, total: page.total },
      ),
      actions: buildRemoteSelectionActions(page.rows, {
        selectCommand: formatRemoteCommand(connection, 'use-agent'),
        listCommand: formatRemoteCommand(connection, 'agents'),
        page: page.page,
        totalPages: page.totalPages,
        selectedId: connection.defaultAgentId,
      }),
    }
  }

  if (command.name === 'projects') {
    const blocked = requireCapability('manageWorkspace')
    if (blocked != null) return blocked
    const parsedPage = parseRemotePage(
      command.args,
      `用法：${formatRemoteCommand(connection, 'projects', '[页码]')}`,
    )
    if ('error' in parsedPage) return { ok: false, title: '页码无效', text: parsedPage.error }
    const rows = listRemoteWorkspaceRows()
    const page = paginateRemoteSelection(rows, parsedPage.page)
    cacheRemoteSelection(selectionScope, 'workspaces', page.rows)
    const interactive = supportsRemoteInteractiveLists(connection)
    const currentSession = await getRemoteSession(sessionId)
    const selectedWorkspaceId = connection.defaultWorkspaceId ?? currentSession?.workspaceIds[0]
    return {
      ok: true,
      title: '项目',
      text: formatRemoteSelectionList(
        page.rows,
        '暂无项目',
        '项目',
        formatRemoteCommand(connection, 'use-project'),
        { interactive, page: page.page, totalPages: page.totalPages, total: page.total },
      ),
      actions: [
        ...buildRemoteSelectionActions(page.rows, {
          selectCommand: formatRemoteCommand(connection, 'use-project'),
          listCommand: formatRemoteCommand(connection, 'projects'),
          page: page.page,
          totalPages: page.totalPages,
          selectedId: selectedWorkspaceId,
        }),
        { label: '不使用项目', command: formatRemoteCommand(connection, 'use-project', 'none') },
      ],
    }
  }

  if (command.name === 'new-session') {
    const blocked = requireCapability('switchSession')
    if (blocked != null) return blocked
    const workspaceInput = command.args.join(' ')
    let workspaceId: string | undefined
    if (workspaceInput.length > 0) {
      const rows = listRemoteWorkspaceRows()
      const resolved = resolveRemoteSelection(workspaceInput, rows, {
        kindLabel: '项目',
        listCommand: formatRemoteCommand(connection, 'projects'),
        cachedRows: getCachedRemoteSelection(selectionScope, 'workspaces'),
      })
      if (!resolved.ok) return resolved
      workspaceId = resolved.row.id
    }
    const created = await createRemoteSession(connection.id, workspaceId, externalId)
    const context = await resolveRemoteContextSummary(connection.id, created.sessionId, externalId)
    return {
      ok: true,
      title: '已新建默认会话',
      text: appendRemoteContextSummary('后续消息将进入该会话。', context),
      actions: [
        { label: '查看会话', command: formatRemoteCommand(connection, 'sessions') },
        { label: '选择模型', command: formatRemoteCommand(connection, 'models') },
        { label: '权限模式', command: formatRemoteCommand(connection, 'permissions') },
      ],
    }
  }

  if (command.name === 'use-project') {
    const blocked = requireCapability('manageWorkspace')
    if (blocked != null) return blocked
    const target = command.args.join(' ')
    if (target.length === 0)
      return executeRemoteCommand(
        connectionId,
        formatRemoteCommand(connection, 'projects'),
        sessionId,
        externalId,
      )
    if (target.toLocaleLowerCase() === 'none' || target === '不使用项目') {
      updateDefaults({ defaultWorkspaceId: null })
      const created = await createRemoteSession(connection.id, undefined, externalId)
      const context = await resolveRemoteContextSummary(
        connection.id,
        created.sessionId,
        externalId,
      )
      return {
        ok: true,
        title: '已切换为不使用项目',
        text: appendRemoteContextSummary('已新建 no-project 会话。', context),
        actions: [{ label: '查看会话', command: formatRemoteCommand(connection, 'sessions') }],
      }
    }
    const rows = listRemoteWorkspaceRows()
    const resolved = resolveRemoteSelection(target, rows, {
      kindLabel: '项目',
      listCommand: formatRemoteCommand(connection, 'projects'),
      cachedRows: getCachedRemoteSelection(selectionScope, 'workspaces'),
    })
    if (!resolved.ok) return resolved
    const sessions = await getSessionService().listSessions({
      includeArchived: false,
      limit: REMOTE_SESSION_QUERY_LIMIT,
    })
    const latestSession = sessions.sessions.find(
      (item) =>
        item.workspaceIds.includes(resolved.row.id) &&
        (externalId == null ||
          canBindRemoteRouteSession(store.connections, base, externalId, item.id)),
    )
    if (latestSession != null) {
      updateDefaults({
        defaultWorkspaceId: resolved.row.id,
        defaultSessionId: latestSession.id,
      })
      const context = await resolveRemoteContextSummary(connection.id, latestSession.id, externalId)
      return {
        ok: true,
        title: `已切换项目 · ${resolved.row.label}`,
        text: appendRemoteContextSummary('已继续该项目的最近会话。', context),
        actions: [
          { label: '项目会话', command: formatRemoteCommand(connection, 'sessions') },
          {
            label: '在此新建会话',
            command: formatRemoteCommand(connection, 'new-session', resolved.row.id),
          },
        ],
      }
    }
    const created = await createRemoteSession(connection.id, resolved.row.id, externalId)
    const context = await resolveRemoteContextSummary(connection.id, created.sessionId, externalId)
    return {
      ok: true,
      title: `已切换项目 · ${resolved.row.label}`,
      text: appendRemoteContextSummary('该项目暂无会话，已自动创建。', context),
    }
  }

  if (command.name === 'add-project') {
    const blocked = requireCapability('manageWorkspace')
    if (blocked != null) return blocked
    const rootPath = command.args.join(' ').trim()
    if (rootPath.length === 0)
      return {
        ok: false,
        title: '缺少项目路径',
        text: `用法：${formatRemoteCommand(connection, 'add-project', '<path>')}`,
      }
    const workspace = await getWorkspaceService().openWorkspace(rootPath, undefined, {
      create: false,
    })
    return {
      ok: true,
      title: '已添加项目',
      text: `${workspace.name}\n${workspace.root_path}`,
      actions: [
        {
          label: '切换到此项目',
          command: formatRemoteCommand(connection, 'use-project', workspace.id),
          style: 'primary',
        },
        { label: '查看项目', command: formatRemoteCommand(connection, 'projects') },
      ],
    }
  }

  if (
    command.name === 'use-model' ||
    command.name === 'use-channel' ||
    command.name === 'use-agent'
  ) {
    const capability = command.name === 'use-agent' ? 'switchAgent' : 'switchModel'
    const blocked = requireCapability(capability)
    if (blocked != null) return blocked
    const target = command.args.join(' ')
    if (target.length === 0) {
      const listCommand =
        command.name === 'use-model'
          ? formatRemoteCommand(connection, 'models')
          : command.name === 'use-channel'
            ? formatRemoteCommand(connection, 'channels')
            : formatRemoteCommand(connection, 'agents')
      return executeRemoteCommand(connectionId, listCommand, sessionId, externalId)
    }
    let resolved: { ok: true; row: RemoteSelectionRow } | { ok: false; title: string; text: string }
    let selectedProviderDefaultModel: string | undefined
    let selectedAgentAdapter: SessionAgentAdapter | undefined
    // 换渠道后按新渠道协议校准出的会话引擎（不兼容时改落可用引擎，防建出
    // claude×OpenAI / codex×Anthropic 这类注定协议报错的组合）。
    let channelSwitchAdapter: SessionAgentAdapter | undefined
    if (command.name === 'use-channel') {
      // 渠道列表只列对话渠道：多媒体生成/向量渠道承接不了文本 turn，
      // 远程 /channels 与渲染端渠道选择器保持同一口径。
      const providers = filterRemoteProviderCandidates(await getProviderService().listProviders())
      const rows = providers.map((item) => ({
        id: item.id,
        label: item.name,
        meta: item.provider,
      }))
      resolved = resolveRemoteSelection(target, rows, {
        kindLabel: '渠道',
        listCommand: formatRemoteCommand(connection, 'channels'),
        cachedRows: getCachedRemoteSelection(selectionScope, 'providers'),
      })
      if (resolved.ok) {
        const selectedProviderId = resolved.row.id
        const selectedProvider = providers.find((item) => item.id === selectedProviderId)
        selectedProviderDefaultModel = selectedProvider?.defaultModel
        if (selectedProvider != null && sessionId != null) {
          const currentSession = await getRemoteSession(sessionId)
          if (currentSession != null) {
            const calibrated = resolveCompatibleSessionAdapter(
              toAdapterCompatProvider(selectedProvider),
              currentSession.agentAdapter,
            )
            // 仅在当前引擎确实不能执行新渠道时才改写（连带权限模式回落）；
            // 兼容时保持会话原引擎与权限，不做归一化改写。
            if (!isSameEngineKind(calibrated, currentSession.agentAdapter)) {
              log.info(
                `[remote] use-channel adapter ${currentSession.agentAdapter} incompatible with provider ${selectedProvider.name}; remapped to ${calibrated}`,
              )
              channelSwitchAdapter = calibrated
            }
          }
        }
      }
    } else if (command.name === 'use-model') {
      const currentSession = await getRemoteSession(sessionId)
      const providers = await getProviderService().listProviders()
      const { provider } = resolveRemoteModelProvider(
        currentSession,
        {
          defaultProviderProfileId: connection.defaultProviderProfileId,
          defaultModelId: connection.defaultModelId,
        },
        providers,
      )
      const rows = provider != null ? buildRemoteProviderModelRows(provider) : []
      resolved = resolveRemoteSelection(target, rows, {
        kindLabel: '模型',
        listCommand: formatRemoteCommand(connection, 'models'),
        cachedRows: getCachedRemoteSelection(selectionScope, 'models'),
      })
    } else {
      const agents = getAgentRepository().list({ includeDisabled: false }).map(toManagedAgent)
      const rows = agents.map((item) => ({
        id: item.id,
        label: item.name,
        meta: item.agentAdapter,
      }))
      resolved = resolveRemoteSelection(target, rows, {
        kindLabel: 'Agent',
        listCommand: formatRemoteCommand(connection, 'agents'),
        cachedRows: getCachedRemoteSelection(selectionScope, 'agents'),
      })
      if (resolved.ok) {
        const selectedAgentId = resolved.row.id
        const adapter = agents.find((item) => item.id === selectedAgentId)?.agentAdapter
        if (
          adapter === 'claude' ||
          adapter === 'claude-sdk' ||
          adapter === 'codex' ||
          adapter === 'spark'
        ) {
          selectedAgentAdapter = adapter
        }
        // 换 Agent 后按会话当前渠道协议校准引擎：codex Agent + Anthropic 渠道
        // （或反向）只会得到协议级报错；与建会话同规则改落可用引擎。
        if (selectedAgentAdapter != null && sessionId != null) {
          const currentSession = await getRemoteSession(sessionId)
          if (currentSession?.providerProfileId != null) {
            const sessionProvider = (await getProviderService().listProviders()).find(
              (item) => item.id === currentSession.providerProfileId,
            )
            if (sessionProvider != null) {
              const calibrated = resolveCompatibleSessionAdapter(
                toAdapterCompatProvider(sessionProvider),
                selectedAgentAdapter,
              )
              if (!isSameEngineKind(calibrated, selectedAgentAdapter)) {
                log.info(
                  `[remote] use-agent adapter ${selectedAgentAdapter} incompatible with provider ${sessionProvider.name}; remapped to ${calibrated}`,
                )
                selectedAgentAdapter = calibrated
              }
            }
          }
        }
      }
    }
    if (!resolved.ok) return resolved
    if (sessionId != null) {
      await getSessionService().updateSession({
        sessionId,
        ...(command.name === 'use-model' ? { modelId: resolved.row.id } : {}),
        ...(command.name === 'use-channel'
          ? {
              providerProfileId: resolved.row.id,
              ...(selectedProviderDefaultModel != null
                ? { modelId: selectedProviderDefaultModel }
                : {}),
              ...(channelSwitchAdapter != null
                ? {
                    agentAdapter: channelSwitchAdapter,
                    permissionMode: defaultRemotePermissionMode(channelSwitchAdapter),
                  }
                : {}),
            }
          : {}),
        ...(command.name === 'use-agent'
          ? {
              agentId: resolved.row.id,
              ...(selectedAgentAdapter != null
                ? {
                    agentAdapter: selectedAgentAdapter,
                    permissionMode: defaultRemotePermissionMode(selectedAgentAdapter),
                  }
                : {}),
            }
          : {}),
      })
    }
    updateDefaults({
      ...(command.name === 'use-model' ? { defaultModelId: resolved.row.id } : {}),
      ...(command.name === 'use-channel'
        ? {
            defaultProviderProfileId: resolved.row.id,
            ...(selectedProviderDefaultModel != null
              ? { defaultModelId: selectedProviderDefaultModel }
              : {}),
          }
        : {}),
      ...(command.name === 'use-agent'
        ? {
            defaultAgentId: resolved.row.id,
            ...(selectedAgentAdapter != null
              ? { defaultPermissionMode: defaultRemotePermissionMode(selectedAgentAdapter) }
              : {}),
          }
        : {}),
    })
    const context = await resolveRemoteContextSummary(connection.id, sessionId, externalId)
    const resultText =
      command.name === 'use-channel' && selectedProviderDefaultModel != null
        ? `${resolved.row.label}\n已同步切换为渠道默认模型：${selectedProviderDefaultModel}`
        : resolved.row.label
    return {
      ok: true,
      title:
        command.name === 'use-channel'
          ? '已切换渠道'
          : command.name === 'use-model'
            ? '已切换模型'
            : '已切换 Agent',
      text: appendRemoteContextSummary(resultText, context),
      actions:
        command.name === 'use-channel'
          ? [{ label: '选择模型', command: formatRemoteCommand(connection, 'models') }]
          : [{ label: '查看状态', command: formatRemoteCommand(connection, 'status') }],
    }
  }

  if (command.name === 'reasoning' || command.name === 'use-reasoning') {
    // 推理强度与模型选择同一能力位：存量连接 switchModel 默认开启，推理强度开箱即用；
    // manageRuntime 继续只管 /progress、/queue、/history、/cancel、/stop。
    const blocked = requireCapability('switchModel')
    if (blocked != null) return blocked
    const currentSession = await getRemoteSession(sessionId)
    if (command.name === 'reasoning' || command.args.length === 0) {
      cacheRemoteSelection(selectionScope, 'reasoning', REMOTE_REASONING_ROWS)
      return {
        ok: true,
        title: '推理强度',
        text: supportsRemoteInteractiveLists(connection)
          ? '点击下方按钮选择。无当前会话时，设置会用于下次新建会话。'
          : formatRemoteSelectionList(
              REMOTE_REASONING_ROWS,
              '暂无可用档位',
              '推理强度',
              formatRemoteCommand(connection, 'use-reasoning'),
            ),
        actions: buildRemoteSelectionActions(REMOTE_REASONING_ROWS, {
          selectCommand: formatRemoteCommand(connection, 'use-reasoning'),
          listCommand: formatRemoteCommand(connection, 'reasoning'),
          selectedId: currentSession?.reasoningEffort ?? connection.defaultReasoningEffort ?? 'max',
        }),
      }
    }
    const resolved = resolveRemoteSelection(command.args.join(' '), REMOTE_REASONING_ROWS, {
      kindLabel: '推理强度',
      listCommand: formatRemoteCommand(connection, 'reasoning'),
      cachedRows: getCachedRemoteSelection(selectionScope, 'reasoning'),
    })
    if (!resolved.ok) return resolved
    const reasoningEffort = resolved.row.id as SessionReasoningEffort
    if (sessionId != null) await getSessionService().updateSession({ sessionId, reasoningEffort })
    updateDefaults({
      defaultReasoningEffort: reasoningEffort,
    })
    const context = await resolveRemoteContextSummary(connection.id, sessionId, externalId)
    return {
      ok: true,
      title: '已切换推理强度',
      text: appendRemoteContextSummary(`${resolved.row.label}（${reasoningEffort}）`, context),
      actions: [{ label: '查看状态', command: formatRemoteCommand(connection, 'status') }],
    }
  }

  if (command.name === 'permissions' || command.name === 'use-permission') {
    const blocked = requireCapability('approvePermissions')
    if (blocked != null) return blocked
    const currentSession = await getRemoteSession(sessionId)
    const adapter = currentSession?.agentAdapter ?? getRuntimePermissionDefaults().agentAdapter
    const rows = getRemotePermissionRows(adapter)
    if (command.name === 'permissions' || command.args.length === 0) {
      cacheRemoteSelection(selectionScope, 'permissions', rows)
      const actions = buildRemoteSelectionActions(rows, {
        selectCommand: formatRemoteCommand(connection, 'use-permission'),
        listCommand: formatRemoteCommand(connection, 'permissions'),
        selectedId: currentSession?.permissionMode ?? connection.defaultPermissionMode,
      }).map((action) =>
        action.command.includes('full-access') || action.command.includes('bypass')
          ? { ...action, style: 'danger' as const }
          : action,
      )
      return {
        ok: true,
        title: `权限模式 · ${adapter}`,
        text: supportsRemoteInteractiveLists(connection)
          ? '新建远程会话默认使用“自动审批”。完全访问仍需额外开启高危操作权限。'
          : formatRemoteSelectionList(
              rows,
              '暂无权限模式',
              '权限模式',
              formatRemoteCommand(connection, 'use-permission'),
            ),
        actions,
      }
    }
    const normalizedTarget = normalizeRemotePermissionInput(command.args.join(' '), adapter)
    const resolved = resolveRemoteSelection(normalizedTarget, rows, {
      kindLabel: '权限模式',
      listCommand: formatRemoteCommand(connection, 'permissions'),
      cachedRows: getCachedRemoteSelection(selectionScope, 'permissions'),
    })
    if (!resolved.ok) return resolved
    if (
      (resolved.row.id.includes('full-access') || resolved.row.id.includes('bypass')) &&
      !connection.capabilities.dangerousActions
    ) {
      return {
        ok: false,
        title: '完全访问未授权',
        text: '请先在桌面端的远程连接设置中开启“高危操作”。',
      }
    }
    const permissionMode = resolved.row.id as SessionPermissionMode
    if (sessionId != null) await getSessionService().updateSession({ sessionId, permissionMode })
    updateDefaults({ defaultPermissionMode: permissionMode })
    const context = await resolveRemoteContextSummary(connection.id, sessionId, externalId)
    return {
      ok: true,
      title: '已切换权限模式',
      text: appendRemoteContextSummary(`${resolved.row.label}（${permissionMode}）`, context),
      actions: [{ label: '查看状态', command: formatRemoteCommand(connection, 'status') }],
    }
  }

  if (command.name === 'progress' || command.name === 'queue') {
    const blocked = requireCapability('manageRuntime')
    if (blocked != null) return blocked
    if (sessionId == null)
      return {
        ok: false,
        title: '缺少默认会话',
        text: `请先使用 ${formatRemoteCommand(connection, 'use-session')} 绑定会话。`,
      }
    const queue = getSessionService().getQueueState({ sessionId })
    return {
      ok: true,
      title: command.name === 'progress' ? '当前进度' : '队列',
      text: `运行中：${queue.running ? '是' : '否'}\n排队中：${queue.queuedTurns.length}\n${queue.queuedTurns.map((item, index) => `${index + 1}. ${item.turnId} · ${item.message.slice(0, 80)}`).join('\n') || '暂无排队消息'}`,
    }
  }

  if (command.name === 'history') {
    const blocked = requireCapability('manageRuntime')
    if (blocked != null) return blocked
    const rows = remoteAuditLog
      .filter((item) => item.connectionId === connection.id)
      .slice(-10)
      .reverse()
      .map(
        (item, index) =>
          `${index + 1}. ${item.at} · ${formatRemoteCommand(connection, item.command)} · ${item.ok ? '成功' : `失败：${item.error ?? '未知错误'}`}${item.target != null ? ` · ${item.target}` : ''}`,
      )
    return { ok: true, title: '远程审计', text: rows.join('\n') || '暂无远程命令记录' }
  }

  if (command.name === 'cancel' || command.name === 'stop') {
    const blocked = requireCapability('manageRuntime')
    if (blocked != null) return blocked
    if (sessionId == null)
      return {
        ok: false,
        title: '缺少默认会话',
        text: `请先使用 ${formatRemoteCommand(connection, 'use-session')} 绑定会话。`,
      }
    const cancelled = await getSessionService().cancelTurn(sessionId)
    return { ok: true, title: cancelled.cancelled ? '已取消' : '没有可取消任务', text: sessionId }
  }

  if (command.name === 'screen' || command.name === 'windows') {
    const blocked = requireCapability('observeDesktop')
    if (blocked != null) return blocked
    const mainWindow = getMainWindow()
    const rows =
      mainWindow == null
        ? []
        : [
            {
              id: String(mainWindow.id),
              label: mainWindow.getTitle() || 'SparkWork',
              meta: mainWindow.isFocused() ? 'focused' : 'background',
            },
          ]
    cacheRemoteSelection(selectionScope, 'windows', rows)
    return {
      ok: true,
      title: command.name === 'screen' ? '屏幕概览' : '窗口列表',
      text:
        rows.length > 0
          ? formatRows(rows, '暂无窗口')
          : `当前未找到可观察窗口。远程截图/图像回传将在后续渠道适配中启用。发送 ${formatRemoteCommand(connection, 'help')} 查看可用命令。`,
    }
  }

  if (['focus', 'click', 'type', 'hotkey'].includes(command.name)) {
    const blocked = requireCapability('controlDesktop')
    if (blocked != null) return blocked
    return {
      ok: false,
      title: '桌面控制需要原生适配',
      text: `已预留权限和命令入口；当前版本仅开放 ${formatRemoteCommand(connection, 'screen')} 与 ${formatRemoteCommand(connection, 'windows')} 观察能力，点击/输入/快捷键需接入平台级安全执行器后启用。`,
    }
  }

  if (command.name === 'confirm') {
    const blocked = requireCapability('dangerousActions')
    if (blocked != null) return blocked
    return { ok: false, title: '暂无待确认动作', text: '当前没有等待远程确认的高危动作。' }
  }

  if (command.name === 'send') {
    const blocked = requireCapability('sendMessages')
    if (blocked != null) return blocked
    const text = command.text.replace(/^send\s*/i, '').trim()
    if (sessionId == null)
      return {
        ok: false,
        title: '缺少默认会话',
        text: `请先使用 ${formatRemoteCommand(connection, 'use-session', '<sessionId>')} 绑定会话。`,
      }
    if (text.length === 0) {
      return {
        ok: false,
        title: '消息为空',
        text: `用法：${formatRemoteCommand(connection, 'send', '<message>')}`,
      }
    }
    // 不携带连接/路由级 provider/model/agent 覆盖：绑定会话自身的记录就是执行依据
    // （/use-channel、/use-model、桌面端切换都会同步该记录）。带默认覆盖会在
    // “会话记录 ≠ 路由默认”时造成 status 展示与实际执行模型不一致（远程 400 协议错误根因）。
    const result = await getSessionService().submitTurn({
      sessionId,
      message: text,
    })
    if (externalId != null) {
      const target = { connectionId: connection.id, externalId }
      registerRemoteTurn(result.turnId, sessionId, target)
      rememberRemoteTurnTarget(sessionId, target)
    }
    return {
      ok: true,
      title: result.started ? '已发送' : '已加入队列',
      text: `turnId: ${result.turnId}`,
    }
  }

  if (command.name === 'expired-action') {
    return {
      ok: false,
      title: '按钮已过期',
      text: '请重新打开对应列表后再选择。',
      actions: [
        { label: '项目', command: formatRemoteCommand(connection, 'projects') },
        { label: '会话', command: formatRemoteCommand(connection, 'sessions') },
        { label: '渠道', command: formatRemoteCommand(connection, 'channels') },
        { label: '模型', command: formatRemoteCommand(connection, 'models') },
      ],
    }
  }

  appendRemoteAudit({
    connectionId: connection.id,
    command: command.name,
    ok: false,
    error: 'unknown-command',
  })
  return {
    ok: false,
    title: '未知命令',
    text: `发送 ${formatRemoteCommand(connection, 'help')} 查看可用命令。`,
  }
}

async function handleRemoteInboundMessage(
  message: RemoteInboundMessage,
): Promise<RemoteInboundResponse | void> {
  const prefix = message.connection.commandPrefix.trim() || '/'
  const trimmedText = message.text.trim()
  const remoteService = getRemoteConnectionService()
  const route = remoteService.ensureRouteBinding(message.connection.id, message.externalId)
  const currentConnections = remoteService.list().connections
  let effectiveSessionId = route.defaultSessionId
  if (
    effectiveSessionId != null &&
    !canBindRemoteRouteSession(
      currentConnections,
      message.connection,
      message.externalId,
      effectiveSessionId,
    )
  ) {
    effectiveSessionId = (
      await createRemoteSession(message.connection.id, undefined, message.externalId)
    ).sessionId
  }
  const isCommandMessage = trimmedText.startsWith(prefix)
  const approvalReply = parseRemotePermissionApprovalCommand(trimmedText, prefix)
  if (approvalReply != null) {
    if (!message.connection.capabilities.approvePermissions) {
      return {
        title: '功能未授权',
        text: '该连接未启用远程审批权限。请在桌面端处理权限请求，或在远程连接设置中启用该能力。',
      }
    }
    if (approvalReply.kind === 'usage') {
      return {
        title: '远程权限审批',
        text: `用法：${prefix}approve <审批码> 或 ${prefix}deny <审批码>。审批码仅对发起请求的远程聊天有效。`,
      }
    }
    const reply = await remotePermissionApprovalBridge.respond(
      { connectionId: message.connection.id, externalId: message.externalId },
      approvalReply.command,
    )
    if (reply.ok && reply.requestId != null && reply.sessionId != null && reply.decision != null) {
      pushStreamEvent('stream:permission:approval-resolved', {
        requestId: reply.requestId,
        sessionId: reply.sessionId,
        reason: reply.decision === 'allow-once' ? 'remote-approved' : 'remote-denied',
      })
    }
    return { title: reply.title, text: reply.text }
  }
  // 远程问答桥：会话挂起待答问题时，非命令消息优先当作问题回答路由，
  // 避免远程发起的回合卡在 AskUserQuestion 上永久挂起。
  if (
    !isCommandMessage &&
    effectiveSessionId != null &&
    message.connection.capabilities.sendMessages &&
    (await remoteQuestionBridge.consumeInbound(effectiveSessionId, trimmedText))
  ) {
    return undefined
  }
  const activeSelectionKind =
    !isCommandMessage && /^\d+$/.test(trimmedText)
      ? getActiveRemoteSelectionKind(remoteRouteKey(message.connection.id, message.externalId))
      : null
  if (isCommandMessage || activeSelectionKind != null) {
    if (!message.connection.capabilities.runCommands) {
      return {
        title: '功能未授权',
        text: `该连接没有启用远程命令能力。请在设置中启用后发送 ${formatRemoteCommand(message.connection, 'help')} 查看可用操作。`,
      }
    }
    const commandMessage =
      activeSelectionKind == null
        ? message.text
        : formatRemoteCommand(
            message.connection,
            REMOTE_SELECTION_COMMANDS[activeSelectionKind],
            trimmedText,
          )
    const result = await executeRemoteCommand(
      message.connection.id,
      commandMessage,
      effectiveSessionId,
      message.externalId,
    )
    return {
      title: result.title,
      text: result.text,
      ...(result.actions == null ? {} : { actions: result.actions }),
    }
  }

  if (!message.connection.capabilities.sendMessages) {
    return {
      title: '功能未授权',
      text: `该连接没有启用消息投递能力。请在设置中启用后再发送任务消息；发送 ${formatRemoteCommand(message.connection, 'help')} 可查看命令。`,
    }
  }
  const explicitImagePath = extractExplicitRemoteImageSendPath(message.text)
  if (explicitImagePath != null) {
    if (!message.connection.capabilities.transferFiles) {
      return {
        title: '功能未授权',
        text: '该连接没有启用“传输文件”能力，请在远程连接设置中开启后重试。',
      }
    }
    try {
      const stat = await fs.stat(explicitImagePath)
      if (!stat.isFile()) throw new Error('目标不是文件')
      // Explicit local image delivery is deterministic and must use the connection
      // that received this message; do not ask the model to infer a channel from history.
      await getRemoteConnectionService().sendReply(message.connection.id, message.externalId, '', [
        { type: 'image', path: explicitImagePath },
      ])
      return undefined
    } catch (error) {
      return {
        title: '图片发送失败',
        text: error instanceof Error ? error.message : String(error),
      }
    }
  }
  const sessionId =
    effectiveSessionId ??
    (await createRemoteSession(message.connection.id, undefined, message.externalId)).sessionId
  await ensureSessionWorkspacePaths(sessionId)

  // ensureRouteBinding 兼具副作用：不存在时落库路由绑定，供后续默认值与回执路由使用。
  remoteService.ensureRouteBinding(message.connection.id, message.externalId)

  // Durable submission schedules execution on the next tick, so the remote target
  // is registered before the turn can request permission approval.
  // 不携带连接/路由级 provider/model/agent 覆盖：绑定会话自身的记录就是执行依据
  // （/use-channel、/use-model、桌面端切换都会同步该记录；未绑定会话时新建会话
  // 已把默认烘进记录）。此前把路由默认作为 runtimePatch 传入会覆盖会话记录，
  // 造成 /status 展示模型与实际执行模型不一致（例如展示 glm-5.3、实际跑 opencode
  // 而报 400 Model does not support this protocol）。
  const remoteTurnSession = await getRemoteSession(sessionId)
  log.info('remote inbound turn follows session-bound model selection', {
    connectionId: message.connection.id,
    externalId: message.externalId,
    sessionId,
    providerProfileId: remoteTurnSession?.providerProfileId || null,
    modelId: remoteTurnSession?.modelId || null,
    reasoningEffort: remoteTurnSession?.reasoningEffort ?? null,
  })
  const result = await getSessionService().submitTurn({
    sessionId,
    ...createRemoteUserTurn(message.connection.channel, message.text, {
      canTransferFiles: message.connection.capabilities.transferFiles,
    }),
    ...(message.attachments != null ? { attachments: message.attachments } : {}),
  })
  const target = {
    connectionId: message.connection.id,
    externalId: message.externalId,
  }
  const storedTarget = registerRemoteTurn(result.turnId, sessionId, target)
  rememberRemoteTurnTarget(sessionId, target)
  void sendRemoteTurnReplyFromHistory(sessionId, result.turnId, storedTarget).catch((err) => {
    log.warn(`Failed to send remote reply from history: ${describeDeliveryError(err)}`)
    if (!remoteTurnTargets.has(result.turnId)) return
    remoteTurnTargets.delete(result.turnId)
    const service = getRemoteConnectionService()
    const commandPrefix = service
      .list()
      .connections.find((connection) => connection.id === target.connectionId)?.commandPrefix
    void service
      .finishTurnFeedback(result.turnId)
      .then(() =>
        service.sendReply(
          target.connectionId,
          target.externalId,
          buildRemoteErrorGuidance(err instanceof Error ? err.message : String(err), commandPrefix),
        ),
      )
      .catch((sendErr) => {
        log.warn(`Failed to send remote history error reply: ${String(sendErr)}`)
      })
  })
  return undefined
}

/**
 * 【AutoDream S3】dream 定时任务对齐的模块级桥：registerAllIpcHandlers 装配后
 * 由 main 启动序列 / dream 设置变更触发（见 ensureDreamSchedulesAsync）。
 */
const ensureDreamSchedulesBridge: { fn: (() => void) | null } = { fn: null }

/** 应用启动 / dream 设置变更时对齐两轨定时任务（幂等） */
export function ensureDreamSchedulesAsync(): void {
  if (ensureDreamSchedulesBridge.fn == null) {
    // 正常时序下 main 启动序列晚于装配，不应命中；命中说明调用序被打乱
    // （早于 registerAllIpcHandlers），显式告警避免静默丢失一次对齐。
    log.warn('ensureDreamSchedulesAsync skipped: dream assembly bridge not ready')
    return
  }
  ensureDreamSchedulesBridge.fn()
}

export function registerAllIpcHandlers(): void {
  log.info('Registering IPC handlers...')
  registerFilePreviewIpc()
  registerChatFileActionIpc()
  registerFileOperationsIpc()
  registerSkillFilesIpc({ getSkillService })
  registerQuickCreateIpc()
  registerPromptLibraryPackageIpc()
  registerWorkflowBundleIpc({ getMcpService })
  registerPastedTextIpc()
  // 空会话 Hero 问候语（模型生成 + 2 小时缓存 + 渲染端写死兜底）。
  registerGreetingIpc()
  registerSessionImageOptimizerIpc()
  registerExecutionContinuityIpc({
    getSessionService: () => {
      const service = _sessionService
      if (service == null) throw new Error('Session service not ready')
      return service
    },
  })
  registerWikiIpc()
  registerToolAuditIpc()
  registerSessionJourneyIpc()
  registerSessionWorkflowBindingIpc({
    getSessionService,
    onChanged: (sessionId, bindingInstanceId) => {
      pushStreamEvent('stream:session:config-changed', {
        sessionId,
        bindingInstanceId,
        kind: 'workflow-binding',
      })
    },
  })
  registerFontAssetIpc()
  registerVoiceIpc()
  // 语音助手（唤醒 + 语音对话）：必须在 registerVoiceIpc 之后装配
  // （识别事件分发器已安装，语音助手内部会话事件才能被正确桥接）
  registerVoiceAssistantIpc({
    settingsStore: getSettingsService(),
    isSessionAlive: async (sessionId) =>
      new SessionRepository(getDatabase()).get(sessionId) != null,
    createSession: createVoiceAssistantSession,
    setSessionReasoningEffort: async (sessionId, effort) => {
      const repo = new SessionRepository(getDatabase())
      const session = repo.get(sessionId)
      if (session == null) return
      if (effort != null) {
        repo.updateRuntime(sessionId, { reasoningEffort: effort })
        return
      }
      // 思考开关关闭：恢复会话所属 agent 的推理档位（agent 缺省 max）
      const agent =
        session.agent_id != null && session.agent_id.length > 0
          ? getAgentRepository().get(session.agent_id)
          : null
      const restored =
        agent?.reasoningEffort != null && agent.reasoningEffort.length > 0
          ? agent.reasoningEffort
          : 'max'
      repo.updateRuntime(sessionId, { reasoningEffort: restored })
    },
    resolveAgentInfo: (agentId) => resolveVoiceAssistantAgentInfo(agentId),
    submitTurn: (params) =>
      getSessionService().submitTurn({
        sessionId: params.sessionId,
        message: params.message,
        turnSource: 'voice',
        userMessageDisplayContent: params.userMessageDisplayContent,
      }),
    cancelTurn: (sessionId) => getSessionService().cancelTurn(sessionId),
    recoverFinal: recoverVoiceAssistantFinal,
    resolveMediaProviders: resolveCanvasMediaProviders,
    mediaRouter: getMediaRouterService(),
    getMainWindowWebContents: () => getMainWindow()?.webContents ?? null,
    ttsDir: path.join(app.getPath('userData'), 'voice-assistant', 'tts'),
    ttsCacheDir: path.join(app.getPath('userData'), 'voice-assistant', 'tts-cache'),
    runtimeDir: path.join(app.getPath('userData'), 'voice-assistant'),
    installVoicePack: () => installVoicePack(false),
    listRecentSessions: async (limit) => {
      const { sessions } = new SessionRepository(getDatabase()).list({ limit })
      return sessions.map((session) => ({ id: session.id, title: session.title }))
    },
    listWorkspaces: async () =>
      new WorkspaceRepository(getDatabase())
        .listAll(100, 0)
        .map((workspace) => ({ id: workspace.id, name: workspace.name })),
    findLatestSessionIdInWorkspace: async (workspaceId) => {
      const { sessions } = new SessionRepository(getDatabase()).list({
        workspaceId,
        limit: 1,
      })
      return sessions[0]?.id ?? null
    },
    // M4 语音「切换模型」：候选与远程 /models 同源（会话渠道 → buildRemoteProviderModelRows，
    // 渠道缺省回落默认渠道），保证语音念出的列表与会话实际可切换的模型同一口径。
    // 口径升级：内置 CLI / auto-router 渠道与 UI 同款禁止切换（unsupportedReason）；
    // modelIds 为空时 fallback [defaultModel]（对齐渲染端 getProviderModelOptions）
    listSessionModels: async (sessionId) => {
      const session = new SessionRepository(getDatabase()).get(sessionId)
      const providers = await getProviderService().listProviders()
      const provider =
        providers.find((item) => item.id === (session?.provider_profile_id ?? '')) ??
        providers.find((item) => item.isDefault) ??
        providers[0]
      if (provider == null) return { models: [] }
      if (isBuiltInLocalCliProvider(provider) || isAutoRouterProviderProfile(provider)) {
        return {
          models: [],
          unsupportedReason: '当前渠道不支持切换模型，请在文字界面选择其他渠道后再试。',
        }
      }
      const rows = buildRemoteProviderModelRows(provider)
      const models =
        rows.length > 0
          ? rows.map((row) => row.id)
          : [provider.defaultModel].filter((modelId) => modelId.trim().length > 0)
      return { models }
    },
    updateSessionModel: async (sessionId, modelId) => {
      await getSessionService().updateSession({ sessionId, modelId })
    },
    resolveApproval: (requestId, decision) =>
      getPermissionService().resolveApproval(
        requestId,
        decision === 'allow' ? 'allow-once' : 'deny',
      ),
    registerCleanup: (cleanup) => {
      registerAppShutdownCleanup('voice-assistant', cleanup)
    },
    onStatusChanged: scheduleVoiceAssistantTrayRefresh,
  })
  // spark_voice 工具面：语音会话的 agent 经 PlatformBridge voice.* RPC 调到这里。
  // 注入 SessionService 供 bridge deps 惰性取用（executor 未建时工具安全降级）。
  getSessionService().setVoiceControlExecutor(getVoiceControlExecutor())
  registerCanvasWorkflowIpc()
  registerWorkflowRunIpc()
  registerWorkflowTestRunIpc({
    providerService: getProviderService(),
    sessionService: getSessionService(),
  })
  registerCanvasDepthTaskIpc()
  registerCanvasAudioExtractIpc()
  registerCanvasFrameExtractIpc()
  registerImageProcessIpc()
  const optionalCapabilityManager = getOptionalCapabilityManager()
  registerOptionalCapabilityIpc({ manager: optionalCapabilityManager })
  registerSdkIntegrityIpc({ capabilityManager: optionalCapabilityManager })
  registerCodexRuntimeIpc({
    getDiagnostics: () => getSessionService().getCodexRuntimeDiagnostics(),
    restartIdle: () => getSessionService().restartIdleCodexRuntimes(),
  })
  // 设置 → 工具链只读清单：SDK 内置 + 平台服务器 + MCP 扩展（未连接不拉起）+ 统一目录。
  registerToolchainIpc({
    listUnifiedTools: () => getSessionService().listUnifiedTools(),
    listMcpServers: () => getMcpService().listServers(),
    getServerStatus: (serverId) => getMcpService().getServerStatus(serverId),
    getServerTools: (serverId) => getMcpService().getServerTools(serverId),
  })
  // M1 资源监控：IPC 三通道 + 推流 sink 注入 + 启动采样（性能监控体系）。
  // 先灌注 performance 持久化配置（monitor/governor seed），再注册启动，
  // 保证首个采样轮即用用户阈值。
  try {
    const performanceData = getSettingsService().get('performance', 'data')
    applyPerformanceSettings(performanceData)
  } catch (perfErr) {
    log.warn(`Failed to seed performance settings: ${String(perfErr)}`)
  }
  registerResourceMonitorIpc(() => getSessionService())
  registerHooksV2Ipc({
    getDeps: () => ({ db: getDatabase(), getSessionService: () => _sessionService }),
  })
  registerOutcomeRoomIpc()
  registerTeamP1Ipc()
  registerTeamOutcomeIpc()
  // 初始化文件日志：app.getPath('logs') 在 app.whenReady() 后才可用，
  // 而 registerAllIpcHandlers 恰在 ready 后被调用（见 main/index.ts），故此处安全。
  // 此后所有 createLogger 产出的日志会同时落盘到 <logs>/main.log，设置页可查看。
  try {
    initFileLogger(app.getPath('logs'))
  } catch (err) {
    log.warn(`Failed to init file logger: ${String(err)}`)
  }
  applyTelemetrySettings(getSettingsService().get('telemetry', 'data'))
  void getRemoteConnectionService()
    .startRuntime(handleRemoteInboundMessage)
    .catch((err) => {
      log.warn(`Failed to start remote runtime: ${String(err)}`)
    })

  // 移动桥接（SparkWork 小程序直连桌面端）：配对/项目/会话/流式。设置里关闭时不监听。
  // 语音转写与远程连接同链路：本地 SenseVoice 优先，云渠道 audio.transcription 兜底。
  let mobileVoiceTranscriber: RemoteVoiceTranscriber | null = null
  const getMobileBridgeRelayAccessToken = async (): Promise<string | null> => {
    const auth = getAuthService()
    if (auth.getAccessToken() == null) return null
    // WebSocket 握手不走 HTTP 401 续期链路：先调用 /me 让客户端续期，再取最新 token。
    try {
      await auth.getMe()
    } catch {
      // 网络不可用时沿用现有 token 尝试握手。
    }
    return auth.getAccessToken()
  }
  registerMobileBridgeIpc({
    getSessionService,
    getSettingsService,
    getWorkspaceService,
    getTerminalService,
    getScheduledTaskService,
    validateAccountToken: validateMobileAccountToken,
    createMobileSession: createMobileBridgeSession,
    getProviderService,
    getVoiceTranscriber: () => {
      if (mobileVoiceTranscriber == null) {
        mobileVoiceTranscriber = createRemoteVoiceTranscriber({
          resolveMediaProviders: resolveCanvasMediaProviders,
          mediaRouter: getMediaRouterService(),
          workDir: path.join(app.getPath('userData'), 'attachments', 'mobile', 'voice-transcribe'),
        })
      }
      return mobileVoiceTranscriber
    },
    getRelayAccessToken: getMobileBridgeRelayAccessToken,
    getRelayBaseUrl: () => getAuthService().getEduClient().getBaseUrl(),
    // 挂起交互（移动端审批卡/问答卡）：与桌面弹卡、远程连接桥共用同一权限服务与问答注册表
    getPermissionService,
    getPendingUserQuestions: () => pendingUserQuestions,
    // 技能只读列表（移动端技能选择器数据源）
    getSkillService,
  })
  registerRemoteAgentIpc({
    getRelayAccessToken: getMobileBridgeRelayAccessToken,
    getRelayBaseUrl: () => {
      try {
        return getAuthService().getEduClient().getBaseUrl()
      } catch {
        return ''
      }
    },
    getClientLabel: () => `${app.getName()} Remote Agent`,
    getLocalDeviceId: () => getMobileBridgeDeviceId(getSettingsService()),
    getSettingsService,
    getSessionService,
    getLocalAttachmentRoot: () =>
      path.join(app.getPath('userData'), 'attachments', 'pasted-images'),
    getVersion: () => app.getVersion(),
    getCurrentUserId: () => {
      try {
        return getAuthService().getCurrentUserId()
      } catch {
        return null
      }
    },
    addLogoutHook: (hook) => getAuthService().addLogoutHook(async () => hook()),
  })

  // 启动时仅在宿主机存在对应 CLI 时补种内置本地 provider。
  // 失败仅记日志，不阻塞后续注册。
  void (async () => {
    const svc = getProviderService()
    if (await svc.isLocalCliAvailable()) {
      await svc.ensureLocalCliProvider()
    }
    if (await svc.isLocalCodexCliAvailable()) {
      await svc.ensureLocalCodexCliProvider()
    }
  })().catch((err) =>
    log.warn(
      `Failed to seed local CLI provider: ${err instanceof Error ? err.message : String(err)}`,
    ),
  )

  // 峰谷定时禁用边界 watcher：被禁模型集合变化时广播 provider 配置变更，
  // 全端选择器即时刷新（读取时判定方案，watcher 只是刷新信号，不写库）。
  startProviderScheduleWatcher(() => pushConfigChanged('provider', 'update'))

  // ─── Canvas Agent Bridge ───────────────────────────────────────────────

  typedIpcHandle('canvas:window:open', async (req) => {
    return getCanvasWindowService().open(req)
  })

  typedIpcHandle('canvas:window:close-confirmed', async () => {
    return { success: getCanvasWindowService().closeAfterRendererGuard() }
  })

  typedIpcHandle('quick-create:window:open', async () => {
    return getQuickCreateWindowService().open()
  })

  registerRemoteControlWindowIpc()

  // ─── 内置浏览器：面板 ⇄ 独立窗口切换 ──────────────────────────────────

  typedIpcHandle('browser-panel:window-open', async (req) => {
    return getBrowserPanelWindowService().open(req)
  })

  typedIpcHandle('browser-panel:window-restore-panel', async (req) => {
    return getBrowserPanelWindowService().restoreToPanel(req)
  })

  typedIpcHandle('browser-panel:pick-to-composer', async (req) => {
    return getBrowserPanelWindowService().forwardPickToComposer(req.referenceJson)
  })

  // 退出画布编辑（窗口关闭/切换到其他项目）时收紧该项目的历史快照：
  // 编辑期间按次保留 CANVAS_SNAPSHOT_KEEP 份用于崩溃恢复，退出后只留少量恢复点。
  getCanvasWindowService().onProjectExited((projectId) => {
    void (async () => {
      // 项目已删除时跳过：ensure 会按 title+id 重建目录树，不能为已删项目复活空目录。
      if (getCanvasProjectRepo().get(projectId) == null) return
      const directory = await ensureCanvasProjectDirectoryById(projectId)
      const removed = await pruneCanvasSnapshots(
        directory.snapshotsDir,
        CANVAS_SNAPSHOT_KEEP_ON_EXIT,
      )
      if (removed.length > 0) {
        log.info(`Pruned ${removed.length} canvas snapshots after exiting project ${projectId}`)
      }
    })().catch((error) => {
      log.warn(`Failed to prune canvas snapshots on exit for ${projectId}: ${String(error)}`)
    })
  })

  typedIpcHandle('canvas:host-attach', async (req, event) => {
    const bridge = getCanvasHostBridge()
    log.info(
      `canvas:host-attach requested, sessionId=${req.sessionId} projectId=${req.projectId} toolSchemas=${req.toolSchemas.length}`,
    )
    bridge.setToolSchemas(req.toolSchemas)
    bridge.attach(req.sessionId, event.sender, req.projectId)
    return { ok: true } as const
  })

  typedIpcHandle('canvas:host-detach', async (req) => {
    log.info(`canvas:host-detach requested, sessionId=${req.sessionId}`)
    getCanvasHostBridge().detach(req.sessionId)
    return { ok: true } as const
  })

  typedIpcHandle('canvas:tool-result', async (req) => {
    log.info(
      `canvas:tool-result received, requestId=${req.requestId} ok=${req.ok}${req.ok ? '' : ` error=${req.error ?? '(none)'}`}`,
    )
    getCanvasHostBridge().handleToolResult({
      requestId: req.requestId,
      ok: req.ok,
      ...(req.result !== undefined ? { result: req.result } : {}),
      ...(req.error !== undefined ? { error: req.error } : {}),
    })
    return { ok: true } as const
  })

  typedIpcHandle('canvas:tool-ack', async (req) => {
    getCanvasHostBridge().handleToolAck(req.requestId)
    return { ok: true } as const
  })

  // ─── Workflow Agent Bridge ─────────────────────────────────────────────
  typedIpcHandle('workflow:host-attach', async (req, event) => {
    const bridge = getWorkflowHostBridge()
    log.info(
      `workflow:host-attach requested, sessionId=${req.sessionId} toolSchemas=${req.toolSchemas.length}`,
    )
    bridge.setToolSchemas(req.toolSchemas)
    bridge.attach(req.sessionId, event.sender)
    return { ok: true } as const
  })

  typedIpcHandle('workflow:host-detach', async (req) => {
    log.info(`workflow:host-detach requested, sessionId=${req.sessionId}`)
    getWorkflowHostBridge().detach(req.sessionId)
    return { ok: true } as const
  })

  typedIpcHandle('workflow:tool-result', async (req) => {
    log.info(
      `workflow:tool-result received, requestId=${req.requestId} ok=${req.ok}${req.ok ? '' : ` error=${req.error ?? '(none)'}`}`,
    )
    getWorkflowHostBridge().handleToolResult({
      requestId: req.requestId,
      ok: req.ok,
      ...(req.result !== undefined ? { result: req.result } : {}),
      ...(req.error !== undefined ? { error: req.error } : {}),
    })
    return { ok: true } as const
  })

  typedIpcHandle('workflow:tool-ack', async (req) => {
    getWorkflowHostBridge().handleToolAck(req.requestId)
    return { ok: true } as const
  })

  // 只读校验：与保存闸门同一套规则但不落库；工作流 Agent 提交前自检 + 修复回路回喂
  typedIpcHandle('workflow:validate', async (req) => {
    return validateWorkflowGraph(req.graph)
  })

  // ─── Session Handlers ──────────────────────────────────────────────────

  typedIpcHandle('session:create', async (req) => {
    log.info(`session:create requested, providerProfileId=${req.providerProfileId}`)
    await ensureNoProjectDirectoryExists()
    const created = await getSessionService().createSession(applyRuntimePermissionDefaults(req))
    pushStreamEvent('stream:session:created', {
      sessionId: created.sessionId,
      session: created.session,
    })
    return created
  })

  typedIpcHandle('session:send-turn', async (req) => {
    log.info(`session:send-turn requested, sessionId=${req.sessionId}`)
    await ensureNoProjectDirectoryExists()
    await ensureSessionWorkspacePaths(req.sessionId)
    return getSessionService().sendTurn({
      sessionId: req.sessionId,
      message: req.message,
      ...(req.providerProfileId !== undefined ? { providerProfileId: req.providerProfileId } : {}),
      ...(req.modelId !== undefined ? { modelId: req.modelId } : {}),
      ...(req.agentId !== undefined ? { agentId: req.agentId } : {}),
      ...(req.agentAdapter !== undefined ? { agentAdapter: req.agentAdapter } : {}),
      ...(req.permissionMode !== undefined ? { permissionMode: req.permissionMode } : {}),
      ...(req.chatMode !== undefined ? { chatMode: req.chatMode } : {}),
      ...(req.reasoningEffort !== undefined ? { reasoningEffort: req.reasoningEffort } : {}),
      ...(req.fastMode !== undefined ? { fastMode: req.fastMode } : {}),
      ...(req.cliSparkOverride !== undefined ? { cliSparkOverride: req.cliSparkOverride } : {}),
      ...(req.skillIds !== undefined ? { skillIds: req.skillIds } : {}),
      ...(req.skillId != null ? { skillId: req.skillId } : {}),
      ...(req.skillParams != null ? { skillParams: req.skillParams } : {}),
      ...(req.attachments != null ? { attachments: req.attachments } : {}),
      ...(req.sessionReferences != null ? { sessionReferences: req.sessionReferences } : {}),
      ...(req.teamConfig != null ? { teamConfig: req.teamConfig } : {}),
      ...(req.mentionAgentId != null ? { mentionAgentId: req.mentionAgentId } : {}),
      ...(req.interruptActive === true ? { interruptActive: true } : {}),
      ...(req.resumePausedQueue === true ? { resumePausedQueue: true } : {}),
    })
  })

  typedIpcHandle('session:submit-turn', async (req) => {
    log.info(`session:submit-turn requested, sessionId=${req.sessionId}`)
    // 持久化接单不等待文件系统修复。准备工作与 DB 接单并行，SessionService
    // 只在准备 Promise settled 后起跑该 turn，因此不会牺牲旧路径迁移的正确性。
    const workspaceReady = Promise.all([
      ensureNoProjectDirectoryExists(),
      ensureSessionWorkspacePaths(req.sessionId),
    ]).catch((error) => {
      // 即使该 turn 因活跃 Goal/loop 先进入队列，准备 Promise 也必须就地收口，
      // 避免没有进入 startAfter 分支时产生 unhandled rejection。
      log.warn('session:submit-turn workspace preparation failed', {
        sessionId: req.sessionId,
        error: error instanceof Error ? error.message : String(error),
      })
    })
    return getSessionService().submitTurn(
      {
        sessionId: req.sessionId,
        message: req.message,
        // 轮次来源透传：用户聊天输入路径显式传 'user'（auto-router 故障切换重派发
        // 仅对 'user' 轮次武装）；编排型调用方（看板/子应用等）不传，默认不重派发。
        ...(req.turnSource !== undefined ? { turnSource: req.turnSource } : {}),
        ...(req.providerProfileId !== undefined
          ? { providerProfileId: req.providerProfileId }
          : {}),
        ...(req.modelId !== undefined ? { modelId: req.modelId } : {}),
        ...(req.agentId !== undefined ? { agentId: req.agentId } : {}),
        ...(req.agentAdapter !== undefined ? { agentAdapter: req.agentAdapter } : {}),
        ...(req.permissionMode !== undefined ? { permissionMode: req.permissionMode } : {}),
        ...(req.chatMode !== undefined ? { chatMode: req.chatMode } : {}),
        ...(req.reasoningEffort !== undefined ? { reasoningEffort: req.reasoningEffort } : {}),
        ...(req.fastMode !== undefined ? { fastMode: req.fastMode } : {}),
        ...(req.cliSparkOverride !== undefined ? { cliSparkOverride: req.cliSparkOverride } : {}),
        ...(req.skillIds !== undefined ? { skillIds: req.skillIds } : {}),
        ...(req.skillId != null ? { skillId: req.skillId } : {}),
        ...(req.skillParams != null ? { skillParams: req.skillParams } : {}),
        ...(req.attachments != null ? { attachments: req.attachments } : {}),
        ...(req.sessionReferences != null ? { sessionReferences: req.sessionReferences } : {}),
        ...(req.teamConfig != null ? { teamConfig: req.teamConfig } : {}),
        ...(req.mentionAgentId != null ? { mentionAgentId: req.mentionAgentId } : {}),
        ...(req.interruptActive === true ? { interruptActive: true } : {}),
        ...(req.resumePausedQueue === true ? { resumePausedQueue: true } : {}),
      },
      { startAfter: workspaceReady },
    )
  })

  typedIpcHandle('session:get-queue', async (req) => {
    log.info(`session:get-queue requested, sessionId=${req.sessionId}`)
    return getSessionService().getQueueState(req)
  })

  typedIpcHandle('session:cancel-queued-turn', async (req) => {
    log.info(
      `session:cancel-queued-turn requested, sessionId=${req.sessionId}, turnId=${req.turnId}`,
    )
    return getSessionService().cancelQueuedTurn(req)
  })

  typedIpcHandle('session:clear-queued-turns', async (req) => {
    log.info(`session:clear-queued-turns requested, sessionId=${req.sessionId}`)
    return getSessionService().clearQueuedTurns(req)
  })

  typedIpcHandle('session:reorder-queued-turns', async (req) => {
    log.info(`session:reorder-queued-turns requested, sessionId=${req.sessionId}`)
    return getSessionService().reorderQueuedTurns(req)
  })

  typedIpcHandle('session:send-queued-turn-now', async (req) => {
    log.info(
      `session:send-queued-turn-now requested, sessionId=${req.sessionId}, turnId=${req.turnId}`,
    )
    return getSessionService().sendQueuedTurnNow(req)
  })

  typedIpcHandle('session:resume-queue', async (req) => {
    log.info(`session:resume-queue requested, sessionId=${req.sessionId}`)
    return getSessionService().resumeQueue(req)
  })

  typedIpcHandle('session:steer-target', async ({ sessionId }) =>
    getSessionService().steering.current(sessionId),
  )
  typedIpcHandle('session:steer', async (req) => getSessionService().steering.send(req))

  typedIpcHandle('session:cancel', async (req) => {
    log.info(`session:cancel requested, sessionId=${req.sessionId}`)
    return getSessionService().cancelTurn(req.sessionId)
  })

  typedIpcHandle('session:reject-plan', async (req) => {
    log.info(`session:reject-plan requested, sessionId=${req.sessionId}`)
    return getSessionService().rejectPlan(req.sessionId)
  })

  typedIpcHandle('session:get-history', async (req) => {
    log.info(`session:get-history requested, sessionId=${req.sessionId}`)
    return getSessionService().getHistory(req)
  })

  typedIpcHandle('session:list', async (req) => {
    log.info('session:list requested')
    return getSessionService().listSessions(req)
  })

  typedIpcHandle('session:search', async (req) => {
    log.info(`session:search requested, query="${req.query}"`)
    return getSessionService().searchSessions(req)
  })

  typedIpcHandle('session:update', async (req) => {
    log.info(`session:update requested, sessionId=${req.sessionId}`)
    const result = await getSessionService().updateSession(req)
    if (req.archived !== undefined) {
      getScheduledTaskService().setSessionArchived(req.sessionId, req.archived)
    }
    return result
  })

  typedIpcHandle('session:extract-title', async (req) => {
    log.info(`session:extract-title requested, sessionId=${req.sessionId}`)
    return getSessionService().extractSessionTitle(req.sessionId)
  })

  typedIpcHandle('session:delete', async (req) => {
    log.info(`session:delete requested, sessionId=${req.sessionId}`)
    // 关闭该 session 名下所有内置终端 PTY（killed count 已记入 service 日志）
    getTerminalService().disposeBySession(req.sessionId, { defer: true })
    return getSessionService().deleteSession(req.sessionId)
  })

  typedIpcHandle('session:set-max-iterations', async (req) => {
    log.info(`session:set-max-iterations sessionId=${req.sessionId} max=${req.maxIterations}`)
    getSessionService().setMaxIterations(req.sessionId, req.maxIterations)
    return { applied: req.maxIterations }
  })

  typedIpcHandle('session:set-goal', async (req) => {
    log.info(`session:set-goal requested, sessionId=${req.sessionId}`)
    return getSessionService().setGoal(req)
  })

  typedIpcHandle('session:get-goal', async (req) => {
    return getSessionService().getGoal(req.sessionId)
  })

  typedIpcHandle('session:goal-control', async (req) => {
    log.info(`session:goal-control requested, sessionId=${req.sessionId}, action=${req.action}`)
    return getSessionService().controlGoal(req)
  })

  typedIpcHandle('session:clear-events', async (req) => {
    log.info(`session:clear-events requested, sessionId=${req.sessionId}`)
    return getSessionService().clearEvents(req.sessionId)
  })

  typedIpcHandle('session:list-checkpoints', async (req) => {
    log.info(`session:list-checkpoints requested, sessionId=${req.sessionId}`)
    // 带 restorable 验证：失效 ref / 引擎快照由 UI 置灰，不再提供不可用按钮。
    const checkpoints = await getSessionService().listCheckpointsWithStatus(req.sessionId)
    return { checkpoints }
  })

  typedIpcHandle('session:get-checkpoint-config', async (req) => {
    return {
      enabled: getSessionService().getSessionCheckpointEnabled(req.sessionId),
      available: await getSessionService().getSessionCheckpointAvailable(req.sessionId),
    }
  })

  typedIpcHandle('session:set-checkpoint-config', async (req) => {
    const ok = getSessionService().setSessionCheckpointEnabled(req.sessionId, req.enabled)
    return {
      ok,
      enabled: ok ? req.enabled : getSessionService().getSessionCheckpointEnabled(req.sessionId),
    }
  })

  typedIpcHandle('session:preview-checkpoint-restore', async (req) => {
    log.info(
      `session:preview-checkpoint-restore requested, sessionId=${req.sessionId} checkpointId=${req.checkpointId}`,
    )
    return getSessionService().previewCheckpointRestore(req.sessionId, req.checkpointId)
  })

  typedIpcHandle('session:get-checkpoint-files', async (req) => {
    return getSessionService().listCheckpointFiles(req.sessionId, req.checkpointId)
  })

  typedIpcHandle('session:delete-message', async (req) => {
    log.info(
      `session:delete-message requested, sessionId=${req.sessionId} eventCount=${req.eventIds.length}`,
    )
    return getSessionService().deleteMessage(req.sessionId, req.eventIds)
  })

  typedIpcHandle('session:rewind-last-turn', async (req) => {
    log.info(`session:rewind-last-turn requested, sessionId=${req.sessionId} turnId=${req.turnId}`)
    const result = await getSessionService().rewindLastTurnForEdit(req.sessionId, req.turnId)
    // 这是一条仅供当前 renderer 立即修订本地窗口的瞬态通知；权威历史中的整轮事件
    // 已经在同一 IPC 调用内删除，重新进入会话时会自然从删减后的历史重建。
    pushStreamEvent('stream:session:agent-event', {
      id: crypto.randomUUID(),
      type: 'transcript_retraction',
      sessionId: req.sessionId,
      turnId: req.turnId,
      timestamp: new Date().toISOString(),
      // Keep the transient retraction after any history page that may already be
      // hydrating in the renderer. Otherwise a page sorted after a seq=0
      // retraction could briefly resurrect the just-removed turn.
      seq: Number.MAX_SAFE_INTEGER,
      eventIds: result.retractedEventIds,
      reason: 'user_edit',
    })
    return result
  })

  typedIpcHandle('session:answer-question', async (req) => {
    log.info(
      `session:answer-question requested, sessionId=${req.sessionId} questionId=${req.questionId}`,
    )
    if (!(await resolveUserQuestion(req.sessionId, req.questionId, req.answers))) {
      throw new SparkError('NOT_FOUND', '该提问已结束或不属于当前会话，请刷新后重试。')
    }
    return { ok: true }
  })

  typedIpcHandle('session:list-pending-questions', async (req) => {
    return { questions: pendingUserQuestions.list(req.sessionId) }
  })

  typedIpcHandle('session:fork', async (req) => {
    log.info(`session:fork requested, sourceSessionId=${req.sourceSessionId}`)
    const result = await getSessionService().forkSession(req)
    pushStreamEvent('stream:session:created', {
      sessionId: result.sessionId,
      session: result.session,
    })
    return result
  })

  typedIpcHandle('session:get-lineage', async (req) => {
    return getSessionService().getSessionLineage(req.sessionId)
  })

  typedIpcHandle('session:reference-candidates', async (req) => {
    return getSessionService().listSessionReferenceCandidates(req)
  })

  typedIpcHandle('session:attach-reference', async (req) => {
    return getSessionService().attachSessionReference(req)
  })

  typedIpcHandle('session:list-references', async (req) => {
    return getSessionService().listSessionReferences(req.targetSessionId)
  })

  typedIpcHandle('session:update-reference', async (req) => {
    return getSessionService().updateSessionReference(req)
  })

  typedIpcHandle('session:revoke-reference', async (req) => {
    return getSessionService().revokeSessionReference(req)
  })

  typedIpcHandle('session:read-reference', async (req) => {
    return getSessionService().readReferencedSession({ ...req, actor: 'user' })
  })

  typedIpcHandle('session:search-reference', async (req) => {
    return getSessionService().searchReferencedSession({ ...req, actor: 'user' })
  })

  // ─── Provider Handlers ─────────────────────────────────────────────────
  // P1-09 完整实现，当前为骨架

  typedIpcHandle('provider:list', async (req) => {
    const svc = getProviderService()
    // forceRefreshLocalCli: Onboarding「重新检测」需要绕过 5 分钟 TTL 缓存，
    // 否则用户刚装完 CLI 立刻重新检测仍会命中旧的"未安装"缓存结果。
    const forceRefresh = req.forceRefreshLocalCli === true
    if (await svc.isLocalCliAvailable({ forceRefresh })) {
      await svc.ensureLocalCliProvider()
    }
    if (await svc.isLocalCodexCliAvailable({ forceRefresh })) {
      await svc.ensureLocalCodexCliProvider()
    }
    const profiles = await svc.listProviders({
      includeDisabled: req.includeDisabled === true,
      includeScheduledBlocked: req.includeScheduledBlocked === true,
    })
    return { profiles }
  })

  typedIpcHandle('provider:get-api-key', async (req) => {
    const apiKey = await getProviderService().getProviderApiKey(req.id)
    return { apiKey }
  })

  typedIpcHandle('provider:create', async (req) => {
    log.info(`provider:create requested, provider=${req.provider}, name=${req.name}`)
    const profile = await getProviderService().createProvider(req)
    pushConfigChanged('provider', 'create', profile.id)
    return { profile }
  })

  typedIpcHandle('provider:auto-router:create', async (req) => {
    log.info(
      `provider:auto-router:create requested, name=${req.name}, adapter=${req.config?.adapter}`,
    )
    const profile = await getProviderService().createAutoRouter(req)
    pushConfigChanged('provider', 'create', profile.id)
    return { profile }
  })

  typedIpcHandle('provider:auto-router:update', async (req) => {
    log.info(`provider:auto-router:update requested, id=${req.id}`)
    const profile = await getProviderService().updateAutoRouter(req.id, req)
    getCanvasTextOutputCapabilityCache().clearProvider(req.id)
    pushConfigChanged('provider', 'update', profile.id)
    return { profile }
  })

  // 分流器连通性探测：对传入的 dispatcher 配置发最小 complete 请求。
  // 让"配了无权限模型"在配置期就暴露（否则只在会话里表现为静默规则降级）。
  typedIpcHandle('provider:auto-router:test-dispatcher', async (req) => {
    log.info(
      `provider:auto-router:test-dispatcher requested, provider=${req.dispatcher.providerProfileId}, model=${req.dispatcher.modelId}`,
    )
    const db = getDatabase()
    const providerRepo = new ProviderProfileRepository(db)
    const settingsRepo = new SettingsRepository(db)
    const modelService = new ModelService(
      new ModelProfileRepository(db),
      providerRepo,
      (c: string, k: string) => settingsRepo.get(c, k),
    )
    const result = await new AutoRouterService({
      complete: (prompt, opts) => modelService.complete(prompt, opts),
      getProviderRow: (providerId) => providerRepo.get(providerId),
      // 连通性探针不消费决策历史（testDispatcher 专用，恒空）
      getLatestDecision: () => null,
    }).testDispatcher({ dispatcher: req.dispatcher })
    if (!result.ok) {
      log.warn(
        `provider:auto-router:test-dispatcher failed: ${result.error} (latency=${result.latencyMs}ms)`,
      )
    }
    return result
  })

  // 执行器运行时健康查询（管理弹层/悬浮卡展示冻结状态）：数据来自进程内健康注册表，
  // 应用重启后清零，属观察性信息。可选按 routerId 过滤该 router 引用的执行器。
  typedIpcHandle('provider:auto-router:executor-health', async (req) => {
    let executors = autoRouterHealthRegistry.snapshot()
    if (req.routerId != null && req.routerId.length > 0) {
      const routerRow = new ProviderProfileRepository(getDatabase()).get(req.routerId)
      let configJson: unknown = null
      try {
        configJson = routerRow != null ? JSON.parse(routerRow.config_json) : null
      } catch {
        // 宽松解析：config_json 损坏时保持缺省 null（返回全部被追踪条目）。
      }
      const config = parseAutoRouterConfig(configJson)
      if (config != null) {
        const referenced = new Set(
          config.executors
            .filter((entry) => entry.enabled)
            .map((entry) => executorHealthKey(entry.providerProfileId, entry.modelId)),
        )
        executors = executors.filter((item) =>
          referenced.has(executorHealthKey(item.providerId, item.modelId)),
        )
      }
    }
    return { executors }
  })

  typedIpcHandle('provider:update', async (req) => {
    log.info(`provider:update requested, id=${req.id}, enabled=${String(req.enabled)}`)
    const profile = await getProviderService().updateProvider(req)
    getCanvasTextOutputCapabilityCache().clearProvider(req.id)
    pushConfigChanged('provider', 'update', profile.id)
    return { profile }
  })

  typedIpcHandle('provider:delete', async (req) => {
    log.info(`provider:delete requested, id=${req.id}`)
    await getProviderService().deleteProvider(req.id)
    getCanvasTextOutputCapabilityCache().clearProvider(req.id)
    pushConfigChanged('provider', 'delete', req.id)
    await cascadeProviderDeletion(req.id)
    return { deleted: true }
  })

  typedIpcHandle('provider:health-check', async (req) => {
    log.info(`provider:health-check requested, id=${req.id}`)
    try {
      const result = await getProviderService().healthCheck(req.id)
      log.info(
        `provider:health-check completed, id=${req.id}, healthy=${result.healthy}, ` +
          `latencyMs=${result.latencyMs ?? 'n/a'}`,
      )
      if (!result.healthy && result.errorMessage) {
        log.warn(`provider:health-check unhealthy, id=${req.id}, error="${result.errorMessage}"`)
      }
      return result
    } catch (err) {
      log.error(
        `provider:health-check failed, id=${req.id}, error=${err instanceof Error ? err.message : String(err)}`,
      )
      throw err
    }
  })

  typedIpcHandle('provider:quota', async (req) => {
    log.info(`provider:quota requested, id=${req.id}`)
    try {
      const result = await getProviderService().fetchQuota(req.id)
      if (!result.supported) {
        log.info(`provider:quota unsupported, id=${req.id}`)
      } else if (result.errorMessage) {
        log.warn(`provider:quota failed, id=${req.id}, error="${result.errorMessage}"`)
      } else if (result.quota) {
        log.info(
          `provider:quota completed, id=${req.id}, vendor=${result.quota.vendor}, ` +
            `plan=${result.quota.planLevel ?? 'n/a'}, limits=${result.quota.limits.length}`,
        )
      }
      return result
    } catch (err) {
      log.error(
        `provider:quota failed, id=${req.id}, error=${err instanceof Error ? err.message : String(err)}`,
      )
      throw err
    }
  })

  // 渠道音色通道（目录同步 / 复刻 / 删除）已抽到 registerProviderVoiceIpc：
  // 本文件超 3000 行红线，且该模块需要统一的错误透传处理（见其文件头注释）。

  typedIpcHandle('provider:test-connection', async (req) => {
    log.info(
      `provider:test-connection requested, provider=${req.provider}, id=${req.id ?? '(draft)'}, ` +
        `model=${req.defaultModel}`,
    )
    try {
      const result = await getProviderService().testConnection(req)
      log.info(
        `provider:test-connection completed, provider=${req.provider}, id=${req.id ?? '(draft)'}, ` +
          `healthy=${result.healthy}, latencyMs=${result.latencyMs ?? 'n/a'}`,
      )
      if (!result.healthy && result.errorMessage) {
        log.warn(
          `provider:test-connection unhealthy, provider=${req.provider}, ` +
            `id=${req.id ?? '(draft)'}, error="${result.errorMessage}"`,
        )
      }
      return result
    } catch (err) {
      log.error(
        `provider:test-connection failed, provider=${req.provider}, id=${req.id ?? '(draft)'}, ` +
          `error=${err instanceof Error ? err.message : String(err)}`,
      )
      throw err
    }
  })

  typedIpcHandle('provider:fetch-models', async (req) => {
    log.info(`provider:fetch-models requested, provider=${req.provider}, id=${req.id ?? '(draft)'}`)
    try {
      const models = await getProviderService().fetchModels(req)
      log.info(
        `provider:fetch-models completed, provider=${req.provider}, id=${req.id ?? '(draft)'}, ` +
          `count=${models.length}`,
      )
      return { models }
    } catch (err) {
      log.error(
        `provider:fetch-models failed, provider=${req.provider}, id=${req.id ?? '(draft)'}, ` +
          `error=${err instanceof Error ? err.message : String(err)}`,
      )
      throw err
    }
  })

  // ─── Canvas Media Generation Handlers ────────────────────────────────────
  // 见 docs/multimedia-model-platform-adapters-design.md §8。
  // 真实 provider 调用只在主进程内进行，API key 不进入 renderer。

  typedIpcHandle('canvas:media-capabilities:list', async () => {
    const profiles = await getProviderService().listProviders()
    const catalog = getMediaModelCatalogService()
    const providers = profiles
      .map((profile) => {
        const isMediaModel =
          profile.modelType === 'image' ||
          profile.modelType === 'voice' ||
          profile.modelType === 'video'
        const caps = profile.mediaCapabilities ?? []
        const mediaModels = profileMediaModelSummaries(profile, catalog, { enabledOnly: true })
        if (
          (!isMediaModel && caps.length === 0 && mediaModels.length === 0) ||
          !profile.keystoreRef
        )
          return null
        return {
          providerProfileId: profile.id,
          name: profile.name,
          defaultModel: profile.defaultModel,
          mediaProvider: profile.mediaProvider ?? null,
          mediaApiType: profile.mediaApiType ?? null,
          mediaCapabilities: profile.mediaCapabilities ?? [],
          mediaModels,
        }
      })
      .filter((provider): provider is NonNullable<typeof provider> => provider != null)
    return { providers }
  })

  typedIpcHandle('canvas:media-models:list', async (req) => {
    const catalog = getMediaModelCatalogService()
    if (req.catalogOnly === true) {
      const models = catalog
        .list({
          ...(req.providerKind !== undefined ? { providerKind: req.providerKind } : {}),
          ...(req.capability !== undefined ? { capability: req.capability } : {}),
          enabledOnly: req.enabledOnly !== false,
        })
        .map((item) => {
          const manifest = catalog.describe(item.id)
          return manifest
            ? toCanvasMediaModelSummary(manifest, {
                effectiveModelId: item.modelId,
                enabled: item.enabled,
              })
            : null
        })
        .filter((model): model is CanvasMediaModelSummary => model != null)
      return { models }
    }
    const profiles = await getProviderService().listProviders()
    const models: CanvasMediaModelSummary[] = []
    const providerProfiles = req.providerProfileId
      ? profiles.filter((profile) => profile.id === req.providerProfileId)
      : profiles.filter((profile) => !!profile.keystoreRef)
    for (const profile of providerProfiles) {
      models.push(
        ...profileMediaModelSummaries(profile, catalog, {
          ...(req.capability !== undefined ? { capability: req.capability } : {}),
          ...(req.providerKind !== undefined ? { providerKind: req.providerKind } : {}),
          enabledOnly: req.enabledOnly !== false,
        }),
      )
    }
    return { models }
  })

  typedIpcHandle('canvas:media-models:describe', async (req) => {
    const catalog = getMediaModelCatalogService()
    let manifest = catalog.describe(req.manifestId)
    let model: CanvasMediaModelSummary | null = null
    if (req.providerProfileId) {
      const profiles = await getProviderService().listProviders()
      const profile = profiles.find((item) => item.id === req.providerProfileId)
      if (profile) {
        // Provider 引用可能携带完整自定义 Manifest；统一解析可同时覆盖目录与旧合成兜底。
        if (!manifest)
          manifest =
            resolveProfileMediaModels(profile, catalog, { enabledOnly: false }).find(
              (item) => item.manifest.id === req.manifestId,
            )?.manifest ?? null
        model =
          profileMediaModelSummaries(profile, catalog, { enabledOnly: false }).find(
            (item) => item.manifestId === req.manifestId,
          ) ?? null
      }
    }
    if (!manifest) return { manifest: null, model: null }
    return { manifest, model }
  })

  typedIpcHandle('canvas:media:prune-model-params', async (req) => {
    const catalog = getMediaModelCatalogService()
    let manifest = catalog.describe(req.manifestId)
    if (!manifest && req.providerProfileId) {
      const profiles = await getProviderService().listProviders()
      const profile = profiles.find((item) => item.id === req.providerProfileId)
      if (profile) {
        manifest =
          resolveProfileMediaModels(profile, catalog, { enabledOnly: false }).find(
            (item) => item.manifest.id === req.manifestId,
          )?.manifest ?? null
      }
    }
    if (!manifest) {
      return {
        prunedModelParams: req.modelParams,
        droppedParams: [],
        warnings: [],
        validationIssues: [],
        fallbackReason: `manifest ${req.manifestId} 未找到，跳过 contract 裁剪`,
      }
    }
    const capability = manifest.capabilities.find((cap) => cap.id === req.capabilityId)
    if (!capability) {
      return {
        prunedModelParams: req.modelParams,
        droppedParams: [],
        warnings: [],
        validationIssues: [],
        fallbackReason: `capability ${req.capabilityId} 不存在于 manifest ${req.manifestId}`,
      }
    }
    if (req.validateSubmission === true) {
      return validateCanvasMediaTaskParams({ request: req, manifest, capability })
    }
    const result = compileMediaRequest({
      manifest,
      capability,
      modelId: req.modelId ?? manifest.modelId,
      input: {
        ...(req.modelParams !== undefined ? { modelParams: req.modelParams } : {}),
        ...(req.inputFiles !== undefined ? { inputFiles: req.inputFiles } : {}),
      },
      mode: 'canvas',
    })
    // 两个分支都必须回传 canonical 键空间：prune 结果会写回 task.modelParams，
    // 执行期编译器只在 canonical 空间识别字段；若这里返回 provider 原生键名，
    // 不在 CANONICAL_ALIASES_FALLBACK 内的键会被 strict 过滤当未知参数丢掉。
    return {
      prunedModelParams: result.canonicalParams,
      droppedParams: result.droppedParams,
      warnings: result.warnings,
      validationIssues: result.validationIssues,
    }
  })

  typedIpcHandle('canvas:media:prune-model-params-by-inline-manifest', async (req) => {
    const parsed = MediaModelManifestSchema.safeParse(req.manifest)
    if (!parsed.success) {
      return {
        prunedModelParams: req.modelParams,
        droppedParams: [],
        warnings: [],
        validationIssues: [],
        fallbackReason: `manifest 校验失败：${parsed.error.issues.map((i) => i.message).join('; ')}`,
      }
    }
    const manifest = parsed.data
    const capability = manifest.capabilities.find((cap) => cap.id === req.capabilityId)
    if (!capability) {
      return {
        prunedModelParams: req.modelParams,
        droppedParams: [],
        warnings: [],
        validationIssues: [],
        fallbackReason: `capability ${req.capabilityId} 不存在于 inline manifest`,
      }
    }
    const result = compileMediaRequest({
      manifest,
      capability,
      modelId: manifest.modelId,
      input: {
        ...(req.modelParams !== undefined ? { modelParams: req.modelParams } : {}),
        ...(req.inputFiles !== undefined ? { inputFiles: req.inputFiles } : {}),
      },
      mode: 'canvas',
    })
    // 与上方 prune 通道同口径：回传 canonical 键空间，保证写回 modelParams 的键名可被
    // 执行期编译器重新识别（inline manifest 编辑器的 dry-run 预览也依赖这一致性）。
    return {
      prunedModelParams: result.canonicalParams,
      droppedParams: result.droppedParams,
      warnings: result.warnings,
      validationIssues: result.validationIssues,
    }
  })

  typedIpcHandle('canvas:media:preview-template-invocation', async (req) => {
    const invalid = (
      issues: Array<{ path: string; message: string }>,
      warnings: string[] = [],
    ): CanvasMediaPreviewTemplateInvocationResponse => ({
      valid: false,
      issues,
      warnings,
    })
    try {
      const manifest = migrateMediaModelManifestToV2(req.manifest)
      const parsed = MediaModelManifestSchema.safeParse(manifest)
      if (!parsed.success) {
        return invalid(
          parsed.error.issues.map((issue) => ({
            path: issue.path.join('.') || 'manifest',
            message: issue.message,
          })),
        )
      }
      const semanticIssues = validateMediaModelManifestSemantics(parsed.data)
      if (semanticIssues.length > 0) {
        return invalid(
          semanticIssues.map((issue) => ({
            path: issue.path?.join('.') || issue.code,
            message: issue.message,
          })),
        )
      }
      const capability = parsed.data.capabilities.find((item) => item.id === req.capabilityId)
      if (!capability) {
        return invalid([{ path: 'capabilityId', message: `capability ${req.capabilityId} 不存在` }])
      }
      const modelId = req.modelId?.trim() || parsed.data.modelId
      const compiled = compileMediaRequest({
        manifest: parsed.data,
        capability,
        modelId,
        input: {
          ...(req.prompt !== undefined ? { prompt: req.prompt } : {}),
          modelParams: req.modelParams,
        },
        mode: 'canvas',
      })
      const variables = buildVariables(
        {
          operation: 'text_to_image',
          capability: req.capabilityId as MediaCapabilityId,
          ...(req.prompt !== undefined ? { prompt: req.prompt } : {}),
          modelParams: req.modelParams,
          outputDir: '',
        },
        capability,
        modelId,
        compiled.providerParams,
        compiled.canonicalParams,
      )
      const request =
        parsed.data.invocation.request ??
        legacyInvocationRequest({
          endpoint: parsed.data.invocation.endpoint,
          method: parsed.data.invocation.method,
          headers: parsed.data.invocation.headers,
          requestTemplate: parsed.data.invocation.requestTemplate,
          contentType: parsed.data.invocation.contentType,
        })
      const compiledInvocation = await compileInvocationRequest(request, {
        apiEndpoint: req.apiEndpoint ?? '',
        apiKey: '[REDACTED]',
        variables,
        inputFiles: [],
        defaultAuth:
          request.auth?.kind === 'inherit'
            ? { kind: 'bearer', credentialRef: 'apiKey' }
            : request.auth,
      })
      const body =
        compiledInvocation.body === undefined
          ? undefined
          : typeof compiledInvocation.body === 'string'
            ? compiledInvocation.body
            : `[binary body bytes=${compiledInvocation.body.byteLength}]`
      const headers = Object.fromEntries(
        Object.entries(compiledInvocation.headers).map(([key, value]) => [
          key,
          /authorization|api[-_]?key|cookie|signature/i.test(key) ? '[REDACTED]' : value,
        ]),
      )
      const warnings = [
        ...compiled.warnings.map((warning) => warning.message),
        ...compiled.droppedParams.map((item) => `${item.name}: ${item.reason}`),
      ]
      const issues = compiled.validationIssues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      }))
      const valid = compiled.validationIssues.every((issue) => issue.severity !== 'error')
      log.info(
        `[MEDIA_TEMPLATE_PREVIEW] manifest=${parsed.data.id} capability=${req.capabilityId} ` +
          `method=${compiledInvocation.method} url=${compiledInvocation.url} valid=${valid}`,
      )
      return {
        valid,
        request: {
          method: compiledInvocation.method,
          url: compiledInvocation.url,
          headers,
          ...(body !== undefined ? { body } : {}),
        },
        ...(parsed.data.invocation.response.kind === 'task_poll' &&
        parsed.data.invocation.response.poll
          ? { poll: parsed.data.invocation.response.poll }
          : {}),
        warnings,
        issues,
      }
    } catch (error) {
      log.warn(
        `[MEDIA_TEMPLATE_PREVIEW] failed manifest=${req.manifest.id} ` +
          `error=${error instanceof Error ? error.message : String(error)}`,
      )
      return invalid([
        { path: 'invocation', message: error instanceof Error ? error.message : String(error) },
      ])
    }
  })

  typedIpcHandle('canvas:task:create-media', async (req) => {
    const taskLog = createCanvasTaskLifecycleLog({
      kind: 'media',
      projectId: req.projectId,
      clientTaskId: req.clientTaskId,
      operation: req.operation,
      providerProfileId: req.providerProfileId,
      modelId: req.modelId,
      background: req.waitForCompletion === false,
      inputCount: req.inputFiles?.length ?? 0,
    })
    taskLog.started()
    // 新版画布会显式锁定用户在模型能力矩阵中选择的 capability；
    // 旧任务缺省时仍由 router 按 operation 推导，保持快照兼容。
    try {
      const taskRuntime = getMediaTaskRuntimeService()
      const resolvedProviders = await resolveCanvasMediaProviders()
      const requestedMediaModelId = req.modelId?.trim() || null
      const requestedMediaProvider = req.providerProfileId
        ? resolvedProviders.find((provider) => provider.id === req.providerProfileId)
        : null
      const mediaModelOwner = requestedMediaModelId
        ? resolvedProviders.find(
            (provider) =>
              provider.modelIds?.includes(requestedMediaModelId) === true ||
              provider.mediaModelManifests?.some(
                (manifest) => manifest.modelId === requestedMediaModelId,
              ) === true,
          )
        : null
      const requestedMediaProviderSupportsModel =
        requestedMediaModelId == null ||
        (req.providerProfileId == null
          ? true
          : requestedMediaProvider != null &&
            (requestedMediaProvider.modelIds?.includes(requestedMediaModelId) === true ||
              requestedMediaProvider.mediaModelManifests?.some(
                (manifest) => manifest.modelId === requestedMediaModelId,
              ) === true))
      const effectiveMediaProviderId =
        mediaModelOwner != null && !requestedMediaProviderSupportsModel
          ? mediaModelOwner.id
          : (req.providerProfileId ?? mediaModelOwner?.id ?? null)
      const providers = req.modelId
        ? resolvedProviders.map((provider) => {
            const shouldOverride =
              effectiveMediaProviderId != null
                ? provider.id === effectiveMediaProviderId
                : provider.modelIds?.includes(req.modelId ?? '') === true
            return shouldOverride ? { ...provider, defaultModel: req.modelId as string } : provider
          })
        : resolvedProviders
      const outputDir =
        req.outputDir && req.outputDir.trim().length > 0
          ? req.outputDir
          : getDefaultCanvasMediaDir()
      const runtimeRequest = buildCanvasRuntimeRequest(req)
      const input = {
        operation: req.operation,
        ...(req.capabilityId != null ? { capability: req.capabilityId } : {}),
        ...(runtimeRequest.prompt || req.prompt != null
          ? {
              prompt: buildCanvasMediaProviderPrompt({
                userPrompt: runtimeRequest.prompt,
                ...(req.systemPrompt ? { systemPrompt: req.systemPrompt } : {}),
              }),
            }
          : {}),
        ...(req.negativePrompt != null ? { negativePrompt: req.negativePrompt } : {}),
        ...(req.inputFiles != null
          ? {
              inputFiles: mapCanvasMediaTaskInputFiles(req.inputFiles).map((file) => {
                const safeFilePath = decodeSafeFileUrl(file.url)
                const localPath = file.path?.trim() || safeFilePath
                if (!localPath) return file
                if (!isSafeFilePathAllowed(localPath)) {
                  throw new Error('画布媒体输入文件不在允许读取的项目或应用目录内')
                }
                if (!safeFilePath) return { ...file, path: localPath }
                const mapped = { ...file, path: localPath }
                delete mapped.url
                return mapped
              }),
            }
          : {}),
        ...(req.modelParams != null ? { modelParams: req.modelParams } : {}),
        outputDir,
      }
      const options = {
        providers,
        fallbackUploader: sparkMediaUploader,
        ...(effectiveMediaProviderId != null
          ? { providerProfileId: effectiveMediaProviderId }
          : {}),
        ...(req.manifestId != null ? { manifestId: req.manifestId } : {}),
        ...(req.modelId != null ? { modelId: req.modelId } : {}),
        ...(req.capabilityId != null ? { capability: req.capabilityId } : {}),
        ...(req.projectId !== undefined ? { projectId: req.projectId } : {}),
        ...(req.clientTaskId !== undefined ? { clientTaskId: req.clientTaskId } : {}),
        // Canvas performs structural checks and advisory manifest validation in
        // the renderer. Do not run a second, stricter manifest pass after the
        // final prompt has been expanded with system/context text.
        skipValidation: true,
      }
      if (req.waitForCompletion === false) {
        const task = taskRuntime.submitBackground(input, options, (record) => {
          if (record.status === 'running' && record.submitResponse == null) return
          void canvasResponseFromMediaTaskRecord(record).then((response) => {
            if (record.status === 'running' && record.requestId) {
              taskLog.submitted({
                runtimeTaskId: record.id,
                providerRequestId: record.requestId,
                response: record.submitResponse,
              })
            } else {
              taskLog.settled({
                status: record.status,
                runtimeTaskId: record.id,
                providerRequestId: record.requestId,
                provider: record.providerKind,
                model: record.modelId,
                assetCount: record.assets.length,
                error: response.error,
              })
            }
            pushStreamEvent('stream:canvas:media-task', {
              ...(req.projectId !== undefined ? { projectId: req.projectId } : {}),
              ...(req.clientTaskId !== undefined ? { clientTaskId: req.clientTaskId } : {}),
              runtimeTaskId: record.id,
              status: record.status === 'succeeded' ? 'succeeded' : record.status,
              response,
            })
          })
        })
        return canvasResponseFromMediaTaskRecord(task)
      }
      const task = await taskRuntime.submit(input, options)
      taskLog.settled({
        status: task.status,
        runtimeTaskId: task.id,
        providerRequestId: task.requestId,
        provider: task.providerKind,
        model: task.modelId,
        assetCount: task.assets.length,
        error: task.error,
      })
      return canvasResponseFromMediaTaskRecord(task)
    } catch (err) {
      const code = (err as MediaProviderError)?.code ?? 'provider_http_error'
      const message = err instanceof Error ? err.message : String(err)
      taskLog.failed({ code, message })
      const response: CanvasMediaTaskCreateResponse = {
        status: 'failed',
        providerProfileId: '',
        provider: '',
        model: '',
        mode: 'sync',
        assets: [],
        error: { code, message },
      }
      return response
    }
  })

  typedIpcHandle('canvas:task:generate-text', async (req) => {
    const taskLog = createCanvasTaskLifecycleLog({
      kind: 'text',
      projectId: req.projectId,
      clientTaskId: req.clientTaskId,
      operation: req.operation,
      providerProfileId: req.providerProfileId,
      modelId: req.modelId,
      background: req.waitForCompletion === false,
      inputCount: req.inputFiles?.length ?? 0,
    })
    taskLog.started()
    const fail = (
      code: string,
      message: string,
      extra: Partial<Omit<CanvasTextTaskCreateResponse, 'status' | 'text' | 'error'>> = {},
    ): CanvasTextTaskCreateResponse => ({
      status: 'failed',
      providerProfileId: extra.providerProfileId ?? '',
      provider: extra.provider ?? '',
      model: extra.model ?? '',
      text: '',
      ...(extra.rawResponse !== undefined ? { rawResponse: extra.rawResponse } : {}),
      ...(extra.requestCall !== undefined ? { requestCall: extra.requestCall } : {}),
      error: { code, message },
    })

    /**
     * 内置 CLI Provider，以及配置为 Codex adapter 的画布 Agent，统一复用 SessionService。
     * 这样自定义 OpenAI-compatible Provider 也会进入 Codex SDK，而不是退化成一次性 HTTP completion。
     * 临时 session 在取回最终 assistant_message 后立即清理，不会堆积到会话侧栏。
     */
    const runWithCanvasAgentRuntime = async (
      profile: Awaited<ReturnType<ProviderService['listProviders']>>[number],
      agent: {
        prompt?: string | null
        providerProfileId?: string | null
        reasoningEffort?: string | null
      } | null,
      runtimeRequest: ReturnType<typeof buildCanvasRuntimeRequest>,
      adapter: SessionAgentAdapter,
      model: string,
      tokenBudget: ReturnType<typeof resolveCanvasTextTokenBudget>,
      requestTimeoutMs: number,
    ): Promise<CanvasTextTaskCreateResponse> => {
      const permissionMode: SessionPermissionMode =
        adapter === 'codex'
          ? 'codex-full-access'
          : adapter === 'spark'
            ? 'spark-bypass'
            : 'claude-bypass'
      const selectedSkillIds = Array.isArray(req.skillIds)
        ? req.skillIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
        : []
      const responseFormat =
        typeof req.modelParams?.responseFormat === 'string'
          ? req.modelParams.responseFormat
          : typeof req.modelParams?.response_format === 'string'
            ? req.modelParams.response_format
            : ''
      const jsonConstraint =
        responseFormat.toLowerCase() === 'json'
          ? '\n\n输出格式硬约束：这是纯文本结构化转换，不要调用工具、不要读写文件；只返回合法 JSON，不要 Markdown，不要代码块，不要额外解释。'
          : ''
      const outputBudgetInstruction = buildCanvasTextOutputBudgetInstruction(
        req.taskPipelineRole,
        tokenBudget.maxTokens,
      )
      const agentPrompt =
        agent && typeof agent.prompt === 'string' && agent.prompt.trim().length > 0
          ? agent.prompt.trim()
          : '你是影视创作助手。严格遵循用户指令，直接输出结果，不要解释过程。'
      const system = buildCanvasSystemPrompt({
        capabilityPrompt: [runtimeRequest.system, jsonConstraint, outputBudgetInstruction]
          .filter(Boolean)
          .join('\n\n'),
        agentPrompt,
        ...(req.negativePrompt ? { negativePrompt: req.negativePrompt } : {}),
      })
      const message = [system ? `[画布任务约束]\n${system}` : '', runtimeRequest.prompt]
        .filter((part) => part.trim().length > 0)
        .join('\n\n')
      if (!message) throw new Error('画布文本任务提示词为空')

      // 人设已经拼进本轮消息。当 Agent 仍绑定其他 Provider 时省略
      // agentId，避免一次性画布会话携带与本轮显式 CLI 选择冲突的旧配置。
      const sessionAgentId =
        req.agentId && (agent?.providerProfileId == null || agent.providerProfileId === profile.id)
          ? req.agentId
          : undefined
      const attachments = (req.inputFiles ?? []).flatMap((file) => {
        if (file.type !== 'image') return []
        const filePath = file.path?.trim() || decodeSafeFileUrl(file.url)
        return filePath ? [{ type: 'image' as const, path: filePath }] : []
      })
      const effectiveReasoningEffort = req.reasoningEffort
        ? req.reasoningEffort
        : agent?.reasoningEffort != null && isProtocolReasoning(agent.reasoningEffort)
          ? agent.reasoningEffort
          : undefined
      const createSessionInvocation = {
        title: `[画布文本] ${req.operation}`,
        providerProfileId: profile.id,
        ...(sessionAgentId ? { agentId: sessionAgentId } : {}),
        modelId: model,
        agentAdapter: adapter,
        permissionMode,
        chatMode: 'agent' as const,
      }
      const sendTurnInvocation = {
        message,
        providerProfileId: profile.id,
        modelId: model,
        skillIds: selectedSkillIds,
        ...(sessionAgentId ? { agentId: sessionAgentId } : {}),
        agentAdapter: adapter,
        permissionMode,
        ...(effectiveReasoningEffort ? { reasoningEffort: effectiveReasoningEffort } : {}),
        ...(attachments.length > 0 ? { attachments } : {}),
      }
      let requestCall = buildCanvasSessionRuntimeRequestCall({
        profile,
        adapter,
        model,
        invocation: {
          captureStatus: 'session-dispatch',
          createSession: createSessionInvocation,
          sendTurn: sendTurnInvocation,
        },
      })
      let sessionId: string | undefined
      let terminal = false
      try {
        await ensureNoProjectDirectoryExists()
        const noProjectWorkspaceId = getNoProjectWorkspaceId()
        const createSessionRequest = {
          ...createSessionInvocation,
          ...(noProjectWorkspaceId ? { workspaceId: noProjectWorkspaceId } : {}),
        }
        const created = await getSessionService().createSession(createSessionRequest)
        sessionId = created.sessionId
        const sendTurnRequest = {
          sessionId,
          ...sendTurnInvocation,
          invocationObserver: (snapshot: SDKInvocationSnapshot) => {
            requestCall = buildCanvasSessionRuntimeRequestCall({
              profile,
              adapter,
              model,
              invocation: {
                captureStatus: 'executor-final',
                transport: snapshot.transport,
                sdkOrCliRequest: snapshot.request,
              },
            })
          },
        }
        requestCall = buildCanvasSessionRuntimeRequestCall({
          profile,
          adapter,
          model,
          invocation: {
            captureStatus: 'session-dispatch',
            createSession: createSessionRequest,
            sendTurn: { sessionId, ...sendTurnInvocation },
            timeoutMs: requestTimeoutMs,
          },
        })
        const turn = await getSessionService().sendTurn(sendTurnRequest)
        // SessionService.sendTurn 只负责启动 executor，真正的 SDK/CLI 运行在后台
        // promise 中；不能立刻读 history，否则 Codex 尚未写入 assistant_message。
        // 轮询临时 session 的完整事件，直到本轮出现终态事件。
        const deadline = Date.now() + requestTimeoutMs
        let finalText: string | undefined
        while (Date.now() < deadline) {
          const history = await getSessionService().getHistory({ sessionId, full: true })
          const events = history.events.filter((event) => event.turnId === turn.turnId)
          const result = resolveCanvasAgentTurnResult(events)
          if (result.terminal) terminal = true
          if (result.error) throw new Error(result.error)
          if (result.text) finalText = result.text
          if (terminal) break
          await new Promise((resolve) => setTimeout(resolve, 100))
        }
        if (!terminal) throw new CanvasTextTimeoutError(requestTimeoutMs)
        if (finalText == null) throw new Error('本地 Agent 未返回文本结果')
        return {
          status: 'succeeded',
          providerProfileId: profile.id,
          provider: profile.provider,
          model,
          text: finalText,
          requestCall,
          rawResponse: {
            providerProfileId: profile.id,
            provider: profile.provider,
            providerName: profile.name,
            model,
            executionPath: 'session-runtime',
            adapter,
            desiredMaxTokens: tokenBudget.desiredMaxTokens,
            maxTokens: tokenBudget.maxTokens,
            maxTokensSource: tokenBudget.source,
            remainingContextTokens: tokenBudget.remainingContextTokens,
            contextSafetyTokens: tokenBudget.contextSafetyTokens,
            requestTimeoutMs,
            agentId: req.agentId ?? null,
            skillIds: selectedSkillIds,
            relationManifest: runtimeRequest.relationManifest,
            modelCallUrl: requestCall.url,
          },
        }
      } catch (error) {
        throw new CanvasSessionRuntimeInvocationError(error, requestCall)
      } finally {
        if (sessionId != null) {
          const sessionService = getSessionService()
          if (!terminal) await sessionService.cancelTurn(sessionId).catch(() => undefined)
          await sessionService.deleteSession(sessionId).catch(() => undefined)
        }
      }
    }

    const runTextGeneration = async (): Promise<CanvasTextTaskCreateResponse> => {
      const profiles = await getProviderService().listProviders()
      const requiresVision = req.operation === 'image_prompt_reverse'
      // 候选文本 provider：有密钥(keystoreRef + secret)，且非纯媒体(image/voice/video)
      const isTextProvider = (p: (typeof profiles)[number]) =>
        requiresVision
          ? p.modelType === 'multimodal'
          : p.modelType === undefined || p.modelType === 'text' || p.modelType === 'multimodal'
      // 专属 agent：命中时用其人设 prompt 作 system，并在未显式指定 provider/model 时沿用 agent 绑定值
      const agent = req.agentId ? getAgentRepository().get(req.agentId) : null
      const agentPersona =
        agent && typeof agent.prompt === 'string' && agent.prompt.trim().length > 0
          ? agent.prompt.trim()
          : ''
      const requestedModelId = req.modelId?.trim() || null
      const modelOwner = requestedModelId
        ? profiles.find(
            (profile) =>
              isTextProvider(profile) &&
              (profile.defaultModel === requestedModelId ||
                profile.modelIds.includes(requestedModelId)),
          )
        : null
      const requestedProvider = req.providerProfileId
        ? profiles.find((profile) => profile.id === req.providerProfileId)
        : null
      const requestedProviderSupportsModel =
        requestedModelId == null ||
        (req.providerProfileId == null
          ? true
          : requestedProvider != null &&
            (requestedProvider.defaultModel === requestedModelId ||
              requestedProvider.modelIds.includes(requestedModelId)))
      // 模型选择是画布提交时的最终意图。旧节点可能残留了另一个 Provider ID；
      // 当显式 modelId 与该 Provider 不匹配时，改用真正拥有该模型的 Provider，
      // 防止运行阶段把 Qwen 等模型回退成 Provider 的 defaultModel（如 glm-5.2）。
      const preferredProviderId =
        modelOwner != null && !requestedProviderSupportsModel
          ? modelOwner.id
          : (req.providerProfileId ??
            modelOwner?.id ??
            (agent?.providerProfileId ? agent.providerProfileId : null))
      const ordered = preferredProviderId
        ? profiles.filter((p) => p.id === preferredProviderId)
        : [...profiles].sort((a, b) => Number(b.isDefault) - Number(a.isDefault))
      // 输入图片只有本地 path + safe-file:// 展示 URL；HTTP 直连上游 vision 需要
      // http(s) URL 或 base64 dataUrl，这里统一解析，本地文件读成 base64。
      const runtimeRequest = {
        ...buildCanvasRuntimeRequest(req),
        images: await resolveCanvasRuntimeImages(
          req.inputFiles != null ? { inputFiles: req.inputFiles } : {},
        ),
      }
      const candidate = ordered.find((profile) => isTextProvider(profile))
      const requestedMaxTokens =
        typeof req.modelParams?.maxTokens === 'number'
          ? req.modelParams.maxTokens
          : typeof req.modelParams?.max_tokens === 'number'
            ? req.modelParams.max_tokens
            : undefined
      const requestTimeoutMs = resolveCanvasTextRequestTimeoutMs()
      const executionAdapter =
        candidate != null ? resolveCanvasTextExecutionAdapter(candidate, agent) : null
      if (candidate != null && executionAdapter != null) {
        const model = resolveCanvasTextModel(req.modelId, agent?.modelId, candidate.defaultModel)
        const providerContextWindow = resolveModelContextWindowForProvider(
          model,
          candidate.supportsMillionContext,
          candidate.contextWindow,
          candidate.modelContextWindows,
        )
        const tokenBudget = resolveCanvasTextTokenBudget({
          operation: req.operation,
          modelId: model,
          requestedMaxTokens,
          providerMaxTokens: candidate.maxTokens,
          providerContextWindow,
          providerSupportsMillionContext: candidate.supportsMillionContext,
          taskPipelineRole: req.taskPipelineRole,
          prompt: runtimeRequest.prompt,
          systemPrompt: [
            agent?.prompt,
            runtimeRequest.system,
            ...(req.skillIds ?? []).map((skillId) =>
              getSkillService().buildSkillSystemPrompt(skillId),
            ),
            req.negativePrompt,
          ]
            .filter((part): part is string => typeof part === 'string' && part.trim().length > 0)
            .join('\n\n'),
        })
        canvasTaskLogger.info(
          `canvas:task:generate-text budget, projectId=${req.projectId ?? '(n/a)'} clientTaskId=${req.clientTaskId ?? '(n/a)'} model=${model} desired=${tokenBudget.desiredMaxTokens ?? '(n/a)'} maxTokens=${tokenBudget.maxTokens ?? '(provider-default)'} source=${tokenBudget.source ?? 'unset'} contextWindow=${tokenBudget.contextWindow ?? '(n/a)'} contextRemaining=${tokenBudget.remainingContextTokens ?? '(n/a)'} safety=${tokenBudget.contextSafetyTokens ?? '(n/a)'} providerMax=${tokenBudget.providerMaxTokens ?? '(n/a)'} promptEstimate=${tokenBudget.promptTokensEstimate ?? '(n/a)'} timeoutMs=${requestTimeoutMs} executionPath=session-runtime adapter=${executionAdapter}`,
        )
        const sessionTextStartedAt = taskLog.textCallRequest({
          model,
          apiKind: executionAdapter,
          executionPath: 'session-runtime',
          adapter: executionAdapter,
          systemPromptChars: runtimeRequest.system.length,
          userPromptChars: runtimeRequest.prompt.length,
          ...(tokenBudget.maxTokens != null ? { maxTokens: tokenBudget.maxTokens } : {}),
          ...(tokenBudget.source != null ? { maxTokensSource: tokenBudget.source } : {}),
          attachmentCount: runtimeRequest.images.length,
        })
        try {
          const response = await runWithCanvasAgentRuntime(
            candidate,
            agent,
            runtimeRequest,
            executionAdapter,
            model,
            tokenBudget,
            requestTimeoutMs,
          )
          taskLog.textCallResponse(
            {
              textChars: response.text.length,
            },
            sessionTextStartedAt,
          )
          return response
        } catch (err) {
          const runtimeError = err instanceof CanvasSessionRuntimeInvocationError ? err.cause : err
          const message =
            runtimeError instanceof Error ? runtimeError.message : String(runtimeError)
          return fail(
            runtimeError instanceof CanvasTextTimeoutError
              ? runtimeError.code
              : 'text_generation_failed',
            message,
            {
              providerProfileId: candidate.id,
              provider: candidate.provider,
              model,
              ...(err instanceof CanvasSessionRuntimeInvocationError
                ? { requestCall: err.requestCall }
                : {}),
              rawResponse: {
                providerProfileId: candidate.id,
                provider: candidate.provider,
                providerName: candidate.name,
                model,
                executionPath: 'session-runtime',
                adapter: executionAdapter,
                desiredMaxTokens: tokenBudget.desiredMaxTokens,
                maxTokens: tokenBudget.maxTokens,
                maxTokensSource: tokenBudget.source,
                remainingContextTokens: tokenBudget.remainingContextTokens,
                contextSafetyTokens: tokenBudget.contextSafetyTokens,
                requestTimeoutMs,
                ...(err instanceof CanvasSessionRuntimeInvocationError
                  ? { modelCallUrl: err.requestCall.url }
                  : {}),
              },
            },
          )
        }
      }
      let chosen: { profile: (typeof profiles)[number]; apiKey: string } | null = null
      for (const profile of ordered) {
        if (!isTextProvider(profile)) continue
        if (!profile.keystoreRef) continue
        try {
          const apiKey = await resolveProviderApiKeyForProfile(profile)
          if (apiKey && apiKey.trim().length > 0) {
            chosen = { profile, apiKey }
            break
          }
        } catch {
          // 跳过解析失败的 provider
        }
      }
      if (!chosen) {
        return fail(
          'provider_not_configured',
          requiresVision
            ? '图片反推需要已配置 API Key 的视觉理解（多模态）模型 Provider'
            : '未找到可用的文本模型 Provider（需要已配置 API Key 的文本/通用模型）',
        )
      }
      const model = resolveCanvasTextModel(req.modelId, agent?.modelId, chosen.profile.defaultModel)
      // system 提示词：选了专属 agent 用其人设，否则用通用影视创作助手；反向提示词作为硬约束追加。
      const baseSystem =
        agentPersona || '你是影视创作助手。严格遵循用户指令，直接输出结果，不要解释过程。'
      const selectedSkillIds = Array.isArray(req.skillIds)
        ? req.skillIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
        : []
      const skillPrompts = selectedSkillIds
        .map((skillId) => getSkillService().buildSkillSystemPrompt(skillId))
        .filter(
          (prompt): prompt is string => typeof prompt === 'string' && prompt.trim().length > 0,
        )
      const responseFormat =
        typeof req.modelParams?.responseFormat === 'string'
          ? req.modelParams.responseFormat
          : typeof req.modelParams?.response_format === 'string'
            ? req.modelParams.response_format
            : ''
      const jsonConstraint =
        responseFormat.toLowerCase() === 'json'
          ? '\n\n输出格式硬约束：只返回合法 JSON，不要 Markdown，不要代码块，不要额外解释。'
          : ''
      const temperature =
        typeof req.modelParams?.temperature === 'number' ? req.modelParams.temperature : undefined
      const apiKind = chosen.profile.codexApiKind === 'responses' ? 'responses' : 'chat'
      const capabilityKey: CanvasTextOutputCapabilityKey = {
        providerProfileId: chosen.profile.id,
        ...(chosen.profile.apiEndpoint ? { endpoint: chosen.profile.apiEndpoint } : {}),
        model,
        apiKind,
      }
      const outputCapabilityCache = getCanvasTextOutputCapabilityCache()
      const learnedMaxTokens = outputCapabilityCache.get(capabilityKey)
      const providerContextWindow = resolveModelContextWindowForProvider(
        model,
        chosen.profile.supportsMillionContext,
        chosen.profile.contextWindow,
        chosen.profile.modelContextWindows,
      )
      const tokenBudget = resolveCanvasTextTokenBudget({
        operation: req.operation,
        modelId: model,
        requestedMaxTokens,
        providerMaxTokens: chosen.profile.maxTokens,
        learnedMaxTokens,
        providerContextWindow,
        providerSupportsMillionContext: chosen.profile.supportsMillionContext,
        taskPipelineRole: req.taskPipelineRole,
        prompt: runtimeRequest.prompt,
        systemPrompt: [baseSystem, runtimeRequest.system, ...skillPrompts]
          .filter(Boolean)
          .join('\n\n'),
      })
      const maxTokens = tokenBudget.maxTokens
      const outputBudgetInstruction = buildCanvasTextOutputBudgetInstruction(
        req.taskPipelineRole,
        maxTokens,
      )
      const system = buildCanvasSystemPrompt({
        capabilityPrompt: [req.systemPrompt, jsonConstraint, outputBudgetInstruction]
          .filter(Boolean)
          .join('\n\n'),
        agentPrompt: baseSystem,
        skillPrompts,
        ...(req.negativePrompt ? { negativePrompt: req.negativePrompt } : {}),
      })
      canvasTaskLogger.info(
        `canvas:task:generate-text budget, projectId=${req.projectId ?? '(n/a)'} clientTaskId=${req.clientTaskId ?? '(n/a)'} model=${model} desired=${tokenBudget.desiredMaxTokens} maxTokens=${maxTokens} source=${tokenBudget.source} contextWindow=${tokenBudget.contextWindow} contextRemaining=${tokenBudget.remainingContextTokens} safety=${tokenBudget.contextSafetyTokens} learnedMax=${learnedMaxTokens ?? '(n/a)'} providerMax=${tokenBudget.providerMaxTokens ?? '(n/a)'} promptEstimate=${tokenBudget.promptTokensEstimate} timeoutMs=${requestTimeoutMs} executionPath=http`,
      )
      const rawReasoningEffort =
        typeof req.reasoningEffort === 'string'
          ? req.reasoningEffort
          : typeof req.modelParams?.reasoningEffort === 'string'
            ? req.modelParams.reasoningEffort
            : typeof req.modelParams?.reasoning_effort === 'string'
              ? req.modelParams.reasoning_effort
              : undefined
      const reasoningEffort =
        rawReasoningEffort != null && isProtocolReasoning(rawReasoningEffort)
          ? rawReasoningEffort
          : agent?.reasoningEffort != null && isProtocolReasoning(agent.reasoningEffort)
            ? agent.reasoningEffort
            : undefined
      const disableThinking =
        req.taskPipelineRole === 'shot' || responseFormat.toLowerCase() === 'json'
      let result: Awaited<ReturnType<typeof generateCanvasText>>
      let learnedOutputCap = learnedMaxTokens
      let retryDiagnostics: CanvasTextOutputLimitRetryDiagnostics = {
        retryCount: 0,
        attempts: [maxTokens],
      }
      const textRequestStartedAt = taskLog.textCallRequest({
        model,
        apiKind,
        executionPath: 'http',
        systemPromptChars: system.length,
        userPromptChars: runtimeRequest.prompt.length,
        ...(tokenBudget.maxTokens != null ? { maxTokens: tokenBudget.maxTokens } : {}),
        ...(tokenBudget.source != null ? { maxTokensSource: tokenBudget.source } : {}),
        ...(temperature != null ? { temperature } : {}),
        ...(reasoningEffort ? { reasoningEffort } : {}),
        ...(responseFormat ? { responseFormat } : {}),
        attachmentCount: runtimeRequest.images.length,
      })
      try {
        const adaptiveResult = await generateCanvasTextWithAdaptiveOutput({
          initialMaxTokens: maxTokens,
          generate: (attemptMaxTokens) =>
            generateCanvasText({
              providerType: chosen.profile.provider,
              apiKind,
              apiKey: chosen.apiKey,
              ...(chosen.profile.apiEndpoint ? { apiEndpoint: chosen.profile.apiEndpoint } : {}),
              ...(chosen.profile.apiEndpointFullUrl === true ? { apiEndpointFullUrl: true } : {}),
              model,
              system,
              prompt: runtimeRequest.prompt,
              ...(runtimeRequest.images.length > 0 ? { images: runtimeRequest.images } : {}),
              ...(temperature != null ? { temperature } : {}),
              maxTokens: attemptMaxTokens,
              ...(reasoningEffort != null ? { reasoningEffort } : {}),
              ...(disableThinking ? { disableThinking: true } : {}),
              ...(responseFormat.toLowerCase() === 'json'
                ? { responseFormat: 'json' as const }
                : {}),
              timeoutMs: requestTimeoutMs,
            }),
          onLearnedSafeMaxTokens: (value, source) => {
            outputCapabilityCache.record(capabilityKey, value, source)
            learnedOutputCap = learnedOutputCap == null ? value : Math.min(learnedOutputCap, value)
          },
        })
        result = adaptiveResult.value
        retryDiagnostics = adaptiveResult.retryDiagnostics
        taskLog.textCallResponse(
          {
            textChars: result.text.length,
            ...(result.finishReason ? { finishReason: result.finishReason } : {}),
            ...(result.usage ? { usage: result.usage } : {}),
            ...(result.reasoningContentChars != null
              ? { reasoningContentChars: result.reasoningContentChars }
              : {}),
          },
          textRequestStartedAt,
        )
      } catch (err) {
        const adaptiveError = err instanceof CanvasTextAdaptiveGenerationError ? err : null
        const providerError = adaptiveError?.cause ?? err
        if (adaptiveError != null) retryDiagnostics = adaptiveError.retryDiagnostics
        const message =
          providerError instanceof Error ? providerError.message : String(providerError)
        const requestCall =
          providerError instanceof CanvasTextProviderError ||
          providerError instanceof CanvasTextTimeoutError
            ? providerError.requestCall
            : undefined
        const rawResponse = buildCanvasTextRawResponse({
          providerProfileId: chosen.profile.id,
          provider: chosen.profile.provider,
          providerName: chosen.profile.name,
          model,
          apiKind,
          agentId: agent?.id ?? null,
          agentName: agent?.name ?? null,
          skillIds: selectedSkillIds,
          relationManifest: runtimeRequest.relationManifest,
          taskPipelineRole: req.taskPipelineRole,
          desiredMaxTokens: tokenBudget.desiredMaxTokens,
          effectiveMaxTokens:
            retryDiagnostics.attempts[retryDiagnostics.attempts.length - 1] ??
            tokenBudget.maxTokens,
          maxTokensSource: tokenBudget.source,
          promptTokensEstimate: tokenBudget.promptTokensEstimate,
          providerMaxTokens: tokenBudget.providerMaxTokens,
          learnedMaxTokens: tokenBudget.learnedMaxTokens,
          providerContextWindow: tokenBudget.providerContextWindow,
          contextWindow: tokenBudget.contextWindow,
          remainingContextTokens: tokenBudget.remainingContextTokens,
          contextSafetyTokens: tokenBudget.contextSafetyTokens,
          learnedOutputCap,
          outputLimitRetryCount: retryDiagnostics.retryCount,
          outputLimitAttempts: retryDiagnostics.attempts,
          outputLimitEvidence: retryDiagnostics.evidence,
          requestTimeoutMs,
          ...(providerError instanceof CanvasTextProviderError
            ? {
                statusCode: providerError.statusCode,
                errorBody: providerError.responseBody,
              }
            : {}),
        })
        return fail(
          providerError instanceof CanvasTextProviderError ||
            providerError instanceof CanvasTextTimeoutError
            ? providerError.code
            : 'text_generation_failed',
          message,
          {
            providerProfileId: chosen.profile.id,
            provider: chosen.profile.provider,
            model,
            ...(requestCall !== undefined ? { requestCall } : {}),
            rawResponse,
          },
        )
      }
      return {
        status: 'succeeded' as const,
        providerProfileId: chosen.profile.id,
        provider: chosen.profile.provider,
        model,
        text: result.text,
        ...(result.requestCall !== undefined ? { requestCall: result.requestCall } : {}),
        rawResponse: buildCanvasTextRawResponse({
          providerProfileId: chosen.profile.id,
          provider: chosen.profile.provider,
          providerName: chosen.profile.name,
          model,
          apiKind,
          agentId: agent?.id ?? null,
          agentName: agent?.name ?? null,
          skillIds: selectedSkillIds,
          relationManifest: runtimeRequest.relationManifest,
          taskPipelineRole: req.taskPipelineRole,
          outputText: result.text,
          desiredMaxTokens: tokenBudget.desiredMaxTokens,
          effectiveMaxTokens:
            retryDiagnostics.attempts[retryDiagnostics.attempts.length - 1] ??
            tokenBudget.maxTokens,
          maxTokensSource: tokenBudget.source,
          promptTokensEstimate: tokenBudget.promptTokensEstimate,
          providerMaxTokens: tokenBudget.providerMaxTokens,
          learnedMaxTokens: tokenBudget.learnedMaxTokens,
          providerContextWindow: tokenBudget.providerContextWindow,
          contextWindow: tokenBudget.contextWindow,
          remainingContextTokens: tokenBudget.remainingContextTokens,
          contextSafetyTokens: tokenBudget.contextSafetyTokens,
          learnedOutputCap,
          outputLimitRetryCount: retryDiagnostics.retryCount,
          outputLimitAttempts: retryDiagnostics.attempts,
          outputLimitEvidence: retryDiagnostics.evidence,
          requestTimeoutMs,
          providerFinishReason: result.finishReason,
          usage: result.usage,
          reasoningContentChars: result.reasoningContentChars,
        }),
      }
    }
    if (req.waitForCompletion === false) {
      void runTextGeneration()
        .catch((err) => {
          const message = err instanceof Error ? err.message : String(err)
          return fail('text_generation_failed', message)
        })
        .then((response) => {
          taskLog.settled({
            status: response.status,
            provider: response.provider,
            model: response.model,
            outputChars: response.text.length,
            error: response.error,
          })
          pushStreamEvent('stream:canvas:text-task', {
            ...(req.projectId !== undefined ? { projectId: req.projectId } : {}),
            ...(req.clientTaskId !== undefined ? { clientTaskId: req.clientTaskId } : {}),
            status: response.status === 'succeeded' ? 'succeeded' : 'failed',
            response,
          })
        })
      return {
        status: 'running',
        providerProfileId: '',
        provider: '',
        model: '',
        text: '',
      }
    }
    try {
      const response = await runTextGeneration()
      taskLog.settled({
        status: response.status,
        provider: response.provider,
        model: response.model,
        outputChars: response.text.length,
        error: response.error,
      })
      return response
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      taskLog.failed({ code: 'text_generation_failed', message })
      return fail('text_generation_failed', message)
    }
  })

  typedIpcHandle('canvas:task:cancel-media', async (req) => {
    canvasTaskLogger.info(`event=cancel-requested runtimeTaskId=${req.runtimeTaskId}`)
    const record = getMediaTaskRuntimeService().cancel(req.runtimeTaskId)
    if (!record) {
      canvasTaskLogger.warn(
        `event=cancel-failed runtimeTaskId=${req.runtimeTaskId} code=task_not_found`,
      )
      return {
        runtimeTaskId: req.runtimeTaskId,
        cancelled: false,
        status: null,
        error: {
          code: 'task_not_found',
          message: `Media task not found: ${req.runtimeTaskId}`,
        },
      }
    }
    canvasTaskLogger.info(
      `event=cancel-finished runtimeTaskId=${record.id} status=${record.status} cancelled=${record.status === 'cancelled'}`,
    )
    return {
      runtimeTaskId: record.id,
      cancelled: record.status === 'cancelled',
      status: record.status,
    }
  })

  // 只读查询持久化媒体任务状态：视图重新挂载时对账「事件丢失停在 running」的记录，
  // 不触发轮询恢复（那是 repoll-media 的职责），也不做画布归属校验（渲染端仅凭 runtimeTaskId 查询）。
  typedIpcHandle('canvas:task:get-media', async (req) => {
    const record = getMediaTaskRuntimeService().inquire(req.runtimeTaskId)
    if (!record) {
      canvasTaskLogger.info(
        `event=get-failed runtimeTaskId=${req.runtimeTaskId} code=task_not_found`,
      )
      return {
        runtimeTaskId: req.runtimeTaskId,
        found: false,
        status: 'failed',
        providerProfileId: '',
        provider: '',
        model: '',
        mode: 'sync',
        assets: [],
        pollingAvailable: false,
        getUnavailableReason: '任务记录不存在或已被清理',
        error: {
          code: 'task_not_found',
          message: `Media task not found: ${req.runtimeTaskId}`,
        },
      } satisfies CanvasMediaTaskGetResponse
    }
    return { found: true, ...(await canvasResponseFromMediaTaskRecord(record)) }
  })

  // ─── Canvas 持久化 Handlers（SQLite-backed 生产存储） ─────────────────────

  typedIpcHandle('canvas:snapshot:save', (req) =>
    canvasSnapshotWriteCoordinator.run(req.projectId, async () => {
      const snapshotRepo = getCanvasSnapshotRepo()
      const projectRepo = getCanvasProjectRepo()
      const directory = await ensureCanvasProjectDirectoryById(
        req.projectId,
        req.meta?.rootPath ?? null,
        req.meta?.title ?? req.projectId,
      )
      let snapshotJson = req.snapshotJson
      try {
        const snapshot = JSON.parse(req.snapshotJson)
        if (snapshot?.project) snapshot.project.rootPath = directory.rootPath
        snapshotJson = JSON.stringify(snapshot)
      } catch {
        // 入参不是合法 JSON 时保持原样落库（历史行为，不因此让保存失败）。
      }
      // 目录文件是加载时的首选来源，必须先于 SQLite 写成功：文件写失败就让本次保存整体失败，
      // 不能再把更新的快照写进 SQLite——否则加载时读到的 latest.json 仍是旧内容，会遮蔽新数据。
      try {
        await writeCanvasProjectPackageFiles({
          projectId: req.projectId,
          rootPath: directory.rootPath,
          snapshotJson,
        })
      } catch (err) {
        log.error(`canvas:snapshot:save project files failed: ${String(err)}`)
        throw err
      }
      projectRepo.upsert({
        id: req.projectId,
        title: req.meta?.title ?? req.projectId,
        ...(req.meta?.description !== undefined ? { description: req.meta.description } : {}),
        ...(req.meta?.status !== undefined ? { status: req.meta.status } : {}),
        ...(req.meta?.nodeCount !== undefined ? { nodeCount: req.meta.nodeCount } : {}),
        ...(req.meta?.assetCount !== undefined ? { assetCount: req.meta.assetCount } : {}),
        ...(req.meta?.taskCount !== undefined ? { taskCount: req.meta.taskCount } : {}),
        ...(req.meta?.coverAssetId !== undefined ? { coverAssetId: req.meta.coverAssetId } : {}),
        ...(req.meta?.coverUrl !== undefined ? { coverUrl: req.meta.coverUrl } : {}),
        ...(req.meta?.pinned !== undefined ? { pinned: req.meta.pinned } : {}),
        ...(req.meta?.pinnedAt !== undefined ? { pinnedAt: req.meta.pinnedAt } : {}),
        rootPath: directory.rootPath,
        lastOpenedAt: new Date().toISOString(),
      })
      snapshotRepo.save(req.projectId, 0, snapshotJson)
      return { saved: true, updatedAt: new Date().toISOString() }
    }),
  )

  typedIpcHandle('canvas:snapshot:load', (req) =>
    canvasSnapshotWriteCoordinator.run(req.projectId, async () => {
      const project = getCanvasProjectRepo().get(req.projectId)
      if (project?.root_path) {
        const latestPath = path.join(project.root_path, 'snapshots', 'latest.json')
        try {
          const snapshotJson = await fs.readFile(latestPath, 'utf-8')
          JSON.parse(snapshotJson)
          return { snapshotJson }
        } catch {
          // Directory snapshots are preferred but SQLite remains a compatibility fallback.
        }
      }
      const row = getCanvasSnapshotRepo().get(req.projectId)
      return { snapshotJson: row ? row.snapshot_json : null }
    }),
  )

  typedIpcHandle('canvas:project:list', async (req) => {
    const rows = getCanvasProjectRepo().list(0, req.includeDeleted === true)
    const projects = rows.map((row) => ({
      id: row.id,
      title: row.title,
      description: row.description,
      status: row.status,
      rootPath: row.root_path,
      coverUrl: row.cover_url ?? null,
      pinned: row.pinned === 1,
      pinnedAt: row.pinned_at,
      nodeCount: row.node_count,
      assetCount: row.asset_count,
      taskCount: row.task_count,
      lastOpenedAt: row.last_opened_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }))
    return { projects }
  })

  typedIpcHandle('canvas:project:delete', async (req) => {
    // 读出 root_path 后再删除 DB 行：hardDelete 会移除该行，丢失路径。
    // 用户预期「删除」即彻底清理（含项目文件夹），软删/硬删均清理磁盘。
    const project = getCanvasProjectRepo().get(req.projectId)
    const rootPath = project?.root_path ?? null
    const snapshot = await readCanvasSnapshotForProjectDeletion(req.projectId, rootPath)
    if (snapshot) {
      const preserved = await preserveCanvasProjectPrompts(
        req.projectId,
        snapshot,
        getSettingsService().get(PROMPT_LIBRARY_SETTINGS_CATEGORY, PROMPT_LIBRARY_SETTINGS_KEY),
        {
          isAllowedPath: (filePath) => isSafeFilePathAllowed(filePath),
          readFile: (filePath) => fs.readFile(filePath),
        },
      )
      if (preserved.changed) {
        getSettingsService().set(
          PROMPT_LIBRARY_SETTINGS_CATEGORY,
          PROMPT_LIBRARY_SETTINGS_KEY,
          preserved.state,
        )
      }
    }
    let directoryRemoved = false
    if (rootPath) {
      directoryRemoved = await removeCanvasProjectDirectory(rootPath)
    }
    if (req.hard) {
      getCanvasProjectRepo().hardDelete(req.projectId)
    } else {
      getCanvasProjectRepo().softDelete(req.projectId)
    }
    return { deleted: true, directoryRemoved }
  })

  typedIpcHandle('canvas:project:update-cover', async (req) => {
    // 直接覆盖 cover_url；前端负责把图片写入项目目录后传入 safe-file URL。
    // 传 null 清除封面（列表卡片回退到默认图标）。
    const repo = getCanvasProjectRepo()
    const existing = repo.get(req.projectId)
    if (!existing) throw new Error(`Canvas project not found: ${req.projectId}`)
    const updatedAt = new Date().toISOString()
    repo.upsert({
      id: existing.id,
      title: existing.title,
      description: existing.description,
      status: existing.status,
      coverAssetId: existing.cover_asset_id,
      coverUrl: req.coverUrl,
      nodeCount: existing.node_count,
      assetCount: existing.asset_count,
      taskCount: existing.task_count,
      rootPath: existing.root_path,
      lastOpenedAt: existing.last_opened_at,
      createdAt: existing.created_at,
    })
    return { coverUrl: req.coverUrl, updatedAt }
  })

  typedIpcHandle('canvas:project:default-root', async () => {
    const rootPath = getDefaultCanvasProjectsRoot()
    await fs.mkdir(rootPath, { recursive: true })
    return { rootPath }
  })

  typedIpcHandle('canvas:project:ensure-directory', async (req) => {
    const directory = await ensureCanvasProjectDirectory(req)
    const row = getCanvasProjectRepo().get(req.projectId)
    if (row) {
      getCanvasProjectRepo().upsert({
        id: row.id,
        title: row.title,
        description: row.description,
        status: row.status,
        coverAssetId: row.cover_asset_id,
        coverUrl: row.cover_url,
        nodeCount: row.node_count,
        assetCount: row.asset_count,
        taskCount: row.task_count,
        ...(row.pinned === 1 ? { pinned: true, pinnedAt: row.pinned_at } : { pinned: false }),
        lastOpenedAt: row.last_opened_at,
        createdAt: row.created_at,
        rootPath: directory.rootPath,
      })
    }
    return directory
  })

  typedIpcHandle('canvas:asset:write-data-url', async (req) => {
    return writeCanvasAssetDataUrl({
      projectId: req.projectId,
      projectRootPath: req.projectRootPath ?? null,
      dataUrl: req.dataUrl,
      ...(req.mimeType !== undefined ? { mimeType: req.mimeType } : {}),
      ...(req.suggestedBaseName !== undefined ? { suggestedBaseName: req.suggestedBaseName } : {}),
      ...(req.type !== undefined ? { type: req.type } : {}),
    })
  })

  // Agent 入库网图：下载在主进程完成（渲染端 CSP 不允许直接 fetch 外网），落盘与粘贴图片同一条链路
  typedIpcHandle('canvas:asset:import-remote-image', async (req) => {
    const downloaded = await downloadCanvasRemoteImage({
      url: req.url,
      ...(req.maxBytes !== undefined ? { maxBytes: req.maxBytes } : {}),
      ...(req.timeoutMs !== undefined ? { timeoutMs: req.timeoutMs } : {}),
    })
    const written = await writeCanvasAssetDataUrl({
      projectId: req.projectId,
      projectRootPath: req.projectRootPath ?? null,
      dataUrl: `data:${downloaded.mimeType};base64,${downloaded.buffer.toString('base64')}`,
      mimeType: downloaded.mimeType,
      suggestedBaseName: req.suggestedBaseName ?? 'web-image',
      type: 'image',
    })
    return { ...written, mimeType: downloaded.mimeType, bytes: downloaded.buffer.length }
  })

  typedIpcHandle('canvas:asset:copy-to-project', async (req) => {
    return copyCanvasAssetToProject({
      projectId: req.projectId,
      projectRootPath: req.projectRootPath ?? null,
      ...(req.sourcePath !== undefined ? { sourcePath: req.sourcePath } : {}),
      ...(req.sourceUrl !== undefined ? { sourceUrl: req.sourceUrl } : {}),
      ...(req.suggestedBaseName !== undefined ? { suggestedBaseName: req.suggestedBaseName } : {}),
      ...(req.type !== undefined ? { type: req.type } : {}),
    })
  })

  typedIpcHandle('canvas:asset:download', async (req) => {
    const suggestedFileName = ensureFileNameExtension(req.suggestedFileName, {
      ...(req.mimeType !== undefined ? { mimeType: req.mimeType } : {}),
      ...(req.type !== undefined ? { type: req.type } : {}),
      ...(req.sourcePath !== undefined ? { sourcePath: req.sourcePath } : {}),
      ...(req.sourceUrl !== undefined ? { sourceUrl: req.sourceUrl } : {}),
    })
    const defaultDirectory = req.defaultDirectory?.trim() || app.getPath('downloads')
    const result = await showTrackedSaveDialog({
      title: '下载项目资产',
      defaultPath: path.join(defaultDirectory, suggestedFileName),
      filters: canvasAssetDownloadFilters(req.type),
    })

    if (result.canceled || !result.filePath) return { saved: false }

    try {
      const source = await resolveCanvasAssetDownloadSource({
        ...(req.sourcePath !== undefined ? { sourcePath: req.sourcePath } : {}),
        ...(req.sourceUrl !== undefined ? { sourceUrl: req.sourceUrl } : {}),
        ...(req.contentText !== undefined ? { contentText: req.contentText } : {}),
        ...(req.mimeType !== undefined ? { mimeType: req.mimeType } : {}),
      })
      if (source.kind === 'file') await fs.copyFile(source.sourcePath, result.filePath)
      else await fs.writeFile(result.filePath, source.buffer)
      return { saved: true, savedPath: result.filePath }
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err)
      log.warn(`canvas:asset:download failed, target=${result.filePath}, error=${error}`)
      return { saved: false, error }
    }
  })

  typedIpcHandle('canvas:asset:download-batch', async (req) => {
    // 批量下载：只弹一次目录选择对话框，然后把所有资产写入该目录。
    // 文件名冲突时自动加序号（name-1.png / name-2.png），避免互相覆盖。
    const defaultDirectory = req.defaultDirectory?.trim() || app.getPath('downloads')
    const openResult = await showTrackedOpenDialog({
      title: `批量下载 ${req.items.length} 个资产到文件夹`,
      defaultPath: defaultDirectory,
      properties: ['openDirectory', 'createDirectory'],
    })
    const targetDirectory = openResult.filePaths[0]
    if (openResult.canceled || !targetDirectory) {
      return { canceled: true, succeeded: 0, failed: 0, results: [] }
    }
    // 先同步预分配每个资产的文件名（含冲突去重），避免 Promise.all 并发时
    // 两个 item 同时读到相同的 usedFileNames 状态、算出相同文件名而互相覆盖。
    const usedFileNames = new Set<string>()
    const plannedNames: string[] = req.items.map((item) => {
      const baseName = ensureFileNameExtension(item.suggestedFileName, {
        ...(item.mimeType !== undefined ? { mimeType: item.mimeType } : {}),
        ...(item.type !== undefined ? { type: item.type } : {}),
        ...(item.sourcePath !== undefined ? { sourcePath: item.sourcePath } : {}),
        ...(item.sourceUrl !== undefined ? { sourceUrl: item.sourceUrl } : {}),
      })
      const candidateName = dedupeBatchFileName(baseName, usedFileNames)
      usedFileNames.add(candidateName.toLowerCase())
      return candidateName
    })

    const results: CanvasAssetDownloadBatchResultItem[] = await Promise.all(
      req.items.map(async (item, index): Promise<CanvasAssetDownloadBatchResultItem> => {
        try {
          const source = await resolveCanvasAssetDownloadSource({
            ...(item.sourcePath !== undefined ? { sourcePath: item.sourcePath } : {}),
            ...(item.sourceUrl !== undefined ? { sourceUrl: item.sourceUrl } : {}),
            ...(item.contentText !== undefined ? { contentText: item.contentText } : {}),
            ...(item.mimeType !== undefined ? { mimeType: item.mimeType } : {}),
          })
          const targetPath = path.join(targetDirectory, plannedNames[index]!)
          if (source.kind === 'file') await fs.copyFile(source.sourcePath, targetPath)
          else await fs.writeFile(targetPath, source.buffer)
          return { index, saved: true, savedPath: targetPath }
        } catch (err) {
          const error = err instanceof Error ? err.message : String(err)
          log.warn(`canvas:asset:download-batch item#${index} failed: ${error}`)
          return { index, saved: false, error }
        }
      }),
    )

    const succeeded = results.filter((item) => item.saved).length
    return {
      canceled: false,
      targetDirectory,
      succeeded,
      failed: results.length - succeeded,
      results,
    }
  })

  typedIpcHandle('canvas:project:export-package', async (req) => {
    const targetParent = req.targetParentDirectory?.trim()
      ? path.resolve(req.targetParentDirectory)
      : (
          await showTrackedOpenDialog({
            title: '选择 Canvas 项目包导出位置',
            properties: ['openDirectory', 'createDirectory'],
          })
        ).filePaths[0]
    if (!targetParent) return { exported: false }
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')
    const packageDir = path.join(
      targetParent,
      `${sanitizeCanvasPathSegment(req.title, 'canvas-project')}-${stamp}`,
    )
    await fs.mkdir(packageDir, { recursive: true })
    const sourceRoot = req.projectRootPath?.trim()
    if (sourceRoot) {
      try {
        await fs.cp(path.join(sourceRoot, 'assets'), path.join(packageDir, 'assets'), {
          recursive: true,
          force: true,
        })
      } catch {
        // Some legacy projects have no project-local assets yet; snapshot export still succeeds.
      }
    }
    let snapshotJson = req.snapshotJson
    if (sourceRoot) {
      try {
        const normalizedSourceRoot = path.resolve(sourceRoot)
        const rewritten = rewriteCanvasSnapshotRootPaths(
          JSON.parse(req.snapshotJson),
          normalizedSourceRoot,
          packageDir,
        )
        snapshotJson = JSON.stringify(rewritten)
      } catch {
        snapshotJson = req.snapshotJson
      }
    }
    await writeCanvasProjectPackageFiles({
      projectId: req.projectId,
      rootPath: packageDir,
      snapshotJson,
    })
    return { exported: true, directoryPath: packageDir }
  })

  typedIpcHandle('canvas:project:migrate-assets', async (req) => {
    const directory = await ensureCanvasProjectDirectoryById(
      req.projectId,
      req.projectRootPath ?? null,
    )
    let snapshot = JSON.parse(req.snapshotJson)

    // 跨设备导入修复：导出包内 url 编码的是源电脑绝对路径（payload 顶层 projectRootPath）。
    // 若调用方同时提供源电脑包根与本机导入包 project.json 路径，先把 url 从源电脑包根翻译到
    // 本机包根，使后续 fs.stat 能命中本机真实文件，正常拷贝并重写为项目目录路径。
    const exportedPackageRoot = req.exportedPackageRoot?.trim() || null
    const sourceFilePath = req.sourceFilePath?.trim() || null
    if (exportedPackageRoot && sourceFilePath) {
      try {
        const fromRoot = path.resolve(exportedPackageRoot)
        const toRoot = path.dirname(path.resolve(sourceFilePath))
        if (fromRoot !== toRoot) {
          snapshot = rewriteCanvasSnapshotRootPaths(snapshot, fromRoot, toRoot)
        }
      } catch (err) {
        // 路径重写失败时降级到原行为（不阻断导入，最多部分资产 skipped）。
        log.warn('[canvas] cross-device asset root rewrite failed', err)
      }
    }

    const urlMap = new Map<string, string>()
    let movedAssets = 0
    let skippedAssets = 0
    const migrateRef = async (
      value: unknown,
      title: string | undefined,
      kind: CanvasAssetKind | undefined,
    ): Promise<string | null> => {
      if (
        typeof value !== 'string' ||
        value.length === 0 ||
        value.startsWith('data:') ||
        /^https?:\/\//i.test(value)
      ) {
        return null
      }
      const cached = urlMap.get(value)
      if (cached) return cached
      const sourcePath = decodeSafeFileUrl(value) ?? (path.isAbsolute(value) ? value : null)
      if (!sourcePath) return null
      if (path.resolve(sourcePath).startsWith(directory.rootPath + path.sep)) return null
      const copied = await copyCanvasAssetToProject({
        projectId: req.projectId,
        projectRootPath: directory.rootPath,
        sourcePath,
        ...(title !== undefined ? { suggestedBaseName: title } : {}),
        ...(kind !== undefined ? { type: kind } : {}),
      })
      if (!copied.filePath) {
        skippedAssets += 1
        return null
      }
      const nextUrl = toSafeFileUrl(copied.filePath)
      urlMap.set(value, nextUrl)
      urlMap.set(sourcePath, nextUrl)
      movedAssets += copied.copied ? 1 : 0
      return nextUrl
    }

    for (const asset of Array.isArray(snapshot.assets) ? snapshot.assets : []) {
      const kind =
        asset.type === 'audio' || asset.type === 'video' || asset.type === 'image'
          ? asset.type
          : 'file'
      const nextUrl = await migrateRef(
        asset.url ?? asset.storageKey ?? asset.metadata?.filePath,
        asset.title ?? asset.id,
        kind,
      )
      if (nextUrl) {
        const nextPath = decodeSafeFileUrl(nextUrl)
        asset.url = nextUrl
        asset.storageKey = nextPath
        asset.metadata = {
          ...(asset.metadata ?? {}),
          storageAdapter: 'local-file',
          filePath: nextPath,
        }
        if (kind === 'image') asset.thumbnailUrl = nextUrl
      }
      const nextThumbUrl = await migrateRef(
        asset.thumbnailUrl ?? asset.thumbnailKey,
        `${asset.title ?? asset.id}-thumb`,
        'image',
      )
      if (nextThumbUrl) {
        asset.thumbnailUrl = nextThumbUrl
        asset.thumbnailKey = decodeSafeFileUrl(nextThumbUrl)
      }
    }

    const assetById = new Map<string, CanvasMigratedAssetRef>(
      (Array.isArray(snapshot.assets) ? (snapshot.assets as unknown[]) : [])
        .filter((asset: unknown): asset is CanvasMigratedAssetRef => {
          return typeof asset === 'object' && asset != null && 'id' in asset
        })
        .map((asset) => [String(asset.id), asset]),
    )
    for (const node of Array.isArray(snapshot.nodes) ? snapshot.nodes : []) {
      const asset = node.assetId ? assetById.get(node.assetId) : null
      if (asset?.url) node.data = { ...(node.data ?? {}), url: asset.url }
      if (asset?.thumbnailUrl)
        node.data = { ...(node.data ?? {}), thumbnailUrl: asset.thumbnailUrl }
      if (asset?.storageKey && node.data?.url && urlMap.has(node.data.url)) {
        node.data.url = urlMap.get(node.data.url)
      }
    }
    if (snapshot.project) snapshot.project.rootPath = directory.rootPath
    const snapshotJson = JSON.stringify(snapshot)
    await writeCanvasProjectPackageFiles({
      projectId: req.projectId,
      rootPath: directory.rootPath,
      snapshotJson,
    })
    return { migrated: movedAssets > 0, movedAssets, skippedAssets, snapshotJson }
  })

  typedIpcHandle('canvas:project:cleanup-orphans', async (req) => {
    const root = getDefaultCanvasMediaDir()
    const used = new Set<string>()
    const rows = getDatabase()
      .raw.prepare('SELECT snapshot_json FROM canvas_snapshots')
      .all() as Array<{ snapshot_json: string }>
    for (const row of rows) {
      try {
        const snapshot = JSON.parse(row.snapshot_json)
        for (const item of collectCanvasSnapshotLocalPaths(snapshot)) used.add(item)
      } catch {
        // Skip malformed legacy snapshots.
      }
    }
    let scannedFiles = 0
    let deletedFiles = 0
    let deletedBytes = 0
    const visit = async (dir: string): Promise<void> => {
      let entries: Array<{
        name: string
        isDirectory: () => boolean
        isFile: () => boolean
      }>
      try {
        entries = await fs.readdir(dir, { withFileTypes: true })
      } catch {
        return
      }
      for (const entry of entries) {
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) {
          await visit(full)
          continue
        }
        if (!entry.isFile()) continue
        scannedFiles += 1
        const resolved = path.resolve(full)
        if (used.has(resolved)) continue
        const st = await fs.stat(full)
        deletedFiles += 1
        deletedBytes += st.size
        if (req.dryRun !== true) await fs.unlink(full)
      }
    }
    await visit(root)
    return { deletedFiles, deletedBytes, scannedFiles, dryRun: req.dryRun === true }
  })
  //
  // 流程：
  //   - 内存构造 ExportPayload  → `provider:export`
  //   - 弹保存对话框写 .json     → `provider:export-to-file`（内部走 export 拿到 payload）
  //   - 弹打开对话框读 .json     → `provider:import-from-file`（只解析，不写库）
  //   - 真正写库                  → `provider:import`（让 UI 走预览/确认流程）
  //
  // 文件 IO 走 electron 的 dialog + node:fs/promises（不要用浏览器 File API）。
  // 解析失败、IO 失败、版本不匹配都返回友好错误，UI 弹 toast。

  typedIpcHandle('provider:export', async (req) => {
    const count = req.ids.length
    log.info(`provider:export requested, ids=${count}`)
    const payload = await getProviderService().exportProviders(req.ids)
    return { payload }
  })

  typedIpcHandle('provider:import', async (req) => {
    const total = req.payload.profiles.length
    log.info(`provider:import requested, mode=${req.mode}, profiles=${total}`)
    const result = await getProviderService().importProviders(req.payload, req.mode)
    log.info(
      `provider:import done, imported=${result.imported}, skipped=${result.skipped}, errors=${result.errors.length}`,
    )
    if (result.imported > 0) pushConfigChanged('provider', 'import')
    return result
  })

  typedIpcHandle('provider:export-to-file', async (req) => {
    const count = req.ids.length
    log.info(`provider:export-to-file requested, ids=${count}`)

    const payload = await getProviderService().exportProviders(req.ids)

    // 默认文件名：spark-agent-providers-YYYY-MM-DD.json
    const datePart = new Date().toISOString().slice(0, 10)
    const defaultName = `spark-agent-providers-${datePart}.json`

    const result = await showTrackedSaveDialog({
      title: '导出 Provider 配置',
      defaultPath: defaultName,
      filters: [
        { name: 'JSON', extensions: ['json'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    })

    if (result.canceled || result.filePath == null || result.filePath.length === 0) {
      log.info('provider:export-to-file canceled by user')
      return { filePath: '', count: payload.profiles.length }
    }

    const fs = await import('node:fs/promises')
    try {
      const json = JSON.stringify(payload, null, 2)
      await fs.writeFile(result.filePath, json, 'utf-8')
      log.info(
        `provider:export-to-file wrote ${payload.profiles.length} profiles to ${result.filePath}`,
      )
      return { filePath: result.filePath, count: payload.profiles.length }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      log.error(`provider:export-to-file write failed: ${message}`)
      throw new Error(`写入文件失败：${message}`, { cause: err })
    }
  })

  typedIpcHandle('provider:import-from-file', async () => {
    log.info('provider:import-from-file requested')

    const result = await showTrackedOpenDialog({
      title: '选择 Provider 配置文件',
      properties: ['openFile'],
      filters: [
        { name: 'JSON', extensions: ['json'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    })

    if (result.canceled || result.filePaths.length === 0) {
      log.info('provider:import-from-file canceled by user')
      return { payload: null, filePath: '' }
    }

    const filePath = result.filePaths[0]!
    const fs = await import('node:fs/promises')

    let raw: string
    try {
      raw = await fs.readFile(filePath, 'utf-8')
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      log.error(`provider:import-from-file read failed: ${message}`)
      throw new Error(`读取文件失败：${message}`, { cause: err })
    }

    let json: unknown
    try {
      json = JSON.parse(raw)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      log.error(`provider:import-from-file parse failed: ${message}`)
      throw new Error(`JSON 解析失败：${message}`, { cause: err })
    }

    // 用 protocol 提供的 zod schema 做运行时校验，version 不匹配会抛 ZodError
    // typedIpcHandle 统一捕获后会返回给 UI
    const { ProviderExportPayloadSchema, PROVIDER_EXPORT_VERSION } = await import('@spark/protocol')
    const parsed = ProviderExportPayloadSchema.parse(json)

    log.info(
      `provider:import-from-file parsed ${parsed.profiles.length} profiles, version=${parsed.version}`,
    )
    // 二次确认：zod literal 已经校验过 version，但额外提示更友好
    if (parsed.version !== PROVIDER_EXPORT_VERSION) {
      log.info(
        `provider:import-from-file accepting older version ${parsed.version} (current: ${PROVIDER_EXPORT_VERSION})`,
      )
    }

    return { payload: parsed as ProviderExportPayload, filePath }
  })

  // ─── History Import Handlers ───────────────────────────────────────────
  // 检测 + 导入宿主机 Claude Code / Codex 对话历史。导入后写入标准 agent_events，
  // 运行时在 sendTurn 时从事件重建对话历史，因此天然可继续对话。

  typedIpcHandle('history-import:scan', async (req) => {
    log.info('history-import:scan requested')
    const svc = createHistoryImportService()
    return svc.scan(req.sources)
  })

  typedIpcHandle('history-import:preview', async (req) => {
    log.info(`history-import:preview requested, source=${req.source}`)
    const svc = createHistoryImportService()
    return svc.preview(req.source, req.filePath, req.limit ?? 20, req.sourceSessionId, req.origin)
  })

  typedIpcHandle('history-import:import', async (req) => {
    log.info(`history-import:import requested, count=${req.selections.length}`)
    const svc = createHistoryImportService((progress) => {
      pushStreamEvent('stream:history-import:progress', progress)
    })
    const result = await svc.import(req.selections)
    log.info(
      `history-import:import done, imported=${result.imported}, skipped=${result.skipped}, failed=${result.failed}`,
    )
    return result
  })

  // ─── Workspace Handlers ────────────────────────────────────────────────

  typedIpcHandle('workspace:open', async (req) => {
    const rootPath = req.rootPath ?? req.create?.rootPath
    if (rootPath == null) {
      throw new Error('workspace:open requires rootPath')
    }

    // 保留名守卫：openWorkspace 本身无重名校验，create.name 或缺省时的
    // basename(rootPath) 都可能撞上「不使用项目」——第二个同名工作区会破坏
    // 主进程按名称查找（根目录搬迁、定时任务/终端落点）
    if ((req.create?.name ?? path.basename(path.resolve(rootPath))) === NO_PROJECT_WORKSPACE_NAME) {
      const rows = new WorkspaceRepository(getDatabase()).listAll(100, 0, {
        includeArchived: true,
      })
      // WorkspaceRow 是 snake_case 列名投影，守卫接口要求 camelCase 最小字段
      const existingNoProjectRow = rows.find((w) => w.name === NO_PROJECT_WORKSPACE_NAME)
      assertWorkspaceCreateReservedName({
        rootPath,
        createName: req.create?.name,
        existingNoProject:
          existingNoProjectRow == null
            ? null
            : {
                id: existingNoProjectRow.id,
                name: existingNoProjectRow.name,
                rootPath: existingNoProjectRow.root_path,
              },
      })
    }

    log.info(`workspace:open requested, rootPath=${rootPath}`)
    const workspace = await getWorkspaceService().openWorkspace(rootPath, req.create?.name, {
      create: req.create != null,
    })
    const mapWorkspaceInfo = createWorkspaceInfoMapper(getCanvasProjectRepo().list(0, true))
    return {
      workspace: mapWorkspaceInfo(workspace),
    }
  })

  typedIpcHandle('workspace:get-current', async (_req) => {
    log.info('workspace:get-current requested')
    const workspace = getWorkspaceService().getCurrent()
    if (workspace != null) {
      await ensureNoProjectWorkspacePath(workspace.id)
    }
    const refreshed =
      workspace == null ? null : new WorkspaceRepository(getDatabase()).get(workspace.id)
    const mapWorkspaceInfo = createWorkspaceInfoMapper(getCanvasProjectRepo().list(0, true))
    return { workspace: refreshed == null ? null : mapWorkspaceInfo(refreshed) }
  })

  typedIpcHandle('workspace:list', async (req) => {
    log.info('workspace:list requested')
    const service = getWorkspaceService()
    const listParams =
      req.includeArchived === undefined ? {} : { includeArchived: req.includeArchived }
    const listed = service.listWorkspaces(req.limit, req.offset, listParams)
    await Promise.all(listed.map((workspace) => ensureNoProjectWorkspacePath(workspace.id)))
    const refreshed = service.listWorkspaces(req.limit, req.offset, listParams)
    const mapWorkspaceInfo = createWorkspaceInfoMapper(getCanvasProjectRepo().list(0, true))
    return {
      workspaces: refreshed.map(mapWorkspaceInfo),
      total: service.countWorkspaces(listParams),
    }
  })

  typedIpcHandle('workspace:update', async (req) => {
    log.info(`workspace:update requested, workspaceId=${req.workspaceId}`)
    // 保留名守卫：任何工作区不得改名为「不使用项目」（防重名误认）；
    // 保留工作区自身不得改名或归档（name/archived 均缺省的配置类补丁不受影响）
    if (req.name !== undefined || req.archived !== undefined) {
      const target = new WorkspaceRepository(getDatabase()).get(req.workspaceId)
      assertWorkspaceUpdateReservedName(
        target == null ? null : { id: target.id, name: target.name, rootPath: target.root_path },
        { name: req.name, archived: req.archived },
      )
    }
    // 项目默认 Agent：写入前校验目标 agent 存在，避免项目长期挂着失效引用
    if (req.defaultAgentId != null && req.defaultAgentId !== '') {
      const agent = getAgentRepository().get(req.defaultAgentId)
      if (agent == null) {
        throw new Error(`Agent not found: ${req.defaultAgentId}`)
      }
    }
    // 项目 Agent 白名单：逐个校验存在性，空数组/去重后为空视为清除
    if (req.allowedAgentIds != null) {
      const uniqueIds = Array.from(new Set(req.allowedAgentIds))
      for (const agentId of uniqueIds) {
        const agent = getAgentRepository().get(agentId)
        if (agent == null) {
          throw new Error(`Agent not found: ${agentId}`)
        }
      }
    }
    const workspace = getWorkspaceService().updateWorkspace(req.workspaceId, {
      ...(req.name !== undefined ? { name: req.name } : {}),
      // null=清除默认；'' 归一化为 null；undefined 不改动
      ...(req.defaultAgentId !== undefined
        ? { defaultAgentId: req.defaultAgentId === '' ? null : req.defaultAgentId }
        : {}),
      // null/空数组=清除白名单（显示全部）；undefined 不改动
      ...(req.allowedAgentIds !== undefined
        ? {
            allowedAgentIds:
              req.allowedAgentIds == null || req.allowedAgentIds.length === 0
                ? null
                : Array.from(new Set(req.allowedAgentIds)),
          }
        : {}),
      ...(req.pinned !== undefined
        ? { pinnedAt: req.pinned ? new Date().toISOString() : null }
        : {}),
      ...(req.archived !== undefined
        ? { archivedAt: req.archived ? new Date().toISOString() : null }
        : {}),
    })
    const mapWorkspaceInfo = createWorkspaceInfoMapper(getCanvasProjectRepo().list(0, true))
    return { workspace: mapWorkspaceInfo(workspace) }
  })

  typedIpcHandle('workspace:delete', async (req) => {
    log.info(`workspace:delete requested, workspaceId=${req.workspaceId}`)
    const sessionRepo = new SessionRepository(getDatabase())
    const deletedSessionIds = sessionRepo.deleteByWorkspaceId(req.workspaceId)
    for (const sessionId of deletedSessionIds) {
      getSessionService().cleanupSessionEventsInBackground(sessionId)
    }
    // 关闭该 workspace 名下所有内置终端 PTY
    getTerminalService().disposeByWorkspaceId(req.workspaceId, { defer: true })
    const deleted = getWorkspaceService().deleteWorkspace(req.workspaceId)
    return { deleted, deletedSessionIds }
  })

  typedIpcHandle('workspace:open-folder', async (req) => {
    log.info(`workspace:open-folder requested, workspaceId=${req.workspaceId}`)
    const rootPath = await resolveSessionScopedWorkspaceRoot(req.workspaceId, req.sessionId)
    shell.showItemInFolder(rootPath)
    return { opened: true }
  })

  typedIpcHandle('workspace:close', async (req) => {
    log.info(`workspace:close requested, workspaceId=${req.workspaceId}`)
    // 关闭 workspace 时同时杀掉该 workspace 名下所有内置终端 PTY
    getTerminalService().disposeByWorkspaceId(req.workspaceId, { defer: true })
    getWorkspaceService().closeWorkspace()
    return { closed: true }
  })

  typedIpcHandle('workspace:list-directory', async (req) => {
    log.info(`workspace:list-directory requested, workspaceId=${req.workspaceId}`)
    const rootPath = await resolveSessionScopedWorkspaceRoot(req.workspaceId, req.sessionId)
    const entries = await getWorkspaceService().listDirectoryTreeAtRoot(rootPath, req)
    return { entries }
  })

  typedIpcHandle('workspace:list-branches', async (req) => {
    log.info(`workspace:list-branches requested, workspaceId=${req.workspaceId}`)
    const workspace = new WorkspaceRepository(getDatabase()).findByIdOrFail(req.workspaceId)
    return getWorkspaceBranches(workspace.root_path)
  })

  typedIpcHandle('workspace:switch-branch', async (req) => {
    log.info(
      `workspace:switch-branch requested, workspaceId=${req.workspaceId}, branch=${req.branch}`,
    )
    const workspace = new WorkspaceRepository(getDatabase()).findByIdOrFail(req.workspaceId)
    try {
      const refs = await getWorkspaceBranches(workspace.root_path)
      assertWorkspaceGitWorktree(refs.state)
      const localBranch = refs.branchDetails.find(
        (item) => item.kind === 'local' && item.name === req.branch,
      )
      const remoteBranch = refs.branchDetails.find(
        (item) => item.kind === 'remote' && item.name === req.branch,
      )
      if (localBranch != null || remoteBranch == null) {
        await getGitCommandService().execute(['switch', req.branch], {
          cwd: workspace.root_path,
          operation: 'write',
        })
      } else {
        const localName = remoteBranch.name.slice(remoteBranch.name.indexOf('/') + 1)
        const matchingLocal = refs.branchDetails.some(
          (item) => item.kind === 'local' && item.name === localName,
        )
        await getGitCommandService().execute(
          matchingLocal ? ['switch', localName] : ['switch', '--track', remoteBranch.name],
          { cwd: workspace.root_path, operation: 'write' },
        )
      }
      const result = await getWorkspaceBranches(workspace.root_path)
      assertWorkspaceGitWorktree(result.state)
      if (result.currentBranch == null) {
        throw new Error('Unable to determine current git branch after switch')
      }
      return {
        state: result.state,
        currentBranch: result.currentBranch,
        detachedHead: result.detachedHead,
        branches: result.branches,
        branchDetails: result.branchDetails,
      }
    } catch (err) {
      throw asSparkGitError(err, '切换分支失败')
    }
  })

  typedIpcHandle('workspace:checkout-tag', async (req) => {
    log.info(
      `workspace:checkout-tag requested, workspaceId=${req.workspaceId}, tag=${req.tag}, createBranch=${req.createBranch ?? ''}`,
    )
    const workspace = new WorkspaceRepository(getDatabase()).findByIdOrFail(req.workspaceId)
    const newBranch = req.createBranch?.trim() ?? ''
    if (req.createBranch != null && newBranch.length === 0) {
      throw new SparkError('VALIDATION_FAILED', '新分支名称不能为空')
    }
    try {
      assertWorkspaceGitWorktree(await getGitCommandService().probeRepository(workspace.root_path))
      // 用 refs/tags/<tag> 全限定引用定位，避免 tag 名被 git 解析成选项或其他 ref；
      // 先验证存在，给前端精准的「标签不存在」错误而不是 git 的模糊 stderr。
      const tagRef = `refs/tags/${req.tag}`
      const resolved = await tryGitStdout(
        workspace.root_path,
        ['rev-parse', '--verify', '--quiet', `${tagRef}^{commit}`],
        [0, 1, 128],
      )
      if (resolved == null) {
        throw new SparkError('GIT_OPERATION_FAILED', `标签 ${req.tag} 不存在`)
      }
      if (newBranch.length > 0) {
        // 安全主路径：从 tag 建分支，后续提交归属新分支
        await getGitCommandService().execute(['switch', '-c', newBranch, tagRef], {
          cwd: workspace.root_path,
          operation: 'write',
        })
      } else {
        // 查看历史代码：detached HEAD，UI 会提示点选本地分支恢复
        await getGitCommandService().execute(['checkout', tagRef], {
          cwd: workspace.root_path,
          operation: 'write',
        })
      }
      const result = await getWorkspaceBranches(workspace.root_path)
      assertWorkspaceGitWorktree(result.state)
      if (result.currentBranch == null) {
        throw new Error('Unable to determine current git ref after checkout tag')
      }
      return {
        state: result.state,
        currentBranch: result.currentBranch,
        detachedHead: result.detachedHead,
        branches: result.branches,
        branchDetails: result.branchDetails,
      }
    } catch (err) {
      throw asSparkGitError(err, '检出标签失败')
    }
  })

  typedIpcHandle('workspace:fetch-branches', async (req) => {
    log.info(`workspace:fetch-branches requested, workspaceId=${req.workspaceId}`)
    const workspace = new WorkspaceRepository(getDatabase()).findByIdOrFail(req.workspaceId)
    try {
      const remotes = await getGitCommandService().execute(['remote'], {
        cwd: workspace.root_path,
      })
      if (remotes.stdout.trim().length > 0) {
        await getGitCommandService().execute(['fetch', '--prune'], {
          cwd: workspace.root_path,
          operation: 'network',
        })
      }
      return { ...(await getWorkspaceBranches(workspace.root_path)), fetched: true as const }
    } catch (err) {
      throw asSparkGitError(err, 'Fetch 失败')
    }
  })

  typedIpcHandle('workspace:git-status', async (req) => {
    log.info(
      `workspace:git-status requested, workspaceId=${req.workspaceId}, sessionId=${req.sessionId ?? 'none'}`,
    )
    const rootPath = await resolveSessionScopedWorkspaceRoot(req.workspaceId, req.sessionId)
    // 旁路节流 fetch：推进本地远端跟踪引用，让 behind 计数能感知远端新提交。
    // fire-and-forget，不阻塞本次 status 返回；fetch 落库后由下一次轮询带出新数字。
    scheduleWorkspaceBackgroundFetch(rootPath)
    return getWorkspaceGitStatus(rootPath)
  })

  typedIpcHandle('workspace:git-file-diff', async (req) => {
    log.info(`workspace:git-file-diff requested, workspaceId=${req.workspaceId}, path=${req.path}`)
    const workspace = new WorkspaceRepository(getDatabase()).findByIdOrFail(req.workspaceId)
    try {
      return await getWorkspaceGitFileDiff(
        workspace.root_path,
        req.path,
        req.untracked === true,
        req.commitHash,
      )
    } catch (error) {
      throw asSparkGitError(error, '读取 Git diff 失败')
    }
  })

  typedIpcHandle('workspace:git-check-ignore', async (req) => {
    if (!Array.isArray(req.paths) || req.paths.length === 0) return { ignoredPaths: [] }
    const workspace = new WorkspaceRepository(getDatabase()).findByIdOrFail(req.workspaceId)
    // git check-ignore 对所有路径都不被忽略时退出码=1，属于该命令的正常语义。
    // 被忽略时退出码=0，stdout 用 -z 按 NUL 分隔列出被忽略路径
    try {
      const out = await tryGitStdout(
        workspace.root_path,
        ['check-ignore', '-z', '--', ...req.paths],
        [0, 1],
      )
      if (out == null || out === '') return { ignoredPaths: [] }
      return {
        ignoredPaths: out
          .split('\0')
          .map((s) => s.trim())
          .filter(Boolean),
      }
    } catch (error) {
      throw asSparkGitError(error, '检查 Git ignore 规则失败')
    }
  })

  typedIpcHandle('workspace:git-commit', async (req) => {
    log.info(
      `workspace:git-commit requested, workspaceId=${req.workspaceId}, includeUnstaged=${req.includeUnstaged === true}, push=${req.push === true}, paths=${req.paths?.length ?? 0}`,
    )
    const workspace = new WorkspaceRepository(getDatabase()).findByIdOrFail(req.workspaceId)
    const message = req.message.trim()
    if (message.length === 0) throw new SparkError('VALIDATION_FAILED', '提交信息不能为空')
    // 路径级提交：去空白后的选中清单；显式空数组视为未选择任何文件，直接拒绝。
    const selectedPaths = req.paths != null ? req.paths.map((p) => p.trim()).filter(Boolean) : null
    if (req.paths != null && (selectedPaths == null || selectedPaths.length === 0)) {
      throw new SparkError('VALIDATION_FAILED', '未选择任何要提交的文件')
    }
    try {
      assertWorkspaceGitWorktree(await getGitCommandService().probeRepository(workspace.root_path))
      if (selectedPaths != null && selectedPaths.length > 0) {
        // 先 add 选中路径（覆盖 untracked 新文件与删除），再走 pathspec-only commit：
        // 仅提交这些路径的变更，暂存区中未选中的内容不会混入，且提交后仍保留在暂存区。
        await getGitCommandService().execute(['add', '-A', '--', ...selectedPaths], {
          cwd: workspace.root_path,
          operation: 'write',
        })
        await getGitCommandService().execute(['commit', '-m', message, '--', ...selectedPaths], {
          cwd: workspace.root_path,
          operation: 'write',
        })
      } else {
        if (req.includeUnstaged === true) {
          await getGitCommandService().execute(['add', '-A'], {
            cwd: workspace.root_path,
            operation: 'write',
          })
        }
        await getGitCommandService().execute(['commit', '-m', message], {
          cwd: workspace.root_path,
          operation: 'write',
        })
      }
      const sha = await getGitCommandService().execute(['rev-parse', '--short', 'HEAD'], {
        cwd: workspace.root_path,
      })
      let pushed = false
      if (req.push === true) {
        await pushWorkspaceBranch(workspace.root_path)
        pushed = true
      }
      return {
        committed: true,
        pushed,
        commitSha: sha.stdout.trim() || null,
        status: await getWorkspaceGitStatus(workspace.root_path, { forceRefresh: true }),
      }
    } catch (err) {
      throw asSparkGitError(err, '提交失败')
    }
  })

  typedIpcHandle('workspace:git-push', async (req) => {
    log.info(`workspace:git-push requested, workspaceId=${req.workspaceId}`)
    const workspace = new WorkspaceRepository(getDatabase()).findByIdOrFail(req.workspaceId)
    try {
      assertWorkspaceGitWorktree(await getGitCommandService().probeRepository(workspace.root_path))
      await pushWorkspaceBranch(workspace.root_path)
      return {
        pushed: true,
        status: await getWorkspaceGitStatus(workspace.root_path, { forceRefresh: true }),
      }
    } catch (err) {
      throw asSparkGitError(err, '推送失败')
    }
  })

  typedIpcHandle('workspace:git-sync', async (req) => {
    log.info(`workspace:git-sync requested, workspaceId=${req.workspaceId}`)
    const workspace = new WorkspaceRepository(getDatabase()).findByIdOrFail(req.workspaceId)
    try {
      assertWorkspaceGitWorktree(await getGitCommandService().probeRepository(workspace.root_path))
      const mode = await syncWorkspaceBranch(workspace.root_path)
      return {
        synchronized: true,
        mode,
        status: await getWorkspaceGitStatus(workspace.root_path, { forceRefresh: true }),
      }
    } catch (err) {
      throw asSparkGitError(err, '同步失败')
    }
  })

  typedIpcHandle('workspace:git-pull', async (req) => {
    log.info(`workspace:git-pull requested, workspaceId=${req.workspaceId}`)
    const workspace = new WorkspaceRepository(getDatabase()).findByIdOrFail(req.workspaceId)
    try {
      assertWorkspaceGitWorktree(await getGitCommandService().probeRepository(workspace.root_path))
      await pullWorkspaceBranch(workspace.root_path)
      return {
        pulled: true,
        status: await getWorkspaceGitStatus(workspace.root_path, { forceRefresh: true }),
      }
    } catch (err) {
      throw asSparkGitError(err, '拉取失败')
    }
  })

  // ── 代码面板 Git 管理面板的轻量命令 ──

  typedIpcHandle('workspace:git-log', async (req) => {
    log.info(`workspace:git-log requested, workspaceId=${req.workspaceId}`)
    const workspace = new WorkspaceRepository(getDatabase()).findByIdOrFail(req.workspaceId)
    try {
      assertWorkspaceGitReady(await getGitCommandService().probeRepository(workspace.root_path))
      return await getWorkspaceGitLog(workspace.root_path, req.limit)
    } catch (err) {
      throw asSparkGitError(err, '获取提交记录失败')
    }
  })

  typedIpcHandle('workspace:git-commit-files', async (req) => {
    log.info(`workspace:git-commit-files requested, workspaceId=${req.workspaceId}`)
    const workspace = new WorkspaceRepository(getDatabase()).findByIdOrFail(req.workspaceId)
    try {
      assertWorkspaceGitReady(await getGitCommandService().probeRepository(workspace.root_path))
      return await getWorkspaceGitCommitFiles(workspace.root_path, req.hash)
    } catch (err) {
      throw asSparkGitError(err, '获取提交文件失败')
    }
  })

  typedIpcHandle('workspace:git-file-history', async (req) => {
    log.info(
      `workspace:git-file-history requested, workspaceId=${req.workspaceId}, path=${req.path}`,
    )
    const workspace = new WorkspaceRepository(getDatabase()).findByIdOrFail(req.workspaceId)
    try {
      assertWorkspaceGitReady(await getGitCommandService().probeRepository(workspace.root_path))
      return await getWorkspaceGitFileHistory(workspace.root_path, req.path, req.limit)
    } catch (err) {
      throw asSparkGitError(err, '获取文件变更历史失败')
    }
  })

  typedIpcHandle('workspace:git-stage', async (req) => {
    log.info(
      `workspace:git-stage requested, workspaceId=${req.workspaceId}, paths=${req.paths?.length ?? 0}`,
    )
    const workspace = new WorkspaceRepository(getDatabase()).findByIdOrFail(req.workspaceId)
    try {
      assertWorkspaceGitWorktree(await getGitCommandService().probeRepository(workspace.root_path))
      return { status: await stageWorkspacePaths(workspace.root_path, req.paths) }
    } catch (err) {
      throw asSparkGitError(err, '暂存失败')
    }
  })

  typedIpcHandle('workspace:git-unstage', async (req) => {
    log.info(
      `workspace:git-unstage requested, workspaceId=${req.workspaceId}, paths=${req.paths?.length ?? 0}`,
    )
    const workspace = new WorkspaceRepository(getDatabase()).findByIdOrFail(req.workspaceId)
    try {
      assertWorkspaceGitWorktree(await getGitCommandService().probeRepository(workspace.root_path))
      return { status: await unstageWorkspacePaths(workspace.root_path, req.paths) }
    } catch (err) {
      throw asSparkGitError(err, '取消暂存失败')
    }
  })

  typedIpcHandle('workspace:git-stash-push', async (req) => {
    log.info(`workspace:git-stash-push requested, workspaceId=${req.workspaceId}`)
    const workspace = new WorkspaceRepository(getDatabase()).findByIdOrFail(req.workspaceId)
    try {
      assertWorkspaceGitWorktree(await getGitCommandService().probeRepository(workspace.root_path))
      return {
        status: await stashWorkspaceChanges(
          workspace.root_path,
          req.message,
          req.includeUntracked === true,
        ),
      }
    } catch (err) {
      throw asSparkGitError(err, '贮藏失败')
    }
  })

  typedIpcHandle('workspace:git-stash-pop', async (req) => {
    log.info(
      `workspace:git-stash-pop requested, workspaceId=${req.workspaceId}, selector=${req.selector}`,
    )
    const workspace = new WorkspaceRepository(getDatabase()).findByIdOrFail(req.workspaceId)
    try {
      assertWorkspaceGitWorktree(await getGitCommandService().probeRepository(workspace.root_path))
      return { status: await popWorkspaceStash(workspace.root_path, req.selector) }
    } catch (err) {
      throw asSparkGitError(err, '恢复贮藏失败')
    }
  })

  typedIpcHandle('workspace:git-stash-drop', async (req) => {
    log.info(
      `workspace:git-stash-drop requested, workspaceId=${req.workspaceId}, selector=${req.selector}`,
    )
    const workspace = new WorkspaceRepository(getDatabase()).findByIdOrFail(req.workspaceId)
    try {
      assertWorkspaceGitWorktree(await getGitCommandService().probeRepository(workspace.root_path))
      return { status: await dropWorkspaceStash(workspace.root_path, req.selector) }
    } catch (err) {
      throw asSparkGitError(err, '丢弃贮藏失败')
    }
  })

  typedIpcHandle('workspace:git-discard', async (req) => {
    log.info(
      `workspace:git-discard requested, workspaceId=${req.workspaceId}, paths=${req.paths?.length ?? 0}`,
    )
    const workspace = new WorkspaceRepository(getDatabase()).findByIdOrFail(req.workspaceId)
    // 破坏性操作：空清单直接拒绝，不做「丢弃全部」的隐式语义
    if (req.paths == null || req.paths.length === 0) {
      throw new SparkError('VALIDATION_FAILED', '未选择任何要丢弃的文件')
    }
    try {
      assertWorkspaceGitWorktree(await getGitCommandService().probeRepository(workspace.root_path))
      return { status: await discardWorkspacePaths(workspace.root_path, req.paths) }
    } catch (err) {
      throw asSparkGitError(err, '丢弃更改失败')
    }
  })

  typedIpcHandle('workspace:create-branch', async (req) => {
    log.info(
      `workspace:create-branch requested, workspaceId=${req.workspaceId}, branch=${req.branch}`,
    )
    const workspace = new WorkspaceRepository(getDatabase()).findByIdOrFail(req.workspaceId)
    const branch = req.branch.trim()
    if (branch.length === 0) throw new SparkError('VALIDATION_FAILED', '分支名称不能为空')
    if (branch.endsWith('/')) throw new SparkError('VALIDATION_FAILED', '分支名不能以“/”结尾。')
    try {
      assertWorkspaceGitWorktree(await getGitCommandService().probeRepository(workspace.root_path))
      await getGitCommandService().execute(['check-ref-format', '--branch', branch], {
        cwd: workspace.root_path,
      })
      await getGitCommandService().execute(['switch', '-c', branch], {
        cwd: workspace.root_path,
        operation: 'write',
      })
      const branches = await getWorkspaceBranches(workspace.root_path)
      assertWorkspaceGitWorktree(branches.state)
      if (branches.currentBranch == null) {
        throw new Error('Unable to determine current git branch after create')
      }
      return {
        state: branches.state,
        currentBranch: branches.currentBranch,
        branches: branches.branches,
        branchDetails: branches.branchDetails,
        status: await getWorkspaceGitStatus(workspace.root_path, { forceRefresh: true }),
      }
    } catch (err) {
      throw asSparkGitError(err, '创建并检出分支失败')
    }
  })

  typedIpcHandle('workspace:list-worktrees', async (req) => {
    log.info(`workspace:list-worktrees requested, workspaceId=${req.workspaceId}`)
    const db = getDatabase()
    const wsRepo = new WorkspaceRepository(db)
    const sessionRepo = new SessionRepository(db)
    const workspace = wsRepo.findByIdOrFail(req.workspaceId)
    const git = new GitWorktreeService()
    const state = await getGitCommandService().probeRepository(workspace.root_path)
    if (state.kind !== 'ready') {
      return {
        state,
        isGitRepo: state.kind === 'not_repository' ? false : null,
        baseBranch: null,
        baseRepoRoot: null,
        worktrees: [],
      }
    }
    try {
      const mainRepoRoot = await git.resolveMainRepoRoot(workspace.root_path)
      const baseBranch = await git.detectBaseBranch(mainRepoRoot)
      const raw = await git.listWorktrees(mainRepoRoot)
      const registered = wsRepo.findWorktreesByBaseRepo(mainRepoRoot)
      // 路径相等比较前统一 realpath 归一化，避免软链导致的失配（如 /var→/private/var）
      const byPath = new Map(registered.map((w) => [normalizeRealPath(w.root_path), w] as const))
      const currentPath = normalizeRealPath(workspace.root_path)
      // 一次性取已合并分支集合，避免逐 worktree spawn git
      const mergedBranches = new Set(await git.listMergedBranches(mainRepoRoot, baseBranch))

      const worktrees = raw.map((w) => {
        const matched = byPath.get(normalizeRealPath(w.path))
        let sessionTitle: string | undefined
        if (matched) {
          const { sessions } = sessionRepo.list({ workspaceId: matched.id, limit: 1 })
          sessionTitle = sessions[0]?.title
        }
        const isMerged = w.branch != null && !w.isMain ? mergedBranches.has(w.branch) : false
        return {
          path: w.path,
          branch: w.branch,
          head: w.head,
          isMain: w.isMain,
          isCurrent: normalizeRealPath(w.path) === currentPath,
          isMerged,
          ...(matched ? { workspaceId: matched.id } : {}),
          ...(sessionTitle ? { sessionTitle } : {}),
        }
      })
      return { state, isGitRepo: true, baseBranch, baseRepoRoot: mainRepoRoot, worktrees }
    } catch (error) {
      return {
        state: workspaceGitStateFromError(error),
        isGitRepo: null,
        baseBranch: null,
        baseRepoRoot: null,
        worktrees: [],
      }
    }
  })

  typedIpcHandle('workspace:create-worktree', async (req) => {
    // 显式分支名优先；否则调用 LLM 根据任务生成（回退到任务 slug / 时间戳）
    const branch = req.branch?.trim() ? req.branch.trim() : await resolveWorktreeBranchName(req)
    log.info(`workspace:create-worktree requested, base=${req.baseWorkspaceId}, branch=${branch}`)
    const workspace = await getWorkspaceService().createWorktreeWorkspace({
      baseWorkspaceId: req.baseWorkspaceId,
      branch,
      ...(req.baseBranch !== undefined && { baseBranch: req.baseBranch }),
    })
    const mapWorkspaceInfo = createWorkspaceInfoMapper(getCanvasProjectRepo().list(0, true))
    return { workspace: mapWorkspaceInfo(workspace) }
  })

  typedIpcHandle('workspace:remove-worktree', async (req) => {
    log.info(`workspace:remove-worktree requested, workspaceId=${req.workspaceId}`)
    await getWorkspaceService().removeWorktreeWorkspace(req.workspaceId, {
      ...(req.force !== undefined && { force: req.force }),
    })
    return { removed: true }
  })

  // ─── File Watcher Handlers ──────────────────────────────────────────────

  typedIpcHandle('workspace:watch-start', async (req) => {
    log.info(
      `workspace:watch-start requested, workspaceId=${req.workspaceId}, sessionId=${req.sessionId ?? 'none'}`,
    )
    const rootPath = await resolveSessionScopedWorkspaceRoot(req.workspaceId, req.sessionId)
    const watcherService = getFileWatcherService()
    watcherService.start(req.workspaceId, rootPath, req.ignorePatterns, req.sessionId)
    return { watching: true }
  })

  typedIpcHandle('workspace:watch-stop', async (req) => {
    log.info(
      `workspace:watch-stop requested, workspaceId=${req.workspaceId}, sessionId=${req.sessionId ?? 'none'}`,
    )
    const stopped = getFileWatcherService().stop(req.workspaceId, req.sessionId)
    return { stopped }
  })

  // ─── Native Dialog Handlers ─────────────────────────────────────────────

  typedIpcHandle('dialog:open-directory', async (req) => {
    const result = await showTrackedOpenDialog({
      title: req.title ?? '选择工作区目录',
      ...(req.defaultPath === undefined ? {} : { defaultPath: req.defaultPath }),
      properties: ['openDirectory', 'createDirectory'],
    })

    return {
      canceled: result.canceled,
      ...(result.filePaths[0] === undefined ? {} : { filePath: result.filePaths[0] }),
    }
  })

  typedIpcHandle('dialog:open-file', async (req) => {
    // allowDirectories=true：macOS/Windows 支持同一个对话框同时选择文件和目录
    // （Windows 的 openDirectory 只是在 IFileDialog 上额外加 FOS_PICKFOLDERS，
    // 官方语义即"文件之外额外允许选文件夹"，不会退化）。Linux(GTK) 只要带
    // openDirectory 就会整体切换成纯目录选择器（SELECT_FOLDER），连文件都选不了，
    // 因此 Linux 降级为纯文件选择。
    const canPickFilesAndDirectoriesTogether =
      req.allowDirectories === true && process.platform !== 'linux'
    const baseProperties: Array<'openFile' | 'openDirectory' | 'multiSelections'> =
      canPickFilesAndDirectoriesTogether
        ? ['openFile', 'openDirectory', 'multiSelections']
        : req.multiple === true || req.allowDirectories === true
          ? ['openFile', 'multiSelections']
          : ['openFile']
    const result = await showTrackedOpenDialog({
      title: req.title ?? '选择文件',
      ...(req.defaultPath === undefined ? {} : { defaultPath: req.defaultPath }),
      properties: baseProperties,
      ...(req.filters ? { filters: req.filters } : {}),
    })

    return {
      canceled: result.canceled,
      ...(result.filePaths[0] === undefined ? {} : { filePath: result.filePaths[0] }),
      ...(result.filePaths.length > 0 ? { filePaths: result.filePaths } : {}),
    }
  })

  // 路径类别探测：返回 'file' | 'directory' | 'absent'。供「添加相关文件或目录」前端判断选中项类别。
  typedIpcHandle('file:stat-kind', async (req) => {
    if (!existsSync(req.path)) return { kind: 'absent' as const }
    const stats = statSync(req.path)
    return { kind: stats.isDirectory() ? ('directory' as const) : ('file' as const) }
  })

  typedIpcHandle('dialog:save-file', async (req) => {
    const result = await showTrackedSaveDialog({
      title: req.title ?? '保存文件',
      ...(req.defaultPath === undefined ? {} : { defaultPath: req.defaultPath }),
      ...(req.filters ? { filters: req.filters } : {}),
    })

    return {
      canceled: result.canceled,
      ...(result.filePath === undefined ? {} : { filePath: result.filePath }),
    }
  })

  typedIpcHandle('file:write-text', async (req) => {
    // encoding 缺省时保持旧行为（utf-8）；传入 file:read 返回的 encoding 则按原编码写回，
    // 避免保存后文件编码被静默改变
    await fs.writeFile(
      req.path,
      encodeTextFileContent(req.content, parseTextFileEncoding(req.encoding)),
    )
    return { success: true }
  })

  typedIpcHandle('file:read-text', async (req) => {
    const content = await fs.readFile(req.path, 'utf-8')
    return { content }
  })

  typedIpcHandle('clipboard:write-text', async (req) => {
    clipboard.writeText(req.text)
    return { success: true }
  })

  // ─── App Info Handlers ─────────────────────────────────────────────────────

  typedIpcHandle('app:get-info', async () => {
    return {
      appVersion: app.getVersion(),
      appName: app.getName(),
      electronVersion: process.versions.electron ?? 'unknown',
      chromeVersion: process.versions.chrome ?? 'unknown',
      nodeVersion: process.versions.node ?? 'unknown',
      platform: `${process.platform} ${process.arch}`,
    }
  })

  typedIpcHandle('app:get-startup-settings', async () => {
    return getStartupSettings()
  })

  typedIpcHandle('app:set-startup-settings', async (req) => {
    try {
      app.setLoginItemSettings({
        openAtLogin: req.openAtLogin,
        openAsHidden: req.openAsHidden ?? true,
      })
    } catch (err) {
      log.warn(`Failed to update startup settings: ${String(err)}`)
      throw err
    }
    return getStartupSettings()
  })

  // ─── App Paths Handlers ─────────────────────────────────────────────────────

  typedIpcHandle('app:get-temp-project-dir', async () => {
    // 持久化的项目目录：放在 userData 下，避免被 macOS/Linux 定期清理 /tmp
    const projectsDir = `${app.getPath('userData')}/projects`
    try {
      await import('node:fs/promises').then((fs) => fs.mkdir(projectsDir, { recursive: true }))
    } catch (err) {
      log.warn(`Failed to ensure projects dir: ${err instanceof Error ? err.message : String(err)}`)
    }
    return { tempDir: projectsDir }
  })

  typedIpcHandle('app:get-storage-stats', async () => {
    const fs = await import('node:fs/promises')
    const path = await import('node:path')
    const userDataPath = app.getPath('userData')
    const projectsDir = path.join(userDataPath, 'projects')
    const attachmentsDir = path.join(userDataPath, 'attachments')
    const canvasProjectsRoot = getDefaultCanvasProjectsRoot()
    const databasePath = getDatabasePath()

    const dirSize = async (dir: string): Promise<number> => {
      let total = 0
      try {
        const entries = await fs.readdir(dir, { withFileTypes: true })
        for (const entry of entries) {
          const full = path.join(dir, entry.name)
          try {
            if (entry.isDirectory()) {
              total += await dirSize(full)
            } else if (entry.isFile()) {
              const st = await fs.stat(full)
              total += st.size
            }
          } catch {
            // 忽略权限/损坏文件
          }
        }
      } catch {
        // 目录不存在
      }
      return total
    }

    const fileSize = async (filePath: string): Promise<number> => {
      try {
        const st = await fs.stat(filePath)
        return st.size
      } catch {
        return 0
      }
    }

    const CACHE_DIRS = [
      'Cache',
      'Code Cache',
      'GPUCache',
      'DawnGraphiteCache',
      'DawnWebGPUCache',
      'Shared Dictionary',
      'blob_storage',
    ]
    let cacheBytes = 0
    for (const name of CACHE_DIRS) {
      cacheBytes += await dirSize(path.join(userDataPath, name))
    }

    const databaseBytes =
      (await fileSize(databasePath)) +
      (await fileSize(`${databasePath}-shm`)) +
      (await fileSize(`${databasePath}-wal`))

    const projectsBytes = await dirSize(projectsDir)
    const attachmentsBytes = await dirSize(attachmentsDir)
    const canvasProjectsBytes = await dirSize(canvasProjectsRoot)

    // 文件日志目录（main.log 及轮转文件），独立统计便于单独清理
    const logsPath = (() => {
      try {
        return app.getPath('logs')
      } catch {
        return path.join(userDataPath, 'logs')
      }
    })()
    const logsBytes = await dirSize(logsPath)

    return {
      userDataPath,
      projectsDir,
      attachmentsDir,
      canvasProjectsRoot,
      databasePath,
      databaseBytes,
      cacheBytes,
      projectsBytes,
      attachmentsBytes,
      canvasProjectsBytes,
      logsPath,
      logsBytes,
      totalBytes:
        databaseBytes +
        cacheBytes +
        projectsBytes +
        attachmentsBytes +
        canvasProjectsBytes +
        logsBytes,
    }
  })

  typedIpcHandle('app:clear-cache', async (req) => {
    const fs = await import('node:fs/promises')
    const path = await import('node:path')
    const userDataPath = app.getPath('userData')

    // 1) 清 Electron / Chromium 缓存（不动 Cookies / Local Storage / Preferences）
    const CACHE_DIRS = [
      'Cache',
      'Code Cache',
      'GPUCache',
      'DawnGraphiteCache',
      'DawnWebGPUCache',
      'Shared Dictionary',
      'blob_storage',
    ]
    let clearedBytes = 0
    for (const name of CACHE_DIRS) {
      const full = path.join(userDataPath, name)
      try {
        const st = await fs.stat(full)
        if (st.isDirectory()) {
          const before = await (async function size(dir: string): Promise<number> {
            let t = 0
            try {
              const entries = await fs.readdir(dir, { withFileTypes: true })
              for (const e of entries) {
                const f = path.join(dir, e.name)
                try {
                  if (e.isDirectory()) t += await size(f)
                  else if (e.isFile()) t += (await fs.stat(f)).size
                } catch {
                  // 缓存可能在统计过程中被 Chromium 并发删除，忽略该条目。
                }
              }
            } catch {
              // 无法读取的缓存目录按 0 字节处理，删除步骤仍会继续。
            }
            return t
          })(full)
          await fs.rm(full, { recursive: true, force: true })
          clearedBytes += before
        }
      } catch {
        // 不存在就跳过
      }
    }

    try {
      const { session } = await import('electron')
      await session.defaultSession.clearCache()
      await session.defaultSession.clearCodeCaches({})
    } catch (err) {
      log.warn(`session.clearCache failed: ${err instanceof Error ? err.message : String(err)}`)
    }

    // 2) 可选：清掉临时项目目录里不再被任何 workspace 引用的孤儿目录
    let clearedOrphanProjects = false
    if (req.pruneOrphanProjects === true) {
      const projectsDir = path.join(userDataPath, 'projects')
      try {
        const workspaces = new WorkspaceRepository(getDatabase()).listAll(1000, 0, {
          includeArchived: true,
        })
        const referenced = new Set(workspaces.map((w) => w.root_path))
        const entries = await fs.readdir(projectsDir, { withFileTypes: true })
        for (const entry of entries) {
          if (!entry.isDirectory()) continue
          const full = path.join(projectsDir, entry.name)
          if (referenced.has(full)) continue
          try {
            await fs.rm(full, { recursive: true, force: true })
            clearedOrphanProjects = true
          } catch (err) {
            log.warn(
              `prune orphan ${full} failed: ${err instanceof Error ? err.message : String(err)}`,
            )
          }
        }
      } catch (err) {
        log.warn(
          `prune orphan projects scan failed: ${err instanceof Error ? err.message : String(err)}`,
        )
      }
    }

    // 3) 可选：清空本地文件日志（main.log 及轮转文件）
    let clearedLogs = false
    if (req.clearLogs === true) {
      try {
        clearedLogs = clearLogFile()
      } catch (err) {
        log.warn(`clearLogFile failed: ${err instanceof Error ? err.message : String(err)}`)
      }
    }

    // 4) 可选：清除历史 turn_prompt_snapshot 大字段（保留续会话元数据）并 VACUUM 回收空间
    let prunedSnapshotRows = 0
    if (req.clearRuntimeSnapshots === true) {
      try {
        const eventRepo = new EventRepository(getDatabase())
        prunedSnapshotRows = eventRepo.pruneTurnPromptSnapshotPayloads()
        if (prunedSnapshotRows > 0) {
          eventRepo.vacuum()
        }
      } catch (err) {
        log.warn(
          `prune runtime snapshots failed: ${err instanceof Error ? err.message : String(err)}`,
        )
      }
    }

    return {
      clearedBytes,
      clearedCache: true,
      clearedOrphanProjects,
      clearedLogs,
      prunedSnapshotRows,
    }
  })

  typedIpcHandle('app:open-data-dir', async () => {
    const result = await shell.openPath(app.getPath('userData'))
    if (result !== '') {
      log.warn(`app:open-data-dir failed: ${result}`)
      return { opened: false }
    }
    return { opened: true }
  })

  // ─── Rules Handlers ─────────────────────────────────────────────────────

  typedIpcHandle('rules:list', async (req) => {
    log.info(`rules:list requested, scope=${req.scope ?? 'all'}`)
    const rules = getRulesService().list(req)
    return { rules }
  })

  typedIpcHandle('rules:create', async (req) => {
    log.info(`rules:create requested, scope=${req.scope}, name=${req.name}`)
    const rule = getRulesService().create(req)
    return { rule }
  })

  typedIpcHandle('rules:update', async (req) => {
    log.info(`rules:update requested, id=${req.id}`)
    const rule = getRulesService().update(req.id, {
      ...(req.name !== undefined && { name: req.name }),
      ...(req.content !== undefined && { content: req.content }),
      ...(req.priority !== undefined && { priority: req.priority }),
      ...(req.enabled !== undefined && { enabled: req.enabled }),
    })
    return { rule }
  })

  typedIpcHandle('rules:delete', async (req) => {
    log.info(`rules:delete requested, id=${req.id}`)
    const success = getRulesService().delete(req.id)
    return { success }
  })

  typedIpcHandle('rules:compose', async (req) => {
    log.info(`rules:compose requested, strategy=${req.conflictStrategy ?? 'override'}`)
    const engine = new RuleCompositionEngine(new RulesRepository(getDatabase()))
    return engine.compose(req)
  })

  // ─── Permission Handlers ────────────────────────────────────────────────────

  typedIpcHandle('permission:list-profiles', async (_req) => {
    return getPermissionService().listProfiles()
  })

  typedIpcHandle('permission:create-profile', async (req) => {
    const profile = getPermissionService().createProfile(req)
    return { profile }
  })

  typedIpcHandle('permission:delete-profile', async (req) => {
    const success = getPermissionService().deleteProfile(req.id)
    return { success }
  })

  typedIpcHandle('permission:update-rule', async (req) => {
    const rule = getPermissionService().updateRule(req.profileId, req.action, req.mode)
    return { rule }
  })

  typedIpcHandle('permission:set-active-profile', async (req) => {
    getPermissionService().setActiveProfileId(req.profileId)
    return { activeProfileId: req.profileId }
  })

  typedIpcHandle('permission:approval-respond', async (req) => {
    const ok = getPermissionService().resolveApproval(req.requestId, req.decision)
    return { ok }
  })

  // ─── Model Handlers ─────────────────────────────────────────────────────────

  typedIpcHandle('model:list', async (req) => {
    const svc = getModelService()
    let models = svc.list(req.providerId !== undefined ? { providerId: req.providerId } : undefined)
    if (models.length === 0) {
      const providers = await getProviderService().listProviders()
      svc.seedDefaultModels(
        providers
          .filter((provider) => provider.providerType !== AUTO_ROUTER_PROVIDER_TYPE)
          .map((p) => ({ id: p.id, provider: p.provider })),
      )
      models = svc.list(req.providerId !== undefined ? { providerId: req.providerId } : undefined)
    }
    return { models }
  })

  typedIpcHandle('model:create', async (req) => {
    const model = getModelService().create(req)
    pushConfigChanged('model', 'create', model.id)
    return { model }
  })

  typedIpcHandle('model:update', async (req) => {
    const { id, ...fields } = req
    const model = getModelService().update(id, fields)
    pushConfigChanged('model', 'update', id)
    return { model }
  })

  typedIpcHandle('model:delete', async (req) => {
    const deleted = getModelService().delete(req.id)
    if (deleted) pushConfigChanged('model', 'delete', req.id)
    return { deleted }
  })

  // ─── MCP Handlers ───────────────────────────────────────────────────────────

  typedIpcHandle('mcp:list', async (req) => {
    const servers = getMcpService().listServers(
      req.scope !== undefined ? { scope: req.scope } : undefined,
    )
    return { servers }
  })

  typedIpcHandle('mcp:create', async (req) => {
    const oauthClient = extractMcpOAuthStaticClient(req.configJson)
    const server = getMcpService().createServer({ ...req, configJson: oauthClient.configJson })
    if (oauthClient.clientId != null || oauthClient.clientSecret != null) {
      await getMcpOAuthService().saveStaticClient(server.id, oauthClient)
    }
    pushConfigChanged('mcp', 'create', server.id)
    return { server }
  })

  typedIpcHandle('mcp:update', async (req) => {
    const { id, ...fields } = req
    if (fields.configJson != null) {
      const oauthClient = extractMcpOAuthStaticClient(fields.configJson)
      fields.configJson = oauthClient.configJson
      if (oauthClient.clientId != null || oauthClient.clientSecret != null) {
        await getMcpOAuthService().saveStaticClient(id, oauthClient)
      }
    }
    const server = getMcpService().updateServer(id, fields)
    pushConfigChanged('mcp', 'update', id)
    return { server }
  })

  typedIpcHandle('mcp:delete', async (req) => {
    const success = getMcpService().deleteServer(req.id)
    if (success) pushConfigChanged('mcp', 'delete', req.id)
    return { success }
  })

  typedIpcHandle('mcp:start-server', async (req) => {
    log.info(`mcp:start-server requested, serverId=${req.serverId}`)
    await getMcpService().startServer(req.serverId)
    const status = getMcpService().getServerStatus(req.serverId)
    pushConfigChanged('mcp', 'update', req.serverId)
    return { started: true, toolCount: status.toolCount }
  })

  typedIpcHandle('mcp:stop-server', async (req) => {
    log.info(`mcp:stop-server requested, serverId=${req.serverId}`)
    await getMcpService().stopServer(req.serverId)
    pushConfigChanged('mcp', 'update', req.serverId)
    return { stopped: true }
  })

  typedIpcHandle('mcp:server-status', async (req) => {
    log.info(`mcp:server-status requested, serverId=${req.serverId}`)
    const status = getMcpService().getServerStatus(req.serverId)
    return status
  })

  typedIpcHandle('mcp:authorize', async (req) => {
    await getMcpOAuthService().authorize(req.serverId)
    try {
      await getMcpService().startServer(req.serverId)
    } catch (err) {
      log.warn(
        `mcp:authorize completed but reconnect failed, serverId=${req.serverId}: ${err instanceof Error ? err.message : String(err)}`,
      )
    }
    pushConfigChanged('mcp', 'update', req.serverId)
    return { authorized: true }
  })

  typedIpcHandle('mcp:deauthorize', async (req) => {
    await getMcpService().stopServer(req.serverId)
    await getMcpOAuthService().deauthorize(req.serverId)
    pushConfigChanged('mcp', 'update', req.serverId)
    return { deauthorized: true }
  })

  typedIpcHandle('mcp:auth-status', async (req) => {
    return { status: await getMcpOAuthService().getAuthStatus(req.serverId) }
  })

  typedIpcHandle('mcp:server-tools', async (req) => {
    log.info(`mcp:server-tools requested, serverId=${req.serverId}`)
    const tools = getMcpService().getServerTools(req.serverId)
    return { tools }
  })

  // 工作流工具节点「平台工具直调」候选清单：两个运行时目录即时快照（与执行期同一目录，
  // 所见即所得），按工具包显示名分组标注；schema 收窄到面板渲染所需的最小结构。
  typedIpcHandle('workflow:platform-tools', async () => {
    const toolPackageService = getSessionService().getToolPackageService()
    const packageNames = new Map(toolPackageService.list().map((row) => [row.id, row.display_name]))
    const toInputSchema = (
      raw: Record<string, unknown> | undefined,
    ): WorkflowPlatformToolsResponse['tools'][number]['inputSchema'] | undefined => {
      if (raw == null || raw.type !== 'object') return undefined
      if (
        raw.properties == null ||
        typeof raw.properties !== 'object' ||
        Array.isArray(raw.properties)
      ) {
        return undefined
      }
      return {
        type: 'object',
        properties: raw.properties as Record<string, unknown>,
        ...(Array.isArray(raw.required)
          ? { required: raw.required.filter((item): item is string => typeof item === 'string') }
          : {}),
      }
    }
    const unifiedTools = await getSessionService().listUnifiedTools()
    const packageTools = unifiedTools
      .filter((entry) => entry.sourceKind === 'tool-package')
      .map((entry): WorkflowPlatformToolsResponse['tools'][number] => {
        const packageName = packageNames.get(entry.sourceId)
        const inputSchema = toInputSchema(entry.tool.inputSchema)
        return {
          name: entry.tool.name,
          title: entry.tool.title.length > 0 ? entry.tool.title : entry.tool.name,
          description: entry.tool.description,
          source: 'package',
          ...(packageName != null ? { packageName } : {}),
          ...(inputSchema != null ? { inputSchema } : {}),
        }
      })
    const customTools = unifiedTools
      .filter((entry) => entry.sourceKind === 'custom-tool')
      .map((entry): WorkflowPlatformToolsResponse['tools'][number] => {
        const inputSchema = toInputSchema(entry.tool.inputSchema)
        return {
          name: entry.tool.name,
          title: entry.tool.title.length > 0 ? entry.tool.title : entry.tool.name,
          description: entry.tool.description,
          source: 'custom',
          ...(inputSchema != null ? { inputSchema } : {}),
        }
      })
    const tools: WorkflowPlatformToolsResponse['tools'] = [...packageTools, ...customTools]
    log.info(`workflow:platform-tools requested, tools=${tools.length}`)
    return { tools }
  })

  // ─── Skill Handlers ─────────────────────────────────────────────────────────

  typedIpcHandle('skill:list', async (req) => {
    const svc = getSkillService()
    // 内置技能同步（节流）：resources/ 与 TS 内置定义运行期不变，无需每次全量比对
    ensureBuiltInSkillsThrottled()
    // 顺带增量发现宿主机新技能（节流），运行期间 agent 新建到 ~/.claude/skills
    // 等目录的技能无需重启即可出现在技能面板
    refreshHostSkillsIncrementally()
    rebuildManagedSkillsPlugin()
    const skills = svc.listSkills(req.scope !== undefined ? { scope: req.scope } : undefined)
    // 携带 sessionId 时附带该会话工作区的项目级技能（技能面板分块展示用）。
    // 扫描失败不应拖垮整个 skill:list，降级为不带 projectSkills。
    let projectSkills: ProjectSkillSummaryItem[] | undefined
    if (req.sessionId != null) {
      try {
        projectSkills = getSessionService().listProjectSkills(req.sessionId)
      } catch (err) {
        log.warn(
          `skill:list project skills scan failed: ${err instanceof Error ? err.message : err}`,
        )
      }
    }
    return { skills, ...(projectSkills != null ? { projectSkills } : {}) }
  })

  typedIpcHandle('skill:create', async (req) => {
    const skill = getSkillService().createSkill(req)
    return { skill }
  })

  typedIpcHandle('skill:update', async (req) => {
    const { id, ...fields } = req
    const skill = getSkillService().updateSkill(id, fields)
    return { skill }
  })

  typedIpcHandle('skill:delete', async (req) => {
    const success = getSkillService().deleteSkill(req.id)
    return { success }
  })

  typedIpcHandle('skill:detail', async (req) => {
    const detail = getSkillService().getSkillDetail(req.id)
    return { detail }
  })

  typedIpcHandle('skill:toggle', async (req) => {
    const skill = getSkillService().toggleSkill(req.id)
    rebuildManagedSkillsPlugin()
    return { skill }
  })

  typedIpcHandle('skill:search', async (req) => {
    const skills = getSkillService().searchSkills(req.query)
    return { skills }
  })

  typedIpcHandle('skill:execute', async (req) => {
    const svc = getSkillService()
    const systemPrompt = svc.buildSkillSystemPrompt(req.skillId, req.params ?? {})
    if (!systemPrompt) throw new Error(`Skill not found: ${req.skillId}`)
    const requiredTools = svc.getLoader().getRequiredTools(req.skillId)
    return { systemPrompt, requiredTools }
  })

  typedIpcHandle('skill:detect-local', async (req) => {
    const candidates = getSkillService().detectLocalSkills(req.searchRoots)
    return { candidates }
  })

  typedIpcHandle('skill-config:get', async (req) => {
    return getRuntimeCompositionService().getSkillConfig(req)
  })

  typedIpcHandle('skill-config:update', async (req) => {
    return getRuntimeCompositionService().updateSkillConfig(
      req.scope,
      req.scopeRef,
      req.skillIds,
      req.disabledSkillIds,
    )
  })

  typedIpcHandle('prompt-config:get', async (req) => {
    return getRuntimeCompositionService().getPromptConfig(req)
  })

  typedIpcHandle('prompt-config:update', async (req) => {
    return getRuntimeCompositionService().updatePromptConfig(req.scope, req.scopeRef, req.value)
  })

  typedIpcHandle('env-config:get', async (req) => {
    return getRuntimeCompositionService().getEnvConfig(req)
  })

  typedIpcHandle('env-config:update', async (req) => {
    return getRuntimeCompositionService().updateEnvConfig(req.scope, req.scopeRef, req.value)
  })

  typedIpcHandle('prompt-filter:get', async (req) => {
    return getRuntimeCompositionService().getPromptFilterConfig(req)
  })

  typedIpcHandle('prompt-filter:update', async (req) => {
    return getRuntimeCompositionService().updatePromptFilterConfig(
      req.scope,
      req.scopeRef,
      req.disabledSources,
    )
  })

  // ─── Agent Management Handlers ────────────────────────────────────────

  typedIpcHandle('agent:list', async (req) => {
    const agents = getAgentRepository()
      .list(req.includeDisabled !== undefined ? { includeDisabled: req.includeDisabled } : {})
      .map(toManagedAgent)
    return { agents }
  })

  typedIpcHandle('agent:get', async (req) => {
    const agent = getAgentRepository().get(req.id)
    return { agent: agent != null ? toManagedAgent(agent) : null }
  })

  typedIpcHandle('agent:create', async (req) => {
    const agent = getAgentRepository().create(req)
    if (agent.prompt.trim().length > 0) {
      getRuntimeCompositionService().updatePromptConfig('agent', agent.id, {
        enabled: true,
        content: agent.prompt,
      })
    }
    if ((agent.skillIds.length > 0 || agent.disabledSkillIds.length > 0) && agent.id) {
      getRuntimeCompositionService().updateSkillConfig(
        'agent',
        agent.id,
        agent.skillIds,
        agent.disabledSkillIds,
      )
    }
    pushConfigChanged('agent', 'create', agent.id)
    return { agent: toManagedAgent(agent) }
  })

  typedIpcHandle('agent:update', async (req) => {
    const { id, ...fields } = req
    const agent = getAgentRepository().update(id, fields)
    if (agent == null) throw new Error(`Agent not found: ${id}`)
    if (fields.prompt !== undefined) {
      getRuntimeCompositionService().updatePromptConfig('agent', agent.id, {
        enabled: agent.prompt.trim().length > 0,
        content: agent.prompt,
      })
    }
    if (fields.skillIds !== undefined || fields.disabledSkillIds !== undefined) {
      getRuntimeCompositionService().updateSkillConfig(
        'agent',
        agent.id,
        agent.skillIds,
        agent.disabledSkillIds,
      )
    }
    pushConfigChanged('agent', 'update', agent.id)
    return { agent: toManagedAgent(agent) }
  })

  typedIpcHandle('agent:delete', async (req) => {
    const deleted = getAgentRepository().delete(req.id)
    if (deleted) {
      pushConfigChanged('agent', 'delete', req.id)
      // 联动清理 agent_teams 中仍引用该 id 的 host / member，避免团队成员计数残留。
      // 平台桥接路径（agents.delete MCP）由 platform-bridge.agentDelete 自行处理。
      const teamRepo = new TeamDefinitionRepository(getDatabase())
      const teams = teamRepo.list({ includeDisabled: true })
      for (const team of teams) {
        const memberIndex = team.memberAgentIds.indexOf(req.id)
        const nextMembers =
          memberIndex >= 0 ? team.memberAgentIds.filter((m) => m !== req.id) : team.memberAgentIds
        const hostWasDeleted = team.hostAgentId === req.id
        const nextHost = hostWasDeleted ? (nextMembers[0] ?? '') : team.hostAgentId
        const membersChanged = memberIndex >= 0 && nextMembers.length !== team.memberAgentIds.length
        const hostChanged = hostWasDeleted && nextHost !== team.hostAgentId
        if (!membersChanged && !hostChanged) continue
        teamRepo.update(team.id, { memberAgentIds: nextMembers, hostAgentId: nextHost })
        pushConfigChanged('team', 'update', team.id)
      }
    }
    return { deleted }
  })

  // ─── Agent Import/Export Handlers ─────────────────────────────────────────

  typedIpcHandle('agent:export-to-file', async (req) => {
    const count = req.ids.length
    log.info(`agent:export-to-file requested, ids=${count}`)

    const allAgents = getAgentRepository().list({ includeDisabled: true })
    const toExport = count > 0 ? allAgents.filter((a) => req.ids.includes(a.id)) : allAgents

    const payload: import('@spark/protocol').AgentExportPayload = {
      version: 1,
      exportedAt: new Date().toISOString(),
      exportedBy: 'spark-agent',
      agents: toExport.map((a) => {
        const agent = toManagedAgent(a)
        return {
          name: agent.name,
          description: agent.description,
          agentAdapter: agent.agentAdapter,
          permissionMode: agent.permissionMode,
          reasoningEffort: agent.reasoningEffort,
          prompt: a.prompt,
          skillIds: a.skillIds,
          disabledSkillIds: a.disabledSkillIds,
          ruleIds: a.ruleIds,
          hookConfig: a.hookConfig,
          workflowId: a.workflowId ?? null,
          metadata: a.metadata,
        }
      }),
    }

    const datePart = new Date().toISOString().slice(0, 10)
    const defaultName = `spark-agent-export-${datePart}.json`

    const result = await showTrackedSaveDialog({
      title: '导出 Agent 配置',
      defaultPath: defaultName,
      filters: [
        { name: 'JSON', extensions: ['json'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    })

    if (result.canceled || result.filePath == null || result.filePath.length === 0) {
      log.info('agent:export-to-file canceled by user')
      return { filePath: '', count: payload.agents.length }
    }

    const fs = await import('node:fs/promises')
    try {
      const json = JSON.stringify(payload, null, 2)
      await fs.writeFile(result.filePath, json, 'utf-8')
      log.info(`agent:export-to-file wrote ${payload.agents.length} agents to ${result.filePath}`)
      return { filePath: result.filePath, count: payload.agents.length }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      log.error(`agent:export-to-file write failed: ${message}`)
      throw new Error(`写入文件失败：${message}`, { cause: err })
    }
  })

  typedIpcHandle('agent:import-from-file', async () => {
    log.info('agent:import-from-file requested')

    const result = await showTrackedOpenDialog({
      title: '选择 Agent 配置文件',
      properties: ['openFile'],
      filters: [
        { name: 'JSON', extensions: ['json'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    })

    if (result.canceled || result.filePaths.length === 0) {
      log.info('agent:import-from-file canceled by user')
      return { payload: null, filePath: '' }
    }

    const filePath = result.filePaths[0]!
    const fs = await import('node:fs/promises')

    let raw: string
    try {
      raw = await fs.readFile(filePath, 'utf-8')
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      log.error(`agent:import-from-file read failed: ${message}`)
      throw new Error(`读取文件失败：${message}`, { cause: err })
    }

    let json: unknown
    try {
      json = JSON.parse(raw)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      log.error(`agent:import-from-file parse failed: ${message}`)
      throw new Error(`JSON 解析失败：${message}`, { cause: err })
    }

    // Basic runtime validation
    if (
      typeof json !== 'object' ||
      json == null ||
      !('version' in json) ||
      !('agents' in json) ||
      !Array.isArray((json as Record<string, unknown>).agents)
    ) {
      throw new Error('无效的 Agent 配置文件格式')
    }

    const payload = json as import('@spark/protocol').AgentExportPayload
    log.info(
      `agent:import-from-file parsed ${payload.agents.length} agents, version=${payload.version}`,
    )

    return { payload, filePath }
  })

  // ─── Team Mode Handlers ───────────────────────────────────────────────

  typedIpcHandle('team:update', async (req) => {
    log.info(`team:update requested, sessionId=${req.sessionId}, enabled=${req.config.enabled}`)
    new SessionRepository(getDatabase()).patchMetadata(req.sessionId, { team: req.config })
    pushConfigChanged('team', 'update', req.sessionId)
    return { config: req.config }
  })

  typedIpcHandle('team:list-members', async (req) => {
    const metadata = new SessionRepository(getDatabase()).getMetadata(req.sessionId)
    const team = (metadata.team ?? null) as Partial<TeamModeConfig> | null
    const hostAgentId = team?.hostAgentId ?? 'platform-manager-agent'
    const memberIds = new Set(team?.memberAgentIds ?? [])
    const agents = getAgentRepository().list({}).map(toManagedAgent)
    const toCard = (a: ManagedAgent): TeamMemberCard => ({
      agentId: a.id,
      name: a.name,
      description: a.description,
      builtIn: a.builtIn,
      providerProfileId: a.providerProfileId ?? null,
      modelId: a.modelId ?? null,
      avatar: deriveTeamAvatar(a.id, a.name),
      capabilitiesSummary: a.description.slice(0, 240),
    })
    const members = agents.filter((a) => a.id !== hostAgentId && memberIds.has(a.id)).map(toCard)
    const candidates = agents
      .filter((a) => a.id !== hostAgentId && !memberIds.has(a.id))
      .map(toCard)
    // 顺带返回完整 TeamModeConfig 供前端恢复会话状态（团队模式开关 / 嵌套深度等）
    const config: TeamModeConfig | null =
      team != null
        ? {
            enabled: team.enabled === true,
            hostAgentId,
            memberAgentIds: Array.from(memberIds),
            maxDepth: typeof team.maxDepth === 'number' ? team.maxDepth : 1,
            allowNesting: team.allowNesting === true,
            maxDiscussionRounds:
              typeof team.maxDiscussionRounds === 'number'
                ? team.maxDiscussionRounds
                : DEFAULT_MAX_DISCUSSION_ROUNDS,
            enablePeerMessaging: team.enablePeerMessaging === true,
            ...(typeof team.teamId === 'string' && team.teamId.length > 0
              ? { teamId: team.teamId }
              : {}),
            // 会话级无 UI 入口的可选字段必须透传：否则渲染端拿到的 config 缺字段，
            // 下次提交回写 metadata.team（整体替换语义）时会把它静默丢掉。
            ...(typeof team.threadContextTokenBudget === 'number'
              ? { threadContextTokenBudget: team.threadContextTokenBudget }
              : {}),
            ...(typeof team.dispatchTimeoutMs === 'number'
              ? { dispatchTimeoutMs: team.dispatchTimeoutMs }
              : {}),
          }
        : null
    return { hostAgentId, members, candidates, config }
  })

  typedIpcHandle('team:list-dispatches', async (req) => {
    const repo = new TeamDispatchRepository(getDatabase())
    const rows =
      req.turnId != null
        ? repo.listByTurn(req.turnId)
        : repo.listBySession(req.sessionId, req.limit ?? 50)
    const dispatches = rows.map((row) => ({
      id: row.id,
      state: row.state,
      hostAgentId: row.host_agent_id,
      memberAgentId: row.member_agent_id,
      task: JSON.parse(row.task_json) as TeamA2ATask,
      ...(row.reply_json != null ? { reply: JSON.parse(row.reply_json) as TeamA2AReply } : {}),
      startedAt: row.started_at,
      ...(row.ended_at != null ? { endedAt: row.ended_at } : {}),
    }))
    return { dispatches }
  })

  // ─── 长期团队定义 CRUD ──────────────────────────────────────────────────

  typedIpcHandle('team:list-defs', async (req) => {
    const repo = new TeamDefinitionRepository(getDatabase())
    const teams = repo
      .list(req.includeDisabled !== undefined ? { includeDisabled: req.includeDisabled } : {})
      .map(toManagedTeam)
    return { teams }
  })

  typedIpcHandle('team:get-def', async (req) => {
    const repo = new TeamDefinitionRepository(getDatabase())
    const team = repo.get(req.id)
    return { team: team != null ? toManagedTeam(team) : null }
  })

  typedIpcHandle('team:create-def', async (req) => {
    const repo = new TeamDefinitionRepository(getDatabase())
    const discussionSettings = req as typeof req & {
      maxDiscussionRounds?: number
      enablePeerMessaging?: boolean
    }
    // 自动剔除 hostAgentId 也在 memberAgentIds 中的情况（防"自调用自"）
    const memberIds = (req.memberAgentIds ?? []).filter((id) => id !== req.hostAgentId)
    const team = repo.create({
      name: req.name,
      ...(req.description !== undefined ? { description: req.description } : {}),
      hostAgentId: req.hostAgentId,
      memberAgentIds: memberIds,
      ...(req.maxDepth !== undefined ? { maxDepth: req.maxDepth } : {}),
      ...(req.allowNesting !== undefined ? { allowNesting: req.allowNesting } : {}),
      ...(req.prompt !== undefined ? { prompt: req.prompt } : {}),
      ...(req.enabled !== undefined ? { enabled: req.enabled } : {}),
      ...(req.metadata !== undefined ? { metadata: req.metadata } : {}),
      ...(discussionSettings.maxDiscussionRounds !== undefined
        ? { maxDiscussionRounds: discussionSettings.maxDiscussionRounds }
        : {}),
      ...(discussionSettings.enablePeerMessaging !== undefined
        ? { enablePeerMessaging: discussionSettings.enablePeerMessaging }
        : {}),
    })
    pushConfigChanged('team', 'create', team.id)
    return { team: toManagedTeam(team) }
  })

  typedIpcHandle('team:update-def', async (req) => {
    const repo = new TeamDefinitionRepository(getDatabase())
    const discussionSettings = req as typeof req & {
      maxDiscussionRounds?: number
      enablePeerMessaging?: boolean
    }
    const existing = repo.get(req.id)
    if (existing == null) throw new Error(`Team ${req.id} not found`)
    // 解析新 host / members 后剔除 host 重叠
    const nextHost = req.hostAgentId ?? existing.hostAgentId
    let nextMembers: string[] | undefined
    if (req.memberAgentIds !== undefined) {
      nextMembers = req.memberAgentIds.filter((id) => id !== nextHost)
    } else if (req.hostAgentId !== undefined && req.hostAgentId !== existing.hostAgentId) {
      // 仅改 host 时也要把新 host 从原成员中移除
      nextMembers = existing.memberAgentIds.filter((id) => id !== nextHost)
    }
    const team = repo.update(req.id, {
      ...(req.name !== undefined ? { name: req.name } : {}),
      ...(req.description !== undefined ? { description: req.description } : {}),
      ...(req.hostAgentId !== undefined ? { hostAgentId: req.hostAgentId } : {}),
      ...(nextMembers !== undefined ? { memberAgentIds: nextMembers } : {}),
      ...(req.maxDepth !== undefined ? { maxDepth: req.maxDepth } : {}),
      ...(req.allowNesting !== undefined ? { allowNesting: req.allowNesting } : {}),
      ...(req.prompt !== undefined ? { prompt: req.prompt } : {}),
      ...(req.enabled !== undefined ? { enabled: req.enabled } : {}),
      ...(req.metadata !== undefined ? { metadata: req.metadata } : {}),
      ...(discussionSettings.maxDiscussionRounds !== undefined
        ? { maxDiscussionRounds: discussionSettings.maxDiscussionRounds }
        : {}),
      ...(discussionSettings.enablePeerMessaging !== undefined
        ? { enablePeerMessaging: discussionSettings.enablePeerMessaging }
        : {}),
    })
    if (team == null) throw new Error(`Team ${req.id} not found after update`)
    pushConfigChanged('team', 'update', team.id)
    return { team: toManagedTeam(team) }
  })

  typedIpcHandle('team:delete-def', async (req) => {
    const repo = new TeamDefinitionRepository(getDatabase())
    const existing = repo.get(req.id)
    if (existing == null) return { deleted: false }
    if (existing.builtIn) throw new Error('内置团队不可删除，可在编辑面板停用或修改配置')
    const deleted = repo.delete(req.id)
    if (deleted) pushConfigChanged('team', 'delete', req.id)
    return { deleted }
  })

  // ─── Workflow Handlers ────────────────────────────────────────────────

  typedIpcHandle('workflow:list', async (req) => {
    const workflows = getWorkflowRepository()
      .list({
        ...(req.scope !== undefined ? { scope: req.scope } : {}),
        ...(req.includeArchived !== undefined ? { includeArchived: req.includeArchived } : {}),
      })
      .map(toWorkflowItem)
    return { workflows }
  })

  typedIpcHandle('workflow:get', async (req) => {
    const workflow = getWorkflowRepository().get(req.id)
    return { workflow: workflow != null ? toWorkflowItem(workflow) : null }
  })

  // 保存闸门（形状白名单 + 未知类型/环/条件引用）在 ./workflow-graph-guard.ts，
  // 与团队资产安装共用同一实现，便于集成测试直调同一闸门。
  typedIpcHandle('workflow:create', async (req) => {
    const { graph, ...fields } = req
    assertWorkflowGraphSchema(graph)
    assertWorkflowGraphValid(graph)
    const workflow = getWorkflowRepository().create({
      ...fields,
      ...(graph !== undefined ? { graph: graph as unknown as Record<string, unknown> } : {}),
    })
    return { workflow: toWorkflowItem(workflow) }
  })

  typedIpcHandle('workflow:update', async (req) => {
    const { id, graph, ...fields } = req
    assertWorkflowGraphSchema(graph)
    assertWorkflowGraphValid(graph)
    const workflow = getWorkflowRepository().update(id, {
      ...fields,
      ...(graph !== undefined ? { graph: graph as unknown as Record<string, unknown> } : {}),
    })
    if (workflow == null) throw new Error(`Workflow not found: ${id}`)
    return { workflow: toWorkflowItem(workflow) }
  })

  typedIpcHandle('workflow:delete', async (req) => {
    // 引用守卫在仓储层强制执行（方案 §8.2）：Agent 绑定、会话挂载、可恢复
    // Run、已安装 Bundle 任一存在都拒绝；不静默解除任何 Agent/会话绑定。
    try {
      const deleted = getWorkflowRepository().delete(req.id)
      return { deleted, blockedReason: null }
    } catch (error) {
      if (error instanceof WorkflowReferenceGuardError) {
        return { deleted: false, blockedReason: toWorkflowBlockedReason(error) }
      }
      throw error
    }
  })

  // ─── Skill Registry Handlers (Skill Store) ─────────────────────────────

  typedIpcHandle('skill-registry:list', async (_req) => {
    const registries = getSkillRegistryService().listRegistries()
    return { registries }
  })

  typedIpcHandle('skill-registry:update', async (req) => {
    log.info(`skill-registry:update requested, id=${req.id}`)
    const fields: { enabled?: boolean; configJson?: string } = {}
    if (req.enabled !== undefined) fields.enabled = req.enabled
    if (req.configJson !== undefined) fields.configJson = req.configJson
    const registry = getSkillRegistryService().updateRegistry(req.id, fields)
    return { registry }
  })

  typedIpcHandle('skill-registry:search', async (req) => {
    log.info(
      `skill-registry:search requested, query="${req.query}", registryId=${req.registryId ?? 'all'}`,
    )
    return getSkillRegistryService().search(req)
  })

  typedIpcHandle('skill-registry:featured', async (req) => {
    log.info(`skill-registry:featured requested, registryId=${req.registryId ?? 'all'}`)
    const skills = await getSkillRegistryService().featured(req)
    return { skills }
  })

  typedIpcHandle('skill-registry:install', async (req) => {
    log.info(
      `skill-registry:install requested, remoteSkillId=${req.remoteSkillId}, registryId=${req.registryId}`,
    )
    const skill = await getSkillRegistryService().install(req)
    return { skill }
  })

  typedIpcHandle('skill-registry:uninstall', async (req) => {
    log.info(`skill-registry:uninstall requested, localSkillId=${req.localSkillId}`)
    const success = getSkillRegistryService().uninstall(req.localSkillId)
    return { success }
  })

  typedIpcHandle('skill-registry:categories', async (req) => {
    log.info(`skill-registry:categories requested, registryId=${req.registryId}`)
    const categories = await getSkillRegistryService().categories(req.registryId)
    return { categories }
  })

  // ─── Team Registry Handlers（团队 Nacos 注册中心：配置 + 技能/MCP 推拉，M1/M2） ─────
  // 领域通道在 registerTeamRegistryIpc.ts（本文件超 3000 行红线，不再内联加码）；
  // 服务单例留在本文件（getSkillRegistryService 也被技能市场等其他通道复用）。
  registerTeamRegistryIpc({
    getTeamRegistryService,
    getSkillRegistryService,
    getTeamMcpService,
  })

  // ─── Team Registry 信封资产（工作流/Agent/子应用 推拉，M3/M4） ──────────
  // 放在 team-registry handler 块之后：图校验与 workflow:create/update 共用同一实现
  registerTeamAssetIpc({
    assertWorkflowGraphValid,
    refreshAgentRuntime: (agentId, prompt, skillIds, disabledSkillIds) => {
      const composition = getRuntimeCompositionService()
      if (prompt.trim().length > 0) {
        composition.updatePromptConfig('agent', agentId, { enabled: true, content: prompt })
      }
      if (skillIds.length > 0 || disabledSkillIds.length > 0) {
        composition.updateSkillConfig('agent', agentId, skillIds, disabledSkillIds)
      }
    },
    pushConfigChanged,
  })
  // ─── Installable Skill Catalog（内置可安装技能卡片） ───────────────────

  typedIpcHandle('skill:list-installable', async () => {
    const items = getSkillRegistryService().listInstallableCatalog()
    return { items }
  })

  typedIpcHandle('skill:install-status', async () => ({
    installations: [...skillInstallStatusByKey.values()].sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt),
    ),
  }))

  typedIpcHandle('skill:install-catalog', async (req) => {
    log.info(`skill:install-catalog requested, slug=${req.slug}`)
    const service = getSkillRegistryService()
    updateSkillInstallProgress('catalog', req.slug, 0, 0)
    try {
      // 用 catalog 条目的 slug 作为进度推送标识；主→渲染流式推送下载进度
      const skill = await service.installFromCatalog(req.slug, (downloaded, total) => {
        updateSkillInstallProgress('catalog', req.slug, downloaded, total)
        pushStreamEvent('stream:skill:install-progress', {
          slug: req.slug,
          source: 'catalog',
          downloaded,
          total,
        })
      })
      const existing = skillInstallStatusByKey.get(skillInstallStatusKey('catalog', req.slug))
      setSkillInstallStatus({
        slug: req.slug,
        source: 'catalog',
        state: 'installed',
        downloaded: existing?.downloaded ?? 0,
        total: existing?.total ?? 0,
        updatedAt: new Date().toISOString(),
        skillId: skill.id,
        skillName: skill.name,
      })
      // 安装完成后查回 postInstallHint
      const item = service.listInstallableCatalog().find((it) => it.slug === req.slug)
      return item?.postInstallHint != null
        ? { skill, postInstallHint: item.postInstallHint }
        : { skill }
    } catch (err) {
      const existing = skillInstallStatusByKey.get(skillInstallStatusKey('catalog', req.slug))
      setSkillInstallStatus({
        slug: req.slug,
        source: 'catalog',
        state: 'failed',
        downloaded: existing?.downloaded ?? 0,
        total: existing?.total ?? 0,
        updatedAt: new Date().toISOString(),
        error: err instanceof Error ? err.message : String(err),
      })
      throw err
    }
  })

  typedIpcHandle('skill:uninstall-catalog', async (req) => {
    log.info(`skill:uninstall-catalog requested, slug=${req.slug}`)
    const success = getSkillRegistryService().uninstallFromCatalog(req.slug)
    return { success }
  })

  typedIpcHandle('skill:install-remote', async (req) => {
    log.info(`skill:install-remote requested, registryId=${req.registryId}, slug=${req.slug}`)
    if (req.registryId !== 'skillhub') {
      throw new Error(`Remote install not supported for registry: ${req.registryId}`)
    }
    const service = getSkillRegistryService()
    updateSkillInstallProgress('skillhub', req.slug, 0, 0)
    try {
      // 复用与 catalog 相同的进度流通道（payload 按 slug 标识），前端沿用同一套消费逻辑
      const skill = await service.installFromSkillHub(req.slug, (downloaded, total) => {
        updateSkillInstallProgress('skillhub', req.slug, downloaded, total)
        pushStreamEvent('stream:skill:install-progress', {
          slug: req.slug,
          source: 'skillhub',
          downloaded,
          total,
        })
      })
      const existing = skillInstallStatusByKey.get(skillInstallStatusKey('skillhub', req.slug))
      setSkillInstallStatus({
        slug: req.slug,
        source: 'skillhub',
        state: 'installed',
        downloaded: existing?.downloaded ?? 0,
        total: existing?.total ?? 0,
        updatedAt: new Date().toISOString(),
        skillId: skill.id,
        skillName: skill.name,
      })
      return { skill }
    } catch (err) {
      const existing = skillInstallStatusByKey.get(skillInstallStatusKey('skillhub', req.slug))
      setSkillInstallStatus({
        slug: req.slug,
        source: 'skillhub',
        state: 'failed',
        downloaded: existing?.downloaded ?? 0,
        total: existing?.total ?? 0,
        updatedAt: new Date().toISOString(),
        error: err instanceof Error ? err.message : String(err),
      })
      throw err
    }
  })

  typedIpcHandle('skill:import-file', async (req) => {
    log.info(`skill:import-file requested, filePath=${req.filePath}`)
    const skill = getSkillService().importFile(req.filePath)
    return { skill }
  })

  typedIpcHandle('skill:import-directory', async (req) => {
    const skill = getSkillService().importLocalDirectory(req.directoryPath, req.source)
    return { skills: [skill], failed: 0 }
  })

  typedIpcHandle('skill:import-batch-local', async (req) => {
    log.info(`skill:import-batch-local requested, count=${req.candidates.length}`)
    const result = getSkillService().importBatchLocal(req.candidates)
    return result
  })

  // ─── App Skills Manager Handlers ─────────────────────────────────────────

  typedIpcHandle('skill:install-to-app', async (req) => {
    log.info(`skill:install-to-app requested, sourcePath=${req.sourcePath}`)
    const manager = getAppSkillsManager()
    const destPath = manager.installSkill(req.sourcePath)
    // 安装后自动注册到数据库
    const svc = getSkillService()
    const skill = svc.importLocalDirectory(destPath, 'custom')
    return { skill, destPath }
  })

  typedIpcHandle('skill:uninstall-from-app', async (req) => {
    log.info(`skill:uninstall-from-app requested, name=${req.name}`)
    const manager = getAppSkillsManager()
    const success = manager.uninstallSkill(req.name)
    return { success }
  })

  typedIpcHandle('skill:link', async (req) => {
    log.info(`skill:link requested, targetPath=${req.targetPath}, name=${req.name}`)
    const manager = getAppSkillsManager()
    const linkPath = manager.linkSkill(req.targetPath, req.name)
    // 链接后自动注册到数据库
    const svc = getSkillService()
    const skill = svc.importLocalDirectory(linkPath, 'linked')
    return { skill, linkPath }
  })

  typedIpcHandle('skill:unlink', async (req) => {
    log.info(`skill:unlink requested, name=${req.name}`)
    const manager = getAppSkillsManager()
    const success = manager.unlinkSkill(req.name)
    return { success }
  })

  typedIpcHandle('skill:app-paths', async () => {
    const manager = getAppSkillsManager()
    return {
      bundledDir: manager.bundledDir,
      userDir: manager.userDir,
      linksDir: manager.linksDir,
      bundledSkills: manager.listBundledSkillNames(),
      userSkills: manager.listUserSkillNames(),
      linkedSkills: manager.listLinkedSkillNames(),
    }
  })

  // ─── Command Handlers ───────────────────────────────────────────────────────

  typedIpcHandle('command:execute', async (req) => {
    log.info(
      `command:execute requested, sessionId=${req.sessionId}, messageLength=${req.message.length}`,
    )
    const cmdResult = await getSessionService().executeCommandAsEvents(req)
    if (!cmdResult.isCommand) {
      return { success: false, forwardToAgent: false }
    }
    if (cmdResult.forwardToAgent) {
      return { success: true, forwardToAgent: true }
    }
    const { session } = await getSessionService().updateSession({ sessionId: req.sessionId })
    return {
      success: true,
      forwardToAgent: false,
      inChat: true,
      started: cmdResult.started ?? false,
      ...(cmdResult.queued === true ? { queued: true } : {}),
      session,
    }
  })

  typedIpcHandle('command:list', async (req) => {
    // 顺带增量发现宿主机新技能（节流），命令面板无需重启即可看到新软链技能
    refreshHostSkillsIncrementally()
    const commands = getSessionService().listCommands(req.sessionId)
    return { commands }
  })

  typedIpcHandle('command:parse', async (req) => {
    if (!isCommand(req.message)) return { isCommand: false }
    const parsed = parseCommand(req.message)
    if (parsed == null) return { isCommand: false }
    const response: CommandParseResponse = {
      isCommand: true,
      name: parsed.name,
      args: parsed.args,
      flags: parsed.flags,
      targets: parsed.targets,
    }
    if (parsed.subcommand != null) response.subcommand = parsed.subcommand
    if (parsed.freeText != null) response.freeText = parsed.freeText
    return response
  })

  // ─── Memory Handlers（记忆系统 V2）─────────────────────────────────────────

  const toMemoryDto = (r: MemoryEntryRow): MemoryEntry => ({
    id: r.id,
    scope: r.scope,
    scopeRef: r.scope_ref,
    type: r.type,
    name: r.name,
    description: r.description,
    confidence: r.confidence,
    hitCount: r.hit_count,
    lastHitAt: r.last_hit_at,
    sourceSessionId: r.source_session_id,
    archived: r.archived === 1,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    validFrom: r.valid_from,
    invalidAt: r.invalid_at,
    supersededBy: r.superseded_by,
    version: r.version,
    authorRole: r.author_role,
    evidenceStatus: r.evidence_status,
    // 【P2-D】migration 107 来源归因明细透传（旧库行可能为 null，DTO 可选字段兼容）
    sourceEventId: r.source_event_id,
    sourceTurnId: r.source_turn_id,
    authorAgentId: r.author_agent_id,
    extractionKind: r.extraction_kind,
    extractionModel: r.extraction_model,
    validUntil: r.valid_until,
    validUntilMeta: r.valid_until_meta,
  })

  let _memoryStore: MemoryStoreService | null = null
  const getMemoryStore = (workspaceRootPath?: string): MemoryStoreService => {
    // project scope 需 workspaceRootPath → per-request 构造（每个 workspace 不同，不缓存）
    if (workspaceRootPath != null) return new MemoryStoreService(undefined, workspaceRootPath)
    // user/agent scope 用 appHomeDir（~/.spark-agent）→ 缓存单例
    if (_memoryStore == null) _memoryStore = new MemoryStoreService()
    return _memoryStore
  }

  // S1B.4：生命周期协调服务（删除/归档唯一收敛入口）+ 重启恢复。
  // 文件清理按行内绝对 file_path 直删；投影刷新与归档写回按 scope 解析
  // store（project scope → per-workspace，user/agent → appHomeDir 单例）
  let _memoryLifecycle: MemoryLifecycleService | null = null
  let _memoryLifecycleResumed = false
  const getMemoryLifecycleService = (): MemoryLifecycleService => {
    if (_memoryLifecycle == null) {
      _memoryLifecycle = new MemoryLifecycleService(
        new MemoryRepository(getDatabase()),
        getMemoryStore(),
        new MemoryOperationRepository(getDatabase()),
        new MemoryRevisionRepository(getDatabase()),
        (scope, scopeRef) => getMemoryStore(resolveWorkspaceRootPath(scope, scopeRef)),
      )
    }
    // 首次使用时恢复中断的生命周期操作（fire-and-forget，不阻塞本次请求）
    if (!_memoryLifecycleResumed) {
      _memoryLifecycleResumed = true
      void _memoryLifecycle.resumeUnfinished().catch((err) => {
        log.warn(
          `memory lifecycle resume failed (non-fatal): ${err instanceof Error ? err.message : String(err)}`,
        )
      })
    }
    return _memoryLifecycle
  }
  // S2.3：候选确认服务（ELEVATE 晋级唯一确认入口，仅本 IPC 可达 —— N12）
  let _memoryCandidateService: MemoryCandidateService | null = null
  const getMemoryCandidateService = (): MemoryCandidateService => {
    if (_memoryCandidateService == null) {
      const repo = new MemoryRepository(getDatabase())
      _memoryCandidateService = new MemoryCandidateService(
        new MemoryCandidateRepository(getDatabase()),
        new MemoryCommitService(repo, getMemoryStore()),
        repo,
        new MemoryRevisionRepository(getDatabase()),
        getMemoryStore(),
        // 【审查修复】漏传 entityRepo 会导致候选携带的实体在确认晋级后不落库
        //（旧 ELEVATE 路径有实体落库，不能在确认入口退化）
        new MemoryEntityRepository(getDatabase()),
        // 【审查修复 F1】project scope 候选的正文文件在 workspace 目录下——
        // 注入 scope 感知 store 工厂（与 lifecycle 服务同构），缺省 appHome
        // 单例会让 project 候选确认必失败（store 抛 VALIDATION_FAILED）
        (scope, scopeRef) => getMemoryStore(resolveWorkspaceRootPath(scope, scopeRef)),
      )
    }
    return _memoryCandidateService
  }

  /** project scope 时按 workspaceId 查 root_path；user/agent 返回 undefined */
  const resolveWorkspaceRootPath = (scope: string, scopeRef: string | null): string | undefined => {
    if (scope === 'project' && scopeRef != null && scopeRef.length > 0) {
      const ws = new WorkspaceRepository(getDatabase()).get(scopeRef)
      return ws?.root_path
    }
    return undefined
  }

  // ─── Dream（AutoDream 梦境整理，todo/2026-10-10）──────────────────────────
  // 编排器单例：会话控制适配 SessionService；提案执行复用记忆候选管线单例。
  let _dreamOrchestrationService: DreamOrchestrationService | null = null
  const getDreamOrchestrationService = (): DreamOrchestrationService => {
    if (_dreamOrchestrationService == null) {
      const sessionService = getSessionService()
      const memoryRepo = new MemoryRepository(getDatabase())
      const settings = getSettingsService()
      const stateStore = new DreamRunStateStore({
        settingsGet: (category, key) => settings.get(category, key),
        settingsSet: (category, key, value) => {
          settings.set(category, key, value)
        },
      })
      const memorySink = new DreamMemoryProposalSink({
        candidateRepo: new MemoryCandidateRepository(getDatabase()),
        candidateService: getMemoryCandidateService(),
        memoryRepo,
      })
      // wiki 轨提案执行器：复用 wiki 服务栈工厂（与 wiki IPC 同一装配保证写入原语一致）
      const wikiStack = createWikiServiceStack({
        db: getDatabase(),
        settingsGet: (category, key) => settings.get(category, key),
      })
      const wikiSink = new DreamWikiProposalSink({
        candidateService: wikiStack.candidateService,
        candidateRepo: wikiStack.candidateRepo,
        spaceRepo: wikiStack.spaceRepo,
        pageRepo: wikiStack.pageRepo,
      })
      _dreamOrchestrationService = new DreamOrchestrationService({
        stateStore,
        // 提案审计落表（dream_audit，migration 120）：与 dream-audit 日志行双写，
        // 供设置页「提案明细」与历史运行追溯——被拒提案不再只活在日志里。
        auditSink: new DreamAuditRepository(getDatabase()),
        settingsGet: (category, key) => settings.get(category, key),
        resolveDefaultRuntime: async () => {
          const runtime = await resolveScheduledTaskRuntime({ agentId: null, modelId: null })
          return {
            providerProfileId: runtime.providerProfileId,
            ...(runtime.modelId != null ? { modelId: runtime.modelId } : {}),
          }
        },
        memorySink,
        wikiSink,
        sessionControl: {
          // 【安全纵深】梦境会话无人值守：写入只应走提案通道（最终消息 JSON 块），
          // 会话本身不该有免批准的写工具。createSession 缺省回落默认 Agent 的权限
          // 档——若用户默认 Agent 配了 bypass/auto-edits 类档位，梦境将带着完整
          // 工具面免批准跑 20 分钟；这里强制降级到所属引擎的最保守档。
          createSession: async (p) => {
            const r = await sessionService.createSession({
              ...p,
              permissionMode: dreamSafePermissionMode(),
            })
            return { sessionId: r.sessionId }
          },
          submitTurn: (p) =>
            sessionService.submitTurn({
              sessionId: p.sessionId,
              message: p.message,
              ...(p.providerProfileId != null ? { providerProfileId: p.providerProfileId } : {}),
              ...(p.modelId != null ? { modelId: p.modelId } : {}),
            }),
          patchSessionMetadata: (sessionId, metadata) => {
            new SessionRepository(getDatabase()).patchMetadata(sessionId, metadata)
          },
          getHistory: (p) => sessionService.getHistory(p),
          cancelTurn: (sessionId) => sessionService.cancelTurn(sessionId),
          deleteSession: (sessionId) => sessionService.deleteSession(sessionId),
        },
      })
      // 状态变化 → 渲染端广播（设置页状态条 / dreaming 指示刷新）
      _dreamOrchestrationService.onChange((state) => {
        pushStreamEvent('stream:dream:changed', state)
      })
      // /dream 斜杠命令接线（无门控手动触发，计划 §8.3）
      sessionService.setCommandDreamRunner((track) => {
        const r = _dreamOrchestrationService?.runDream(track, 'manual')
        if (r == null) return { ok: false, message: '梦境引擎未就绪' }
        return r.ok
          ? { ok: true, message: '已启动', runId: r.runId }
          : { ok: false, message: r.message }
      })
    }
    return _dreamOrchestrationService
  }

  typedIpcHandle('dream:run', async (req) => {
    const service = getDreamOrchestrationService()
    const r = service.runDream(req.track, req.trigger ?? 'manual')
    return r.ok
      ? { ok: true, runId: r.runId, message: '梦境整理已启动' }
      : { ok: false, message: r.message }
  })

  typedIpcHandle('dream:get-state', async (req) => {
    const service = getDreamOrchestrationService()
    return {
      state: service.getState(req.track),
      report: service.getReport(req.track),
    }
  })

  typedIpcHandle('dream:cancel', async (req) => {
    const service = getDreamOrchestrationService()
    return service.cancel(req.track)
  })

  // 提案审计查询（设置页「查看明细」弹层数据源；dream_audit 表由 migration 120
  // 建立且随启动迁移执行——异常缺失时仓储抛错，由前端以错误态兜底展示）
  typedIpcHandle('dream:get-audit-runs', async (req) => {
    const repo = new DreamAuditRepository(getDatabase())
    const limit = Math.max(1, Math.min(100, req.limit ?? 20))
    const runs = repo.listRuns(limit, req.track)
    return {
      runs: runs.map((r) => ({
        runId: r.runId,
        track: r.track,
        startedAt: r.startedAt,
        endedAt: r.endedAt,
        counts: {
          proposals: r.proposals,
          autoApplied: r.autoApplied,
          pendingReview: r.pendingReview,
          rejectedInvalid: r.rejectedInvalid,
          droppedByLimit: r.droppedByLimit,
        },
      })),
    }
  })

  typedIpcHandle('dream:get-audit', async (req) => {
    const repo = new DreamAuditRepository(getDatabase())
    return { rows: repo.listByRun(req.runId) }
  })

  /**
   * 【AutoDream S3】两轨定时任务对齐（幂等）：读各轨 dream 配置，与固定 id 的
   * ScheduledTask 行比对后建/改/删。调用时机：应用启动（定时调度器启动后）与
   * dream 设置键变更（settings:set 分支）。任务行在 ScheduledTasksView 可见，
   * 用户在任务页的改删会在下一次对齐时被配置收敛回来（配置页是唯一事实源）。
   */
  function readDreamScheduleConfig(track: 'memory' | 'wiki'): {
    active: boolean
    triggerType: 'interval' | 'cron'
    intervalSeconds: number | null
    cronExpression: string | null
  } {
    const settings = getSettingsService()
    const category = track === 'memory' ? 'memory' : 'wiki'
    const get = (key: string): unknown => settings.get(category, key)
    const triggerRaw =
      track === 'memory' ? get('dreamScheduleTrigger') : get('dream/scheduleTrigger')
    const enabled =
      track === 'memory' ? get('dreamEnabled') === true : get('dream/enabled') === true
    const trigger =
      triggerRaw === 'interval' || triggerRaw === 'cron' ? triggerRaw : ('off' as const)
    if (!enabled || trigger === 'off') {
      return { active: false, triggerType: 'interval', intervalSeconds: null, cronExpression: null }
    }
    if (trigger === 'cron') {
      // 两轨统一 null 兜底：未设置时 String(undefined) 会产出字面量 'undefined'，
      // 被非空判定误认为合法 cron 表达式并创建非法任务行。
      const cronRaw = track === 'memory' ? get('dreamScheduleCron') : get('dream/scheduleCron')
      const cron = (cronRaw == null ? '' : String(cronRaw)).trim()
      if (cron.length === 0) {
        return { active: false, triggerType: 'cron', intervalSeconds: null, cronExpression: null }
      }
      // 非法表达式不落库为永不触发的任务行（UI 校验为主，此处兜底旧数据/直改库）：
      // 回落默认 24h 间隔保持整理活着，而非静默停摆。
      if (!isValidCronExpression(cron)) {
        log.warn(
          `dream schedule (track=${track}): invalid cron expression "${cron}", falling back to 1440min interval`,
        )
        return {
          active: true,
          triggerType: 'interval',
          intervalSeconds: 1440 * 60,
          cronExpression: null,
        }
      }
      return {
        active: true,
        triggerType: 'cron',
        intervalSeconds: null,
        cronExpression: cron,
      }
    }
    const minutesRaw =
      track === 'memory'
        ? get('dreamScheduleIntervalMinutes')
        : get('dream/scheduleIntervalMinutes')
    const minutes = typeof minutesRaw === 'number' && minutesRaw > 0 ? Math.floor(minutesRaw) : 1440
    return {
      active: true,
      triggerType: 'interval',
      intervalSeconds: minutes * 60,
      cronExpression: null,
    }
  }

  function ensureDreamSchedules(): void {
    try {
      const taskService = getScheduledTaskService()
      for (const track of ['memory', 'wiki'] as const) {
        const taskId = `dream-schedule-${track}`
        const cfg = readDreamScheduleConfig(track)
        const existing = taskService.getTask(taskId)
        if (!cfg.active) {
          if (existing != null) taskService.deleteTask(taskId)
          continue
        }
        const desired = {
          trigger_type: cfg.triggerType,
          interval_seconds: cfg.intervalSeconds,
          cron_expression: cfg.cronExpression,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          // enabled 纳入收敛：任务页手动禁用的 dream 行在对齐时恢复（配置页是
          // 唯一事实源——删除会重建、禁用同理，否则调度静默停摆且 UI 无感知）
          enabled: 1,
        } as Record<string, unknown>
        if (existing == null) {
          taskService.createTask({
            id: taskId,
            name: `梦境整理 · ${track === 'memory' ? '记忆轨' : '知识库轨'}`,
            description:
              'AutoDream 自动整理任务（由梦境整理配置驱动；配置入口：设置 → 记忆/知识库 → 梦境整理）',
            enabled: 1,
            paused_by_archive: 0,
            scope: 'global',
            session_id: null,
            skip_if_session_running: 0,
            continue_on_error: 1,
            trigger_type: cfg.triggerType,
            interval_seconds: cfg.intervalSeconds,
            cron_expression: cfg.cronExpression,
            run_at: null,
            timezone: desired.timezone as string,
            start_at: null,
            end_at: null,
            max_executions: 0,
            agent_id: null,
            team_id: null,
            model_id: null,
            workspace_id: null,
            prompt_template: dreamTaskPrompt(track),
            permission_mode: 'auto',
            permission_profile_id: null,
            timeout_seconds: 60 * 25,
            max_retries: 0,
            retry_delay_seconds: 60,
            retry_backoff: 'fixed',
            notifications: '[]',
            concurrency_policy: 'skip',
            tags: JSON.stringify([DREAM_TASK_TAG, dreamTaskTrackTag(track)]),
            history_retention_days: 14,
          })
          log.info(`dream schedule created: ${track} (${cfg.triggerType})`)
        } else {
          // 调度四字段 + enabled 全部一致时跳过 updateTask：updateTask 携带
          // trigger 字段会重算 next_run_at（interval = now + 整周期），任意 dream
          // 设置键变更都触发对齐——不比对就会把倒计时反复推满一个周期
          // （记忆轨 Slider 逐档持久化会放大为几十次写库 + 调度推后）。
          const unchanged =
            existing.triggerType === cfg.triggerType &&
            existing.intervalSeconds === cfg.intervalSeconds &&
            (existing.cronExpression ?? null) === cfg.cronExpression &&
            existing.enabled === true
          if (!unchanged) {
            taskService.updateTask(taskId, desired)
          }
        }
      }
    } catch (err) {
      log.warn(
        `ensureDreamSchedules failed (non-fatal): ${err instanceof Error ? err.message : String(err)}`,
      )
    }
  }

  // 模块级桥（ensureDreamSchedulesAsync）：registerAllIpcHandlers 执行到此装配
  ensureDreamSchedulesBridge.fn = () => {
    // 先触发编排器装配（内含 /dream 命令接线），再对齐任务行
    void getDreamOrchestrationService()
    ensureDreamSchedules()
  }

  // 模块级桥（scheduledTaskExecutor 的 dream 分发）：定时触发转发进编排器
  dreamScheduledRunnerBridge.fn = (track) =>
    getDreamOrchestrationService().runDream(track, 'schedule')

  typedIpcHandle('memory:list', async (req) => {
    const repo = new MemoryRepository(getDatabase())
    const scope: MemoryScope = req.scope ?? 'user'
    const scopeRef =
      typeof req.scopeRef === 'string' && req.scopeRef.trim() !== '' ? req.scopeRef.trim() : null
    const entries = repo.listByScope(scope, scopeRef, {
      ...(req.type != null ? { type: req.type } : {}),
      includeArchived: req.includeArchived ?? false,
      includeInvalid: req.includeInvalid ?? false,
      matchAnyScopeRef: scope !== 'user' && scopeRef == null,
    })
    return { entries: entries.map(toMemoryDto) }
  })

  typedIpcHandle('memory:get', async (req) => {
    const repo = new MemoryRepository(getDatabase())
    const entry = repo.getById(req.id)
    let body = ''
    if (entry != null) {
      try {
        body = await getMemoryStore().readFile(entry.file_path)
      } catch {
        body = ''
      }
    }
    return { entry: entry != null ? toMemoryDto(entry) : null, body }
  })

  typedIpcHandle('memory:create', async (req) => {
    log.info(`memory:create requested, scope=${req.scope}, name=${req.name}`)
    const db = getDatabase()
    const repo = new MemoryRepository(db)
    const entityRepo = new MemoryEntityRepository(db)
    const settingsRepo = new SettingsRepository(db)
    const settingsGet = (c: string, k: string) => settingsRepo.get(c, k)
    // manualWrite 走去重/配额/敏感词闸门（跳过置信度/演化）
    const writer = new MemoryWriterService(
      repo,
      getMemoryStore(resolveWorkspaceRootPath(req.scope, req.scopeRef)),
      settingsGet,
      async () => '[]',
      null,
      entityRepo,
    )
    const row = await writer.manualWrite({
      scope: req.scope,
      type: req.type,
      name: req.name,
      description: req.description,
      body: req.body,
      scopeRef: req.scopeRef,
      ...(req.entities != null ? { entities: req.entities } : {}),
      // 【S2.6 / N5】有效期透传（manualWrite 内规范化，非法输入结构化拒绝）
      ...(req.validUntil != null && req.validUntil.trim() !== ''
        ? {
            validUntil: {
              validUntil: req.validUntil,
              precision: req.validUntilPrecision ?? 'date',
              ...(req.validUntilTimezone != null ? { timezone: req.validUntilTimezone } : {}),
            },
          }
        : {}),
    })
    if (req.entities != null && req.entities.length > 0) {
      try {
        entityRepo.upsertEntitiesForMemory(row.id, req.scope, req.scopeRef, req.entities)
      } catch (err) {
        log.warn(
          `memory:create entity persist failed (non-fatal): ${err instanceof Error ? err.message : String(err)}`,
        )
      }
    }
    return { entry: toMemoryDto(row) }
  })

  typedIpcHandle('memory:update', async (req) => {
    log.info(
      `memory:update requested, id=${req.id}` +
        `${req.expectedVersion != null ? ` (CAS v${req.expectedVersion})` : ''}`,
    )
    const repo = new MemoryRepository(getDatabase())
    const existing = repo.getById(req.id)
    if (existing == null)
      throw new SparkError('NOT_FOUND', `记忆不存在：${req.id}（可能已被删除或归档）。`)

    // 【S2.4 统一写入不变量】入口 3 敏感内容闸门：正文/描述编辑不得绕过
    //（与入口 1/2/4/5 同一防线；手工输入不套自动抽取的日期/置信规则）
    if (isMemorySensitive(req.description ?? '', req.body ?? '')) {
      throw new SparkError(
        'VALIDATION_FAILED',
        '记忆内容含敏感信息（疑似密钥/凭证），已被拒绝保存。请去掉敏感内容后重试。',
      )
    }

    let bodyForUpdate: string | undefined
    if (req.body != null) {
      bodyForUpdate = req.body
    } else if (req.description != null) {
      // 【S1A.3】description-only 编辑（未传 body）：从当前权威文件读正文一并传入，
      // 防止 repo.update 因文本变更缺 body 而 fail-loud（E4 修复后该形态被拒绝）。
      // 文件缺失时明确失败 —— 不允许"描述已改但正文检索丢失"的静默降级。
      const store = getMemoryStore(resolveWorkspaceRootPath(existing.scope, existing.scope_ref))
      try {
        bodyForUpdate = await store.readFile(existing.file_path)
      } catch (err) {
        throw new SparkError(
          'VALIDATION_FAILED',
          `记忆正文文件缺失或不可读（${existing.file_path}），无法安全更新描述。` +
            `请先在编辑框提供完整正文，或修复文件后重试。原始错误：${err instanceof Error ? err.message : String(err)}`,
        )
      }
    }

    // 【S2.4 / S1B.1 遗留收编】带 expectedVersion → 统一提交原语（先写文件后
    // CAS：版本失配不覆盖当前状态且恢复权威正文；同事务保留被覆盖版本进
    // revision 历史）。缺省 → 旧直写路径（未升级前端兼容，无 CAS）。
    if (req.expectedVersion != null) {
      if (existing.archived === 1 || existing.invalid_at != null) {
        throw new SparkError(
          'CONFLICT',
          `记忆已归档或失效（v${existing.version}），拒绝更新：${req.id}`,
        )
      }
      const store = getMemoryStore(resolveWorkspaceRootPath(existing.scope, existing.scope_ref))
      const committed = await new MemoryCommitService(repo, store).commitWrite({
        entryId: req.id,
        expectedVersion: req.expectedVersion,
        scope: existing.scope,
        scopeRef: existing.scope_ref,
        type: req.type ?? existing.type,
        name: existing.name,
        description: req.description ?? existing.description,
        confidence: existing.confidence,
        // 【审查修复 F9】纯 type-only 编辑（未传 body/description）同样需要正文
        // 走快照写——读失败 fail-loud 而非静默以空串落库（空正文会清空文件、
        // content_hash 变为 hash('')、revision 历史落空串，旧正文永久丢失；
        // 与上方 description-only 分支同一防线，不容"描述没改所以无所谓"的例外）
        body:
          bodyForUpdate ??
          (await store.readFile(existing.file_path).catch(() => {
            throw new SparkError(
              'VALIDATION_FAILED',
              `记忆正文文件缺失或不可读（${existing.file_path}），无法安全完成更新。` +
                `请先在编辑框提供完整正文，或修复文件后重试。`,
            )
          })),
      })
      if (!committed.ok) {
        if (committed.reason === 'version_conflict') {
          throw new SparkError(
            'CONFLICT',
            `版本冲突：该记忆已被其他修改更新到 v${committed.currentVersion ?? '?'}，` +
              `本次编辑基于 v${req.expectedVersion}。请刷新后重试（你的改动未保存）。`,
          )
        }
        throw new SparkError(
          'VALIDATION_FAILED',
          `更新失败（${committed.reason}）：${committed.message}`,
        )
      }
      return { entry: toMemoryDto(committed.row) }
    }

    if (req.body != null) {
      // 先写文件（事实来源），再更新 DB+FTS：writeFile 失败则整体中止（DB 维持旧状态，
      // 与 writer.updateEntry 契约一致——避免 DB 领先文件导致 recall 永久读不到正文）
      await getMemoryStore(resolveWorkspaceRootPath(existing.scope, existing.scope_ref)).writeFile({
        meta: {
          id: existing.id,
          scope: existing.scope,
          scopeRef: existing.scope_ref,
          type: req.type ?? existing.type,
          name: existing.name,
          description: req.description ?? existing.description,
          confidence: existing.confidence,
          createdAt: existing.created_at,
          updatedAt: Date.now(),
          hitCount: existing.hit_count,
          lastHitAt: existing.last_hit_at,
          sourceSessionId: existing.source_session_id,
          links: [],
          archived: existing.archived === 1,
        },
        body: req.body,
      })
    }
    const updated = repo.update(
      req.id,
      {
        ...(req.description != null ? { description: req.description } : {}),
        ...(req.type != null ? { type: req.type } : {}),
      },
      bodyForUpdate,
    )
    return { entry: toMemoryDto(updated) }
  })

  typedIpcHandle('memory:archive', async (req) => {
    log.info(`memory:archive requested, id=${req.id}`)
    // S1B.4：归档走生命周期协调（DB 屏障 + frontmatter 写回 + 投影刷新），
    // 状态机与失败重试见 memory-lifecycle.service.ts
    const result = await getMemoryLifecycleService().archiveEntry(req.id)
    return {
      ok: result.status !== 'blocked_locally',
      status: result.status,
      ...(result.operationId != null ? { operationId: result.operationId } : {}),
      ...(result.error != null ? { error: result.error } : {}),
    }
  })

  typedIpcHandle('memory:unarchive', async (req) => {
    log.info(`memory:unarchive requested, id=${req.id}`)
    // 【审查修复】恢复改走生命周期协调：repo.unarchive（清 archived 位 +
    // FTS 重建）之外，补齐 archive 侧的文件与投影副作用（frontmatter
    // archived:false 写回防旧 CLI 继续视为归档（E1 逆向）+ MEMORY.md 重刷），
    // 与 archiveEntry 两侧对称。幂等口径同 archive：目标不存在按成功处理。
    const result = await getMemoryLifecycleService().unarchiveEntry(req.id)
    return {
      ok: result.status !== 'blocked_locally',
      status: result.status === 'not_found' ? 'not_found' : 'complete',
      ...(result.error != null ? { error: result.error } : {}),
    }
  })

  typedIpcHandle('memory:delete', async (req) => {
    log.info(`memory:delete requested, id=${req.id}`)
    // S1B.4：删除走生命周期协调（DB 屏障 + 磁盘清理 + 投影刷新）
    const result = await getMemoryLifecycleService().deleteEntry(req.id)
    return {
      ok: result.status !== 'blocked_locally',
      status: result.status,
      ...(result.operationId != null ? { operationId: result.operationId } : {}),
      ...(result.error != null ? { error: result.error } : {}),
    }
  })

  // ─── S2.2：revision 历史 / 显式 supersede / retract ─────────────────
  // 历史查询是本机用户的管理入口（记忆面板），不经过会话 scope ——
  // E7 的越权防护针对会话侧 recall（bridge/MCP），管理面板即数据主体本人。

  typedIpcHandle('memory:history', async (req) => {
    log.info(`memory:history requested, id=${req.id}`)
    const db = getDatabase()
    const repo = new MemoryRepository(db)
    const revisionRepo = new MemoryRevisionRepository(db)
    const entry = repo.getById(req.id)
    if (entry == null) return { ok: false, error: `Memory not found: ${req.id}` }
    const revisions = revisionRepo.listRevisions(req.id)
    const derivationsFrom = revisionRepo.listDerivationsFrom(req.id)
    const derivationsOf = revisionRepo.listDerivationsOf(req.id)
    return {
      ok: true,
      entry: {
        id: entry.id,
        name: entry.name,
        scope: entry.scope,
        scopeRef: entry.scope_ref,
        type: entry.type,
        currentVersion: entry.version,
        invalidAt: entry.invalid_at,
        supersededBy: entry.superseded_by,
      },
      revisions: revisions.map((r) => ({
        version: r.version,
        name: r.name,
        description: r.description,
        body: r.body,
        confidence: r.confidence,
        authorRole: r.author_role,
        validFrom: r.valid_from,
        supersededAt: r.superseded_at,
        supersedeKind: r.supersede_kind,
        successorId: r.successor_id,
        note: r.note,
      })),
      derivationsFrom: derivationsFrom.map((d) => ({
        sourceId: d.source_id,
        derivedId: d.derived_id,
        kind: d.kind,
        createdAt: d.created_at,
      })),
      derivationsOf: derivationsOf.map((d) => ({
        sourceId: d.source_id,
        derivedId: d.derived_id,
        kind: d.kind,
        createdAt: d.created_at,
      })),
      coverage: buildRevisionCoverage(entry, revisions),
    }
  })

  typedIpcHandle('memory:supersede', async (req) => {
    log.info(`memory:supersede requested, oldId=${req.oldId} newId=${req.newId}`)
    const result = await getMemoryLifecycleService().supersedeEntry(req.oldId, req.newId, req.note)
    return {
      ok: result.ok,
      status: result.status,
      ...(result.error != null ? { error: result.error } : {}),
    }
  })

  typedIpcHandle('memory:retract', async (req) => {
    log.info(`memory:retract requested, id=${req.id}`)
    const result = await getMemoryLifecycleService().retractEntry(req.id, req.note)
    return {
      ok: result.ok,
      status: result.status,
      ...(result.error != null ? { error: result.error } : {}),
    }
  })

  typedIpcHandle('memory:candidate:list', async () => {
    const rows = getMemoryCandidateService().listPending()
    return {
      ok: true,
      candidates: rows.map((r) => ({
        id: r.id,
        scope: r.scope,
        scopeRef: r.scopeRef,
        createdAt: r.createdAt,
        expiresAt: r.expiresAt,
        contentDigest: r.contentDigest,
        payload:
          r.payload == null
            ? null
            : {
                type: r.payload.type,
                name: r.payload.name,
                description: r.payload.description,
                body: r.payload.body,
                confidence: r.payload.confidence,
                sourceIds: r.payload.sourceIds,
                // 【P2-A】候选动作透传（缺省 create；exactOptionalPropertyTypes 用条件展开）
                ...(r.payload.action != null ? { action: r.payload.action } : {}),
                ...(r.payload.targetId != null ? { targetId: r.payload.targetId } : {}),
                // 【审查改进】delete 候选正文不可读标注透传（exactOptionalPropertyTypes 条件展开）
                ...(r.payload.targetBodyUnavailable === true
                  ? { targetBodyUnavailable: true }
                  : {}),
              },
      })),
    }
  })

  typedIpcHandle('memory:candidate:confirm', async (req) => {
    log.info(`memory:candidate:confirm requested, id=${req.id}`)
    const result = await getMemoryCandidateService().confirm(req.id, req.contentDigest)
    if (!result.ok) {
      log.warn(`candidate confirm rejected (${result.reason}): id=${req.id} — ${result.message}`)
      return { ok: false, reason: result.reason, error: result.message }
    }
    return { ok: true, entryId: result.entryId }
  })

  typedIpcHandle('memory:candidate:reject', async (req) => {
    log.info(`memory:candidate:reject requested, id=${req.id}`)
    const result = getMemoryCandidateService().reject(req.id)
    return { ok: result.ok }
  })

  typedIpcHandle('memory:rebuild-vectors', async () => {
    log.info('memory:rebuild-vectors requested')
    try {
      const db = getDatabase()
      const settingsRepo = new SettingsRepository(db)
      const settingsGet = (c: string, k: string) => settingsRepo.get(c, k)
      const searchRepo = new MemorySearchRepository(db)
      const modelService = new ModelService(
        new ModelProfileRepository(db),
        new ProviderProfileRepository(db),
        settingsGet,
      )
      const embedding = new EmbeddingService(modelService, searchRepo, settingsGet)
      const r = await embedding.rebuild()
      if (r.done) {
        log.info('memory:rebuild-vectors completed: ok, vec table rebuilt, backfill scheduled')
      } else {
        log.warn(`memory:rebuild-vectors completed: skipped, reason="${r.reason ?? '(none)'}"`)
      }
      return { ok: r.done, ...(r.reason != null ? { reason: r.reason } : {}) }
    } catch (err) {
      log.warn(`memory:rebuild-vectors failed: ${err instanceof Error ? err.message : String(err)}`)
      return { ok: false, reason: err instanceof Error ? err.message : String(err) }
    }
  })

  // 主动探测抽取配置可用性：跑一次极简 complete()，返回真实状态（审查 HIGH#6）。
  // 用户在配置页点"测试抽取"按钮触发，避免配错后只能从"记忆静默不生成"被动发现。
  typedIpcHandle('memory:test-extraction', async () => {
    log.info('memory:test-extraction requested')
    try {
      const db = getDatabase()
      const settingsRepo = new SettingsRepository(db)
      const settingsGet = (c: string, k: string) => settingsRepo.get(c, k)
      const extractionProviderId = settingsGet('memory', 'extractionProviderId')
      const extractionModel = settingsGet('memory', 'extractionModel')
      const settingsAbsent =
        (extractionProviderId == null || extractionProviderId === undefined) &&
        (extractionModel == null || extractionModel === undefined)
      const modelService = new ModelService(
        new ModelProfileRepository(db),
        new ProviderProfileRepository(db),
        settingsGet,
        // 测试时不走 agent 回退（无 sessionId 上下文）；仅验证 settings 显式配置
        () => null,
      )
      const result = await modelService.complete(
        '请回复一个简短的 JSON 对象 {"ok":true}，用于测试抽取配置连通性。',
        { maxTokens: 32 },
      )
      if (!result.available) {
        return {
          ok: false,
          source: settingsAbsent ? 'none' : 'settings',
          ...(extractionProviderId != null ? { providerId: String(extractionProviderId) } : {}),
          ...(extractionModel != null ? { model: String(extractionModel) } : {}),
          reason: result.reason,
        }
      }
      return {
        ok: true,
        source: settingsAbsent ? 'fallback' : 'settings',
        ...(extractionProviderId != null ? { providerId: String(extractionProviderId) } : {}),
        ...(extractionModel != null ? { model: String(extractionModel) } : {}),
        sample: result.text.slice(0, 100),
      }
    } catch (err) {
      log.warn(`memory:test-extraction failed: ${err instanceof Error ? err.message : String(err)}`)
      return { ok: false, source: 'none', reason: err instanceof Error ? err.message : String(err) }
    }
  })

  // ─── Settings Handlers ─────────────────────────────────────────────────────

  typedIpcHandle('settings:get', async (req) => {
    const value = getSettingsService().get(req.category, req.key)
    return { value }
  })

  typedIpcHandle('settings:set', async (req) => {
    // 知识库设置走协议层的单一事实源校验（方案 §12.2）：越界/未知键一律拒绝，
    // 而不是静默钳制——静默钳制会让用户以为设置生效了。value === null（清除）
    // 例外：允许删除该键回落到默认值。
    if (req.category === WIKI_SETTINGS_CATEGORY && req.value !== null) {
      const check = validateWikiSettingValue(req.key, req.value)
      if (!check.ok) {
        log.warn(`wiki setting rejected: ${req.key} (${check.message ?? 'invalid'})`)
        throw new Error(check.message ?? `知识库设置项取值无效：${req.key}`)
      }
      getSettingsService().set(req.category, req.key, check.value)
      // 【AutoDream S3】wiki 轨 dream 定时/开关类键在本分支提前 return，须在此
      // 触发对齐，否则改配置需重启应用才生效（与底部 memory 轨钩子同语义）。
      if (isDreamScheduleSettingKey(req.category, req.key)) {
        ensureDreamSchedulesAsync()
      }
      return { ok: true }
    }
    // value === null 视为"清除该 key"：调 repo.delete() 而非写入字面量 null。
    // 前端 MemoryPanel 等表单用 set(key, null) 表达"未设置"语义（触发默认/回退逻辑）。
    if (req.value === null) {
      getSettingsService().delete(req.category, req.key)
    } else {
      getSettingsService().set(req.category, req.key, req.value)
    }
    if (req.category === 'telemetry' && req.key === 'data') {
      applyTelemetrySettings(req.value)
    }
    // 【AutoDream S3】dream 定时/开关类设置变更后对齐两轨 ScheduledTask 行
    // （异步执行，不阻塞设置保存；对齐幂等，见 ensureDreamSchedules）
    if (isDreamScheduleSettingKey(req.category, req.key)) {
      ensureDreamSchedulesAsync()
    }
    // 性能监控体系热更新（performance 组 → monitor/governor/workflow 治理）。
    // value === null（清除）时 no-op：monitor 沿用当前配置直至下次完整写入。
    if (req.category === 'performance' && req.key === 'data') {
      applyPerformanceSettings(req.value)
    }
    // 会话工作流灰度开关变更后，已打开会话的挂载入口要即时出现/隐藏：
    // 广播 scope='settings' 事件，useSessionWorkflowBinding 监听后重取 binding+features。
    if (req.category === 'sessionWorkflowBinding') {
      pushStreamEvent('stream:config:changed', {
        scope: 'settings',
        action: 'update',
        id: req.category,
      })
    }
    return { ok: true }
  })

  typedIpcHandle('settings:get-category', async (req) => {
    const settings = getSettingsService().getByCategory(req.category)
    return { settings }
  })

  typedIpcHandle('settings:get-all', async (_req) => {
    const settings = getSettingsService().getAll()
    return { settings }
  })

  // ─── Log Handlers ────────────────────────────────────────────────────────────
  // 设置页「遥测与日志」读取/清空/定位本地日志文件。

  typedIpcHandle('log:read', async (req) => {
    const maxLines = req.maxLines ?? 500
    const levels = req.levels
    const namespacePrefixes =
      req.scope === 'canvas'
        ? [...CANVAS_TASK_LOG_NAMESPACE_PREFIXES]
        : req.scope === 'tools'
          ? ['tools:', 'tool-package:', 'custom-tools', 'plugin-runtime:']
          : undefined
    const scopedLines = readLogTail(
      maxLines,
      levels,
      namespacePrefixes != null ? { namespacePrefixes } : undefined,
    )
    const namespaceNeedle = req.namespace?.trim().toLowerCase()
    const keywordNeedle = req.keyword?.trim().toLowerCase()
    const lines = scopedLines.filter((line) => {
      const normalized = line.toLowerCase()
      return (
        (namespaceNeedle == null || normalized.includes(`[${namespaceNeedle}`)) &&
        (keywordNeedle == null || normalized.includes(keywordNeedle))
      )
    })
    const info = getLogInfo()
    return {
      lines,
      filePath: info?.filePath ?? null,
      sizeBytes: info?.sizeBytes ?? 0,
    }
  })

  typedIpcHandle('log:clear', async () => {
    const ok = clearLogFile()
    return { ok }
  })

  typedIpcHandle('log:reveal', async () => {
    const info = getLogInfo()
    if (info?.filePath != null) {
      shell.showItemInFolder(info.filePath)
    }
    return { ok: info?.filePath != null }
  })

  // ─── Board Task Handlers ────────────────────────────────────────────────────

  typedIpcHandle('board:list', async (req) => {
    let tasks = readBoardTasks()
    const includeDeleted = req.includeDeleted === true
    if (!includeDeleted) tasks = tasks.filter((t) => !t.deletedAt)
    if (req.status) tasks = tasks.filter((t) => t.status === req.status)
    if (req.priority) tasks = tasks.filter((t) => t.priority === req.priority)
    if (req.project) {
      const p = req.project.toLowerCase()
      tasks = tasks.filter((t) => t.project?.toLowerCase() === p)
    }
    if (req.assignee) {
      const a = req.assignee.toLowerCase()
      tasks = tasks.filter((t) => t.assignee?.toLowerCase().includes(a))
    }
    if (req.query) {
      const q = req.query.toLowerCase()
      tasks = tasks.filter(
        (t) => t.title?.toLowerCase().includes(q) || t.description?.toLowerCase().includes(q),
      )
    }
    return { tasks: tasks.map(boardRecordToTask), total: tasks.length }
  })

  typedIpcHandle('board:get', async (req) => {
    const tasks = readBoardTasks()
    const task = tasks.find((t) => t.id === req.id)
    if (!task) throw new Error(`Task not found: ${req.id}`)
    return { task: boardRecordToTask(task) }
  })

  typedIpcHandle('board:create', async (req) => {
    const tasks = readBoardTasks()
    const now = new Date().toISOString()
    const status = req.status ?? 'todo'
    // Auto-assign sortOrder: place at the end of the same-status column
    const sortOrder =
      req.sortOrder ??
      (() => {
        const sameStatus = tasks.filter((t) => t.status === status && !t.deletedAt)
        if (sameStatus.length === 0) return 0
        return Math.max(...sameStatus.map((t) => t.sortOrder ?? 0)) + 100
      })()
    const taskId = boardTaskUid()
    const attachments = await persistBoardAttachments(taskId, req.attachments ?? [])
    const task: BoardTaskRecord = {
      id: taskId,
      title: req.title ?? '',
      description: req.description ?? '',
      status,
      priority: req.priority ?? 'medium',
      assignee: req.assignee ?? '',
      project: req.project ?? '',
      tags: req.tags ?? [],
      dueDate: req.dueDate ?? '',
      processingAgent: req.processingAgent ?? '',
      acceptanceCriteria: req.acceptanceCriteria ?? '',
      testAgent: req.testAgent ?? '',
      commentsJson: '[]',
      attachmentsJson: JSON.stringify(attachments),
      sortOrder,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    }
    tasks.push(task)
    writeBoardTasks(tasks)
    return { task: boardRecordToTask(task) }
  })

  typedIpcHandle('board:update', async (req) => {
    const tasks = readBoardTasks()
    const idx = tasks.findIndex((t) => t.id === req.id)
    if (idx === -1) throw new Error(`Task not found: ${req.id}`)
    const base = tasks[idx]!
    const now = new Date().toISOString()
    const attachments =
      req.attachments !== undefined
        ? await persistBoardAttachments(base.id, req.attachments)
        : safeParseJson<BoardTaskAttachment[]>(base.attachmentsJson, [])
    const updated: BoardTaskRecord = {
      id: base.id,
      title: req.title !== undefined ? req.title : base.title,
      description: req.description !== undefined ? req.description : base.description,
      status: req.status !== undefined ? req.status : base.status,
      priority: req.priority !== undefined ? req.priority : base.priority,
      assignee: req.assignee !== undefined ? req.assignee : base.assignee,
      project: req.project !== undefined ? req.project : base.project,
      tags: req.tags !== undefined ? req.tags : base.tags,
      dueDate: req.dueDate !== undefined ? req.dueDate : base.dueDate,
      processingAgent:
        req.processingAgent !== undefined ? req.processingAgent : (base.processingAgent ?? ''),
      acceptanceCriteria:
        req.acceptanceCriteria !== undefined
          ? req.acceptanceCriteria
          : (base.acceptanceCriteria ?? ''),
      testAgent: req.testAgent !== undefined ? req.testAgent : (base.testAgent ?? ''),
      commentsJson: base.commentsJson ?? '[]',
      attachmentsJson: JSON.stringify(attachments),
      sortOrder: req.sortOrder !== undefined ? req.sortOrder : (base.sortOrder ?? 0),
      createdAt: base.createdAt,
      updatedAt: now,
      deletedAt: base.deletedAt,
    }
    tasks[idx] = updated
    writeBoardTasks(tasks)
    return { task: boardRecordToTask(updated) }
  })

  typedIpcHandle('board:delete', async (req) => {
    const tasks = readBoardTasks()
    const idx = tasks.findIndex((t) => t.id === req.id)
    if (idx === -1) throw new Error(`Task not found: ${req.id}`)
    const now = new Date().toISOString()
    tasks[idx] = { ...tasks[idx], deletedAt: now, updatedAt: now } as BoardTaskRecord
    writeBoardTasks(tasks)
    return { success: true }
  })

  typedIpcHandle('board:batch-create', async (req) => {
    const tasks = readBoardTasks()
    const created: BoardTaskRecord[] = []
    for (const item of req.tasks ?? []) {
      const now = new Date().toISOString()
      const status = item.status ?? 'todo'
      const sortOrder =
        item.sortOrder ??
        (() => {
          const sameStatus = tasks.filter((t) => t.status === status && !t.deletedAt)
          if (sameStatus.length === 0) return 0
          return Math.max(...sameStatus.map((t) => t.sortOrder ?? 0)) + 100
        })()
      const taskId = boardTaskUid()
      const attachments = await persistBoardAttachments(taskId, item.attachments ?? [])
      const task: BoardTaskRecord = {
        id: taskId,
        title: item.title ?? '',
        description: item.description ?? '',
        status,
        priority: item.priority ?? 'medium',
        assignee: item.assignee ?? '',
        project: item.project ?? '',
        tags: item.tags ?? [],
        dueDate: item.dueDate ?? '',
        processingAgent: item.processingAgent ?? '',
        acceptanceCriteria: item.acceptanceCriteria ?? '',
        testAgent: item.testAgent ?? '',
        commentsJson: '[]',
        attachmentsJson: JSON.stringify(attachments),
        sortOrder,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      }
      tasks.push(task)
      created.push(task)
    }
    writeBoardTasks(tasks)
    return { created: created.length, tasks: created.map(boardRecordToTask) }
  })

  typedIpcHandle('board:batch-update', async (req) => {
    const tasks = readBoardTasks()
    const updated: BoardTaskRecord[] = []
    for (const upd of req.updates ?? []) {
      const idx = tasks.findIndex((t) => t.id === upd.id)
      if (idx === -1) continue
      const now = new Date().toISOString()
      const base = tasks[idx]!
      const attachments =
        upd.attachments !== undefined
          ? await persistBoardAttachments(base.id, upd.attachments)
          : safeParseJson<BoardTaskAttachment[]>(base.attachmentsJson, [])
      const task: BoardTaskRecord = {
        id: base.id,
        title: upd.title !== undefined ? upd.title : base.title,
        description: upd.description !== undefined ? upd.description : base.description,
        status: upd.status !== undefined ? upd.status : base.status,
        priority: upd.priority !== undefined ? upd.priority : base.priority,
        assignee: upd.assignee !== undefined ? upd.assignee : base.assignee,
        project: upd.project !== undefined ? upd.project : base.project,
        tags: upd.tags !== undefined ? upd.tags : base.tags,
        dueDate: upd.dueDate !== undefined ? upd.dueDate : base.dueDate,
        processingAgent:
          upd.processingAgent !== undefined ? upd.processingAgent : (base.processingAgent ?? ''),
        acceptanceCriteria:
          upd.acceptanceCriteria !== undefined
            ? upd.acceptanceCriteria
            : (base.acceptanceCriteria ?? ''),
        testAgent: upd.testAgent !== undefined ? upd.testAgent : (base.testAgent ?? ''),
        commentsJson: base.commentsJson ?? '[]',
        attachmentsJson: JSON.stringify(attachments),
        sortOrder: upd.sortOrder !== undefined ? upd.sortOrder : (base.sortOrder ?? 0),
        createdAt: base.createdAt,
        updatedAt: now,
        deletedAt: base.deletedAt,
      }
      tasks[idx] = task
      updated.push(task)
    }
    writeBoardTasks(tasks)
    return { updated: updated.length, tasks: updated.map(boardRecordToTask) }
  })

  typedIpcHandle('board:batch-delete', async (req) => {
    const tasks = readBoardTasks()
    const now = new Date().toISOString()
    let count = 0
    for (const id of req.ids ?? []) {
      const idx = tasks.findIndex((t) => t.id === id)
      if (idx !== -1) {
        tasks[idx] = { ...tasks[idx], deletedAt: now, updatedAt: now } as BoardTaskRecord
        count++
      }
    }
    writeBoardTasks(tasks)
    return { deleted: count }
  })

  typedIpcHandle('board:restore', async (req) => {
    const tasks = readBoardTasks()
    const idx = tasks.findIndex((t) => t.id === req.id)
    if (idx === -1) throw new Error(`Task not found: ${req.id}`)
    tasks[idx] = {
      ...tasks[idx],
      deletedAt: null,
      updatedAt: new Date().toISOString(),
    } as BoardTaskRecord
    writeBoardTasks(tasks)
    return { task: boardRecordToTask(tasks[idx]!) }
  })

  typedIpcHandle('board:permanent-delete', async (req) => {
    const tasks = readBoardTasks()
    const filtered = tasks.filter((t) => t.id !== req.id)
    writeBoardTasks(filtered)
    await removeBoardTaskAttachments(req.id)
    return { success: true }
  })

  // ─── Board Comments ──────────────────────────────────────────────────────

  typedIpcHandle('board:comment:list', async (req) => {
    const tasks = readBoardTasks()
    const task = tasks.find((t) => t.id === req.taskId)
    if (!task) throw new Error(`Task not found: ${req.taskId}`)
    const comments: Array<{
      id: string
      taskId: string
      author: string
      content: string
      createdAt: string
    }> = JSON.parse(task.commentsJson ?? '[]')
    return { comments }
  })

  typedIpcHandle('board:comment:create', async (req) => {
    const tasks = readBoardTasks()
    const idx = tasks.findIndex((t) => t.id === req.taskId)
    if (idx === -1) throw new Error(`Task not found: ${req.taskId}`)
    const task = tasks[idx]!
    const comments: Array<{
      id: string
      taskId: string
      author: string
      content: string
      createdAt: string
    }> = JSON.parse(task.commentsJson ?? '[]')
    const comment = {
      id: `cmt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      taskId: req.taskId,
      author: req.author ?? '',
      content: req.content,
      createdAt: new Date().toISOString(),
    }
    comments.push(comment)
    task.commentsJson = JSON.stringify(comments)
    task.updatedAt = new Date().toISOString()
    tasks[idx] = task
    writeBoardTasks(tasks)
    return { comment }
  })

  typedIpcHandle('board:comment:delete', async (req) => {
    const tasks = readBoardTasks()
    const idx = tasks.findIndex((t) => t.id === req.taskId)
    if (idx === -1) throw new Error(`Task not found: ${req.taskId}`)
    const task = tasks[idx]!
    const comments: Array<{
      id: string
      taskId: string
      author: string
      content: string
      createdAt: string
    }> = JSON.parse(task.commentsJson ?? '[]')
    const filtered = comments.filter((c) => c.id !== req.commentId)
    task.commentsJson = JSON.stringify(filtered)
    task.updatedAt = new Date().toISOString()
    tasks[idx] = task
    writeBoardTasks(tasks)
    return { success: true }
  })

  typedIpcHandle('board:comment:update', async (req) => {
    const tasks = readBoardTasks()
    const idx = tasks.findIndex((t) => t.id === req.taskId)
    if (idx === -1) throw new Error(`Task not found: ${req.taskId}`)
    const task = tasks[idx]!
    const comments: Array<{
      id: string
      taskId: string
      author: string
      content: string
      createdAt: string
    }> = JSON.parse(task.commentsJson ?? '[]')
    const cmt = comments.find((c) => c.id === req.commentId)
    if (!cmt) throw new Error(`Comment not found: ${req.commentId}`)
    cmt.content = req.content
    task.commentsJson = JSON.stringify(comments)
    task.updatedAt = new Date().toISOString()
    tasks[idx] = task
    writeBoardTasks(tasks)
    return { comment: cmt }
  })

  // ─── Remote Connection Handlers ───────────────────────────────────────────

  typedIpcHandle('remote:list', async () => {
    const remote = getRemoteConnectionService()
    const store = remote.list()
    return {
      connections: store.connections,
      global: store.global,
      commandCatalog: remote.getCommandCatalog(),
    }
  })

  typedIpcHandle('remote:save', async (req) => {
    const remote = getRemoteConnectionService()
    const connection = remote.save(req.connection)
    remote.syncRuntime()
    return { connection }
  })

  typedIpcHandle('remote:delete', async (req) => {
    const remote = getRemoteConnectionService()
    const deleted = remote.delete(req.id)
    remote.syncRuntime()
    return { deleted }
  })

  typedIpcHandle('remote:test', async (req) => {
    const remote = getRemoteConnectionService()
    const result = remote.test(req.id)
    remote.syncRuntime()
    return result
  })

  typedIpcHandle('remote:create-bot-draft', async (req) => {
    const result = getRemoteConnectionService().createBotDraft(req.channel, req.name)
    if (req.openConsole === true && req.channel !== 'wechat') {
      await shell.openExternal(result.consoleUrl)
    }
    return result
  })

  typedIpcHandle('remote:wechat-login-start', async (req) => {
    return getRemoteConnectionService().startWechatQrLogin(req.id)
  })

  typedIpcHandle('remote:wechat-login-poll', async (req) => {
    return getRemoteConnectionService().pollWechatQrLogin(req.id, req.loginId, req.verifyCode)
  })

  typedIpcHandle('remote:wechat-login-cancel', async (req) => {
    getRemoteConnectionService().cancelWechatQrLogin(req.id, req.loginId)
    return { cancelled: true }
  })

  typedIpcHandle('remote:generate-pairing', async (req) => {
    const remote = getRemoteConnectionService()
    const result = remote.generatePairing(req.id, req.mode)
    remote.syncRuntime()
    return result
  })

  typedIpcHandle('remote:confirm-pairing', async (req) => {
    const remote = getRemoteConnectionService()
    const result = remote.confirmPairing(req)
    remote.syncRuntime()
    return result
  })

  typedIpcHandle('remote:command-catalog', async () => {
    return { commands: getRemoteConnectionService().getCommandCatalog() }
  })

  typedIpcHandle('remote:execute-command', async (req) => {
    return executeRemoteCommand(req.id, req.message, req.sessionId)
  })

  typedIpcHandle('remote:runtime-status', async () => {
    return getRemoteConnectionService().getRuntimeStatus()
  })

  // ─── Scheduled Task Handlers ───────────────────────────────────────────────

  typedIpcHandle('scheduled-task:list', async (req) => {
    return { tasks: getScheduledTaskService().listTasks(req) }
  })

  typedIpcHandle('scheduled-task:get', async (req) => {
    return { task: getScheduledTaskService().getTask(req.id) }
  })

  typedIpcHandle('scheduled-task:create', async (req) => {
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
    const task = getScheduledTaskService().createTask({
      id,
      name: req.name,
      description: req.description ?? '',
      enabled: req.enabled !== false,
      scope: req.scope ?? 'global',
      session_id: req.scope === 'session' ? (req.sessionId ?? null) : null,
      skip_if_session_running: req.skipIfSessionRunning !== false,
      continue_on_error: req.continueOnError !== false,
      trigger_type: req.triggerType,
      interval_seconds: req.intervalSeconds ?? null,
      cron_expression: req.cronExpression ?? null,
      run_at: req.runAt ?? null,
      timezone: req.timezone ?? 'system',
      start_at: req.startAt ?? null,
      end_at: req.endAt ?? null,
      max_executions: req.maxExecutions ?? 0,
      agent_id: req.agentId ?? null,
      team_id: req.teamId ?? null,
      model_id: req.modelId ?? null,
      workspace_id: req.workspaceId ?? null,
      prompt_template: req.promptTemplate,
      permission_mode: req.permissionMode ?? 'auto',
      permission_profile_id: req.permissionProfileId ?? null,
      timeout_seconds: req.timeoutSeconds ?? 300,
      max_retries: req.maxRetries ?? 0,
      retry_delay_seconds: req.retryDelaySeconds ?? 60,
      retry_backoff: req.retryBackoff ?? 'fixed',
      notifications: req.notifications ?? [],
      concurrency_policy: req.concurrencyPolicy ?? 'skip',
      tags: req.tags ?? [],
      history_retention_days: req.historyRetentionDays ?? 30,
    } as any)
    return { task }
  })

  typedIpcHandle('scheduled-task:update', async (req) => {
    const updateFields: Record<string, unknown> = {}
    const fieldMap: Record<string, unknown> = {
      name: req.name,
      description: req.description,
      trigger_type: req.triggerType,
      skip_if_session_running: req.skipIfSessionRunning,
      continue_on_error: req.continueOnError,
      interval_seconds: req.intervalSeconds,
      cron_expression: req.cronExpression,
      run_at: req.runAt,
      timezone: req.timezone,
      start_at: req.startAt,
      end_at: req.endAt,
      max_executions: req.maxExecutions,
      agent_id: req.agentId,
      team_id: req.teamId,
      model_id: req.modelId,
      workspace_id: req.workspaceId,
      prompt_template: req.promptTemplate,
      permission_mode: req.permissionMode,
      permission_profile_id: req.permissionProfileId,
      timeout_seconds: req.timeoutSeconds,
      max_retries: req.maxRetries,
      retry_delay_seconds: req.retryDelaySeconds,
      retry_backoff: req.retryBackoff,
      concurrency_policy: req.concurrencyPolicy,
      history_retention_days: req.historyRetentionDays,
    }
    for (const [k, v] of Object.entries(fieldMap)) {
      if (v !== undefined) updateFields[k] = v
    }
    if (req.enabled !== undefined) updateFields.enabled = req.enabled
    if (req.notifications !== undefined) updateFields.notifications = req.notifications
    if (req.tags !== undefined) updateFields.tags = req.tags
    const task = getScheduledTaskService().updateTask(req.id, updateFields)
    if (!task) throw new Error(`Scheduled task not found: ${req.id}`)
    return { task }
  })

  typedIpcHandle('scheduled-task:delete', async (req) => {
    const success = getScheduledTaskService().deleteTask(req.id)
    return { success }
  })

  typedIpcHandle('scheduled-task:toggle', async (req) => {
    const task = req.enabled
      ? getScheduledTaskService().enableTask(req.id)
      : getScheduledTaskService().disableTask(req.id)
    if (!task) throw new Error(`Scheduled task not found: ${req.id}`)
    return { task }
  })

  typedIpcHandle('scheduled-task:run-now', async (req) => {
    const execution = await getScheduledTaskService().runNow(req.id)
    return { execution }
  })

  typedIpcHandle('task-execution:list', async (req) => {
    const opts: { page?: number; pageSize?: number; status?: string } = {}
    if (req.page !== undefined) opts.page = req.page
    if (req.pageSize !== undefined) opts.pageSize = req.pageSize
    if (req.status !== undefined) opts.status = req.status
    return getScheduledTaskService().getExecutions(req.taskId, opts)
  })

  typedIpcHandle('task-execution:get', async (req) => {
    return { execution: getScheduledTaskService().getExecution(req.id) }
  })

  typedIpcHandle('task-execution:cancel', async (req) => {
    const success = getScheduledTaskService().cancelExecution(req.id)
    return { success }
  })

  typedIpcHandle('task-execution:stats', async (req) => {
    return { stats: getScheduledTaskService().getExecutionStats(req.taskId) }
  })

  // ─── Scheduled Task Import/Export Handlers ────────────────────────────────
  //
  // 流程（与 Provider 完全对齐）：
  //   - 内存构造 ExportPayload                → `scheduled-task:export`
  //   - 弹保存对话框写 .json                   → `scheduled-task:export-to-file`
  //   - 弹打开对话框读 .json                   → `scheduled-task:import-from-file`
  //   - 真正写库                                → `scheduled-task:import`
  //
  // 文件 IO 走 electron 的 dialog + node:fs/promises。
  // 解析失败、IO 失败、版本不匹配都返回友好错误，UI 弹 toast。

  typedIpcHandle('scheduled-task:export', async (req) => {
    const count = req.ids.length
    log.info(`scheduled-task:export requested, ids=${count}`)
    const payload = getScheduledTaskService().exportTasks(req.ids)
    return { payload }
  })

  typedIpcHandle('scheduled-task:import', async (req) => {
    const total = req.payload.tasks.length
    log.info(`scheduled-task:import requested, mode=${req.mode}, tasks=${total}`)
    const result = await getScheduledTaskService().importTasks(req.payload, req.mode)
    log.info(
      `scheduled-task:import done, imported=${result.imported}, skipped=${result.skipped}, errors=${result.errors.length}`,
    )
    return result
  })

  typedIpcHandle('scheduled-task:export-to-file', async (req) => {
    const count = req.ids.length
    log.info(`scheduled-task:export-to-file requested, ids=${count}`)

    const payload = getScheduledTaskService().exportTasks(req.ids)

    // 默认文件名：spark-agent-tasks-YYYY-MM-DD.json
    const datePart = new Date().toISOString().slice(0, 10)
    const defaultName = `spark-agent-tasks-${datePart}.json`

    const result = await showTrackedSaveDialog({
      title: '导出定时任务',
      defaultPath: defaultName,
      filters: [
        { name: 'JSON', extensions: ['json'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    })

    if (result.canceled || result.filePath == null || result.filePath.length === 0) {
      log.info('scheduled-task:export-to-file canceled by user')
      return { filePath: '', count: payload.tasks.length }
    }

    try {
      const json = JSON.stringify(payload, null, 2)
      await fs.writeFile(result.filePath, json, 'utf-8')
      log.info(
        `scheduled-task:export-to-file wrote ${payload.tasks.length} tasks to ${result.filePath}`,
      )
      return { filePath: result.filePath, count: payload.tasks.length }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      log.error(`scheduled-task:export-to-file write failed: ${message}`)
      throw new Error(`写入文件失败：${message}`, { cause: err })
    }
  })

  typedIpcHandle('scheduled-task:import-from-file', async () => {
    log.info('scheduled-task:import-from-file requested')

    const result = await showTrackedOpenDialog({
      title: '选择定时任务配置文件',
      properties: ['openFile'],
      filters: [
        { name: 'JSON', extensions: ['json'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    })

    if (result.canceled || result.filePaths.length === 0) {
      log.info('scheduled-task:import-from-file canceled by user')
      return { payload: null, filePath: '' }
    }

    const filePath = result.filePaths[0]!
    let raw: string
    try {
      raw = await fs.readFile(filePath, 'utf-8')
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      log.error(`scheduled-task:import-from-file read failed: ${message}`)
      throw new Error(`读取文件失败：${message}`, { cause: err })
    }

    let json: unknown
    try {
      json = JSON.parse(raw)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      log.error(`scheduled-task:import-from-file parse failed: ${message}`)
      throw new Error(`JSON 解析失败：${message}`, { cause: err })
    }

    const { ScheduledTaskExportPayloadSchema } = await import('@spark/protocol')
    const parsed = ScheduledTaskExportPayloadSchema.parse(json)

    log.info(
      `scheduled-task:import-from-file parsed ${parsed.tasks.length} tasks, version=${parsed.version}`,
    )

    return { payload: parsed as ScheduledTaskExportPayload, filePath }
  })

  // ─── Usage Ledger Handlers ────────────────────────────────────────────────

  typedIpcHandle('usage:record', async (req) => {
    const params: Parameters<UsageLedgerService['record']>[0] = {
      sessionId: req.sessionId,
      providerId: req.providerId,
      modelId: req.modelId,
      inputTokens: req.inputTokens,
      outputTokens: req.outputTokens,
    }
    if (req.reasoningOutputTokens !== undefined)
      params.reasoningOutputTokens = req.reasoningOutputTokens
    if (req.cacheReadTokens !== undefined) params.cacheReadTokens = req.cacheReadTokens
    if (req.cacheWriteTokens !== undefined) params.cacheWriteTokens = req.cacheWriteTokens
    if (req.costUsd !== undefined) params.costUsd = req.costUsd
    if (req.requestTimestamp !== undefined) params.requestTimestamp = req.requestTimestamp
    const id = getUsageLedgerService().record(params)
    return { id }
  })

  typedIpcHandle('usage:get-session', async (req) => {
    const summary = getUsageLedgerService().getSessionUsage(req.sessionId)
    return { summary }
  })

  typedIpcHandle('usage:get-dashboard', async (req) => {
    // 【AutoDream §12-2】source 分账口径与 usage:get-by-date-range 保持一致：
    // 缺省 'api'（排除梦境整理消耗），避免同一统计页数字对不上账。
    return getUsageLedgerService().getDashboard(req.source ?? 'api')
  })

  typedIpcHandle('usage:get-by-date-range', async (req) => {
    // 【AutoDream §12-2】source 分账：缺省 'api'（排除梦境整理消耗，统计不被
    // 自动整理污染）；'dream' 单查整理成本；'all' 保持旧的全量语义。
    const source = req.source ?? 'api'
    const summary = getUsageLedgerService().getUsageByDateRange(req.startDate, req.endDate, source)
    const modelGroups = getUsageLedgerService().getModelUsageGrouped(
      req.startDate,
      req.endDate,
      source,
    )
    const dailyGroups = getUsageLedgerService().getDailyUsageGrouped(
      req.startDate,
      req.endDate,
      source,
    )
    const modelDailyGroups = getUsageLedgerService().getModelDailyUsageGrouped(
      req.startDate,
      req.endDate,
      source,
    )
    return { summary, modelGroups, dailyGroups, modelDailyGroups }
  })

  typedIpcHandle('usage:purge', async (req) => {
    const deletedCount = getUsageLedgerService().purgeOldRecords(req.olderThanDays)
    return { deletedCount }
  })

  // ─── Turn Performance Handlers ───────────────────────────────────────────

  typedIpcHandle('perf:get-session', async (req) => {
    const turns = new TurnPerfRepository(getDatabase()).listBySession(req.sessionId)
    return { turns }
  })

  typedIpcHandle('perf:get-model-aggregates', async (req) => {
    const aggregates = new TurnPerfRepository(getDatabase()).getModelAggregates(req.limitDays ?? 30)
    return { aggregates }
  })

  // ─── Auto-Update Handlers ────────────────────────────────────────────────

  typedIpcHandle('update:check', async (_req) => {
    log.info('update:check requested')
    const status = await getUpdateService().checkForUpdates()
    return { status }
  })

  typedIpcHandle('update:download', async (_req) => {
    log.info('update:download requested')
    const started = await getUpdateService().downloadUpdate()
    return { started }
  })

  typedIpcHandle('update:install-restart', async (_req) => {
    log.info('update:install-restart requested')
    const willInstall = getUpdateService().installAndRestart()
    return { willInstall }
  })

  typedIpcHandle('update:get-status', async (_req) => {
    const status = getUpdateService().getStatus()
    return { status }
  })

  typedIpcHandle('update:settings', async (req) => {
    log.info(`update:settings requested: ${JSON.stringify(req)}`)
    const svc = getUpdateService()
    const currentValue = getSettingsService().get('updates', 'data')
    const currentSettings =
      currentValue != null && typeof currentValue === 'object'
        ? (currentValue as Record<string, unknown>)
        : {}
    const nextSettings: Record<string, unknown> = { ...currentSettings }
    if (req.autoCheck !== undefined) {
      nextSettings.autoCheck = req.autoCheck
      svc.setAutoCheck(req.autoCheck)
    }
    if (req.autoDownload !== undefined) {
      nextSettings.autoDownload = req.autoDownload
      svc.setAutoDownload(req.autoDownload)
    }
    if (req.autoInstall !== undefined) {
      nextSettings.autoInstall = process.platform === 'win32' ? req.autoInstall : false
      svc.setAutoInstall(req.autoInstall)
    }
    if (req.channel !== undefined) {
      nextSettings.channel = req.channel
      svc.setChannel(req.channel)
    }
    getSettingsService().set('updates', 'data', nextSettings)
    return { ok: true }
  })

  // ─── External Tool Handlers ────────────────────────────────────────────

  typedIpcHandle('tool:detect', async (req) => {
    log.info(`tool:detect requested, kind=${req.kind ?? 'all'}`)
    const tools = await detectExternalTools(req.kind)
    return { tools }
  })

  typedIpcHandle('tool:open-project', async (req) => {
    log.info(`tool:open-project requested, toolId=${req.toolId}, rootPath=${req.rootPath}`)
    const opened = await openProjectInTool(req.toolId, req.rootPath)
    return { opened }
  })

  typedIpcHandle('tool:open-folder', async (req) => {
    log.info(`tool:open-folder requested, rootPath=${req.rootPath}`)
    const errorMessage = await shell.openPath(req.rootPath)
    return {
      opened: errorMessage === '',
      ...(errorMessage ? { error: errorMessage } : {}),
    }
  })

  // Shell Environment & Runtime Detection
  typedIpcHandle('env:get-status', async () => {
    const status = await getShellEnvironmentStatus()
    return { status }
  })

  typedIpcHandle('env:recheck', async () => {
    const status = await recheckRuntimeTools()
    return { status }
  })

  // ─── Hook Handlers ─────────────────────────────────────────────────────

  /**
   * Hook 触发入口
   * 根据配置和节点类型，决定是否执行 sound 和 notification
   */
  typedIpcHandle('hook:trigger', async (req) => {
    const { sessionId, node, title, body } = req
    log.info(`hook:trigger requested, sessionId=${sessionId}, node=${node}`)

    // Hooks V2 迁移后已迁移节点短路（§16 执行所有权）；permission_request 继续走 legacy。
    if (isLegacyNodeTakenOverByHooksV2(node)) {
      return { triggered: false }
    }

    // 从 settings 获取 hook 配置
    // 迁移期双读：renderer 历史上写 ('hooks','data')，主进程读 ('hooks','config')。
    const hookConfigValue =
      getSettingsService().get('hooks', 'config') ?? getSettingsService().get('hooks', 'data')
    const hookConfig = parseHookConfig(hookConfigValue)

    // 如果 hook 系统未启用，直接返回
    if (!hookConfig.enabled) {
      return { triggered: false }
    }

    const nodeConfig = hookConfig.nodes[node]
    if (!nodeConfig) {
      return { triggered: false }
    }

    // 执行配置的 hooks
    let triggered = false

    // 播放提示音
    if (nodeConfig.sound) {
      try {
        shell.beep()
        triggered = true
        log.debug(`Hook sound triggered for node=${node}`)
      } catch (err) {
        log.warn(`Failed to play sound: ${String(err)}`)
      }
    }

    // 显示系统通知
    if (nodeConfig.notification) {
      try {
        const fallbackTitle = title ?? getNodeDefaultTitle(node)
        const notificationTitle = getSessionNotificationTitle(sessionId, fallbackTitle)
        const notificationBody = body ?? getNodeDefaultBody(node)
        showSystemNotification(notificationTitle, notificationBody, {
          target: 'session',
          sessionId,
          reason: node,
        })
        triggered = true
        log.debug(`Hook notification triggered for node=${node}`)
      } catch (err) {
        log.warn(`Failed to show notification: ${String(err)}`)
      }
    }

    return { triggered }
  })

  /**
   * 直接播放提示音（用于测试）
   */
  typedIpcHandle('hook:play-sound', async () => {
    try {
      shell.beep()
      return { played: true }
    } catch (err) {
      log.warn(`Failed to play sound: ${String(err)}`)
      return { played: false }
    }
  })

  /**
   * 直接显示系统通知（用于测试）
   */
  typedIpcHandle('hook:show-notification', async (req) => {
    try {
      showSystemNotification(req.title, req.body ?? '')
      return { shown: true }
    } catch (err) {
      log.warn(`Failed to show notification: ${String(err)}`)
      return { shown: false }
    }
  })

  // ─── Context Governor Handlers ─────────────────────────────────────────

  typedIpcHandle('context:list-preferences', async (req) => {
    log.info(`context:list-preferences requested, workspaceId=${req.workspaceId}`)
    const repo = new ContextPreferenceRepository(getDatabase())
    const rows = repo.list({
      workspaceId: req.workspaceId,
      ...(req.action !== undefined ? { action: req.action } : {}),
      enabledOnly: false,
    })
    const preferences = rows.map((row) => ({
      id: row.id,
      workspaceId: row.workspace_id,
      filePath: row.file_path,
      action: row.action,
      enabled: row.enabled === 1,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }))
    return { preferences }
  })

  typedIpcHandle('context:set-preference', async (req) => {
    log.info(
      `context:set-preference requested, workspaceId=${req.workspaceId}, filePath=${req.filePath}, action=${req.action}`,
    )
    const repo = new ContextPreferenceRepository(getDatabase())
    const row = repo.upsert({
      id: crypto.randomUUID(),
      workspaceId: req.workspaceId,
      filePath: req.filePath,
      action: req.action,
      ...(req.enabled !== undefined ? { enabled: req.enabled } : {}),
    })
    return {
      preference: {
        id: row.id,
        workspaceId: row.workspace_id,
        filePath: row.file_path,
        action: row.action,
        enabled: row.enabled === 1,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      },
    }
  })

  typedIpcHandle('context:delete-preference', async (req) => {
    log.info(`context:delete-preference requested, id=${req.id}`)
    const repo = new ContextPreferenceRepository(getDatabase())
    const deleted = repo.delete(req.id)
    return { deleted }
  })

  // ─── File Patch Handlers ─────────────────────────────────────────────

  typedIpcHandle('file:apply-hunk-patch', async (req) => {
    log.info(`file:apply-hunk-patch requested, path=${req.filePath}, direction=${req.direction}`)
    const result = applyHunkPatch({
      workspaceRootPath: req.workspaceRootPath,
      filePath: req.filePath,
      hunkDiff: req.hunkDiff,
      direction: req.direction,
    })
    return result
  })

  // ─── File Open Handler ───────────────────────────────────────────────

  typedIpcHandle('file:open', async (req) => {
    const filePath = req.filePath
    if (!filePath || typeof filePath !== 'string') {
      return { opened: false, error: 'filePath is required' }
    }

    log.info(`file:open requested, path=${filePath}`)

    // shell.openPath opens the file with the OS default application based on
    // its extension/association. It returns a Promise that resolves to an
    // empty string on success, or an error message on failure.
    const errorMessage = await shell.openPath(filePath)
    if (errorMessage) {
      log.warn(`file:open failed, path=${filePath}, error=${errorMessage}`)
      return { opened: false, error: errorMessage }
    }
    return { opened: true }
  })

  // ─── File Reveal Handler ──────────────────────────────────────────────
  // Highlight a file/directory in the OS file manager (Finder / Explorer).
  typedIpcHandle('file:reveal', async (req) => {
    const filePath = req.filePath
    if (!filePath || typeof filePath !== 'string') {
      return { revealed: false, error: 'filePath is required' }
    }
    log.info(`file:reveal requested, path=${filePath}`)
    try {
      shell.showItemInFolder(filePath)
      return { revealed: true }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      log.warn(`file:reveal failed, path=${filePath}, error=${message}`)
      return { revealed: false, error: message }
    }
  })

  // ─── File Read Handler ────────────────────────────────────────────────

  typedIpcHandle('file:read', async (req) => {
    const filePath = req.filePath
    if (!filePath || typeof filePath !== 'string') {
      return { error: 'filePath is required' }
    }

    log.info(`file:read requested, path=${filePath}`)

    try {
      const result = await readTextFileForRenderer(req)
      if (result.error != null) {
        log.warn(
          `file:read rejected, path=${filePath}, code=${result.errorCode ?? 'read-failed'}, error=${result.error}`,
        )
      }
      return result
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      log.warn(`file:read failed, path=${filePath}, error=${message}`)
      return { error: message, errorCode: 'read-failed' }
    }
  })

  // ─── File Save Image Handler ──────────────────────────────────────────
  //
  // 让用户把生成的产物（图片 / 视频 / 音频，路径在 userData 或 workspace 的
  // .spark-artifacts 下）另存到本地。源文件必须在 safe-file 白名单目录下，
  // 与 safe-file 协议保持一致的安全约束；对话框标题与过滤器按产物类型给出。

  typedIpcHandle('file:save-image', async (req) => {
    const sourcePath = req.sourcePath
    if (!sourcePath || typeof sourcePath !== 'string') {
      return { saved: false, savedPath: '', error: 'sourcePath is required' }
    }

    log.info(`file:save-image requested, sourcePath=${sourcePath}`)

    // 源文件必须存在
    if (!(await pathExists(sourcePath))) {
      return { saved: false, savedPath: '', error: '源文件不存在' }
    }

    // 源文件必须在 safe-file 白名单内（userData / temp / workspace .spark-artifacts）
    const resolvedSource = path.resolve(sourcePath)
    if (!isSafeFilePathAllowed(resolvedSource)) {
      log.warn(`file:save-image rejected: source outside allowed roots, path=${sourcePath}`)
      return { saved: false, savedPath: '', error: '源文件不在允许范围内' }
    }

    // 弹保存对话框
    const sourceBaseName = path.basename(sourcePath)
    const suggestedName = req.suggestedFileName ?? sourceBaseName
    const defaultDir = req.defaultDirectory ?? app.getPath('downloads')

    // 产物类型决定标题与过滤器：同一条链路同时承载图片 / 视频 / 音频产物。
    const savePresentation = saveDialogPresentation(sourcePath)
    const result = await showTrackedSaveDialog({
      title: savePresentation.title,
      defaultPath: path.join(defaultDir, suggestedName),
      filters: savePresentation.filters,
    })

    if (result.canceled || !result.filePath) {
      return { saved: false, savedPath: '' }
    }

    try {
      // 用 copyFile 而不是 rename，源文件不应该被搬走
      await fs.copyFile(sourcePath, result.filePath)
      log.info(`file:save-image wrote ${sourcePath} -> ${result.filePath}`)
      return { saved: true, savedPath: result.filePath }
    } catch (err) {
      log.error(`file:save-image failed, source=${sourcePath}, err=${String(err)}`)
      return { saved: false, savedPath: '', error: String(err) }
    }
  })

  typedIpcHandle('file:save-pasted-image', async (req) => {
    const dataUrl = req.dataUrl?.trim()
    if (!dataUrl) {
      throw new Error('dataUrl is required')
    }

    const match = dataUrl.match(/^data:([^;,]+)?;base64,(.+)$/)
    if (match == null) {
      throw new Error('Invalid image data URL')
    }

    const mimeType = (match[1] ?? req.mimeType ?? 'image/png').toLowerCase()
    const base64Payload = match[2]
    if (base64Payload == null || base64Payload.length === 0) {
      throw new Error('Clipboard image is empty')
    }
    const buffer = Buffer.from(base64Payload, 'base64')
    if (buffer.length === 0) {
      throw new Error('Clipboard image is empty')
    }

    const extension =
      mimeType === 'image/jpeg'
        ? 'jpg'
        : mimeType === 'image/webp'
          ? 'webp'
          : mimeType === 'image/gif'
            ? 'gif'
            : mimeType === 'image/bmp'
              ? 'bmp'
              : mimeType === 'image/tiff'
                ? 'tiff'
                : mimeType === 'image/heic'
                  ? 'heic'
                  : mimeType === 'image/heif'
                    ? 'heif'
                    : 'png'

    // 落盘目录规则集中在 pastedImageStorage：无项目根/非 canvas 时必须落
    // userData/attachments/pasted-images（消息记录长期引用该路径，不能放 temp 被周期清理）。
    const rootDir = resolvePastedImageRootDir(req, {
      userDataPath: app.getPath('userData'),
      canvasMediaDir: getDefaultCanvasMediaDir(),
    })
    await fs.mkdir(rootDir, { recursive: true })
    const baseName = (req.suggestedBaseName?.trim() || 'pasted-image').replace(
      /[^a-zA-Z0-9._-]+/g,
      '-',
    )
    const fileName = `${baseName}-${crypto.randomUUID()}.${extension}`
    const filePath = path.join(rootDir, fileName)

    // 落盘前把像素尺寸收敛到 <=2000px，避免 agent 后续 read_file 撞 SDK 的 2000x2000 限制。
    // resize 失败时内部降级返回原 buffer，这里不会抛错，落盘流程不受影响。
    const resized = await resizePastedImageBuffer(buffer, { maxEdge: PASTED_IMAGE_MAX_EDGE })
    await fs.writeFile(filePath, resized.buffer)
    return { filePath, fileName }
  })

  typedIpcHandle('file:save-pasted-media', async (req) => {
    const dataUrl = req.dataUrl?.trim()
    if (!dataUrl) {
      throw new Error('dataUrl is required')
    }
    const kind: CanvasAssetKind | null =
      req.kind === 'audio' ? 'audio' : req.kind === 'video' ? 'video' : null
    if (kind == null) {
      throw new Error('kind must be "video" or "audio"')
    }

    const match = dataUrl.match(/^data:([^;,]+)?;base64,(.+)$/)
    if (match == null) {
      throw new Error('Invalid media data URL')
    }

    const mimeType = (match[1] ?? req.mimeType ?? '').toLowerCase()
    const base64Payload = match[2]
    if (base64Payload == null || base64Payload.length === 0) {
      throw new Error('Clipboard media is empty')
    }
    const buffer = Buffer.from(base64Payload, 'base64')
    if (buffer.length === 0) {
      throw new Error('Clipboard media is empty')
    }

    const subdir = canvasAssetSubdir(kind)
    const extension = extensionFromMimeType(
      mimeType && mimeType !== 'application/octet-stream' ? mimeType : undefined,
      kind,
    )
    const defaultBaseName = kind === 'audio' ? 'pasted-audio' : 'pasted-video'

    const rootDir = req.projectRootPath?.trim()
      ? path.join(path.resolve(req.projectRootPath), 'assets', subdir)
      : req.storageScope === 'canvas'
        ? path.join(getDefaultCanvasMediaDir(), subdir)
        : path.join(app.getPath('temp'), `spark-agent-pasted-${subdir}`)
    await fs.mkdir(rootDir, { recursive: true })
    const baseName = (req.suggestedBaseName?.trim() || defaultBaseName).replace(
      /[^a-zA-Z0-9._-]+/g,
      '-',
    )
    const fileName = `${baseName}-${crypto.randomUUID()}.${extension}`
    const filePath = path.join(rootDir, fileName)
    await fs.writeFile(filePath, buffer)
    return { filePath, fileName }
  })

  typedIpcHandle('file:save-canvas-annotation', async (req) => {
    const documentJson = req.documentJson?.trim()
    if (!documentJson) throw new Error('documentJson is required')
    if (Buffer.byteLength(documentJson, 'utf8') > 20 * 1024 * 1024) {
      throw new Error('图片标注文档超过 20MB，无法保存')
    }
    JSON.parse(documentJson)

    const rootDir = req.projectRootPath?.trim()
      ? path.join(path.resolve(req.projectRootPath), 'assets', 'annotations')
      : path.join(getDefaultCanvasMediaDir(), 'annotations')
    await fs.mkdir(rootDir, { recursive: true })
    const baseName = (req.suggestedBaseName?.trim() || 'image-annotation').replace(
      /[^a-zA-Z0-9._-]+/g,
      '-',
    )
    const requestedPath = req.existingFilePath?.trim()
    const fileName = requestedPath
      ? path.basename(requestedPath)
      : `${baseName}-${crypto.randomUUID()}.spark-annotation.json`
    const filePath = requestedPath ? path.resolve(requestedPath) : path.join(rootDir, fileName)
    const relativePath = path.relative(path.resolve(rootDir), filePath)
    if (
      !relativePath ||
      relativePath.startsWith(`..${path.sep}`) ||
      path.isAbsolute(relativePath) ||
      !fileName.endsWith('.spark-annotation.json')
    ) {
      throw new Error('标注文件不在当前项目的 annotations 目录内')
    }
    const tempPath = `${filePath}.${crypto.randomUUID()}.tmp`
    await fs.writeFile(tempPath, documentJson, 'utf8')
    await fs.rename(tempPath, filePath)
    return { filePath, fileName }
  })

  typedIpcHandle('file:prepare-image-preview', async (req) => {
    const sourcePath = req.sourcePath?.trim()
    if (!sourcePath) {
      throw new Error('sourcePath is required')
    }
    if (!(await pathExists(sourcePath))) {
      throw new Error('源文件不存在')
    }

    const resolvedSource = path.resolve(sourcePath)
    const userDataRoot = path.resolve(app.getPath('userData'))
    const tempRoot = path.resolve(app.getPath('temp'))
    const alreadyAllowed =
      resolvedSource === userDataRoot ||
      resolvedSource.startsWith(userDataRoot + path.sep) ||
      resolvedSource === tempRoot ||
      resolvedSource.startsWith(tempRoot + path.sep)

    if (alreadyAllowed) {
      return {
        filePath: resolvedSource,
        fileName: path.basename(resolvedSource),
        fileUrl: toSafeFileUrl(resolvedSource),
      }
    }

    const previewRoot = path.join(app.getPath('temp'), 'spark-agent-image-previews')
    await fs.mkdir(previewRoot, { recursive: true })
    const extension = path.extname(resolvedSource) || '.png'
    const baseName = path.basename(resolvedSource, extension).replace(/[^a-zA-Z0-9._-]+/g, '-')
    const fileName = `${baseName || 'preview'}-${crypto.randomUUID()}${extension}`
    const filePath = path.join(previewRoot, fileName)
    await fs.copyFile(resolvedSource, filePath)
    return {
      filePath,
      fileName,
      fileUrl: toSafeFileUrl(filePath),
    }
  })

  typedIpcHandle('file:prepare-media-input', async (req) => {
    const sourcePath = req.sourcePath?.trim()
    if (!sourcePath) throw new Error('sourcePath is required')
    const resolvedSource = path.resolve(sourcePath)
    const sourceStat = await fs.stat(resolvedSource)
    if (!sourceStat.isFile()) throw new Error('输入媒体不是文件')
    if (sourceStat.size > 72 * 1024 * 1024) {
      throw new Error('输入素材不能超过 72MB')
    }
    const inputRoot = path.join(
      getDefaultCanvasMediaDir(),
      'quick-create-inputs',
      req.kind === 'video' ? 'videos' : req.kind === 'audio' ? 'audios' : 'images',
    )
    await fs.mkdir(inputRoot, { recursive: true })
    const fallbackExtension = req.kind === 'video' ? '.mp4' : req.kind === 'audio' ? '.mp3' : '.png'
    const extension = path.extname(resolvedSource) || fallbackExtension
    const baseName = path
      .basename(resolvedSource, path.extname(resolvedSource))
      .replace(/[^a-zA-Z0-9._-]+/g, '-')
    const fileName = `${baseName || `quick-create-${req.kind}`}-${crypto.randomUUID()}${extension}`
    const filePath = path.join(inputRoot, fileName)
    await fs.copyFile(resolvedSource, filePath)
    log.info(`file:prepare-media-input copied kind=${req.kind} sizeBytes=${sourceStat.size}`)
    return {
      filePath,
      fileName,
      fileUrl: toSafeFileUrl(filePath),
      sizeBytes: sourceStat.size,
    }
  })

  // ─── Playwright Browser Automation Handlers ──────────────────────────

  typedIpcHandle('playwright:status', async () => {
    return buildPlaywrightStatus()
  })

  typedIpcHandle('playwright:install', async (req) => {
    log.info(`playwright:install requested, target=${req.target}`)
    let lastPercent: number | null = null
    const emitInstallProgress = (
      patch: Partial<PlaywrightInstallProgress> &
        Pick<PlaywrightInstallProgress, 'state' | 'message'>,
    ) => {
      pushStreamEvent('stream:playwright:install-progress', {
        target: req.target,
        percent: patch.percent ?? lastPercent,
        logLine: patch.logLine ?? null,
        ...patch,
      })
    }
    emitInstallProgress({
      state: 'starting',
      percent: 0,
      message: req.target === 'browser' ? '准备下载内置 Chromium' : '准备安装 Playwright MCP',
    })
    const onLog = (line: string) => {
      const text = line.trim()
      if (text.length === 0) return
      log.info(`[playwright-install] ${text}`)
      const percentMatch = text.match(/(\d+(?:\.\d+)?)%/)
      const parsedPercent = percentMatch != null ? Number(percentMatch[1]) : null
      if (parsedPercent != null && Number.isFinite(parsedPercent)) {
        lastPercent = Math.max(0, Math.min(100, parsedPercent))
      }
      const lower = text.toLowerCase()
      const state: PlaywrightInstallProgress['state'] =
        req.target === 'browser' && (lower.includes('download') || lower.includes('chromium'))
          ? 'downloading'
          : lower.includes('install') || lower.includes('add')
            ? 'installing'
            : 'verifying'
      emitInstallProgress({
        state,
        message: req.target === 'browser' ? '正在下载内置 Chromium' : '正在安装 Playwright MCP',
        logLine: text,
      })
    }
    const result = req.target === 'mcp' ? await installMcp(onLog) : await installBrowser(onLog)
    // Refresh state after install completes
    detectIntegrity()
    pushStreamEvent('stream:playwright:status', buildPlaywrightStatus())
    emitInstallProgress({
      state: result.success ? 'done' : 'error',
      percent: result.success ? 100 : lastPercent,
      message: result.message,
      logLine: result.message,
    })
    return result
  })

  typedIpcHandle('playwright:reset-config', async () => {
    log.info('playwright:reset-config requested')
    // Don't wire Electron CDP into MCP — Electron exposes multiple targets
    // (main window + side-panel webview + automation view) and Playwright
    // can't reliably pick the right one. Let MCP launch its own Chromium.
    ensureRegistered(getDatabase(), { force: true, cdpEndpoint: null })
    invalidateCache()
    pushStreamEvent('stream:playwright:status', buildPlaywrightStatus())
    return { success: true }
  })

  typedIpcHandle('playwright:set-mode', async (req) => {
    log.info(`playwright:set-mode requested, mode=${req.mode}`)
    ensureRegistered(getDatabase(), {
      mode: req.mode,
      cdpEndpoint: null,
    })
    pushStreamEvent('stream:playwright:status', buildPlaywrightStatus())
    return { success: true, mode: req.mode }
  })

  typedIpcHandle('playwright:set-enabled', async (req) => {
    log.info(`playwright:set-enabled requested, enabled=${req.enabled}`)
    setPlaywrightEnabled(getDatabase(), req.enabled)
    pushStreamEvent('stream:playwright:status', buildPlaywrightStatus())
    return { success: true, enabled: req.enabled }
  })

  // ─── FFmpeg & Video Processing Handlers ─────────────────────────────

  /** 构建 ffmpeg 状态响应（从缓存或重新检测） */
  function buildFfmpegStatus(): import('@spark/protocol').FfmpegStatusResponse {
    const state = getCachedFfmpegIntegrity()
    return {
      ffmpegReady: state?.ffmpegReady ?? false,
      ffmpegSource: state?.ffmpegSource ?? 'none',
      ffmpegVersion: state?.ffmpegVersion ?? null,
      ffprobeReady: state?.ffprobeReady ?? false,
      binaryPath: state?.binaryPath ?? null,
      lastError: state?.lastError ?? null,
    }
  }

  typedIpcHandle('ffmpeg:status', async () => {
    // 主动检测一次，保证返回最新状态
    const state = await detectFfmpegIntegrity()
    return {
      ffmpegReady: state.ffmpegReady,
      ffmpegSource: state.ffmpegSource,
      ffmpegVersion: state.ffmpegVersion,
      ffprobeReady: state.ffprobeReady,
      binaryPath: state.binaryPath,
      lastError: state.lastError,
    }
  })

  typedIpcHandle('ffmpeg:install', async (req) => {
    log.info(`ffmpeg:install requested, artifactId=${req.artifactId ?? '(auto)'}`)

    // 自动选 artifactId：从 manifest 找当前平台的最新 binary.ffmpeg 条目
    let artifactId = req.artifactId
    if (!artifactId) {
      try {
        const manifest = await getSkillRegistryService().fetchSparkManifestForQuery()
        const platformArch = `${process.platform}-${process.arch}`
        const candidates = (manifest.artifacts ?? [])
          .filter(
            (a) =>
              a.type === 'binary' &&
              a.id.startsWith('binary.ffmpeg') &&
              a.platform === process.platform &&
              a.arch === process.arch,
          )
          .sort((a, b) => {
            // 语义版本比较：解析为数字元组，避免字符串比较 "7.10" < "7.9" 的错误
            const parseVer = (s: string): number[] =>
              s.split('.').map((seg) => parseInt(seg.replace(/\D/g, ''), 10) || 0)
            const va = parseVer(a.version)
            const vb = parseVer(b.version)
            const len = Math.max(va.length, vb.length)
            for (let i = 0; i < len; i++) {
              const d = (vb[i] ?? 0) - (va[i] ?? 0)
              if (d !== 0) return d
            }
            return 0
          })
        const candidate = candidates[0]
        if (!candidate) {
          return {
            success: false,
            message: `当前平台 (${platformArch}) 暂无可用的 FFmpeg 安装包。请在 minio 仓库的 index.json 中添加对应条目。`,
          }
        }
        artifactId = candidate.id
      } catch (err) {
        return {
          success: false,
          message: `无法获取安装清单: ${err instanceof Error ? err.message : String(err)}`,
        }
      }
    }

    const emitProgress = (
      state: FfmpegInstallProgress['state'],
      percent: number | null,
      message: string,
      logLine: string | null = null,
    ) => {
      pushStreamEvent('stream:ffmpeg:install-progress', {
        state,
        percent,
        message,
        logLine,
      })
    }
    emitProgress('starting', 0, `准备下载 ${artifactId}`)

    const result = await installFfmpeg(
      async (id, onProgress) => {
        emitProgress('downloading', 0, '正在下载 FFmpeg 二进制包')
        return getSkillRegistryService().installBinaryArtifact(id, {
          onProgress: (downloaded, total) => {
            const percent = total > 0 ? Math.round((downloaded / total) * 100) : null
            emitProgress('downloading', percent, `下载中 ${percent ?? '?'}%`)
            onProgress?.(downloaded, total)
          },
        })
      },
      {
        artifactId,
        onLog: (line) => {
          const text = line.trim()
          if (text) log.info(`[ffmpeg-install] ${text}`)
        },
      },
    )

    emitProgress('verifying', null, '校验安装结果')
    const nextState = await detectFfmpegIntegrity()
    pushStreamEvent('stream:ffmpeg:status', buildFfmpegStatus())
    emitProgress(
      result.success ? 'done' : 'error',
      result.success ? 100 : null,
      result.success
        ? `FFmpeg 安装成功 (版本 ${nextState.ffmpegVersion ?? '?'})`
        : (result.message ?? '安装失败'),
    )
    return result
  })

  typedIpcHandle('binary:install', async (req) => {
    log.info(`binary:install requested, artifactId=${req.artifactId}`)
    const emitProgress = (downloaded: number, total: number) => {
      pushStreamEvent('stream:binary:install-progress', {
        artifactId: req.artifactId,
        downloaded,
        total,
      })
    }
    try {
      const result = await getSkillRegistryService().installBinaryArtifact(req.artifactId, {
        onProgress: emitProgress,
      })
      return { success: true, destPath: result.destPath }
    } catch (err) {
      return {
        success: false,
        message: err instanceof Error ? err.message : String(err),
      }
    }
  })

  /** 通用视频处理 handler：按 operation 分派到 FfmpegRunner 方法 */
  typedIpcHandle(
    'video:process',
    async (req: VideoProcessRequest): Promise<VideoProcessResponse> => {
      return handleVideoProcess(req, (progress) => {
        pushStreamEvent('stream:video:process-progress', {
          requestId: req.requestId,
          percent: progress.percent,
          stage: `frame=${progress.frame} fps=${progress.fps}`,
        })
      })
    },
  )

  /** 视频探测专用通道（只读，无进度） */
  typedIpcHandle('video:probe', async (req: VideoProcessRequest): Promise<VideoProcessResponse> => {
    return handleVideoProcess(req)
  })

  /** 音频节点能力：探测 / 截取 / 变速。复用 handleVideoProcess(kind:'audio')。 */
  typedIpcHandle(
    'canvas:task:audio-probe',
    async (req: VideoProcessRequest): Promise<VideoProcessResponse> => {
      return handleVideoProcess({ ...req, kind: 'audio', operation: 'probe' })
    },
  )

  typedIpcHandle(
    'canvas:task:audio-trim',
    async (req: VideoProcessRequest): Promise<VideoProcessResponse> => {
      return handleVideoProcess({ ...req, kind: 'audio', operation: 'trim' }, (progress) => {
        pushStreamEvent('stream:video:process-progress', {
          requestId: req.requestId,
          percent: progress.percent,
          stage: `frame=${progress.frame} fps=${progress.fps}`,
        })
      })
    },
  )

  typedIpcHandle(
    'canvas:task:audio-speed',
    async (req: VideoProcessRequest): Promise<VideoProcessResponse> => {
      return handleVideoProcess({ ...req, kind: 'audio', operation: 'adjustSpeed' }, (progress) => {
        pushStreamEvent('stream:video:process-progress', {
          requestId: req.requestId,
          percent: progress.percent,
          stage: `frame=${progress.frame} fps=${progress.fps}`,
        })
      })
    },
  )

  typedIpcHandle('browser:open-external', async (req) => {
    log.info('browser:open-external requested')
    await shell.openExternal(
      req.url && req.url.trim().length > 0 ? req.url : 'https://www.yiqibyte.com/',
    )
    return { success: true }
  })

  typedIpcHandle('browser:sub-app-open', async (req) => {
    const browser = getSubAppBrowserService()
    return browser.openWindow({
      url: req.url,
      ...(req.profileId === undefined ? {} : { profileId: req.profileId }),
      ...(req.reuse === undefined ? {} : { reuse: req.reuse }),
      ...(req.show === undefined ? {} : { show: req.show }),
      ...(req.backend === undefined ? {} : { backend: req.backend }),
    })
  })

  typedIpcHandle('browser:sub-app-inspect-media', async (req) => {
    return getSubAppBrowserService().inspectMedia(req.windowId)
  })

  typedIpcHandle('browser:sub-app-download', async (req) => {
    return getSubAppBrowserService().downloadMedia(req.windowId, req.url, req.filename)
  })

  typedIpcHandle('browser:sub-app-close', async (req) => {
    return getSubAppBrowserService().closeWindow(req.windowId)
  })

  typedIpcHandle('browser:sub-app-open-download', async (req) => {
    if (!isInsideDownloads(req.filePath)) {
      return { opened: false, error: '只能打开系统 Downloads 目录中的已下载文件。' }
    }
    const errorMessage = await shell.openPath(path.resolve(req.filePath))
    return errorMessage ? { opened: false, error: errorMessage } : { opened: true }
  })

  typedIpcHandle('browser:sub-app-open-download-folder', async () => {
    const errorMessage = await shell.openPath(app.getPath('downloads'))
    return errorMessage ? { opened: false, error: errorMessage } : { opened: true }
  })

  typedIpcHandle('browser:get-link-metadata', async (req) => ({
    metadata: await fetchLinkMetadata(req.url),
  }))

  typedIpcHandle('html:open-window', async (req) => openHtmlViewerWindow(req))

  typedIpcHandle('html:open-external', async (req) => openHtmlInExternalBrowser(req))

  registerHtmlRuntimeDocIpc()

  // ─── Window Control Handlers ─────────────────────────────────────────────

  typedIpcHandle('window:minimize', async (_req, event) => {
    const win = getWindowForIpcSender(event, getMainWindow)
    if (win) win.minimize()
    return { success: !!win }
  })

  typedIpcHandle('window:maximize', async (_req, event) => {
    const win = getWindowForIpcSender(event, getMainWindow)
    if (win) {
      if (win.isMaximized()) {
        win.unmaximize()
        return { success: true, maximized: false }
      }
      win.maximize()
      return { success: true, maximized: true }
    }
    return { success: false, maximized: false }
  })

  typedIpcHandle('window:close', async (_req, event) => {
    const win = getWindowForIpcSender(event, getMainWindow)
    if (win) win.close()
    return { success: !!win }
  })

  typedIpcHandle('window:is-maximized', async (_req, event) => {
    const win = getWindowForIpcSender(event, getMainWindow)
    return { maximized: win ? win.isMaximized() : false }
  })

  typedIpcHandle('window:set-zoom', async (req, event) => {
    if (event.sender.isDestroyed()) {
      return { success: false, zoomPercent: 100 }
    }
    event.sender.setZoomFactor(req.zoomPercent / 100)
    return {
      success: true,
      zoomPercent: Math.round(event.sender.getZoomFactor() * 100),
    }
  })

  typedIpcHandle('window:ensure-width', async (req) => {
    const win = getMainWindow()
    if (!win) return { success: false, width: 0, changed: false }

    const bounds = win.getBounds()
    if (win.isMaximized() || win.isFullScreen()) {
      autoWindowWidthState = null
      return { success: true, width: bounds.width, changed: false }
    }

    const display = screen.getDisplayMatching(bounds)
    const workArea = display.workArea
    // req.minWidth 是 renderer 侧的 CSS 像素需求；窗口 bounds 是屏幕像素。
    // 界面缩放（zoomFactor ≠ 1）时两者相差 zoom 倍，必须换算后再比较，
    // 否则阈值整体漂移（如 90% 缩放下偏移 +11%），放得下的布局也被判定放不下。
    const zoomFactor = win.webContents.getZoomFactor()
    const targetWidth = Math.min(
      Math.max(MAIN_WINDOW_MIN_WIDTH, Math.ceil(req.minWidth * zoomFactor)),
      workArea.width,
    )
    // req.allowGrow 默认 true（schema 已设置默认值），保持向后兼容。
    // false 时：当前宽度 < target 的 grow 分支被跳过，仅允许 shrink 路径或完全不动。
    // 用于 renderer 的窗口 resize 回调里避免和用户主动拖动打架，
    // 防止"缩小一点又弹回来"的视觉循环。
    const allowGrow = req.allowGrow !== false
    const isAtManagedWidth =
      autoWindowWidthState == null ||
      Math.abs(bounds.width - autoWindowWidthState.managedWidth) <= AUTO_WINDOW_WIDTH_TOLERANCE

    if (!isAtManagedWidth) {
      autoWindowWidthState = null
      if (bounds.width >= targetWidth) {
        return { success: true, width: bounds.width, changed: false }
      }
    }

    let nextWidth: number
    if (bounds.width < targetWidth) {
      if (!allowGrow) {
        // 用户已经主动把窗口拖到比目标小（例如拖窄窗口去腾出桌面空间），
        // 不再把窗口拉回去，避免覆盖用户的拖动意图。
        return { success: true, width: bounds.width, changed: false }
      }
      autoWindowWidthState ??= { baselineWidth: bounds.width, managedWidth: bounds.width }
      nextWidth = targetWidth
    } else if (req.allowShrink === true && autoWindowWidthState != null) {
      nextWidth = Math.max(autoWindowWidthState.baselineWidth, targetWidth)
      if (nextWidth >= bounds.width) {
        return { success: true, width: bounds.width, changed: false }
      }
    } else {
      return { success: true, width: bounds.width, changed: false }
    }

    const maxX = workArea.x + workArea.width - nextWidth
    const nextX = Math.max(workArea.x, Math.min(bounds.x, maxX))

    // animate=false：窗口尺寸瞬时到位。macOS 上 animate=true 会触发系统原生
    // CoreAnimation 平滑过渡，展开统一面板等场景下会出现"宽度一点点拉长"的观感；
    // 这里只是保证窗口容纳最小宽度，不需要缓动动画。
    win.setBounds({ ...bounds, x: nextX, width: nextWidth }, false)
    if (autoWindowWidthState != null) {
      autoWindowWidthState.managedWidth = nextWidth
      if (nextWidth <= autoWindowWidthState.baselineWidth + AUTO_WINDOW_WIDTH_TOLERANCE) {
        autoWindowWidthState = null
      }
    }
    return { success: true, width: nextWidth, changed: nextWidth !== bounds.width }
  })

  // ─── Cloud Auth (对接 spark-edugen/edu-server) ───────────────────────────────
  registerAuthIpc()
  registerAccountSyncIpc()

  // ─── Built-in Terminal Panel (session-scoped PTY dock) ───────────────────────
  registerTerminalIpc()

  registerProviderFilesIpc({
    getProfile: async (id) =>
      (await getProviderService().listProviders()).find((profile) => profile.id === id),
    getApiKey: async (id) => getProviderService().getProviderApiKey(id),
  })

  registerVideoChannelTaskIpc({
    getProfile: async (id) =>
      (await getProviderService().listProviders()).find((profile) => profile.id === id),
    getApiKey: async (id) => getProviderService().getProviderApiKey(id),
  })

  registerProviderVoiceIpc({ getProviderService })

  registerCanvasMediaRepollIpc({
    getProfile: async (id) =>
      (await getProviderService().listProviders()).find((profile) => profile.id === id),
    getApiKey: async (id) => getProviderService().getProviderApiKey(id),
    getRuntime: getMediaTaskRuntimeService,
  })

  // ─── Provider 编辑辅助通道（如 reveal-key）注册入口 ─────────────────────

  // ─── Spark 平台官方模型（NewAPI 受管 Provider）──────────────────────────
  registerPlatformModelIpc()

  // ─── GitHub Connector 持久化与验证通道 ─────────────────────────────────
  registerGitHubConnectorIpc()
  registerPluginRuntimeIpc()

  // ─── Governed Computer Use and encrypted application snapshots ───────────
  registerComputerUseIpc()
  registerApplicationSnapshotIpc()
  registerSidebarOrderIpc()
  registerWorkspaceSearchIpc()
  registerPluginIpc()
  registerSubAppPlatformIpc({
    database: getDatabase(),
    userDataPath: app.getPath('userData'),
    platformVersion: app.getVersion(),
    setRuntimeBridge: (bridge) => getSessionService().setSubAppRuntimeBridge(bridge),
    emitServiceEvent: (event) => pushStreamEvent('stream:subapp:service-event', event),
    emitJobChanged: (event) => pushStreamEvent('stream:subapp:job-changed', event),
  })
  registerCustomToolsIpc()
  registerToolPackagesIpc(
    getSessionService().getToolPackageService(),
    createDesktopToolPackageCapabilities({
      db: getDatabase(),
      sessionService: getSessionService(),
      providerService: getProviderService(),
      computerController: computerUseAgentController,
      resolveMediaProviders: resolveCanvasMediaProviders,
      mediaTaskRuntime: getMediaTaskRuntimeService(),
      defaultMediaOutputDir: getDefaultCanvasMediaDir(),
      assertMediaInputPath: (filePath) => {
        if (!isSafeFilePathAllowed(filePath)) {
          throw new Error('媒体输入文件不在允许读取的项目或应用目录内')
        }
      },
    }),
  )

  log.info('All IPC handlers registered')
}

function toManagedAgent(agent: StorageAgentItem): ManagedAgent {
  return {
    ...agent,
    agentAdapter:
      agent.agentAdapter === 'claude' ||
      agent.agentAdapter === 'claude-sdk' ||
      agent.agentAdapter === 'codex'
        ? agent.agentAdapter
        : 'claude-sdk',
    permissionMode: isProtocolPermissionMode(agent.permissionMode)
      ? agent.permissionMode
      : 'claude-ask',
    reasoningEffort: isProtocolReasoning(agent.reasoningEffort) ? agent.reasoningEffort : 'medium',
  }
}

function toWorkflowItem(workflow: StorageWorkflowItem): ProtocolWorkflowItem {
  return {
    ...workflow,
    graph: toWorkflowGraph(workflow.graph),
  }
}

function toManagedTeam(team: StorageAgentTeamItem): ManagedTeam {
  return {
    id: team.id,
    name: team.name,
    description: team.description,
    builtIn: team.builtIn,
    enabled: team.enabled,
    hostAgentId: team.hostAgentId,
    memberAgentIds: team.memberAgentIds,
    maxDepth: team.maxDepth,
    allowNesting: team.allowNesting,
    prompt: team.prompt,
    metadata: team.metadata,
    maxDiscussionRounds: team.maxDiscussionRounds,
    enablePeerMessaging: team.enablePeerMessaging,
    createdAt: team.createdAt,
    updatedAt: team.updatedAt,
  }
}

function toWorkflowGraph(value: Record<string, unknown>): WorkflowGraph {
  const nodes = Array.isArray(value.nodes)
    ? value.nodes.flatMap((node) => {
        if (node == null || typeof node !== 'object') return []
        const record = node as Record<string, unknown>
        const id = typeof record.id === 'string' ? record.id : ''
        if (!id) return []
        const kind = typeof record.kind === 'string' ? record.kind : 'agent'
        return [
          {
            id,
            kind: isWorkflowNodeKind(kind) ? kind : 'agent',
            title: typeof record.title === 'string' ? record.title : id,
            x: typeof record.x === 'number' ? record.x : 80,
            y: typeof record.y === 'number' ? record.y : 80,
            config:
              record.config != null && typeof record.config === 'object'
                ? (record.config as Record<string, unknown>)
                : {},
          },
        ]
      })
    : []
  const edges = Array.isArray(value.edges)
    ? value.edges.flatMap((edge) => {
        if (edge == null || typeof edge !== 'object') return []
        const record = edge as Record<string, unknown>
        const from = typeof record.from === 'string' ? record.from : ''
        const to = typeof record.to === 'string' ? record.to : ''
        if (!from || !to) return []
        const condition = normalizeWorkflowEdgeCondition(record.condition)
        return [
          condition != null
            ? {
                id: typeof record.id === 'string' ? record.id : `${from}-${to}`,
                from,
                to,
                condition,
              }
            : {
                id: typeof record.id === 'string' ? record.id : `${from}-${to}`,
                from,
                to,
              },
        ]
      })
    : []
  // orientation 由渲染层写入 graph_json，这里白名单透传（仅认 'vertical'，其余视为横向缺省）。
  const orientation: WorkflowOrientation | undefined =
    value.orientation === 'vertical' ? 'vertical' : undefined
  return orientation != null ? { nodes, edges, orientation } : { nodes, edges }
}

function normalizeWorkflowEdgeCondition(condition: unknown): WorkflowEdgeCondition | undefined {
  if (condition == null || typeof condition !== 'object') return undefined
  const record = condition as Record<string, unknown>
  const op = typeof record.op === 'string' ? record.op : ''
  const key = typeof record.key === 'string' ? record.key.trim() : ''
  if (key.length === 0) return undefined
  if (op === 'exists' || op === 'truthy' || op === 'falsy') return { op, key }
  if (op === 'equals' || op === 'not_equals') {
    const value = record.value
    if (
      value === null ||
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'boolean'
    ) {
      return { op, key, value }
    }
  }
  return undefined
}

function isProtocolPermissionMode(value: string): value is ManagedAgent['permissionMode'] {
  return (
    value === 'claude-ask' ||
    value === 'claude-auto-edits' ||
    value === 'claude-plan' ||
    value === 'claude-auto' ||
    value === 'claude-bypass' ||
    value === 'codex-default' ||
    value === 'codex-auto-review' ||
    value === 'codex-full-access'
  )
}

function isProtocolReasoning(value: string): value is ManagedAgent['reasoningEffort'] {
  return (
    value === 'minimal' ||
    value === 'low' ||
    value === 'medium' ||
    value === 'high' ||
    value === 'xhigh' ||
    value === 'max'
  )
}

function isWorkflowNodeKind(
  kind: string,
): kind is ProtocolWorkflowItem['graph']['nodes'][number]['kind'] {
  return (
    kind === 'input' ||
    kind === 'plan' ||
    kind === 'route' ||
    kind === 'agent' ||
    kind === 'subagent' ||
    kind === 'skill' ||
    kind === 'tool' ||
    kind === 'mcp' ||
    kind === 'approval' ||
    kind === 'verify' ||
    kind === 'review' ||
    kind === 'artifact' ||
    kind === 'loop'
  )
}

/**
 * 归一化路径用于相等比较：先 path.resolve，再尝试 realpath 解软链。
 * realpath 失败（路径不存在）时回退到 resolve 结果。
 */
function normalizeRealPath(p: string): string {
  const resolved = path.resolve(p)
  try {
    return realpathSync(resolved)
  } catch {
    return resolved
  }
}

/** 时间戳兜底分支名 spark/YYYYMMDD-HHmmss */
function timestampWorktreeBranch(): string {
  const ts = new Date().toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-')
  return `spark/${ts}`
}

/**
 * 解析 worktree 分支名：优先调用 LLM 按任务生成语义化 slug，
 * 失败则回退到任务文本的本地 slug，最后回退到时间戳。返回含 `spark/` 前缀的完整分支名。
 */
async function resolveWorktreeBranchName(req: {
  taskText?: string
  providerProfileId?: string
  model?: string
}): Promise<string> {
  const taskText = req.taskText?.trim() ?? ''
  if (taskText === '') return timestampWorktreeBranch()

  const localSlug = sanitizeBranchSlug(taskText)
  try {
    if (req.providerProfileId != null && req.providerProfileId !== '') {
      const profile = (await getProviderService().listProviders()).find(
        (p) => p.id === req.providerProfileId,
      )
      if (profile != null && profile.keystoreRef) {
        const apiKey = await resolveProviderApiKeyForProfile(profile)
        const model = req.model?.trim() || profile.defaultModel
        if (apiKey != null && apiKey.trim() !== '' && model != null && model !== '') {
          const slug = await generateWorktreeName({
            providerType: profile.provider,
            apiKey,
            ...(profile.apiEndpoint != null ? { apiEndpoint: profile.apiEndpoint } : {}),
            ...(profile.apiEndpointFullUrl === true ? { apiEndpointFullUrl: true } : {}),
            model,
            taskText,
          })
          if (slug != null && slug.length > 0) return `spark/${slug}`
        }
      }
    }
  } catch (err) {
    log.warn(
      `resolveWorktreeBranchName LLM step failed: ${err instanceof Error ? err.message : String(err)}`,
    )
  }

  return localSlug.length > 0 ? `spark/${localSlug}` : timestampWorktreeBranch()
}

// ─── Hook Helper Functions ─────────────────────────────────────────────────

type HookNodeConfig = { sound: boolean; notification: boolean }
type HookConfigInternal = {
  enabled: boolean
  nodes: Record<HookNode, HookNodeConfig>
}

const DEFAULT_HOOK_CONFIG_INTERNAL: HookConfigInternal = {
  enabled: true,
  nodes: {
    permission_request: { sound: true, notification: true },
    ask_user_question: { sound: true, notification: true },
    session_end: { sound: true, notification: true },
    session_fail: { sound: true, notification: true },
  },
}

function parseHookConfig(
  value: unknown,
  defaults: HookConfigInternal = DEFAULT_HOOK_CONFIG_INTERNAL,
): HookConfigInternal {
  if (value == null || typeof value !== 'object') {
    return defaults
  }
  try {
    const config = value as Partial<HookConfigInternal>
    return {
      enabled: config.enabled ?? defaults.enabled,
      nodes: {
        ...defaults.nodes,
        ...(config.nodes ?? {}),
      },
    }
  } catch {
    return defaults
  }
}

function getNodeDefaultTitle(node: HookNode): string {
  switch (node) {
    case 'permission_request':
      return 'SparkWork - 权限请求'
    case 'ask_user_question':
      return 'SparkWork - 需要您的输入'
    case 'session_end':
      return 'SparkWork - 任务完成'
    case 'session_fail':
      return 'SparkWork - 任务失败'
    default:
      return 'SparkWork'
  }
}

function getNodeDefaultBody(node: HookNode): string {
  switch (node) {
    case 'permission_request':
      return 'Agent 正在请求您的审批'
    case 'ask_user_question':
      return 'Agent 需要您提供更多信息'
    case 'session_end':
      return '当前任务已完成'
    case 'session_fail':
      return '任务执行出错，请检查'
    default:
      return ''
  }
}

function showSystemNotification(
  title: string,
  body: string,
  navigationTarget?: SystemNotificationNavigateRequest,
): void {
  if (
    navigationTarget?.target === 'session' &&
    shouldSuppressSessionNotification(
      navigationTarget.sessionId,
      getMainWindow()?.isFocused() === true,
    )
  ) {
    return
  }
  // 检查系统是否支持通知
  if (!Notification.isSupported()) {
    log.warn('System notifications are not supported on this platform')
    return
  }

  const notification = new Notification({
    title,
    body,
    silent: true, // 不播放系统默认声音（我们已经单独处理 sound）
  })

  notification.on('click', () => {
    // 点击通知时聚焦窗口，并把目标转交给渲染进程完成精确路由。
    const mainWindow = getMainWindow()
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.show()
      mainWindow.focus()
    }
    if (navigationTarget != null) {
      pushStreamEvent('stream:system-notification:navigate', navigationTarget)
    }
  })

  notification.show()
}

// ─── Playwright Status Builder ───────────────────────────────────────────

/**
 * Build a full Playwright status response by combining integrity detection
 * and MCP registration state. The legacy embedded view was removed; the
 * visible in-app browser is exposed separately as spark_browser.
 */
function buildPlaywrightStatus(): import('@spark/protocol').PlaywrightStatusResponse {
  const integrity = detectIntegrity()
  const registration = readRegistration(getDatabase())
  return {
    mcpInstalled: integrity.mcpInstalled,
    mcpVersion: integrity.mcpVersion,
    playwrightInstalled: integrity.playwrightInstalled,
    browserReady: integrity.browserReady,
    browserSource: integrity.browserSource,
    mcpRegistered: registration.registered,
    mcpEnabled: registration.enabled,
    mode: registration.mode,
    viewOpen: false,
    cdpEndpoint: null,
    lastError: integrity.lastError,
  }
}
