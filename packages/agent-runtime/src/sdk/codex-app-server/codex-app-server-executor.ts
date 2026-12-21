import { CodexImageEvents, logCodexImageResult } from '../codex-image-events.js'
import { withCodexChannelImage } from '../codex-channel-image.js'
import { randomUUID } from 'node:crypto'
import { resolveCodexHome, withCodexHome } from '../codex-home.js'
import type { AgentEvent, TurnRuntimeMetrics } from '@spark/protocol'
import {
  createLogger,
  estimateTokensBounded,
  resolveModelContextWindow,
  resolveOpenAiBaseUrl,
  resolveSoftContextLimit,
  resolveSoftContextLimitForWindow,
} from '@spark/shared'
import { extractCodexCompactionEvent } from '../codex-compaction-event.js'
import {
  appendCodexReasoningSummaryDelta,
  createCodexReasoningSummaryState,
  readCodexReasoningSummarySourceId,
  type CodexReasoningSummaryState,
} from '../codex-reasoning-summary.js'
import { createStreamReconnectSignal } from '../codex-stream-reconnect.js'
import {
  CODEX_CONTEXT_POLICY_CONFIG,
  buildCodexContextWindowConfig,
} from '../codex-context-policy.js'
import { resolveCodexPermissionPolicy } from '../codex-permission-policy.js'
import {
  buildCodexSkillConfigOverride,
  createCodexSkillIsolationWarning,
  resolveCodexSkillIsolation,
  type CodexSkillIsolation,
} from '../codex-skill-isolation.js'
import { toCodexReasoningEffort } from '../reasoning-effort.js'
import { StreamTerminalizer } from '../stream-terminalizer.js'
import type {
  CompactCapableExecutor,
  EngineExecutor,
  RateLimitsCapableExecutor,
  SteerCapableExecutor,
  ThreadAttachmentsCapableExecutor,
} from '../engine-executor.js'
import {
  CodexSdkExecutor,
  buildCodexGoalPrompt,
  buildCodexMcpConfig,
  buildCodexMcpEnv,
  buildCodexModelProviderConfig,
  buildCodexSdkPrompt,
  isBenignCodexSdkError,
  prependPathDirs,
  resolveBundledCodexCli,
  stringifyEnv,
} from '../codex-sdk-executor.js'
import { buildCodexModelProviderLaunchItems } from '../codex-cli-executor.js'
import type {
  CodexNativeThreadBinding,
  SDKApprovalResult,
  SDKExecutorConfig,
  SDKPermissionRequestContext,
  SDKTurnAttachment,
} from '../types.js'
import { buildDefaultGitChildEnvironment } from '../../services/git-command.service.js'
import type {
  AppServerGetAccountRateLimitsParams,
  AppServerGetAccountRateLimitsResponse,
  AppServerThreadAttachment,
  AppServerThreadAttachmentAddResponse,
  AppServerThreadParamsBase,
  AppServerTurnStartParams,
  JsonRpcErrorShape,
} from './app-server-protocol.js'
import { CodexAppServerClient } from './codex-app-server-client.js'
import { CodexAppServerRouter, type CodexAppServerRoute } from './codex-app-server-router.js'
import {
  CodexAppServerRuntime,
  createCodexAppServerRuntimeFingerprint,
  createCodexAppServerThreadFingerprint,
} from './codex-app-server-runtime.js'
import {
  CodexAppServerRuntimeSupervisor,
  type CodexRuntimeLease,
} from './codex-runtime-supervisor.js'
import { resolveActiveCodexRuntimeVersion, withCodexModelCatalog } from '../codex-model-catalog.js'
import { diagnoseCodexModelCatalogFailure } from '../codex-model-catalog-diagnostics.js'

/**
 * codex 引擎的 app-server 载具（流式修复主路径）。
 *
 * 背景：`codex exec --experimental-json`（Sdk/Cli 载具底层）在协议层面不投递
 * agent 文本增量（生成期间 0 输出，完成后一次性全文），见
 * docs/plans/2026-08-16-codex-app-server-streaming.md。app-server 传输
 * （codex IDE 扩展同款）提供 token 级 `item/agentMessage/delta`，并附带
 * 思考流、`turn/interrupt` 优雅取消与实时用量。
 *
 * 行为契约（与 CodexSdkExecutor 对齐，renderer / session.service 零改动）：
 * - segmentId 沿用 `codex-sdk-{turnId}-text-{N}`；可见推理摘要按 turn 聚合为一个段。
 * - 终态只经事件流；取消 emit agent_error(CODEX_SDK_CANCELLED) + agent_status(cancelled)。
 * - prepare 阶段（spawn + initialize + thread 建立）失败时静默回退 CodexSdkExecutor，
 *   事件经 raw bridge 转发——最坏情况等于现状，不存在「比 exec 更差」的结局。
 * - 所有 server→client 审批请求必须确定性响应（Phase 1 无交互 UI：默认拒绝、
 *   bypass 档放行），杜绝 turn 挂起（方案风险项 2）。
 * - resume 语义对齐 exec 现状：`thread/resume` 失败（Spark 侧 hash id 无对应
 *   rollout）时静默 `thread/start`——与 `codex exec resume` 对未知 id 的行为一致。
 */

type Listener = (event: AgentEvent) => void
type EventBase = { id: string; sessionId: string; turnId: string; timestamp: string; seq: number }
const log = createLogger('codex-app-server')

type TurnOutcome = { status: 'completed' | 'interrupted' | 'failed'; errorMessage?: string }

/** 测试注入点：替身二进制 / 环境覆盖 / 回退执行器工厂。 */
export interface CodexAppServerExecutorOptions {
  executablePath?: string | undefined
  args?: string[] | undefined
  env?: Record<string, string> | undefined
  /** 默认 `() => new CodexSdkExecutor()`；测试注入 FakeEngineExecutor 验证回退。 */
  createFallback?: (() => EngineExecutor) | undefined
  /** initialize / thread 握手超时（默认 15s）。 */
  handshakeTimeoutMs?: number | undefined
  /** stdout 解析 / 通知处理链异常的兜底出口（不致命，但不应静默）。 */
  onProtocolError?: ((error: Error) => void) | undefined
  /** 由 EngineRegistry 注入；缺省保持旧的每-turn runtime，便于测试和回滚。 */
  runtimeSupervisor?: CodexAppServerRuntimeSupervisor | undefined
}

/** 单个 turn 的流式累积状态（delta 原生，无需前缀切片推断）。 */
type AppServerStreamState = {
  images: CodexImageEvents
  rawText: string
  rawTextSegmentId: string | null
  textSegmentCounter: number
  completedTextBySegmentId: Map<string, string>
  completedTextOrder: string[]
  toolCalledSinceText: boolean
  emittedToolCalls: Set<string>
  reasoningSummary: CodexReasoningSummaryState
}

const INTERRUPT_WATCHDOG_MS = 8_000
const APP_SERVER_CLIENT_INFO = { name: 'spark-agent', version: '1' }

function roundedElapsed(startedAt: number): number {
  return Math.max(0, Math.round(performance.now() - startedAt))
}

