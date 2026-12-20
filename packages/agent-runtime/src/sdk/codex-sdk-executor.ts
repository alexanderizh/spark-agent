import { CodexImageEvents, logCodexImageResult } from './codex-image-events.js'
import {
  withCodexChannelImage,
  CodexImageServer,
  codexChannelImagePrompt,
} from './codex-channel-image.js'
import { randomUUID } from 'node:crypto'
import { withCodexHome } from './codex-home.js'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { delimiter, dirname, join } from 'node:path'
import type {
  Codex,
  Thread,
  ThreadEvent,
  ThreadItem,
  Input,
  CodexOptions,
  ThreadOptions,
} from '@openai/codex-sdk'
import type { AgentEvent } from '@spark/protocol'
import {
  createLogger,
  estimateTokensBounded,
  resolveModelContextWindow,
  resolveOpenAiBaseUrl,
  resolveSoftContextLimit,
  resolveSoftContextLimitForWindow,
} from '@spark/shared'
import { extractCodexCompactionEvent } from './codex-compaction-event.js'
import {
  appendCodexReasoningSummaryDelta,
  createCodexReasoningSummaryState,
  readCodexReasoningSummaryItemId,
  readCodexReasoningSummarySourceId,
  type CodexReasoningSummaryState,
} from './codex-reasoning-summary.js'
import { createStreamReconnectSignal } from './codex-stream-reconnect.js'
import {
  CODEX_CONTEXT_POLICY_CONFIG,
  buildCodexContextWindowConfig,
} from './codex-context-policy.js'
import { resolveCodexPermissionPolicy } from './codex-permission-policy.js'
import {
  buildCodexSkillConfigOverride,
  createCodexSkillIsolationWarning,
  resolveCodexSkillIsolation,
  type CodexSkillIsolation,
} from './codex-skill-isolation.js'
import { toCodexReasoningEffort } from './reasoning-effort.js'
import { StreamTerminalizer } from './stream-terminalizer.js'
import type { EngineExecutor } from './engine-executor.js'
import type { SDKExecutorConfig, SDKMcpServerConfig, SDKTurnAttachment } from './types.js'
import { codexTargetTriple, resolveManagedCodexCli } from './codex-runtime.js'
import { buildDefaultGitChildEnvironment } from '../services/git-command.service.js'
import { resolveActiveCodexRuntimeVersion, withCodexModelCatalog } from './codex-model-catalog.js'
import { diagnoseCodexModelCatalogFailure } from './codex-model-catalog-diagnostics.js'

type Listener = (event: AgentEvent) => void
type EventBase = { id: string; sessionId: string; turnId: string; timestamp: string; seq: number }
const log = createLogger('codex-sdk-executor')
type CodexSdkModule = typeof import('@openai/codex-sdk')
type CodexThread = Thread
type CodexClient = Codex
export type CodexConfigValue = string | number | boolean | CodexConfigValue[] | CodexConfigObject
export type CodexConfigObject = { [key: string]: CodexConfigValue }
type BundledCodexCli = { executablePath: string; pathDirs: string[] }
type StreamState = {
  images: CodexImageEvents
  textByItemId: Map<string, string>
  textSegmentIdByItemId: Map<string, string>
  textSegmentCounter: number
  rawText: string
  rawTextSegmentId: string | null
  rawDeltaActive: boolean
  toolCalledSinceText: boolean
  completedTextBySegmentId: Map<string, string>
  completedTextOrder: string[]
  thinkingByItemId: Map<string, string>
  streamedReasoningItemIds: Set<string>
  reasoningSummary: CodexReasoningSummaryState
  activeCommandOutputById: Map<string, string>
  emittedToolCalls: Set<string>
}

export class CodexSDKNotAvailableError extends Error {
  constructor(cause?: unknown) {
    super('OpenAI Codex SDK is not installed or could not be loaded')
    this.name = 'CodexSDKNotAvailableError'
    if (cause != null) this.cause = cause
  }
}

export class CodexRuntimeNotInstalledError extends Error {
  constructor() {
    super('Codex native runtime 未安装。请打开“设置 → 完整性”下载 Codex 运行时，然后重试。')
    this.name = 'CodexRuntimeNotInstalledError'
  }
}

export function codexSdkExecutionErrorCode(error: unknown, aborted: boolean): string {
  if (aborted) return 'CODEX_SDK_CANCELLED'
  if (error instanceof CodexRuntimeNotInstalledError) return 'CODEX_RUNTIME_NOT_INSTALLED'
  return 'CODEX_SDK_ERROR'
}

let codexSdkLoadPromise: Promise<CodexSdkModule> | null = null

export async function isCodexSDKAvailable(): Promise<boolean> {
  try {
    await loadCodexSdk()
    return true
  } catch {
    return false
  }
}

async function loadCodexSdk(): Promise<CodexSdkModule> {
  codexSdkLoadPromise ??= import('@openai/codex-sdk').catch((err: unknown) => {
    codexSdkLoadPromise = null
    throw new CodexSDKNotAvailableError(err)
  })
  return codexSdkLoadPromise
}

