/**
 * 资源注册表回归测试。
 *
 * 背景：2026-10-14「前端文案全面抽取」一次性新建了 40+ 个资源文件，其中 5 个画布模块
 * （canvas-tools / canvas-shot-script / canvas-shot-director / canvas-stage3d /
 * canvas-video-workbench，共 1500+ key）写好却从未登记进 `MODULE_RESOURCES`，导致线上
 * `translate()` 回显裸 key（如 `canvasTools.tpl5Desc`）；`scripts/check-i18n.mjs` 只扫描
 * 资源文件本身、不对照注册表，无法发现这类遗漏。
 *
 * 本测试直接对照磁盘上的资源文件与注册表：任何导出 `*_RESOURCE` 的模块都必须出现在
 * `MODULE_RESOURCES` 中，后续新增资源文件再次漏登记时会立刻失败。
 */
import { describe, expect, it } from 'vitest'

import { MODULE_EN, MODULE_RESOURCES, MODULE_ZH, type I18nResource } from './index'

type ResourceNamespace = Record<string, unknown>

const resourceNamespaces = import.meta.glob<ResourceNamespace>('./*.ts', {
  eager: true,
}) as Record<string, ResourceNamespace>

function isI18nResource(value: unknown): value is I18nResource {
  if (value == null || typeof value !== 'object') return false
  const candidate = value as { zh?: unknown; en?: unknown }
  return (
    typeof candidate.zh === 'object' &&
    candidate.zh != null &&
    typeof candidate.en === 'object' &&
    candidate.en != null
  )
}

describe('i18n resource registry', () => {
  it('registers every resource module on disk into MODULE_RESOURCES', () => {
    const registered = new Set<unknown>(MODULE_RESOURCES)
    const missing: string[] = []
    const seen: string[] = []

    for (const [path, namespace] of Object.entries(resourceNamespaces)) {
      const file = path.replace(/^\.\//, '')
      if (file === 'index.ts' || file.endsWith('.test.ts')) continue
      for (const [exportName, value] of Object.entries(namespace)) {
        if (!exportName.endsWith('_RESOURCE')) continue
        if (!isI18nResource(value)) {
          missing.push(`${file} → ${exportName}（形状不是 { zh, en }）`)
          continue
        }
        seen.push(exportName)
        if (!registered.has(value)) missing.push(`${file} → ${exportName}`)
      }
    }

    // 防止 glob 本身失效导致测试空转通过。
    expect(seen.length).toBeGreaterThan(30)
    expect(missing).toEqual([])
  })

  it('exposes canvas tool / workbench copy through the merged dictionaries', () => {
    // 2026-10 遗漏的 5 个模块各取一条代表性 key，保证运行期字典确实包含它们。
    expect(MODULE_ZH['canvasTools.tpl5Desc']).toBe('未知画布工具: {{name}}')
    expect(MODULE_EN['canvasTools.tpl5Desc']).toBe('Unknown canvas tool: {{name}}')
    expect(MODULE_ZH['canvasShotScript.t98']).toBe('镜头序列')
    expect(MODULE_ZH['canvasStage3d.t1Desc']).toBe('3D 视口尚未就绪，请稍后再试')
    expect(MODULE_ZH['canvasShotDirector.t1']).toBe('远景')
    expect(MODULE_ZH['canvasVideoWorkbench.t1']).toBe('自动保存视频工作台失败')
  })
})
