import { isSteerCapable } from '../../sdk/engine-executor.js'
import type { TurnRegistry } from './turn-registry.js'

export class TurnSteering {
  private readonly pending = new Set<string>()

  constructor(private readonly registry: TurnRegistry) {}

  private target(sessionId: string) {
    const executor = this.registry.executorFor(sessionId)
    const turnId = this.registry.runningTurnId(sessionId)
    if (
      !turnId ||
      !executor ||
      !isSteerCapable(executor) ||
      executor.steerableTurnId !== turnId ||
      this.registry.isTurnCancelled(turnId)
    ) {
      return null
    }
    return { turnId, executor }
  }

  current(sessionId: string) {
    return { turnId: this.target(sessionId)?.turnId ?? null }
  }

  async send({ sessionId, turnId, text }: { sessionId: string; turnId: string; text: string }) {
    const target = this.target(sessionId)
    if (!text.trim() || target?.turnId !== turnId || this.pending.has(turnId)) {
      return { accepted: false }
    }
    this.pending.add(turnId)
    try {
      await target.executor.steer(text.trim())
      return { accepted: true }
    } finally {
      this.pending.delete(turnId)
    }
  }
}