export class CodexAppServerExecutor
  implements
    EngineExecutor,
    SteerCapableExecutor,
    CompactCapableExecutor,
    ThreadAttachmentsCapableExecutor,
    RateLimitsCapableExecutor
{
  readonly engine = 'codex' as const

  private readonly listeners = new Set<Listener>()
  private readonly options: CodexAppServerExecutorOptions

  // ── 当前 turn 的运行现场（executeTurn 进入时设置，finally 清空） ──
  private activeSessionId: string | null = null
  private activeSparkTurnId: string | null = null
  private activeConfig: SDKExecutorConfig | null = null
  private activeClient: CodexAppServerClient | null = null
  private activeThreadId: string | null = null
  private activeServerTurnId: string | null = null
  private currentState: AppServerStreamState | null = null
  private streamTerminalizer: StreamTerminalizer | null = null
  private fallbackExecutor: EngineExecutor | null = null
  private turnResolver: ((outcome: TurnOutcome) => void) | null = null
  private processFailureResolver: ((error: Error) => void) | null = null
  private lastThreadParams: AppServerThreadParamsBase | null = null
  private cancelRequested = false
  private interruptWatchdog: NodeJS.Timeout | null = null
  /** 交互审批中挂起的 AbortController（cancel/dispose 时统一 abort，杜绝回调悬挂）。 */
  private readonly pendingApprovals = new Set<AbortController>()

  constructor(options: CodexAppServerExecutorOptions = {}) {
    this.options = options
  }

  onEvent(listener: Listener): void {
    this.listeners.add(listener)
  }

  offEvent(listener: Listener): void {
    this.listeners.delete(listener)
  }

  cancel(): void {
    this.cancelRequested = true
    // 挂起的交互审批统一 abort：审批实现经 signal 感知取消并释放，回退 deny 响应。
    for (const controller of this.pendingApprovals) controller.abort()
    // 回退路径：转发给底层载具，保证 cancel 语义不因回退而丢失。
    if (this.activeClient == null) {
      this.fallbackExecutor?.cancel()
      return
    }
    const client = this.activeClient
    const serverTurnId = this.activeServerTurnId
    if (client.hasExited) return
    if (serverTurnId == null || this.activeThreadId == null) {
      // turn/start 尚未返回：interrupt 无 id 可用，直接杀进程（与 exec abort 等价）。
      client.kill()
      return
    }
    // 优雅中断优先；请求失败（进程僵死/方法不支持）则退回杀进程。
    client
      .request('turn/interrupt', { threadId: this.activeThreadId, turnId: serverTurnId }, 5_000)
      .catch(() => {
        client.kill()
      })
    if (this.interruptWatchdog == null) {
      this.interruptWatchdog = setTimeout(() => {
        if (!client.hasExited) client.kill()
      }, INTERRUPT_WATCHDOG_MS)
      this.interruptWatchdog.unref()
    }
  }

  get steerableTurnId(): string | null {
    return !this.cancelRequested &&
      this.activeClient?.hasExited === false &&
      this.activeThreadId != null &&
      this.activeServerTurnId != null
      ? this.activeSparkTurnId
      : null
  }

  /**
   * 能力：turn 中追加输入（`turn/steer`，P2-2 载具级能力）。
   * 仅在 turn 进行中可用；expectedTurnId 取 turn/start 返回的服务端 turnId，
   * 与协议的前置条件校验对齐（turn 已结束/被中断时请求会被上游拒绝）。
   */
  async steer(input: string): Promise<void> {
    const client = this.activeClient
    const threadId = this.activeThreadId
    const expectedTurnId = this.activeServerTurnId
    if (client == null || threadId == null || expectedTurnId == null) {
      throw new Error('no active codex app-server turn to steer')
    }
    await client.request('turn/steer', {
      threadId,
      expectedTurnId,
      input: [{ type: 'text', text: input }],
    })
  }

  /**
   * 能力：主动触发上下文压缩（`thread/compact/start`，P2-2 载具级能力）。
   * 压缩完成经 `thread/compacted` 通知回流（已在通知分发映射为 context_compaction
   * 事件）；Spark 当前无跨引擎主动压缩策略，消费属后续产品决策。
   */
  async compact(): Promise<void> {
    const client = this.activeClient
    const threadId = this.activeThreadId
    if (client == null || threadId == null) {
      throw new Error('no active codex app-server thread to compact')
    }
    await client.request('thread/compact/start', { threadId })
  }

  /**
   * 能力：会话级 KV（`thread/attachment/*`，codex 0.155.1）。与 turn 生命周期
   * 无关的持久附件：add 幂等、线程 resume 后存活。仅在 turn 活跃窗口内可用
   * （activeClient/activeThreadId 就绪时）；跨 resume 的宿主接线需 lease 池层
   * 长驻访问点，属后续消费（承载会话任务状态/用户偏好）。
   */
  async listThreadAttachments(
    options: { attachmentType?: string } = {},
  ): Promise<AppServerThreadAttachment[]> {
    const { client, threadId } = this.requireActiveAttachmentContext('list')
    const rows: AppServerThreadAttachment[] = []
    let cursor: string | null = null
    do {
      const page = await client.listThreadAttachments({ threadId, cursor })
      rows.push(...page.data)
      cursor = page.nextCursor
    } while (cursor != null && cursor.length > 0)
    // 协议 list 不支持服务端按 type 过滤，客户端过滤兜底。
    return options.attachmentType != null
      ? rows.filter((row) => row.attachmentType === options.attachmentType)
      : rows
  }

  async setThreadAttachment(params: {
    attachmentType: string
    identityKey: string
    payload: unknown
  }): Promise<AppServerThreadAttachmentAddResponse> {
    const { client, threadId } = this.requireActiveAttachmentContext('write')
    return client.addThreadAttachment({ threadId, ...params })
  }

  async removeThreadAttachment(params: {
    attachmentType: string
    identityKey: string
  }): Promise<void> {
    const { client, threadId } = this.requireActiveAttachmentContext('remove')
    await client.removeThreadAttachment({ threadId, ...params })
  }

  /**
   * 能力：账号速率限额查询（`account/rateLimits/read`，codex 0.155.1）。
   * 拉取式 API，宿主（用量面板）按需调用；ordinaryUsageAllowed 为 null 表示
   * 后端不可用，不得从百分比推断恢复。
   */
  async getAccountRateLimits(
    params: AppServerGetAccountRateLimitsParams = {},
  ): Promise<AppServerGetAccountRateLimitsResponse> {
    const client = this.activeClient
    if (client == null) {
      throw new Error('no active codex app-server client to read rate limits')
    }
    return client.getAccountRateLimits(params)
  }

  private requireActiveAttachmentContext(operation: string): {
    client: CodexAppServerClient
    threadId: string
  } {
    const client = this.activeClient
    const threadId = this.activeThreadId
    if (client == null || threadId == null) {
      throw new Error(`no active codex app-server thread to ${operation} attachments`)
    }
    return { client, threadId }
  }

  async executeTurn(
    sessionId: string,
    turnId: string,
    userMessage: string,
    config: SDKExecutorConfig,
  ): Promise<void> {
    this.cancelRequested = false
    const effectiveConfig = withCodexChannelImage(
      await withCodexModelCatalog(await withCodexHome(config)),
    )
    const skillIsolation = resolveCodexSkillIsolation(effectiveConfig.workspaceRootPath, {
      ...process.env,
      ...effectiveConfig.codexCliProvider?.env,
      ...effectiveConfig.customEnv,
    })
    // 图片附件走 Sdk 载具：app-server 的 UserInput 图片变体（url）与 exec 的
    // local_image（本地路径）语义不同，Phase 1 不冒险，文本 turn 才走流式新路径。
    if (turnHasImageAttachments(effectiveConfig.attachments)) {
      await this.runViaFallback(sessionId, turnId, userMessage, effectiveConfig)
      return
    }

    let prepared: {
      client: CodexAppServerClient
      router: CodexAppServerRouter
      lease: CodexRuntimeLease
      threadId: string
      resumedThread: boolean
    } | null = null
    try {
      prepared = await this.prepareSession(sessionId, effectiveConfig, skillIsolation)
    } catch (err) {
      // turn/start 前的准备错误统一交给 Sdk fallback；fallback 自己负责生成
      // 可操作的 agent_error（包括 CODEX_RUNTIME_NOT_INSTALLED）。
      // 这里补一条诊断日志：app-server 启动阶段失败（例如 runtime 拒绝
      // model_catalog_json）否则会在 fallback 之前完全静默，无法定位。
      const prepareFailure = err instanceof Error ? `${err.name}: ${err.message}` : String(err)
      log.warn(
        `会话准备失败，转交 Sdk fallback：${prepareFailure.slice(0, 600)}` +
          (effectiveConfig.codexModelCatalogPath != null
            ? `；catalog=${effectiveConfig.codexModelCatalogPath}`
            : ''),
      )
    }
    if (prepared == null) {
      await this.runViaFallback(sessionId, turnId, userMessage, effectiveConfig)
      return
    }
    if (this.cancelRequested) {
      // cancel 在握手期间到达：session.service 已补发取消终态，这里静默收尾。
      await prepared.lease.release().catch(() => undefined)
      return
    }

    const { client, router, threadId, resumedThread } = prepared
    this.activeSessionId = sessionId
    this.activeSparkTurnId = turnId
    this.activeConfig = effectiveConfig
    this.activeClient = client
    this.activeThreadId = threadId
    const state: AppServerStreamState = {
      images: new CodexImageEvents(effectiveConfig),
      rawText: '',
      rawTextSegmentId: null,
      textSegmentCounter: 0,
      completedTextBySegmentId: new Map(),
      completedTextOrder: [],
      toolCalledSinceText: false,
      emittedToolCalls: new Set(),
      reasoningSummary: createCodexReasoningSummaryState(),
    }
    this.currentState = state
    const streamTerminalizer = new StreamTerminalizer()
    this.streamTerminalizer = streamTerminalizer
    const makeBase = (): EventBase => ({
      id: randomUUID(),
      sessionId,
      turnId,
      timestamp: new Date().toISOString(),
      seq: 0,
    })

    const promptConfig = resumedThread
      ? effectiveConfig
      : withResumeFallbackSystemPrompt(effectiveConfig)
    const prompt = buildCodexSdkPrompt(
      buildCodexGoalPrompt(userMessage, promptConfig),
      promptConfig,
    )
    this.emit({
      ...makeBase(),
      type: 'user_message',
      content: userMessage,
      ...(effectiveConfig.attachments != null && effectiveConfig.attachments.length > 0
        ? {
            attachments: effectiveConfig.attachments.map((attachment) => ({
              type: attachment.type,
              path: attachment.path,
              name: attachment.name,
            })),
          }
        : {}),
    })
    this.emit({
      ...makeBase(),
      type: 'agent_status',
      status: 'thinking',
      message: 'Codex app-server is running',
    })
    this.emit({
      ...makeBase(),
      type: 'context_usage',
      estimatedTokens: estimateTokensBounded(prompt),
      softLimitTokens:
        effectiveConfig.contextWindowTokens != null && effectiveConfig.contextWindowTokens > 0
          ? resolveSoftContextLimitForWindow(effectiveConfig.contextWindowTokens)
          : resolveSoftContextLimit(effectiveConfig.model),
      contextWindowTokens:
        effectiveConfig.contextWindowTokens ?? resolveModelContextWindow(effectiveConfig.model),
      compacted: false,
    })
    this.emitSkillIsolationWarning(skillIsolation, makeBase)
    // MCP 服务状态观测（0.155.1 mcpServerStatus/list）：toolsError 非空即该服务
    // 工具发现失败原因，记入统一日志（后续 MCP 面板可直接复用该查询）；
    // 异步执行、失败静默，不阻塞也不影响 turn 主链路。
    void this.observeMcpServerStatus(client, threadId, sessionId)

    let turnOutcome: TurnOutcome | null = null
    let processFailure: Error | null = null
    const turnSettled = new Promise<void>((resolve) => {
      this.turnResolver = (outcome) => {
        this.activeServerTurnId = null
        turnOutcome = outcome
        resolve()
      }
    })
    const processFailed = new Promise<void>((resolve) => {
      this.processFailureResolver = (error) => {
        processFailure = error
        resolve()
      }
    })
    // TS 不跨闭包收窄可变捕获变量——经声明返回类型的读取器取值。
    const readOutcome = (): TurnOutcome | null => turnOutcome
    const readFailure = (): Error | null => processFailure
    let route: CodexAppServerRoute | null = null
    let invalidateRuntime = false

    try {
      route = router.registerThread(threadId, {
        onNotification: (method, params) => this.dispatchNotification(method, params),
        onServerRequest: (method, params, respond, reject) => {
          this.handleServerRequest(method, params, respond, reject, effectiveConfig)
        },
        onTransportFailure: (error) => this.processFailureResolver?.(error),
      })
      const turnParams: AppServerTurnStartParams = {
        threadId,
        ...(effectiveConfig.clientUserMessageId != null
          ? { clientUserMessageId: effectiveConfig.clientUserMessageId }
          : {}),
        input: [{ type: 'text', text: prompt }],
        ...buildAppServerTurnPermissionParams(effectiveConfig),
        serviceTier: effectiveConfig.fastMode === true ? 'fast' : null,
      }
      const effort = toCodexReasoningEffort(effectiveConfig.reasoningEffort)
      if (effort != null) turnParams.effort = effort
      effectiveConfig.invocationObserver?.({
        transport: 'codex-app-server',
        request: {
          threadId,
          clientUserMessageId: turnParams.clientUserMessageId ?? null,
          input: turnParams.input,
          effort: turnParams.effort ?? null,
          serviceTier: turnParams.serviceTier ?? null,
          approvalPolicy: turnParams.approvalPolicy ?? null,
          approvalsReviewer: turnParams.approvalsReviewer ?? null,
          sandboxPolicy: turnParams.sandboxPolicy ?? null,
          threadParams: sanitizeThreadParamsForDiagnostics(this.lastThreadParams),
        },
      })
      const turnStartAt = performance.now()
      let turnResponse: { turn?: { id?: string } }
      try {
        turnResponse = await client.request<{ turn?: { id?: string } }>('turn/start', turnParams)
      } finally {
        const turnStartMs = roundedElapsed(turnStartAt)
        this.options.runtimeSupervisor?.recordTurnStart(turnStartMs, prepared.lease.warm)
        effectiveConfig.runtimeMetricsObserver?.({
          appServerTurnStartMs: turnStartMs,
        })
      }
      const serverTurnId = turnResponse.turn?.id
      if (typeof serverTurnId !== 'string' || serverTurnId.length === 0) {
        throw new Error('codex app-server turn/start returned no turn id')
      }
      this.activeServerTurnId = serverTurnId
      // bindTurn 同步回放早到的通知，回放期间 cancel 已有 turnId，会自行发送
      // interrupt。只对绑定前发生的取消走原先的 kill 兜底。
      const cancelledBeforeBinding = this.cancelRequested
      route.bindTurn(serverTurnId)
      if (cancelledBeforeBinding) {
        // cancel 在 turn/start 返回前到达且尚未拿到 turnId：杀进程，
        // 进程退出会触发 processFailure / pending reject，进入下方取消收尾。
        client.kill()
      }

      await Promise.race([turnSettled, processFailed])

      const failure = readFailure()
      if (failure != null) throw failure
      const outcome = readOutcome()
      if (outcome == null) {
        throw new Error('codex app-server turn ended without a terminal notification')
      }

      if (outcome.status === 'interrupted') {
        for (const event of streamTerminalizer.finalize(makeBase)) this.emit(event)
        this.emit({
          ...makeBase(),
          type: 'agent_error',
          code: 'CODEX_SDK_CANCELLED',
          message: 'Codex app-server turn was interrupted',
          retryable: false,
        })
        this.emit({
          ...makeBase(),
          type: 'agent_status',
          status: 'cancelled',
          message: 'Codex app-server turn interrupted',
        })
        return
      }

      if (outcome.status === 'failed') {
        const message = outcome.errorMessage ?? 'Codex turn failed'
        this.emit({
          ...makeBase(),
          type: 'agent_error',
          code: 'CODEX_SDK_TURN_FAILED',
          message,
          retryable: true,
          rawError: message,
        })
      }

      completeRawTextSegment(state)
      const finalText = getCompletedAssistantText(state)
      if (finalText.trim().length > 0) {
        this.emit({
          ...makeBase(),
          type: 'assistant_message',
          mode: 'complete',
          content: finalText,
          provider: 'codex',
          isFinal: true,
          segmentId: `codex-sdk-${turnId}`,
        })
      }
      this.emit({
        ...makeBase(),
        type: 'agent_status',
        status: 'completed',
      })
    } catch (err) {
      invalidateRuntime = true
      const aborted = this.cancelRequested
      const rawMessage = err instanceof Error ? `${err.name}: ${err.message}` : String(err)
      const catalogDiagnosis = aborted
        ? null
        : await diagnoseCodexModelCatalogFailure({
            rawMessage,
            catalogPath: effectiveConfig.codexModelCatalogPath,
            runtimeVersion: resolveActiveCodexRuntimeVersion(),
          })
      for (const event of streamTerminalizer.finalize(makeBase)) this.emit(event)
      this.emit({
        ...makeBase(),
        type: 'agent_error',
        code: catalogDiagnosis?.code ?? (aborted ? 'CODEX_SDK_CANCELLED' : 'CODEX_APPSERVER_ERROR'),
        message: aborted
          ? 'Codex app-server run was cancelled'
          : (catalogDiagnosis?.message ?? (err instanceof Error ? err.message : String(err))),
        retryable: !aborted,
        rawError: rawMessage,
      })
      this.emit({
        ...makeBase(),
        type: 'agent_status',
        status: aborted ? 'cancelled' : 'error',
        message: aborted ? 'Codex app-server cancelled' : 'Codex app-server failed',
      })
      if (!aborted) throw err
    } finally {
      if (this.interruptWatchdog != null) {
        clearTimeout(this.interruptWatchdog)
        this.interruptWatchdog = null
      }
      for (const controller of this.pendingApprovals) controller.abort()
      route?.close()
      this.turnResolver = null
      this.processFailureResolver = null
      this.activeConfig = null
      this.activeClient = null
      this.activeThreadId = null
      this.activeServerTurnId = null
      this.currentState = null
      if (this.streamTerminalizer === streamTerminalizer) this.streamTerminalizer = null
      await prepared.lease
        .release({ invalidate: invalidateRuntime || client.hasExited })
        .catch(() => undefined)
    }
  }

  // ── prepare / fallback ────────────────────────────────────────────────────

  private async prepareSession(
    sessionId: string,
    config: SDKExecutorConfig,
    skillIsolation: CodexSkillIsolation,
  ): Promise<{
    client: CodexAppServerClient
    router: CodexAppServerRouter
    lease: CodexRuntimeLease
    threadId: string
    resumedThread: boolean
  } | null> {
    const prepareStartedAt = performance.now()
    const lifecycleMetrics: TurnRuntimeMetrics = {}
    const publishLifecycleMetrics = (patch: TurnRuntimeMetrics = {}): void => {
      config.runtimeMetricsObserver?.({
        ...lifecycleMetrics,
        ...patch,
        appServerPrepareMs: roundedElapsed(prepareStartedAt),
      })
    }
    let executablePath = this.options.executablePath
    let pathDirs: string[] = []
    if (executablePath == null) {
      const bundled = resolveBundledCodexCli()
      if (bundled == null) {
        // 始终回退 Sdk 载具：生产态由 SPARK_CODEX_REQUIRE_RUNTIME 让 fallback
        // 生成 CODEX_RUNTIME_NOT_INSTALLED；开发态仍可继续尝试 PATH/bundled CLI。
        publishLifecycleMetrics({ appServerFallback: true })
        return null
      }
      executablePath = bundled.executablePath
      pathDirs = bundled.pathDirs
    }
    const env = {
      ...(this.options.env ?? buildAppServerEnv(config, pathDirs)),
      CODEX_HOME: resolveCodexHome(config),
    }
    const runtimeArgs = buildCodexAppServerArgs(
      this.options.args,
      config.codexModelCatalogPath,
      config.codexCliProvider,
    )
    const runtimeFingerprint = createCodexAppServerRuntimeFingerprint({
      executablePath,
      args: runtimeArgs,
      env,
    })
    let lease: CodexRuntimeLease | null = null
    try {
      const createRuntime = () =>
        CodexAppServerRuntime.start({
          executablePath,
          args: runtimeArgs,
          env,
          clientInfo: APP_SERVER_CLIENT_INFO,
          handshakeTimeoutMs: this.options.handshakeTimeoutMs,
          onProtocolError: this.options.onProtocolError,
        })
      const acquireStartedAt = performance.now()
      if (this.options.runtimeSupervisor != null) {
        const runtimeLeaseKey = config.codexRuntimeLeaseKey?.trim() || sessionId
        lease = await this.options.runtimeSupervisor.acquire(
          runtimeLeaseKey,
          runtimeFingerprint,
          createRuntime,
          { resources: config.codexRuntimeResources },
        )
      } else {
        const runtime = await createRuntime()
        let released = false
        lease = {
          runtime,
          warm: false,
          release: async () => {
            if (released) return
            released = true
            await runtime.dispose()
          },
        }
      }
      lifecycleMetrics.appServerAcquireMs = roundedElapsed(acquireStartedAt)
      lifecycleMetrics.appServerRuntimeWarm = lease.warm
      if (!lease.warm) {
        lifecycleMetrics.appServerSpawnMs = lease.runtime.startupMetrics.spawnMs
        lifecycleMetrics.appServerInitializeMs = lease.runtime.startupMetrics.initializeMs
      }
      const { client, router } = lease.runtime
      const threadParams = buildAppServerThreadParams(config, skillIsolation)
      const threadFingerprint = createCodexAppServerThreadFingerprint(threadParams)
      this.lastThreadParams = threadParams
      const bindingKey =
        this.options.runtimeSupervisor != null && config.codexNativeThreadBindingKey != null
          ? config.codexNativeThreadBindingKey.trim()
          : ''
      if (bindingKey.length > 0) {
        const loadedThreadId = lease.runtime.findLoadedThread(bindingKey, threadFingerprint)
        if (loadedThreadId != null) {
          lifecycleMetrics.appServerThreadMode = 'loaded'
          this.options.runtimeSupervisor?.recordThreadMode('loaded')
          publishLifecycleMetrics()
          return {
            client,
            router,
            lease,
            threadId: loadedThreadId,
            resumedThread: true,
          }
        }
      }
      let resumeFailed = false
      const persistedBinding = config.codexNativeThreadBindings?.find(
        (binding) =>
          binding.bindingKey === bindingKey &&
          binding.runtimeFingerprint === runtimeFingerprint &&
          binding.threadFingerprint === threadFingerprint,
      )
      const nativeResumeThreadId =
        bindingKey.length > 0 && persistedBinding != null ? persistedBinding.threadId : null
      const legacyResumeThreadId =
        bindingKey.length === 0 && config.sdkSessionId != null && config.continueSession === true
          ? config.sdkSessionId
          : null
      const resumeThreadId = nativeResumeThreadId ?? legacyResumeThreadId
      if (resumeThreadId != null) {
        const resumeStartedAt = performance.now()
        try {
          const resumed = await client.request<{ thread?: { id?: string } }>(
            'thread/resume',
            { ...threadParams, threadId: resumeThreadId },
            30_000,
          )
          const threadId = resumed.thread?.id
          if (typeof threadId === 'string' && threadId.length > 0) {
            if (bindingKey.length > 0) {
              await this.rememberNativeThreadBinding({
                runtime: lease.runtime,
                config,
                bindingKey,
                threadId,
                runtimeFingerprint,
                threadFingerprint,
                requirePersistence: false,
              })
            }
            lifecycleMetrics.appServerThreadResumeMs = roundedElapsed(resumeStartedAt)
            lifecycleMetrics.appServerThreadMode = 'resume'
            this.options.runtimeSupervisor?.recordThreadMode('resume')
            publishLifecycleMetrics()
            return { client, router, lease, threadId, resumedThread: true }
          }
        } catch {
          lifecycleMetrics.appServerThreadResumeMs = roundedElapsed(resumeStartedAt)
          resumeFailed = true
          // exec 载具对未知 session id 的既有行为是静默新开线程，这里保持等价。
        }
      }
      const threadStartAt = performance.now()
      const started = await client.request<{ thread?: { id?: string } }>(
        'thread/start',
        threadParams,
        30_000,
      )
      const threadId = started.thread?.id
      lifecycleMetrics.appServerThreadStartMs = roundedElapsed(threadStartAt)
      const threadMode = resumeFailed ? 'resume-fallback-start' : 'start'
      lifecycleMetrics.appServerThreadMode = threadMode
      this.options.runtimeSupervisor?.recordThreadMode(threadMode)
      if (typeof threadId !== 'string' || threadId.length === 0) {
        throw new Error('codex app-server thread/start returned no thread id')
      }
      if (bindingKey.length > 0) {
        await this.rememberNativeThreadBinding({
          runtime: lease.runtime,
          config,
          bindingKey,
          threadId,
          runtimeFingerprint,
          threadFingerprint,
          requirePersistence: true,
        })
      }
      publishLifecycleMetrics()
      return { client, router, lease, threadId, resumedThread: false }
    } catch {
      publishLifecycleMetrics({ appServerFallback: true })
      await lease?.release({ invalidate: true }).catch(() => undefined)
      return null
    }
  }

  private async rememberNativeThreadBinding(params: {
    runtime: CodexAppServerRuntime
    config: SDKExecutorConfig
    bindingKey: string
    threadId: string
    runtimeFingerprint: string
    threadFingerprint: string
    requirePersistence: boolean
  }): Promise<void> {
    params.runtime.rememberLoadedThread(
      params.bindingKey,
      params.threadFingerprint,
      params.threadId,
    )
    const observer = params.config.codexNativeThreadBindingObserver
    if (observer == null) {
      if (params.requirePersistence) {
        throw new Error('fresh codex native thread requires a persistence observer')
      }
      return
    }
    const binding: CodexNativeThreadBinding = {
      bindingKey: params.bindingKey,
      threadId: params.threadId,
      runtimeFingerprint: params.runtimeFingerprint,
      threadFingerprint: params.threadFingerprint,
    }
    try {
      await observer(binding)
    } catch (error) {
      const cause = error instanceof Error ? error : new Error(String(error))
      const failure = new Error(`failed to persist codex native thread binding: ${cause.message}`)
      this.options.onProtocolError?.(failure)
      if (params.requirePersistence) throw failure
    }
  }

  private async runViaFallback(
    sessionId: string,
    turnId: string,
    userMessage: string,
    config: SDKExecutorConfig,
  ): Promise<void> {
    const createFallback = this.options.createFallback ?? (() => new CodexSdkExecutor())
    const fallback = createFallback()
    const bridge = (event: AgentEvent): void => {
      // raw 转发：回退载具自带 StreamTerminalizer，这里不得再套一层。
      for (const listener of this.listeners) listener(event)
    }
    fallback.onEvent(bridge)
    this.fallbackExecutor = fallback
    try {
      await fallback.executeTurn(
        sessionId,
        turnId,
        userMessage,
        withResumeFallbackSystemPrompt(config),
      )
    } finally {
      this.fallbackExecutor = null
      fallback.offEvent(bridge)
    }
  }

  // ── 通知分发（app-server v2 → AgentEvent） ───────────────────────────────

  private dispatchNotification(method: string, params: unknown): void {
    // 无主通知守卫：prepare 阶段（turn 尚未开始）与 turn 收尾后（dispose 有
    // 2s 超时竞态，进程可能仍短暂存活并吐出迟到行）一律丢弃——否则会以
    // 空 sessionId/turnId 产出脏事件（落库 + 迟到 agent_error 干扰会话状态）。
    if (this.activeSessionId == null || this.currentState == null) return
    const record = (params ?? {}) as Record<string, unknown>
    switch (method) {
      case 'item/agentMessage/delta': {
        const delta = readString(record.delta)
        if (delta != null && delta.length > 0) this.emitAgentTextDelta(delta)
        return
      }
      // raw reasoning 属于模型内部推理，不进入用户可见消息；仅展示 concise summary。
      case 'item/reasoning/textDelta':
        return
      case 'item/reasoning/summaryTextDelta': {
        const delta = readString(record.delta)
        const itemId = readString(record.itemId)
        if (delta != null && delta.length > 0 && itemId != null) {
          const content = appendCodexReasoningSummaryDelta(
            this.currentState.reasoningSummary,
            readCodexReasoningSummarySourceId(record, itemId),
            delta,
          )
          this.emit({
            type: 'agent_thinking',
            mode: 'delta',
            content,
            segmentId: `codex-sdk-thinking-${this.requireTurnId()}`,
            ...this.makeCurrentBase(),
          })
        }
        return
      }
      case 'item/commandExecution/outputDelta': {
        const delta = readString(record.delta)
        const itemId = readString(record.itemId)
        if (delta != null && delta.length > 0 && itemId != null) {
          this.emit({
            type: 'terminal_output',
            toolCallId: itemId,
            stream: 'stdout',
            data: delta,
            isFinal: false,
            ...this.makeCurrentBase(),
          })
        }
        return
      }
      case 'item/started':
        this.dispatchItemLifecycle(false, record)
        return
      case 'item/completed':
        this.dispatchItemLifecycle(true, record)
        return
      case 'turn/started':
        this.emit({
          type: 'agent_status',
          status: 'thinking',
          message: 'Codex app-server turn started',
          ...this.makeCurrentBase(),
        })
        return
      case 'turn/completed': {
        const turn = (record.turn ?? {}) as {
          status?: string
          error?: { message?: string } | null
        }
        const status =
          turn.status === 'interrupted' || turn.status === 'failed' ? turn.status : 'completed'
        this.turnResolver?.({
          status,
          ...(turn.error?.message != null ? { errorMessage: turn.error.message } : {}),
        })
        return
      }
      case 'error': {
        const message = readNestedMessage(record.error)
        if (message != null && isBenignCodexSdkError(message)) return
        // 流式断线自动重连是自恢复过程信号，降级为 runtime_signal，
        // 避免前端把「正在重连」渲染成整轮失败（见 codex-stream-reconnect.ts）。
        if (message != null) {
          const reconnectSignal = createStreamReconnectSignal(message, this.makeCurrentBase())
          if (reconnectSignal != null) {
            this.emit(reconnectSignal)
            return
          }
        }
        const willRetry = record.willRetry !== false
        this.emit({
          type: 'agent_error',
          code: 'CODEX_SDK_STREAM_ERROR',
          message: message ?? 'codex app-server stream error',
          retryable: willRetry,
          rawError: message ?? 'codex app-server stream error',
          ...this.makeCurrentBase(),
        })
        return
      }
      case 'thread/tokenUsage/updated': {
        const usage = record.tokenUsage as
          | {
              last?: {
                inputTokens?: number
                outputTokens?: number
                cachedInputTokens?: number
                reasoningOutputTokens?: number
              }
              modelContextWindow?: number | null
            }
          | undefined
        // `total` 是 native thread 跨 turn 的累计值；usage_update 的既有契约是本轮
        // 快照，必须使用 `last`，否则第 N 轮会把前 N-1 轮再次计入审计与成本台账。
        const last = usage?.last
        if (
          last == null ||
          typeof last.inputTokens !== 'number' ||
          typeof last.outputTokens !== 'number'
        ) {
          return
        }
        this.emit({
          type: 'usage_update',
          provider: 'codex',
          model: this.activeConfig?.model ?? '',
          inputTokens: last.inputTokens,
          outputTokens: last.outputTokens,
          cacheHitTokens: typeof last.cachedInputTokens === 'number' ? last.cachedInputTokens : 0,
          reasoningOutputTokens:
            typeof last.reasoningOutputTokens === 'number' ? last.reasoningOutputTokens : 0,
          ...this.makeCurrentBase(),
        })
        // app-server 的 `last` 来自 TokenUsageInfo.last_token_usage：每次 Responses API
        // 完成后用最新单次请求 usage 覆盖；`total` 才是 native thread 累计消耗。
        // 独立事件让上下文仪表不再猜测 usage_update 到底是单次请求还是整轮累计。
        if (Number.isFinite(last.inputTokens) && last.inputTokens > 0) {
          const modelContextWindow =
            typeof usage?.modelContextWindow === 'number' &&
            Number.isFinite(usage.modelContextWindow) &&
            usage.modelContextWindow > 0
              ? Math.trunc(usage.modelContextWindow)
              : null
          this.emit({
            type: 'runtime_context_snapshot',
            provider: 'codex',
            model: this.activeConfig?.model ?? '',
            source: 'codex_app_server',
            usedTokens: Math.trunc(last.inputTokens),
            cachedInputTokens:
              typeof last.cachedInputTokens === 'number' &&
              Number.isFinite(last.cachedInputTokens) &&
              last.cachedInputTokens > 0
                ? Math.trunc(last.cachedInputTokens)
                : 0,
            contextWindowTokens: modelContextWindow,
            ...this.makeCurrentBase(),
          })
        }
        return
      }
      case 'thread/compacted': {
        const compactEvent = extractCodexCompactionEvent(
          record,
          'codex_sdk',
          this.makeCurrentBase(),
        )
        if (compactEvent != null) this.emit(compactEvent)
        return
      }
      case 'turn/plan/updated': {
        // codex 0.16x app-server 的结构化计划步骤通知（旧 todo_list 条目的继任者，
        // 0.167.0 schema：TurnPlanUpdatedNotification，plan: [{step,status}] +
        // 可选 explanation）。映射为 todo_write 工具对，与旧载具（codex-sdk/cli
        // executor 的 todo_list → todo_write）及前端提取契约
        // （extractLatestTodoProgressTasks 按 toolCallId 关联最新快照）保持一致。
        // 同一轮多次更新复用同一 toolCallId：tool_call 去重，tool_result 始终携带
        // 最新清单，前端按 id 取末次覆盖。
        const steps = Array.isArray(record.plan) ? record.plan : []
        const todos = steps.flatMap((step): Array<{ content: string; status: string }> => {
          if (step == null || typeof step !== 'object') return []
          const entry = step as { step?: unknown; status?: unknown }
          if (typeof entry.step !== 'string' || entry.step.length === 0) return []
          // codex 的 camelCase 状态映射为前端 normalizeTodo 认可的三态。
          const status =
            entry.status === 'completed'
              ? 'completed'
              : entry.status === 'inProgress'
                ? 'in_progress'
                : 'pending'
          return [{ content: entry.step, status }]
        })
        if (todos.length === 0) return
        const state = this.currentState
        if (state == null) return
        state.toolCalledSinceText = true
        const toolCallId = `turn-plan-${this.requireTurnId()}`
        this.emitToolCallOnce(state, toolCallId, 'todo_write', { todos }, 'builtin')
        this.emit({
          type: 'tool_result',
          toolCallId,
          toolName: 'todo_write',
          status: 'success',
          output: { todos },
          ...this.makeCurrentBase(),
        })
        return
      }
      default:
        // 未消费的通知（fs/changed、account/* 等）静默忽略。
        return
    }
  }

  private dispatchItemLifecycle(completed: boolean, record: Record<string, unknown>): void {
    const state = this.currentState
    if (state == null) return
    const item = record.item as
      | {
          type?: string
          id?: string
          text?: string
          command?: string
          status?: string
          aggregatedOutput?: string | null
          exitCode?: number | null
          server?: string
          tool?: string
          arguments?: unknown
          result?: unknown
          error?: { message?: string } | null
          changes?: Array<{ kind?: string; path?: string }>
          query?: string
          items?: unknown
          message?: string
        }
      | undefined
    if (item == null || typeof item.type !== 'string' || typeof item.id !== 'string') return
    if (
      state.images.handle(
        item,
        completed,
        () => this.makeCurrentBase(),
        (event) => this.emit(event),
      )
    ) {
      state.toolCalledSinceText = true
      return
    }
    // 注意：每个 emit 独立 makeCurrentBase()——事件 id 是 agent_events 主键，
    // 一次生成多事件复用会触发 UNIQUE constraint failed（生产 0.10.13 崩溃事故）。
    switch (item.type) {
      case 'agentMessage': {
        // completed 的 text 是该条目全文；delta 路径已流式投递过，
        // 这里补 complete（复用当前 raw 段；无 delta 到达时防御性新开段）。
        if (!completed || typeof item.text !== 'string') return
        const activeSegmentId = state.rawTextSegmentId
        // 空完成文本防御：completed text 为空但 delta 已累积时保留流式内容，
        // 否则该段会被空文本覆盖并丢段（final 汇总与渲染 complete 双丢）。
        if (item.text.length === 0 && activeSegmentId == null) return
        const segmentId = activeSegmentId ?? nextTextSegmentId(state, this.requireTurnId())
        const content = item.text.length > 0 ? item.text : state.rawText
        recordCompletedSegment(state, segmentId, content)
        this.emit({
          type: 'assistant_message',
          mode: 'complete',
          content,
          provider: 'codex',
          isFinal: false,
          segmentId,
          ...this.makeCurrentBase(),
        })
        state.rawText = ''
        state.rawTextSegmentId = null
        return
      }
      case 'commandExecution': {
        state.toolCalledSinceText = true
        this.emitToolCallOnce(state, item.id, 'bash', { command: item.command ?? '' }, 'builtin')
        if (!completed) return
        const aggregated = item.aggregatedOutput ?? ''
        this.emit({
          type: 'terminal_output',
          toolCallId: item.id,
          stream: 'stdout',
          data: '',
          isFinal: true,
          exitCode: item.exitCode ?? (item.status === 'completed' ? 0 : 1),
          ...this.makeCurrentBase(),
        })
        this.emit({
          type: 'tool_result',
          toolCallId: item.id,
          toolName: 'bash',
          status: item.status === 'completed' ? 'success' : 'error',
          output: aggregated,
          ...(item.status !== 'completed' ? { error: aggregated || 'Command failed' } : {}),
          ...this.makeCurrentBase(),
        })
        return
      }
      case 'mcpToolCall': {
        state.toolCalledSinceText = true
        const toolName = `mcp__${item.server ?? 'unknown'}__${item.tool ?? 'unknown'}`
        this.emitToolCallOnce(
          state,
          item.id,
          toolName,
          normalizeToolInput(item.arguments),
          'mcp',
          item.server,
        )
        if (!completed) return
        this.emit({
          type: 'tool_result',
          toolCallId: item.id,
          toolName,
          status: item.status === 'completed' ? 'success' : 'error',
          ...(item.status === 'completed' ? { output: item.result ?? null } : {}),
          ...(item.status === 'failed' ? { error: item.error?.message ?? 'MCP tool failed' } : {}),
          ...this.makeCurrentBase(),
        })
        return
      }
      case 'fileChange': {
        state.toolCalledSinceText = true
        // changes 非数组（server 端形状异常）直接丢弃：for...of 对不可迭代
        // 值会抛 TypeError 并沿通知链穿透成主进程崩溃。
        if (!completed || item.status !== 'completed' || !Array.isArray(item.changes)) return
        for (const change of item.changes) {
          if (change.kind == null || change.path == null) continue
          this.emit({
            type: 'file_change',
            changeType: mapPatchKind(change.kind as 'add' | 'delete' | 'update'),
            path: change.path,
            ...this.makeCurrentBase(),
          })
        }
        return
      }
      case 'webSearch': {
        state.toolCalledSinceText = true
        const query = typeof item.query === 'string' ? item.query : ''
        this.emitToolCallOnce(state, item.id, 'web_search', { query }, 'builtin')
        if (!completed) return
        this.emit({
          type: 'tool_result',
          toolCallId: item.id,
          toolName: 'web_search',
          status: 'success',
          output: { query },
          ...this.makeCurrentBase(),
        })
        return
      }
      case 'todoList':
      case 'todo_list': {
        // 对齐 Sdk 载具与方案映射表：todo 更新映射 todo_write 工具对。
        // 每次 todo 版本（started/completed）都带 tool_result（tool_call 去重），
        // 渲染层按 toolCallId 关联最新版本。
        // 说明：0.167.0 官方 schema（ThreadItem 19 变体）尚无此条目类型，
        // todoList（camelCase 推定）/ todo_list（旧 SDK 流拼写）双兼容，
        // 上游任一形态落地即可接住。
        state.toolCalledSinceText = true
        const todos = Array.isArray(item.items) ? item.items : []
        this.emitToolCallOnce(state, item.id, 'todo_write', { todos }, 'builtin')
        this.emit({
          type: 'tool_result',
          toolCallId: item.id,
          toolName: 'todo_write',
          status: 'success',
          output: { todos },
          ...this.makeCurrentBase(),
        })
        return
      }
      case 'error': {
        // 条目级错误（对齐 Sdk 载具 CODEX_SDK_ITEM_ERROR）；良性错误静默。
        const message = typeof item.message === 'string' ? item.message : ''
        if (message.length === 0 || isBenignCodexSdkError(message)) return
        this.emit({
          type: 'agent_error',
          code: 'CODEX_SDK_ITEM_ERROR',
          message,
          retryable: true,
          rawError: message,
          ...this.makeCurrentBase(),
        })
        return
      }
      case 'contextCompaction': {
        if (!completed) return
        const compactEvent = extractCodexCompactionEvent(
          { type: 'contextCompaction' },
          'codex_sdk',
          this.makeCurrentBase(),
        )
        if (compactEvent != null) this.emit(compactEvent)
        return
      }
      default: {
        // v2 ThreadItem 联合未收录的新变体：0.155.1 v1 ResponseItem 的
        // configuration_update（后端路由模型的 reasoning 配置变化）在 v2 侧以
        // camelCase 出现时在此显式识别并记日志，其余未知变体保持静默忽略。
        const rawType = (item as { type?: string }).type
        if (rawType === 'configurationUpdate' || rawType === 'configuration_update') {
          const effort = (item as { reasoning?: { effort?: unknown } }).reasoning?.effort
          log.info('Codex backend reasoning configuration updated', {
            itemRawType: rawType,
            effort: typeof effort === 'string' ? effort : null,
          })
        }
        return
      }
    }
  }

  private async observeMcpServerStatus(
    client: CodexAppServerClient,
    threadId: string,
    sessionId: string,
  ): Promise<void> {
    try {
      const response = await client.listMcpServerStatus({ threadId }, 10_000)
      for (const server of response.data) {
        if (typeof server?.toolsError === 'string' && server.toolsError.length > 0) {
          log.warn(`MCP 工具发现失败：server=${server.name}`, {
            sessionId,
            threadId,
            runtimeStatus: server.runtimeStatus ?? null,
            toolsError: server.toolsError,
          })
        }
      }
    } catch (err) {
      log.debug('mcpServerStatus/list 查询失败（不影响 turn）', {
        sessionId,
        reason: err instanceof Error ? err.message : String(err),
      })
    }
  }

  private emitAgentTextDelta(delta: string): void {
    const state = this.currentState
    if (state == null) return
    if (state.toolCalledSinceText) {
      completeRawTextSegment(state)
      state.rawText = ''
      state.rawTextSegmentId = null
      state.toolCalledSinceText = false
    }
    if (state.rawTextSegmentId == null) {
      state.textSegmentCounter += 1
      state.rawTextSegmentId = `codex-sdk-${this.requireTurnId()}-text-${state.textSegmentCounter}`
    }
    state.rawText += delta
    this.emit({
      type: 'assistant_message',
      mode: 'delta',
      content: delta,
      provider: 'codex',
      isFinal: false,
      segmentId: state.rawTextSegmentId,
      ...this.makeCurrentBase(),
    })
  }

  /**
   * server→client 审批请求的分流（P2-1 交互审批回路）：
   * - 命令/文件变更类审批且宿主提供 approvalCallback 且非 unattended → 交互回路，
   *   用户决策映射 accept / acceptForSession / deny；
   * - 其余（无回调 / unattended / 权限画像类 / 未知方法）→ 确定性响应兜底，
   *   任何路径都保证 respond 被调用，杜绝上游 turn 挂起。
   */
  private handleServerRequest(
    method: string,
    params: unknown,
    respond: (result: unknown) => void,
    reject: (error: JsonRpcErrorShape) => void,
    config: SDKExecutorConfig,
  ): void {
    // 迟到的审批请求（turn 已收尾 / 握手期到达）：不再打扰审批 UI——
    // 对已死 turn 弹出的审批卡必然作废，直接走确定性响应兜底。
    if (this.activeSessionId == null || this.turnResolver == null) {
      respondToServerRequest(method, params, respond, reject, config)
      return
    }
    const interactive = classifyInteractiveApproval(method, params)
    if (interactive != null && config.approvalCallback != null && config.unattended !== true) {
      void this.resolveInteractiveApproval(interactive, method, params, config)
        .then((decision) => {
          respond({ decision })
        })
        .catch(() => {
          respond({ decision: 'deny' })
        })
      return
    }
    respondToServerRequest(method, params, respond, reject, config)
  }

  private async resolveInteractiveApproval(
    approval: { toolName: string; toolInput: Record<string, unknown> },
    method: string,
    params: unknown,
    config: SDKExecutorConfig,
  ): Promise<'accept' | 'acceptForSession' | 'deny'> {
    const record = (params ?? {}) as Record<string, unknown>
    const controller = new AbortController()
    this.pendingApprovals.add(controller)
    // cancel 后迟到到达的审批请求：不再打扰审批 UI（turn 即将收尾），
    // 直接确定性拒绝，避免用户看到一张必然作废的审批卡。
    if (this.cancelRequested) return 'deny'
    this.emit({
      type: 'agent_status',
      status: 'waiting_permission',
      message: `Waiting for approval: ${approval.toolName}`,
      ...this.makeCurrentBase(),
    })
    try {
      const context: SDKPermissionRequestContext = {
        signal: controller.signal,
        toolUseID: typeof record.itemId === 'string' ? record.itemId : '',
        requestId: `${method}:${randomUUID()}`,
      }
      const raw: boolean | SDKApprovalResult = await config.approvalCallback!(
        this.activeSessionId ?? '',
        approval.toolName,
        approval.toolInput,
        context,
      )
      if (raw === true) return 'accept'
      if (typeof raw === 'object' && raw.allowed === true) {
        return raw.scope != null && raw.scope !== 'once' ? 'acceptForSession' : 'accept'
      }
      return 'deny'
    } finally {
      this.pendingApprovals.delete(controller)
      this.emit({
        type: 'agent_status',
        status: 'thinking',
        message: 'Resuming after approval',
        ...this.makeCurrentBase(),
      })
    }
  }

  private emitToolCallOnce(
    state: AppServerStreamState,
    toolCallId: string,
    toolName: string,
    toolInput: Record<string, unknown>,
    source: 'builtin' | 'mcp',
    mcpServerId?: string,
  ): void {
    if (state.emittedToolCalls.has(toolCallId)) return
    state.emittedToolCalls.add(toolCallId)
    this.emit({
      type: 'tool_call',
      toolCallId,
      toolName,
      toolInput,
      source,
      ...(mcpServerId != null ? { mcpServerId } : {}),
      ...this.makeCurrentBase(),
    })
    this.emit({
      type: 'agent_status',
      status: 'calling_tool',
      message: `Calling ${toolName}`,
      ...this.makeCurrentBase(),
    })
  }

  private emit(event: AgentEvent): void {
    logCodexImageResult(event)
    this.streamTerminalizer?.observe(event)
    for (const listener of this.listeners) listener(event)
  }

  private emitSkillIsolationWarning(
    isolation: CodexSkillIsolation,
    makeBase: () => EventBase,
  ): void {
    const warning = createCodexSkillIsolationWarning(isolation, makeBase())
    if (warning != null) this.emit(warning)
  }

  private makeCurrentBase(): EventBase {
    return {
      id: randomUUID(),
      sessionId: this.activeSessionId ?? '',
      turnId: this.activeSparkTurnId ?? '',
      timestamp: new Date().toISOString(),
      seq: 0,
    }
  }

  private requireTurnId(): string {
    return this.activeSparkTurnId ?? 'unknown'
  }
}

