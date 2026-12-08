import type { CanvasNode } from './canvas.types'
import { countAssetReferences } from './assetLibrary/assetReferences'

type UnknownRecord = Record<string, unknown>

/**
 * 影视资产中心的「引用数」。
 *
 * 两部分相加：
 * 1. 画布节点的 `node.assetId` 引用——口径与资产管理面板一致，软删（hidden）节点不计入；
 * 2. 分镜片段对角色 / 场景 / 道具资产的引用
 *    （`project.metadata.film.shotGroups[].segments[]`）。
 *
 * 历史实现把已软删的节点也算进引用数，导致资产「看起来仍被引用」而与资产面板对不上。
 */
export function buildFilmAssetUsageMap(
  nodes: readonly CanvasNode[],
  projectMetadata: UnknownRecord | null | undefined,
): Map<string, number> {
  const map = new Map<string, number>(countAssetReferences(nodes))
  const film = projectMetadata?.['film']
  if (!film || typeof film !== 'object') return map
  const groups = (film as UnknownRecord)['shotGroups']
  if (!Array.isArray(groups)) return map
  for (const group of groups) {
    if (!group || typeof group !== 'object') continue
    const segments = (group as UnknownRecord)['segments']
    if (!Array.isArray(segments)) continue
    for (const segment of segments) {
      if (!segment || typeof segment !== 'object') continue
      const record = segment as UnknownRecord
      const bump = (id: unknown) => {
        if (typeof id !== 'string') return
        map.set(id, (map.get(id) ?? 0) + 1)
      }
      if (Array.isArray(record['characterAssetIds']))
        for (const id of record['characterAssetIds']) bump(id)
      if (typeof record['sceneAssetId'] === 'string') bump(record['sceneAssetId'])
      if (Array.isArray(record['propAssetIds'])) for (const id of record['propAssetIds']) bump(id)
    }
  }
  return map
}
