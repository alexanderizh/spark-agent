import { describe, expect, it, vi } from 'vitest'

import {
  checkPublicHttpUrl,
  detectImageMimeType,
  downloadCanvasRemoteImage,
  resolveImageMimeType,
} from '../canvasRemoteImageImport.js'

const PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
])
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46])

type FakeBody = Buffer | string | ReadableStream<Uint8Array> | null

function jsonResponse(body: FakeBody, init: ResponseInit = {}): Response {
  return new Response(body, init)
}

function chunkedStream(chunkCount: number, chunkSize: number): ReadableStream<Uint8Array> {
  let sent = 0
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent >= chunkCount) {
        controller.close()
        return
      }
      sent += 1
      controller.enqueue(new Uint8Array(chunkSize).fill(1))
    },
  })
}

describe('checkPublicHttpUrl', () => {
  it.each([
    'ftp://example.com/a.png',
    'file:///etc/passwd',
    'data:image/png;base64,AAAA',
    'not a url',
  ])('rejects the non-http(s) input %s', (value) => {
    expect(checkPublicHttpUrl(value).ok).toBe(false)
  })

  it.each([
    'http://localhost/x',
    'http://localhost:8080/x',
    'http://api.localhost/x',
    'http://127.0.0.1/x',
    'http://10.0.0.5/x',
    'http://192.168.1.1/x',
    'http://172.16.0.1/x',
    'http://172.31.255.1/x',
    'http://169.254.169.254/latest/meta-data',
    'http://[::1]/x',
    'http://[fe80::1]/x',
    'http://[fc00::1]/x',
    'http://[::ffff:127.0.0.1]/x',
    'http://2130706433/x',
    'http://100.64.0.1/x',
    'http://user:pw@example.com/x',
  ])('rejects the local / private target %s', (value) => {
    expect(checkPublicHttpUrl(value).ok).toBe(false)
  })

  it.each([
    'https://example.com/a.png',
    'http://example.com:8080/a.png',
    'https://8.8.8.8/a.png',
    'https://172.32.0.1/a.png',
    'https://[2606:4700::6810:84e5]/a.png',
  ])('allows the public target %s', (value) => {
    expect(checkPublicHttpUrl(value).ok).toBe(true)
  })
})

describe('image type detection', () => {
  it('recognises common raster formats from the file header', () => {
    expect(detectImageMimeType(PNG)).toBe('image/png')
    expect(detectImageMimeType(JPEG)).toBe('image/jpeg')
    expect(detectImageMimeType(Buffer.from('GIF89a'))).toBe('image/gif')
    expect(
      detectImageMimeType(
        Buffer.concat([Buffer.from('RIFF'), Buffer.from([0, 0, 0, 0]), Buffer.from('WEBP')]),
      ),
    ).toBe('image/webp')
    expect(detectImageMimeType(Buffer.from('BM'))).toBe('image/bmp')
    expect(
      detectImageMimeType(Buffer.concat([Buffer.from([0, 0, 0, 0x1c]), Buffer.from('ftypavif')])),
    ).toBe('image/avif')
    expect(detectImageMimeType(Buffer.from('<html>'))).toBeNull()
  })

  it('trusts the declared type only for SVG and only when the content looks like SVG', () => {
    expect(
      resolveImageMimeType(
        Buffer.from('<?xml version="1.0"?><svg xmlns="a"/>'),
        'image/svg+xml; charset=utf-8',
      ),
    ).toBe('image/svg+xml')
    expect(
      resolveImageMimeType(Buffer.from('<html><body>nope</body></html>'), 'image/png'),
    ).toBeNull()
    expect(resolveImageMimeType(Buffer.from('<svg/>'), null)).toBeNull()
  })

  it('prefers the sniffed type over a wrong declared type', () => {
    expect(resolveImageMimeType(PNG, 'image/jpeg')).toBe('image/png')
  })
})

describe('downloadCanvasRemoteImage', () => {
  it('downloads an image and reports the sniffed type', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse(PNG, { headers: { 'content-type': 'image/jpeg' } }),
    )

    const result = await downloadCanvasRemoteImage({ url: 'https://example.com/a.png', fetchImpl })

    expect(result.mimeType).toBe('image/png')
    expect(result.buffer.equals(PNG)).toBe(true)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('follows redirects and validates every hop', async () => {
    const fetchImpl = vi
      .fn()
      .mockImplementationOnce(async () =>
        jsonResponse(null, { status: 302, headers: { location: 'https://cdn.example.com/a.png' } }),
      )
      .mockImplementationOnce(async () =>
        jsonResponse(PNG, { headers: { 'content-type': 'image/png' } }),
      )

    const result = await downloadCanvasRemoteImage({ url: 'https://example.com/a.png', fetchImpl })

    expect(result.mimeType).toBe('image/png')
    expect(String(fetchImpl.mock.calls[1]?.[0])).toBe('https://cdn.example.com/a.png')
  })

  it('refuses a redirect that leads to a private address', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse(null, { status: 302, headers: { location: 'http://127.0.0.1:8080/secret' } }),
    )

    await expect(
      downloadCanvasRemoteImage({ url: 'https://example.com/a.png', fetchImpl }),
    ).rejects.toThrow('内网')
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('rejects a non-image body even when the content-type claims an image', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse('<html><body>hotlink protection</body></html>', {
        headers: { 'content-type': 'image/png' },
      }),
    )

    await expect(
      downloadCanvasRemoteImage({ url: 'https://example.com/a.png', fetchImpl }),
    ).rejects.toThrow('不是可识别的图片')
  })

  it('stops reading once the body exceeds the size limit', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse(chunkedStream(10, 100), { headers: { 'content-type': 'image/png' } }),
    )

    await expect(
      downloadCanvasRemoteImage({ url: 'https://example.com/a.png', fetchImpl, maxBytes: 250 }),
    ).rejects.toThrow('大小上限')
  })

  it('reports HTTP failures and timeouts', async () => {
    await expect(
      downloadCanvasRemoteImage({
        url: 'https://example.com/a.png',
        fetchImpl: vi.fn(async () => jsonResponse(null, { status: 404 })),
      }),
    ).rejects.toThrow('HTTP 404')

    const hanging = vi.fn(
      (_input: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(new DOMException('aborted', 'AbortError')),
          )
        }),
    ) as unknown as typeof fetch
    await expect(
      downloadCanvasRemoteImage({
        url: 'https://example.com/a.png',
        fetchImpl: hanging,
        timeoutMs: 20,
      }),
    ).rejects.toThrow()
  })
})