// ── 纯函数助手 ─────────────────────────────────────────────────────────────

function buildAppServerEnv(config: SDKExecutorConfig, pathDirs: string[]): Record<string, string> {
  const env = stringifyEnv(
    buildDefaultGitChildEnvironment({
      ...process.env,
      ...(config.codexCliProvider?.env ?? {}),
      ...(config.customEnv ?? {}),
      ...buildCodexMcpEnv(config.mcpServers),
    }),
  )
  if (pathDirs.length > 0) prependPathDirs(env, pathDirs)
  if (config.apiKey != null && config.apiKey.length > 0) {
    // 与 @openai/codex-sdk 一致：api key 经 CODEX_API_KEY 传递。
    env.CODEX_API_KEY = config.apiKey
  }
  return env
}

/** 构建 thread/start 的参数与 config 覆盖；导出供单测锁定 openai_base_url 归一化。 */
export function buildAppServerThreadParams(
  config: SDKExecutorConfig,
  skillIsolation: CodexSkillIsolation,
): AppServerThreadParamsBase {
  const policy = resolveCodexPermissionPolicy(config.permissionMode, config.unattended === true)
  const sandboxWorkspaceWrite: Record<string, unknown> = {
    network_access: config.networkAccessEnabled ?? false,
  }
  if (config.additionalDirectories != null && config.additionalDirectories.length > 0) {
    sandboxWorkspaceWrite.writable_roots = [...config.additionalDirectories]
  }
  const configOverrides: Record<string, unknown> = {
    model_reasoning_summary: 'concise',
    show_raw_agent_reasoning: false,
    hide_agent_reasoning: false,
    ...CODEX_CONTEXT_POLICY_CONFIG,
    ...buildCodexContextWindowConfig(config.contextWindowTokens),
    ...(policy.approvalsReviewer == null ? {} : { approvals_reviewer: policy.approvalsReviewer }),
    ...buildCodexModelProviderConfig(config),
    ...buildCodexMcpConfig(config.mcpServers),
    ...buildCodexSkillConfigOverride(skillIsolation),
    sandbox_workspace_write: sandboxWorkspaceWrite,
    web_search: config.webSearchMode ?? (config.webSearchEnabled === true ? 'live' : 'disabled'),
    // Codex 在 openai_base_url 后自行追加 /responses（或 /chat/completions）：
    // 经共享规则归一化，裸根地址补 /v1，避免拼成 …/responses → 404。
    ...(config.apiEndpoint != null && config.apiEndpoint.trim().length > 0
      ? {
          openai_base_url: resolveOpenAiBaseUrl(config.apiEndpoint, {
            ...(config.apiEndpointFullUrl === true ? { fullUrl: true } : {}),
          }),
        }
      : {}),
  }
  return {
    cwd: config.workspaceRootPath,
    model: config.model,
    sandbox: policy.sandboxMode,
    approvalPolicy: policy.approvalPolicy,
    ...(policy.approvalsReviewer == null ? {} : { approvalsReviewer: policy.approvalsReviewer }),
    config: configOverrides,
  }
}

