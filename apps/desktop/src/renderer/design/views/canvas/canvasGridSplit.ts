export type CanvasGridCell = {
  key: string
  label: string
  row: number
  col: number
  x: number
  y: number
  width: number
  height: number
}

/**
 * 宫格切分的源图地址。
 *
 * 切出来的每格都直接从这张源图裁切，所以必须优先用原图；缩略图只在没有原图时兜底，
 * 否则节点带缩略图时会切出一组低清小图。
 */
export function resolveGridSplitSourceUrl(
  data: { url?: string | null; thumbnailUrl?: string | null } | null | undefined,
): string {
  return data?.url ?? data?.thumbnailUrl ?? ''
}

export function gridCellKey(row: number, col: number): string {
  return `${row}:${col}`
}

export function gridCellLabel(row: number, col: number): string {
  return `${row + 1}-${col + 1}`
}

export function buildGridCells(
  imageWidth: number,
  imageHeight: number,
  rows: number,
  cols: number,
): CanvasGridCell[] {
  if (imageWidth <= 0 || imageHeight <= 0 || rows <= 0 || cols <= 0) return []
  const cells: CanvasGridCell[] = []
  for (let row = 0; row < rows; row += 1) {
    const y = Math.floor((row * imageHeight) / rows)
    const nextY = Math.floor(((row + 1) * imageHeight) / rows)
    for (let col = 0; col < cols; col += 1) {
      const x = Math.floor((col * imageWidth) / cols)
      const nextX = Math.floor(((col + 1) * imageWidth) / cols)
      cells.push({
        key: gridCellKey(row, col),
        label: gridCellLabel(row, col),
        row,
        col,
        x,
        y,
        width: Math.max(1, nextX - x),
        height: Math.max(1, nextY - y),
      })
    }
  }
  return cells
}
