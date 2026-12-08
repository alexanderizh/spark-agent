import { randomUUID } from 'node:crypto'
import * as fs from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'

/**
 * 原子写文件：先把内容写入同目录的临时文件并 fsync，再 rename 覆盖目标。
 *
 * rename 在同一文件系统上是原子的，读方要么看到旧的完整内容、要么看到新的完整内容，
 * 不会读到写到一半的截断文件；进程崩溃也不会留下半截目标文件。
 * 任一步失败都会清理临时文件并把错误抛给调用方——调用方据此决定本次保存是否失败。
 */
export async function writeFileAtomic(filePath: string, data: string | Buffer): Promise<void> {
  const directory = dirname(filePath)
  await fs.mkdir(directory, { recursive: true })
  const tempPath = join(directory, `.${basename(filePath)}.${process.pid}.${randomUUID()}.tmp`)
  try {
    const handle = await fs.open(tempPath, 'w')
    try {
      await handle.writeFile(data, typeof data === 'string' ? 'utf-8' : undefined)
      await handle.sync()
    } finally {
      await handle.close()
    }
    await fs.rename(tempPath, filePath)
  } catch (error) {
    await fs.unlink(tempPath).catch(() => undefined)
    throw error
  }
}
