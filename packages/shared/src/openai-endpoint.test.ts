import { describe, expect, it } from 'vitest'
import {
  DEFAULT_OPENAI_ENDPOINT,
  normalizeOpenAiEndpoint,
  resolveOpenAiBaseUrl,
  resolveOpenAiEndpointUrl,
} from './openai-endpoint.js'
import type { OpenAiCapabilitySuffix } from './openai-endpoint.js'

const CAPABILITIES: readonly OpenAiCapabilitySuffix[] = [
  'chat/completions',
  'responses',
  'embeddings',
]

/** 自部署 Ollama 事故现场：裸根地址，Codex 曾拼出 `…/responses` → 404。 */
const INCIDENT_BARE_ROOT = 'http://1.14.159.152:13004'

describe('resolveOpenAiBaseUrl', () => {
  it('裸根地址补 /v1（本次事故：Codex 自行追加 /responses，裸根会拼成 …/responses → 404）', () => {
    expect(resolveOpenAiBaseUrl(INCIDENT_BARE_ROOT)).toBe(`${INCIDENT_BARE_ROOT}/v1`)
    expect(resolveOpenAiBaseUrl('http://localhost:11434')).toBe('http://localhost:11434/v1')
  })

  it('版本地址原样返回，/vN 均识别', () => {
    expect(resolveOpenAiBaseUrl('https://api.openai.com/v1')).toBe('https://api.openai.com/v1')
    expect(resolveOpenAiBaseUrl('https://api3.codexcn.com/v1')).toBe('https://api3.codexcn.com/v1')
    expect(resolveOpenAiBaseUrl('https://open.bigmodel.cn/api/paas/v4')).toBe(
      'https://open.bigmodel.cn/api/paas/v4',
    )
    expect(resolveOpenAiBaseUrl('https://gw.example.com/V2')).toBe('https://gw.example.com/V2')
  })

  it('摘掉能力尾缀，避免 SDK 二次拼接', () => {
    expect(resolveOpenAiBaseUrl('https://gw.example.com/v1/chat/completions')).toBe(
      'https://gw.example.com/v1',
    )
    expect(resolveOpenAiBaseUrl('https://gw.example.com/v1/responses')).toBe(
      'https://gw.example.com/v1',
    )
    // 用户明确填了根路径下的完整地址（无版本段）：尊重，不再补 /v1
    expect(resolveOpenAiBaseUrl('https://gw.example.com/chat/completions')).toBe(
      'https://gw.example.com',
    )
    expect(resolveOpenAiBaseUrl('http://h.example/responses')).toBe('http://h.example')
  })

  it('处理首尾空白与尾斜杠', () => {
    expect(resolveOpenAiBaseUrl('  https://x.example/y///  ')).toBe('https://x.example/y/v1')
    expect(resolveOpenAiBaseUrl('https://x.example/v1/')).toBe('https://x.example/v1')
  })

  it('未配置端点回落官方默认地址', () => {
    expect(resolveOpenAiBaseUrl(undefined)).toBe(DEFAULT_OPENAI_ENDPOINT)
    expect(resolveOpenAiBaseUrl(null)).toBe(DEFAULT_OPENAI_ENDPOINT)
    expect(resolveOpenAiBaseUrl('   ')).toBe(DEFAULT_OPENAI_ENDPOINT)
  })

  it('对以版本段结尾的输入幂等', () => {
    for (const input of [
      INCIDENT_BARE_ROOT,
      'https://api3.codexcn.com/v1',
      'https://open.bigmodel.cn/api/paas/v4',
      '  https://x.example/y///  ',
    ]) {
      const once = resolveOpenAiBaseUrl(input)
      expect(resolveOpenAiBaseUrl(once)).toBe(once)
    }
  })
})

