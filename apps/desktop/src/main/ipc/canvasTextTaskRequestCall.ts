import {
  isBuiltInLocalCliProvider,
  type MediaRequestCall,
  type ProviderProfile,
  type SessionAgentAdapter,
} from '@spark/protocol'
import { resolveAnthropicMessagesUrl, resolveOpenAiEndpointUrl } from '@spark/shared'

export class CanvasSessionRuntimeInvocationError extends Error {
  override readonly cause: unknown
  readonly requestCall: MediaRequestCall

  constructor(cause: unknown, requestCall: MediaRequestCall) {
    super(cause instanceof Error ? cause.message : String(cause))
    this.name = 'CanvasSessionRuntimeInvocationError'
    this.cause = cause
    this.requestCall = requestCall
  }
}

export function buildCanvasSessionRuntimeRequestCall(input: {
  profile: ProviderProfile
  adapter: SessionAgentAdapter
  model: string
  invocation: Record<string, unknown>
}): MediaRequestCall {
  const isLocalCli = isBuiltInLocalCliProvider(input.profile)
  return {
    method: input.adapter === 'codex' ? (isLocalCli ? 'CODEX CLI' : 'CODEX SDK') : 'CLAUDE SDK',
    url: resolveCanvasSessionRuntimeModelUrl(input.profile, input.adapter),
    body: {
      transport: isLocalCli ? 'local-cli' : 'session-runtime-sdk',
      adapter: input.adapter,
      providerProfileId: input.profile.id,
      provider: input.profile.provider,
      providerName: input.profile.name,
      model: input.model,
      apiKind: input.adapter === 'codex' ? (input.profile.codexApiKind ?? 'responses') : 'messages',
      ...input.invocation,
    },
  }
}

/**
 * 画布「请求调用」卡片的模型地址（仅展示 / 追踪，不发请求）。
 *
 * 与 session runtime 的真实请求同源（@spark/shared 归一化），并尊重渠道
 * 「完整 URL」开关——此前此处自带一套拼接且无视该开关，展示地址与真实请求不一致。
 */
export function resolveCanvasSessionRuntimeModelUrl(
  profile: ProviderProfile,
  adapter: SessionAgentAdapter,
): string {
  if (isBuiltInLocalCliProvider(profile)) {
    return adapter === 'codex' ? 'local-cli://codex' : 'local-cli://claude'
  }
  const opts = { ...(profile.apiEndpointFullUrl === true ? { fullUrl: true } : {}) }
  if (adapter === 'codex') {
    return resolveOpenAiEndpointUrl(
      profile.codexApiKind === 'chat' ? 'chat/completions' : 'responses',
      profile.apiEndpoint,
      opts,
    )
  }
  return resolveAnthropicMessagesUrl(profile.apiEndpoint, opts)
}
