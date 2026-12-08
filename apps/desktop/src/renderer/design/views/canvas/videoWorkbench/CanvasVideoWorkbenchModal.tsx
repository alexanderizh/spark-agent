/**
 * CanvasVideoWorkbenchModal — 画布视频处理工作台（全屏 Modal）。
 *
 * 布局：左侧视频预览 + 时间线，右侧关键帧面板 + 提取控制。
 *
 * 数据流：
 *   - 从 node.data.videoWorkbench 读取持久化状态（probeInfo / keyframes / config）
 *   - 用户操作时本地 draft 更新，关键变更通过 onSave 回写画布节点
 *   - ffmpeg 操作走 IPC（video:probe / video:process），进度订阅 stream:video:process-progress
 *
 * 挂载范式参考 stage3d/CanvasDirectorStage3DModal（自定义 overlay + open 控制）。
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactElement } from 'react'
import { Button, Dropdown, Modal, Segmented, message } from 'antd'
import type { MenuProps } from 'antd'
import { createLogger, normalizeEduAssetUrl } from '@spark/shared'
import { encodeToSafeFileUrl } from '../canvas-safe-file'
import { translate, useI18n } from '../../../i18n'

const VIDEO_WORKBENCH_TITLE_PREFIX = /^视频工作台\s*[—-]?\s*/ // i18n-exempt-line: 匹配节点标题前缀，非 UI 文案
import { resolveVideoWorkbenchDiskPath as resolveDiskPath } from './videoWorkbenchPath'
import type {
  FfmpegInstallProgress,
  VideoProcessRequest,
  VideoProcessResponse,
} from '@spark/protocol'
import { Icons } from '../../../Icons'
import type { CanvasNode, CanvasTaskStatus } from '../canvas.types'
import {
  formatTimestamp,
  type KeyframeStrategy,
  type VideoProbeInfo,
  type VideoWorkbenchData,
  type WorkbenchCanvasMaterialization,
  type WorkbenchKeyframe,
  type WorkbenchOutput,
} from './videoWorkbench.types'
import { VideoWorkbenchFramePanel } from './VideoWorkbenchFramePanel'
import { VideoWorkbenchEditPanel } from './VideoWorkbenchEditPanel'
import { VideoWorkbenchResourcePanel } from './VideoWorkbenchResourcePanel'
import { VideoWorkbenchOutputPanel } from './VideoWorkbenchOutputPanel'
import type { ThumbnailMeta } from './VideoWorkbenchResourceThumb'
import { VideoWorkbenchResourcePicker } from './VideoWorkbenchResourcePicker'
import { useVideoWorkbenchPlayback } from './useVideoWorkbenchPlayback'
import { VideoCropOverlay } from './VideoCropOverlay'
import {
  DEFAULT_VIDEO_CROP_RECT,
  videoCropRectToPixels,
  type VideoCropRect,
} from './videoCropModel'
import { backfillResourceMetadata, mergeResources } from './resourcePanelUtils'
import type { TrackClip, WorkbenchResource } from './videoWorkbench.types'
import {
  createDefaultVideoWorkbenchProject,
  type VideoWorkbenchProjectV2,
  type VideoWorkbenchResourceV2,
} from './model/projectTypes'
import { useVideoWorkbenchProjectSession } from './model/useVideoWorkbenchProjectSession'
import {
  describeVideoWorkbenchExportScope,
  materializeVideoWorkbenchMainTrack,
  removeVideoWorkbenchIntermediates,
} from './model/trackExport'
import { videoWorkbenchClipToLegacyTrackClip } from './model/projectLegacyAdapter'
import {
  createVideoWorkbenchClipForResource,
  createVideoWorkbenchEntityId,
  createVideoWorkbenchTrack,
  findDefaultVideoWorkbenchTrackForResource,
  resolveVideoWorkbenchTrackAppendTime,
} from './model/timelineEditing'
import { findVideoWorkbenchClip } from './model/trackRules'
import {
  backfillVideoWorkbenchProjectResourceMetadata,
  repairVideoWorkbenchSourcePlaceholderClips,
} from './model/resourceMetadata'
import { resolveVideoWorkbenchClipTiming } from './model/timelineMath'
import {
  reconcileVideoWorkbenchResourceMissing,
  resolveVideoWorkbenchTaskStatusByResourceId,
  syncVideoWorkbenchSourceResource,
} from './model/sourceResourceSync'
import { VideoWorkbenchMultiTrackTimeline } from './timeline/VideoWorkbenchMultiTrackTimeline'
import './videoWorkbench.less'

/** macOS 无边框窗口红绿灯安全区 */
const isPlatformDarwin = typeof window !== 'undefined' && window.spark?.platform === 'darwin'

const logger = createLogger('canvas-video-workbench')

/** 生成短 uuid（requestId 用） */
function shortId(): string {
  return Math.random().toString(36).slice(2, 10)
}

/** 播放速率档位（含慢放 0.25x / 0.5x），显示为 "0.25x" 样式 */
const PLAYBACK_RATES = [0.25, 0.5, 1, 2] as const

function formatPlaybackRate(rate: number): string {
  return `${rate}x`
}

function prependWorkbenchOutput(
  draft: VideoWorkbenchData,
  output: WorkbenchOutput,
): VideoWorkbenchData {
  return {
    ...draft,
    outputs: [output, ...draft.outputs].slice(0, 20),
    activeTab: 'output',
  }
}

/**
 * 把 node.data.url（可能是 safe-file:// 编码 URL 或原始路径）解码为磁盘绝对路径。
 * ffmpeg 需要磁盘路径，不能接受 safe-file:// URL。
 * 解码逻辑与 CanvasWorkspaceView.decodeSafeFileUrl 一致。
 */
/** 画布上可选作源视频的节点（从画布选择用） */
interface CanvasVideoOption {
  id: string
  title: string
  url: string
  thumbnailUrl?: string
}

/** 父级支持的"从画布选择资源"输入（含图片 + 视频） */
export interface CanvasResourceOption {
  id: string
  title: string
  url: string
  kind: 'video' | 'image' | 'audio'
  thumbnailUrl?: string
  durationSec?: number
  width?: number
  height?: number
  fileSize?: number
}

/** 资源面板可接收的本地文件（父级在文件选择器回调中解析后传入） */
export interface LocalResourceFile {
  path: string
  name: string
  kind: 'video' | 'image' | 'audio'
  url: string
  thumbnailUrl?: string
  durationSec?: number
  width?: number
  height?: number
  fileSize?: number
}

interface Props {
  node: CanvasNode | null
  open: boolean
  onClose: () => void
  onSave: (data: VideoWorkbenchProjectV2) => Promise<void>
  /** 把关键帧导出为画布图片节点 */
  onExportKeyframes?: (
    frames: WorkbenchKeyframe[],
    sourceNodeId: string,
  ) => Promise<WorkbenchKeyframe[] | undefined>
  /** 添加/切换源视频（文件选择器 → 落盘 → 写回 node.data.url） */
  onAddVideo?: () => Promise<void>
  /** 从画布选择视频作为源（传入画布视频节点的 url） */
  onSelectVideo?: (url: string) => Promise<void>
  /** 画布上可用的视频节点列表（从画布选择用） */
  videoNodes?: CanvasVideoOption[]
  /** 资源面板：从本机添加（父级弹出文件选择器，把解析后的资源列表传回） */
  onAddLocalResources?: () => Promise<LocalResourceFile[]>
  /** 资源面板：从画布选择资源（父级弹出画布选择 UI，把选中资源传回） */
  onPickCanvasResources?: () => Promise<CanvasResourceOption[]>
  /** 资源面板：按上级连线自动收集上游节点首选产物（父级实现，传入一个已收集好的资源列表） */
  onCollectUpstream?: () => Promise<CanvasResourceOption[]>
  onMaterializeOutput?: (
    output: WorkbenchOutput,
    mode: 'add' | 'replace',
  ) => Promise<WorkbenchCanvasMaterialization | undefined>
  /**
   * 画布节点 id → 任务状态（父级随画布快照刷新）。
   * 用于：① 时间线 clip 同步显示上游任务 running/failed 状态；
   * ② 节点被删除后把引用它的 canvas:/upstream: 资源标记为 missing（reconcile）。
   */
  taskStatusByNodeId?: ReadonlyMap<string, CanvasTaskStatus | undefined>
}

function canvasResourceOptionToWorkbenchResource(
  r: CanvasResourceOption,
  source: 'upstream' | 'canvas',
): WorkbenchResource {
  const base: WorkbenchResource = {
    id: `${source}:${r.id}`,
    source,
    kind: r.kind,
    title: r.title,
    url: r.url,
    originPath: resolveDiskPath(r.url),
    importedAt: Date.now(),
  }
  return {
    ...base,
    ...(r.thumbnailUrl !== undefined ? { thumbnailUrl: r.thumbnailUrl } : {}),
    ...(r.durationSec !== undefined ? { durationSec: r.durationSec } : {}),
    ...(r.width !== undefined ? { width: r.width } : {}),
    ...(r.height !== undefined ? { height: r.height } : {}),
    ...(r.fileSize !== undefined ? { fileSize: r.fileSize } : {}),
  }
}

function localResourceFileToWorkbenchResource(f: LocalResourceFile): WorkbenchResource {
  const base: WorkbenchResource = {
    id: `local:${f.path}`,
    source: 'local',
    kind: f.kind,
    title: f.name,
    url: f.url,
    originPath: f.path,
    importedAt: Date.now(),
  }
  return {
    ...base,
    ...(f.thumbnailUrl !== undefined ? { thumbnailUrl: f.thumbnailUrl } : {}),
    ...(f.durationSec !== undefined ? { durationSec: f.durationSec } : {}),
    ...(f.width !== undefined ? { width: f.width } : {}),
    ...(f.height !== undefined ? { height: f.height } : {}),
    ...(f.fileSize !== undefined ? { fileSize: f.fileSize } : {}),
  }
}

