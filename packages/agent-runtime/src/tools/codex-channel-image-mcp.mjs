import readline from 'node:readline'
import { decodeImage, maxImageBytes, readImage, saveImage } from './codex-image-files.mjs'

const { FormData, Blob, AbortSignal } = globalThis
const env = process.env
const root = env.SPARK_IMAGE_ROOT
const channel = new URL(env.SPARK_IMAGE_CHANNEL)
const attachments = JSON.parse(env.SPARK_IMAGE_ATTACHMENTS || '[]')
const active = new Map()
const tool = {
  name: 'imagegen',
  description:
    'Generate or edit a raster image using the active Codex provider. Use for user-requested images. Returns saved workspace files. Do not retry failures automatically.',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['prompt'],
    properties: {
      prompt: { type: 'string', minLength: 1 },
      images: {
        type: 'array',
        maxItems: 8,
        items: { type: 'string' },
        description:
          'Optional workspace image paths or @1, @2, ... for image attachments, in order.',
      },
      size: { type: 'string', pattern: '^(auto|[0-9]{2,4}x[0-9]{2,4})$' },
      quality: { type: 'string', enum: ['low', 'medium', 'high', 'auto'] },
      background: { type: 'string', enum: ['transparent', 'opaque', 'auto'] },
      output_format: { type: 'string', enum: ['png', 'jpeg', 'webp'] },
      api: {
        type: 'string',
        enum: ['auto', 'responses', 'images'],
        description:
          'Default auto uses Responses and only tries Images on explicit protocol rejection. Use images for Images-only channels.',
      },
      imageModel: {
        type: 'string',
        description:
          'Only when explicitly requested. Responses defaults to provider selection. Images defaults to gpt-image-2.',
      },
    },
  },
}

class ToolError extends Error {}

function prepare(args) {
  if (!args || typeof args.prompt !== 'string' || !args.prompt.trim())
    throw new ToolError('Missing image prompt')
  const options = {}
  for (const key of ['quality', 'background', 'output_format', 'api']) {
    if (args[key] === undefined) continue
    if (!tool.inputSchema.properties[key].enum.includes(args[key]))
      throw new ToolError(`Invalid ${key}`)
    if (key !== 'api') options[key] = args[key]
  }
  if (args.size !== undefined) {
    if (typeof args.size !== 'string' || !/^(auto|[0-9]{2,4}x[0-9]{2,4})$/.test(args.size))
      throw new ToolError('Invalid size')
    options.size = args.size
  }
  if (args.imageModel !== undefined) {
    if (typeof args.imageModel !== 'string' || !/^[\w./:-]{1,128}$/.test(args.imageModel))
      throw new ToolError('Invalid imageModel')
    options.model = args.imageModel
  }
  const refs = args.images ?? []
  if (!Array.isArray(refs) || refs.length > 8) throw new ToolError('Invalid reference images')
  let total = 0
  const images = refs.map((ref) => {
    if (typeof ref !== 'string' || !ref) throw new ToolError('Missing reference image')
    const file = /^@\d+$/.test(ref) ? attachments[Number(ref.slice(1)) - 1] : ref
    let image
    try {
      image = readImage(root, file, attachments)
    } catch {
      throw new ToolError(
        'Use a valid workspace image or current image attachment (PNG, JPEG, WebP).',
      )
    }
    total += image.bytes.length
    if (total > maxImageBytes) throw new ToolError('Reference images exceed 32 MiB')
    return image
  })
  return { options, images, prompt: args.prompt }
}

function endpoint(suffix) {
  const url = new URL(channel)
  url.pathname = `${url.pathname.replace(/\/+$/, '')}/${suffix}`
  return url
}

async function post(path, payload, signal) {
  const key = env[env.SPARK_IMAGE_KEY_NAME]
  if (!key || !['http:', 'https:'].includes(channel.protocol))
    throw new ToolError('Missing Codex channel configuration')
  const multipart = payload instanceof FormData
  return fetch(endpoint(path), {
    method: 'POST',
    signal,
    redirect: 'error',
    headers: {
      Authorization: `Bearer ${key}`,
      ...(multipart ? {} : { 'Content-Type': 'application/json' }),
    },
    body: multipart ? payload : JSON.stringify(payload),
  })
}

async function readLimited(res, limit) {
  const parts = []
  let size = 0
  for await (const part of res.body) {
    size += part.length
    if (size > limit) throw new ToolError('Channel response too large')
    parts.push(part)
  }
  return Buffer.concat(parts)
}

// Some Codex relays require SSE and send the same image in both final events.
function results(body) {
  const items = []
  for (const event of body.trimStart().startsWith('{')
    ? [JSON.parse(body)]
    : body
        .split(/\r?\n/)
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trim())
        .filter((line) => line && line !== '[DONE]')
        .map((line) => JSON.parse(line))) {
    if (
      event.type === 'error' ||
      event.type === 'response.failed' ||
      event.error ||
      event.response?.error
    )
      throw new ToolError('Channel rejected image generation')
    if (event.type === 'response.output_item.done') items.push(event.item)
    const output = event.response?.output ?? event.output
    if (Array.isArray(output)) items.push(...output)
    if (Array.isArray(event.data))
      items.push(
        ...event.data.map((image) => ({
          ...image,
          type: 'image_generation_call',
          result: image.b64_json,
        })),
      )
  }
  const values = new Set()
  for (const item of items) {
    if (
      item?.type !== 'image_generation_call' ||
      (item.status != null && item.status !== 'completed')
    )
      continue
    const value = item.result || item.url
    if (typeof value === 'string' && value) values.add(value)
  }
  if (!values.size)
    throw new ToolError(
      'Channel returned no completed image. Check image_generation support and model access.',
    )
  return [...values]
}

