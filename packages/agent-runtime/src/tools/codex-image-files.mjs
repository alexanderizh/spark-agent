// Shared by the standalone channel tool and the native Codex event adapter.
import { randomUUID } from 'node:crypto'
import { mkdirSync, realpathSync, statSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

export const maxImageBytes = 32 * 1024 * 1024

function inside(root, file) {
  const rel = path.relative(root, file)
  return rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel)
}

export function imageType(bytes) {
  if (bytes.length > maxImageBytes) throw new Error('image_too_large')
  if (
    bytes.length >= 45 &&
    bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' &&
    bytes.toString('ascii', 12, 16) === 'IHDR' &&
    bytes.includes(Buffer.from('IEND'))
  )
    return 'png'
  if (
    bytes.length > 10 &&
    bytes.readUInt16BE(0) === 0xffd8 &&
    bytes.readUInt16BE(bytes.length - 2) === 0xffd9
  )
    return 'jpeg'
  if (
    bytes.length >= 20 &&
    bytes.toString('ascii', 0, 4) === 'RIFF' &&
    bytes.toString('ascii', 8, 12) === 'WEBP' &&
    bytes.readUInt32LE(4) + 8 === bytes.length
  )
    return 'webp'
  throw new Error('invalid_image')
}

export function decodeImage(data) {
  const raw = data.replace(/^data:image\/(?:png|jpe?g|webp);base64,/i, '')
  if (raw.length > Math.ceil(maxImageBytes / 3) * 4 || /[^a-zA-Z0-9+/=]/.test(raw))
    throw new Error('invalid_image')
  return Buffer.from(raw, 'base64')
}

export function readImage(root, file, attachments = []) {
  const resolved = realpathSync(path.resolve(root, file))
  if (
    !inside(realpathSync(root), resolved) &&
    !attachments.some((p) => realpathSync(p) === resolved)
  )
    throw new Error('outside_workspace')
  const stat = statSync(resolved)
  if (!stat.isFile() || stat.size > maxImageBytes) throw new Error('invalid_image')
  const bytes = readFileSync(resolved)
  return { bytes, type: imageType(bytes) }
}

export function saveImage(workspace, bytes) {
  const type = imageType(bytes)
  const root = realpathSync(workspace)
  let dir = root
  for (const part of ['.spark-artifacts', 'media']) {
    const next = path.join(dir, part)
    mkdirSync(next, { recursive: true })
    dir = realpathSync(next)
    if (!inside(root, dir)) throw new Error('outside_workspace')
  }
  const file = path.join(dir, `codex-${randomUUID()}.${type}`)
  writeFileSync(file, bytes, { flag: 'wx', mode: 0o600 })
  return file
}