export function CanvasVideoWorkbenchModal({
  node,
  open,
  onClose,
  onSave,
  onExportKeyframes,
  onAddVideo,
  onSelectVideo,
  videoNodes,
  onAddLocalResources,
  onPickCanvasResources,
  onCollectUpstream,
  onMaterializeOutput,
  taskStatusByNodeId,
}: Props): ReactElement | null {
  // 本文件使用非响应式 translate()：顶层订阅语言变化，保证切换语言后整树重渲染。
  useI18n()
  // V2 是唯一编辑与持久化状态源；旧面板只消费 session 暴露的兼容视图。
  // Modal 在父级用 key={node.id} 绑定节点，切换节点会完整 remount。
  const projectSession = useVideoWorkbenchProjectSession({
    raw: node?.data?.videoWorkbench,
    open,
    onSave,
    onSaveError: (error) => {
      message.error(error instanceof Error ? error.message : translate('canvasVideoWorkbench.t1'))
    },
  })
  const {
    project,
    legacyDraft: draft,
    issues: projectIssues,
    readOnly: projectReadOnly,
    canUndo,
    canRedo,
    applyCommand: applyProjectCommand,
    updateProject,
    updateLegacyDraft: updateDraft,
    undo: undoProject,
    redo: redoProject,
    saveNow: saveProjectNow,
  } = projectSession
  const [activeTab, setActiveTab] = useState<'resources' | 'frames' | 'edit' | 'output'>(
    draft.activeTab === 'frames' ||
      draft.activeTab === 'edit' ||
      draft.activeTab === 'output' ||
      draft.activeTab === 'resources'
      ? draft.activeTab
      : 'resources',
  )
  useEffect(() => {
    updateProject((current) =>
      current.ui.activeTab === activeTab
        ? current
        : { ...current, ui: { ...current.ui, activeTab } },
    )
  }, [activeTab, updateProject])
  const [ffmpegReady, setFfmpegReady] = useState<boolean | null>(null)
  const [ffmpegInstalling, setFfmpegInstalling] = useState(false)
  const [ffmpegInstallProgress, setFfmpegInstallProgress] = useState<FfmpegInstallProgress | null>(
    null,
  )
  const [busy, setBusy] = useState(false)
  const [savingDraft, setSavingDraft] = useState(false)
  /** 进度 0~100，null 表示无活动 */
  const [progress, setProgress] = useState<number | null>(null)
  const [progressStage, setProgressStage] = useState('')
  const videoRef = useRef<HTMLVideoElement>(null)
  const videoStageRef = useRef<HTMLDivElement>(null)
  const [cropMode, setCropMode] = useState(false)
  const [cropRect, setCropRect] = useState<VideoCropRect>(DEFAULT_VIDEO_CROP_RECT)
  const [cropMediaBounds, setCropMediaBounds] = useState<{
    left: number
    top: number
    width: number
    height: number
  } | null>(null)
  /** probe in-flight 哨兵，防止自动 probe 重复触发 */
  const probingRef = useRef(false)
  /** probe 失败标记（无 ffmpeg / 路径问题），用于区分「探测中」和「探测失败」 */
  const [probeFailed, setProbeFailed] = useState(false)
  /** video 元素的 duration（probe 失败时兜底用） */
  const [videoMetaDuration, setVideoMetaDuration] = useState(0)
  /** video 元素的原始尺寸（probe 失败时供可视化裁剪换算使用） */
  const [videoMetaSize, setVideoMetaSize] = useState<{ width: number; height: number } | null>(null)
  /** 当前播放位置（秒），用于手动标记 */
  const [currentTime, setCurrentTime] = useState(0)
  /** 播放速率（含慢放 0.25x/0.5x），作用于主预览 video 元素 */
  const [playbackRate, setPlaybackRate] = useState(1)
  /** 资源面板当前选中的资源 id（用于在主预览区单独预览） */
  const [selectedResourceId, setSelectedResourceId] = useState<string | null>(null)
  /** 轨道中当前选中的分段；末项是属性与播放控制栏使用的主选分段。 */
  const [selectedClipIds, setSelectedClipIds] = useState<string[]>([])
  const selectedClipId = selectedClipIds.at(-1) ?? null
  /** 多段轨道连播状态机（active 时主预览区按 clip 顺序连播，详见 useVideoWorkbenchPlayback） */
  const playback = useVideoWorkbenchPlayback({
    track: draft.track,
    resources: draft.resourcePanel,
    videoRef,
  })
  /** 「从画布选择资源」Picker 的打开状态与候选列表（UI 在 Modal 内部，避免改动父级） */
  const [canvasPickerOpen, setCanvasPickerOpen] = useState(false)
  const [canvasPickerCandidates, setCanvasPickerCandidates] = useState<CanvasResourceOption[]>([])
  const [canvasPickerPurpose, setCanvasPickerPurpose] = useState<'resources' | 'source'>(
    'resources',
  )
  const autoCollectTriggeredRef = useRef(false)
  /** 已同步到统一轨道的源视频；用于区分首次迁移与工作台内切换源视频。 */
  const seededSourceUrlRef = useRef('')
  /** probe 失败过的源 URL：画布快照刷新会换 node 引用，避免同源反复重探。 */
  const probeFailedUrlRef = useRef('')

  // ── 画布节点删除/恢复 → 资源 missing 状态 reconcile ─────────────────
  // 资源面板是打开时的快照集合；画布上删除节点后，引用它的 canvas:/upstream: 资源
  // 原先会永久残留。这里按父级传入的节点索引把消失的节点对应资源标记为 missing
  // （节点恢复则清除），时间线 clip 已有 is-missing 红色样式。元数据写入不进 undo 栈。
  useEffect(() => {
    // 空索引 = 画布快照尚未加载，此时不能据此判定节点全部消失。
    if (!open || !taskStatusByNodeId || taskStatusByNodeId.size === 0) return
    updateProject((current) =>
      reconcileVideoWorkbenchResourceMissing(current, new Set(taskStatusByNodeId.keys())),
    )
  }, [open, taskStatusByNodeId, updateProject])

  // ── 资源 id → 上游任务状态（时间线 clip 着色用）─────────────────────
  const taskStatusByResourceId = useMemo(() => {
    if (!taskStatusByNodeId || taskStatusByNodeId.size === 0) return null
    const map = resolveVideoWorkbenchTaskStatusByResourceId(project, taskStatusByNodeId)
    return map.size > 0 ? map : null
  }, [project, taskStatusByNodeId])

  const sourceVideoUrl = useMemo(() => {
    const raw = node?.data?.url as string | undefined
    return raw ? normalizeEduAssetUrl(raw) : ''
  }, [node?.data?.url])

  /**
   * 主预览区当前展示，优先级：单独预览（点资源 Eye）> 连播（playback.active）> 源视频。
   * isPlayback 标志用于决定 <video> 事件是否转发给连播状态机。
   */
  const preview = useMemo(() => {
    if (selectedResourceId) {
      const r = draft.resourcePanel.find((x) => x.id === selectedResourceId)
      if (r) {
        return {
          selectedResource: r as WorkbenchResource | null,
          previewUrl: r.url,
          previewKind: r.kind,
          isPlayback: false as const,
        }
      }
    }
    if (playback.active && playback.currentResource) {
      return {
        selectedResource: null as WorkbenchResource | null,
        previewUrl: playback.currentResource.url,
        previewKind: playback.currentResource.kind,
        isPlayback: true as const,
      }
    }
    return {
      selectedResource: null as WorkbenchResource | null,
      previewUrl: sourceVideoUrl,
      previewKind: sourceVideoUrl ? ('video' as const) : null,
      isPlayback: false as const,
    }
  }, [
    draft.resourcePanel,
    selectedResourceId,
    sourceVideoUrl,
    playback.active,
    playback.currentResource,
  ])
  const { selectedResource, previewUrl, previewKind, isPlayback } = preview
  const selectedProjectClip = useMemo(
    () => (selectedClipId ? findVideoWorkbenchClip(project, selectedClipId) : null),
    [project, selectedClipId],
  )
  const selectedClip = useMemo(() => {
    if (!selectedProjectClip) return null
    const resource = selectedProjectClip.clip.resourceId
      ? project.resources.find((item) => item.id === selectedProjectClip.clip.resourceId)
      : undefined
    return videoWorkbenchClipToLegacyTrackClip(selectedProjectClip.clip, resource)
  }, [project.resources, selectedProjectClip])
  const usedResourceIds = useMemo(
    () =>
      new Set(
        project.tracks.flatMap((track) =>
          track.clips.flatMap((clip) => (clip.resourceId ? [clip.resourceId] : [])),
        ),
      ),
    [project.tracks],
  )
  // 解构 playback 的稳定函数与状态，避免依赖整个对象导致下游 useCallback 频繁重建
  const {
    toggle: playbackToggle,
    seekToGlobal: playbackSeek,
    handleVideoEnded: playbackOnEnded,
    handleVideoTimeUpdate: playbackOnTimeUpdate,
    handleVideoPlay: playbackOnPlay,
    handleVideoPause: playbackOnPause,
    exit: playbackExit,
    playing: playbackPlaying,
    globalTimeSec: playbackGlobalTime,
    totalDurationSec: playbackTotal,
  } = playback

  const probe = draft.probeInfo
  const duration = probe?.durationSec ?? videoMetaDuration ?? 0

  const updateCropMediaBounds = useCallback(() => {
    const stage = videoStageRef.current
    const video = videoRef.current
    if (!stage || !video || video.getBoundingClientRect().width <= 0) {
      setCropMediaBounds(null)
      return
    }
    const stageBounds = stage.getBoundingClientRect()
    const videoBounds = video.getBoundingClientRect()
    setCropMediaBounds({
      left: videoBounds.left - stageBounds.left,
      top: videoBounds.top - stageBounds.top,
      width: videoBounds.width,
      height: videoBounds.height,
    })
  }, [])

  useLayoutEffect(() => {
    if (!cropMode) return
    const frameId = requestAnimationFrame(updateCropMediaBounds)
    const stage = videoStageRef.current
    const video = videoRef.current
    const resizeObserver =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateCropMediaBounds) : null
    if (stage) resizeObserver?.observe(stage)
    if (video) resizeObserver?.observe(video)
    window.addEventListener('resize', updateCropMediaBounds)
    return () => {
      cancelAnimationFrame(frameId)
      resizeObserver?.disconnect()
      window.removeEventListener('resize', updateCropMediaBounds)
    }
  }, [cropMode, previewUrl, updateCropMediaBounds, videoMetaDuration, videoMetaSize])
  // ── 检测 ffmpeg 可用性 ──────────────────────────────────────────
  useEffect(() => {
    if (!open) return
    void window.spark
      .invoke('ffmpeg:status', {})
      .then((s: { ffmpegReady: boolean }) => setFfmpegReady(s.ffmpegReady))
      .catch(() => setFfmpegReady(false))
  }, [open])

  useEffect(() => {
    if (!open) return
    const unsubProgress = window.spark?.on(
      'stream:ffmpeg:install-progress',
      (next: FfmpegInstallProgress) => {
        setFfmpegInstallProgress(next)
        setFfmpegInstalling(next.state !== 'done' && next.state !== 'error')
        if (next.state === 'done') setFfmpegReady(true)
      },
    )
    const unsubStatus = window.spark?.on('stream:ffmpeg:status', (next: { ffmpegReady: boolean }) =>
      setFfmpegReady(next.ffmpegReady),
    )
    return () => {
      unsubProgress?.()
      unsubStatus?.()
    }
  }, [open])

  const installFfmpeg = useCallback(async () => {
    setFfmpegInstalling(true)
    setFfmpegInstallProgress(null)
    try {
      const result = await window.spark.invoke('ffmpeg:install', {})
      setFfmpegReady(result.success)
      if (result.success) message.success(result.message ?? translate('canvasVideoWorkbench.t2Desc'))
      else message.error(result.message ?? translate('canvasVideoWorkbench.t3'))
    } catch (error) {
      message.error(translate('canvasVideoWorkbench.tpl18Desc', { reason: error instanceof Error ? error.message : String(error) }))
    } finally {
      setFfmpegInstalling(false)
    }
  }, [])

  // ── 订阅进度推送 ──────────────────────────────────────────────────
  // stream:video:process-progress 是全局广播：别的窗口、画布上的音频节点、别的视频操作的进度
  // 都会进来。进度条只认本窗口发起的请求，按 requestId 过滤，避免被串扰。
  const activeVideoRequestIdsRef = useRef(new Set<string>())
  const runVideoProcess = useCallback(
    async (
      request: Omit<VideoProcessRequest, 'requestId'> & { requestId?: string },
    ): Promise<VideoProcessResponse> => {
      const requestId = request.requestId || shortId()
      activeVideoRequestIdsRef.current.add(requestId)
      try {
        return (await window.spark.invoke('video:process', {
          ...request,
          requestId,
        })) as VideoProcessResponse
      } finally {
        activeVideoRequestIdsRef.current.delete(requestId)
      }
    },
    [],
  )

  useEffect(() => {
    if (!open) return
    const unsub = window.spark?.on(
      'stream:video:process-progress',
      (p: { requestId: string; percent: number; stage: string }) => {
        if (!activeVideoRequestIdsRef.current.has(p.requestId)) return
        setProgress(p.percent)
        setProgressStage(p.stage)
      },
    )
    return () => {
      unsub?.()
    }
  }, [open])

  const probeAndUpdate = useCallback(
    async (n: CanvasNode) => {
      if (probingRef.current) return
      const sourcePath = resolveDiskPath((n.data as { url?: string }).url ?? '')
      if (!sourcePath) return // 未关联视频文件，跳过探测（预览区已展示translate('canvasVideoWorkbench.t79')）
      probingRef.current = true
      setBusy(true)
      setProgress(null)
      setProbeFailed(false)
      try {
        const reqId = shortId()
        const res = await window.spark.invoke('video:probe', {
          operation: 'probe',
          input: sourcePath,
          params: {},
          requestId: reqId,
        })
        if (res.success && res.result) {
          const probeInfo = res.result as VideoProbeInfo
          // 首次打开时主轨 clip 以 defaultImageDurationSec(8s) 占位。probe 拿到真实时长后
          // 必须先扩展占位 clip、再回填 resource.durationSec —— 顺序反了会让
          // backfillVideoWorkbenchProjectResourceMetadata 的 isUntouchedFallback 失效
          //（resource 已有 duration 后不再扩展），占位 clip 就永远停在 8 秒。
          // 画布视频节点资源多带 thumbnailUrl，缩略图走 <img> 分支不回传 metadata，
          // probe 是占位 clip 拿到真实时长的唯一可靠入口。
          const sourceResourceId = `source:${n.id}`
          updateProject((current) =>
            backfillVideoWorkbenchProjectResourceMetadata(
              current,
              new Map([
                [
                  sourceResourceId,
                  {
                    durationSec: probeInfo.durationSec,
                    width: probeInfo.width,
                    height: probeInfo.height,
                  },
                ],
              ]),
            ),
          )
          updateDraft((d) => ({
            ...d,
            probeInfo,
            resourcePanel: backfillResourceMetadata(d.resourcePanel, sourceResourceId, probeInfo),
          }))
        } else {
          // probe 返回失败（路径校验/ffmpeg 执行错误）—— 不阻塞，用 video 元素信息降级
          logger.warn('probe failed:', res.error)
          probeFailedUrlRef.current = sourcePath
          setProbeFailed(true)
        }
      } catch (err) {
        logger.warn('probe error:', err)
        probeFailedUrlRef.current = sourcePath
        setProbeFailed(true)
      } finally {
        setBusy(false)
        probingRef.current = false
      }
    },
    [updateDraft, updateProject],
  )

  // ── 首次打开自动 probe（若 probeInfo 缺失且 ffmpeg 可用）─────────
  useEffect(() => {
    const sourceUrl = (node?.data as { url?: string } | undefined)?.url ?? ''
    if (
      !open ||
      !node ||
      !sourceUrl ||
      draft.probeInfo ||
      ffmpegReady !== true ||
      probingRef.current ||
      // 画布快照每次刷新都会换 node 引用；同源 probe 失败后不再重试，
      // 避免反复拉起 ffmpeg 子进程。
      probeFailedUrlRef.current === sourceUrl
    )
      return
    void probeAndUpdate(node)
  }, [draft.probeInfo, ffmpegReady, node, open, probeAndUpdate])

  // 收窄依赖：只关心 extractConfig 三个参数，不让整个 draft 把回调拖着重算
  const extractConfig = draft.extractConfig
  // ── 自动提取关键帧（首次打开 + keyframes 为空）──────────────────
  const extractKeyframes = useCallback(
    async (strategy: KeyframeStrategy) => {
      if (!node || !probe) {
        // 按钮只按 ffmpeg 就绪禁用；probe 缺失时静默 return 会让用户觉得"点了没反应"。
        message.warning(
          probeFailed
            ? translate('canvasVideoWorkbench.t4Desc')
            : translate('canvasVideoWorkbench.t5Desc'),
        )
        return
      }
      setBusy(true)
      setProgress(0)
      setProgressStage(translate('canvasVideoWorkbench.t6'))
      try {
        const res = await runVideoProcess({
          operation: 'extractKeyframes',
          input: resolveDiskPath((node.data as { url?: string }).url ?? ''),
          params: {
            strategy,
            threshold: extractConfig.threshold,
            intervalSec: extractConfig.intervalSec,
            maxFrames: extractConfig.maxFrames,
          },
        })
        if (res.success && res.result) {
          const result = res.result as {
            frames: Array<{ path: string; timestampSec: number; index: number }>
          }
          const frames: WorkbenchKeyframe[] = result.frames.map((f) => ({
            path: f.path,
            previewUrl: encodeToSafeFileUrl(f.path),
            timestampSec: f.timestampSec,
            index: f.index,
          }))
          updateDraft((d) => ({ ...d, keyframes: frames }))
          message.success(translate('canvasVideoWorkbench.tpl19Desc', { count: frames.length }))
        } else {
          logger.error('extractKeyframes failed:', res.error)
          message.error(res.error ?? translate('canvasVideoWorkbench.t7'))
        }
      } catch (err) {
        message.error(translate('canvasVideoWorkbench.tpl20Desc', { reason: err instanceof Error ? err.message : String(err) }))
      } finally {
        setBusy(false)
        setProgress(null)
      }
    },
    [node, probe, probeFailed, extractConfig, updateDraft, runVideoProcess],
  )

  /**
   * 手动截取当前帧：把主预览区正在显示的这一帧提取为图片并插入关键帧列表。
   * 输入源跟随当前预览：单独预览资源 > 连播当前片段资源 > 源视频；
   * video.currentTime 即该资源本地时间，与提取输入一一对应。
   */
  const handleCaptureCurrentFrame = useCallback(async () => {
    const v = videoRef.current
    if (!v || previewKind !== 'video') return
    const previewResourceUrl = selectedResource
      ? selectedResource.url
      : isPlayback && playback.currentResource
        ? playback.currentResource.url
        : ((node?.data as { url?: string } | undefined)?.url ?? '')
    const inputPath = previewResourceUrl ? resolveDiskPath(previewResourceUrl) : ''
    if (!inputPath) {
      message.error(translate('canvasVideoWorkbench.t8'))
      return
    }
    setBusy(true)
    try {
      const res = await runVideoProcess({
        operation: 'extractFramesAtTimes',
        input: inputPath,
        params: { timesSec: [v.currentTime] },
      })
      if (res.success && res.result) {
        const frames = res.result as Array<{
          path: string
          timestampSec: number
          index: number
        }>
        const frame = frames[0]
        if (!frame) {
          message.warning(translate('canvasVideoWorkbench.t9Desc'))
          return
        }
        updateDraft((d) => {
          const nextIndex = d.keyframes.reduce((max, kf) => Math.max(max, kf.index), -1) + 1
          const keyframe: WorkbenchKeyframe = {
            path: frame.path,
            previewUrl: encodeToSafeFileUrl(frame.path),
            timestampSec: frame.timestampSec,
            index: nextIndex,
          }
          return {
            ...d,
            keyframes: [...d.keyframes, keyframe].sort((a, b) => a.timestampSec - b.timestampSec),
          }
        })
        message.success(translate('canvasVideoWorkbench.t10'))
      } else {
        logger.error('captureFrame failed:', res.error)
        message.error(res.error ?? translate('canvasVideoWorkbench.t11'))
      }
    } catch (err) {
      message.error(translate('canvasVideoWorkbench.tpl16Desc', { reason: err instanceof Error ? err.message : String(err) }))
    } finally {
      setBusy(false)
    }
  }, [isPlayback, node, playback.currentResource, previewKind, selectedResource, updateDraft, runVideoProcess])

  // 播放速率：换 src / 连播切 clip 后 video 元素会重置为 1x，需重新应用；
  // readyState < 1（未加载元数据）时部分实现设置不生效，等 loadedmetadata 后再补一次。
  useEffect(() => {
    const v = videoRef.current
    if (!v) return
    v.playbackRate = playbackRate
    if (v.readyState >= 1) return
    const apply = () => {
      v.playbackRate = playbackRate
    }
    v.addEventListener('loadedmetadata', apply, { once: true })
    return () => v.removeEventListener('loadedmetadata', apply)
  }, [playbackRate, previewUrl])

  // 跳转到指定时间点
  const seekTo = useCallback((sec: number) => {
    const v = videoRef.current
    if (v) {
      v.currentTime = sec
      setCurrentTime(sec)
    }
  }, [])

  /**
   * 播放/暂停：
   *  - 已在连播 → 状态机 toggle
   *  - 有轨道且未单独预览 → 进入连播（用户编排了轨道，点播放=看整条）
   *  - 其余（无轨道 / 单独预览资源 / 源视频）→ 直接控制主预览 video 元素
   */
  const handlePlayToggle = useCallback(() => {
    if (isPlayback || (draft.track.length > 0 && !selectedResourceId)) {
      playbackToggle()
      return
    }
    const v = videoRef.current
    if (!v) return
    if (v.paused) void v.play().catch(() => {})
    else v.pause()
  }, [isPlayback, draft.track.length, selectedResourceId, playbackToggle])

  /** 逐帧（仅视频；连播 / 单独预览 / 源视频都基于同一个 video 元素） */
  const stepFrame = useCallback(
    (dir: 1 | -1) => {
      const v = videoRef.current
      if (!v) return
      const fps = probe?.fps ?? 30
      v.pause()
      v.currentTime = Math.max(0, Math.min(v.duration || 0, v.currentTime + dir / fps))
    },
    [probe?.fps],
  )

  /** 回到开头：连播模式 seek 到全局 0；其余 video.currentTime = 0 */
  const handleToStart = useCallback(() => {
    if (isPlayback) {
      playbackSeek(0)
      return
    }
    const v = videoRef.current
    if (v) v.currentTime = 0
  }, [isPlayback, playbackSeek])

  /** 相对 seek：连播用全局时间，其余直接改 video.currentTime（供 Shift+←/→ 5s 跳转） */
  const seekRelative = useCallback(
    (deltaSec: number) => {
      if (isPlayback) {
        playbackSeek(Math.max(0, playbackGlobalTime + deltaSec))
        return
      }
      const v = videoRef.current
      if (!v) return
      v.currentTime = Math.max(0, Math.min(v.duration || 0, v.currentTime + deltaSec))
    },
    [isPlayback, playbackGlobalTime, playbackSeek],
  )

  /** 时间线 seek：若正在单独预览某资源，自动切回连播模式。 */
  const handlePlaybackSeek = useCallback(
    (sec: number) => {
      if (selectedResourceId) setSelectedResourceId(null)
      playbackSeek(sec)
    },
    [selectedResourceId, playbackSeek],
  )

  const handleExportKeyframes = useCallback(
    async (frames: WorkbenchKeyframe[]) => {
      if (!node || !onExportKeyframes || frames.length === 0) return
      setBusy(true)
      try {
        const imported = await onExportKeyframes(frames, node.id)
        if (imported && imported.length > 0) {
          const importedByIndex = new Map(imported.map((frame) => [frame.index, frame]))
          updateDraft((current) => ({
            ...current,
            keyframes: current.keyframes.map((frame) => importedByIndex.get(frame.index) ?? frame),
          }))
        }
      } catch (error) {
        message.error(error instanceof Error ? error.message : translate('canvasVideoWorkbench.t12'))
      } finally {
        setBusy(false)
      }
    },
    [node, onExportKeyframes, updateDraft],
  )

  // ── 通用视频处理（剪辑/转码/分割等），产物记录到 draft.outputs ──
  const handleProcess = useCallback(
    async (
      operation: string,
      params: Record<string, unknown>,
    ): Promise<{ success: boolean; result?: unknown; error?: string }> => {
      if (!node) return { success: false, error: translate('canvasVideoWorkbench.t13') }
      const sourcePath = resolveDiskPath((node.data as { url?: string }).url ?? '')
      if (!sourcePath) return { success: false, error: translate('canvasVideoWorkbench.t14') }
      setBusy(true)
      setProgress(null)
      try {
        return (await runVideoProcess({
          operation: operation as VideoProcessRequest['operation'],
          input: sourcePath,
          params,
        })) as { success: boolean; result?: unknown; error?: string }
      } catch (err) {
        return { success: false, error: err instanceof Error ? err.message : String(err) }
      } finally {
        setBusy(false)
      }
    },
    [node, runVideoProcess],
  )

  /** 批量记录产物，保证一次操作只触发一次持久化，避免并发保存覆盖。 */
  const recordOutputs = useCallback(
    (entries: Array<{ summary: string; outputPath: string; type: WorkbenchOutput['type'] }>) => {
      if (entries.length === 0) return
      setActiveTab('output')
      const outputs = entries.map((entry) => ({
        id: shortId(),
        type: entry.type,
        outputPath: entry.outputPath,
        outputUrl: encodeToSafeFileUrl(entry.outputPath),
        createdAt: Date.now(),
        summary: entry.summary,
      }))
      updateDraft((d) => ({
        ...d,
        outputs: [...outputs, ...d.outputs].slice(0, 20),
        activeTab: 'output',
      }))
    },
    [updateDraft],
  )

  const appendOutput = useCallback(
    (output: WorkbenchOutput) => {
      setActiveTab('output')
      updateDraft((d) => prependWorkbenchOutput(d, output))
    },
    [updateDraft],
  )

  const recordOutput = useCallback(
    (summary: string, outputPath: string, type: WorkbenchOutput['type']) => {
      recordOutputs([{ summary, outputPath, type }])
    },
    [recordOutputs],
  )

  const handleStartCrop = useCallback(() => {
    if (!sourceVideoUrl || previewKind !== 'video') {
      message.info(translate('canvasVideoWorkbench.t15Desc'))
      return
    }
    playbackExit()
    setSelectedResourceId(null)
    setActiveTab('edit')
    setCropRect(DEFAULT_VIDEO_CROP_RECT)
    setCropMode(true)
  }, [playbackExit, previewKind, sourceVideoUrl])

  const handleCancelCrop = useCallback(() => {
    setCropMode(false)
    setCropMediaBounds(null)
  }, [])

  const handleConfirmCrop = useCallback(
    async (selection: VideoCropRect) => {
      const video = videoRef.current
      const sourceWidth = probe?.width ?? video?.videoWidth ?? 0
      const sourceHeight = probe?.height ?? video?.videoHeight ?? 0
      if (
        !Number.isFinite(sourceWidth) ||
        !Number.isFinite(sourceHeight) ||
        sourceWidth < 2 ||
        sourceHeight < 2
      ) {
        message.error(translate('canvasVideoWorkbench.t16Desc'))
        return
      }
      const crop = videoCropRectToPixels(selection, sourceWidth, sourceHeight)
      setCropMode(false)
      setCropMediaBounds(null)
      const result = await handleProcess('crop', { ...crop })
      if (!result.success || !result.result) {
        message.error(result.error ?? translate('canvasVideoWorkbench.t17'))
        return
      }
      const outputPath = (result.result as { path?: string }).path ?? ''
      if (!outputPath) {
        message.error(translate('canvasVideoWorkbench.t18Desc'))
        return
      }
      recordOutput(translate('canvasVideoWorkbench.tpl17Desc', { w: crop.w, h: crop.h }), outputPath, 'effect')
      message.success(translate('canvasVideoWorkbench.tpl1Desc', { w: crop.w, h: crop.h }))
    },
    [handleProcess, probe?.height, probe?.width, recordOutput],
  )

  // ── 资源面板 / 多轨 handlers ───────────────────────────────────
  const exportTrackOutput = useCallback(
    async (track: TrackClip[]): Promise<WorkbenchOutput | null> => {
      // 视频片段按 range 裁剪；图片片段按参考规格转成静态视频，保证能一起 concat。
      const { inputPaths, intermediatePaths, clipCount } = await materializeVideoWorkbenchMainTrack({
        track,
        resources: draft.resourcePanel,
        project: project.project,
        probeInfo: draft.probeInfo ?? null,
        invoke: runVideoProcess,
        shortId,
        messages: {
          unsupportedClip: translate('canvasVideoWorkbench.t19Desc'),
          missingPath: (title) => translate('canvasVideoWorkbench.tpl2Desc', { title }),
          trimFailed: (title) => translate('canvasVideoWorkbench.tpl3Desc', { title }),
          trimNoOutput: (title) => translate('canvasVideoWorkbench.tpl4Desc', { title }),
          imageClipFailed: (title) => translate('canvasVideoWorkbench.tpl23Desc', { title }),
        },
      })

      const firstPath = inputPaths[0]
      if (!firstPath) return null
      let outputPath = firstPath
      if (inputPaths.length > 1) {
        try {
          const concatResult = await runVideoProcess({
            operation: 'concat',
            input: firstPath,
            params: { additionalInputs: inputPaths.slice(1) },
          })
          if (!concatResult.success || !concatResult.result) {
            throw new Error(concatResult.error ?? translate('canvasVideoWorkbench.t20'))
          }
          outputPath = (concatResult.result as { path?: string }).path ?? ''
        } finally {
          // 中间文件只服务于这次拼接：成片成功与否都清理，不在产物目录里越积越多。
          // 只有一段时不走这里——那段中间文件本身就是成片。
          await removeVideoWorkbenchIntermediates(runVideoProcess, intermediatePaths, shortId)
        }
      }
      if (!outputPath) throw new Error(translate('canvasVideoWorkbench.t21'))
      return {
        id: shortId(),
        type: inputPaths.length > 1 ? 'concat' : 'segment',
        outputPath,
        outputUrl: encodeToSafeFileUrl(outputPath),
        createdAt: Date.now(),
        summary: translate('canvasVideoWorkbench.tpl5Desc', { count: clipCount }),
      }
    },
    [draft.probeInfo, draft.resourcePanel, project.project, runVideoProcess],
  )

  const handleExportTrack = useCallback(async () => {
    if (draft.track.length === 0) return
    // 导出只取主视频轨的裁剪与拼接；存在不参与导出的内容时先明示，避免误以为成片包含全部轨道与效果。
    const scope = describeVideoWorkbenchExportScope(project)
    if (scope.excludesContent) {
      const confirmed = await new Promise<boolean>((resolve) => {
        Modal.confirm({
          title: translate('canvasVideoWorkbench.t89'),
          content: translate('canvasVideoWorkbench.tpl21Desc', {
            extraTracks: scope.extraTrackClipCount,
            adjusted: scope.adjustedMainTrackClipCount,
          }),
          okText: translate('canvasVideoWorkbench.t88'),
          cancelText: translate('common.cancel'),
          onOk: () => resolve(true),
          onCancel: () => resolve(false),
        })
      })
      if (!confirmed) return
    }
    setBusy(true)
    setProgress(null)
    try {
      const output = await exportTrackOutput(draft.track)
      if (!output) return
      appendOutput(output)
      message.success(translate('canvasVideoWorkbench.t22'))
    } catch (error) {
      message.error(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
      setProgress(null)
    }
  }, [appendOutput, draft.track, exportTrackOutput, project])

  const handleMaterializeOutput = useCallback(
    async (output: WorkbenchOutput, mode: 'add' | 'replace') => {
      if (!onMaterializeOutput) return
      setBusy(true)
      try {
        const materialized = await onMaterializeOutput(output, mode)
        const nextOutput = materialized
          ? {
              ...output,
              canvasNodeId: materialized.nodeId,
              outputPath: materialized.outputPath,
              outputUrl: materialized.outputUrl,
            }
          : output
        updateDraft((current) => ({
          ...current,
          outputs: current.outputs.map((item) =>
            item.id === output.id ? { ...item, ...nextOutput } : item,
          ),
        }))
        message.success(mode === 'add' ? translate('canvasVideoWorkbench.t23') : translate('canvasVideoWorkbench.t24'))
      } catch (error) {
        message.error(error instanceof Error ? error.message : String(error))
      } finally {
        setBusy(false)
      }
    },
    [onMaterializeOutput, updateDraft],
  )

  const handleMaterializeClip = useCallback(
    async (clip: TrackClip, mode: 'add' | 'replace') => {
      if (!onMaterializeOutput) return
      const resource = draft.resourcePanel.find((item) => item.id === clip.resourceId)
      if (!resource || resource.kind !== 'video') {
        message.error(translate('canvasVideoWorkbench.t25Desc'))
        return
      }
      const sourcePath = resolveDiskPath(resource.originPath || resource.url)
      if (!sourcePath) {
        message.error(translate('canvasVideoWorkbench.tpl2Desc', { title: resource.title }))
        return
      }

      setBusy(true)
      try {
        let outputPath = sourcePath
        if (clip.range) {
          const trimResult = await runVideoProcess({
            operation: 'trim',
            input: sourcePath,
            params: { startSec: clip.range.startSec, endSec: clip.range.endSec },
          })
          if (!trimResult.success || !trimResult.result) {
            throw new Error(trimResult.error ?? translate('canvasVideoWorkbench.tpl3Desc', { title: resource.title }))
          }
          outputPath = (trimResult.result as { path?: string }).path ?? ''
          if (!outputPath) throw new Error(translate('canvasVideoWorkbench.tpl4Desc', { title: resource.title }))
        }

        const startSec = clip.range?.startSec ?? 0
        const endSec = clip.range?.endSec ?? resource.durationSec
        const output: WorkbenchOutput = {
          id: shortId(),
          type: 'segment',
          outputPath,
          outputUrl: encodeToSafeFileUrl(outputPath),
          createdAt: Date.now(),
          summary:
            endSec !== undefined
              ? translate('canvasVideoWorkbench.tpl6Desc', { title: resource.title, start: formatTimestamp(startSec), end: formatTimestamp(endSec) })
              : translate('canvasVideoWorkbench.tpl7Desc', { title: resource.title }),
        }
        const materialized = await onMaterializeOutput(output, mode)
        const nextOutput = materialized
          ? {
              ...output,
              canvasNodeId: materialized.nodeId,
              outputPath: materialized.outputPath,
              outputUrl: materialized.outputUrl,
            }
          : output
        updateDraft((current) => prependWorkbenchOutput(current, nextOutput))
        message.success(mode === 'add' ? translate('canvasVideoWorkbench.t26') : translate('canvasVideoWorkbench.t27Desc'))
      } catch (error) {
        message.error(error instanceof Error ? error.message : String(error))
      } finally {
        setBusy(false)
      }
    },
    [draft.resourcePanel, onMaterializeOutput, updateDraft, runVideoProcess],
  )

  // 旧工作台把 node.data.url 放在独立单视频时间线；首次打开时迁入 V2 主视频轨。
  // 工作台保持打开时切换源视频会重建当前工程，避免旧多轨引用重新写回新源节点。
  useEffect(() => {
    if (!sourceVideoUrl || seededSourceUrlRef.current === sourceVideoUrl) return
    const sourceChanged = seededSourceUrlRef.current !== ''
    seededSourceUrlRef.current = sourceVideoUrl
    updateProject((current) => {
      const resourceId = `source:${node?.id ?? 'video'}`
      const persistedSource = current.resources.find((resource) => resource.id === resourceId)
      // probeInfo / persistedSource 描述的是「探测时的源视频」。只有工程没有发生过
      // 换源、且持久化资源仍指向同一 url 时才可复用其时长/尺寸；换源后旧 probeInfo
      // 属于上一个视频，带上会把占位 clip 固化成上一个视频的时长，且 resource 一旦
      // 带正时长，backfill 的 untouched 占位判定就不再扩展它。换源场景应留空时长，
      // 交给重新 probe / 视频元素元数据回填扩展。
      const sourceMetadataApplicable =
        !sourceChanged &&
        (persistedSource == null || persistedSource.url === sourceVideoUrl)
      const sourceMetadata = sourceMetadataApplicable
        ? (current.probeInfo ?? persistedSource)
        : undefined
      const sourceResource: VideoWorkbenchResourceV2 = {
        id: resourceId,
        source: 'canvas',
        kind: 'video',
        title: node?.title?.replace(VIDEO_WORKBENCH_TITLE_PREFIX, '') || translate('canvasVideoWorkbench.t28'),
        url: sourceVideoUrl,
        originPath: resolveDiskPath(sourceVideoUrl) || sourceVideoUrl,
        importedAt: persistedSource?.importedAt ?? Date.now(),
        ...(sourceMetadata?.durationSec !== undefined
          ? { durationSec: sourceMetadata.durationSec }
          : {}),
        ...(sourceMetadata?.width !== undefined ? { width: sourceMetadata.width } : {}),
        ...(sourceMetadata?.height !== undefined ? { height: sourceMetadata.height } : {}),
        ...(sourceMetadata?.fileSize !== undefined ? { fileSize: sourceMetadata.fileSize } : {}),
      }
      if (sourceChanged || (persistedSource != null && persistedSource.url !== sourceVideoUrl)) {
        const reset = createDefaultVideoWorkbenchProject()
        const mainTrack = reset.tracks[0]
        if (!mainTrack) return reset
        return {
          ...reset,
          resources: [sourceResource],
          tracks: [
            {
              ...mainTrack,
              clips: [createVideoWorkbenchClipForResource(reset, sourceResource, 0)],
            },
          ],
        }
      }
      const synced = syncVideoWorkbenchSourceResource(current, sourceResource)
      // 历史版本保存过的工程可能带着「resource 已有时长、源 clip 仍停在 8s 占位」的
      // 脏数据（backfill 对已有时长的资源不再扩展），打开时修复一次。
      return repairVideoWorkbenchSourcePlaceholderClips(synced, resourceId)
    })
  }, [node?.id, node?.title, sourceVideoUrl, updateProject])

  const handleAddResourceToTrack = useCallback(
    (resource: WorkbenchResource) => {
      const projectResource = project.resources.find((candidate) => candidate.id === resource.id)
      if (!projectResource) return
      const targetTrack = findDefaultVideoWorkbenchTrackForResource(project, projectResource)
      if (targetTrack) {
        const clip = createVideoWorkbenchClipForResource(
          project,
          projectResource,
          resolveVideoWorkbenchTrackAppendTime(targetTrack),
        )
        const result = applyProjectCommand({
          type: 'clip/add',
          trackId: targetTrack.id,
          clip,
        })
        if (result.applied) {
          setSelectedClipIds([clip.id])
          playbackExit()
          setSelectedResourceId(projectResource.id)
        }
        return
      }
      let newTrackKind: 'audio' | 'overlay' | 'video'
      if (projectResource.kind === 'audio') newTrackKind = 'audio'
      else if (project.tracks.some((candidate) => candidate.kind === 'video')) {
        newTrackKind = 'overlay'
      } else newTrackKind = 'video'
      const track = createVideoWorkbenchTrack(project, newTrackKind)
      const clip = createVideoWorkbenchClipForResource(project, projectResource, 0)
      track.clips = [clip]
      const result = applyProjectCommand({ type: 'track/add', track })
      if (result.applied) {
        setSelectedClipIds([clip.id])
        playbackExit()
        setSelectedResourceId(projectResource.id)
      }
    },
    [applyProjectCommand, playbackExit, project],
  )

  const handleRemoveClip = useCallback(
    (clipId: string) => {
      setSelectedClipIds((current) => current.filter((candidate) => candidate !== clipId))
      // 连播中删除当前片段会让播放状态机失去 currentClip 而停摆，先退出连播。
      if (playback.currentClipId === clipId) playbackExit()
      const result = applyProjectCommand({ type: 'clip/remove', clipId })
      if (!result.applied) message.warning(translate('canvasVideoWorkbench.t29'))
    },
    [applyProjectCommand, playback.currentClipId, playbackExit],
  )

  const handleSelectClips = useCallback(
    (clipIds: string[]) => {
      setSelectedClipIds(clipIds)
      const clipId = clipIds.at(-1)
      if (!clipId) return
      const found = findVideoWorkbenchClip(project, clipId)
      const resource = found?.clip.resourceId
        ? project.resources.find((item) => item.id === found.clip.resourceId)
        : undefined
      if (resource) {
        playbackExit()
        setSelectedResourceId(resource.id)
      }
    },
    [playbackExit, project],
  )

  const handleDuplicateClip = useCallback(
    (clipId: string) => {
      const found = findVideoWorkbenchClip(project, clipId)
      if (!found) return
      const duplicateClipId = createVideoWorkbenchEntityId('clip')
      const timelineStartSec =
        found.track.kind === 'video'
          ? resolveVideoWorkbenchTrackAppendTime(found.track)
          : resolveVideoWorkbenchClipTiming(found.clip).timelineEndSec
      const result = applyProjectCommand({
        type: 'clip/duplicate',
        clipId,
        duplicateClipId,
        timelineStartSec,
      })
      if (result.applied) setSelectedClipIds([duplicateClipId])
    },
    [applyProjectCommand, project],
  )

  const handlePreviewResource = useCallback(
    (resource: WorkbenchResource | VideoWorkbenchResourceV2) => {
      playbackExit()
      setSelectedResourceId(resource.id)
    },
    [playbackExit],
  )

  const handleRemoveResource = useCallback(
    (resourceId: string) => {
      setSelectedResourceId((current) => (current === resourceId ? null : current))
      // 连播引用该资源时先退出连播，避免播放头冻结在已删除的片段上。
      if (playback.active) playbackExit()
      updateProject(
        (current) => ({
          ...current,
          resources: current.resources.filter((resource) => resource.id !== resourceId),
          tracks: current.tracks.map((track) => ({
            ...track,
            clips: track.clips.filter((clip) => clip.resourceId !== resourceId),
          })),
        }),
        true,
      )
    },
    [playback.active, playbackExit, updateProject],
  )

  // 视频缩略图 <video> onLoadedMetadata 回填：本机导入 / 上游收集的资源常缺 durationSec / 宽高，
  // 缩略图加载时由浏览器拿到的 metadata 批量补齐。每个卡片都可能触发，用 buffer + 短延迟合并，
  // 避免高频 setDraft；已有字段的资源原样返回，不触发 re-render。
  const metaBufferRef = useRef<Map<string, ThumbnailMeta>>(new Map())
  const metaFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const flushResourceMeta = useCallback(() => {
    metaFlushTimerRef.current = null
    const buffer = metaBufferRef.current
    if (buffer.size === 0) return
    const metadataById = new Map(buffer)
    buffer.clear()
    updateProject((current) => backfillVideoWorkbenchProjectResourceMetadata(current, metadataById))
  }, [updateProject])
  const handleResourceMeta = useCallback(
    (resourceId: string, meta: ThumbnailMeta) => {
      const prev = metaBufferRef.current.get(resourceId) ?? {}
      metaBufferRef.current.set(resourceId, { ...prev, ...meta })
      if (metaFlushTimerRef.current == null) {
        metaFlushTimerRef.current = setTimeout(flushResourceMeta, 200)
      }
    },
    [flushResourceMeta],
  )
  // 卸载时清 timer，避免泄漏（buffer 随组件销毁，无需手动 clear）
  useEffect(() => {
    return () => {
      if (metaFlushTimerRef.current != null) {
        clearTimeout(metaFlushTimerRef.current)
      }
    }
  }, [])

  const handleAutoCollectToggle = useCallback(
    (next: boolean) => {
      updateDraft((d) => ({ ...d, autoCollectUpstream: next }))
    },
    [updateDraft],
  )

  const handleCollectUpstream = useCallback(async () => {
    if (!onCollectUpstream) {
      message.info(translate('canvasVideoWorkbench.t30Desc'))
      return
    }
    setBusy(true)
    try {
      const collected = await onCollectUpstream()
      if (!Array.isArray(collected) || collected.length === 0) {
        message.info(translate('canvasVideoWorkbench.t31Desc'))
        return
      }
      const incoming: WorkbenchResource[] = collected.map((r) =>
        canvasResourceOptionToWorkbenchResource(r, 'upstream'),
      )
      updateDraft((d) => ({ ...d, resourcePanel: mergeResources(d.resourcePanel, incoming) }))
      message.success(translate('canvasVideoWorkbench.tpl8Desc', { count: incoming.length }))
    } catch (err) {
      message.error(translate('canvasVideoWorkbench.tpl9Desc', { reason: err instanceof Error ? err.message : String(err) }))
    } finally {
      setBusy(false)
    }
  }, [onCollectUpstream, updateDraft])

  useEffect(() => {
    if (!open || !draft.autoCollectUpstream) {
      autoCollectTriggeredRef.current = false
      return
    }
    if (!onCollectUpstream || autoCollectTriggeredRef.current) return
    autoCollectTriggeredRef.current = true
    void handleCollectUpstream()
  }, [draft.autoCollectUpstream, handleCollectUpstream, onCollectUpstream, open])

  const handleAddResourcesFromProps = useCallback(
    (resources: CanvasResourceOption[] | undefined) => {
      if (!resources || resources.length === 0) return
      const incoming: WorkbenchResource[] = resources.map((r) =>
        canvasResourceOptionToWorkbenchResource(r, 'canvas'),
      )
      updateDraft((d) => ({ ...d, resourcePanel: mergeResources(d.resourcePanel, incoming) }))
    },
    [updateDraft],
  )

  const handleAddLocalResourcesFromProps = useCallback(
    (files: LocalResourceFile[] | undefined) => {
      if (!files || files.length === 0) return
      const incoming: WorkbenchResource[] = files.map((f) =>
        localResourceFileToWorkbenchResource(f),
      )
      updateDraft((d) => ({ ...d, resourcePanel: mergeResources(d.resourcePanel, incoming) }))
    },
    [updateDraft],
  )

  const handlePickLocal = useCallback(async () => {
    if (!onAddLocalResources) return
    try {
      handleAddLocalResourcesFromProps(await onAddLocalResources())
    } catch (err) {
      message.error(translate('canvasVideoWorkbench.tpl10Desc', { reason: err instanceof Error ? err.message : String(err) }))
    }
  }, [handleAddLocalResourcesFromProps, onAddLocalResources])

  const handlePickCanvas = useCallback(async () => {
    if (!onPickCanvasResources) return
    try {
      const candidates = await onPickCanvasResources()
      if (candidates.length === 0) return // hook 内部已 message 提示
      setCanvasPickerPurpose('resources')
      setCanvasPickerCandidates(candidates)
      setCanvasPickerOpen(true)
    } catch (err) {
      message.error(translate('canvasVideoWorkbench.tpl11Desc', { reason: err instanceof Error ? err.message : String(err) }))
    }
  }, [onPickCanvasResources])

  const handlePickSourceVideo = useCallback(() => {
    if (!onSelectVideo || !videoNodes || videoNodes.length === 0) return
    setCanvasPickerPurpose('source')
    setCanvasPickerCandidates(
      videoNodes.map((video) => ({
        ...video,
        kind: 'video' as const,
      })),
    )
    setCanvasPickerOpen(true)
  }, [onSelectVideo, videoNodes])

  const handlePickerConfirm = useCallback(
    (selected: CanvasResourceOption[]) => {
      setCanvasPickerOpen(false)
      setCanvasPickerCandidates([])
      if (canvasPickerPurpose === 'source') {
        const source = selected[0]
        if (source && onSelectVideo) {
          void onSelectVideo(source.url).catch((error) => {
            message.error(
              translate('canvasVideoWorkbench.tpl12Desc', { reason: error instanceof Error ? error.message : String(error) }),
            )
          })
        }
        return
      }
      handleAddResourcesFromProps(selected)
    },
    [canvasPickerPurpose, handleAddResourcesFromProps, onSelectVideo],
  )

  const handlePickerCancel = useCallback(() => {
    setCanvasPickerOpen(false)
    setCanvasPickerCandidates([])
  }, [])

  // 「添加资源」Dropdown 的菜单项：依赖稳定时一次性计算，避免每次 render 重建数组对象
  const addResourceMenuItems = useMemo<NonNullable<MenuProps['items']>>(() => {
    const items: NonNullable<MenuProps['items']> = []
    if (onAddLocalResources) {
      items.push({
        key: 'resource-from-file',
        icon: <Icons.FolderPlus size={14} />,
        label: translate('canvasVideoWorkbench.t32'),
        onClick: () => {
          setActiveTab('resources')
          void handlePickLocal()
        },
      })
    }
    if (onPickCanvasResources) {
      items.push({
        key: 'resource-from-canvas',
        icon: <Icons.Canvas size={14} />,
        label: translate('canvasVideoWorkbench.t33'),
        onClick: () => {
          setActiveTab('resources')
          void handlePickCanvas()
        },
      })
    }
    if (onCollectUpstream) {
      items.push({ type: 'divider' })
      items.push({
        key: 'resource-collect-upstream',
        icon: <Icons.Link size={14} />,
        label: translate('canvasVideoWorkbench.t34'),
        onClick: () => {
          setActiveTab('resources')
          void handleCollectUpstream()
        },
      })
    }
    if (onAddVideo || (onSelectVideo && videoNodes && videoNodes.length > 0)) {
      items.push({ type: 'divider' })
      if (onAddVideo) {
        items.push({
          key: 'video-from-file',
          icon: <Icons.Film size={14} />,
          label: translate('canvasVideoWorkbench.t35'),
          onClick: () => void onAddVideo(),
        })
      }
      if (onSelectVideo && videoNodes && videoNodes.length > 0) {
        items.push({
          key: 'video-source-from-canvas',
          icon: <Icons.Film size={14} />,
          label: translate('canvasVideoWorkbench.t36'),
          onClick: handlePickSourceVideo,
        })
      }
    }
    return items
  }, [
    onAddLocalResources,
    onPickCanvasResources,
    onCollectUpstream,
    onAddVideo,
    onSelectVideo,
    videoNodes,
    handlePickLocal,
    handlePickCanvas,
    handlePickSourceVideo,
    handleCollectUpstream,
  ])
  // 播放器快捷键：Space 播放/暂停、←/→ 逐帧、Shift+←/→ 5s 跳转、Home 回到开头、Esc 关闭。
  // 守卫：输入框 / 下拉菜单聚焦时不拦截。
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        // 先关最上层的资源选择器（antd Modal 自己的 Esc 处理已被本 window capture
        // 监听器拦下），否则按一次 Esc 会把整个工作台关掉。
        if (canvasPickerOpen) {
          setCanvasPickerOpen(false)
          return
        }
        if (cropMode) {
          handleCancelCrop()
          return
        }
        onClose()
        return
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const target = e.target as HTMLElement | null
      const inEditable =
        !!target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable ||
          target.closest(
            '.ant-select, .ant-dropdown-menu, [role="combobox"], [contenteditable="true"]',
          ) != null)
      if (inEditable) return
      const inSingleTimeline = !!target?.closest('.vwb-timeline')
      if (inSingleTimeline) return

      if (e.key === ' ' || e.code === 'Space') {
        e.preventDefault()
        handlePlayToggle()
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        if (e.shiftKey) seekRelative(-5)
        else stepFrame(-1)
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        if (e.shiftKey) seekRelative(5)
        else stepFrame(1)
      } else if (e.key === 'Home') {
        e.preventDefault()
        handleToStart()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [
    open,
    onClose,
    canvasPickerOpen,
    cropMode,
    handleCancelCrop,
    handlePlayToggle,
    stepFrame,
    handleToStart,
    seekRelative,
  ])

  const handleSaveAndClose = useCallback(async () => {
    if (projectReadOnly) {
      message.error(translate('canvasVideoWorkbench.t37Desc'))
      return
    }
    setSavingDraft(true)
    try {
      // 保存只持久化工作台工程数据（轨道/关键帧/资源/产物记录），随 onSave 写回当前画布节点；
      // 不再自动导出轨道、不再新建视频节点。轨道成果落画布属于显式操作：
      // 「导出当前轨道」后由产物面板的「添加到画布 / 替换当前节点」决定去向。
      await saveProjectNow(project)
      onClose()
    } catch (error) {
      message.error(error instanceof Error ? error.message : translate('canvasVideoWorkbench.t38'))
    } finally {
      setSavingDraft(false)
    }
  }, [onClose, project, projectReadOnly, saveProjectNow])

  if (!open) return null

  return (
    <div className="vwb-modal-overlay">
      <div className="vwb-shell">
        {/* ── 顶栏 ── */}
        <div className={`vwb-topbar${isPlatformDarwin ? ' darwin' : ''}`}>
          <div className="vwb-titlebox">
            <div className="vwb-kicker">Video Workbench</div>
            <div className="vwb-title">{node?.title ?? translate('canvasVideoWorkbench.t39')}</div>
          </div>
          <div className="vwb-topbar-info">
            {probe && (
              <>
                <span className="vwb-info-chip">
                  {probe.width}×{probe.height}
                </span>
                <span className="vwb-info-chip">{formatTimestamp(duration)}</span>
                <span className="vwb-info-chip">{probe.fps}fps</span>
                <span className="vwb-info-chip">{probe.videoCodec}</span>
              </>
            )}
          </div>
          <div className="vwb-topbar-actions">
            {(onAddVideo ||
              (onSelectVideo && videoNodes && videoNodes.length > 0) ||
              onAddLocalResources ||
              onPickCanvasResources ||
              onCollectUpstream) && (
              <Dropdown
                trigger={['click']}
                placement="bottomRight"
                overlayClassName="vwb-add-resource-menu"
                menu={{ items: addResourceMenuItems }}
              >
                <Button
                  size="small"
                  type={draft.resourcePanel.length === 0 ? 'primary' : 'default'}
                  icon={<Icons.Video size={14} />}
                  disabled={projectReadOnly}
                >
                  {translate('canvasVideoWorkbench.t75')}
                </Button>
              </Dropdown>
            )}
            <Button
              size="small"
              type="primary"
              loading={savingDraft}
              disabled={busy || projectReadOnly}
              onClick={() => void handleSaveAndClose()}
              icon={<Icons.Check size={14} />}
            >
              {translate('canvasVideoWorkbench.t76')}
            </Button>
            <Button size="small" type="text" onClick={onClose} icon={<Icons.X size={16} />}>
              {translate('canvasVideoWorkbench.t77')}
            </Button>
          </div>
        </div>

        {/* ── ffmpeg 未就绪提示 ── */}
        {ffmpegReady === false && (
          <div className="vwb-ffmpeg-warning">
            <Icons.AlertTriangle size={16} />
            <span>
              {ffmpegInstallProgress?.message ?? translate('canvasVideoWorkbench.t40Desc')}
              {ffmpegInstallProgress?.percent != null
                ? ` ${Math.round(ffmpegInstallProgress.percent)}%`
                : ''}
            </span>
            <Button
              size="small"
              type="primary"
              loading={ffmpegInstalling}
              onClick={() => void installFfmpeg()}
              icon={<Icons.Download size={14} />}
            >
              {ffmpegInstalling ? translate('canvasVideoWorkbench.t41') : translate('canvasVideoWorkbench.t42')}
            </Button>
          </div>
        )}
        {projectIssues.length > 0 && (
          <div
            className="vwb-project-warning"
            title={projectIssues.join('\n')}
            role={projectReadOnly ? 'alert' : 'status'}
          >
            <Icons.AlertTriangle size={15} />
            <span>
              {projectReadOnly
                ? translate('canvasVideoWorkbench.t43Desc')
                : translate('canvasVideoWorkbench.tpl13Desc', { count: projectIssues.length })}
            </span>
          </div>
        )}

        {/* ── 主体 ── */}
        <div className="vwb-body">
          {/* 左侧：视频预览 + 时间线 */}
          <div className="vwb-preview-pane">
            <div ref={videoStageRef} className="vwb-video-stage">
              {selectedResource && (
                <div className="vwb-preview-meta">
                  <Icons.Eye size={12} />
                  <span>{translate('canvasVideoWorkbench.tpl14Desc', { title: selectedResource.title })}</span>
                  <Button size="small" type="text" onClick={() => setSelectedResourceId(null)}>
                    {translate('canvasVideoWorkbench.t78')}
                  </Button>
                </div>
              )}
              {previewUrl && previewKind === 'video' ? (
                <video
                  ref={videoRef}
                  src={previewUrl}
                  preload="metadata"
                  onTimeUpdate={(e) => {
                    const t = e.currentTarget.currentTime
                    // 连播模式下 currentTime 无人消费（控件显示 playbackGlobalTime、
                    // 编辑轨道读取 playbackGlobalTime，跳过 setCurrentTime 避免一次全量 re-render；
                    // 只把时间转发给连播状态机驱动播放头。
                    if (isPlayback) playbackOnTimeUpdate(t)
                    else setCurrentTime(t)
                  }}
                  onLoadedMetadata={(e) => {
                    const d = e.currentTarget.duration
                    if (Number.isFinite(d) && d > 0) setVideoMetaDuration(d)
                    if (e.currentTarget.videoWidth > 0 && e.currentTarget.videoHeight > 0) {
                      setVideoMetaSize({
                        width: e.currentTarget.videoWidth,
                        height: e.currentTarget.videoHeight,
                      })
                    }
                    // probe 失败/ffmpeg 缺失时的兜底：主源预览的 <video> 元素同样拿得到
                    // 真实时长，复用资源面板的 metadata 回填管线（buffer + flush +
                    // backfillVideoWorkbenchProjectResourceMetadata），把默认 8s 占位
                    // clip 扩展到真实时长；probe 成功路径已扩展过时这里是 no-op。
                    if (node && !selectedResource && !isPlayback && Number.isFinite(d) && d > 0) {
                      handleResourceMeta(`source:${node.id}`, {
                        durationSec: d,
                        ...(e.currentTarget.videoWidth > 0
                          ? { width: e.currentTarget.videoWidth }
                          : {}),
                        ...(e.currentTarget.videoHeight > 0
                          ? { height: e.currentTarget.videoHeight }
                          : {}),
                      })
                    }
                    if (cropMode) requestAnimationFrame(updateCropMediaBounds)
                  }}
                  onPlay={playbackOnPlay}
                  onPause={playbackOnPause}
                  onEnded={isPlayback ? playbackOnEnded : undefined}
                  className="vwb-video"
                />
              ) : previewUrl && previewKind === 'image' ? (
                <img
                  src={previewUrl}
                  alt={selectedResource?.title ?? ''}
                  className="vwb-video"
                  style={{ objectFit: 'contain' }}
                />
              ) : previewUrl && previewKind === 'audio' ? (
                <div className="vwb-audio-preview">
                  <Icons.AudioLines size={42} />
                  <strong>{selectedResource?.title ?? translate('canvasVideoWorkbench.t44')}</strong>
                  <audio src={previewUrl} controls preload="metadata" />
                </div>
              ) : (
                <div className="vwb-video-empty">
                  <Icons.Film size={48} />
                  <span>{translate('canvasVideoWorkbench.t79')}</span>
                </div>
              )}
              {cropMode && cropMediaBounds && previewKind === 'video' && !isPlayback && (
                <VideoCropOverlay
                  bounds={cropMediaBounds}
                  rect={cropRect}
                  sourceWidth={probe?.width ?? videoMetaSize?.width ?? 0}
                  sourceHeight={probe?.height ?? videoMetaSize?.height ?? 0}
                  busy={busy}
                  onConfirm={(selection) => void handleConfirmCrop(selection)}
                  onCancel={handleCancelCrop}
                />
              )}
            </div>

            {/* 自定义播放控制条（连播 / 单独预览 / 源视频共用） */}
            {previewUrl && (
              <div className="vwb-player-controls">
                <button
                  className="vwb-player-btn"
                  onClick={() => stepFrame(-1)}
                  disabled={previewKind !== 'video'}
                  aria-label={translate('canvasVideoWorkbench.t57')}
                  title={translate('canvasVideoWorkbench.t58')}
                >
                  <Icons.ChevronLeft size={16} />
                </button>
                <button
                  className="vwb-player-btn vwb-player-play"
                  onClick={handlePlayToggle}
                  disabled={!isPlayback && previewKind !== 'video'}
                  aria-label={playbackPlaying ? translate('canvasVideoWorkbench.t45') : translate('canvasVideoWorkbench.t46')}
                  title={playbackPlaying ? translate('canvasVideoWorkbench.t47') : translate('canvasVideoWorkbench.t48')}
                >
                  {playbackPlaying ? <Icons.Pause size={18} /> : <Icons.Play size={18} />}
                </button>
                <button
                  className="vwb-player-btn"
                  onClick={() => stepFrame(1)}
                  disabled={previewKind !== 'video'}
                  aria-label={translate('canvasVideoWorkbench.t59')}
                  title={translate('canvasVideoWorkbench.t60')}
                >
                  <Icons.ChevronRight size={16} />
                </button>
                <button
                  className="vwb-player-btn"
                  onClick={() => void handleCaptureCurrentFrame()}
                  disabled={previewKind !== 'video' || busy || ffmpegReady !== true}
                  aria-label={translate('canvasVideoWorkbench.t61')}
                  title={translate('canvasVideoWorkbench.t62')}
                >
                  <Icons.Camera size={15} />
                </button>
                <span className="vwb-player-time">
                  {formatTimestamp(isPlayback ? playbackGlobalTime : currentTime)}
                </span>
                <span className="vwb-player-divider">/</span>
                <span className="vwb-player-duration">
                  {formatTimestamp(isPlayback ? playbackTotal : duration)}
                </span>
                <Dropdown
                  menu={{
                    items: PLAYBACK_RATES.map((rate) => ({
                      key: String(rate),
                      label: formatPlaybackRate(rate),
                    })),
                    selectedKeys: [String(playbackRate)],
                    onClick: ({ key }) => setPlaybackRate(Number(key)),
                  }}
                  trigger={['click']}
                >
                  <button
                    className="vwb-player-btn vwb-player-rate"
                    aria-label={translate('canvasVideoWorkbench.t63')}
                    title={translate('canvasVideoWorkbench.t64')}
                  >
                    {formatPlaybackRate(playbackRate)}
                  </button>
                </Dropdown>
                {selectedClip ? (
                  <div className="vwb-player-clip-actions" aria-label={translate('canvasVideoWorkbench.t65')}>
                    <span className="vwb-player-clip-label">
                      {selectedClipIds.length > 1
                        ? translate('canvasVideoWorkbench.tpl15Desc', { count: selectedClipIds.length })
                        : translate('canvasVideoWorkbench.t49')}
                    </span>
                    <button
                      className="vwb-player-btn"
                      onClick={(event) => {
                        event.stopPropagation()
                        handleDuplicateClip(selectedClip.id)
                      }}
                      disabled={busy || projectReadOnly}
                      aria-label={translate('canvasVideoWorkbench.t66')}
                      title={translate('canvasVideoWorkbench.t66')}
                    >
                      <Icons.Copy size={14} />
                      <span>{translate('canvasVideoWorkbench.t80')}</span>
                    </button>
                    <button
                      className="vwb-player-btn"
                      onClick={(event) => {
                        event.stopPropagation()
                        void handleMaterializeClip(selectedClip, 'add')
                      }}
                      disabled={busy || !onMaterializeOutput}
                      aria-label={translate('canvasVideoWorkbench.t67')}
                      title={translate('canvasVideoWorkbench.t68Desc')}
                    >
                      <Icons.Plus size={14} />
                      <span>{translate('canvasVideoWorkbench.t81')}</span>
                    </button>
                    <button
                      className="vwb-player-btn"
                      onClick={(event) => {
                        event.stopPropagation()
                        void handleMaterializeClip(selectedClip, 'replace')
                      }}
                      disabled={busy || !onMaterializeOutput}
                      aria-label={translate('canvasVideoWorkbench.t69')}
                      title={translate('canvasVideoWorkbench.t70Desc')}
                    >
                      <Icons.Refresh size={14} />
                      <span>{translate('canvasVideoWorkbench.t82')}</span>
                    </button>
                    <button
                      className="vwb-player-btn vwb-player-btn-danger"
                      onClick={(event) => {
                        event.stopPropagation()
                        handleRemoveClip(selectedClip.id)
                      }}
                      disabled={busy || projectReadOnly}
                      aria-label={translate('canvasVideoWorkbench.t71')}
                      title={translate('canvasVideoWorkbench.t71')}
                    >
                      <Icons.Trash size={14} />
                      <span>{translate('canvasVideoWorkbench.t83')}</span>
                    </button>
                  </div>
                ) : null}
                <div className="vwb-player-spacer" />
                <button
                  className="vwb-player-btn"
                  onClick={handleToStart}
                  aria-label={translate('canvasVideoWorkbench.t72')}
                  title={translate('canvasVideoWorkbench.t73')}
                >
                  <Icons.RotateCcw size={14} />
                </button>
              </div>
            )}

            <VideoWorkbenchMultiTrackTimeline
              project={project}
              busy={busy}
              readOnly={projectReadOnly}
              selectedClipIds={selectedClipIds}
              playheadSec={playbackGlobalTime}
              taskStatusByResourceId={taskStatusByResourceId}
              canUndo={canUndo}
              canRedo={canRedo}
              onSelectionChange={handleSelectClips}
              onPreviewResource={handlePreviewResource}
              onSeek={handlePlaybackSeek}
              onCommand={applyProjectCommand}
              onUpdateProject={updateProject}
              onUndo={undoProject}
              onRedo={redoProject}
              onOpenFrames={() => setActiveTab('frames')}
              onOpenEdit={() => setActiveTab('edit')}
              onOpenOutput={() => setActiveTab('output')}
            />
          </div>

          {/* 右侧：Tab 面板 */}
          <div className="vwb-side-pane">
            <div className="vwb-workflow-strip" aria-label={translate('canvasVideoWorkbench.t74')}>
              <span className={activeTab === 'resources' ? 'is-active' : ''}>{translate('canvasVideoWorkbench.t84')}</span>
              <Icons.ChevronRight size={13} />
              <span className={activeTab === 'frames' ? 'is-active' : ''}>{translate('canvasVideoWorkbench.t85')}</span>
              <Icons.ChevronRight size={13} />
              <span className={activeTab === 'edit' ? 'is-active' : ''}>{translate('canvasVideoWorkbench.t86')}</span>
              <Icons.ChevronRight size={13} />
              <span className={activeTab === 'output' ? 'is-active' : ''}>{translate('canvasVideoWorkbench.t87')}</span>
            </div>
            <Segmented
              value={activeTab}
              onChange={(v) => setActiveTab(v as 'resources' | 'frames' | 'edit' | 'output')}
              options={[
                { label: translate('canvasVideoWorkbench.t50'), value: 'resources' },
                { label: translate('canvasVideoWorkbench.t51'), value: 'frames' },
                { label: translate('canvasVideoWorkbench.t52'), value: 'edit' },
                { label: translate('canvasVideoWorkbench.t53'), value: 'output' },
              ]}
              block
              size="small"
            />

            {activeTab === 'resources' && (
              <VideoWorkbenchResourcePanel
                resources={draft.resourcePanel}
                track={draft.track}
                usedResourceIds={usedResourceIds}
                autoCollectUpstream={draft.autoCollectUpstream}
                busy={busy}
                readOnly={projectReadOnly}
                onAddToTrack={handleAddResourceToTrack}
                onPreview={handlePreviewResource}
                onRemoveResource={handleRemoveResource}
                onAutoCollectToggle={handleAutoCollectToggle}
                onCollectUpstream={() => void handleCollectUpstream()}
                onPickLocal={onAddLocalResources ? () => void handlePickLocal() : undefined}
                onPickCanvas={onPickCanvasResources ? () => void handlePickCanvas() : undefined}
                onResourceMeta={handleResourceMeta}
              />
            )}

            {activeTab === 'frames' && (
              <VideoWorkbenchFramePanel
                draft={draft}
                busy={busy || projectReadOnly}
                progress={progress}
                progressStage={progressStage}
                ffmpegReady={ffmpegReady}
                onExtract={extractKeyframes}
                onConfigChange={(cfg) => {
                  updateDraft((d) => ({ ...d, extractConfig: cfg }))
                }}
                onSeek={seekTo}
                onExport={handleExportKeyframes}
                onRemoveKeyframes={(indexes) => {
                  const indexesToRemove = new Set(indexes)
                  updateDraft((d) => ({
                    ...d,
                    keyframes: d.keyframes.filter(
                      (keyframe) => !indexesToRemove.has(keyframe.index),
                    ),
                  }))
                }}
              />
            )}

            {activeTab === 'edit' && (
              <VideoWorkbenchEditPanel
                probe={probe}
                busy={busy || projectReadOnly}
                progress={progress}
                ffmpegReady={ffmpegReady}
                probeFailed={probeFailed}
                fallbackDuration={videoMetaDuration}
                onProcess={handleProcess}
                onStartCrop={handleStartCrop}
                onOutput={recordOutputs}
              />
            )}

            {activeTab === 'output' && (
              <VideoWorkbenchOutputPanel
                outputs={draft.outputs}
                trackLength={project.tracks.reduce((count, track) => count + track.clips.length, 0)}
                busy={busy || projectReadOnly}
                exportLabel={translate('canvasVideoWorkbench.t88')}
                exportHint={translate('canvasVideoWorkbench.tpl22Desc')}
                onExportTrack={() => void handleExportTrack()}
                onAddToCanvas={(output) => void handleMaterializeOutput(output, 'add')}
                onReplaceCurrent={(output) => void handleMaterializeOutput(output, 'replace')}
              />
            )}
          </div>
        </div>
      </div>
      {canvasPickerOpen && (
        <VideoWorkbenchResourcePicker
          open
          candidates={canvasPickerCandidates}
          selectionMode={canvasPickerPurpose === 'source' ? 'single' : 'multiple'}
          title={canvasPickerPurpose === 'source' ? translate('canvasVideoWorkbench.t54') : translate('canvasVideoWorkbench.t33')}
          confirmLabel={canvasPickerPurpose === 'source' ? translate('canvasVideoWorkbench.t55') : translate('canvasVideoWorkbench.t56')}
          onConfirm={handlePickerConfirm}
          onCancel={handlePickerCancel}
        />
      )}
    </div>
  )
}
