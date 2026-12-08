/**
 * 把一张公网图片下载到内存，供 IPC 落盘进画布项目。
 *
 * 背景（画布专项 K1）：Agent 工具 canvas_insert_generated_image 的 https 分支原先在
 * **渲染端** fetch 网图再转 dataURL 落盘，而渲染端 CSP 的 connect-src 不含 https，
 * 请求必抛 Failed to fetch——「Agent 把网图放进画布」这条路一直是断的。下载改到主进程，
 * 并在这里收口安全边界：只允许公网 http(s) 地址（防 SSRF）、逐跳校验重定向、
 * 流式读取并限制体积、超时中止、类型与魔数双重校验。
 */

export const REMOTE_IMAGE_DEFAULT_MAX_BYTES = 20 * 1024 * 1024
export const REMOTE_IMAGE_DEFAULT_TIMEOUT_MS = 20_000
const MAX_REDIRECTS = 5

export type PublicUrlCheck = { ok: true; url: URL } | { ok: false; reason: string }

/** 判断一个 IPv4 字面量是否落在不该由渲染端请求触达的网段。 */
function isDisallowedIPv4(address: string): boolean {
  const parts = address.split('.').map(Number)
  if (
    parts.length !== 4 ||
    parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)
  ) {
    return true
  }
  const [a = -1, b = -1] = parts
  if (a === 0 || a === 10 || a === 127) return true
  if (a === 169 && b === 254) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 168) return true
  if (a === 100 && b >= 64 && b <= 127) return true
  // 组播 / 保留 / 广播（224 及以上）以及 198.18/15 基准测试网段
  if (a >= 224) return true
  return a === 198 && (b === 18 || b === 19)
}

/** 判断一个 IPv6 字面量是否为回环 / 未指定 / 唯一本地 / 链路本地 / IPv4 映射的内网地址。 */
function isDisallowedIPv6(address: string): boolean {
  const bare = address.toLowerCase().replace(/^\[|\]$/g, '')
  if (bare === '::' || bare === '::1') return true
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(bare)
  if (mapped?.[1]) return isDisallowedIPv4(mapped[1])
  const firstHextet = parseInt(bare.split(':')[0] ?? '0', 16)
  if (Number.isNaN(firstHextet)) return true
  if ((firstHextet & 0xfe00) === 0xfc00) return true // fc00::/7 唯一本地
  if ((firstHextet & 0xffc0) === 0xfe80) return true // fe80::/10 链路本地
  return false
}

/**
 * 只放行公网 http(s) 地址。
 *
 * 拒绝 file: / data: 等其它协议，以及 localhost、回环 / 内网 / 链路本地 / CGNAT 等网段——
 * Agent 的入参来自模型，不能让它借下载去探测本机与内网服务。
 * 注：域名解析到内网地址（DNS rebinding）不在此处覆盖，属于已知边界。
 */
export function checkPublicHttpUrl(rawUrl: string): PublicUrlCheck {
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    return { ok: false, reason: '无效的 URL' }
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { ok: false, reason: '只支持 http(s) 地址' }
  }
  if (url.username || url.password) return { ok: false, reason: '不允许带凭据的 URL' }
  const hostname = url.hostname.toLowerCase().replace(/\.$/, '')
  if (!hostname) return { ok: false, reason: 'URL 缺少主机名' }
  if (hostname === 'localhost' || hostname.endsWith('.localhost')) {
    return { ok: false, reason: '不允许访问本机地址' }
  }
  const bare = hostname.replace(/^\[|\]$/g, '')
  if (bare.includes(':')) {
    if (isDisallowedIPv6(bare)) return { ok: false, reason: '不允许访问内网 / 本机地址' }
    return { ok: true, url }
  }
  // WHATWG URL 会把十进制 / 八进制等写法归一成点分十进制，这里只需处理标准形式
  if (/^\d+\.\d+\.\d+\.\d+$/.test(bare)) {
    if (isDisallowedIPv4(bare)) return { ok: false, reason: '不允许访问内网 / 本机地址' }
  }
  return { ok: true, url }
}

