import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildAppServerThreadParams } from '../../sdk/codex-app-server/codex-app-server-executor.js'
import { buildCodexModelProviderLaunchItems } from '../../sdk/codex-cli-executor.js'
import {
  buildCodexModelProviderConfig,
  buildCodexOptions,
} from '../../sdk/codex-sdk-executor.js'
import type { CodexSkillIsolation } from '../../sdk/codex-skill-isolation.js'
import type { SDKExecutorConfig } from '../../sdk/types.js'
import {
  buildCodexCliModelProviderConfig,
  resolveCodexMemberExecutionProfile,
} from '../../services/session/session-pure-utils.js'

/**
 * Codex 执行链路 base_url 归一化（自部署 Ollama 事故回归）。
 *
 * 事故：渠道 apiEndpoint 填裸根 `http://1.14.159.152:13004`，Codex 在 base_url 后
 * 自行追加 /responses → `…/responses` → 404。修复前四个落点各自只做 trim + 去尾斜杠。
 * 本文件锁定：同一份输入在源头（codexCliProvider.baseUrl）与两个直读
 * config.apiEndpoint 的叶子（app-server openai_base_url、sdk CodexOptions.baseUrl）
 * 收敛到同一 base；下游 cli launch items / model_providers 读源头，随之正确。
 */

const INCIDENT_BARE_ROOT = 'http://1.14.159.152:13004'

const EMPTY_SKILL_ISOLATION: CodexSkillIsolation = { issues: [], configEntries: [] }

function makeConfig(overrides: Partial<SDKExecutorConfig> = {}): SDKExecutorConfig {
  return {
    apiKey: 'sk-test',
    model: 'gemma4:latest',
    workspaceRootPath: process.cwd(),
    permissionMode: 'codex-default',
    codexApiKind: 'responses',
    ...overrides,
  }
}

/** 读取 app-server thread/start 覆盖里的顶层 openai_base_url。 */
function appServerBaseUrl(config: SDKExecutorConfig): string | undefined {
  const params = buildAppServerThreadParams(config, EMPTY_SKILL_ISOLATION)
  const overrides = params.config as Record<string, unknown>
  const value = overrides.openai_base_url
  return typeof value === 'string' ? value : undefined
}