describe('resolveOpenAiEndpointUrl', () => {
  it('三种写法都归一化为同一个直连地址', () => {
    const expected = 'https://gw.example.com/v1/responses'
    expect(resolveOpenAiEndpointUrl('responses', 'https://gw.example.com')).toBe(expected)
    expect(resolveOpenAiEndpointUrl('responses', 'https://gw.example.com/v1')).toBe(expected)
    expect(resolveOpenAiEndpointUrl('responses', 'https://gw.example.com/v1/responses')).toBe(
      expected,
    )
  })

  it('裸根地址补 /v1（本次事故的直连形态）', () => {
    expect(resolveOpenAiEndpointUrl('chat/completions', INCIDENT_BARE_ROOT)).toBe(
      `${INCIDENT_BARE_ROOT}/v1/chat/completions`,
    )
  })

  it('版本段直接追加，/vN 不被改写', () => {
    expect(resolveOpenAiEndpointUrl('embeddings', 'https://open.bigmodel.cn/api/paas/v4')).toBe(
      'https://open.bigmodel.cn/api/paas/v4/embeddings',
    )
  })

  it('能力尾缀换接', () => {
    expect(resolveOpenAiEndpointUrl('responses', 'https://gw.example.com/v1/chat/completions')).toBe(
      'https://gw.example.com/v1/responses',
    )
    expect(resolveOpenAiEndpointUrl('embeddings', 'https://gw.example.com/v1/responses')).toBe(
      'https://gw.example.com/v1/embeddings',
    )
    expect(resolveOpenAiEndpointUrl('chat/completions', 'https://gw.example.com/v1/embeddings')).toBe(
      'https://gw.example.com/v1/chat/completions',
    )
  })

  it('用户明确填写的无版本段完整地址原样尊重，不补 /v1', () => {
    expect(
      resolveOpenAiEndpointUrl('chat/completions', 'https://gw.example.com/chat/completions'),
    ).toBe('https://gw.example.com/chat/completions')
  })

  it('未配置端点得到官方默认地址', () => {
    expect(resolveOpenAiEndpointUrl('responses', undefined)).toBe(
      'https://api.openai.com/v1/responses',
    )
    expect(resolveOpenAiEndpointUrl('chat/completions', '   ')).toBe(
      'https://api.openai.com/v1/chat/completions',
    )
  })

  it('对自身输出幂等', () => {
    for (const capability of CAPABILITIES) {
      for (const input of [
        INCIDENT_BARE_ROOT,
        'https://api3.codexcn.com/v1',
        'https://open.bigmodel.cn/api/paas/v4',
        'https://gw.example.com/v1/chat/completions',
        'https://gw.example.com/chat/completions',
        undefined,
      ]) {
        const once = resolveOpenAiEndpointUrl(capability, input)
        expect(resolveOpenAiEndpointUrl(capability, once)).toBe(once)
      }
    }
  })
})

describe('SDK 路径与直连路径收敛（未开启 fullUrl）', () => {
  it('resolveOpenAiBaseUrl(x) + "/" + capability === resolveOpenAiEndpointUrl(capability, x)', () => {
    const inputs: readonly (string | undefined)[] = [
      INCIDENT_BARE_ROOT,
      'http://localhost:11434',
      'https://api3.codexcn.com/v1',
      'https://open.bigmodel.cn/api/paas/v4',
      'https://gw.example.com/v1/chat/completions',
      'https://gw.example.com/v1/responses',
      'https://gw.example.com/chat/completions',
      'http://h.example/responses',
      '  https://x.example/y///  ',
      undefined,
      '',
    ]
    for (const capability of CAPABILITIES) {
      for (const input of inputs) {
        const viaSdk = `${resolveOpenAiBaseUrl(input)}/${capability}`
        expect(viaSdk).toBe(resolveOpenAiEndpointUrl(capability, input))
      }
    }
  })
})

describe('normalizeOpenAiEndpoint', () => {
  it('只做空白与尾斜杠归一化，不改路径', () => {
    expect(normalizeOpenAiEndpoint(' https://gw.example.com/v1/chat/completions/ ')).toBe(
      'https://gw.example.com/v1/chat/completions',
    )
    expect(normalizeOpenAiEndpoint('http://h.example/v1///')).toBe('http://h.example/v1')
  })

  it('空值回落官方默认地址', () => {
    expect(normalizeOpenAiEndpoint(undefined)).toBe(DEFAULT_OPENAI_ENDPOINT)
    expect(normalizeOpenAiEndpoint('')).toBe(DEFAULT_OPENAI_ENDPOINT)
  })
})

describe('fullUrl 开关（完整 URL 渠道）', () => {
  it('resolveOpenAiEndpointUrl 原样返回，不做任何拼裁', () => {
    expect(
      resolveOpenAiEndpointUrl('responses', 'https://gw.example.com/api/coding/v3/responses', {
        fullUrl: true,
      }),
    ).toBe('https://gw.example.com/api/coding/v3/responses')
    // 标准完整形态同样原样
    expect(
      resolveOpenAiEndpointUrl('responses', 'https://api3.codexcn.com/v1/responses', {
        fullUrl: true,
      }),
    ).toBe('https://api3.codexcn.com/v1/responses')
    // 仅去空白与尾斜杠
    expect(
      resolveOpenAiEndpointUrl('chat/completions', '  https://gw.example.com/api/v3/chat/completions/  ', {
        fullUrl: true,
      }),
    ).toBe('https://gw.example.com/api/v3/chat/completions')
  })

  it('resolveOpenAiBaseUrl 仅摘标准能力尾缀，不补版本段', () => {
    // Codex 固定追加 /responses：标准完整形态摘掉尾缀后自洽
    expect(
      resolveOpenAiBaseUrl('https://gw.example.com/api/coding/v3/responses', { fullUrl: true }),
    ).toBe('https://gw.example.com/api/coding/v3')
    // 裸根地址不补 /v1（区别于默认逻辑）：逃生口，供把 /responses 暴露在根路径的网关使用
    expect(resolveOpenAiBaseUrl('http://h.example', { fullUrl: true })).toBe('http://h.example')
    expect(resolveOpenAiBaseUrl(INCIDENT_BARE_ROOT, { fullUrl: true })).toBe(INCIDENT_BARE_ROOT)
    // 版本地址原样
    expect(resolveOpenAiBaseUrl('https://api3.codexcn.com/v1', { fullUrl: true })).toBe(
      'https://api3.codexcn.com/v1',
    )
  })

  it('未开启 fullUrl 时走默认归一化，与传入空对象等价', () => {
    // 版本地址：原样 / 直接追加
    expect(resolveOpenAiBaseUrl('https://api3.codexcn.com/v1')).toBe('https://api3.codexcn.com/v1')
    expect(resolveOpenAiEndpointUrl('responses', 'https://api3.codexcn.com/v1')).toBe(
      'https://api3.codexcn.com/v1/responses',
    )
    // 非标版本段 /v3 同样视为版本段，直接追加（不再补 /v1）
    expect(resolveOpenAiEndpointUrl('responses', 'https://gw.example.com/api/coding/v3')).toBe(
      'https://gw.example.com/api/coding/v3/responses',
    )
    // 裸根地址：默认补 /v1（与 fullUrl 下原样形成对比）
    const bare = 'http://h.example'
    expect(resolveOpenAiEndpointUrl('responses', bare, {})).toBe(`${bare}/v1/responses`)
    expect(resolveOpenAiBaseUrl(bare, {})).toBe(`${bare}/v1`)
    expect(resolveOpenAiBaseUrl(bare, { fullUrl: true })).toBe(bare)
    expect(resolveOpenAiEndpointUrl('responses', bare, { fullUrl: true })).toBe(bare)
  })
})