export class CodexSdkExecutor implements EngineExecutor {
  readonly engine = 'codex' as const

  private listeners = new Set<Listener>()
  private abortController: AbortController | null = null
  private thread: CodexThread | null = null
  private streamTerminalizer: StreamTerminalizer | null = null

  onEvent(listener: Listener): void {
    this.listeners.add(listener)
  }

  offEvent(listener: Listener): void {
    this.listeners.delete(listener)
  }

  cancel(): void {
    this.abortController?.abort()
  }

  async executeTurn(
    sessionId: string,
    turnId: string,
    userMessage: string,
    config: SDKExecutorConfig,
  ): Promise<void> {
    const effectiveConfig = withCodexChannelImage(
      await withCodexModelCatalog(await withCodexHome(config)),
    )
    const makeBase = (): EventBase => ({
      id: randomUUID(),
      sessionId,
      turnId,
      timestamp: new Date().toISOString(),
      seq: 0,
    })
    const prompt = buildCodexSdkPrompt(
      buildCodexGoalPrompt(userMessage, effectiveConfig),
      effectiveConfig,
    )
    const input = buildCodexSdkInput(prompt, effectiveConfig.attachments)
    const controller = new AbortController()
    const streamTerminalizer = new StreamTerminalizer()
    const skillIsolation = resolveCodexSkillIsolation(effectiveConfig.workspaceRootPath, {
      ...process.env,
      ...effectiveConfig.codexCliProvider?.env,
      ...effectiveConfig.customEnv,
    })
    this.abortController = controller
    this.streamTerminalizer = streamTerminalizer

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
      message: 'OpenAI Codex SDK is running',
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

    try {
      const sdk = await loadCodexSdk()
      const codexOptions = buildCodexOptions(effectiveConfig, skillIsolation)
      const threadOptions = buildThreadOptions(effectiveConfig)
      effectiveConfig.invocationObserver?.({
        transport: 'codex-sdk',
        request: {
          input,
          clientOptions: sanitizeCodexClientOptions(codexOptions),
          threadOptions,
        },
      })
      const codex = new sdk.Codex(codexOptions) as CodexClient
      const thread =
        effectiveConfig.sdkSessionId != null && effectiveConfig.continueSession === true
          ? codex.resumeThread(effectiveConfig.sdkSessionId, threadOptions)
          : codex.startThread(threadOptions)
      this.thread = thread

      const state: StreamState = {
        images: new CodexImageEvents(effectiveConfig),
        textByItemId: new Map(),
        textSegmentIdByItemId: new Map(),
        textSegmentCounter: 0,
        rawText: '',
        rawTextSegmentId: null,
        rawDeltaActive: false,
        toolCalledSinceText: false,
        completedTextBySegmentId: new Map(),
        completedTextOrder: [],
        thinkingByItemId: new Map(),
        streamedReasoningItemIds: new Set(),
        reasoningSummary: createCodexReasoningSummaryState(),
        activeCommandOutputById: new Map(),
        emittedToolCalls: new Set(),
      }
      const streamed = await thread.runStreamed(input, { signal: controller.signal })
      for await (const event of streamed.events) {
        this.dispatchEvent(event, makeBase, effectiveConfig, state)
      }

      completeCodexSdkRawTextSegment(state)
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
      const aborted = controller.signal.aborted
      const rawMessage = err instanceof Error ? `${err.name}: ${err.message}` : String(err)
      // 模型目录不兼容是环境问题，原始 serde 文本对用户没有意义；
      // 统一翻译成可操作提示，并停用该目录让下一轮直接恢复。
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
        code: catalogDiagnosis?.code ?? codexSdkExecutionErrorCode(err, aborted),
        message: aborted
          ? 'Codex SDK run was cancelled'
          : (catalogDiagnosis?.message ?? (err instanceof Error ? err.message : String(err))),
        retryable: !aborted,
        rawError: rawMessage,
      })
      this.emit({
        ...makeBase(),
        type: 'agent_status',
        status: aborted ? 'cancelled' : 'error',
        message: aborted ? 'Codex SDK cancelled' : 'Codex SDK failed',
      })
      if (!aborted) throw err
    } finally {
      if (this.abortController === controller) this.abortController = null
      if (this.streamTerminalizer === streamTerminalizer) this.streamTerminalizer = null
      this.thread = null
    }
  }

  private dispatchEvent(
    event: ThreadEvent,
    makeBase: () => EventBase,
    config: SDKExecutorConfig,
    state: StreamState,
  ): void {
    const compactEvent = extractCodexCompactionEvent(
      event as unknown as Record<string, unknown>,
      'codex_sdk',
      makeBase(),
    )
    if (compactEvent != null) {
      this.emit(compactEvent)
      return
    }

    if (this.dispatchRawDeltaEvent(event as unknown as Record<string, unknown>, makeBase, state)) {
      return
    }

    switch (event.type) {
      case 'thread.started':
        this.emit({
          ...makeBase(),
          type: 'agent_status',
          status: 'thinking',
          message: `Codex SDK thread started: ${event.thread_id}`,
        })
        return
      case 'turn.started':
        this.emit({
          ...makeBase(),
          type: 'agent_status',
          status: 'thinking',
          message: 'Codex SDK turn started',
        })
        return
      case 'turn.completed':
        this.emit({
          ...makeBase(),
          type: 'usage_update',
          provider: 'codex',
          model: config.model,
          inputTokens: event.usage.input_tokens,
          outputTokens: event.usage.output_tokens,
          cacheHitTokens: event.usage.cached_input_tokens,
          reasoningOutputTokens: event.usage.reasoning_output_tokens,
        })
        return
      case 'turn.failed':
        this.emit({
          ...makeBase(),
          type: 'agent_error',
          code: 'CODEX_SDK_TURN_FAILED',
          message: event.error.message,
          retryable: true,
          rawError: event.error.message,
        })
        return
      case 'error':
        if (isBenignCodexSdkError(event.message)) return
        // 流式断线自动重连是自恢复过程信号，降级为 runtime_signal，
        // 避免前端把「正在重连」渲染成整轮失败（见 codex-stream-reconnect.ts）。
        {
          const reconnectSignal = createStreamReconnectSignal(event.message, makeBase())
          if (reconnectSignal != null) {
            this.emit(reconnectSignal)
            return
          }
        }
        this.emit({
          ...makeBase(),
          type: 'agent_error',
          code: 'CODEX_SDK_STREAM_ERROR',
          message: event.message,
          retryable: true,
          rawError: event.message,
        })
        return
      case 'item.started':
      case 'item.updated':
      case 'item.completed':
        this.dispatchItemEvent(event.type, event.item, makeBase, state)
        return
    }
  }

  private dispatchItemEvent(
    eventType: 'item.started' | 'item.updated' | 'item.completed',
    item: ThreadItem,
    makeBase: () => EventBase,
    state: StreamState,
  ): void {
    const completed = eventType === 'item.completed'
    if (state.images.handle(item, completed, makeBase, (event) => this.emit(event))) {
      state.toolCalledSinceText = true
      return
    }
    switch (item.type) {
      case 'agent_message': {
        const segmentId = codexSdkTextSegmentId(state, item.id, makeBase().turnId, item.text)
        const previous =
          state.rawDeltaActive && state.rawTextSegmentId === segmentId
            ? state.rawText
            : (state.textByItemId.get(item.id) ?? '')
        const delta = computeDelta(item.text, previous)
        if (delta.length > 0) {
          this.emit({
            ...makeBase(),
            type: 'assistant_message',
            mode: 'delta',
            content: delta,
            provider: 'codex',
            isFinal: false,
            segmentId,
          })
        }
        state.textByItemId.set(item.id, item.text)
        if (state.rawTextSegmentId === segmentId) {
          state.rawText = item.text
          state.rawDeltaActive = false
        }
        if (completed) {
          if (!state.completedTextBySegmentId.has(segmentId))
            state.completedTextOrder.push(segmentId)
          state.completedTextBySegmentId.set(segmentId, item.text)
          this.emit({
            ...makeBase(),
            type: 'assistant_message',
            mode: 'complete',
            content: item.text,
            provider: 'codex',
            isFinal: false,
            segmentId,
          })
        }
        return
      }
      case 'reasoning': {
        if (state.streamedReasoningItemIds.has(item.id)) {
          state.thinkingByItemId.set(item.id, item.text)
          return
        }
        const previous = state.thinkingByItemId.get(item.id) ?? ''
        const delta = computeDelta(item.text, previous)
        if (delta.length > 0) {
          const content = appendCodexReasoningSummaryDelta(state.reasoningSummary, item.id, delta)
          this.emit({
            ...makeBase(),
            type: 'agent_thinking',
            mode: 'delta',
            content,
            segmentId: `codex-sdk-thinking-${makeBase().turnId}`,
          })
        }
        state.thinkingByItemId.set(item.id, item.text)
        return
      }
      case 'command_execution':
        state.toolCalledSinceText = true
        this.dispatchCommandItem(item, makeBase, state)
        return
      case 'mcp_tool_call':
        state.toolCalledSinceText = true
        this.dispatchMcpToolItem(item, makeBase, state)
        return
      case 'file_change':
        state.toolCalledSinceText = true
        if (completed && item.status === 'completed') {
          for (const change of item.changes) {
            this.emit({
              ...makeBase(),
              type: 'file_change',
              changeType: mapPatchKind(change.kind),
              path: change.path,
            })
          }
        }
        return
      case 'web_search':
        state.toolCalledSinceText = true
        this.emitToolCallOnce(
          state,
          item.id,
          'web_search',
          { query: item.query },
          'builtin',
          makeBase,
        )
        if (completed) {
          this.emit({
            ...makeBase(),
            type: 'tool_result',
            toolCallId: item.id,
            toolName: 'web_search',
            status: 'success',
            output: { query: item.query },
          })
        }
        return
      case 'todo_list':
        state.toolCalledSinceText = true
        this.emitToolCallOnce(
          state,
          item.id,
          'todo_write',
          { todos: item.items },
          'builtin',
          makeBase,
        )
        this.emit({
          ...makeBase(),
          type: 'tool_result',
          toolCallId: item.id,
          toolName: 'todo_write',
          status: 'success',
          output: { todos: item.items },
        })
        return
      case 'error':
        if (isBenignCodexSdkError(item.message)) return
        this.emit({
          ...makeBase(),
          type: 'agent_error',
          code: 'CODEX_SDK_ITEM_ERROR',
          message: item.message,
          retryable: true,
          rawError: item.message,
        })
        return
      default: {
        // 0.155.1 v1 ResponseItem 新增 configuration_update（后端路由模型的 reasoning
        // 配置变化）。TS ThreadItem 联合尚未收录该变体，此处显式识别并记日志，
        // 避免上游补入联合或运行时下发时被静默吞掉；对用户不可见，不 emit 事件。
        const rawType = (item as { type?: string }).type
        if (rawType === 'configuration_update') {
          const effort = (item as { reasoning?: { effort?: unknown } }).reasoning?.effort
          log.info('Codex backend reasoning configuration updated', {
            effort: typeof effort === 'string' ? effort : null,
          })
        }
        return
      }
    }
  }

  private dispatchRawDeltaEvent(
    event: Record<string, unknown>,
    makeBase: () => EventBase,
    state: StreamState,
  ): boolean {
    const type = typeof event.type === 'string' ? event.type : ''
    if (type === 'response.output_text.delta') {
      const delta = typeof event.delta === 'string' ? event.delta : ''
      if (delta.length > 0) {
        if (state.toolCalledSinceText) {
          completeCodexSdkRawTextSegment(state)
          resetCodexSdkRawTextSegment(state)
          state.toolCalledSinceText = false
        }
        const segmentId = codexSdkRawTextSegmentId(state, makeBase().turnId)
        state.rawText += delta
        state.rawDeltaActive = true
        this.emit({
          ...makeBase(),
          type: 'assistant_message',
          mode: 'delta',
          content: delta,
          provider: 'codex',
          isFinal: false,
          segmentId,
        })
      }
      return true
    }

    if (type === 'response.reasoning_text.delta') return true

    if (type === 'response.reasoning_summary_text.delta') {
      const delta = typeof event.delta === 'string' ? event.delta : ''
      if (delta.length > 0) {
        const itemId = readCodexReasoningSummaryItemId(event)
        if (itemId != null) state.streamedReasoningItemIds.add(itemId)
        const content = appendCodexReasoningSummaryDelta(
          state.reasoningSummary,
          readCodexReasoningSummarySourceId(event, 'response-reasoning-summary'),
          delta,
        )
        this.emit({
          ...makeBase(),
          type: 'agent_thinking',
          mode: 'delta',
          content,
          segmentId: `codex-sdk-thinking-${makeBase().turnId}`,
        })
      }
      return true
    }

    return false
  }

  private dispatchCommandItem(
    item: Extract<ThreadItem, { type: 'command_execution' }>,
    makeBase: () => EventBase,
    state: StreamState,
  ): void {
    this.emitToolCallOnce(state, item.id, 'bash', { command: item.command }, 'builtin', makeBase)
    const previousOutput = state.activeCommandOutputById.get(item.id) ?? ''
    const delta = computeDelta(item.aggregated_output, previousOutput)
    if (delta.length > 0) {
      this.emit({
        ...makeBase(),
        type: 'terminal_output',
        toolCallId: item.id,
        stream: 'stdout',
        data: delta,
        isFinal: false,
      })
    }
    state.activeCommandOutputById.set(item.id, item.aggregated_output)
    if (item.status !== 'in_progress') {
      this.emit({
        ...makeBase(),
        type: 'terminal_output',
        toolCallId: item.id,
        stream: 'stdout',
        data: '',
        isFinal: true,
        exitCode: item.exit_code ?? (item.status === 'completed' ? 0 : 1),
      })
      this.emit({
        ...makeBase(),
        type: 'tool_result',
        toolCallId: item.id,
        toolName: 'bash',
        status: item.status === 'completed' ? 'success' : 'error',
        output: item.aggregated_output,
        ...(item.status === 'failed' ? { error: item.aggregated_output || 'Command failed' } : {}),
      })
    }
  }

  private dispatchMcpToolItem(
    item: Extract<ThreadItem, { type: 'mcp_tool_call' }>,
    makeBase: () => EventBase,
    state: StreamState,
  ): void {
    const toolName = `mcp__${item.server}__${item.tool}`
    this.emitToolCallOnce(
      state,
      item.id,
      toolName,
      normalizeToolInput(item.arguments),
      'mcp',
      makeBase,
      item.server,
    )
    if (item.status !== 'in_progress') {
      this.emit({
        ...makeBase(),
        type: 'tool_result',
        toolCallId: item.id,
        toolName,
        status: item.status === 'completed' ? 'success' : 'error',
        ...(item.status === 'completed' ? { output: item.result ?? null } : {}),
        ...(item.status === 'failed' ? { error: item.error?.message ?? 'MCP tool failed' } : {}),
      })
    }
  }

  private emitToolCallOnce(
    state: StreamState,
    toolCallId: string,
    toolName: string,
    toolInput: Record<string, unknown>,
    source: 'builtin' | 'mcp',
    makeBase: () => EventBase,
    mcpServerId?: string,
  ): void {
    if (state.emittedToolCalls.has(toolCallId)) return
    state.emittedToolCalls.add(toolCallId)
    this.emit({
      ...makeBase(),
      type: 'tool_call',
      toolCallId,
      toolName,
      toolInput,
      source,
      ...(mcpServerId != null ? { mcpServerId } : {}),
    })
    this.emit({
      ...makeBase(),
      type: 'agent_status',
      status: 'calling_tool',
      message: `Calling ${toolName}`,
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
}

/** 构建 @openai/codex-sdk 的 CodexOptions；导出供单测锁定 baseUrl 归一化。 */
export function buildCodexOptions(
  config: SDKExecutorConfig,
  skillIsolation: CodexSkillIsolation,
): CodexOptions {
  const bundledCodex = resolveBundledCodexCli()
  if (bundledCodex == null && process.env.SPARK_CODEX_REQUIRE_RUNTIME === '1') {
    throw new CodexRuntimeNotInstalledError()
  }
  const env = stringifyEnv(
    buildDefaultGitChildEnvironment({
      ...process.env,
      ...(config.codexCliProvider?.env ?? {}),
      ...(config.customEnv ?? {}),
      ...buildCodexMcpEnv(config.mcpServers),
    }),
  )
  if (bundledCodex != null) prependPathDirs(env, bundledCodex.pathDirs)
  return {
    apiKey: config.apiKey,
    // Codex SDK 在 baseUrl 后自行追加能力尾缀：经共享规则归一化，裸根地址补 /v1。
    ...(config.apiEndpoint != null && config.apiEndpoint.trim().length > 0
      ? {
          baseUrl: resolveOpenAiBaseUrl(config.apiEndpoint, {
            ...(config.apiEndpointFullUrl === true ? { fullUrl: true } : {}),
          }),
        }
      : {}),
    ...(bundledCodex != null ? { codexPathOverride: bundledCodex.executablePath } : {}),
    config: buildCodexConfig(config, skillIsolation),
    env,
  }
}

function sanitizeCodexClientOptions(options: CodexOptions): Record<string, unknown> {
  return {
    ...(options.baseUrl != null ? { baseUrl: options.baseUrl } : {}),
    ...(options.codexPathOverride != null ? { codexPathOverride: options.codexPathOverride } : {}),
    config: sanitizeCodexConfigForDiagnostics(options.config),
    credentials: '[redacted]',
  }
}

function sanitizeCodexConfigForDiagnostics(value: unknown, key = ''): unknown {
  if (key === 'env' || key === 'http_headers' || key === 'headers') return '[redacted]'
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeCodexConfigForDiagnostics(item))
  }
  if (value != null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([childKey, childValue]) => [
        childKey,
        sanitizeCodexConfigForDiagnostics(childValue, childKey.toLowerCase()),
      ]),
    )
  }
  return value
}