export function buildCodexAppServerArgs(
  args: readonly string[] | undefined,
  modelCatalogPath: string | undefined,
  provider?: SDKExecutorConfig['codexCliProvider'],
): string[] | undefined {
  const configItems: string[] = []
  if (modelCatalogPath != null && modelCatalogPath.trim().length > 0) {
    configItems.push(`model_catalog_json=${JSON.stringify(modelCatalogPath)}`)
  }
  // codex ≥ 0.161 的 provider 准入按进程级「当前 provider 选择」校验（openai/codex#57840），
  // 隔离 home 的 config.toml 不含渠道定义，必须以启动覆盖注入，否则 turn/start 被
  // ModelProviderMismatch（-32600）拒绝。详见 buildCodexModelProviderLaunchItems 注释。
  if (provider != null) {
    configItems.push(...buildCodexModelProviderLaunchItems(provider))
  }
  if (configItems.length === 0) {
    return args == null ? undefined : [...args]
  }
  // 测试替身和受管调用方可能传入自定义 argv；只有 Codex 的 app-server
  // 入口接受 `-c`，不要把配置参数误追加到其他可执行文件的参数中。
  if (args != null && args[0] !== 'app-server') return [...args]
  const result = [...(args == null ? ['app-server'] : args)]
  for (const item of configItems) {
    result.push('-c', item)
  }
  return result
}

