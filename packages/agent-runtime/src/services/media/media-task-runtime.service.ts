/**
 * @module media-task-runtime.service
 *
 * 多媒体任务生命周期 facade。
 *
 * Phase 2 首版把现有 MediaRouterService.invoke 包成 submit/inquire/cancel/materialize
 * 四段接口，并把每次调用持久化为 media_generation_tasks。后续可以把 submit 改为
 * 真正后台 runner，而调用方协议不需要变化。
 */

import type {
  MediaGenerationTaskRepository,
  MediaGenerationTaskRow,
  MediaGenerationTaskStatus,
} from '@spark/storage'
import type { MediaCapabilityId, MediaRequestCall } from '@spark/protocol'
import { createLogger } from '@spark/shared'
import { MediaProviderError } from './media-adapter.types.js'
import type {
  MediaGeneratedAsset,
  MediaGenerateInput,
  MediaGenerateOutput,
} from './media-adapter.types.js'
import type { MediaUploader } from './media-uploader.js'
import { MediaRouterService } from './media-router.service.js'
import type { InvokeOptions, MediaProviderProfile } from './media-router.service.js'
import {
  buildMediaTaskPollingDescriptor,
  type MediaTaskPollingDescriptor,
} from './media-task-polling.types.js'

const log = createLogger('canvas:media-task-runtime')

export interface MediaTaskRecord {
  id: string
  providerProfileId: string | null
  providerKind: string | null
  manifestId: string | null
  modelId: string | null
  operation: string
  capability: string | null
  status: MediaGenerationTaskStatus
  mode: 'sync' | 'async' | null
  prompt: string | null
  negativePrompt: string | null
  inputFiles: MediaGenerateInput['inputFiles']
  modelParams: Record<string, unknown>
  outputDir: string
  requestId: string | null
  providerTaskId: string | null
  projectId: string | null
  clientTaskId: string | null
  polling: MediaTaskPollingDescriptor | null
  assets: MediaGeneratedAsset[]
  /** 轮询任务提交接口的响应摘要（包含渠道任务 ID）。 */
  submitResponse: unknown
  rawResponse: unknown
  /** 实际发给 provider 的请求摘要（method + url + 已截断 body），来自 router 的 fetch 捕获。 */
  requestCall: MediaRequestCall | null
  error: { code: string; message: string } | null
  createdAt: string
  updatedAt: string
  submittedAt: string | null
  completedAt: string | null
}

export interface MediaTaskSubmitOptions {
  providers: MediaProviderProfile[]
  providerProfileId?: string | null
  manifestId?: string | null
  modelId?: string | null
  capability?: MediaCapabilityId
  extraParams?: Record<string, unknown>
  fetch?: typeof fetch
  skipValidation?: boolean
  fallbackUploader?: MediaUploader
  /** Renderer-owned canvas task identity; persisted for main-process authorization. */
  projectId?: string | null
  clientTaskId?: string | null
}

export interface MediaTaskRouterLike {
  invoke(
    input: MediaGenerateInput,
    options: InvokeOptions,
  ): Promise<{
    output: MediaGenerateOutput
    providerProfileId: string
  }>
}

export type MediaTaskUpdateHandler = (record: MediaTaskRecord) => void | Promise<void>

export class MediaTaskRuntimeService {
  private readonly recoveryTaskIds = new Set<string>()
  /**
   * 执行中任务的 AbortController。`cancel()` 除了翻数据库状态，还会中止在途的 provider
   * 请求——否则被取消 / 被重新运行顶替的任务会继续占用连接并消耗额度。
   */
  private readonly inFlightAborts = new Map<string, AbortController>()

  constructor(
    private readonly repo: MediaGenerationTaskRepository,
    private readonly router: MediaTaskRouterLike = new MediaRouterService(),
  ) {
    this.repo.ensureSchema()
  }

  async submit(
    input: MediaGenerateInput,
    options: MediaTaskSubmitOptions,
  ): Promise<MediaTaskRecord> {
    const row = this.createRunningTask(input, options)
    log.info(
      `media task submitted (sync): id=${row.id} op=${row.operation} provider=${row.provider_profile_id ?? '(none)'} model=${row.model_id ?? '(auto)'}`,
    )
    return this.execute(row, input, options)
  }

