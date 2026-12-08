import { Alert, Button, Space } from 'antd'

import { translate } from '../../i18n'
import type { CanvasBackgroundWriteFailure } from './canvasBackgroundWriteFailures'

/**
 * 任务队列上方的「结果没写回画布」提示。
 *
 * empty 不渲染；重试中按钮 loading、忽略禁用；单条失败时把最近一次错误带在描述里，
 * 方便判断是「任务被清理了」还是「参数校验没过」。
 */
export function CanvasTaskWriteBackAlert({
  failures,
  onRetry,
  onIgnore,
}: {
  failures: readonly CanvasBackgroundWriteFailure[]
  onRetry: (clientTaskId: string) => void
  onIgnore: (clientTaskId: string) => void
}) {
  if (failures.length === 0) return null
  const retrying = failures.some((failure) => failure.status === 'retrying')
  const only = failures.length === 1 ? failures[0] : undefined
  const description = retrying
    ? translate('canvasTaskQueue.writeBackRetryingDesc')
    : translate('canvasTaskQueue.writeBackFailedDesc', { count: failures.length }) +
      (only?.error ? ` ${only.error}` : '')

  return (
    <Alert
      type="warning"
      showIcon
      className="canvas-task-writeback-alert"
      message={translate('canvasTaskQueue.writeBackFailedTitle')}
      description={description}
      action={
        <Space size={4}>
          <Button
            size="small"
            type="primary"
            danger
            loading={retrying}
            onClick={() => failures.forEach((failure) => onRetry(failure.clientTaskId))}
          >
            {translate('canvasTaskQueue.writeBackRetry')}
          </Button>
          <Button
            size="small"
            type="text"
            disabled={retrying}
            onClick={() => failures.forEach((failure) => onIgnore(failure.clientTaskId))}
          >
            {translate('canvasTaskQueue.writeBackIgnore')}
          </Button>
        </Space>
      }
    />
  )
}
