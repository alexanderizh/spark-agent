import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { createLogger } from '@spark/shared'
import { canvasApi } from './canvas.api'
import type {
  CanvasBoard,
  CanvasEdge,
  CanvasProject,
  CanvasProjectSettings,
  CanvasSnapshot,
  CanvasRightPanelTab,
  CreateCanvasTaskRequest,
  ShotScriptConfig,
} from './canvas.types'
import type {
  CanvasMediaTaskInputFile,
  CanvasMediaTaskStreamPayload,
  CanvasTextTaskStreamPayload,
  CanvasInputBinding,
  CanvasPromptTaskFields,
  CanvasWorkflowPackage,
  SessionReasoningEffort,
} from '@spark/protocol'
import { captureCanvasAcceptanceTaskEvidence } from './acceptance/canvasAcceptanceEvidence'
import type { CanvasProviderFileNodeInput } from './canvasProviderFileNode'
import {
  applyCanvasNodeLayoutUpdates,
  type CanvasNodeLayoutUpdate,
} from './canvasNodeLayoutPersistence'
import { buildCanvasWorkflowTemplateBlueprint } from './canvasWorkflowMaterialization'
import { canvasOperationKind } from './canvasOperationKind'
import { isCanvasTaskActive } from './canvasTaskActivity'
import {
  createCanvasHistoryEntry,
  estimateCanvasHistoryBytes,
  trimCanvasHistoryToBudget,
  type CanvasHistoryEntry,
} from './canvasHistoryEntry'
import { boardHistorySignature } from './canvasHistorySignature'
import {
  describeCanvasBackgroundWriteError,
  markCanvasBackgroundWriteRetrying,
  recordCanvasBackgroundWriteFailure,
  resolveCanvasBackgroundWriteFailure,
  type CanvasBackgroundWriteFailuresState,
  type CanvasBackgroundWritePayload,
} from './canvasBackgroundWriteFailures'

const logger = createLogger('canvas-store')

export type CanvasViewMode = { mode: 'projects' } | { mode: 'workspace'; projectId: string }

export type CanvasTaskExecutionMethod = 'text' | 'cloud_media' | 'local_depth' | 'deferred'

export function resolveCanvasTaskExecutionMethod(
  operation: CreateCanvasTaskRequest['operation'],
): CanvasTaskExecutionMethod {
  const kind = canvasOperationKind(operation)
  if (kind === 'text') return 'text'
  if (kind === 'cloud_media') return 'cloud_media'
  if (kind === 'local_media') return 'local_depth'
  return 'deferred'
}

const CANVAS_HISTORY_LIMIT = 50

// 撤销签名与条目的实现已外移（签名净化 / 按画板克隆 / 字节预算）；这里保留原有导出名供调用方沿用。
export { boardHistorySignature } from './canvasHistorySignature'
export { createCanvasHistoryEntry as createHistoryEntry } from './canvasHistoryEntry'

export function shouldRefreshCanvasProjectsForTaskStream(
  payload: CanvasMediaTaskStreamPayload | CanvasTextTaskStreamPayload,
): boolean {
  return payload.status !== 'running'
}

type VersionedCanvasEntity = {
  id: string
  updatedAt?: string
  createdAt?: string
}

const CANVAS_TASK_STATUS_ORDER = {
  pending: 0,
  running: 1,
  failed: 2,
  cancelled: 2,
  completed: 3,
} as const

function canvasEntityTaskStatus(
  entity: VersionedCanvasEntity,
): keyof typeof CANVAS_TASK_STATUS_ORDER | null {
  const candidate = entity as VersionedCanvasEntity & {
    status?: unknown
    data?: { status?: unknown }
  }
  const status = candidate.status ?? candidate.data?.status
  return typeof status === 'string' && status in CANVAS_TASK_STATUS_ORDER
    ? (status as keyof typeof CANVAS_TASK_STATUS_ORDER)
    : null
}

function preferEqualVersionEntity<T extends VersionedCanvasEntity>(previous: T, next: T): T {
  if (JSON.stringify(previous) === JSON.stringify(next)) return previous
  const previousTaskId = (previous as VersionedCanvasEntity & { taskId?: unknown }).taskId
  const nextTaskId = (next as VersionedCanvasEntity & { taskId?: unknown }).taskId
  if (previousTaskId !== nextTaskId) return next
  const previousStatus = canvasEntityTaskStatus(previous)
  const nextStatus = canvasEntityTaskStatus(next)
  if (
    previousStatus &&
    nextStatus &&
    CANVAS_TASK_STATUS_ORDER[previousStatus] > CANVAS_TASK_STATUS_ORDER[nextStatus]
  ) {
    return previous
  }
  // 同毫秒的新终态、进度或产物字段仍必须进入视图；仅阻止生命周期倒退。
  return next
}

function mergeTaskEntities<T extends VersionedCanvasEntity>(
  current: T[],
  next: T[],
  preserveMissing = false,
  rejectOlderVersions = false,
): T[] {
  const currentById = new Map(current.map((item) => [item.id, item]))
  const merged = next.map((item) => {
    const previous = currentById.get(item.id)
    if (!previous) return item
    const previousVersion = previous.updatedAt ?? previous.createdAt
    const nextVersion = item.updatedAt ?? item.createdAt
    if (previousVersion == null || nextVersion == null) return item
    if (previousVersion === nextVersion) {
      return rejectOlderVersions ? preferEqualVersionEntity(previous, item) : item
    }
    return rejectOlderVersions && previousVersion > nextVersion ? previous : item
  })
  if (preserveMissing) {
    const nextIds = new Set(next.map((item) => item.id))
    for (const item of current) {
      if (!nextIds.has(item.id)) merged.push(item)
    }
  }
  if (merged.length === current.length && merged.every((item, index) => item === current[index])) {
    return current
  }
  return merged
}

/**
 * Merge an authoritative foreground task snapshot without replacing the active viewport.
 * Run/retry/cancel APIs read the latest hot database before returning, so entity removals in
 * their snapshots are intentional (for example, replacing an active run on the same node).
 */
export function mergeCanvasTaskSnapshot(
  current: CanvasSnapshot | null,
  next: CanvasSnapshot,
): CanvasSnapshot {
  return mergeCanvasSnapshot(current, next, false)
}

/** Merge a normal canvas mutation without replacing the active board viewport. */
export function mergeCanvasMutationSnapshot(
  current: CanvasSnapshot | null,
  next: CanvasSnapshot,
): CanvasSnapshot {
  return mergeCanvasSnapshot(current, next, false)
}

