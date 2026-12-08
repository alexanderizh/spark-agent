// @vitest-environment jsdom

/**
 * 影视资产 / 分镜的引用级联与拆分（2026-12 画布专项 P1-B7）。
 *
 * 历史：删除资产不清理引用；删除分镜片段 / 分组不处理已回链的画布节点；
 * 拆分镜头靠「新建片段 + 删除原片段」拼装，原片段 id 丢失、新片段被排到分组末尾。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  applyShotSegmentSplit,
  stripFilmAssetReferences,
  unlinkCanvasNodesFromShot,
  type CanvasFilmReferenceStore,
} from './canvasFilmReferenceCascade'
import { canvasApi, __resetCanvasHotCache, type CanvasDb } from './canvas.api'
import type { CanvasNode } from './canvas.types'
import type { ShotGroup } from './canvasFilmAssets'

const STORAGE_KEY = 'spark-canvas:v1'
const at = '2026-12-07T00:00:00.000Z'

function node(id: string, projectId: string, data: CanvasNode['data']): CanvasNode {
  return {
    id,
    projectId,
    boardId: `board-${projectId}`,
    userId: 0,
    type: 'text',
    title: id,
    parentNodeId: null,
    x: 0,
    y: 0,
    width: 200,
    height: 120,
    rotation: 0,
    zIndex: 1,
    locked: false,
    hidden: false,
    data,
    createdAt: at,
    updatedAt: at,
  }
}

describe('stripFilmAssetReferences', () => {
  it('removes deleted assets from shot segments and from other assets references', () => {
    const store: CanvasFilmReferenceStore = {
      projects: [
        {
          id: 'p1',
          userId: 0,
          title: 'P',
          status: 'active',
          settings: {},
          nodeCount: 0,
          assetCount: 0,
          taskCount: 0,
          createdAt: at,
          updatedAt: at,
          metadata: {
            film: {
              shotGroups: [
                {
                  id: 'g1',
                  name: 'g1',
                  segments: [
                    {
                      id: 's1',
                      index: 1,
                      title: 's1',
                      characterAssetIds: ['char-a', 'char-b'],
                      sceneAssetId: 'scene-x',
                      propAssetIds: ['prop-1'],
                    },
                    { id: 's2', index: 2, title: 's2', characterAssetIds: ['char-b'] },
                  ],
                },
              ],
            },
          },
        },
      ],
      assets: [
        {
          id: 'shot-asset',
          projectId: 'p1',
          userId: 0,
          type: 'image',
          source: 'manual',
          title: 'shot',
          url: '',
          createdAt: at,
          updatedAt: at,
          metadata: {
            references: [
              { assetId: 'char-a', referenceKind: 'concept' },
              { assetId: 'char-b', referenceKind: 'concept' },
            ],
            imageAssetId: 'scene-x',
          },
        },
        {
          id: 'other-project-asset',
          projectId: 'p2',
          userId: 0,
          type: 'image',
          source: 'manual',
          title: 'other',
          url: '',
          createdAt: at,
          updatedAt: at,
          metadata: { references: [{ assetId: 'char-a', referenceKind: 'concept' }] },
        },
      ] as unknown as CanvasDb['assets'],
      nodes: [],
    }

    expect(stripFilmAssetReferences(store, 'p1', new Set(['char-a', 'scene-x']))).toBe(true)

    const groups = (store.projects[0]?.metadata?.['film'] as { shotGroups: ShotGroup[] }).shotGroups
    expect(groups[0]?.segments[0]).toMatchObject({
      characterAssetIds: ['char-b'],
      propAssetIds: ['prop-1'],
    })
    expect(groups[0]?.segments[0]).not.toHaveProperty('sceneAssetId')
    // 未受影响的片段保持原对象引用。
    expect(groups[0]?.segments[1]).toBe(
      (store.projects[0]?.metadata?.['film'] as { shotGroups: ShotGroup[] }).shotGroups[0]
        ?.segments[1],
    )
    expect(store.assets[0]?.metadata).toEqual({
      references: [{ assetId: 'char-b', referenceKind: 'concept' }],
    })
    // 其他项目的资产不受影响。
    expect(store.assets[1]?.metadata).toEqual({
      references: [{ assetId: 'char-a', referenceKind: 'concept' }],
    })
  })

  it('is a no-op when nothing references the deleted assets', () => {
    const store = { projects: [], assets: [], nodes: [] }
    expect(stripFilmAssetReferences(store, 'p1', new Set(['missing']))).toBe(false)
    expect(stripFilmAssetReferences(store, 'p1', new Set())).toBe(false)
  })
})

describe('unlinkCanvasNodesFromShot', () => {
  const nodes = () => [
    node('k1', 'p1', { shotGroupId: 'g1', shotSegmentId: 's1' }),
    node('k2', 'p1', { shotGroupId: 'g1', shotSegmentId: 's2' }),
    node('k3', 'p2', { shotGroupId: 'g1', shotSegmentId: 's1' }),
  ]

  it('clears only the segment back-link when a segment is deleted', () => {
    const store = { nodes: nodes() }

    expect(unlinkCanvasNodesFromShot(store, 'p1', { segmentId: 's1' }, at)).toBe(1)
    expect(store.nodes[0]?.data).toEqual({ shotGroupId: 'g1' })
    expect(store.nodes[1]?.data).toEqual({ shotGroupId: 'g1', shotSegmentId: 's2' })
    // 其他项目的节点不动。
    expect(store.nodes[2]?.data).toEqual({ shotGroupId: 'g1', shotSegmentId: 's1' })
  })

  it('clears both links when the whole group is deleted and keeps the nodes', () => {
    const store = { nodes: nodes() }

    expect(unlinkCanvasNodesFromShot(store, 'p1', { groupId: 'g1' }, at)).toBe(2)
    expect(store.nodes[0]?.data).toEqual({})
    expect(store.nodes[1]?.data).toEqual({})
    expect(store.nodes).toHaveLength(3)
  })
})

describe('applyShotSegmentSplit', () => {
  const groups = (): ShotGroup[] => [
    {
      id: 'g1',
      name: 'g1',
      segments: [
        { id: 'a', index: 1, title: 'a' },
        {
          id: 'target',
          index: 2,
          title: 'target',
          description: '原始描述',
          characterAssetIds: ['char-1'],
          keyframeNodeIds: ['kf-node'],
        },
        { id: 'b', index: 3, title: 'b' },
      ],
    },
  ]

  it('keeps the original id on the first part and keeps the parts in place', () => {
    let counter = 0
    const next = applyShotSegmentSplit(
      groups(),
      'g1',
      'target',
      [
        { title: '前半', description: '前半描述' },
        { title: '后半', description: '后半描述' },
      ],
      () => `new-${++counter}`,
    )

    expect(next).not.toBeNull()
    expect(
      next?.[0]?.segments.map((segment) => [segment.id, segment.index, segment.title]),
    ).toEqual([
      ['a', 1, 'a'],
      ['target', 2, '前半'],
      ['new-1', 3, '后半'],
      ['b', 4, 'b'],
    ])
    // 各段沿用原片段的角色引用；画布节点回链只留在首段，不复制给后续段。
    expect(next?.[0]?.segments[1]?.characterAssetIds).toEqual(['char-1'])
    expect(next?.[0]?.segments[1]?.keyframeNodeIds).toEqual(['kf-node'])
    expect(next?.[0]?.segments[2]?.characterAssetIds).toEqual(['char-1'])
    expect(next?.[0]?.segments[2]?.keyframeNodeIds).toBeUndefined()
    // 入参不被修改。
    expect(groups()[0]?.segments).toHaveLength(3)
  })

  it('returns null when the target is missing or the split has fewer than two parts', () => {
    expect(
      applyShotSegmentSplit(groups(), 'g1', 'missing', [{ title: 'x' }, { title: 'y' }]),
    ).toBeNull()
    expect(applyShotSegmentSplit(groups(), 'g1', 'target', [{ title: 'only' }])).toBeNull()
    expect(
      applyShotSegmentSplit(groups(), 'nope', 'target', [{ title: 'x' }, { title: 'y' }]),
    ).toBeNull()
  })
})

function seedCascadeProject(): void {
  const db = {
    projects: [
      {
        id: 'p1',
        userId: 0,
        title: 'P',
        status: 'active',
        rootPath: '/tmp/p1',
        settings: {},
        nodeCount: 1,
        assetCount: 1,
        taskCount: 0,
        createdAt: at,
        updatedAt: at,
        metadata: {
          film: {
            shotGroups: [
              {
                id: 'g1',
                name: 'g1',
                segments: [
                  {
                    id: 'seg-1',
                    index: 1,
                    title: 'seg-1',
                    characterAssetIds: ['char-1'],
                    durationSec: 4,
                    description: '原始描述',
                  },
                  { id: 'seg-2', index: 2, title: 'seg-2' },
                ],
              },
            ],
          },
        },
      },
    ],
    boards: [
      {
        id: 'board-p1',
        projectId: 'p1',
        userId: 0,
        name: 'Board',
        viewport: { x: 0, y: 0, zoom: 1 },
        settings: {},
        createdAt: at,
        updatedAt: at,
      },
    ],
    assets: [
      {
        id: 'char-1',
        projectId: 'p1',
        userId: 0,
        type: 'image',
        source: 'manual',
        title: 'char',
        url: 'safe-file:///char.png',
        createdAt: at,
        updatedAt: at,
      },
    ],
    nodes: [node('keyframe', 'p1', { shotGroupId: 'g1', shotSegmentId: 'seg-1' })],
    edges: [],
    tasks: [],
  } as unknown as CanvasDb
  __resetCanvasHotCache()
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(db))
}

function shotGroupsOf(snapshot: { project: { metadata?: Record<string, unknown> } }): ShotGroup[] {
  return (snapshot.project.metadata?.['film'] as { shotGroups: ShotGroup[] } | undefined)
    ?.shotGroups as ShotGroup[]
}

describe('canvasApi cascades', () => {
  beforeEach(() => {
    window.localStorage.clear()
    __resetCanvasHotCache()
    Object.assign(window, {
      spark: {
        invoke: vi
          .fn()
          .mockImplementation((channel: string) =>
            Promise.resolve(
              channel === 'canvas:project:ensure-directory'
                ? { rootPath: '/tmp/p1' }
                : channel === 'canvas:snapshot:load'
                  ? { snapshotJson: null }
                  : {},
            ),
          ),
      },
    })
  })

  it('strips shot references when a film asset is deleted', async () => {
    seedCascadeProject()

    const snapshot = await canvasApi.deleteFilmAsset('p1', 'char-1')

    expect(snapshot.assets.some((asset) => asset.id === 'char-1')).toBe(false)
    expect(shotGroupsOf(snapshot)[0]?.segments[0]?.characterAssetIds ?? []).toEqual([])
  })

  it('keeps back-linked nodes but unlinks them when the segment is deleted', async () => {
    seedCascadeProject()

    await canvasApi.deleteShotSegment('p1', 'g1', 'seg-1')
    const snapshot = await canvasApi.openSnapshot('p1')

    expect(shotGroupsOf(snapshot)[0]?.segments.map((segment) => segment.id)).toEqual(['seg-2'])
    expect(shotGroupsOf(snapshot)[0]?.segments[0]?.index).toBe(1)
    const keyframe = snapshot.nodes.find((item) => item.id === 'keyframe')
    expect(keyframe?.hidden).toBe(false)
    expect(keyframe?.data).toEqual({ shotGroupId: 'g1' })
  })

  it('splits a segment in place while keeping its id for linked nodes', async () => {
    seedCascadeProject()

    const result = await canvasApi.splitShotSegment('p1', 'g1', 'seg-1', [
      { title: '前半', durationSec: 2, description: '前半描述' },
      { title: '后半', durationSec: 2, description: '后半描述' },
    ])
    const snapshot = await canvasApi.openSnapshot('p1')

    const segments = result.shotGroups[0]?.segments ?? []
    expect(segments.map((segment) => [segment.id, segment.index, segment.title])).toEqual([
      ['seg-1', 1, '前半'],
      [expect.stringMatching(/^shot_seg/), 2, '后半'],
      ['seg-2', 3, 'seg-2'],
    ])
    // 首段沿用原 id，角色引用等其余字段保留。
    expect(segments[0]).toMatchObject({ characterAssetIds: ['char-1'], durationSec: 2 })
    // 已回链的画布节点仍然指向存在的片段。
    expect(shotGroupsOf(snapshot)[0]?.segments.some((segment) => segment.id === 'seg-1')).toBe(true)
    expect(snapshot.nodes.find((item) => item.id === 'keyframe')?.data.shotSegmentId).toBe('seg-1')
  })
})
