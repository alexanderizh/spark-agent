import type { CanvasAsset, CanvasNode, CanvasProject } from './canvas.types'
import { filmUid, type ShotGroup, type ShotSegment } from './canvasFilmAssets'

/**
 * 影视资产 / 分镜的引用级联（纯逻辑，无 IPC）。
 *
 * 历史实现删除资产时只删记录本身：分镜片段上的角色 / 场景 / 道具引用、其他资产上的
 * references 都会悬空；删除分镜片段 / 分组时不处理已回链的画布节点；拆分镜头靠
 * 「新建片段 + 删除原片段」拼出来，原片段 id 丢失、新片段被排到分组末尾。
 */

/** 级联逻辑需要的库切片（CanvasDb 的结构子集，避免与 canvas.api 形成循环依赖）。 */
export interface CanvasFilmReferenceStore {
  projects: CanvasProject[]
  assets: CanvasAsset[]
  nodes: CanvasNode[]
}

type FilmMetadataCarrier = { shotGroups?: unknown }

function isDeletedAsset(id: unknown, deletedAssetIds: ReadonlySet<string>): boolean {
  return typeof id === 'string' && deletedAssetIds.has(id)
}

/**
 * 资产被删除后，剥离项目中指向它的引用：
 * - 分镜片段的 characterAssetIds / sceneAssetId / propAssetIds；
 * - 其他资产 metadata.references 里指向它的条目（含旧字段 imageAssetId）。
 *
 * 就地替换为新的不可变对象（React 依赖引用变化重渲染），返回是否有改动。
 * 画布节点上的 `node.assetId` 不在这里处理：单删保留节点、批删按 cascadeNodes 软删，由各自调用方决定。
 */
export function stripFilmAssetReferences(
  store: CanvasFilmReferenceStore,
  projectId: string,
  deletedAssetIds: ReadonlySet<string>,
): boolean {
  if (deletedAssetIds.size === 0) return false
  let changed = false

  const project = store.projects.find((item) => item.id === projectId)
  const film = project?.metadata?.['film']
  if (project && film != null && typeof film === 'object') {
    const groups = (film as FilmMetadataCarrier).shotGroups
    if (Array.isArray(groups)) {
      const nextGroups = (groups as ShotGroup[]).map((group) => {
        let groupChanged = false
        const nextSegments = group.segments.map((segment) => {
          const characterAssetIds = segment.characterAssetIds?.filter(
            (id) => !isDeletedAsset(id, deletedAssetIds),
          )
          const propAssetIds = segment.propAssetIds?.filter(
            (id) => !isDeletedAsset(id, deletedAssetIds),
          )
          const sceneRemoved = isDeletedAsset(segment.sceneAssetId, deletedAssetIds)
          const charactersChanged =
            characterAssetIds != null &&
            segment.characterAssetIds != null &&
            characterAssetIds.length !== segment.characterAssetIds.length
          const propsChanged =
            propAssetIds != null &&
            segment.propAssetIds != null &&
            propAssetIds.length !== segment.propAssetIds.length
          if (!charactersChanged && !propsChanged && !sceneRemoved) return segment
          groupChanged = true
          const { sceneAssetId: _droppedScene, ...rest } = segment
          const next: ShotSegment = { ...rest }
          if (characterAssetIds) next.characterAssetIds = characterAssetIds
          if (propAssetIds) next.propAssetIds = propAssetIds
          return next
        })
        return groupChanged ? { ...group, segments: nextSegments } : group
      })
      if (nextGroups.some((group, index) => group !== (groups as ShotGroup[])[index])) {
        project.metadata = {
          ...(project.metadata ?? {}),
          film: { ...(film as object), shotGroups: nextGroups },
        }
        changed = true
      }
    }
  }

  const nextAssets = store.assets.map((asset) => {
    if (asset.projectId !== projectId || !asset.metadata) return asset
    const references = asset.metadata['references']
    const rawReferences = Array.isArray(references) ? references : []
    const keptReferences = rawReferences.filter(
      (reference) =>
        !(
          reference != null &&
          typeof reference === 'object' &&
          isDeletedAsset((reference as { assetId?: unknown }).assetId, deletedAssetIds)
        ),
    )
    const legacyImageRemoved = isDeletedAsset(asset.metadata['imageAssetId'], deletedAssetIds)
    if (keptReferences.length === rawReferences.length && !legacyImageRemoved) return asset
    changed = true
    const { imageAssetId: _droppedLegacy, ...restMetadata } = asset.metadata
    return {
      ...asset,
      metadata: {
        ...restMetadata,
        ...(Array.isArray(references) ? { references: keptReferences } : {}),
      },
    }
  })
  if (changed) store.assets = nextAssets
  return changed
}