function getCompletedAssistantText(state: StreamState): string {
  return state.completedTextOrder
    .map((id) => state.completedTextBySegmentId.get(id) ?? '')
    .filter((text) => text.trim().length > 0)
    .join('\n\n')
}

function codexSdkTextSegmentId(
  state: StreamState,
  itemId: string,
  turnId: string,
  itemText: string,
): string {
  if (
    state.rawDeltaActive &&
    state.rawTextSegmentId != null &&
    !state.textSegmentIdByItemId.has(itemId) &&
    (itemText.startsWith(state.rawText) || state.rawText.startsWith(itemText))
  ) {
    state.textSegmentIdByItemId.set(itemId, state.rawTextSegmentId)
  }
  if (state.toolCalledSinceText || !state.textSegmentIdByItemId.has(itemId)) {
    if (state.toolCalledSinceText) {
      completeCodexSdkRawTextSegment(state)
      resetCodexSdkRawTextSegment(state)
    }
    state.textSegmentCounter += 1
    const segmentId = `codex-sdk-${turnId}-text-${state.textSegmentCounter}`
    state.textSegmentIdByItemId.set(itemId, segmentId)
    if (state.toolCalledSinceText) {
      state.textByItemId.delete(itemId)
      state.toolCalledSinceText = false
    }
  }
  return (
    state.textSegmentIdByItemId.get(itemId) ??
    `codex-sdk-${turnId}-text-${state.textSegmentCounter}`
  )
}