  submitBackground(
    input: MediaGenerateInput,
    options: MediaTaskSubmitOptions,
    onUpdate?: MediaTaskUpdateHandler,
  ): MediaTaskRecord {
    const row = this.createRunningTask(input, options)
    const started = rowToRecord(row)
    log.info(
      `media task submitted (background): id=${row.id} op=${row.operation} provider=${row.provider_profile_id ?? '(none)'} model=${row.model_id ?? '(auto)'}`,
    )
    void Promise.resolve(onUpdate?.(started)).catch(() => {})
    queueMicrotask(() => {
      void this.execute(row, input, options, onUpdate)
        .then((record) => {
          log.info(
            `media task finished (background): id=${record.id} op=${record.operation} status=${record.status}`,
          )
          return onUpdate?.(record)
        })
        .catch((err) => {
          log.warn(
            `media task callback failed after execute (background): id=${row.id} err=${err instanceof Error ? err.message : String(err)}`,
          )
        })
    })
    return started
  }

  private createRunningTask(
    input: MediaGenerateInput,
    options: MediaTaskSubmitOptions,
  ): MediaGenerationTaskRow {
    const submittedAt = new Date().toISOString()
    const polling = buildMediaTaskPollingDescriptor({
      providers: options.providers,
      ...(options.providerProfileId !== undefined
        ? { providerProfileId: options.providerProfileId }
        : {}),
      ...(options.manifestId !== undefined ? { manifestId: options.manifestId } : {}),
      ...(options.modelId !== undefined ? { modelId: options.modelId } : {}),
      ...(options.capability !== undefined ? { capability: options.capability } : {}),
      input,
    })
    return this.repo.create({
      providerProfileId: options.providerProfileId ?? null,
      providerKind: polling?.providerKind ?? null,
      manifestId: options.manifestId ?? polling?.manifestId ?? null,
      modelId: options.modelId ?? polling?.modelId ?? null,
      operation: input.operation,
      capability: options.capability ?? input.capability ?? null,
      status: 'running',
      prompt: input.prompt ?? null,
      negativePrompt: input.negativePrompt ?? null,
      inputFilesJson: JSON.stringify(input.inputFiles ?? []),
      modelParamsJson: JSON.stringify(input.modelParams ?? {}),
      outputDir: input.outputDir,
      providerTaskId: null,
      projectId: options.projectId ?? null,
      clientTaskId: options.clientTaskId ?? null,
      pollingJson: polling ? JSON.stringify(polling) : null,
      submittedAt,
    })
  }

