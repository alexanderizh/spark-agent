// @vitest-environment jsdom

/**
 * 同节点提交锁：同一 (projectId, nodeId) 的提交按到达顺序逐个执行，互不串结果、不吞错误。
 */
import { beforeEach, describe, expect, it } from 'vitest'
import {
  __resetCanvasNodeRunLock,
  canvasNodeRunLockKey,
  withCanvasNodeRunLock,
} from './canvasNodeRunLock'

function deferred<T = void>(): {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (error: unknown) => void
} {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const order: string[] = []
const track = (label: string, wait?: Promise<void>) => async (): Promise<string> => {
  order.push(`start:${label}`)
  if (wait) await wait
  order.push(`end:${label}`)
  return label
}

describe('withCanvasNodeRunLock', () => {
  beforeEach(() => {
    __resetCanvasNodeRunLock()
    order.length = 0
  })

  it('keys the lock by project and node', () => {
    expect(canvasNodeRunLockKey('p1', 'n1')).not.toBe(canvasNodeRunLockKey('p1', 'n2'))
    expect(canvasNodeRunLockKey('p1', 'n1')).not.toBe(canvasNodeRunLockKey('p2', 'n1'))
    expect(canvasNodeRunLockKey('p1', 'n1')).toBe(canvasNodeRunLockKey('p1', 'n1'))
  })

  it('runs submissions for the same node one after another in arrival order', async () => {
    const gate = deferred()
    const first = withCanvasNodeRunLock('p', 'n', track('first', gate.promise))
    const second = withCanvasNodeRunLock('p', 'n', track('second'))
    const third = withCanvasNodeRunLock('p', 'n', track('third'))

    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(order).toEqual(['start:first'])

    gate.resolve()
    expect(await Promise.all([first, second, third])).toEqual(['first', 'second', 'third'])
    expect(order).toEqual([
      'start:first',
      'end:first',
      'start:second',
      'end:second',
      'start:third',
      'end:third',
    ])
  })

  it('lets different nodes run concurrently', async () => {
    const gate = deferred()
    const blocked = withCanvasNodeRunLock('p', 'a', track('a', gate.promise))
    const other = withCanvasNodeRunLock('p', 'b', track('b'))

    await other
    expect(order).toEqual(['start:a', 'start:b', 'end:b'])

    gate.resolve()
    await blocked
  })

  it('releases the next submission and keeps the error when a submission fails', async () => {
    const gate = deferred()
    const failure = new Error('submit failed')
    const failing = withCanvasNodeRunLock('p', 'n', async () => {
      await gate.promise
      throw failure
    })
    const after = withCanvasNodeRunLock('p', 'n', track('after'))

    gate.resolve()
    await expect(failing).rejects.toBe(failure)
    expect(await after).toBe('after')

    // 队列清空后再次提交不需要等待任何东西。
    const again = withCanvasNodeRunLock('p', 'n', track('again'))
    expect(await again).toBe('again')
  })
})
