/**
 * @module openai-endpoint
 *
 * OpenAI 兼容端点的归一化规则（单一事实来源），与 `anthropic-endpoint.ts` 对称。
 *
 * 背景：渠道配置里的 `apiEndpoint` 允许三种写法，历史上各处调用点各写一套判断
 * （agent-runtime / desktop 内曾有 9 份私有拷贝），而 Codex 执行链路与几个旁路
 * 生成器又完全不做归一化，导致同一个裸根地址在「测试连接」里全绿、在主对话里 404：
 *   - 根地址：`http://host:13004`（自部署 Ollama / vLLM 等常见写法，需补 `/v1`）
 *   - 版本地址：`https://api.openai.com/v1`、`https://open.bigmodel.cn/api/paas/v4`
 *   - 完整能力地址：`https://gw.example.com/v1/chat/completions`
 *
 * 下游客户端分两类：
 * - 自行追加能力尾缀的客户端（Codex `base_url` / `openai_base_url`、openai SDK `baseURL`）
 *   需要「不带能力尾缀」的 base → `resolveOpenAiBaseUrl`
 * - 直连 HTTP（fetch）需要「恰好一个能力尾缀」的完整地址 → `resolveOpenAiEndpointUrl`
 *
 * 不变量（未开启 fullUrl 时）：
 *   `resolveOpenAiBaseUrl(x) + '/' + capability === resolveOpenAiEndpointUrl(capability, x)`
 * 即同一份渠道配置无论走 SDK 还是直连，最终请求地址一致。
 */

/** 未配置端点时的官方默认地址（已含版本段）。 */
export const DEFAULT_OPENAI_ENDPOINT = 'https://api.openai.com/v1'

/** 下游客户端自行追加的能力尾缀。 */
export type OpenAiCapabilitySuffix = 'chat/completions' | 'responses' | 'embeddings'

/** 渠道「完整 URL」开关：endpoint 视为最终请求地址，跳过自动拼裁。 */
export interface OpenAiEndpointOptions {
  /** true = 渠道声明的 endpoint 是完整地址，不做任何自动拼裁处理。 */
  fullUrl?: boolean
}

const CAPABILITY_SUFFIXES: readonly OpenAiCapabilitySuffix[] = [
  'chat/completions',
  'responses',
  'embeddings',
]

/** 去掉首尾空白与尾部斜杠；空值回落官方默认端点。 */
export function normalizeOpenAiEndpoint(endpoint?: string | null): string {
  const trimmed = endpoint?.trim()
  return (trimmed != null && trimmed.length > 0 ? trimmed : DEFAULT_OPENAI_ENDPOINT).replace(
    /\/+$/u,
    '',
  )
}

/** 末段是否为版本段（`/v1`、`/v4`、`/V2` …）。 */
function endsWithVersionSegment(value: string): boolean {
  const last = value.split('/').pop() ?? ''
  return /^v\d+$/iu.test(last)
}

/** 若以任一能力尾缀结尾则摘掉它；`had` 标识是否发生了摘除。 */
function stripCapabilitySuffix(base: string): { stripped: string; had: boolean } {
  for (const suffix of CAPABILITY_SUFFIXES) {
    if (base.endsWith(`/${suffix}`)) {
      return { stripped: base.slice(0, -(suffix.length + 1)), had: true }
    }
  }
  return { stripped: base, had: false }
}

/**
 * 归一化为「恰好一个能力尾缀」的完整请求地址（直连 HTTP 调用用）。
 *
 * - `fullUrl: true`：视为完整地址，仅去空白与尾部斜杠，原样返回。
 * - 已带任一能力尾缀：换接为所需能力，其余路径原样保留（用户已明确指出端点位置，
 *   即使没有版本段也不再补 `/v1`）。
 * - 末段为版本段：直接追加能力尾缀。
 * - 其余（裸根地址）：补 `/v1/<capability>`。
 */
export function resolveOpenAiEndpointUrl(
  capability: OpenAiCapabilitySuffix,
  endpoint?: string | null,
  opts?: OpenAiEndpointOptions,
): string {
  const base = normalizeOpenAiEndpoint(endpoint)
  if (opts?.fullUrl === true) return base
  const { stripped, had } = stripCapabilitySuffix(base)
  if (had) return `${stripped}/${capability}`
  if (endsWithVersionSegment(base)) return `${base}/${capability}`
  return `${base}/v1/${capability}`
}

/**
 * 归一化为自行追加能力尾缀的客户端可用的 base（Codex `base_url`、openai SDK `baseURL`）。
 *
 * - `fullUrl: true`：仅摘标准能力尾缀（Codex / openai SDK 固定追加不带版本的能力
 *   尾缀，`…/v3/responses` 摘成 `…/v3` 后自洽），其余路径与版本段原样保留，不补 `/v1`。
 * - 已带任一能力尾缀：摘掉返回（与 `resolveOpenAiEndpointUrl` 的换接分支对称）。
 * - 末段为版本段：原样返回。
 * - 其余（裸根地址）：补 `/v1`。
 */
export function resolveOpenAiBaseUrl(
  endpoint?: string | null,
  opts?: OpenAiEndpointOptions,
): string {
  const base = normalizeOpenAiEndpoint(endpoint)
  const { stripped, had } = stripCapabilitySuffix(base)
  if (had) return stripped
  if (opts?.fullUrl === true) return base
  if (endsWithVersionSegment(base)) return base
  return `${base}/v1`
}