/**
 * 权限是官方 `turn/start` 的 sticky turn 级配置：每轮都显式下发，保证用户在 Spark
 * 切换权限后当前 turn 立即生效，同时不必为权限变化丢弃已加载的 native thread。
 * reviewer 必须始终显式给出；否则从 auto_review 切回默认档时会沿用上轮 sticky 值。
 */
function buildAppServerTurnPermissionParams(
  config: SDKExecutorConfig,
): Pick<AppServerTurnStartParams, 'approvalPolicy' | 'approvalsReviewer' | 'sandboxPolicy'> {
  const policy = resolveCodexPermissionPolicy(config.permissionMode, config.unattended === true)
  return {
    approvalPolicy: policy.approvalPolicy,
    approvalsReviewer: policy.approvalsReviewer ?? 'user',
    sandboxPolicy:
      policy.sandboxMode === 'danger-full-access'
        ? { type: 'dangerFullAccess' }
        : {
            type: 'workspaceWrite',
            writableRoots: [...(config.additionalDirectories ?? [])],
            networkAccess: config.networkAccessEnabled ?? false,
            excludeTmpdirEnvVar: false,
            excludeSlashTmp: false,
          },
  }
}

/** native resume 成功时省略备用历史；fresh thread / SDK fallback 才把它并入系统上下文。 */
function withResumeFallbackSystemPrompt(config: SDKExecutorConfig): SDKExecutorConfig {
  const fallback = config.resumeFallbackSystemPrompt?.trim()
  if (fallback == null || fallback.length === 0) return config
  const current = config.systemPrompt?.trim()
  const next: SDKExecutorConfig = { ...config }
  delete next.resumeFallbackSystemPrompt
  next.systemPrompt = current != null && current.length > 0 ? `${current}\n\n${fallback}` : fallback
  return next
}