/** 按文件头识别图片格式；识别不出返回 null。 */
export function detectImageMimeType(buffer: Buffer): string | null {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg'
  }
  if (
    buffer.length >= 8 &&
    buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return 'image/png'
  }
  if (buffer.length >= 6 && /^(GIF8[79]a)/.test(buffer.subarray(0, 6).toString('latin1'))) {
    return 'image/gif'
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('latin1') === 'RIFF' &&
    buffer.subarray(8, 12).toString('latin1') === 'WEBP'
  ) {
    return 'image/webp'
  }
  if (buffer.length >= 2 && buffer[0] === 0x42 && buffer[1] === 0x4d) return 'image/bmp'
  if (buffer.length >= 12 && buffer.subarray(4, 8).toString('latin1') === 'ftyp') {
    const brand = buffer.subarray(8, 12).toString('latin1')
    if (brand === 'avif' || brand === 'avis') return 'image/avif'
  }
  return null
}

function looksLikeSvg(buffer: Buffer): boolean {
  const head = buffer
    .subarray(0, Math.min(buffer.length, 512))
    .toString('utf8')
    .replace(/^\uFEFF/, '')
    .trimStart()
  return head.startsWith('<') && head.includes('<svg')
}

/**
 * 最终 MIME：以文件头为准；文件头识别不出时只接受声明为 SVG 且内容确实像 SVG 的文本，
 * 其余一律拒绝——声明类型不可信，宁可不入库。
 */
export function resolveImageMimeType(buffer: Buffer, contentType: string | null): string | null {
  const detected = detectImageMimeType(buffer)
  if (detected) return detected
  const declared = contentType?.split(';')[0]?.trim().toLowerCase() ?? ''
  if (declared === 'image/svg+xml' && looksLikeSvg(buffer)) return 'image/svg+xml'
  return null
}

async function readBodyWithLimit(response: Response, maxBytes: number): Promise<Buffer> {
  const declaredLength = Number(response.headers.get('content-length') ?? '0')
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    throw new Error(`图片超过大小上限（${maxBytes} 字节）`)
  }
  if (!response.body) return Buffer.from(await response.arrayBuffer())
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of response.body) {
    const data = Buffer.from(chunk as Uint8Array)
    total += data.length
    if (total > maxBytes) {
      await response.body.cancel().catch(() => undefined)
      throw new Error(`图片超过大小上限（${maxBytes} 字节）`)
    }
    chunks.push(data)
  }
  return Buffer.concat(chunks)
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])

export async function downloadCanvasRemoteImage(input: {
  url: string
  maxBytes?: number | undefined
  timeoutMs?: number | undefined
  /** 测试注入；缺省用全局 fetch */
  fetchImpl?: typeof fetch | undefined
}): Promise<{ buffer: Buffer; mimeType: string }> {
  const maxBytes = input.maxBytes ?? REMOTE_IMAGE_DEFAULT_MAX_BYTES
  const timeoutMs = input.timeoutMs ?? REMOTE_IMAGE_DEFAULT_TIMEOUT_MS
  const fetchImpl = input.fetchImpl ?? fetch
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    let current = input.url
    let response: Response | null = null
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      // 每一跳都重新校验：公网地址可能 302 到内网地址
      const checked = checkPublicHttpUrl(current)
      if (!checked.ok) throw new Error(checked.reason)
      response = await fetchImpl(checked.url, {
        redirect: 'manual',
        signal: controller.signal,
        headers: { accept: 'image/*' },
      })
      if (!REDIRECT_STATUSES.has(response.status)) break
      const location = response.headers.get('location')
      if (!location) throw new Error(`下载失败：HTTP ${response.status}`)
      if (hop === MAX_REDIRECTS) throw new Error('重定向次数过多')
      current = new URL(location, checked.url).toString()
    }
    if (!response) throw new Error('下载失败：没有收到响应')
    if (!response.ok) throw new Error(`下载失败：HTTP ${response.status}`)
    const buffer = await readBodyWithLimit(response, maxBytes)
    if (buffer.length === 0) throw new Error('远程图片为空')
    const mimeType = resolveImageMimeType(buffer, response.headers.get('content-type'))
    if (!mimeType) throw new Error('远程资源不是可识别的图片')
    return { buffer, mimeType }
  } finally {
    clearTimeout(timer)
  }
}