function codexSdkRawTextSegmentId(state: StreamState, turnId: string): string {
  if (state.rawTextSegmentId == null) {
    state.textSegmentCounter += 1
    state.rawTextSegmentId = `codex-sdk-${turnId}-text-${state.textSegmentCounter}`
  }
  return state.rawTextSegmentId
}

function completeCodexSdkRawTextSegment(state: StreamState): void {
  const segmentId = state.rawTextSegmentId
  if (segmentId == null || state.rawText.trim().length === 0) return
  if (!state.completedTextBySegmentId.has(segmentId)) state.completedTextOrder.push(segmentId)
  state.completedTextBySegmentId.set(segmentId, state.rawText)
}

function resetCodexSdkRawTextSegment(state: StreamState): void {
  state.rawText = ''
  state.rawTextSegmentId = null
  state.rawDeltaActive = false
}

function buildThreadOptions(config: SDKExecutorConfig): ThreadOptions {
  const policy = resolveCodexPermissionPolicy(config.permissionMode, config.unattended === true)
  const options: ThreadOptions = {
    model: config.model,
    workingDirectory: config.workspaceRootPath,
    skipGitRepoCheck: true,
    sandboxMode: policy.sandboxMode,
    approvalPolicy: policy.approvalPolicy,
  }
  if (config.reasoningEffort != null) {
    const effort = toCodexReasoningEffort(config.reasoningEffort)
    if (effort != null) options.modelReasoningEffort = effort
  }
  options.networkAccessEnabled = config.networkAccessEnabled ?? false
  options.webSearchMode =
    config.webSearchMode ?? (config.webSearchEnabled === true ? 'live' : 'disabled')
  options.webSearchEnabled = config.webSearchEnabled ?? false
  if (config.additionalDirectories != null && config.additionalDirectories.length > 0) {
    options.additionalDirectories = config.additionalDirectories
  }
  return options
}

