import { join } from 'node:path'
import type { AgentEvent, BaseEvent } from '@spark/protocol'
import { createLogger } from '@spark/shared'
import { decodeImage, readImage, saveImage } from '../tools/codex-image-files.mjs'
import { resolveCodexHome } from './codex-home.js'
import type { SDKExecutorConfig } from './types.js'

const log = createLogger('codex-image-events')
const toolName = 'image_gen.imagegen'

// The SDK's ThreadItem union lags the wire format. Keep the wire check here,
// and never put inline image data (or an arbitrary provider path) into event history.
export class CodexImageEvents {
  private readonly started = new Set<string>()
  private readonly finished = new Set<string>()

  constructor(private readonly config: SDKExecutorConfig) {}

  handle(
    item: unknown,
    completed: boolean,
    makeBase: () => Omit<BaseEvent, 'type'>,
    emit: (event: AgentEvent) => void,
  ): boolean {
    if (
      !item ||
      typeof item !== 'object' ||
      !('type' in item) ||
      !['imageGeneration', 'image_generation', 'image_generation_call'].includes(String(item.type))
    )
      return false
    const record = item as Record<string, unknown>
    const id = record.id
    if (typeof id !== 'string' || !id || this.finished.has(id)) return true
    if (!this.started.has(id)) {
      this.started.add(id)
      emit({
        ...makeBase(),
        type: 'tool_call',
        source: 'builtin',
        toolName,
        toolCallId: id,
        toolInput: {},
      })
    }
    if (!completed) return true
    this.finished.add(id)
    let path: string | undefined
    if ((record.status == null || record.status === 'completed') && !record.failure) {
      try {
        const saved = record.savedPath ?? record.saved_path
        const bytes =
          typeof record.result === 'string' && record.result.length > 0
            ? decodeImage(record.result)
            : typeof saved === 'string'
              ? readImage(join(resolveCodexHome(this.config), 'generated_images'), saved).bytes
              : undefined
        if (bytes) path = saveImage(this.config.workspaceRootPath, bytes)
      } catch {
        log.warn('Could not import native Codex image')
      }
    }
    emit({
      ...makeBase(),
      type: 'tool_result',
      toolName,
      toolCallId: id,
      ...(path
        ? { status: 'success', output: { files: [{ path }] } }
        : { status: 'error', error: 'Codex did not return a usable generated image.' }),
    })
    return true
  }
}

export function logCodexImageResult(event: AgentEvent): void {
  if (event.type !== 'tool_result' || event.toolName !== 'mcp__spark_codex_image__imagegen') return
  if (event.status !== 'success') {
    log.warn('Codex channel image failed', { status: event.status })
    return
  }
  const result = event.output
  if (result && typeof result === 'object') {
    const data =
      'structuredContent' in result
        ? result.structuredContent
        : 'structured_content' in result
          ? result.structured_content
          : undefined
    if (data && typeof data === 'object' && 'route' in data && 'elapsedMs' in data) {
      log.info('Codex channel image completed', {
        route: data.route === 'images' ? 'images' : 'responses',
        elapsedMs: typeof data.elapsedMs === 'number' ? data.elapsedMs : undefined,
      })
    }
  }
}