function sanitizeThreadParamsForDiagnostics(params: AppServerThreadParamsBase | null): unknown {
  if (params == null) return null
  return {
    cwd: params.cwd,
    model: params.model,
    sandbox: params.sandbox,
    approvalPolicy: params.approvalPolicy,
    config: '[redacted]',
  }
}

/**
 * Phase 1 审批兜底：无交互 UI，全部确定性响应，杜绝挂起。
 * - bypassPermissions / codex-full-access：用户已显式选择放行 → accept。
 * - 其余（含 unattended、无 approvalCallback）：deny——与 exec 载具「无客户端时
 *   升级请求不通过」的可观测效果等价（操作被拒、agent 收到反馈继续）。
 *   交互路径（approvalCallback 可用且非 unattended）在 handleServerRequest 分流。
 */
function respondToServerRequest(
  method: string,
  _params: unknown,
  respond: (result: unknown) => void,
  reject: (error: JsonRpcErrorShape) => void,
  config: SDKExecutorConfig,
): void {
  const allow =
    config.permissionMode === 'codex-full-access' || config.permissionMode === 'claude-bypass'
  const decision = allow ? 'accept' : 'deny'
  switch (method) {
    case 'item/commandExecution/requestApproval':
    case 'item/fileChange/requestApproval':
    case 'applyPatchApproval':
    case 'execCommandApproval':
      respond({ decision })
      return
    case 'item/permissions/requestApproval':
      // 附加权限画像（越界写/网络）不按需授予：空 profile = 全部拒绝。
      respond({ permissions: { fileSystem: null, network: null }, scope: 'turn' })
      return
    case 'item/tool/requestUserInput':
      // 无问卷 UI：空答案集 = 全部未回答。
      respond({ answers: {} })
      return
    case 'mcpServer/elicitation/request':
      respond({ action: 'cancel' })
      return
    default:
      // 未知 server 请求：以方法不存在回拒，保证上游尽快失败而不是挂起。
      reject({ code: -32601, message: `spark client does not support ${method}` })
  }
}

