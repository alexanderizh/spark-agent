import { createLogger } from '@spark/shared'
import {
  resolveRuntimeToolPath,
  tryResolveMcpNodeRuntimeExecutable,
} from '../services/session-mcp-tooling-helpers.js'
import type { SDKExecutorConfig, SDKMcpServerConfig } from './types.js'

const log = createLogger('codex-channel-image')
const serverName = 'spark_codex_image'

// Only this internally constructed server can inherit the provider's environment variable.
// Never serialize its value in CLI profiles, thread overrides, prompts or tool arguments.
export class CodexImageServer implements SDKMcpServerConfig {
  readonly type = 'stdio'
  readonly cwd?: string
  readonly toolTimeoutSec = 630
  constructor(
    readonly command: string,
    readonly args: string[],
    readonly env: Record<string, string>,
    readonly envKey: string,
  ) {}
}

export function withCodexChannelImage(config: SDKExecutorConfig): SDKExecutorConfig {
  const provider = config.codexCliProvider
  const key = provider?.envKey
  if (
    provider?.wireApi !== 'responses' ||
    !provider.baseUrl ||
    !key ||
    !provider.env?.[key]?.trim() ||
    !config.model.trim() ||
    config.mcpServers?.[serverName] != null
  )
    return config
  const command = tryResolveMcpNodeRuntimeExecutable()
  const script = resolveRuntimeToolPath('codex-channel-image-mcp.mjs')
  if (!command || !script || !resolveRuntimeToolPath('codex-image-files.mjs')) {
    log.warn('Codex channel image tool unavailable: missing standalone Node or runtime files')
    return config
  }
  const attachments = config.attachments?.filter((a) => a.type === 'image').map((a) => a.path) ?? []
  const server = new CodexImageServer(
    command,
    [script],
    {
      SPARK_IMAGE_KEY_NAME: key,
      SPARK_IMAGE_CHANNEL: provider.baseUrl,
      SPARK_IMAGE_CHAT_MODEL: config.model,
      SPARK_IMAGE_ROOT: config.workspaceRootPath,
      SPARK_IMAGE_ATTACHMENTS: JSON.stringify(attachments),
    },
    key,
  )
  log.debug('Registered Codex channel image tool', { providerId: provider.id, model: config.model })
  return { ...config, mcpServers: { ...config.mcpServers, [serverName]: server } }
}

export function codexChannelImagePrompt(config: SDKExecutorConfig): string {
  if (!(config.mcpServers?.[serverName] instanceof CodexImageServer)) return ''
  return 'For requested image generation or editing on the active Codex channel, prefer native image_gen when available. Otherwise use mcp__spark_codex_image__imagegen, the same channel’s image tool (no CLI or separate media configuration). Use @1, @2, etc. for this turn’s image attachments in order. Honor explicit route choices. Do not retry or switch providers after failure.'
}