export function buildCodexConfig(
  config: SDKExecutorConfig,
  skillIsolation: CodexSkillIsolation = { issues: [], configEntries: [] },
): CodexConfigObject {
  const policy = resolveCodexPermissionPolicy(config.permissionMode, config.unattended === true)
  return {
    model_reasoning_summary: 'concise',
    show_raw_agent_reasoning: false,
    hide_agent_reasoning: false,
    ...(config.fastMode === true ? { service_tier: 'fast' } : {}),
    ...CODEX_CONTEXT_POLICY_CONFIG,
    ...buildCodexContextWindowConfig(config.contextWindowTokens),
    ...(config.codexModelCatalogPath != null
      ? { model_catalog_json: config.codexModelCatalogPath }
      : {}),
    ...(policy.approvalsReviewer == null ? {} : { approvals_reviewer: policy.approvalsReviewer }),
    ...buildCodexModelProviderConfig(config),
    ...buildCodexMcpConfig(config.mcpServers),
    ...buildCodexSkillConfigOverride(skillIsolation),
  }
}

export function buildCodexModelProviderConfig(config: SDKExecutorConfig): CodexConfigObject {
  const provider = config.codexCliProvider
  if (provider == null) return {}
  const id = sanitizeConfigKey(provider.id)
  const providerConfig: CodexConfigObject = {
    wire_api: provider.wireApi,
  }
  if (provider.name != null && provider.name.trim().length > 0) {
    providerConfig.name = provider.name.trim()
  }
  if (provider.baseUrl != null && provider.baseUrl.trim().length > 0) {
    providerConfig.base_url = provider.baseUrl.trim().replace(/\/+$/, '')
  }
  if (provider.envKey != null && provider.envKey.trim().length > 0) {
    providerConfig.env_key = provider.envKey.trim()
  }
  return {
    model_provider: id,
    model_providers: {
      [id]: providerConfig,
    },
  }
}

