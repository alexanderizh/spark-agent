import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const readCanvasSource = (relativePath: string) =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8')

/**
 * 一行级加固的守卫（2026-12 画布专项）：
 * - 连线是 fire-and-forget，落库失败不能变成未处理的 rejection；
 * - 分镜片段删除不可撤销，必须经过二次确认。
 */
describe('canvas stage connect / segment delete hardening', () => {
  it('attaches a rejection handler to every fire-and-forget connect call', () => {
    const stage = readCanvasSource('./CanvasStage.tsx')

    // onConnectNodes 可能同步返回 void，必须包成 Promise 后再挂 catch。
    const guarded = stage.match(/void Promise\.resolve\(\s*onConnectNodes\(/g) ?? []
    expect(guarded).toHaveLength(2)
    expect(stage).toContain("logger.error('connect nodes failed'")
    expect(stage).toContain("logger.error('connect nodes by drop failed'")
    // 不允许再出现裸的 fire-and-forget 连线调用。
    expect(stage).not.toMatch(/void onConnectNodes\(/)
  })

  it('confirms before deleting a shot segment or group from any entry point', () => {
    const table = readCanvasSource('./CanvasShotSegmentTable.tsx')
    const center = readCanvasSource('./CanvasFilmAssetCenter.tsx')
    const confirm = readCanvasSource('./canvasShotDeleteConfirm.ts')

    // 表格视图 / 卡片视图 / 分组删除共用同一份确认，任何入口都不得直接触发删除。
    expect(table).toContain('confirmDeleteShotSegment(row.segment, () =>')
    expect(table).not.toContain('void handlers.deleteShotSegment(')
    expect(center).toContain('confirmDeleteShotSegment(segment, () =>')
    expect(center).toContain('confirmDeleteShotGroup(group, () =>')
    expect(center).not.toContain('void handlers.deleteShotSegment(')
    expect(center).not.toContain('void handlers.deleteShotGroup(')
    expect(confirm).toContain('okButtonProps: { danger: true }')
    expect(confirm).toContain("translate('canvasFilmAsset.tpl67Desc', { index: segment.index })")
    expect(confirm).toContain("translate('canvasFilmAsset.tpl68Desc'")
  })

  it('splits a shot segment in one write instead of create-then-delete', () => {
    const center = readCanvasSource('./CanvasFilmAssetCenter.tsx')

    expect(center).toContain('handlers.splitShotSegment(group.id, splitTarget.id, splitPreview)')
    // 旧的「逐段新建 + 删除原片段」会丢掉原片段 id 并把新段排到分组末尾。
    expect(center).not.toContain('handlers.deleteShotSegment(group.id, splitTarget.id)')
  })
})
