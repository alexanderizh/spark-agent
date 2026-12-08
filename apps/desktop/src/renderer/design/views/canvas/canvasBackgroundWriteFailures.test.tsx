// @vitest-environment jsdom

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { CanvasBackgroundWriteFailure } from './canvasBackgroundWriteFailures'
import {
  describeCanvasBackgroundWriteError,
  markCanvasBackgroundWriteRetrying,
  recordCanvasBackgroundWriteFailure,
  resolveCanvasBackgroundWriteFailure,
} from './canvasBackgroundWriteFailures'
import { CanvasTaskWriteBackAlert } from './CanvasTaskWriteBackAlert'

vi.mock('../../i18n', () => ({
  translate: (key: string, params?: Record<string, unknown>) =>
    params ? `${key}:${JSON.stringify(params)}` : key,
}))

const failure = (clientTaskId: string, error = 'boom'): CanvasBackgroundWriteFailure => ({
  clientTaskId,
  kind: 'media',
  error,
  status: 'failed',
  recordedAt: 1,
})

describe('background write failure state', () => {
  it('keeps one record per task and refreshes it when it fails again', () => {
    const once = recordCanvasBackgroundWriteFailure([], failure('t1', 'first'))
    const twice = recordCanvasBackgroundWriteFailure(
      [...once, failure('t2')],
      { ...failure('t1', 'second'), status: 'retrying' },
    )

    expect(twice.map((item) => [item.clientTaskId, item.error, item.status])).toEqual([
      ['t2', 'boom', 'failed'],
      ['t1', 'second', 'failed'],
    ])
  })

  it('marks retrying, resolves on success or ignore, and leaves other tasks untouched', () => {
    const state = [failure('t1'), failure('t2')]

    expect(markCanvasBackgroundWriteRetrying(state, 't1').map((item) => item.status)).toEqual([
      'retrying',
      'failed',
    ])
    expect(resolveCanvasBackgroundWriteFailure(state, 't1').map((item) => item.clientTaskId)).toEqual(
      ['t2'],
    )
    expect(resolveCanvasBackgroundWriteFailure(state, 'missing')).toEqual(state)
  })

  it('describes unknown errors readably', () => {
    expect(describeCanvasBackgroundWriteError(new Error('task not found'))).toBe('task not found')
    expect(describeCanvasBackgroundWriteError('plain')).toBe('plain')
  })
})

describe('CanvasTaskWriteBackAlert', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
  })

  const render = (failures: CanvasBackgroundWriteFailure[]) => {
    const onRetry = vi.fn()
    const onIgnore = vi.fn()
    act(() => {
      root.render(<CanvasTaskWriteBackAlert failures={failures} onRetry={onRetry} onIgnore={onIgnore} />)
    })
    return { onRetry, onIgnore, buttons: Array.from(container.querySelectorAll('button')) }
  }

  it('renders nothing when there is no failure', () => {
    expect(render([]).buttons).toHaveLength(0)
    expect(container.textContent).toBe('')
  })

  it('shows the count and lets the user retry or ignore every failure', () => {
    const { onRetry, onIgnore, buttons } = render([failure('t1'), failure('t2')])

    expect(container.textContent).toContain('canvasTaskQueue.writeBackFailedDesc:{"count":2}')
    act(() => buttons[0]?.click())
    act(() => buttons[1]?.click())
    expect(onRetry.mock.calls).toEqual([['t1'], ['t2']])
    expect(onIgnore.mock.calls).toEqual([['t1'], ['t2']])
  })

  it('appends the latest error when there is a single failure', () => {
    render([failure('t1', 'task not found')])
    expect(container.textContent).toContain('task not found')
  })

  it('disables ignoring and shows the retrying copy while a retry is in flight', () => {
    const { buttons } = render([{ ...failure('t1'), status: 'retrying' }])

    expect(container.textContent).toContain('canvasTaskQueue.writeBackRetryingDesc')
    expect(buttons[0]?.className).toContain('ant-btn-loading')
    expect(buttons[1]?.hasAttribute('disabled')).toBe(true)
  })
})
