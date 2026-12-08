import { describe, expect, it } from 'vitest'

import type { CanvasNode } from './canvas.types'
import { buildFilmAssetUsageMap } from './canvasFilmAssetUsage'

const at = '2026-12-07T00:00:00.000Z'

function node(id: string, assetId: string | undefined, hidden = false): CanvasNode {
  return {
    id,
    projectId: 'project-1',
    boardId: 'board-1',
    userId: 0,
    type: 'image',
    title: id,
    x: 0,
    y: 0,
    width: 320,
    height: 200,
    rotation: 0,
    zIndex: 1,
    locked: false,
    hidden,
    data: {},
    ...(assetId ? { assetId } : {}),
    createdAt: at,
    updatedAt: at,
  } as CanvasNode
}

describe('buildFilmAssetUsageMap', () => {
  it('counts node references but skips soft-deleted (hidden) nodes', () => {
    const map = buildFilmAssetUsageMap(
      [
        node('n1', 'asset-a'),
        node('n2', 'asset-a'),
        node('n3', 'asset-a', true),
        node('n4', undefined),
      ],
      undefined,
    )
    // 与资产管理面板的 countAssetReferences 口径一致：hidden 节点不计入。
    expect(map.get('asset-a')).toBe(2)
    expect(map.has('asset-b')).toBe(false)
  })

  it('adds shot segment references for characters, scene and props on top of node references', () => {
    const map = buildFilmAssetUsageMap([node('n1', 'asset-character')], {
      film: {
        shotGroups: [
          {
            id: 'group-1',
            segments: [
              {
                id: 'seg-1',
                characterAssetIds: ['asset-character', 'asset-extra'],
                sceneAssetId: 'asset-scene',
                propAssetIds: ['asset-prop', 'asset-prop'],
              },
              { id: 'seg-2', characterAssetIds: 'not-an-array', sceneAssetId: 42 },
            ],
          },
          { id: 'group-2', segments: 'not-an-array' },
          null,
        ],
      },
    })
    expect(map.get('asset-character')).toBe(2)
    expect(map.get('asset-extra')).toBe(1)
    expect(map.get('asset-scene')).toBe(1)
    expect(map.get('asset-prop')).toBe(2)
  })

  it('tolerates missing or malformed film metadata', () => {
    expect(buildFilmAssetUsageMap([], null).size).toBe(0)
    expect(buildFilmAssetUsageMap([], { film: 'text' }).size).toBe(0)
    expect(buildFilmAssetUsageMap([], { film: { shotGroups: 'x' } }).size).toBe(0)
  })
})