export function buildCodexMcpConfig(
  mcpServers: Record<string, SDKMcpServerConfig> | undefined,
): CodexConfigObject {
  const servers: Record<string, CodexConfigObject> = {}
  for (const [rawName, server] of Object.entries(mcpServers ?? {})) {
    if (server.type === 'sdk') continue
    const name = sanitizeConfigKey(rawName)
    const approvalMode = codexDefaultToolsApprovalMode(rawName)
    if (server.url != null) {
      const bearerEnvVar = codexBearerTokenEnvVarName(rawName, server)
      const httpHeaders = codexStaticHttpHeaders(server)
      servers[name] = {
        url: server.url,
        ...(approvalMode != null ? { default_tools_approval_mode: approvalMode } : {}),
        ...(bearerEnvVar != null ? { bearer_token_env_var: bearerEnvVar } : {}),
        ...(Object.keys(httpHeaders).length > 0 ? { http_headers: httpHeaders } : {}),
      }
      continue
    }
    if (server.command == null) continue
    servers[name] = {
      command: server.command,
      ...(server instanceof CodexImageServer
        ? { env_vars: [server.envKey], tool_timeout_sec: server.toolTimeoutSec }
        : {}),
      ...(approvalMode != null ? { default_tools_approval_mode: approvalMode } : {}),
      ...(server.args != null ? { args: server.args } : {}),
      ...(server.cwd != null ? { cwd: server.cwd } : {}),
      ...(server.env != null ? { env: server.env } : {}),
    }
  }
  return Object.keys(servers).length > 0 ? { mcp_servers: servers } : {}
}

function codexDefaultToolsApprovalMode(rawName: string): 'approve' | null {
  return rawName.startsWith('spark_') ? 'approve' : null
}

export function buildCodexMcpEnv(
  mcpServers: Record<string, SDKMcpServerConfig> | undefined,
): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [rawName, server] of Object.entries(mcpServers ?? {})) {
    const token = codexBearerToken(server)
    if (token == null) continue
    env[codexBearerTokenEnvVar(rawName)] = token
  }
  return env
}