async function requestImages({ prompt, options, images }, signal) {
  const data = { model: 'gpt-image-2', ...options, prompt }
  if (!images.length) return post('images/generations', data, signal)
  const form = new FormData()
  for (const [key, value] of Object.entries(data)) form.set(key, value)
  for (const [index, image] of images.entries()) {
    form.append(
      images.length === 1 ? 'image' : 'image[]',
      new Blob([image.bytes], { type: `image/${image.type}` }),
      `input-${index}.${image.type}`,
    )
  }
  return post('images/edits', form, signal)
}

async function generate(args, signal) {
  const prepared = prepare(args)
  const { images, options, prompt } = prepared
  let route = args.api === 'images' ? 'images' : 'responses'
  let res
  if (route === 'responses') {
    const content = [
      { type: 'input_text', text: prompt },
      ...images.map((image) => ({
        type: 'input_image',
        image_url: `data:image/${image.type};base64,${image.bytes.toString('base64')}`,
      })),
    ]
    res = await post(
      'responses',
      {
        model: env.SPARK_IMAGE_CHAT_MODEL,
        store: false,
        stream: true,
        instructions: 'Generate or edit the requested image with the image_generation tool.',
        input: [{ role: 'user', content }],
        tools: [{ type: 'image_generation', ...options }],
        tool_choice: { type: 'image_generation' },
      },
      signal,
    )
    // Fallback is safe only when the gateway rejected the endpoint/tool before generation.
    if (args.api !== 'responses' && [400, 404, 405, 422].includes(res.status)) {
      const detail = (await readLimited(res, 16384)).toString()
      const unsupported =
        /image_generation/i.test(detail) &&
        /unsupported[_ ]tool|unknown[_ ]tool|tool (?:type )?(?:is )?not supported|image_generation['"]? (?:tool )?(?:is )?not supported|does not support (?:the )?['"]?image_generation|invalid tool type|unrecognized tool|不支持.*工具/i.test(
          detail,
        )
      if (
        unsupported ||
        res.status === 405 ||
        (res.status === 404 &&
          /(?:route|endpoint|page) not found|cannot post/i.test(detail) &&
          !/model|policy|quota|permission/i.test(detail))
      )
        route = 'images'
    }
  }
  if (route === 'images') res = await requestImages(prepared, signal)
  if (!res.ok)
    throw new ToolError(
      `Codex ${route} HTTP ${res.status}. Check channel permissions and image API support.`,
    )
  const values = results((await readLimited(res, 128 * 1024 * 1024)).toString())
  const files = []
  for (const value of values.slice(0, 8)) {
    let bytes
    if (/^https?:\/\//i.test(value)) {
      const url = new URL(value)
      if (url.origin !== channel.origin)
        throw new ToolError(
          'Cross-origin image URL refused. Use a channel returning Base64 or same-origin images.',
        )
      const download = await fetch(url, { signal, redirect: 'error' })
      if (!download.ok) throw new ToolError(`Image download HTTP ${download.status}`)
      bytes = await readLimited(download, maxImageBytes)
    } else bytes = decodeImage(value)
    signal.throwIfAborted()
    files.push({ path: saveImage(root, bytes) })
  }
  return { route, files }
}

function send(id, result) {
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n')
}

async function handle({ id, method, params }) {
  if (method === 'notifications/cancelled') active.get(params?.requestId)?.abort()
  if (id == null) return
  if (method === 'initialize')
    return send(id, {
      protocolVersion: params.protocolVersion,
      capabilities: { tools: {} },
      serverInfo: { name: 'spark_codex_image', version: '1.0.0' },
    })
  if (method === 'ping') return send(id, {})
  if (method === 'tools/list') return send(id, { tools: [tool] })
  if (method !== 'tools/call' || params?.name !== tool.name) {
    process.stdout.write(
      JSON.stringify({
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: 'Unknown method or tool' },
      }) + '\n',
    )
    return
  }
  const controller = new AbortController()
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(600000)])
  active.set(id, controller)
  const start = Date.now()
  try {
    const output = await generate(params.arguments, signal)
    const result = { ...output, elapsedMs: Date.now() - start }
    send(id, {
      content: [{ type: 'text', text: JSON.stringify(result) }],
      structuredContent: result,
    })
  } catch (err) {
    // Never echo a gateway response, request, URL, environment or filesystem error.
    const message = signal.aborted
      ? 'Image generation cancelled or timed out'
      : err instanceof ToolError
        ? err.message
        : 'Channel request, image validation or file save failed'
    send(id, {
      isError: true,
      content: [{ type: 'text', text: `${message} Do not retry automatically.` }],
    })
  } finally {
    active.delete(id)
  }
}

const input = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
input.on('line', (line) => {
  try {
    const frame = JSON.parse(line)
    if (frame && typeof frame === 'object') void handle(frame)
  } catch {
    /* ignore malformed transport frames */
  }
})
input.on('close', () => {
  for (const controller of active.values()) controller.abort()
})
