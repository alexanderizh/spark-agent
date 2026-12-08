/**
 * 同一操作节点的运行提交串行化。
 *
 * `runOperationNode` / `retryOperationNode` 从读库到 IPC 提交之间有多个 await（参数校验、
 * 输入物化、runtime 取消）。同一节点在短时间内被触发两次（双击「运行」、UI 与 Agent
 * 同时触发）时，两次提交会交错执行：后一次在前一次尚未登记新任务时读库，判定
 * 「没有需要顶替的任务」，结果两个任务同时在跑——重复出图、双倍额度；即使读到了
 * 新任务，它也还没有 runtimeTaskId，取消发不出去，底层请求照常跑完。
 *
 * 这里把同一节点的提交排成先进先出的队列：后一次等前一次整体返回（此时新任务已登记、
 * runtimeTaskId 已落库）再开始，顶替旧任务时的取消才能真正中止在途请求。
 * 不同节点的提交互不阻塞。
 */
const inFlightSubmissions = new Map<string, Promise<unknown>>()

export function canvasNodeRunLockKey(projectId: string, nodeId: string): string {
  return `${projectId} ${nodeId}`
}

/**
 * 在同节点提交锁内执行 `submit`：同一 (projectId, nodeId) 的调用按到达顺序逐个执行，
 * 上一次无论成败都放行下一次；锁本身不改变 `submit` 的返回值与错误。
 */
export function withCanvasNodeRunLock<T>(
  projectId: string,
  nodeId: string,
  submit: () => Promise<T>,
): Promise<T> {
  const key = canvasNodeRunLockKey(projectId, nodeId)
  const turn = (inFlightSubmissions.get(key) ?? Promise.resolve())
    .catch(() => undefined)
    .then(submit)
  // 队列上登记的是「已消化错误」的占位：下一次提交只关心上一次是否结束，不继承它的结果。
  const settled = turn.catch(() => undefined)
  inFlightSubmissions.set(key, settled)
  void settled.finally(() => {
    if (inFlightSubmissions.get(key) === settled) inFlightSubmissions.delete(key)
  })
  return turn
}

/** 测试用：清空排队状态。 */
export function __resetCanvasNodeRunLock(): void {
  inFlightSubmissions.clear()
}
