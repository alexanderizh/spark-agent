import { describe, expect, it } from 'vitest'

import type { AgentEvent } from '../../src/events/schema.js'
import { createHerdrReporter, type HerdrReporterContext } from '../../src/cli/herdr-reporter.js'

const HERDR_ENV = {
  HERDR_ENV: '1',
  HERDR_PANE_ID: 'w1:p1',
  HERDR_BIN_PATH: 'herdr',
  HERDR_SOCKET_PATH: 'socket',
} as const

function context(overrides: Partial<HerdrReporterContext> = {}): HerdrReporterContext {
  return {
    sessionId: 'session-1',
    model: 'gpt-test',
    permissionMode: 'manual',
    reasoningEffort: 'high',
    ...overrides,
  }
}

function event(type: string, overrides: Record<string, unknown> = {}): AgentEvent {
  return {
    schemaVersion: 1,
    sessionId: 'session-1',
    seq: 1,
    ts: 1,
    type,
    ...overrides,
  } as unknown as AgentEvent
}

function setup(env: NodeJS.ProcessEnv = HERDR_ENV) {
  const calls: string[][] = []
  const reporter = createHerdrReporter({
    env,
    now: () => 1_000,
    run: (args) => calls.push([...args]),
  })
  return { calls, reporter }
}

describe('createHerdrReporter', () => {
  it('does nothing unless the complete HERDR pane environment is present', () => {
    const { calls, reporter } = setup({ HERDR_ENV: '1' })

    reporter.updateContext(context())
    reporter.handleEvent(event('turn.started'))
    reporter.release()

    expect(calls).toEqual([])
  })

  it('reports idle with a resumable argv when a session becomes active', () => {
    const { calls, reporter } = setup()

    reporter.updateContext(context())

    expect(calls).toEqual([
      [
        'pane',
        'report-agent',
        'w1:p1',
        '--source',
        'spark-engine',
        '--agent',
        'spark',
        '--state',
        'idle',
        '--seq',
        '1000',
        '--agent-session-id',
        'session-1',
        '--',
        'spark',
        '--resume',
        'session-1',
        '--model',
        'gpt-test',
        '--permission-mode',
        'manual',
        '--effort',
        'high',
      ],
    ])
  })

  it('maps turn and permission events to working, blocked, working, then idle', () => {
    const { calls, reporter } = setup()
    reporter.updateContext(context())

    reporter.handleEvent(event('turn.queued'))
    reporter.handleEvent(
      event('permission.requested', { risk: { tool: 'bash', argsPreview: 'ls' } }),
    )
    reporter.handleEvent(event('permission.decided'))
    reporter.handleEvent(event('turn.completed'))

    expect(calls.map((args) => args[args.indexOf('--state') + 1])).toEqual([
      'idle',
      'working',
      'blocked',
      'working',
      'idle',
    ])
  })

  it('maps failed and cancelled turns to idle, not blocked', () => {
    const { calls, reporter } = setup()
    reporter.updateContext(context())

    reporter.handleEvent(event('turn.started'))
    reporter.handleEvent(event('turn.failed'))
    reporter.handleEvent(event('turn.started'))
    reporter.handleEvent(event('turn.cancelled'))

    expect(calls.map((args) => args[args.indexOf('--state') + 1])).toEqual([
      'idle',
      'working',
      'idle',
      'working',
      'idle',
    ])
  })

  it('resets state on session switch and ignores stale events from the previous session', () => {
    const { calls, reporter } = setup()
    reporter.updateContext(context())
    reporter.handleEvent(event('turn.started'))

    reporter.updateContext(context({ sessionId: 'session-2', model: 'claude-test' }))
    reporter.handleEvent(event('permission.requested', { sessionId: 'session-1' }))

    expect(calls.map((args) => args[args.indexOf('--state') + 1])).toEqual([
      'idle',
      'working',
      'idle',
    ])
    expect(calls[2]).toContain('session-2')
    expect(calls[2]).toContain('claude-test')
  })

  it('refreshes the resume argv when model, permission mode, or effort changes', () => {
    const { calls, reporter } = setup()
    reporter.updateContext(context())

    reporter.updateContext(
      context({ model: 'claude-test', permissionMode: 'auto', reasoningEffort: 'max' }),
    )

    expect(calls).toHaveLength(2)
    expect(calls[1]).toEqual(
      expect.arrayContaining([
        '--model',
        'claude-test',
        '--permission-mode',
        'auto',
        '--effort',
        'max',
      ]),
    )
  })

  it('coalesces duplicate state reports but keeps sequence numbers monotonic', () => {
    const { calls, reporter } = setup()
    reporter.updateContext(context())

    reporter.handleEvent(event('turn.started'))
    reporter.handleEvent(event('turn.started'))
    reporter.updateContext(context())

    expect(calls).toHaveLength(2)
    expect(calls.map((args) => Number(args[args.indexOf('--seq') + 1]))).toEqual([1000, 1001])
  })

  it('rejects unsafe resume argv without throwing or reporting', () => {
    const { calls, reporter } = setup()

    expect(() => {
      reporter.updateContext(context({ sessionId: "bad'id" }))
    }).not.toThrow()
    expect(() => {
      reporter.updateContext(context({ sessionId: 'bad\nid' }))
    }).not.toThrow()
    expect(() => {
      reporter.updateContext(context({ model: 'x'.repeat(9_000) }))
    }).not.toThrow()

    expect(calls).toEqual([])
  })

  it('sanitizes the blocked message and strips control characters', () => {
    const { calls, reporter } = setup()
    reporter.updateContext(context())

    reporter.handleEvent(
      event('permission.requested', {
        risk: { tool: 'bash', argsPreview: 'echo\nsecret' },
      }),
    )

    const args = calls[1] ?? []
    const message = args[args.indexOf('--message') + 1]
    expect(message).toContain('bash')
    expect(message).not.toContain('\n')
  })

  it('isolates transport failures and releases only once', () => {
    const calls: string[][] = []
    const reporter = createHerdrReporter({
      env: HERDR_ENV,
      now: () => 1_000,
      run: (args) => {
        calls.push([...args])
        throw new Error('HERDR unavailable')
      },
    })

    expect(() => {
      reporter.updateContext(context())
    }).not.toThrow()
    expect(() => {
      reporter.handleEvent(event('turn.started'))
    }).not.toThrow()
    expect(() => {
      reporter.release()
    }).not.toThrow()
    expect(() => {
      reporter.release()
    }).not.toThrow()
    expect(() => {
      reporter.handleEvent(event('turn.completed'))
    }).not.toThrow()

    expect(calls).toHaveLength(3)
    expect(calls[2]?.slice(0, 3)).toEqual(['pane', 'release-agent', 'w1:p1'])
  })
})
