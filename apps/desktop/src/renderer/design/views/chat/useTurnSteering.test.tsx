// @vitest-environment jsdom
import React, { act, useState, useRef, useEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { SessionId } from '@spark/protocol'
import { EMPTY_COMPOSER_DRAFT } from './ChatComposerTypes'
import {
  createComposerDraftWriter,
  readComposerDrafts,
  writeComposerDraftBucket,
  type ComposerDraftWriter,
} from './composer-drafts'
import { useTurnSteering } from './useTurnSteering'

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('../../components/Toast', () => ({ useToast: () => ({ toast }) }))
vi.mock('../../i18n', () => ({ translate: (key: string) => key }))

let root: Root
let action: ReturnType<typeof useTurnSteering>
let edit: (text: string) => void
let displayed: string
const invoke = vi.fn()

function Harness({ id }: { id: string }) {
  const [drafts, setDrafts] = useState(readComposerDrafts)
  const writer = useRef<ComposerDraftWriter | null>(null)
  useEffect(() => {
    const active = createComposerDraftWriter({})
    writer.current = active
    return () => active.dispose()
  }, [])
  const text = drafts[id]?.value ?? ''
  const steering = useTurnSteering(id, id as SessionId, text, setDrafts, writer)
  useEffect(() => {
    displayed = text
    action = steering
    edit = (value) => {
      const draft = { ...EMPTY_COMPOSER_DRAFT, value }
      writer.current?.writeBucket(id, draft)
      setDrafts((current) => ({ ...current, [id]: draft }))
    }
  })
  return null
}

function startSteer() {
  let resolve!: (value: unknown) => void
  invoke.mockReturnValueOnce(
    new Promise((done) => {
      resolve = done
    }),
  )
  let sent!: Promise<void>
  act(() => {
    sent = action.send()
  })
  return async (accepted = true) => {
    await act(async () => {
      resolve({ accepted })
      await sent
    })
  }
}

async function show(id: string) {
  await act(async () => root.render(<Harness id={id} />))
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('spark', { invoke })
  root = createRoot(document.createElement('div'))
  localStorage.clear()
  for (const id of ['a', 'b'])
    writeComposerDraftBucket(id, { ...EMPTY_COMPOSER_DRAFT, value: 'extra' })
  invoke.mockReset().mockResolvedValue({ turnId: 'one' })
})

afterEach(() => {
  act(() => root.unmount())
  localStorage.clear()
  vi.unstubAllGlobals()
})

it('hides unsupported and ignores late capability replies from another session', async () => {
  let resolve!: (value: unknown) => void
  invoke
    .mockReturnValueOnce(
      new Promise((done) => {
        resolve = done
      }),
    )
    .mockResolvedValueOnce({ turnId: null })
  await show('a')
  await show('b')
  await act(async () => resolve({ turnId: 'one' }))
  expect(action.available).toBe(false)
  expect(action.shouldSteer()).toBe(false)
  expect(action.shouldSteer(true)).toBe(false)
  await action.send()
  expect(invoke).toHaveBeenCalledTimes(2)
})

it('steers by default and inverts the configured behavior only for the modified send', async () => {
  await show('a')
  expect(action.shouldSteer()).toBe(true)
  expect(action.shouldSteer(true)).toBe(false)
  expect(action.shouldSteer()).toBe(true)
  act(() => {
    localStorage.setItem('spark-settings-general', JSON.stringify({ followUpBehavior: 'queue' }))
    window.dispatchEvent(new CustomEvent('spark-settings-updated'))
  })
  expect(action.shouldSteer()).toBe(false)
  expect(action.shouldSteer(true)).toBe(true)
  expect(action.shouldSteer()).toBe(false)
})

it('never steers a slash command or empty draft', async () => {
  await show('a')
  for (const text of ['  /copy', '   ']) {
    act(() => edit(text))
    expect(action.shouldSteer()).toBe(false)
    expect(action.shouldSteer(true)).toBe(false)
    await action.send()
  }
  expect(invoke).not.toHaveBeenCalledWith('session:steer', expect.anything())
})

it('locks out duplicate clicks and normal submission, clears only the original draft', async () => {
  await show('a')
  expect(action.available).toBe(true)
  const finish = startSteer()
  await action.send()
  expect(action.gate.tryEnter()).toBe(false)
  expect(invoke).toHaveBeenCalledTimes(2)
  expect(invoke).toHaveBeenLastCalledWith('session:steer', {
    sessionId: 'a',
    turnId: 'one',
    text: 'extra',
  })
  await show('b')
  expect(action.pending).toBe(false)
  expect(action.gate.tryEnter()).toBe(true)
  action.gate.leave()
  await show('a')
  expect(action.pending).toBe(true)
  expect(action.gate.tryEnter()).toBe(false)
  await show('b')
  await finish()
  expect(displayed).toBe('extra')
  expect(action.pending).toBe(false)
  await show('a')
  expect(displayed).toBe('')
  expect(action.gate.tryEnter()).toBe(true)
  action.gate.leave()
})

it('keeps B locked when A completes while both sessions have pending requests', async () => {
  await show('a')
  const finishA = startSteer()
  await show('b')
  const finishB = startSteer()
  await finishA()
  expect(action.pending).toBe(true)
  expect(action.gate.tryEnter()).toBe(false)
  expect(displayed).toBe('extra')
  await finishB()
  expect(displayed).toBe('')
  expect(action.pending).toBe(false)
})

it('clears a matching persisted draft when success arrives between unmount and remount', async () => {
  await show('a')
  act(() => edit('updated'))
  const finish = startSteer()
  act(() => root.render(null))
  expect(readComposerDrafts().a?.value).toBe('updated')
  await finish()
  expect(readComposerDrafts().a).toBeUndefined()
  expect(readComposerDrafts().b?.value).toBe('extra')
  await show('a')
  expect(displayed).toBe('')
})

it('keeps the lock on remount and clears the remounted copy after success', async () => {
  await show('a')
  const finish = startSteer()
  act(() => root.render(null))
  await show('a')
  expect(action.pending).toBe(true)
  expect(action.gate.tryEnter()).toBe(false)
  await finish()
  expect(displayed).toBe('')
  expect(action.pending).toBe(false)
})

it('preserves newer persisted text and rejected submissions after unmount', async () => {
  await show('a')
  const finish = startSteer()
  act(() => root.render(null))
  writeComposerDraftBucket('a', { ...EMPTY_COMPOSER_DRAFT, value: 'newer' })
  await finish()
  await show('a')
  expect(displayed).toBe('newer')
  const reject = startSteer()
  act(() => root.render(null))
  await reject(false)
  await show('a')
  expect(displayed).toBe('newer')
})

it('retains text on failure, allows retry and protects edits made during delivery', async () => {
  await show('a')
  invoke.mockRejectedValueOnce(new Error('failed'))
  await act(async () => action.send())
  expect(displayed).toBe('extra')
  expect(toast.error).toHaveBeenCalled()
  invoke.mockResolvedValueOnce({ accepted: true })
  await act(async () => {
    const sent = action.send()
    edit('new draft')
    await sent
  })
  expect(displayed).toBe('new draft')
  expect(invoke).toHaveBeenCalledTimes(3)
})