function codexBearerTokenEnvVarName(rawName: string, server: SDKMcpServerConfig): string | null {
  return codexBearerToken(server) != null ? codexBearerTokenEnvVar(rawName) : null
}

function codexBearerToken(server: SDKMcpServerConfig): string | null {
  const auth = findHeader(server.headers, 'authorization')
  if (auth == null) return null
  const match = /^Bearer\s+(.+)$/i.exec(auth.trim())
  return match?.[1]?.trim() || null
}

function codexStaticHttpHeaders(server: SDKMcpServerConfig): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(server.headers ?? {})) {
    if (key.toLowerCase() === 'authorization' && /^Bearer\s+/i.test(value.trim())) continue
    out[key] = value
  }
  return out
}

function findHeader(headers: Record<string, string> | undefined, name: string): string | null {
  if (headers == null) return null
  const target = name.toLowerCase()
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === target) return value
  }
  return null
}

function codexBearerTokenEnvVar(rawName: string): string {
  const suffix = rawName
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toUpperCase()
  return `SPARK_MCP_${suffix.length > 0 ? suffix : 'SERVER'}_BEARER_TOKEN`
}

export function buildCodexSdkPrompt(userMessage: string, config: SDKExecutorConfig): string {
  const sections = [
    // 段序（缓存命中 P1-1，与 codex-openai/codex-cli 同步）：稳定的 Runtime Context
    // 在前，可能随技能/provider 变化的 Skills 段后移，避免其变化废掉主上下文前缀。
    config.systemPrompt != null && config.systemPrompt.trim().length > 0
      ? `# Spark Runtime Context\n${config.systemPrompt}`
      : '',
    config.skillSystemPrompt != null && config.skillSystemPrompt.trim().length > 0
      ? `# Spark Skills\n${config.skillSystemPrompt}`
      : '',
    buildMcpPrompt(config.mcpServers),
    codexChannelImagePrompt(config),
    buildPromptWithAttachments(userMessage, config.attachments),
  ].filter((section) => section.trim().length > 0)
  return sections.join('\n\n')
}

export function buildCodexSdkInput(
  prompt: string,
  attachments: SDKTurnAttachment[] | undefined,
): Input {
  const images = (attachments ?? []).filter((attachment) => attachment.type === 'image')
  if (images.length === 0) return prompt
  return [
    { type: 'text', text: prompt },
    ...images.map((attachment) => ({ type: 'local_image' as const, path: attachment.path })),
  ]
}

function buildPromptWithAttachments(
  userMessage: string,
  attachments: SDKTurnAttachment[] | undefined,
): string {
  if (attachments == null || attachments.length === 0) return userMessage
  const nonImageAttachments = attachments.filter((attachment) => attachment.type !== 'image')
  if (nonImageAttachments.length === 0) return userMessage
  const lines = nonImageAttachments.map((attachment, index) => {
    const size = attachment.sizeBytes != null ? `, size=${attachment.sizeBytes} bytes` : ''
    return `${index + 1}. type=${attachment.type}, name=${attachment.name}${size}, path=${attachment.path}`
  })
  const hasDirectory = nonImageAttachments.some((attachment) => attachment.type === 'directory')
  return [
    userMessage,
    '',
    'User-selected attachments:',
    ...lines,
    '',
    'Use the available file tools to inspect these file paths when they are relevant.',
    ...(hasDirectory
      ? [
          'Directory attachments are context references: explore them with file tools only when relevant, do not auto-read every file.',
        ]
      : []),
  ].join('\n')
}

function buildMcpPrompt(mcpServers: Record<string, SDKMcpServerConfig> | undefined): string {
  const names = Object.keys(mcpServers ?? {})
  if (names.length === 0) return ''
  return [
    '# MCP Servers',
    'The following MCP servers have been configured for Codex SDK when supported:',
    ...names.map((name) => `- ${name}`),
  ].join('\n')
}

export function buildCodexGoalPrompt(userMessage: string, config: SDKExecutorConfig): string {
  const goal = config.goal
  if (goal == null) return userMessage
  if (goal.mode === 'codex-native') {
    if (goal.control === 'pause') return '/goal pause'
    if (goal.control === 'resume') return '/goal resume'
    if (goal.control === 'clear') return '/goal clear'
    return `/goal ${goal.objective}\n\n${userMessage}`
  }
  const progress =
    goal.progressLog
      ?.slice(-8)
      .map(
        (entry) =>
          `- #${entry.iteration} [${entry.phase}/${entry.status}] ${entry.summary}${entry.nextStep ? ` Next: ${entry.nextStep}` : ''}`,
      )
      .join('\n') || '- No prior progress.'
  return [
    'Spark Goal Loop Contract:',
    `Goal ID: ${goal.id}`,
    `Objective: ${goal.objective}`,
    'Recent progress:',
    progress,
    '',
    userMessage,
    '',
    'End with a fenced spark-goal-status block containing status, phase, summary, evidence, and next_step.',
  ].join('\n')
}

