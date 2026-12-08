import { Modal } from 'antd'

import type { ShotGroup, ShotSegment } from './canvasFilmAssets'
import { translate } from '../../i18n'

/**
 * 删除分镜片段 / 分组的二次确认。
 *
 * 删除不可撤销，且会让已回链的画布节点（关键帧 / 视频）失去关联，卡片视图、表格视图
 * 与分组删除共用同一份确认文案，避免某个入口漏掉确认。
 */
export function confirmDeleteShotSegment(
  segment: Pick<ShotSegment, 'id' | 'index'>,
  onDelete: () => Promise<void> | void,
): void {
  Modal.confirm({
    title: translate('canvasFilmAsset.t243'),
    content: translate('canvasFilmAsset.tpl67Desc', { index: segment.index }),
    okText: translate('canvasFilmAsset.t16'),
    cancelText: translate('canvasFilmAsset.t17'),
    okButtonProps: { danger: true },
    onOk: () => onDelete(),
  })
}

export function confirmDeleteShotGroup(
  group: Pick<ShotGroup, 'id' | 'name' | 'segments'>,
  onDelete: () => Promise<void> | void,
): void {
  Modal.confirm({
    title: translate('canvasFilmAsset.t244'),
    content: translate('canvasFilmAsset.tpl68Desc', {
      title: group.name,
      count: group.segments.length,
    }),
    okText: translate('canvasFilmAsset.t16'),
    cancelText: translate('canvasFilmAsset.t17'),
    okButtonProps: { danger: true },
    onOk: () => onDelete(),
  })
}