function mergeCanvasSnapshot(
  current: CanvasSnapshot | null,
  next: CanvasSnapshot,
  preserveMissingEntities: boolean,
  rejectOlderVersions = false,
): CanvasSnapshot {
  if (
    !current ||
    current.project.id !== next.project.id ||
    current.board.id !== next.board.id ||
    current.activeBoardId !== next.activeBoardId
  ) {
    return next
  }

  const boards =
    current.boards && next.boards
      ? mergeTaskEntities(
          current.boards,
          next.boards,
          preserveMissingEntities,
          rejectOlderVersions,
        ).map((board) =>
          board.id === current.board.id ? { ...board, viewport: current.board.viewport } : board,
        )
      : (current.boards ?? next.boards)

  return {
    ...next,
    board: current.board,
    ...(boards ? { boards } : {}),
    ...(current.activeBoardId ? { activeBoardId: current.activeBoardId } : {}),
    nodes: mergeTaskEntities(
      current.nodes,
      next.nodes,
      preserveMissingEntities,
      rejectOlderVersions,
    ),
    edges: mergeTaskEntities(
      current.edges,
      next.edges,
      preserveMissingEntities,
      rejectOlderVersions,
    ),
    assets: mergeTaskEntities(
      current.assets,
      next.assets,
      preserveMissingEntities,
      rejectOlderVersions,
    ),
    tasks: mergeTaskEntities(
      current.tasks,
      next.tasks,
      preserveMissingEntities,
      rejectOlderVersions,
    ),
  }
}

export function mergeCanvasBackgroundTaskSnapshot(
  current: CanvasSnapshot | null,
  next: CanvasSnapshot,
): CanvasSnapshot {
  if (!current || current.project.id !== next.project.id) return next
  const currentBoardId = current.activeBoardId ?? current.board.id
  const nextBoardId = next.activeBoardId ?? next.board.id
  if (currentBoardId !== nextBoardId) {
    const boards =
      current.boards && next.boards
        ? mergeTaskEntities(current.boards, next.boards, true, true)
        : (current.boards ?? next.boards)
    return {
      ...current,
      project: next.project,
      ...(boards ? { boards } : {}),
      assets: mergeTaskEntities(current.assets, next.assets, true, true),
    }
  }
  // Stream callbacks can finish out of order. Preserve entities missing from a stale callback
  // snapshot so it cannot erase nodes/assets/tasks created by a newer foreground action.
  return mergeCanvasSnapshot(current, next, true, true)
}

type CanvasProjectListSnapshot = {
  projects: CanvasProject[]
  loading: boolean
}

export function createCanvasProjectListStore(loadProjects: () => Promise<CanvasProject[]>) {
  let snapshot: CanvasProjectListSnapshot = { projects: [], loading: true }
  let refreshGeneration = 0
  const listeners = new Set<() => void>()

  const publish = (next: CanvasProjectListSnapshot) => {
    snapshot = next
    listeners.forEach((listener) => listener())
  }

  return {
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    refresh: async () => {
      const generation = ++refreshGeneration
      publish({ ...snapshot, loading: true })
      try {
        const projects = await loadProjects()
        // 多个消费者可能同时触发刷新，只允许最后一次请求更新共享快照，
        // 避免较早的慢请求覆盖删除/新建之后的最新项目列表。
        if (generation === refreshGeneration) publish({ projects, loading: false })
      } catch (error) {
        if (generation === refreshGeneration) publish({ ...snapshot, loading: false })
        throw error
      }
    },
  }
}

const canvasProjectListStore = createCanvasProjectListStore(async () => {
  // 先从 SQLite 恢复（生产持久化层），再列项目；失败静默降级到 localStorage
  try {
    await canvasApi.hydrateFromStorage()
  } catch {
    // SQLite 不可用时忽略
  }
  return canvasApi.listProjects()
})

export function useCanvasProjects() {
  const { projects, loading } = useSyncExternalStore(
    canvasProjectListStore.subscribe,
    canvasProjectListStore.getSnapshot,
    canvasProjectListStore.getSnapshot,
  )
  const refresh = canvasProjectListStore.refresh

  useEffect(() => {
    void refresh()
  }, [refresh])

  useEffect(() => {
    const unsubscribeMedia = window.spark.on(
      'stream:canvas:media-task',
      (payload: CanvasMediaTaskStreamPayload) => {
        if (shouldRefreshCanvasProjectsForTaskStream(payload)) void refresh()
      },
    )
    const unsubscribeText = window.spark.on(
      'stream:canvas:text-task',
      (payload: CanvasTextTaskStreamPayload) => {
        if (shouldRefreshCanvasProjectsForTaskStream(payload)) void refresh()
      },
    )
    return () => {
      unsubscribeMedia()
      unsubscribeText()
    }
  }, [refresh])

  const activeProjects = useMemo(
    () => projects.filter((project) => project.status !== 'deleted'),
    [projects],
  )

  return { projects: activeProjects, loading, refresh }
}