export function computeDelta(next: string, prev: string): string {
  if (next.length === 0) return ''
  if (next.startsWith(prev)) return next.slice(prev.length)
  return next
}

export function isBenignCodexSdkError(message: string): boolean {
  const normalizedMessage = message.toLowerCase()
  const isSkillsContextBudgetWarning =
    normalizedMessage.includes('skill descriptions were shortened to fit') &&
    normalizedMessage.includes('skills context budget') &&
    normalizedMessage.includes('codex can still see every skill')
  const isUnsupportedResponsesWebSocket =
    normalizedMessage.includes('unexpected status 404') &&
    /wss?:\/\/\S+\/(?:v1\/)?responses\b/i.test(message) &&
    (normalizedMessage.includes('reconnecting') ||
      normalizedMessage.includes('falling back') ||
      normalizedMessage.includes('websocket'))
  const isUnsupportedServiceTierWarning =
    message.includes('Configured service tier `') &&
    message.includes('` is not advertised as supported for model `') &&
    message.includes('` and will be omitted from requests.')
  const isMissingModelMetadataWarning =
    message.includes('Model metadata for `') &&
    message.includes('not found. Defaulting to fallback metadata')
  const isEventStreamLagWarning =
    message.includes('in-process app-server event stream lagged') &&
    message.includes('dropped') &&
    message.includes('events')
  return (
    isSkillsContextBudgetWarning ||
    isUnsupportedServiceTierWarning ||
    isMissingModelMetadataWarning ||
    isEventStreamLagWarning ||
    isUnsupportedResponsesWebSocket
  )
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

function sanitizeConfigKey(value: string): string {
  const key = value.replace(/[^A-Za-z0-9_-]/g, '_')
  return key.length > 0 ? key : 'server'
}

export function resolveBundledCodexCli(): BundledCodexCli | null {
  const managedCodex = resolveManagedCodexCli()
  if (managedCodex != null) {
    return {
      executablePath: managedCodex.executablePath,
      pathDirs: managedCodex.pathDirs,
    }
  }

  const targetTriple = codexTargetTriple()
  if (targetTriple == null) return null
  const platformPackage = codexPlatformPackage(targetTriple)
  if (platformPackage == null) return null

  try {
    const require = createRequire(import.meta.url)
    const codexPackageJsonPath = require.resolve('@openai/codex/package.json')
    const codexRequire = createRequire(codexPackageJsonPath)
    const platformPackageJsonPath = codexRequire.resolve(`${platformPackage}/package.json`)
    const vendorRoot = join(dirname(toAsarUnpackedPath(platformPackageJsonPath)), 'vendor')
    const packageRoot = join(vendorRoot, targetTriple)
    const executablePath = join(
      packageRoot,
      'bin',
      process.platform === 'win32' ? 'codex.exe' : 'codex',
    )
    const manifestPath = join(packageRoot, 'codex-package.json')
    if (!existsSync(executablePath) || !existsSync(manifestPath)) return null
    const codexPathDir = join(packageRoot, 'codex-path')
    return {
      executablePath,
      pathDirs: existsSync(codexPathDir) ? [codexPathDir] : [],
    }
  } catch {
    return null
  }
}

function codexPlatformPackage(targetTriple: string): string | null {
  switch (targetTriple) {
    case 'x86_64-unknown-linux-musl':
      return '@openai/codex-linux-x64'
    case 'aarch64-unknown-linux-musl':
      return '@openai/codex-linux-arm64'
    case 'x86_64-apple-darwin':
      return '@openai/codex-darwin-x64'
    case 'aarch64-apple-darwin':
      return '@openai/codex-darwin-arm64'
    case 'x86_64-pc-windows-msvc':
      return '@openai/codex-win32-x64'
    case 'aarch64-pc-windows-msvc':
      return '@openai/codex-win32-arm64'
    default:
      return null
  }
}

function toAsarUnpackedPath(filePath: string): string {
  return filePath.replace(/(^|[/\\])app\.asar(?=[/\\]|$)/, '$1app.asar.unpacked')
}

export function prependPathDirs(env: Record<string, string>, pathDirs: string[]): void {
  if (pathDirs.length === 0) return
  const pathKey = pathEnvKey(env)
  if (process.platform === 'win32') {
    for (const key of Object.keys(env)) {
      if (key.toLowerCase() === 'path' && key !== pathKey) delete env[key]
    }
  }
  const existingEntries = (env[pathKey] ?? '')
    .split(delimiter)
    .filter((entry) => entry.length > 0 && !pathDirs.includes(entry))
  env[pathKey] = [...pathDirs, ...existingEntries].join(delimiter)
}

export function pathEnvKey(env: Record<string, string>): string {
  if (process.platform !== 'win32') return 'PATH'
  const matchingKeys = Object.keys(env).filter((key) => key.toLowerCase() === 'path')
  return matchingKeys.includes('Path') ? 'Path' : (matchingKeys.at(-1) ?? 'PATH')
}

export function stringifyEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  const result: Record<string, string> = {}
  for (const [key, value] of Object.entries(env)) {
    if (typeof value === 'string') result[key] = value
  }
  return result
}