function turnHasImageAttachments(attachments: SDKTurnAttachment[] | undefined): boolean {
  return (attachments ?? []).some((attachment) => attachment.type === 'image')
}

/**
 * 可路由到宿主 approvalCallback 的交互审批（工具语义明确的命令/文件变更类）。
 * 权限画像（item/permissions/requestApproval）与问卷类不在此列，走确定性兜底。
 */
function classifyInteractiveApproval(
  method: string,
  params: unknown,
): { toolName: string; toolInput: Record<string, unknown> } | null {
  const record = (params ?? {}) as Record<string, unknown>
  switch (method) {
    case 'item/commandExecution/requestApproval':
    case 'execCommandApproval':
      return {
        toolName: 'bash',
        toolInput: { command: typeof record.command === 'string' ? record.command : '' },
      }
    case 'item/fileChange/requestApproval':
    case 'applyPatchApproval':
      return {
        toolName: 'apply_patch',
        toolInput: {
          ...(typeof record.reason === 'string' ? { reason: record.reason } : {}),
          ...(typeof record.itemId === 'string' ? { itemId: record.itemId } : {}),
        },
      }
    default:
      return null
  }
}

function nextTextSegmentId(state: AppServerStreamState, turnId: string): string {
  state.textSegmentCounter += 1
  return `codex-sdk-${turnId}-text-${state.textSegmentCounter}`
}

