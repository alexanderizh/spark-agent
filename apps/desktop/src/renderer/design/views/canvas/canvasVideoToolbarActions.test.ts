import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const readSource = () =>
  readFileSync(fileURLToPath(new URL('./CanvasNode.tsx', import.meta.url)), 'utf8')

describe('canvas video toolbar actions', () => {
  it('exposes edit and audio extraction actions for video content nodes', () => {
    const source = readSource()

    expect(source).toContain('const videoToolbarSourceNodeId =')
    expect(source).toContain("key: 'edit-video'")
    // 文案已抽取到 i18n（canvasNode.t51=视频编辑 / t53=分离音频），断言 key 绑定。
    expect(source).toContain("label: translate('canvasNode.t51')")
    expect(source).toContain("key: 'extract-audio'")
    expect(source).toContain("label: translate('canvasNode.t53')")
    expect(source).toContain("actions.createOperationChild(videoToolbarSourceNodeId, 'extract_audio')")
  })

  it('does not expose video actions without a video URL', () => {
    const source = readSource()

    expect(source).toContain('contentNode?.type === \'video\' && contentNode.data.url')
    expect(source).toContain('operationOutputState.primaryOutput?.nodeId ?? null')
  })
})