/**
 * 分镜片段 / 分组被删除后，解除画布节点上指向它的回链（`data.shotSegmentId` /
 * `data.shotGroupId`）。节点本身保留——它们是用户已经生成出来的关键帧 / 视频成果。
 * 返回解除回链的节点数量。
 */
export function unlinkCanvasNodesFromShot(
  store: Pick<CanvasFilmReferenceStore, 'nodes'>,
  projectId: string,
  target: { segmentId?: string; groupId?: string },
  at: string,
): number {
  const { segmentId, groupId } = target
  let unlinked = 0
  const nextNodes = store.nodes.map((node) => {
    if (node.projectId !== projectId) return node
    const segmentMatched = segmentId != null && node.data.shotSegmentId === segmentId
    const groupMatched = groupId != null && node.data.shotGroupId === groupId
    if (!segmentMatched && !groupMatched) return node
    const { shotSegmentId: _segment, shotGroupId: _group, ...restData } = node.data
    unlinked += 1
    return {
      ...node,
      // 只删片段时仍保留分组归属；整组删除时两者一并解除。
      data: {
        ...restData,
        ...(!groupMatched && node.data.shotGroupId ? { shotGroupId: node.data.shotGroupId } : {}),
      },
      updatedAt: at,
    }
  })
  if (unlinked > 0) store.nodes = nextNodes
  return unlinked
}

/** 拆分后的片段字段：id / index 由本函数分配。 */
export type ShotSegmentSplitPart = Partial<Omit<ShotSegment, 'id' | 'index'>> & { title: string }

/**
 * 把一个分镜片段原位替换成多段：
 * - 第一段沿用原片段 id —— 已回链的画布节点（关键帧 / 视频）继续挂在第一段上，不会断链；
 * - 各段紧接在原镜号位置依次排列，不排到分组末尾；
 * - 整组只产生一次新的 groups 数组，由调用方一次性写库。
 * 找不到目标分组 / 片段或不足两段时返回 null。
 */
export function applyShotSegmentSplit(
  groups: ShotGroup[],
  groupId: string,
  segmentId: string,
  parts: ReadonlyArray<ShotSegmentSplitPart>,
  nextSegmentId: () => string = () => filmUid('shot_seg'),
): ShotGroup[] | null {
  if (parts.length <= 1) return null
  const groupIndex = groups.findIndex((group) => group.id === groupId)
  if (groupIndex < 0) return null
  const group = groups[groupIndex]
  if (!group) return null
  const segmentIndex = group.segments.findIndex((segment) => segment.id === segmentId)
  if (segmentIndex < 0) return null
  const original = group.segments[segmentIndex]
  if (!original) return null
  // 画布节点回链（关键帧 / 视频节点）只属于沿用原 id 的首段，不能复制给后续段。
  const {
    nodeIds: originalNodeIds,
    keyframeNodeIds: originalKeyframeNodeIds,
    ...originalBase
  } = original

  const splitSegments = parts.map((part, offset): ShotSegment => {
    // 以原片段为底、拆分字段覆盖：角色 / 场景 / 道具引用、景别等设定各段沿用；
    // id / index 在这里统一分配（展开顺序保证覆盖入参里可能残留的同名字段）。
    return {
      ...originalBase,
      ...part,
      ...(offset === 0 && originalNodeIds ? { nodeIds: originalNodeIds } : {}),
      ...(offset === 0 && originalKeyframeNodeIds
        ? { keyframeNodeIds: originalKeyframeNodeIds }
        : {}),
      id: offset === 0 ? original.id : nextSegmentId(),
      index: segmentIndex + 1 + offset,
      title: part.title,
    }
  })
  // 后续片段顺延镜号；数组顺序即镜号顺序。
  const nextSegments = [
    ...group.segments.slice(0, segmentIndex),
    ...splitSegments,
    ...group.segments.slice(segmentIndex + 1),
  ].map((segment, position) => ({ ...segment, index: position + 1 }))

  const nextGroups = [...groups]
  nextGroups[groupIndex] = { ...group, segments: nextSegments }
  return nextGroups
}