  private async execute(
    row: MediaGenerationTaskRow,
    input: MediaGenerateInput,
    options: MediaTaskSubmitOptions,
    onUpdate?: MediaTaskUpdateHandler,
  ): Promise<MediaTaskRecord> {
    let submitResponse: unknown = null
    // 把取消信号挂到本次任务发出的每一个 provider 请求上（router 会继续包装这层 fetch）。
    const abortController = new AbortController()
    this.inFlightAborts.set(row.id, abortController)
    const baseFetch = options.fetch ?? fetch
    const abortableFetch: typeof fetch = (input, init) =>
      baseFetch(input, {
        ...init,
        signal: combineAbortSignals(init?.signal, abortController.signal),
      })
    try {
      const invokeOptions: InvokeOptions = {
        providers: options.providers,
        ...(options.providerProfileId !== undefined
          ? { providerProfileId: options.providerProfileId }
          : {}),
        ...(options.modelId !== undefined ? { modelId: options.modelId } : {}),
        ...(options.manifestId !== undefined ? { manifestId: options.manifestId } : {}),
        ...(options.capability !== undefined ? { capability: options.capability } : {}),
        ...(options.extraParams !== undefined ? { extraParams: options.extraParams } : {}),
        fetch: abortableFetch,
        ...(options.skipValidation === true ? { skipValidation: true } : {}),
        ...(options.fallbackUploader !== undefined
          ? { fallbackUploader: options.fallbackUploader }
          : {}),
        onTaskSubmitted: (nextSubmission) => {
          submitResponse = nextSubmission.response
          const submitted = this.repo.update(row.id, {
            mode: 'async',
            requestId: nextSubmission.requestId,
            providerTaskId: nextSubmission.requestId,
            submitResponseJson: JSON.stringify(nextSubmission.response),
          })
          const record = rowToRecord(submitted ?? this.repo.getById(row.id) ?? row)
          record.submitResponse = nextSubmission.response
          record.requestCall = nextSubmission.requestCall ?? null
          log.info(
            `media task provider submitted: id=${row.id} providerRequestId=${nextSubmission.requestId} response=${JSON.stringify(nextSubmission.response).slice(0, 2000)}`,
          )
          void Promise.resolve(onUpdate?.(record)).catch(() => {})
        },
      }
      const { output, providerProfileId } = await this.router.invoke(input, invokeOptions)
      const latest = this.repo.getById(row.id)
      if (latest?.status === 'cancelled') {
        log.info(`media task cancelled during execute: id=${row.id} op=${row.operation}`)
        return rowToRecord(latest)
      }
      if (this.recoveryTaskIds.has(row.id)) {
        log.info(`media task result ignored during recovery: id=${row.id} op=${row.operation}`)
        return latest ? rowToRecord(latest) : rowToRecord(row)
      }
      const completed = this.repo.update(row.id, {
        providerProfileId,
        providerKind: output.provider,
        modelId: output.model,
        status: 'succeeded',
        mode: output.mode,
        ...(output.requestId !== undefined
          ? { requestId: output.requestId, providerTaskId: output.requestId }
          : {}),
        assetsJson: JSON.stringify(output.assets),
        rawResponseJson:
          output.rawResponse === undefined ? null : JSON.stringify(output.rawResponse),
        completedAt: new Date().toISOString(),
      })
      const record = rowToRecord(completed ?? this.repo.getById(row.id) ?? row)
      // requestCall 仅存在于内存的 router output 中（不落 media_generation_tasks 表），
      // 在此处挂到 record 上，经 IPC 传给画布任务，由画布快照负责持久化。
      record.requestCall = output.requestCall ?? null
      record.submitResponse = submitResponse
      log.info(
        `media task succeeded: id=${record.id} op=${record.operation} provider=${providerProfileId} model=${output.model} assets=${output.assets.length}`,
      )
      return record
    } catch (err) {
      const latest = this.repo.getById(row.id)
      if (latest?.status === 'cancelled') {
        log.info(`media task cancelled during execute (err path): id=${row.id} op=${row.operation}`)
        return rowToRecord(latest)
      }
      if (this.recoveryTaskIds.has(row.id)) {
        log.info(`media task error ignored during recovery: id=${row.id} op=${row.operation}`)
        return latest ? rowToRecord(latest) : rowToRecord(row)
      }
      const code = err instanceof MediaProviderError ? err.code : 'provider_http_error'
      const message = err instanceof Error ? err.message : String(err)
      const failed = this.repo.update(row.id, {
        status: 'failed',
        errorCode: code,
        errorMessage: message,
        completedAt: new Date().toISOString(),
      })
      const record = rowToRecord(failed ?? this.repo.getById(row.id) ?? row)
      // 失败任务也带上请求摘要（router 已挂到 error 上），方便在详情里排查 422/参数错误。
      record.requestCall = err instanceof MediaProviderError ? (err.requestCall ?? null) : null
      record.submitResponse = submitResponse
      log.warn(
        `media task failed: id=${record.id} op=${record.operation} code=${code} msg=${message}`,
      )
      return record
    } finally {
      this.inFlightAborts.delete(row.id)
    }
  }

  inquire(taskId: string): MediaTaskRecord | null {
    const row = this.repo.getById(taskId)
    if (!row) {
      log.warn(`media task inquire miss: id=${taskId}`)
      return null
    }
    return rowToRecord(row)
  }

  inquireByRequestId(providerProfileId: string, requestId: string): MediaTaskRecord | null {
    const row = this.repo.getByProviderTaskId(providerProfileId, requestId)
    return row ? rowToRecord(row) : null
  }

  markRecovered(
    taskId: string,
    output: Pick<MediaGenerateOutput, 'provider' | 'model' | 'assets' | 'rawResponse'>,
  ): MediaTaskRecord | null {
    const current = this.repo.getById(taskId)
    if (!current) return null
    const providerTaskId = current.provider_task_id ?? current.request_id
    if (!providerTaskId) return rowToRecord(current)
    const result = this.repo.completeRecovery(taskId, providerTaskId, {
      providerKind: output.provider,
      modelId: output.model,
      assetsJson: JSON.stringify(output.assets),
      rawResponseJson: output.rawResponse === undefined ? null : JSON.stringify(output.rawResponse),
    })
    this.recoveryTaskIds.delete(taskId)
    const row = result.row
    return row ? rowToRecord(row) : null
  }