export function useCanvasWorkspace(projectId: string) {
  const [snapshot, setSnapshot] = useState<CanvasSnapshot | null>(null)
  const [loading, setLoading] = useState(true)
  // 记录当前激活 board，refresh 时保留（不跳回默认 board）
  const activeBoardIdRef = useRef<string | null>(null)
  const undoStackRef = useRef<CanvasHistoryEntry[]>([])
  const redoStackRef = useRef<CanvasHistoryEntry[]>([])
  const lastRecordedSnapshotRef = useRef<CanvasHistoryEntry | null>(null)
  const agentTurnCheckpointsRef = useRef<Map<string, CanvasHistoryEntry>>(new Map())
  const restoringHistoryRef = useRef(false)
  const historyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pendingHistorySnapshotRef = useRef<CanvasSnapshot | null>(null)
  const [historyVersion, setHistoryVersion] = useState(0)
  const [historyBusy, setHistoryBusy] = useState(false)
  useEffect(() => {
    activeBoardIdRef.current = snapshot?.activeBoardId ?? snapshot?.board.id ?? null
  }, [snapshot?.activeBoardId, snapshot?.board.id])

  useEffect(() => {
    if (!snapshot) return
    pendingHistorySnapshotRef.current = snapshot
    if (historyTimerRef.current) clearTimeout(historyTimerRef.current)
    historyTimerRef.current = setTimeout(() => {
      historyTimerRef.current = null
      const snap = pendingHistorySnapshotRef.current
      if (!snap) return
      const signature = boardHistorySignature(snap)
      // 「上一次记录」游标只记签名与估算字节；快照在真正入栈时才克隆。
      const cursor: CanvasHistoryEntry = {
        snapshot: snap,
        signature,
        bytes: estimateCanvasHistoryBytes(signature),
      }
      if (restoringHistoryRef.current) {
        restoringHistoryRef.current = false
        lastRecordedSnapshotRef.current = cursor
        return
      }
      const previous = lastRecordedSnapshotRef.current
      if (previous && previous.signature !== signature) {
        undoStackRef.current = trimCanvasHistoryToBudget([
          ...undoStackRef.current.slice(-(CANVAS_HISTORY_LIMIT - 1)),
          createCanvasHistoryEntry(previous.snapshot),
        ])
        redoStackRef.current = []
        setHistoryVersion((version) => version + 1)
      }
      lastRecordedSnapshotRef.current = cursor
    }, 200)
    return () => {
      if (historyTimerRef.current) clearTimeout(historyTimerRef.current)
    }
  }, [snapshot])

  const refresh = useCallback(
    async (options: { resetHistory?: boolean } = {}) => {
      setLoading(true)
      try {
        const next = await canvasApi.openSnapshot(projectId, activeBoardIdRef.current)
        if (options.resetHistory) {
          if (historyTimerRef.current) clearTimeout(historyTimerRef.current)
          historyTimerRef.current = null
          pendingHistorySnapshotRef.current = null
          undoStackRef.current = []
          redoStackRef.current = []
          agentTurnCheckpointsRef.current.clear()
          restoringHistoryRef.current = true
          lastRecordedSnapshotRef.current = null
          setHistoryVersion((version) => version + 1)
        }
        setSnapshot(next)
      } finally {
        setLoading(false)
      }
    },
    [projectId],
  )

  const refreshTaskSnapshot = useCallback(async () => {
    const next = await canvasApi.openSnapshot(projectId, activeBoardIdRef.current)
    setSnapshot((current) => mergeCanvasTaskSnapshot(current, next))
  }, [projectId])

  const applyTaskSnapshot = useCallback(async (request: Promise<CanvasSnapshot>) => {
    const next = await request
    setSnapshot((current) => mergeCanvasTaskSnapshot(current, next))
    return next
  }, [])

  const applyCanvasMutationSnapshot = useCallback(async (request: Promise<CanvasSnapshot>) => {
    const next = await request
    setSnapshot((current) => mergeCanvasMutationSnapshot(current, next))
    return next
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const [backgroundWriteFailures, setBackgroundWriteFailures] = useState<
    CanvasBackgroundWriteFailuresState
  >([])
  // 每个后台任务最后一份带结果的载荷：回写失败后「重试」用它重新写回，任务不需要重跑。
  const backgroundWritePayloadsRef = useRef(new Map<string, CanvasBackgroundWritePayload>())

  useEffect(() => {
    // 切换项目后，上一个项目的失败记录与缓存载荷都没有意义。
    backgroundWritePayloadsRef.current.clear()
    setBackgroundWriteFailures([])
  }, [projectId])

  /**
   * 把一条后台任务事件写回画布。失败不再只留日志：记入 backgroundWriteFailures，
   * 任务面板据此提供「重试（用缓存的载荷重新写回）/ 忽略」。
   */
  const applyBackgroundWrite = useCallback(
    async (
      entry: CanvasBackgroundWritePayload,
      options: { retry?: boolean; isActive?: () => boolean } = {},
    ): Promise<void> => {
      const clientTaskId = entry.payload.clientTaskId
      if (!clientTaskId) return
      // running 不是终态，缓存它没有意义；只有带结果的载荷才留着重试用。
      if (entry.payload.status !== 'running') {
        backgroundWritePayloadsRef.current.set(clientTaskId, entry)
      }
      if (options.retry) {
        setBackgroundWriteFailures((state) =>
          markCanvasBackgroundWriteRetrying(state, clientTaskId),
        )
      }
      try {
        const next =
          entry.kind === 'text'
            ? await canvasApi.applyTextTaskResult(projectId, clientTaskId, entry.payload.response)
            : entry.payload.status === 'running'
              ? await canvasApi.markMediaTaskSubmitted(
                  projectId,
                  clientTaskId,
                  entry.payload.response,
                )
              : await canvasApi.applyMediaTaskResult(
                  projectId,
                  clientTaskId,
                  entry.payload.response,
                )
        captureCanvasAcceptanceTaskEvidence({
          snapshot: next,
          taskId: clientTaskId,
          source: entry.kind === 'text' ? 'text-stream' : 'media-stream',
        })
        // 订阅已失效（切项目 / 卸载）时不再把结果并进当前画布。
        if (options.isActive?.() ?? true) {
          setSnapshot((current) => mergeCanvasBackgroundTaskSnapshot(current, next))
          setBackgroundWriteFailures((state) =>
            resolveCanvasBackgroundWriteFailure(state, clientTaskId),
          )
        }
      } catch (error) {
        // 后台事件不能打断画布拖拽/编辑；失败详情已写入 task runtime，这里记日志并留待面板重试。
        logger.warn(
          'apply background task result failed',
          projectId,
          clientTaskId,
          entry.kind,
          error,
        )
        if (options.isActive?.() ?? true) {
          setBackgroundWriteFailures((state) =>
            recordCanvasBackgroundWriteFailure(state, {
              clientTaskId,
              kind: entry.kind,
              error: describeCanvasBackgroundWriteError(error),
              status: 'failed',
              recordedAt: Date.now(),
            }),
          )
        }
      }
    },
    [projectId],
  )

  useEffect(() => {
    let active = true
    const isActive = () => active
    const unsubscribe = window.spark.on(
      'stream:canvas:media-task',
      (payload: CanvasMediaTaskStreamPayload) => {
        if (!active) return
        if (payload.projectId && payload.projectId !== projectId) return
        void applyBackgroundWrite({ kind: 'media', payload }, { isActive })
      },
    )
    // 文本任务（generate-text 后台模式）完成回写：结构与 media-task 对称，走 applyTextTaskResult。
    const unsubscribeText = window.spark.on(
      'stream:canvas:text-task',
      (payload: CanvasTextTaskStreamPayload) => {
        if (!active) return
        if (payload.projectId && payload.projectId !== projectId) return
        void applyBackgroundWrite({ kind: 'text', payload }, { isActive })
      },
    )
    return () => {
      active = false
      unsubscribe()
      unsubscribeText()
    }
  }, [projectId, applyBackgroundWrite])

  const retryBackgroundWrite = useCallback(
    (clientTaskId: string) => {
      const cached = backgroundWritePayloadsRef.current.get(clientTaskId)
      // 载荷只在本次会话内有效；不在了就无从重试，只能移除提示。
      if (!cached) {
        setBackgroundWriteFailures((state) =>
          resolveCanvasBackgroundWriteFailure(state, clientTaskId),
        )
        return
      }
      void applyBackgroundWrite(cached, { retry: true })
    },
    [applyBackgroundWrite],
  )

  const ignoreBackgroundWrite = useCallback((clientTaskId: string) => {
    backgroundWritePayloadsRef.current.delete(clientTaskId)
    setBackgroundWriteFailures((state) => resolveCanvasBackgroundWriteFailure(state, clientTaskId))
  }, [])

  const updateNodes = useCallback(
    async (nodes: CanvasNodeLayoutUpdate[]) => {
      setSnapshot((prev) => {
        if (!prev) return prev
        const result = applyCanvasNodeLayoutUpdates({
          nodes: prev.nodes,
          projectId,
          updates: nodes,
          updatedAt: new Date().toISOString(),
        })
        return result.changed ? { ...prev, nodes: result.nodes } : prev
      })
      await canvasApi.updateNodes(projectId, nodes)
    },
    [projectId],
  )

  const connectNodes = useCallback(
    async (input: { sourceNodeId: string; targetNodeId: string; type?: CanvasEdge['type'] }) => {
      await applyCanvasMutationSnapshot(canvasApi.connectNodes(projectId, input))
    },
    [applyCanvasMutationSnapshot, projectId],
  )

  const deleteEdges = useCallback(
    async (edgeIds: string[]) => {
      if (edgeIds.length === 0) return
      await applyCanvasMutationSnapshot(canvasApi.deleteEdges(projectId, edgeIds))
    },
    [applyCanvasMutationSnapshot, projectId],
  )

  const createTextNode = useCallback(
    async (input: {
      text: string
      x: number
      y: number
      kind?: 'text' | 'prompt'
      format?: 'plain' | 'markdown' | 'prompt'
      preservePreferredPosition?: boolean
    }) => {
      const current = snapshot
      if (!current) return
      const node = await canvasApi.createTextNode({
        projectId,
        boardId: current.board.id,
        ...input,
      })
      await applyCanvasMutationSnapshot(canvasApi.openSnapshot(projectId))
      return node
    },
    [applyCanvasMutationSnapshot, projectId, snapshot],
  )

  /**
   * 重新拉取快照并应用（P2 资产库）：容器直接经 canvasApi 写库（收藏 / 批量
   * 删除）后调用，等价于 store 内置方法的「调用 + applyCanvasMutationSnapshot」
   * 收尾，保证 usageCounts / 分类计数等派生数据随之刷新。
   */
  const refreshCanvasSnapshot = useCallback(async () => {
    await applyCanvasMutationSnapshot(canvasApi.openSnapshot(projectId))
  }, [applyCanvasMutationSnapshot, projectId])

  /** 上传图片到项目资产库（不创建节点），返回新 assetId */
  const uploadImageAsset = useCallback(
    async (file: File): Promise<string | null> => {
      const current = snapshot
      if (!current) return null
      const { readFileAsDataUrl, readImageDimensions } = await import('./canvas-safe-file')
      const dataUrl = await readFileAsDataUrl(file)
      const dimensions = await readImageDimensions(dataUrl)
      const saved = await window.spark.invoke('file:save-pasted-image', {
        dataUrl,
        mimeType: file.type,
        suggestedBaseName: file.name.replace(/\.[^.]+$/, ''),
        storageScope: 'canvas',
        ...(current.project.rootPath ? { projectRootPath: current.project.rootPath } : {}),
      })
      const asset = await canvasApi.createImageAsset({
        projectId,
        file,
        filePath: saved.filePath,
        imageWidth: dimensions.width,
        imageHeight: dimensions.height,
      })
      await applyCanvasMutationSnapshot(canvasApi.openSnapshot(projectId))
      return asset.id
    },
    [applyCanvasMutationSnapshot, projectId, snapshot],
  )

  const createImageNode = useCallback(
    async (input: {
      file: File
      filePath: string
      fileSize?: number
      x: number
      y: number
      width?: number
      height?: number
      imageWidth?: number
      imageHeight?: number
      preservePreferredPosition?: boolean
    }) => {
      const current = snapshot
      if (!current) return
      const node = await canvasApi.createImageNode({
        projectId,
        boardId: current.board.id,
        ...input,
      })
      await applyCanvasMutationSnapshot(canvasApi.openSnapshot(projectId))
      return node
    },
    [applyCanvasMutationSnapshot, projectId, snapshot],
  )

  /** 创建空图片节点（工厂菜单直接落位、后续上传填充；不建 asset）。 */
  const createEmptyImageNode = useCallback(
    async (input: {
      x: number
      y: number
      width?: number
      height?: number
      preservePreferredPosition?: boolean
    }) => {
      const current = snapshot
      if (!current) return
      const node = await canvasApi.createEmptyImageNode({
        projectId,
        boardId: current.board.id,
        ...input,
      })
      await applyCanvasMutationSnapshot(canvasApi.openSnapshot(projectId))
      return node
    },
    [applyCanvasMutationSnapshot, projectId, snapshot],
  )

  /** 创建空视频/音频节点（工厂菜单直接落位、后续上传填充；不建 asset）。 */
  const createEmptyMediaNode = useCallback(
    async (input: {
      kind: 'video' | 'audio'
      x: number
      y: number
      width?: number
      height?: number
      preservePreferredPosition?: boolean
    }) => {
      const current = snapshot
      if (!current) return
      const node = await canvasApi.createEmptyMediaNode({
        projectId,
        boardId: current.board.id,
        ...input,
      })
      await applyCanvasMutationSnapshot(canvasApi.openSnapshot(projectId))
      return node
    },
    [applyCanvasMutationSnapshot, projectId, snapshot],
  )

  /** 创建视频/音频节点（拖入外部媒体文件时使用），与 createImageNode 对称。 */
  const createMediaNode = useCallback(
    async (input: {
      kind: 'video' | 'audio'
      fileName: string
      fileMimeType?: string
      fileSize?: number
      filePath: string
      x: number
      y: number
      width?: number
      height?: number
      mediaWidth?: number
      mediaHeight?: number
      durationMs?: number
      preservePreferredPosition?: boolean
    }) => {
      const current = snapshot
      if (!current) return
      const node = await canvasApi.createMediaNode({
        projectId,
        boardId: current.board.id,
        ...input,
      })
      await applyCanvasMutationSnapshot(canvasApi.openSnapshot(projectId))
      return node
    },
    [applyCanvasMutationSnapshot, projectId, snapshot],
  )

  const createProviderFileNode = useCallback(
    async (input: CanvasProviderFileNodeInput) => {
      const current = snapshot
      if (!current) return
      const node = await canvasApi.createProviderFileNode({
        projectId,
        boardId: current.board.id,
        ...input,
      })
      await applyCanvasMutationSnapshot(canvasApi.openSnapshot(projectId))
      return node
    },
    [applyCanvasMutationSnapshot, projectId, snapshot],
  )

  const createGroupNode = useCallback(
    async (nodeIds: string[]) => {
      const nextSnapshot = await canvasApi.createGroupNode(projectId, nodeIds)
      return applyCanvasMutationSnapshot(Promise.resolve(nextSnapshot))
    },
    [applyCanvasMutationSnapshot, projectId],
  )

  const dissolveGroupNode = useCallback(
    async (groupId: string) => {
      await applyCanvasMutationSnapshot(canvasApi.dissolveGroupNode(projectId, groupId))
    },
    [applyCanvasMutationSnapshot, projectId],
  )

  const addNodesToGroup = useCallback(
    async (groupId: string, nodeIds: string[]) => {
      await applyCanvasMutationSnapshot(canvasApi.addNodesToGroup(projectId, groupId, nodeIds))
    },
    [applyCanvasMutationSnapshot, projectId],
  )

  const removeNodesFromGroup = useCallback(
    async (nodeIds: string[]) => {
      await applyCanvasMutationSnapshot(canvasApi.removeNodesFromGroup(projectId, nodeIds))
    },
    [applyCanvasMutationSnapshot, projectId],
  )

  const deleteNodes = useCallback(
    async (nodeIds: string[]) => {
      await canvasApi.deleteNodes(projectId, nodeIds)
      await applyCanvasMutationSnapshot(canvasApi.openSnapshot(projectId))
    },
    [applyCanvasMutationSnapshot, projectId],
  )

  const deleteOperationOutputs = useCallback(
    async (input: Parameters<typeof canvasApi.deleteOperationOutputs>[1]) => {
      const { snapshot: next, result } = await canvasApi.deleteOperationOutputs(projectId, input)
      await applyCanvasMutationSnapshot(Promise.resolve(next))
      return result
    },
    [applyCanvasMutationSnapshot, projectId],
  )

  const duplicateNodes = useCallback(
    async (nodeIds: string[]) => {
      await applyCanvasMutationSnapshot(canvasApi.duplicateNodes(projectId, nodeIds))
    },
    [applyCanvasMutationSnapshot, projectId],
  )

  const patchNodes = useCallback(
    async (nodeIds: string[], patch: Parameters<typeof canvasApi.patchNodes>[2]) => {
      await applyCanvasMutationSnapshot(canvasApi.patchNodes(projectId, nodeIds, patch))
    },
    [applyCanvasMutationSnapshot, projectId],
  )

  const updateNodeData = useCallback(
    async (nodeId: string, data: Parameters<typeof canvasApi.updateNodeData>[2]) => {
      await applyCanvasMutationSnapshot(canvasApi.updateNodeData(projectId, nodeId, data))
    },
    [applyCanvasMutationSnapshot, projectId],
  )

  const updateNode = useCallback(
    async (nodeId: string, patch: Parameters<typeof canvasApi.updateNode>[2]) => {
      await applyCanvasMutationSnapshot(canvasApi.updateNode(projectId, nodeId, patch))
    },
    [applyCanvasMutationSnapshot, projectId],
  )

  const updateManyNodeData = useCallback(
    async (
      updates: Array<{ nodeId: string; data: Parameters<typeof canvasApi.updateNodeData>[2] }>,
    ) => {
      return applyCanvasMutationSnapshot(canvasApi.updateManyNodeData(projectId, updates))
    },
    [applyCanvasMutationSnapshot, projectId],
  )

  const updateProjectSettings = useCallback(
    async (settings: CanvasProjectSettings) => {
      await applyCanvasMutationSnapshot(canvasApi.updateProjectSettings(projectId, settings))
    },
    [applyCanvasMutationSnapshot, projectId],
  )

  const createTask = useCallback(
    async (
      request: Omit<CreateCanvasTaskRequest, 'boardId'> & {
        inputFiles?: CanvasMediaTaskInputFile[]
      },
    ) => {
      const current = snapshot
      if (!current) return
      const existingTaskIds = new Set(current.tasks.map((task) => task.id))
      let next: CanvasSnapshot
      // 云媒体走平台 adapter，文本走模型，本地深度视频转换走受管本地推理器。
      const executionMethod = resolveCanvasTaskExecutionMethod(request.operation)
      if (executionMethod === 'cloud_media') {
        next = await applyTaskSnapshot(
          canvasApi.createMediaTask(projectId, { ...request, boardId: current.board.id }),
        )
      } else if (executionMethod === 'text') {
        next = await applyTaskSnapshot(
          canvasApi.createTextTask(projectId, { ...request, boardId: current.board.id }),
        )
      } else if (executionMethod === 'local_depth') {
        next = await applyTaskSnapshot(
          canvasApi.createLocalDepthTask(projectId, { ...request, boardId: current.board.id }),
        )
      } else {
        next = await applyTaskSnapshot(
          canvasApi.createTask(projectId, { ...request, boardId: current.board.id }),
        )
      }
      return next.tasks.find(
        (task) => !existingTaskIds.has(task.id) && task.operation === request.operation,
      )
    },
    [applyTaskSnapshot, projectId, snapshot],
  )

  const cancelTask = useCallback(
    async (taskId: string) => {
      await applyTaskSnapshot(canvasApi.cancelTask(projectId, taskId))
    },
    [applyTaskSnapshot, projectId],
  )

  /**
   * 按 id 直接删除任务记录（任意状态）。
   *
   * 用于清理孤儿任务（承载节点已删、runtime 失效，cancelTask 无法终止）等无法走正常
   * cancel 流程的残留记录。底层 deleteTasks 不校验状态、不通知 runtime，仅从库移除。
   */
  const deleteTasks = useCallback(
    async (taskIds: string[]) => {
      if (taskIds.length === 0) return
      await canvasApi.deleteTasks(projectId, taskIds)
      return await applyCanvasMutationSnapshot(canvasApi.openSnapshot(projectId))
    },
    [applyCanvasMutationSnapshot, projectId],
  )

  /**
   * 批量清理画布任务，供任务队列头部「全部取消 / 清空失败」使用。
   *
   * - scope='active'：取消所有运行中（pending/running）任务。这些任务仍占用 runtime，
   *   必须逐个走 cancelTask（通知平台 adapter 中断 media 请求 + 标记 cancelled），
   *   记录保留在队列里作为历史，不删除。串行执行避免并发写库竞态，
   *   单个失败不阻塞其余任务。
   * - scope='failed'：清理已结束（failed/cancelled）任务记录。无产物记录直接删除；
   *   仍有关联产物的记录由 deleteTasks 恢复为 completed 并保留。
   *
   * 注意：孤儿任务（运行中但承载节点已删）不在本方法处理——它们 cancelTask 无法终止，
   * 改由 deleteTasks(taskIds) 单独删除，UI 通过 onDeleteTasks 触发。
   *
   * scope 互斥：active 只取消不删记录，failed 不取消运行时。
   */
  const clearTasks = useCallback(
    async (scope: 'active' | 'failed') => {
      if (!snapshot) return
      if (scope === 'active') {
        const activeTasks = snapshot.tasks.filter(isCanvasTaskActive)
        for (const task of activeTasks) {
          try {
            await applyTaskSnapshot(canvasApi.cancelTask(projectId, task.id))
          } catch {
            // 单个任务取消失败不阻塞其余任务。
          }
        }
        return
      }
      // scope === 'failed'
      const endedTaskIds = snapshot.tasks
        .filter((task) => task.status === 'failed' || task.status === 'cancelled')
        .map((task) => task.id)
      if (endedTaskIds.length === 0) return
      await canvasApi.deleteTasks(projectId, endedTaskIds)
      await applyCanvasMutationSnapshot(canvasApi.openSnapshot(projectId))
    },
    [applyCanvasMutationSnapshot, applyTaskSnapshot, projectId, snapshot],
  )

  // ─── 多 board 操作（文档 §7.1）──────────────────────────────────────────
  const createBoard = useCallback(
    async (input?: { name?: string; templateId?: string | null }) => {
      await applyCanvasMutationSnapshot(canvasApi.createBoard(projectId, input))
    },
    [applyCanvasMutationSnapshot, projectId],
  )

  const renameBoard = useCallback(
    async (boardId: string, name: string) => {
      await applyCanvasMutationSnapshot(canvasApi.renameBoard(projectId, boardId, name))
    },
    [applyCanvasMutationSnapshot, projectId],
  )

  const deleteBoard = useCallback(
    async (boardId: string) => {
      await applyCanvasMutationSnapshot(canvasApi.deleteBoard(projectId, boardId))
    },
    [applyCanvasMutationSnapshot, projectId],
  )

  const duplicateBoard = useCallback(
    async (boardId: string, name?: string) => {
      await applyCanvasMutationSnapshot(canvasApi.duplicateBoard(projectId, boardId, name))
    },
    [applyCanvasMutationSnapshot, projectId],
  )

  /** 切换激活 board：保存当前 viewport 后切换（文档 §7.1 注意点） */
  const switchBoard = useCallback(
    async (boardId: string, viewport?: CanvasBoard['viewport']) => {
      const current = snapshot
      // 先持久化当前 board 的 viewport
      if (current && viewport) {
        await canvasApi.updateViewport(projectId, viewport, current.board.id)
      }
      setSnapshot(await canvasApi.setActiveBoard(projectId, boardId))
    },
    [projectId, snapshot],
  )

  const reorderBoards = useCallback(
    async (orderedBoardIds: string[]) => {
      await applyCanvasMutationSnapshot(canvasApi.reorderBoards(projectId, orderedBoardIds))
    },
    [applyCanvasMutationSnapshot, projectId],
  )

  const setBoardCover = useCallback(
    async (boardId: string, coverAssetId: string | null) => {
      await applyCanvasMutationSnapshot(canvasApi.setBoardCover(projectId, boardId, coverAssetId))
    },
    [applyCanvasMutationSnapshot, projectId],
  )

  const setDefaultBoard = useCallback(
    async (boardId: string) => {
      await applyCanvasMutationSnapshot(canvasApi.setDefaultBoard(projectId, boardId))
    },
    [applyCanvasMutationSnapshot, projectId],
  )

  const copyNodesToBoard = useCallback(
    async (nodeIds: string[], targetBoardId: string) => {
      await applyCanvasMutationSnapshot(
        canvasApi.copyNodesToBoard(projectId, nodeIds, targetBoardId),
      )
    },
    [applyCanvasMutationSnapshot, projectId],
  )

  // ─── 资产 → board（文档 §7.2）───────────────────────────────────────────
  const insertAsset = useCallback(
    async (input: {
      assetId: string
      boardId: string
      x: number
      y: number
      preservePreferredPosition?: boolean
    }) => {
      const node = await canvasApi.insertAssetToBoard({ projectId, ...input })
      if (node) await applyTaskSnapshot(canvasApi.openSnapshot(projectId))
      return node
    },
    [applyTaskSnapshot, projectId],
  )

  /** 应用模板：在指定 board 的指定位置生成节点组合（文档 §7.8） */
  const applyTemplate = useCallback(
    async (input: {
      boardId: string
      originX: number
      originY: number
      nodes: Array<{
        ref: string
        type: import('./canvas.types').CanvasNodeType
        title?: string
        x: number
        y: number
        width?: number
        height?: number
        data?: Partial<import('./canvas.types').CanvasNodeData>
      }>
      edges?: Array<{
        from: string
        to: string
        type?: import('./canvas.types').CanvasEdgeType
        sourceHandle?: string
        targetHandle?: string
      }>
    }) => {
      return applyCanvasMutationSnapshot(canvasApi.applyTemplate({ projectId, ...input }))
    },
    [applyCanvasMutationSnapshot, projectId],
  )

  const materializeWorkflow = useCallback(
    async (input: {
      boardId: string
      originX: number
      originY: number
      workflowPackage: CanvasWorkflowPackage
    }) => {
      const blueprint = buildCanvasWorkflowTemplateBlueprint(input.workflowPackage)
      return applyCanvasMutationSnapshot(
        canvasApi.applyTemplate({
          projectId,
          boardId: input.boardId,
          originX: input.originX,
          originY: input.originY,
          nodes: blueprint.nodes,
          edges: blueprint.edges,
        }),
      )
    },
    [applyCanvasMutationSnapshot, projectId],
  )

  /** 局部更新项目扩展元数据（影视等行业模式，文档 §7.10） */
  const updateProjectMetadata = useCallback(
    async (patch: Record<string, unknown>) => {
      await applyCanvasMutationSnapshot(canvasApi.updateProjectMetadata(projectId, patch))
    },
    [applyCanvasMutationSnapshot, projectId],
  )

  // ─── 影视公用资产（文档 §7.10）─────────────────────────────────────────
  const createFilmAsset = useCallback(
    async (input: import('./canvasFilmAssets').CreateFilmAssetInput) => {
      const asset = await canvasApi.createFilmAsset(projectId, input)
      await applyCanvasMutationSnapshot(canvasApi.openSnapshot(projectId))
      return asset
    },
    [applyCanvasMutationSnapshot, projectId],
  )

  /** 批量导入文稿（整篇 + 逐章）：单次事务，避免逐章重渲染卡死 */
  const importManuscript = useCallback(
    async (input: Parameters<typeof canvasApi.importManuscript>[1]) => {
      await applyCanvasMutationSnapshot(canvasApi.importManuscript(projectId, input))
    },
    [applyCanvasMutationSnapshot, projectId],
  )

  /** 删除整部文稿：级联删除全部章节，返回删除的章节数 */
  const deleteManuscript = useCallback(
    async (manuscriptAssetId: string, options?: { hardDelete?: boolean }) => {
      const { snapshot: next, deletedChapters } = await canvasApi.deleteManuscript(
        projectId,
        manuscriptAssetId,
        options,
      )
      await applyCanvasMutationSnapshot(Promise.resolve(next))
      return deletedChapters
    },
    [applyCanvasMutationSnapshot, projectId],
  )

  const updateFilmAsset = useCallback(
    async (assetId: string, patch: Parameters<typeof canvasApi.updateFilmAsset>[2]) => {
      await applyCanvasMutationSnapshot(canvasApi.updateFilmAsset(projectId, assetId, patch))
    },
    [applyCanvasMutationSnapshot, projectId],
  )

  const deleteFilmAsset = useCallback(
    async (assetId: string, options?: { hardDelete?: boolean }) => {
      await applyCanvasMutationSnapshot(canvasApi.deleteFilmAsset(projectId, assetId, options))
    },
    [applyCanvasMutationSnapshot, projectId],
  )

  /**
   * 批量删除资产（assetLibrary 缺陷 4）：单次遍历移除 + 级联软删引用节点 +
   * 源文件清理单次 IPC。供资产管理面板批量删除入口使用，替换逐资产串行
   * deleteFilmAsset 的 N+1 链路。
   */
  const batchDeleteFilmAssets = useCallback(
    async (assetIds: string[], options?: { hardDelete?: boolean }) => {
      if (assetIds.length === 0) return
      const result = await canvasApi.batchDeleteFilmAssets(projectId, assetIds, options)
      await applyCanvasMutationSnapshot(canvasApi.openSnapshot(projectId))
      return result
    },
    [applyCanvasMutationSnapshot, projectId],
  )

  /** 查询资源被谁引用（分镜片段 + 画布节点） */
  const getFilmAssetUsage = useCallback(
    (assetId: string) => canvasApi.getFilmAssetUsage(projectId, assetId),
    [projectId],
  )

  // ─── 分镜分组（存 project.metadata.film.shotGroups）─────────────────────
  const createShotGroup = useCallback(
    async (input: { name: string; description?: string }) => {
      const result = await canvasApi.createShotGroup(projectId, input)
      await applyCanvasMutationSnapshot(canvasApi.openSnapshot(projectId))
      const created = result.shotGroups[result.shotGroups.length - 1]
      if (!created) throw new Error('分镜分组创建失败')
      return created
    },
    [applyCanvasMutationSnapshot, projectId],
  )

  const updateShotGroup = useCallback(
    async (groupId: string, patch: { name?: string; description?: string }) => {
      await canvasApi.updateShotGroup(projectId, groupId, patch)
      await applyCanvasMutationSnapshot(canvasApi.openSnapshot(projectId))
    },
    [applyCanvasMutationSnapshot, projectId],
  )

  const deleteShotGroup = useCallback(
    async (groupId: string) => {
      await canvasApi.deleteShotGroup(projectId, groupId)
      await applyCanvasMutationSnapshot(canvasApi.openSnapshot(projectId))
    },
    [applyCanvasMutationSnapshot, projectId],
  )

  const createShotSegment = useCallback(
    async (
      groupId: string,
      input: Partial<import('./canvasFilmAssets').ShotSegment> & { title: string },
    ) => {
      const result = await canvasApi.createShotSegment(projectId, groupId, input)
      await applyCanvasMutationSnapshot(canvasApi.openSnapshot(projectId))
      const created = result.shotGroups.find((group) => group.id === groupId)?.segments.at(-1)
      if (!created) throw new Error('分镜片段创建失败')
      return created
    },
    [applyCanvasMutationSnapshot, projectId],
  )

  const updateShotSegment = useCallback(
    async (
      groupId: string,
      segmentId: string,
      patch: Partial<import('./canvasFilmAssets').ShotSegment>,
    ) => {
      await canvasApi.updateShotSegment(projectId, groupId, segmentId, patch)
      await applyCanvasMutationSnapshot(canvasApi.openSnapshot(projectId))
    },
    [applyCanvasMutationSnapshot, projectId],
  )

  const deleteShotSegment = useCallback(
    async (groupId: string, segmentId: string) => {
      await canvasApi.deleteShotSegment(projectId, groupId, segmentId)
      await applyCanvasMutationSnapshot(canvasApi.openSnapshot(projectId))
    },
    [applyCanvasMutationSnapshot, projectId],
  )

  const splitShotSegment = useCallback(
    async (
      groupId: string,
      segmentId: string,
      parts: Parameters<typeof canvasApi.splitShotSegment>[3],
    ) => {
      await canvasApi.splitShotSegment(projectId, groupId, segmentId, parts)
      await applyCanvasMutationSnapshot(canvasApi.openSnapshot(projectId))
    },
    [applyCanvasMutationSnapshot, projectId],
  )

  // ─── 操作节点（文档：AI 操作按类型分拆）─────────────────────────────────
  const createOperationNode = useCallback(
    async (input: {
      boardId: string
      operation: import('./canvas.types').CanvasOperationType
      inputNodeIds: string[]
      x: number
      y: number
      title?: string
      message?: string
      prompt?: string
      systemPrompt?: string
      negativePrompt?: string
      modelParams?: Record<string, unknown>
      agentId?: string
      providerProfileId?: string
      manifestId?: string
      modelId?: string
      inputBindings?: CanvasInputBinding[]
      taskPipelineRole?: CreateCanvasTaskRequest['taskPipelineRole']
      outputPipelineRole?: CreateCanvasTaskRequest['outputPipelineRole']
      outputTitle?: CreateCanvasTaskRequest['outputTitle']
      shotScriptConfig?: ShotScriptConfig
      preservePreferredPosition?: boolean
      autoPlaceAfterInputs?: boolean
    }) => {
      const next = await canvasApi.createOperationNode({ projectId, ...input })
      return applyTaskSnapshot(Promise.resolve(next))
    },
    [applyTaskSnapshot, projectId],
  )

  const retryOperationNode = useCallback(
    async (
      nodeId: string,
      options?: {
        sourceTaskId?: string
        runtimeSource?: 'current-node' | 'original-task'
      },
    ) => {
      await applyTaskSnapshot(canvasApi.retryOperationNode(projectId, nodeId, options))
    },
    [applyTaskSnapshot, projectId],
  )
  const repollMediaTask = useCallback(
    async (taskId: string) => {
      await applyTaskSnapshot(canvasApi.repollMediaTask(projectId, taskId))
    },
    [applyTaskSnapshot, projectId],
  )
  const runOperationNode = useCallback(
    async (
      nodeId: string,
      params: {
        prompt: string
        negativePrompt?: string
        inputNodeIds?: string[]
        inputAssetIds?: string[]
        inputFiles?: CanvasMediaTaskInputFile[]
        agentId?: string
        providerProfileId?: string
        manifestId?: string
        modelId?: string
        reasoningEffort?: SessionReasoningEffort
        modelParams?: Record<string, unknown>
        skipParameterValidation?: boolean
        skillIds?: string[]
        userPrompt?: string
        shotScriptConfig?: ShotScriptConfig
      } & CanvasPromptTaskFields,
    ) => {
      return applyTaskSnapshot(canvasApi.runOperationNode(projectId, nodeId, params))
    },
    [applyTaskSnapshot, projectId],
  )

  const undoCanvasChange = useCallback(async () => {
    if (historyBusy) return
    const previous = undoStackRef.current.pop()
    const current = lastRecordedSnapshotRef.current
    if (!previous || !current) return
    setHistoryBusy(true)
    try {
      redoStackRef.current.push(current)
      restoringHistoryRef.current = true
      setSnapshot(await canvasApi.restoreBoardSnapshot(projectId, previous.snapshot))
      setHistoryVersion((version) => version + 1)
    } catch (error) {
      undoStackRef.current.push(previous)
      redoStackRef.current = redoStackRef.current.filter((entry) => entry !== current)
      restoringHistoryRef.current = false
      throw error
    } finally {
      setHistoryBusy(false)
    }
  }, [historyBusy, projectId])

  const redoCanvasChange = useCallback(async () => {
    if (historyBusy) return
    const next = redoStackRef.current.pop()
    const current = lastRecordedSnapshotRef.current
    if (!next || !current) return
    setHistoryBusy(true)
    try {
      undoStackRef.current.push(current)
      restoringHistoryRef.current = true
      setSnapshot(await canvasApi.restoreBoardSnapshot(projectId, next.snapshot))
      setHistoryVersion((version) => version + 1)
    } catch (error) {
      redoStackRef.current.push(next)
      undoStackRef.current = undoStackRef.current.filter((entry) => entry !== current)
      restoringHistoryRef.current = false
      throw error
    } finally {
      setHistoryBusy(false)
    }
  }, [historyBusy, projectId])

  const createCanvasHistoryCheckpoint = useCallback((): string | null => {
    if (!snapshot) return null
    const checkpointId =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `canvas-checkpoint-${Date.now()}-${Math.random().toString(36).slice(2)}`
    agentTurnCheckpointsRef.current.set(checkpointId, createCanvasHistoryEntry(snapshot))
    while (agentTurnCheckpointsRef.current.size > 20) {
      const oldest = agentTurnCheckpointsRef.current.keys().next().value
      if (oldest == null) break
      agentTurnCheckpointsRef.current.delete(oldest)
    }
    return checkpointId
  }, [snapshot])

  const restoreCanvasHistoryCheckpoint = useCallback(
    async (checkpointId: string) => {
      if (historyBusy) throw new Error('画布历史正在更新，请稍后重试')
      const checkpoint = agentTurnCheckpointsRef.current.get(checkpointId)
      if (!checkpoint) throw new Error('本轮画布快照已过期，无法撤销')
      const current = lastRecordedSnapshotRef.current
      setHistoryBusy(true)
      try {
        if (current) redoStackRef.current.push(current)
        restoringHistoryRef.current = true
        setSnapshot(await canvasApi.restoreBoardSnapshot(projectId, checkpoint.snapshot))
        agentTurnCheckpointsRef.current.delete(checkpointId)
        setHistoryVersion((version) => version + 1)
      } catch (error) {
        if (current)
          redoStackRef.current = redoStackRef.current.filter((entry) => entry !== current)
        restoringHistoryRef.current = false
        throw error
      } finally {
        setHistoryBusy(false)
      }
    },
    [historyBusy, projectId],
  )

  const hasCanvasHistoryCheckpoint = useCallback(
    (checkpointId: string) => agentTurnCheckpointsRef.current.has(checkpointId),
    [],
  )

  const canUndo = useMemo(
    () => !historyBusy && undoStackRef.current.length > 0,
    [historyBusy, historyVersion],
  )
  const canRedo = useMemo(
    () => !historyBusy && redoStackRef.current.length > 0,
    [historyBusy, historyVersion],
  )

  return {
    snapshot,
    loading,
    canUndo,
    canRedo,
    undoCanvasChange,
    redoCanvasChange,
    backgroundWriteFailures,
    retryBackgroundWrite,
    ignoreBackgroundWrite,
    createCanvasHistoryCheckpoint,
    restoreCanvasHistoryCheckpoint,
    hasCanvasHistoryCheckpoint,
    refresh,
    refreshTaskSnapshot,
    updateNodes,
    connectNodes,
    deleteEdges,
    createTextNode,
    createImageNode,
    createEmptyImageNode,
    createEmptyMediaNode,
    createMediaNode,
    createProviderFileNode,
    uploadImageAsset,
    refreshCanvasSnapshot,
    createGroupNode,
    dissolveGroupNode,
    addNodesToGroup,
    removeNodesFromGroup,
    deleteNodes,
    deleteOperationOutputs,
    duplicateNodes,
    patchNodes,
    updateNode,
    updateNodeData,
    updateManyNodeData,
    updateProjectSettings,
    createTask,
    cancelTask,
    clearTasks,
    deleteTasks,
    // board 管理
    createBoard,
    renameBoard,
    deleteBoard,
    duplicateBoard,
    switchBoard,
    reorderBoards,
    setBoardCover,
    setDefaultBoard,
    copyNodesToBoard,
    // 资产
    insertAsset,
    // 模板
    applyTemplate,
    materializeWorkflow,
    // 项目元数据（影视等行业模式）
    updateProjectMetadata,
    // 影视公用资产
    createFilmAsset,
    importManuscript,
    deleteManuscript,
    updateFilmAsset,
    deleteFilmAsset,
    batchDeleteFilmAssets,
    getFilmAssetUsage,
    // 分镜分组
    createShotGroup,
    updateShotGroup,
    deleteShotGroup,
    createShotSegment,
    updateShotSegment,
    deleteShotSegment,
    splitShotSegment,
    // 操作节点
    createOperationNode,
    retryOperationNode,
    repollMediaTask,
    runOperationNode,
  }
}

/**
 * 画布工作区 UI 状态（文档 §8.5）：右侧 tab、
 * 资产选择/视图模式。这些是纯 UI 状态，不进持久化热存储
 * （需要会话恢复时再写 snapshot.uiState）。
 */
export function useCanvasWorkspaceUi(initial?: { rightPanelTab?: CanvasRightPanelTab }) {
  const [rightPanelTab, setRightPanelTab] = useState<CanvasRightPanelTab>(
    initial?.rightPanelTab ?? 'inspector',
  )
  const [assetViewMode, setAssetViewMode] = useState<'list' | 'grid'>('list')
  const [selectedAssetIds, setSelectedAssetIds] = useState<string[]>([])

  return {
    rightPanelTab,
    setRightPanelTab,
    assetViewMode,
    setAssetViewMode,
    selectedAssetIds,
    setSelectedAssetIds,
  }
}
