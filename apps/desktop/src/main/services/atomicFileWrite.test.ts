import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { writeFileAtomic } from './atomicFileWrite'

const roots: string[] = []

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'spark-atomic-write-'))
  roots.push(root)
  return root
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('writeFileAtomic', () => {
  it('creates missing parent directories and writes the full content', async () => {
    const root = tempRoot()
    const target = join(root, 'project', 'snapshots', 'latest.json')

    await writeFileAtomic(target, '{"hello":"世界"}')

    expect(readFileSync(target, 'utf-8')).toBe('{"hello":"世界"}')
    expect(readdirSync(dirname(target))).toEqual(['latest.json'])
  })

  it('replaces an existing file in one step and leaves no temp files behind', async () => {
    const root = tempRoot()
    const target = join(root, 'project.json')
    writeFileSync(target, 'old')

    await writeFileAtomic(target, 'new-content')

    expect(readFileSync(target, 'utf-8')).toBe('new-content')
    expect(readdirSync(root)).toEqual(['project.json'])
  })

  it('writes binary buffers without re-encoding', async () => {
    const root = tempRoot()
    const target = join(root, 'blob.bin')
    const payload = Buffer.from([0x00, 0xff, 0x10, 0x7f])

    await writeFileAtomic(target, payload)

    expect(readFileSync(target).equals(payload)).toBe(true)
  })

  it('cleans the temp file and surfaces the error when the target cannot be replaced', async () => {
    const root = tempRoot()
    // 目标是一个非空目录：rename 无法用文件覆盖它，模拟落盘失败。
    const target = join(root, 'occupied')
    const nested = join(target, 'keep.txt')
    mkdirSync(target)
    writeFileSync(nested, 'x')

    await expect(writeFileAtomic(target, 'data')).rejects.toThrow()

    expect(statSync(nested).isFile()).toBe(true)
    expect(existsSync(join(root, 'occupied'))).toBe(true)
    expect(readdirSync(root)).toEqual(['occupied'])
    expect(readdirSync(target)).toEqual(['keep.txt'])
  })
})