/** 读取 model_providers.<id>.base_url（cli launch items 与 sdk config 两条下游）。 */
function modelProviderBaseUrl(items: string[]): string | undefined {
  const entry = items.find((item) => item.includes('.base_url='))
  // tomlString 输出以单引号包裹的 TOML 基本字符串
  return entry == null ? undefined : entry.slice(entry.indexOf('=') + 1).replace(/^['"]|['"]$/gu, '')
}

describe('buildCodexCliModelProviderConfig（codexCliProvider 源头）', () => {
  it('裸根地址补 /v1（本次事故）', () => {
    const provider = buildCodexCliModelProviderConfig({
      providerProfileId: 'p1',
      providerName: '自部署模型',
      apiKind: 'responses',
      apiKey: 'sk-test',
      apiEndpoint: INCIDENT_BARE_ROOT,
    })
    expect(provider.baseUrl).toBe(`${INCIDENT_BARE_ROOT}/v1`)
  })

  it('已带版本段的地址不变（CodexCN 等既有渠道逐字节相同）', () => {
    const provider = buildCodexCliModelProviderConfig({
      providerProfileId: 'p1',
      providerName: 'CodexCN',
      apiKind: 'responses',
      apiKey: 'sk-test',
      apiEndpoint: 'https://api3.codexcn.com/v1',
    })
    expect(provider.baseUrl).toBe('https://api3.codexcn.com/v1')
    // /vN 同样视为版本段
    const v4 = buildCodexCliModelProviderConfig({
      providerProfileId: 'p2',
      providerName: 'GLM',
      apiKind: 'chat',
      apiKey: 'sk-test',
      apiEndpoint: 'https://open.bigmodel.cn/api/paas/v4',
    })
    expect(v4.baseUrl).toBe('https://open.bigmodel.cn/api/paas/v4')
  })

  it('完整能力地址摘尾缀，避免 Codex 拼成双重尾缀', () => {
    const provider = buildCodexCliModelProviderConfig({
      providerProfileId: 'p1',
      providerName: 'x',
      apiKind: 'responses',
      apiKey: 'sk-test',
      apiEndpoint: 'https://gw.example.com/v1/responses',
    })
    expect(provider.baseUrl).toBe('https://gw.example.com/v1')
  })

  it('未配置端点回落官方默认地址', () => {
    const provider = buildCodexCliModelProviderConfig({
      providerProfileId: 'p1',
      providerName: 'x',
      apiKind: 'responses',
      apiKey: 'sk-test',
    })
    expect(provider.baseUrl).toBe('https://api.openai.com/v1')
    const blank = buildCodexCliModelProviderConfig({
      providerProfileId: 'p1',
      providerName: 'x',
      apiKind: 'responses',
      apiKey: 'sk-test',
      apiEndpoint: '   ',
    })
    expect(blank.baseUrl).toBe('https://api.openai.com/v1')
  })

  it('fullUrl：仅摘标准尾缀，不补版本段（逃生口）', () => {
    const nonStandard = buildCodexCliModelProviderConfig({
      providerProfileId: 'p1',
      providerName: 'x',
      apiKind: 'responses',
      apiKey: 'sk-test',
      apiEndpoint: 'https://gw.example.com/api/coding/v3/responses',
      apiEndpointFullUrl: true,
    })
    expect(nonStandard.baseUrl).toBe('https://gw.example.com/api/coding/v3')
    const bareRoot = buildCodexCliModelProviderConfig({
      providerProfileId: 'p1',
      providerName: 'x',
      apiKind: 'responses',
      apiKey: 'sk-test',
      apiEndpoint: INCIDENT_BARE_ROOT,
      apiEndpointFullUrl: true,
    })
    expect(bareRoot.baseUrl).toBe(INCIDENT_BARE_ROOT)
  })
})

describe('resolveCodexMemberExecutionProfile（团队成员透传 fullUrl）', () => {
  const base = {
    memberAdapter: 'codex' as const,
    isLocalCli: false,
    providerType: 'openai',
    providerProfileId: 'p1',
    providerName: 'x',
    apiKey: 'sk-test',
    codexApiKind: 'responses' as const,
  }

  it('裸根地址的成员 provider 同样补 /v1', () => {
    const profile = resolveCodexMemberExecutionProfile({ ...base, apiEndpoint: INCIDENT_BARE_ROOT })
    expect(profile.extras.codexCliProvider?.baseUrl).toBe(`${INCIDENT_BARE_ROOT}/v1`)
  })

  it('成员渠道开启 fullUrl 时透传到 baseUrl 归一化', () => {
    const profile = resolveCodexMemberExecutionProfile({
      ...base,
      apiEndpoint: 'https://gw.example.com/api/coding/v3/responses',
      apiEndpointFullUrl: true,
    })
    expect(profile.extras.codexCliProvider?.baseUrl).toBe('https://gw.example.com/api/coding/v3')
  })
})

describe('Codex 三执行器落点收敛到同一 base', () => {
  const cases: ReadonlyArray<{
    label: string
    apiEndpoint: string
    apiEndpointFullUrl?: boolean
    expected: string
  }> = [
    { label: '裸根（本次事故）', apiEndpoint: INCIDENT_BARE_ROOT, expected: `${INCIDENT_BARE_ROOT}/v1` },
    { label: '带 /v1', apiEndpoint: 'https://api3.codexcn.com/v1', expected: 'https://api3.codexcn.com/v1' },
    { label: '/vN', apiEndpoint: 'https://open.bigmodel.cn/api/paas/v4', expected: 'https://open.bigmodel.cn/api/paas/v4' },
    { label: '完整能力地址', apiEndpoint: 'https://gw.example.com/v1/responses', expected: 'https://gw.example.com/v1' },
    {
      label: 'fullUrl 非标尾缀',
      apiEndpoint: 'https://gw.example.com/api/coding/v3/responses',
      apiEndpointFullUrl: true,
      expected: 'https://gw.example.com/api/coding/v3',
    },
    {
      label: 'fullUrl 裸根（逃生口）',
      apiEndpoint: INCIDENT_BARE_ROOT,
      apiEndpointFullUrl: true,
      expected: INCIDENT_BARE_ROOT,
    },
  ]

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  for (const testCase of cases) {
    it(`${testCase.label} → ${testCase.expected}`, () => {
      // buildCodexOptions 会探测内置 Codex 运行时；测试环境不要求已安装。
      vi.stubEnv('SPARK_CODEX_REQUIRE_RUNTIME', '0')
      const config = makeConfig({
        apiEndpoint: testCase.apiEndpoint,
        ...(testCase.apiEndpointFullUrl === true ? { apiEndpointFullUrl: true } : {}),
      })
      // 与 session.service 主循环同款：源头由 config 派生
      config.codexCliProvider = buildCodexCliModelProviderConfig({
        providerProfileId: 'p1',
        providerName: 'x',
        apiKind: 'responses',
        apiKey: 'sk-test',
        apiEndpoint: testCase.apiEndpoint,
        ...(testCase.apiEndpointFullUrl === true ? { apiEndpointFullUrl: true } : {}),
      })

      // 源头
      expect(config.codexCliProvider.baseUrl).toBe(testCase.expected)
      // 叶子 1：app-server thread/start 的 openai_base_url
      expect(appServerBaseUrl(config)).toBe(testCase.expected)
      // 叶子 2：sdk CodexOptions.baseUrl
      expect(buildCodexOptions(config, EMPTY_SKILL_ISOLATION).baseUrl).toBe(testCase.expected)
      // 下游 a：cli launch items 的 model_providers.<id>.base_url
      expect(
        modelProviderBaseUrl(buildCodexModelProviderLaunchItems(config.codexCliProvider)),
      ).toBe(testCase.expected)
      // 下游 b：sdk config 的 model_providers.<id>.base_url
      const providerConfig = buildCodexModelProviderConfig(config)
      const providers = providerConfig.model_providers as Record<string, Record<string, unknown>>
      const entry = providers['spark_p1']
      expect(entry?.base_url).toBe(testCase.expected)
    })
  }

  it('未配置 apiEndpoint 时叶子不写 openai_base_url（沿用 Codex 内置默认）', () => {
    vi.stubEnv('SPARK_CODEX_REQUIRE_RUNTIME', '0')
    const config = makeConfig()
    expect(appServerBaseUrl(config)).toBeUndefined()
    expect(buildCodexOptions(config, EMPTY_SKILL_ISOLATION).baseUrl).toBeUndefined()
  })
})