function recordCompletedSegment(
  state: AppServerStreamState,
  segmentId: string,
  text: string,
): void {
  if (!state.completedTextBySegmentId.has(segmentId)) state.completedTextOrder.push(segmentId)
  state.completedTextBySegmentId.set(segmentId, text)
}

function completeRawTextSegment(state: AppServerStreamState): void {
  const segmentId = state.rawTextSegmentId
  if (segmentId == null || state.rawText.trim().length === 0) return
  recordCompletedSegment(state, segmentId, state.rawText)
}

function getCompletedAssistantText(state: AppServerStreamState): string {
  return state.completedTextOrder
    .map((id) => state.completedTextBySegmentId.get(id) ?? '')
    .filter((text) => text.trim().length > 0)
    .join('\n\n')
}

function mapPatchKind(kind: 'add' | 'delete' | 'update'): 'create' | 'delete' | 'modify' {
  if (kind === 'add') return 'create'
  if (kind === 'delete') return 'delete'
  return 'modify'
}

function normalizeToolInput(value: unknown): Record<string, unknown> {
  if (value != null && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>
  }
  return { input: value }
}

function readString(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

function readNestedMessage(value: unknown): string | null {
  if (value != null && typeof value === 'object' && !Array.isArray(value)) {
    const message = (value as { message?: unknown }).message
    if (typeof message === 'string') return message
  }
  return null
}