  beginRecovery(
    taskId: string,
    providerTaskId?: string | null,
  ): { record: MediaTaskRecord; started: boolean } | null {
    const result = this.repo.beginRecovery(taskId, providerTaskId)
    if (result.started) this.recoveryTaskIds.add(taskId)
    return result.row ? { record: rowToRecord(result.row), started: result.started } : null
  }

  markRecoveryFailed(
    taskId: string,
    error: { code: string; message: string },
  ): MediaTaskRecord | null {
    const current = this.repo.getById(taskId)
    if (!current) return null
    const providerTaskId = current.provider_task_id ?? current.request_id
    if (!providerTaskId) return rowToRecord(current)
    const result = this.repo.failRecovery(taskId, providerTaskId, error)
    this.recoveryTaskIds.delete(taskId)
    const row = result.row
    return row ? rowToRecord(row) : null
  }

  cancel(taskId: string): MediaTaskRecord | null {
    const row = this.repo.cancel(taskId)
    if (!row) {
      log.warn(`media task cancel miss: id=${taskId}`)
      return null
    }
    this.recoveryTaskIds.delete(taskId)
    // 先落库再中止：请求被 abort 后 execute() 的 catch 会读到 cancelled 状态并原样返回，
    // 不会把任务误标成 failed。
    const inFlight = this.inFlightAborts.get(taskId)
    if (inFlight) {
      this.inFlightAborts.delete(taskId)
      inFlight.abort()
      log.info(`media task abort signal sent: id=${taskId}`)
    }
    const wasAlreadyTerminal =
      row.status === 'cancelled' || row.status === 'failed' || row.status === 'succeeded'
    log.info(
      `media task cancel: id=${row.id} status=${row.status}${wasAlreadyTerminal ? ' (already terminal)' : ''}`,
    )
    return rowToRecord(row)
  }

  materialize(taskId: string): MediaGeneratedAsset[] | null {
    const row = this.repo.getById(taskId)
    if (!row || row.status !== 'succeeded') {
      log.warn(`media task materialize miss: id=${taskId} status=${row?.status ?? 'not_found'}`)
      return null
    }
    const assets = parseJson(row.assets_json, []) as MediaGeneratedAsset[]
    log.info(`media task materialize: id=${taskId} assets=${assets.length}`)
    return assets
  }
}

/**
 * 合并调用方已有的 signal 与任务的取消 signal；任一触发都会中止请求。
 * 旧运行时没有 `AbortSignal.any` 时退回只监听任务取消 signal。
 */
function combineAbortSignals(
  existing: AbortSignal | null | undefined,
  task: AbortSignal,
): AbortSignal {
  if (!existing) return task
  if (typeof AbortSignal.any === 'function') return AbortSignal.any([existing, task])
  return task
}

function rowToRecord(row: MediaGenerationTaskRow): MediaTaskRecord {
  return {
    id: row.id,
    providerProfileId: row.provider_profile_id,
    providerKind: row.provider_kind,
    manifestId: row.manifest_id,
    modelId: row.model_id,
    operation: row.operation,
    capability: row.capability,
    status: row.status,
    mode: row.mode === 'sync' || row.mode === 'async' ? row.mode : null,
    prompt: row.prompt,
    negativePrompt: row.negative_prompt,
    inputFiles: parseJson(row.input_files_json, []),
    modelParams: parseJson(row.model_params_json, {}),
    outputDir: row.output_dir,
    requestId: row.request_id,
    providerTaskId: row.provider_task_id ?? row.request_id,
    projectId: row.project_id,
    clientTaskId: row.client_task_id,
    polling: parseJson(row.polling_json, null),
    assets: parseJson(row.assets_json, []),
    submitResponse: parseJson(row.submit_response_json, null),
    rawResponse: parseJson(row.raw_response_json, null),
    // requestCall 不落 DB，仅由 execute() 从内存 output 挂载；rowToRecord 给 null 兜底。
    requestCall: null,
    error:
      row.error_code || row.error_message
        ? {
            code: row.error_code ?? 'unknown',
            message: row.error_message ?? 'Unknown media task error',
          }
        : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    submittedAt: row.submitted_at,
    completedAt: row.completed_at,
  }
}

function parseJson<T>(json: string | null | undefined, fallback: T): T {
  if (json == null || json.length === 0) return fallback
  try {
    return JSON.parse(json) as T
  } catch {
    return fallback
  }
}
