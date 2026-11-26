import { describe, expect, it } from 'vitest'
import type { ProviderProfile } from '@spark/protocol'
import {
  buildCanvasSessionRuntimeRequestCall,
  resolveCanvasSessionRuntimeModelUrl,
} from './canvasTextTaskRequestCall'

function profile(overrides: Partial<ProviderProfile> = {}): ProviderProfile {
  return {
    id: 'provider-1',
    name: 'Example',
    provider: 'openai',
    isDefault: false,
    defaultModel: 'gpt-5',
    modelIds: ['gpt-5'],
    modelType: 'text',
    codexApiKind: 'responses',
    apiEndpoint: 'https://api.example.com/v1',
    createdAt: '2026-07-18T00:00:00.000Z',
    keystoreRef: 'provider-1',
    ...overrides,
  }
}

describe('canvas session runtime request diagnostics', () => {
  it('resolves the concrete Responses and Chat endpoints used by remote Codex SDK profiles', () => {
    expect(resolveCanvasSessionRuntimeModelUrl(profile(), 'codex')).toBe(
      'https://api.example.com/v1/responses',
    )
    expect(resolveCanvasSessionRuntimeModelUrl(profile({ codexApiKind: 'chat' }), 'codex')).toBe(
      'https://api.example.com/v1/chat/completions',
    )
  })

  it('appends the action suffix directly when the endpoint already ends with a /vN segment', () => {
    const versioned = { apiEndpoint: 'https://open.bigmodel.cn/api/coding/paas/v4' }
    expect(resolveCanvasSessionRuntimeModelUrl(profile(versioned), 'codex')).toBe(
      'https://open.bigmodel.cn/api/coding/paas/v4/responses',
    )
    expect(
      resolveCanvasSessionRuntimeModelUrl(profile({ ...versioned, codexApiKind: 'chat' }), 'codex'),
    ).toBe('https://open.bigmodel.cn/api/coding/paas/v4/chat/completions')
  })

  it('appends /v1 to a bare-root endpoint so the shown URL matches the real Codex request', () => {
    // 自部署 Ollama 事故：此前展示 …/responses（与 Codex 修复前的 404 地址一致）
    const bare = { apiEndpoint: 'http://1.14.159.152:13004' }
    expect(resolveCanvasSessionRuntimeModelUrl(profile(bare), 'codex')).toBe(
      'http://1.14.159.152:13004/v1/responses',
    )
    expect(
      resolveCanvasSessionRuntimeModelUrl(profile({ ...bare, codexApiKind: 'chat' }), 'codex'),
    ).toBe('http://1.14.159.152:13004/v1/chat/completions')
  })

  it('honours the fullUrl switch for both OpenAI and Anthropic profiles', () => {
    // 此前完全无视 apiEndpointFullUrl：展示地址与真实请求不一致
    const full = { apiEndpoint: 'https://gw.example.com/api/coding/v3/responses', apiEndpointFullUrl: true }
    expect(resolveCanvasSessionRuntimeModelUrl(profile(full), 'codex')).toBe(
      'https://gw.example.com/api/coding/v3/responses',
    )
    const fullChat = { apiEndpoint: 'https://gw.example.com/api/v3/chat/completions', apiEndpointFullUrl: true }
    expect(
      resolveCanvasSessionRuntimeModelUrl(profile({ ...fullChat, codexApiKind: 'chat' }), 'codex'),
    ).toBe('https://gw.example.com/api/v3/chat/completions')
    const fullAnthropic = {
      provider: 'anthropic',
      apiEndpoint: 'https://gw.example.com/api/coding/v3/messages',
      apiEndpointFullUrl: true,
    }
    expect(resolveCanvasSessionRuntimeModelUrl(profile(fullAnthropic), 'claude-sdk')).toBe(
      'https://gw.example.com/api/coding/v3/messages',
    )
  })

  it('labels built-in CLI execution without pretending it is a captured HTTP request', () => {
    const local = profile({
      id: 'local-codex-cli',
      provider: 'codex-cli',
    })
    delete local.apiEndpoint
    expect(resolveCanvasSessionRuntimeModelUrl(local, 'codex')).toBe('local-cli://codex')
    expect(
      buildCanvasSessionRuntimeRequestCall({
        profile: local,
        adapter: 'codex',
        model: 'codex cli',
        invocation: { sdkOrCliRequest: { command: 'codex' } },
      }),
    ).toMatchObject({ method: 'CODEX CLI', url: 'local-cli://codex' })
  })

  it('preserves the final SDK invocation arguments in the request snapshot', () => {
    expect(
      buildCanvasSessionRuntimeRequestCall({
        profile: profile(),
        adapter: 'codex',
        model: 'gpt-5',
        invocation: {
          createSession: { permissionMode: 'codex-full-access' },
          sendTurn: { message: '最终消息', reasoningEffort: 'high' },
        },
      }),
    ).toMatchObject({
      method: 'CODEX SDK',
      url: 'https://api.example.com/v1/responses',
      body: {
        transport: 'session-runtime-sdk',
        model: 'gpt-5',
        apiKind: 'responses',
        sendTurn: { message: '最终消息', reasoningEffort: 'high' },
      },
    })
  })
})
