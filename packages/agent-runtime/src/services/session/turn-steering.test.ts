import { expect, it, vi } from 'vitest'
import { TurnRegistry } from './turn-registry.js'
import { TurnSteering } from './turn-steering.js'

const request = { sessionId: 'a', turnId: 'one', text: ' extra ' }

it('rejects unsupported, starting, switched, stale and cancelled targets', async () => {
  const registry = new TurnRegistry()
  const steering = new TurnSteering(registry)
  registry.registerExecutor('a', 'one', { cancel: vi.fn() })
  expect(steering.current('a').turnId).toBeNull()
  expect(await steering.send(request)).toEqual({ accepted: false })
  const executor = { cancel: vi.fn(), steer: vi.fn(), steerableTurnId: null as string | null }
  registry.registerExecutor('a', 'one', executor)
  expect(steering.current('a').turnId).toBeNull()
  executor.steerableTurnId = 'one'
  expect(steering.current('a').turnId).toBe('one')
  await steering.send({ ...request, sessionId: 'b' })
  await steering.send({ ...request, text: ' ' })
  registry.markTurnCancelled('one')
  await steering.send(request)
  executor.steerableTurnId = 'two'
  registry.registerExecutor('a', 'two', executor)
  await steering.send(request)
  expect(executor.steer).not.toHaveBeenCalled()
})

it('locks during delivery and allows retry after rejection', async () => {
  const registry = new TurnRegistry()
  const steering = new TurnSteering(registry)
  const executor = {
    cancel: vi.fn(),
    steer: vi.fn().mockRejectedValueOnce(new Error('failed')),
    steerableTurnId: 'one',
  }
  registry.registerExecutor('a', 'one', executor)
  const failed = steering.send(request)
  expect(await steering.send(request)).toEqual({ accepted: false })
  await expect(failed).rejects.toThrow('failed')
  expect(await steering.send(request)).toEqual({ accepted: true })
  expect(executor.steer).toHaveBeenCalledTimes(2)
  expect(executor.steer).toHaveBeenCalledWith('extra')
})