/**
 * 与收敛前 `provider.service.ts` 内三个私有 `getOpenAi*Endpoint` 逐字节一致的 oracle。
 * 收敛去重（9 份私有拷贝）时以此保证「无行为变化」。
 */
function legacyGetOpenAiEndpoint(
  capability: OpenAiCapabilitySuffix,
  apiEndpoint: string,
  fullUrl?: boolean,
): string {
  const base = apiEndpoint.replace(/\/+$/, '')
  const last = base.split('/').pop() ?? ''
  const isVersion = /^v\d+$/i.test(last)
  if (fullUrl === true) return base
  if (base.endsWith(`/${capability}`)) return base
  if (capability === 'embeddings') {
    if (base.endsWith('/chat/completions')) return `${base.slice(0, -'/chat/completions'.length)}/embeddings`
    if (base.endsWith('/responses')) return `${base.slice(0, -'/responses'.length)}/embeddings`
  } else if (base.endsWith(`/${capability === 'chat/completions' ? 'responses' : 'chat/completions'}`)) {
    return `${base.slice(0, capability === 'chat/completions' ? -'/responses'.length : -'/chat/completions'.length)}/${capability}`
  }
  if (isVersion) return `${base}/${capability}`
  return `${base}/v1/${capability}`
}

/** 收敛前 provider.service 的 fullUrl 入参形态：未开启 / 开启。 */
const LEGACY_OPTS = [undefined, { fullUrl: true }] as const

describe('与收敛前 provider.service 私有拷贝逐字节一致', () => {
  it('chat / responses 两个能力对所有输入与旧实现相同', () => {
    const inputs = [
      INCIDENT_BARE_ROOT,
      'https://api3.codexcn.com/v1',
      'https://open.bigmodel.cn/api/paas/v4',
      'https://gw.example.com/v1/chat/completions',
      'https://gw.example.com/v1/responses',
      'https://gw.example.com/chat/completions',
      'https://gw.example.com/v1/',
      'https://gw.example.com///',
    ]
    for (const capability of ['chat/completions', 'responses'] as const) {
      for (const input of inputs) {
        for (const opts of LEGACY_OPTS) {
          expect(resolveOpenAiEndpointUrl(capability, input, opts)).toBe(
            legacyGetOpenAiEndpoint(capability, input, opts?.fullUrl),
          )
        }
      }
    }
  })

  it('embeddings 对无 embeddings 尾缀的输入与旧实现相同', () => {
    const inputs = [
      INCIDENT_BARE_ROOT,
      'https://api3.codexcn.com/v1',
      'https://open.bigmodel.cn/api/paas/v4',
      'https://gw.example.com/v1/chat/completions',
      'https://gw.example.com/v1/responses',
      'https://gw.example.com/chat/completions',
    ]
    for (const input of inputs) {
      for (const opts of LEGACY_OPTS) {
        expect(resolveOpenAiEndpointUrl('embeddings', input, opts)).toBe(
          legacyGetOpenAiEndpoint('embeddings', input, opts?.fullUrl),
        )
      }
    }
  })

  it('修正旧实现的一处边角：以 /embeddings 结尾的地址做 chat/responses 时不再拼出必然 404 的双重尾缀', () => {
    const input = 'https://gw.example.com/v1/embeddings'
    // 旧：…/v1/embeddings/v1/chat/completions（必然 404）
    expect(legacyGetOpenAiEndpoint('chat/completions', input)).toBe(
      'https://gw.example.com/v1/embeddings/v1/chat/completions',
    )
    // 新：换接
    expect(resolveOpenAiEndpointUrl('chat/completions', input)).toBe(
      'https://gw.example.com/v1/chat/completions',
    )
  })
})
