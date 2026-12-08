import { describe, expect, it } from 'vitest'

import { IpcSchemaRegistry } from './schemas/index.js'
import { VIDEO_PROCESS_OPERATIONS } from './video-process-operations.js'

const baseRequest = { input: '/tmp/clip.mp4', params: {}, requestId: 'req-1' }

function operationEnum(): readonly string[] {
  const schema = IpcSchemaRegistry['video:process'] as unknown as {
    shape: { operation: { options: readonly string[] } }
  }
  return schema.shape.operation.options
}

describe('video:process schema', () => {
  it('mirrors the exposed operation list exactly', () => {
    expect([...operationEnum()]).toEqual([...VIDEO_PROCESS_OPERATIONS])
  })

  it('accepts every exposed operation at the IPC boundary', () => {
    const schema = IpcSchemaRegistry['video:process']
    for (const operation of VIDEO_PROCESS_OPERATIONS) {
      const parsed = schema.safeParse({ ...baseRequest, operation })
      expect(parsed.success, `${operation} should pass IPC validation`).toBe(true)
    }
  })

  it('accepts imageToVideo (regression: the workbench image-clip export was rejected by IPC)', () => {
    const schema = IpcSchemaRegistry['video:process']
    const parsed = schema.safeParse({
      ...baseRequest,
      operation: 'imageToVideo',
      params: { durationSec: 3, fps: 30, width: 1280, height: 720 },
    })
    expect(parsed.success).toBe(true)
  })

  it('rejects unknown operations', () => {
    const schema = IpcSchemaRegistry['video:process']
    expect(schema.safeParse({ ...baseRequest, operation: 'notAnOperation' }).success).toBe(false)
  })
})
