import { spawn } from 'node:child_process'

import type { AgentEvent } from '../events/schema.js'
import type { ReasoningEffort } from '../llm/types.js'
import type { PermissionMode } from '../permission/types.js'

export type HerdrAgentState = 'idle' | 'working' | 'blocked'

export interface HerdrReporterContext {
  readonly sessionId: string
  readonly model?: string
  readonly permissionMode: PermissionMode
  readonly reasoningEffort: ReasoningEffort
}

export interface HerdrReporter {
  updateContext(context: HerdrReporterContext): void
  handleEvent(event: AgentEvent): void
  release(): void
}

export interface HerdrReporterOptions {
  readonly env?: NodeJS.ProcessEnv
  readonly now?: () => number
  readonly run?: (args: readonly string[]) => void
}

const SOURCE = 'spark-engine'
const AGENT = 'spark'
const MAX_RESUME_ARGS = 64
const MAX_RESUME_BYTES = 8_192
function hasControlCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

function isValidResumeArgv(args: readonly string[]): boolean {
  return (
    args[0] === 'spark' &&
    args.length <= MAX_RESUME_ARGS &&
    args.every((arg) => arg.length > 0 && !arg.includes("'") && !hasControlCharacters(arg)) &&
    Buffer.byteLength(args.join(' '), 'utf8') <= MAX_RESUME_BYTES
  )
}

function buildResumeArgv(context: HerdrReporterContext): string[] | undefined {
  if (context.sessionId.length === 0 || context.sessionId.trim() !== context.sessionId) {
    return undefined
  }
  const args = [
    'spark',
    '--resume',
    context.sessionId,
    ...(context.model === undefined || context.model === '' ? [] : ['--model', context.model]),
    '--permission-mode',
    context.permissionMode,
    '--effort',
    context.reasoningEffort,
  ]
  return isValidResumeArgv(args) ? args : undefined
}

function sanitizeMessage(message: string): string {
  let safe = ''
  for (const character of message) {
    const code = character.charCodeAt(0)
    safe += code <= 0x1f || code === 0x7f ? ' ' : character
  }
  return safe.replace(/\s+/gu, ' ').trim().slice(0, 240)
}

function runHerdr(binPath: string, args: readonly string[]): void {
  try {
    const child = spawn(binPath, [...args], {
      shell: false,
      stdio: 'ignore',
      windowsHide: true,
    })
    child.on('error', () => undefined)
    child.unref()
  } catch {
    // Reporting is best-effort and must never affect the agent.
  }
}

export function createHerdrReporter(options: HerdrReporterOptions = {}): HerdrReporter {
  const env = options.env ?? process.env
  const now = options.now ?? Date.now
  const paneId = env.HERDR_PANE_ID
  const binPath = env.HERDR_BIN_PATH
  const socketPath = env.HERDR_SOCKET_PATH
  const enabled =
    env.HERDR_ENV === '1' &&
    paneId !== undefined &&
    paneId.length > 0 &&
    binPath !== undefined &&
    binPath.length > 0 &&
    socketPath !== undefined &&
    socketPath.length > 0
  const run =
    options.run ??
    ((args: readonly string[]) => {
      runHerdr(binPath ?? '', args)
    })

  let context: HerdrReporterContext | undefined
  let resumeArgv: string[] | undefined
  let turnActive = false
  let pendingApproval = false
  let lastFingerprint: string | undefined
  let lastSeq = 0
  let released = false

  const nextSeq = (): number => {
    lastSeq = Math.max(now(), lastSeq + 1)
    return lastSeq
  }

  const currentState = (): HerdrAgentState =>
    pendingApproval ? 'blocked' : turnActive ? 'working' : 'idle'

  const report = (state: HerdrAgentState, message?: string): void => {
    if (!enabled || released || context === undefined || resumeArgv === undefined) return
    const safeMessage = message === undefined ? undefined : sanitizeMessage(message)
    const fingerprint = JSON.stringify([state, safeMessage, resumeArgv])
    if (fingerprint === lastFingerprint) return
    const args = [
      'pane',
      'report-agent',
      paneId ?? '',
      '--source',
      SOURCE,
      '--agent',
      AGENT,
      '--state',
      state,
      '--seq',
      String(nextSeq()),
      ...(safeMessage === undefined ? [] : ['--message', safeMessage]),
      '--agent-session-id',
      context.sessionId,
      '--',
      ...resumeArgv,
    ]
    try {
      run(args)
      lastFingerprint = fingerprint
    } catch {
      // A failed report is retried by the next state/context change.
    }
  }

  return {
    updateContext(next) {
      if (!enabled || released) return
      const nextResumeArgv = buildResumeArgv(next)
      if (nextResumeArgv === undefined) return
      const sessionChanged = context?.sessionId !== next.sessionId
      context = next
      resumeArgv = nextResumeArgv
      if (sessionChanged) {
        turnActive = false
        pendingApproval = false
        lastFingerprint = undefined
      }
      report(currentState())
    },

    handleEvent(event) {
      if (!enabled || released || event.sessionId !== context?.sessionId) {
        return
      }
      switch (event.type) {
        case 'turn.queued':
        case 'turn.started':
          turnActive = true
          pendingApproval = false
          report('working')
          break
        case 'permission.requested':
          pendingApproval = true
          report(
            'blocked',
            `等待审批：${event.risk.tool}${event.risk.argsPreview ? ` ${event.risk.argsPreview}` : ''}`,
          )
          break
        case 'permission.decided':
          pendingApproval = false
          report(currentState())
          break
        case 'turn.completed':
        case 'turn.failed':
        case 'turn.cancelled':
          turnActive = false
          pendingApproval = false
          report('idle')
          break
      }
    },

    release() {
      if (!enabled || released) return
      released = true
      try {
        run(['pane', 'release-agent', paneId ?? '', '--source', SOURCE, '--seq', String(nextSeq())])
      } catch {
        // HERDR also clears stale agent metadata when the pane returns to a shell.
      }
    },
  }
}
