/**
 * 远程对话页。
 *
 * 接替桌面端会话：进入即拉全量历史，随后经云端中继 WebSocket 增量跟流；
 * 发送消息走 submitTurn（与桌面端发送同一会话同一回合机制）。
 * 路由带 deviceId 时所有调用与 sub/unsub 定向到该电脑；onShow 校验其在线状态，
 * 离线显示顶部提示条（仍可看历史）。
 *
 * 能力面（2026-10-14 扩展）：
 *   配置条    助手 / 模型 / 权限策略 / 推理强度 / 工作流 / 项目 → 半屏面板切换
 *   附件      图片/文件上传（桌面端落盘）→ 随回合提交；技能/命令快捷插入
 *   语音      按住说话 → 桌面端转写（本地 SenseVoice → 云渠道）→ 填入输入框
 *   命令      / 前缀补全 → executeCommand（设置型主进程生效，技能型转发 agent）
 *   定时任务  独立任务页（pages/session-tasks，chat 页菜单跳转）
 *   分支      长按用户气泡「从此处分支」→ 复制子会话；lineage-banner 展示分支关系
 *
 * 渲染分层：BridgeEvent → chat-reducer(消息列表) → chat-view(渲染项+时间分界) → setData。
 * 流式期间 setData 做了 100ms 合并节流，避免高频 delta 卡顿。
 * 滚动策略：贴底才跟随流式自动回底；用户上滑查看历史即停止跟随（悬浮「最新」回底）。
 */

import * as bridge from '../../api/bridge'
import type { BridgeSessionQueue } from '../../api/bridge'
import { buildQueueView, isTurnQueued, type QueueItemView } from '../../utils/queue-view'
import {
  applyEvents,
  dedupeAssistantMessages,
  emptyTimeline,
  filterUnseenEvents,
  withServerRunning,
  type ChatTimeline,
} from '../../utils/chat-reducer'
import {
  ATTACHMENT_ONLY_FALLBACK_TEXT,
  assignTimelineGaps,
  buildTimelineItems,
  collapseFinishedTurns,
  displayTextOf,
  filterExecutionDetails,
  isAttachmentOnlyText,
  type TimelineItem,
  type TimelineUserAttachment,
} from '../../utils/chat-view'
import {
  buildTurnRail,
  pickActiveTurnKey,
  TURN_ACTIVATION_MARGIN_PX,
  type TurnRailItem,
} from '../../utils/turn-rail'
import {
  loadChatSnapshot,
  mapToRecord,
  recordToMap,
  saveChatSnapshot,
  type ChatSnapshot,
  type SentAttachmentView,
} from '../../utils/chat-cache'
import {
  dropQueuedMessage,
  enqueueMessage,
  loadSendQueue,
  makeClientId,
  MAX_SEND_ATTEMPTS,
  nextSendable,
  patchQueuedMessage,
  sendFailureMessage,
  type QueuedMessage,
} from '../../utils/send-queue'
import {
  mergeEvents,
  normalizeTextEvents,
  sortEvents,
  type MergeEventsResult,
} from '../../utils/chat-order'
import { markdownPlainText } from '../../utils/markdown'
import { formatRelativeTime } from '../../utils/format'
import { logMobileError } from '../../utils/logger'
import {
  buildApprovalCardViews,
  buildQuestionAnswerPayload,
  buildQuestionCardViews,
  buildQuestionSkipPayload,
  emptyQuestionDraft,
  questionDraftKey,
  type ApprovalCardView,
  type QuestionCardView,
  type QuestionDraft,
} from '../../utils/interaction-view'
import { PERMISSION_LABELS, REASONING_LABELS } from '../../utils/session-config'
import {
  parseComposerModelRef,
  readComposerModelCache,
  rememberLastComposerModel,
  sortComposerModelOptions,
  toggleComposerModelPin,
} from '../../utils/composer-model-cache'
import {
  MAX_ATTACHMENTS,
  pickImages,
  pickMessageFiles,
  uploadAttachment,
  type AttachMenuItem,
  type LocalAttachment,
} from '../../utils/attachment-flow'
import { ensurePrivacyAuthorized } from '../../utils/privacy'
import { getItem, setItem, StorageKeys } from '../../utils/storage'
import { getThemeTextColor, syncPageTheme } from '../../utils/theme'

interface ComposerAttachmentView {
  type: 'image' | 'file'
  path: string
  name: string
  /** 本地临时路径（图片上传前预览；上传后用桌面端预览地址） */
  localPath?: string
  uploaded: boolean
}

interface ChipView {
  key: string
  label: string
  value: string
}

/** 已送达桥接端、但真实 user_message 事件还没回来的本地占位（防止消息闪一下消失） */
interface ConfirmedView {
  key: string
  text: string
  attachments: SentAttachmentView[]
  createdAt: string
  /** submitTurn 返回的回合 id：排队中（目标端有活跃回合）时按它显示「排队中」 */
  turnId?: string
}

interface PanelOptionView {
  id: string
  label: string
  sub?: string
  checked?: boolean
  disabled?: boolean
  /** 置顶态（仅模型面板项携带）：置顶项排最前并显示图钉 */
  pinned?: boolean
}

type PanelKind =
  | 'agent'
  | 'model'
  | 'permission'
  | 'reasoning'
  | 'workflow'
  | 'project'
  | 'skill'
  | 'command'
  | 'branch'

interface ChatPageData {
  sessionId: string
  /** 定向的桌面端 deviceId（'' = 主桌面端；路由传入） */
  deviceId: string
  /** 所选电脑是否离线（离线仍可看历史，顶部提示条） */
  deviceOffline: boolean
  title: string
  updatedAtLabel: string
  items: TimelineItem[]
  running: boolean
  /** 轮次轨道数据（见 utils/turn-rail）；少于两轮时组件自身不渲染 */
  turns: TurnRailItem[]
  /** 当前轮次 key：按滚动位置算出，驱动轨道刻度高亮 */
  activeTurnKey: string
  inputText: string
  loading: boolean
  connected: boolean
  /**
   * 数值滚动位置。原来用常驻 scroll-into-view 锚点，与 scroll-anchoring 互相抢位置，
   * 流式重绘时来回抖屏；改成交替的大数值，只在「贴底跟随」需要回底时变更。
   */
  scrollTop: number
  /** 悬浮「最新」按钮显隐（用户上滑查看历史时出现） */
  showJumpLatest: boolean
  /** 历史向上翻页中（顶部提示「加载更早消息…」） */
  loadingEarlier: boolean
  /** 首屏历史已经成功返回；与空历史及请求失败区分 */
  historyLoaded: boolean
  historyError: string
  /** 是否还有更早历史（false 或旧版桌面端缺省时顶部显示「已到最前面」仅当确认拉完） */
  hasMoreHistory: boolean
  /** 隐藏工具调用与思考记录（沿用旧存储键，兼容已有本地偏好） */
  hideExecutionDetails: boolean
  /** 键盘弹起中（dock 安全区让位，避免与键盘高度叠加出缝） */
  keyboardOpen: boolean
  // ── 分支（Session Fork 血缘横幅） ──
  /** fork 来源会话标题（'' = 当前会话不是 fork 副本，横幅隐藏） */
  lineageSourceTitle: string
  /** 直接子分支数（0 = 横幅右半隐藏） */
  lineageChildCount: number
  // ── 配置条与面板 ──
  chips: ChipView[]
  panelShow: boolean
  panelKind: PanelKind | ''
  panelTitle: string
  panelMode: 'list' | 'slider'
  panelOptions: PanelOptionView[]
  panelSliderOptions: string[]
  panelSliderIndex: number
  panelLoading: boolean
  panelEmpty: string
  /** 模型面板的长按置顶提示（仅模型面板非空） */
  panelPinHint: string
  // ── 输入扩展 ──
  attachments: ComposerAttachmentView[]
  /** 附件菜单弹层（照片/文件/技能/命令） */
  attachShow: boolean
  attachItems: AttachMenuItem[]
  /** 模型配置弹层（模型列表 / 推理强度 / 权限） */
  configShow: boolean
  configModels: { id: string; label: string; sub?: string; checked?: boolean; pinned?: boolean }[]
  configEfforts: { id: string; label: string }[]
  configEffortIndex: number
  configPermissionLabel: string
  commands: bridge.BridgeCommandItem[]
  /** 斜杠命令补全面板显隐（输入以 / 开头且尚未带参数时显示） */
  showCommands: boolean
  /** 桌面端支持 /v1/skills（false = 旧版桌面端，附件菜单隐藏技能入口） */
  skillsAvailable: boolean
  recording: boolean
  transcribing: boolean
  // ── 挂起交互卡（权限审批 + 用户问答，置于输入区上方） ──
  approvalCards: (ApprovalCardView & { busy?: boolean })[]
  questionCards: QuestionCardView[]
  // ── 待执行队列（当前回合运行中时后续消息在桌面端排队） ──
  /** 队列卡片条目（空 = 卡片隐藏） */
  queueItems: QueueItemView[]
  /** 队列暂停原因（上一回合出错暂停；'' = 正常） */
  queuePausedReason: string
}

const FLUSH_INTERVAL_MS = 100
/** 挂起交互轮询间隔：回合进行中或有卡片挂起时 3s，空闲 15s 兜底（桌面端无下行推送） */
const INTERACTION_POLL_ACTIVE_MS = 3_000
const INTERACTION_POLL_IDLE_MS = 15_000
/** 距底部 ≤ 该像素视为「贴底」：贴底才跟随流式内容自动回底 */
const BOTTOM_STICKY_THRESHOLD_PX = 100
/** 松手后惯性滚动仍视为用户滚动的窗口（ms），窗口外的 scroll 事件是程序化回底/锚定调整 */
const SCROLL_MOMENTUM_WINDOW_MS = 800
/** scroll-top 回底值：交替 ±1 保证每次需要回底时值都会变化 */
const BOTTOM_SCROLL_VALUE = 99_999_999

/**
 * SelectorQuery.exec 的回参元素。typings 里 exec 的回参是 any[]，
 * 这里自己收窄成「可能缺字段的矩形」，避免把 any 泄进业务代码。
 */
interface MeasuredRect {
  top?: number
  height?: number
  scrollTop?: number
}

/** 轮次轨道组件实例上用到的极小接口（避免把整个组件类型拖进页面） */
interface TurnRailHandle {
  closePreview?: () => void
}

/** 单张图片保存到系统相册（回调 → Promise；拒绝授权时 errMsg 带 auth deny） */
function saveImageToPhotosAlbum(filePath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    wx.saveImageToPhotosAlbum({
      filePath,
      success: () => resolve(),
      fail: (err) => reject(new Error(err.errMsg ?? 'saveImageToPhotosAlbum fail')),
    })
  })
}

Page({
  data: {
    sessionId: '',
    deviceId: '',
    deviceOffline: false,
    title: '对话',
    updatedAtLabel: '',
    items: [],
    running: false,
    /** 轮次轨道数据（见 utils/turn-rail）；少于两轮时组件自身不渲染 */
    turns: [] as TurnRailItem[],
    /** 当前轮次 key：按滚动位置算出，驱动轨道刻度高亮 */
    activeTurnKey: '',
    inputText: '',
    loading: true,
    connected: false,
    scrollTop: 0,
    showJumpLatest: false,
    loadingEarlier: false,
    historyLoaded: false,
    historyError: '',
    hasMoreHistory: false,
    hideExecutionDetails: false,
    keyboardOpen: false,
    lineageSourceTitle: '',
    lineageChildCount: 0,
    chips: [] as ChipView[],
    panelShow: false,
    panelKind: '' as PanelKind | '',
    panelTitle: '',
    panelMode: 'list',
    panelOptions: [] as PanelOptionView[],
    panelSliderOptions: [] as string[],
    panelSliderIndex: 0,
    panelLoading: false,
    panelEmpty: '',
    /** 模型面板的长按置顶提示（仅模型面板非空；sheet-panel 空值不渲染提示行） */
    panelPinHint: '',
    attachments: [] as ComposerAttachmentView[],
    /** 附件菜单弹层（照片/文件/技能/命令） */
    attachShow: false,
    attachItems: [] as AttachMenuItem[],
    /** 模型配置弹层（模型列表 / 推理强度 / 权限） */
    configShow: false,
    configModels: [] as {
      id: string
      label: string
      sub?: string
      checked?: boolean
      pinned?: boolean
    }[],
    configEfforts: [] as { id: string; label: string }[],
    configEffortIndex: 0,
    configPermissionLabel: '',
    commands: [] as bridge.BridgeCommandItem[],
    showCommands: false,
    skillsAvailable: false,
    recording: false,
    transcribing: false,
    approvalCards: [] as ApprovalCardView[],
    questionCards: [] as QuestionCardView[],
    queueItems: [] as QueueItemView[],
    queuePausedReason: '',
  } as ChatPageData,

  /** 最近一次渲染的消息快照（节流合并的基准） */
  latestTimeline: null as ChatTimeline | null,
  flushTimer: 0 as ReturnType<typeof setTimeout> | 0,
  closeStream: null as (() => void) | null,
  /** 已送达但还没等到真实回包的本地气泡（按文本匹配清除，防双气泡 / 防闪屏） */
  confirmedViews: [] as ConfirmedView[],
  /** 最近一次收到事件的时间（watchdog 判卡死用） */
  lastEventAt: 0,
  /** 运行中卡死看门狗：running 且长时间无事件 → 重拉全量校正 */
  watchdogTimer: 0 as ReturnType<typeof setInterval> | 0,
  /** 选项目录（进入会话拉一次，配置面板数据源） */
  catalog: null as bridge.BridgeCatalog | null,
  /** 当前运行配置（chips 数据源） */
  runtime: null as bridge.BridgeSessionRuntime | null,
  /**
   * 附件视图按「渲染项 key」索引（原先按消息文本索引，同文本会串图）。
   * 乐观气泡被真实事件替换时把视图迁移到真实 key，刷新后由快照恢复。
   */
  attachmentViews: {} as Record<string, SentAttachmentView[]>,
  /** 用户主动展开的思考段落；流式重绘时保留展开状态。 */
  expandedThinkingKeys: new Set<string>(),
  /** 命令目录原始数据（补全过滤用） */
  commandCatalog: [] as bridge.BridgeCommandItem[],
  /** 技能目录原始数据（技能选择面板数据源；旧版桌面端为空） */
  skillCatalog: [] as bridge.BridgeSkillItem[],
  /** 当前会话分支血缘（横幅与跳转数据源；null = 非分支会话） */
  lineage: null as bridge.BridgeLineage | null,
  /** 直接子分支（点开分支列表用） */
  lineageChildren: [] as bridge.BridgeLineage[],
  /** 已发起过缓存解析的 media 消息 key（解析失败会回滚，允许下次重试） */
  mediaResolvedKeys: new Set<string>(),
  /** media 图片解析结果（key → 本地预览路径数组）；实例级持久化 + 写快照，刷新不再消失 */
  mediaPreviews: new Map<string, string[]>(),
  /** 正在保存到相册的 media 消息 key（防重复点击；渲染态经 decorateItem 回填） */
  mediaSavingKeys: new Set<string>(),
  /** 已发起过缓存解析的历史附件用户消息 key（失败回滚，允许重试） */
  userAttachResolvedKeys: new Set<string>(),
  /** 历史附件图片解析结果（消息 key → 桌面路径 → 本地缓存路径） */
  userAttachPreviews: {} as Record<string, Record<string, string>>,
  /** 工具横线分块被用户临时展开的 key */
  expandedDividerKeys: new Set<string>(),
  /** 单条工具行被展开查看详情的 key */
  expandedToolKeys: new Set<string>(),
  /**
   * 轮次锚点的内容偏移（anchorId → px）。
   * 只在轮次结构变化时量一次：流式追加只往末尾长，旧轮位置不会动。
   */
  turnTops: new Map<string, number>(),
  /** 上次同步给组件的轮次表 JSON；摘要变化也要推给组件，见 syncTurnRail */
  turnSignature: '',
  /** 上次量过的锚点集合；只有它变了才重量 */
  turnAnchors: '',
  /** 轨道组件实例缓存：scroll 事件里每次 selectComponent 太浪费 */
  turnRailRef: null as TurnRailHandle | null,
  /** 设备列表订阅取消函数（onShow 校验所选电脑在线状态 + 实时刷新） */
  unsubscribeDevices: null as (() => void) | null,
  /** 已加载的全部历史事件（按 seq 升序累积；向上翻页时前插） */
  allEvents: [] as bridge.BridgeEvent[],
  /** 中继重连会重放当前回合事件；页面级 ID 集合去重，避免 delta 被二次拼接。 */
  seenEventIds: new Set<string>(),
  /** 与桌面端 ChatView 对齐：每页完整 12 个 turn；eventLimit 是软上限，单个 turn 不会被切碎。 */
  historyTurnPageSize: 12,
  historyEventPageLimit: 1200,
  /** 原始事件游标，即使服务端映射器过滤掉本页所有事件也能继续向前翻页。 */
  historyCursor: null as number | null,
  historyGeneration: 0,
  /** 挂起交互轮询定时器（自适应间隔；onUnload 回收） */
  interactionTimer: 0 as ReturnType<typeof setTimeout> | 0,
  /** 页面已卸载标记：在途轮询回来后不得再布防下一轮（防 onUnload 后定时器泄漏） */
  interactionPollStopped: false,
  /** 服务端挂起交互原始快照（用于新旧对比与乐观移除） */
  pendingApprovals: [] as bridge.BridgeApprovalItem[],
  pendingQuestions: [] as bridge.BridgeQuestionItem[],
  /** 问答卡本地草稿（cardKey = `${questionId}#${index}`） */
  questionDrafts: {} as Record<string, QuestionDraft>,
  /** 应答提交中的卡片（审批 requestId / 问答 questionId），渲染 busy 态防重复提交 */
  submittingKeys: new Set<string>(),
  /** 桌面端排队中的回合 id（本地「已送达待回显」气泡据此显示排队态） */
  queuedTurnIds: new Set<string>(),
  /** 队列快照拉取失败标记（旧版桌面端 404 时停拉，避免每个轮询 tick 都白打一次） */
  queueProbeUnsupported: false,
  /** media 图片解析失败记忆（key → 失败时的路径签名；路径变化才允许自动重试） */
  mediaFailedKeys: new Map<string, string>(),
  /** 历史用户附件解析失败记忆（同上，防每次重绘都对中继无限重试） */
  userAttachFailedKeys: new Map<string, string>(),
  /**
   * 用户滚动意图：true = 贴底，跟随流式内容自动回底；
   * 用户上滑查看历史后转 false，流式刷新不再回底（不再抢滚动视口）。
   */
  stickBottom: true as boolean,
  /** scroll-view 视口高度 px（onReady 测量；键盘弹起后复测），用于算距底距离 */
  scrollViewHeight: 0 as number,
  /** 手指正按在消息区上（拖拽中的 scroll 事件才算用户滚动） */
  scrollTouching: false as boolean,
  /** 最近一次松手时间戳：松手后的惯性滚动在窗口期内仍视为用户滚动 */
  lastScrollTouchEndAt: 0 as number,
  /** 最近一次滚动位置（写快照，返回后保持在原位） */
  lastScrollTop: 0 as number,
  /** 回底用的滚动值：交替取两个大数，保证每次 setData 都会重新触发 scroll-top */
  scrollTick: 0 as number,
  /** 页面是否已完成首次初始化：onShow 只有首次才全量 init，之后只做增量对账 */
  initialized: false as boolean,
  /** 本次是否从本地快照恢复（避免首屏闪「加载历史…」并保留已有视图） */
  restoredFromSnapshot: false as boolean,
  /** 服务端权威 running（getMessages 返回），本地归约不得覆盖它 */
  serverRunning: false as boolean,
  /** 已接收事件流的最大 seq，用于检测跨批次缺口 */
  lastStreamSeq: 0 as number,
  /** 对账请求 in-flight 标记：流式缺帧可能连续触发，避免并发重拉 */
  reconcileInFlight: false as boolean,
  /** 最近一次顶部加载时间戳：scrolltoupper 因整表重渲染被程序化重触发时冷却拦截 */
  lastTopLoadAt: 0 as number,
  /** 待发队列串行 drain 中的标记 */
  drainInFlight: false as boolean,
  /** 快照写入节流定时器 */
  snapshotTimer: 0 as ReturnType<typeof setTimeout> | 0,

  onLoad(options: Record<string, string | undefined>) {
    this.expandedThinkingKeys = new Set<string>()
    this.interactionPollStopped = false
    const deviceId = options.deviceId ?? ''
    if (!deviceId) {
      // 聊天必须继承项目层传入的电脑，缺少上下文时回到顶层重新选择。
      // 「工作台」是 tabBar 页：redirectTo 不能跳 tab 页，用 reLaunch 清栈
      wx.reLaunch({ url: '/pages/home/index' })
      return
    }
    const sessionId = options.sessionId ?? ''
    if (!sessionId) {
      wx.showToast({ title: '缺少会话 ID', icon: 'none' })
      setTimeout(() => wx.navigateBack(), 600)
      return
    }
    this.setData({
      sessionId,
      deviceId,
      title: options.title ? decodeURIComponent(options.title) : '对话',
      // 工具记录显隐是本地持久偏好，进入页面即生效
      hideExecutionDetails: getItem<boolean>(StorageKeys.chatHideToolEvents) === true,
    })
    // 先从本地快照恢复时间线：首屏秒开、返回不白屏、图片预览不丢
    this.restoreSnapshot(sessionId)
    // presence 增量：所选电脑上下线时刷新顶部离线提示条
    this.unsubscribeDevices = bridge.onRelayDevicesChanged(() => this.refreshDeviceOnline())
    // 配置目录/命令目录/技能目录异步补齐，不阻塞首屏历史
    void this.loadCatalog()
    void this.loadCommands()
    void this.loadSkills()
  },

  /** 本地快照 → 首屏视图（不等网络；随后 init() 用服务端数据对账） */
  restoreSnapshot(sessionId: string) {
    const snapshot = loadChatSnapshot(sessionId)
    if (snapshot == null || snapshot.events.length === 0) return
    // 旧版本可能把「回放 delta + 历史 complete」一起写进了快照，恢复时先净化，
    // 否则脏事件集会一直跟着页面，agent 输出反复显示两遍。
    this.allEvents = sortEvents(normalizeTextEvents(snapshot.events))
    this.seenEventIds = new Set(this.allEvents.map((event) => event.id))
    this.lastStreamSeq = this.allEvents.reduce((max, event) => Math.max(max, event.seq ?? 0), 0)
    this.historyCursor = snapshot.cursor ?? null
    this.serverRunning = snapshot.running
    this.attachmentViews = { ...(snapshot.sentAttachments ?? {}) }
    this.mediaPreviews = recordToMap(snapshot.mediaPreviews)
    this.userAttachPreviews = { ...(snapshot.userAttachPreviews ?? {}) }
    this.latestTimeline = withServerRunning(
      applyEvents(emptyTimeline(), this.allEvents),
      snapshot.running,
    )
    this.restoredFromSnapshot = true
    this.flushTimeline(true, { keepScroll: true })
    this.setData({
      loading: false,
      historyLoaded: true,
      hasMoreHistory: snapshot.hasMore,
      scrollTop: snapshot.scrollTop > 0 ? snapshot.scrollTop : 0,
    })
  },

  /** 写快照：返回/切后台时保留视图、滚动位置与已解析的图片预览 */
  saveSnapshot() {
    const { sessionId } = this.data
    if (!sessionId || this.allEvents.length === 0) return
    saveChatSnapshot({
      sessionId,
      events: this.allEvents,
      running: this.serverRunning,
      lastSeq: this.lastStreamSeq,
      savedAt: Date.now(),
      hasMore: this.data.hasMoreHistory,
      cursor: this.historyCursor,
      sentAttachments: this.attachmentViews,
      mediaPreviews: mapToRecord(this.mediaPreviews),
      userAttachPreviews: this.userAttachPreviews,
      scrollTop: this.lastScrollTop,
    } as ChatSnapshot)
  },

  scheduleSnapshot() {
    if (this.snapshotTimer) clearTimeout(this.snapshotTimer)
    this.snapshotTimer = setTimeout(() => {
      this.snapshotTimer = 0
      this.saveSnapshot()
    }, 1500)
  },

  onReady() {
    this.measureScrollViewHeight()
  },

  onShow() {
    syncPageTheme(this)
    this.refreshDeviceOnline()
    // 只有首次进入才全量重建；从分支页/任务页返回时只做一次轻量对账，
    // 视图、滚动位置、已加载的历史分页和图片预览全部保留。
    if (!this.initialized) void this.init()
    else void this.reconcileFromServer()
  },

  onHide() {
    this.saveSnapshot()
  },

  onUnload() {
    this.saveSnapshot()
    this.historyGeneration += 1
    if (this.flushTimer) clearTimeout(this.flushTimer)
    if (this.snapshotTimer) clearTimeout(this.snapshotTimer)
    if (this.watchdogTimer) clearInterval(this.watchdogTimer)
    this.watchdogTimer = 0
    this.interactionPollStopped = true
    if (this.interactionTimer) clearTimeout(this.interactionTimer)
    this.interactionTimer = 0
    this.closeStream?.()
    this.closeStream = null
    this.unsubscribeDevices?.()
    this.unsubscribeDevices = null
  },

  /** 聊天页只使用路由继承的电脑，不回退到中继默认选择。 */
  targetDeviceId(): string {
    return this.data.deviceId
  },

  /** 所选电脑是否在线：presence 已知时刷新顶部提示条；未知（WS 未连上）时不误报 */
  refreshDeviceOnline() {
    const deviceId = this.data.deviceId
    if (!deviceId) {
      if (this.data.deviceOffline) this.setData({ deviceOffline: false })
      return
    }
    if (!bridge.isRelayPresenceFresh()) return
    const online = bridge.getRelayPresenceDevices().some((item) => item.deviceId === deviceId)
    const offline = !online
    if (offline === this.data.deviceOffline) return
    this.setData({ deviceOffline: offline })
  },

  async init() {
    const { sessionId } = this.data
    if (!sessionId) return
    const generation = ++this.historyGeneration
    this.closeStream?.()
    this.closeStream = null
    // 已有可渲染视图就保留（WXML 里 loading 与消息区互斥，置 loading 会把整页清空）：
    // 快照恢复、对账后重拉都算「有视图」；只有真正冷启动才闪「加载历史…」。
    const hasView = this.latestTimeline != null && this.data.items.length > 0
    this.setData({
      loading: !hasView,
      historyError: '',
      ...(hasView ? {} : { historyLoaded: false }),
      connected: false,
    })
    try {
      const [firstPage] = await Promise.all([
        bridge.getMessages(sessionId, {
          deviceId: this.targetDeviceId(),
          turnLimit: this.historyTurnPageSize,
          eventLimit: this.historyEventPageLimit,
        }),
        this.refreshRuntime().catch(() => undefined),
      ])
      if (generation !== this.historyGeneration) return
      const events = [...firstPage.events]
      let hasMore = this.resolveHasMore(firstPage)
      let cursor = firstPage.nextBeforeSeq ?? firstPage.events[0]?.seq ?? null
      let skippedPages = 0
      while (!this.hasRenderableHistory(events) && hasMore && skippedPages < 8) {
        if (cursor == null) throw new Error('历史分页缺少游标，请重试加载记录')
        const page = await bridge.getMessages(sessionId, {
          deviceId: this.targetDeviceId(),
          beforeSeq: cursor,
          turnLimit: this.historyTurnPageSize,
          eventLimit: this.historyEventPageLimit,
        })
        if (generation !== this.historyGeneration) return
        const nextCursor = page.nextBeforeSeq ?? page.events[0]?.seq ?? null
        const seen = new Set(events.map((event) => event.id))
        for (const event of page.events) {
          if (!seen.has(event.id)) events.push(event)
        }
        hasMore = this.resolveHasMore(page)
        if (hasMore && (nextCursor == null || nextCursor >= cursor)) {
          throw new Error('历史分页游标未向更早记录推进，请重试加载记录')
        }
        cursor = nextCursor
        skippedPages += 1
      }
      this.allEvents = sortEvents(events)
      this.seenEventIds = new Set(this.allEvents.map((event) => event.id))
      this.historyCursor = cursor
      this.serverRunning = firstPage.running === true
      this.lastStreamSeq = this.allEvents.reduce((max, event) => Math.max(max, event.seq ?? 0), 0)
      // 附件预览解析态按新一轮生命周期重置，但保留已解析结果（mediaPreviews Map）
      this.userAttachResolvedKeys = new Set<string>()
      this.mediaResolvedKeys = new Set<string>()
      this.confirmedViews = []
      this.initialized = true
      this.setData({ hasMoreHistory: hasMore, historyLoaded: true })
      // 服务端 running 是唯一权威口径：终态事件在断线窗口丢失时，本地归约会永久
      // 停在 running=true 并锁死输入（含图片/附件），必须用权威值覆盖。
      const timeline = withServerRunning(
        applyEvents(emptyTimeline(), this.allEvents),
        this.serverRunning,
      )
      this.latestTimeline = timeline
      this.lastEventAt = Date.now()
      this.flushTimeline(true, {
        keepScroll: hasView && this.lastScrollTop > 0,
      })
      this.connectStream()
      this.startWatchdog()
      void this.drainSendQueue()
      this.scheduleSnapshot()
      // 分支血缘横幅（旧版桌面端 404 静默隐藏）
      void this.loadLineage()
      // 挂起交互立刻对一次账（进入页面可能正有等确认的审批/问答），随后自适应轮询
      void this.pollInteractions()
    } catch (error) {
      if (generation === this.historyGeneration) {
        const message = (error as Error).message || '历史加载失败'
        this.setData({ historyError: message, historyLoaded: false, connected: false })
      }
    } finally {
      if (generation === this.historyGeneration) this.setData({ loading: false })
    }
  },

  onRetryHistory() {
    this.stickBottom = true
    this.setData({ showJumpLatest: false })
    void this.init()
  },

  /**
   * 所有事件入口（历史对账 / 实时流）的唯一合并点。
   *
   * 旧实现把「未见过的事件」直接 applyEvents(当前时间线, 新事件) 追加到末尾，
   * 服务端补写的旧 seq 事件（续接/摘要重放、历史对账返回早于当前视图的批次、
   * 迟到的工具结果）因此被挂到最新消息下面，视觉上就是「下午的会话跑到新内容之后」。
   * 现在统一按 id 去重、按 seq 排序；只要出现落在已加载区间内的补写事件，
   * 就从完整有序事件集全量重放，渲染顺序严格由 seq 决定。
   * 正常尾追加仍走增量快路径，流式 delta 不会因为全量重放而掉帧。
   */
  mergeIncomingEvents(incoming: bridge.BridgeEvent[], serverRunning?: boolean): MergeEventsResult {
    const merged = mergeEvents(this.allEvents, incoming)
    // 被丢弃的回放 delta 也算「已见」：它们每个 poll tick 都会再送一遍，
    // 不记 id 的话 filterUnseenEvents 会永远把它们当新事件重复处理。
    for (const event of merged.dropped) this.seenEventIds.add(event.id)
    if (merged.added.length > 0) {
      this.allEvents = merged.events
      for (const event of merged.added) this.seenEventIds.add(event.id)
      this.lastStreamSeq = Math.max(this.lastStreamSeq, merged.maxSeq)
      const base =
        merged.hasBackfill || this.latestTimeline == null
          ? applyEvents(emptyTimeline(), this.allEvents)
          : applyEvents(this.latestTimeline, merged.added)
      this.latestTimeline =
        serverRunning === undefined ? base : withServerRunning(base, serverRunning)
    } else if (serverRunning !== undefined && this.latestTimeline != null) {
      // 没有新事件也要用权威 running 覆盖：终态事件在断线窗口丢失时解锁输入。
      // 顺带净化内存里已有的重复气泡 —— 老版本留下的脏时间线不必等新事件才收敛。
      const cleaned: ChatTimeline = {
        messages: dedupeAssistantMessages(this.latestTimeline.messages),
        running: this.latestTimeline.running,
      }
      this.latestTimeline = withServerRunning(cleaned, serverRunning)
    }
    return merged
  },

  /**
   * 轻量对账：返回页面 / watchdog / WS 重连时调用。
   * 只拉最近一页，把未见过的新事件按 seq 归并，并用服务端 running 覆盖本地归约，
   * 不重建整页、不丢滚动位置、不重新解析已缓存的图片。
   * 历史页会排除流式 delta，因此不用「seq 有空洞」判丢失（会误触发全量重建）；
   * 顺序交给 mergeIncomingEvents 的排序 + 补写全量重放保证。
   */
  async reconcileFromServer() {
    const { sessionId } = this.data
    if (!sessionId) return
    if (this.reconcileInFlight) return
    this.reconcileInFlight = true
    const generation = this.historyGeneration
    try {
      const history = await bridge.getMessages(sessionId, {
        deviceId: this.targetDeviceId(),
        turnLimit: 3,
        eventLimit: 600,
      })
      if (generation !== this.historyGeneration) return
      const unseen = filterUnseenEvents(this.seenEventIds, history.events)
      // 权威状态覆盖：终态事件丢失 / 桌面端补偿了僵尸 running 都能在这里收敛
      this.serverRunning = history.running === true
      // 历史对账可能带回早于当前视图的补写事件，由合并器按 seq 插回原位并
      // 全量重放时间线；增量追加是排序错乱的根因，这里不再使用。
      this.mergeIncomingEvents(unseen, this.serverRunning)
      if (unseen.length > 0) this.dropConfirmedForEvents(unseen)
      this.lastEventAt = Date.now()
      this.flushTimeline(true, { keepScroll: !this.stickBottom })
      void this.drainSendQueue()
      this.scheduleSnapshot()
    } catch {
      // 对账失败保留当前视图，watchdog 下一轮再试；不弹错误打断阅读
    } finally {
      this.reconcileInFlight = false
    }
  },

  /** 真实 user_message 到达：移除本地占位气泡，并把附件视图迁移到真实渲染 key */
  dropConfirmedForEvents(events: bridge.BridgeEvent[]) {
    if (this.confirmedViews.length === 0) return
    for (const event of events) {
      if (event.type !== 'user_message') continue
      const content = event.content ?? ''
      const index = this.confirmedViews.findIndex(
        (view) =>
          view.text === content.trim() ||
          (isAttachmentOnlyText(view.text) && isAttachmentOnlyText(content)),
      )
      if (index < 0) continue
      const [view] = this.confirmedViews.splice(index, 1)
      if (view != null && view.attachments.length > 0) {
        this.attachmentViews[`u:${event.id}`] = view.attachments
      }
    }
  },

  /** A page may contain only event types omitted from the mobile timeline. */
  hasRenderableHistory(events: bridge.BridgeEvent[]): boolean {
    return buildTimelineItems(applyEvents(emptyTimeline(), events).messages).some(
      (item) => item.kind !== 'time',
    )
  },

  /** hasMore 归一：新版桌面端以服务端为准；旧版缺省时按「满页即可能还有」兜底 */
  resolveHasMore(history: Awaited<ReturnType<typeof bridge.getMessages>>): boolean {
    if (typeof history.hasMore === 'boolean') return history.hasMore
    return history.events.length >= 200
  },

  /**
   * 向上翻页：scroll-view 顶部触底触发。
   * 以当前已加载最小 seq 为游标拉更早一页，按事件 id 去重后前插并全量重放时间线；
   * scroll-view 开了 scroll-anchoring，前插内容时视觉位置不跳。
   */
  async loadEarlier() {
    if (this.data.loading || this.data.loadingEarlier || !this.data.hasMoreHistory) return
    // 冷却：整表 setData 会重排版面，scroll-view 可能因此在阈值内再次抛
    // scrolltoupper（程序化重触发而非用户手势）。不冷却就会「加载→重渲染→
    // 又触发加载」循环刷屏，输出期间尤为明显。
    if (Date.now() - this.lastTopLoadAt < 800) return
    this.lastTopLoadAt = Date.now()
    const initialCursor = this.historyCursor ?? this.allEvents[0]?.seq
    if (initialCursor == null) return
    this.setData({ loadingEarlier: true })
    try {
      let cursor = initialCursor
      let hasMore: boolean = this.data.hasMoreHistory
      const seen = new Set(this.allEvents.map((event) => event.id))
      const freshEvents: bridge.BridgeEvent[] = []

      // 个别历史页可能只有移动端不展示的内部事件。继续用原始游标向前扫，
      // 不把「本页没有可渲染事件」误判成「已经到最前面」。每次手势最多扫 8 页。
      for (let page = 0; page < 8 && hasMore && freshEvents.length === 0; page += 1) {
        const history = await bridge.getMessages(this.data.sessionId, {
          deviceId: this.targetDeviceId(),
          beforeSeq: cursor,
          turnLimit: this.historyTurnPageSize,
          eventLimit: this.historyEventPageLimit,
        })
        const nextCursor = history.nextBeforeSeq ?? history.events[0]?.seq ?? null
        for (const event of history.events) {
          if (!seen.has(event.id)) freshEvents.push(event)
        }
        hasMore = this.resolveHasMore(history)
        if (!hasMore) {
          this.historyCursor = nextCursor
          break
        }
        if (nextCursor == null || nextCursor >= cursor) {
          throw new Error('历史分页游标未向更早记录推进，请刷新后重试')
        }
        cursor = nextCursor
        this.historyCursor = cursor
      }
      if (freshEvents.length > 0) {
        for (const event of freshEvents) this.seenEventIds.add(event.id)
        this.allEvents = sortEvents([...freshEvents, ...this.allEvents])
        // 全量重放后仍要叠权威 running：向上翻页不该把已收敛的运行中状态改回来
        this.latestTimeline = withServerRunning(
          applyEvents(emptyTimeline(), this.allEvents),
          this.serverRunning,
        )
        // 顶部加载：保持当前视觉位置，不触发回底。
        this.flushTimeline(true, { keepScroll: true })
      }
      this.setData({ hasMoreHistory: hasMore })
    } catch (error) {
      wx.showToast({ title: (error as Error).message || '加载更早消息失败', icon: 'none' })
    } finally {
      this.setData({ loadingEarlier: false })
    }
  },

  connectStream() {
    this.closeStream?.()
    this.closeStream = bridge.connectStream(
      this.data.sessionId,
      {
        onOpen: () => {
          // 连接状态以真实 onOpen 为准（此前在发起连接时同步置 true，WS 失败也显示已连接）
          this.setData({ connected: true })
          // 重连窗口内桌面端可能已经跑完整个回合：立刻用服务端状态对账，
          // 同时把断线时留在本地队列里的消息补发出去。
          void this.reconcileFromServer()
          void this.drainSendQueue()
        },
        onEvent: (events) => {
          const unseenEvents = filterUnseenEvents(this.seenEventIds, events)
          if (unseenEvents.length === 0) return
          // 事件帧无游标、无 ack、零留存：先按 seq 归一化合并（含乱序补写），
          // 再由合并结果判断整批事件是否越过已应用区间留下空洞。
          // 注意：缺帧走非破坏性对账而不是 init() —— init 重拉的历史排除流式
          // delta，重放后 allEvents 的最大 seq 会回退，后续每条 delta 都再次
          // 满足 hasGap，形成「init → 清空 → 下一批 → 又 init」的刷屏死循环；
          // 缺失的 delta 本就不可恢复（由该回合 final/complete 权威覆盖），
          // 非.delta 事件与 running 状态交给 reconcile 从历史补齐。
          const merged = this.mergeIncomingEvents(unseenEvents)
          // 真实用户消息回来后撤掉本地「已送达待回显」占位，防双气泡
          this.dropConfirmedForEvents(unseenEvents)
          // 本地归约与权威状态同步，避免下一次对账把刚到达的终态又改回 running
          this.serverRunning = this.latestTimeline?.running ?? false
          this.lastEventAt = Date.now()
          this.flushTimeline()
          if (merged.hasGap) {
            void this.reconcileFromServer()
            return
          }
          this.scheduleSnapshot()
          // 桌面端弹审批/问答会先落 waiting 状态事件：立刻对一次账，卡片不用等下一轮轮询
          if (
            unseenEvents.some(
              (event) =>
                event.type === 'agent_status' &&
                (event.status === 'waiting_permission' || event.status === 'waiting_user'),
            )
          ) {
            void this.pollInteractions()
          }
        },
        onError: () => {
          this.setData({ connected: false })
          // bridge 内部自动重连；watchdog 兜底校正状态
        },
        onClose: () => {
          this.setData({ connected: false })
        },
      },
      this.targetDeviceId(),
    )
  },

  /**
   * 看门狗：长时间无事件时做一次轻量对账。
   * 旧实现直接 init() 全量重拉，但重拉后又用历史事件自行推断 running —— 终态事件
   * 一旦丢失就永远判 true，形成 45s 一次的白屏循环。改为用服务端权威 running 校正，
   * 既不重建视图，也能真正解开「运行中卡死」。
   */
  startWatchdog() {
    if (this.watchdogTimer) clearInterval(this.watchdogTimer)
    this.watchdogTimer = setInterval(() => {
      if (Date.now() - this.lastEventAt < 30_000) return
      this.lastEventAt = Date.now()
      if (this.data.running || !this.data.connected) void this.reconcileFromServer()
    }, 15_000)
  },

  /**
   * 渲染节流：高频流式事件合并为每 100ms 一次 setData；force 立即刷。
   * opts.keepScroll：顶部加载更早消息时保持视觉位置，不回底。
   */
  flushTimeline(force = false, opts?: { keepScroll?: boolean }) {
    const paint = () => {
      this.flushTimer = 0
      const timeline = this.latestTimeline
      if (!timeline) return
      // 先按回合折叠（处理完的轮次只留最后一段正文），再按「隐藏执行详情」
      // 把展开轮次里的工具/思考收成横线：两步顺序不能反，否则折叠轮的工具
      // 已经被收过一遍，执行详情折叠又会为它们多画一条横线。
      const folded = collapseFinishedTurns(buildTimelineItems(timeline.messages), {
        running: timeline.running,
        expandedKeys: this.expandedDividerKeys,
      })
      const base = filterExecutionDetails(
        folded,
        this.data.hideExecutionDetails,
        this.expandedDividerKeys,
      ).map((item) => this.decorateItem(item))
      // 间距档位放在折叠/过滤之后算：这两步会增删 divider，早算会整体错位
      const withGaps = assignTimelineGaps([...base, ...this.buildPendingItems()])
      // 轮次轨道同样在折叠/过滤之后派生：锚点要落在「该轮首条」上，
      // 而折叠插入的 divider 会改变首条是谁。
      const rail = buildTurnRail(withGaps)
      const items = rail.items
      // 差量 setData：流式 delta 只改一个 assistant 项，不再每 100ms 重设整条列表
      const patch = this.diffItems(this.data.items, items)
      // 结构变化（折叠/展开/翻页会增删条目）会让下方所有锚点偏移失效，重量一次
      if ('items' in patch) {
        this.turnSignature = ''
        this.turnAnchors = ''
      }
      if (timeline.running !== this.data.running) patch.running = timeline.running
      // 轮次列表结构没变就不碰：整表 setData 会打断轨道自身的滚动
      Object.assign(patch, this.syncTurnRail(rail.turns))
      // 回底并入同一次 setData：原来用 60ms setTimeout 二次设 scroll-into-view，
      // 与 scroll-anchoring 反复抢位置，是「抖屏」的主因。
      if (opts?.keepScroll !== true && this.stickBottom) {
        this.scrollTick += 1
        patch.scrollTop = BOTTOM_SCROLL_VALUE + (this.scrollTick % 2)
      }
      if (Object.keys(patch).length > 0) this.setData(patch)
      this.scheduleSnapshot()
    }
    if (force) {
      if (this.flushTimer) clearTimeout(this.flushTimer)
      paint()
      return
    }
    if (this.flushTimer) return
    this.flushTimer = setTimeout(paint, FLUSH_INTERVAL_MS)
  },

  /** key 序列一致时只回填真正变化的项；结构变化（新增/删除/折叠）才整表替换 */
  diffItems(prev: TimelineItem[], next: TimelineItem[]): Record<string, unknown> {
    const sameShape =
      prev.length === next.length && prev.every((item, index) => item.key === next[index]?.key)
    if (!sameShape) return { items: next }
    const patch: Record<string, unknown> = {}
    for (let i = 0; i < next.length; i += 1) {
      if (JSON.stringify(prev[i]) !== JSON.stringify(next[i])) {
        patch[`items[${i}]`] = next[i]
      }
    }
    return patch
  },

  /** 本地待发队列 + 已送达待回显占位 → 追加在列表末尾的用户气泡 */
  buildPendingItems(): TimelineItem[] {
    const out: TimelineItem[] = []
    const toViews = (key: string, attachments: SentAttachmentView[]): TimelineUserAttachment[] =>
      attachments.map((att) => ({
        type: att.type,
        path: att.path,
        name: att.name,
        previewUrl:
          att.type === 'image'
            ? att.localPath || this.userAttachPreviews[key]?.[att.path] || ''
            : '',
      }))
    for (const item of loadSendQueue(this.data.sessionId)) {
      const key = `q:${item.clientId}`
      out.push({
        kind: 'user',
        key,
        text: displayTextOf(item.text),
        createdAt: new Date(item.createdAt).toISOString(),
        attachmentOnly: isAttachmentOnlyText(item.text),
        attachments: toViews(key, item.attachments),
        sendStatus: item.status === 'failed' ? 'failed' : 'sending',
        clientId: item.clientId,
        sendError: item.error,
      })
    }
    for (const view of this.confirmedViews) {
      out.push({
        kind: 'user',
        key: view.key,
        text: displayTextOf(view.text),
        createdAt: view.createdAt,
        attachmentOnly: isAttachmentOnlyText(view.text),
        attachments: toViews(view.key, view.attachments),
        // 已送达但目标端有活跃回合：按队列快照显示「排队中」，起跑后自动恢复
        ...(isTurnQueued(this.queuedTurnIds, view.turnId) ? { sendStatus: 'queued' as const } : {}),
      })
    }
    return out
  },

  /**
   * 渲染项装饰：
   *   thinking  展开态回填
   *   user      附件视图（本次发送用本地图；历史消息图片经本地缓存异步解析）
   *   media     产物图片条（桌面路径经本地缓存异步解析为 previews）
   */
  decorateItem(item: TimelineItem): TimelineItem {
    if (item.kind === 'thinking') {
      return { ...item, expanded: this.expandedThinkingKeys.has(item.key) }
    }
    if (item.kind === 'tool') {
      return { ...item, expanded: this.expandedToolKeys.has(item.key) }
    }
    if (item.kind === 'media') {
      // 解析结果存在实例级 Map 并写快照：全量重绘/返回页面都不会把它冲掉
      const previews = this.mediaPreviews.get(item.key) ?? []
      // 失败记忆：路径签名没变就不再自动重试（旧实现失败即重置去重 key，流式
      // 重绘每 100ms 都会对中继重打一次请求，桌面文件缺失时变成无限重试轰炸）
      const failed = this.mediaFailedKeys.get(item.key) === item.paths.join('|')
      if (previews.length < item.paths.length && !this.mediaResolvedKeys.has(item.key) && !failed) {
        void this.resolveMediaItem(item.key, item.paths)
      }
      const saving = this.mediaSavingKeys.has(item.key)
      return {
        ...item,
        previews,
        saving,
        ...(failed && previews.length === 0 ? { failed: true } : {}),
      }
    }
    if (item.kind !== 'user') return item
    // 本次会话发出的附件按渲染 key 索引（旧实现按文本索引，同文本会串图）
    const sent = this.attachmentViews[item.key]
    if (sent != null && sent.length > 0) {
      const views: TimelineUserAttachment[] = sent.map((att) => ({
        type: att.type,
        path: att.path,
        name: att.name,
        // 手机本地原图优先；临时路径失效后回退到中继回源解析出的缓存路径
        previewUrl:
          att.type === 'image'
            ? att.localPath || this.userAttachPreviews[item.key]?.[att.path] || ''
            : '',
      }))
      if (
        views.some((att) => att.type === 'image' && !att.previewUrl) &&
        !this.userAttachResolvedKeys.has(item.key) &&
        this.userAttachFailedKeys.get(item.key) !== sent.map((att) => att.path).join('|')
      ) {
        void this.resolveUserAttachments(item.key, sent)
      }
      return { ...item, attachments: views }
    }
    // 历史消息透传的附件（旧版桌面端无该字段）：图片经本地缓存解析后可预览
    const historyAtts = item.attachments
    if (historyAtts == null || historyAtts.length === 0) return item
    if (
      !this.userAttachResolvedKeys.has(item.key) &&
      this.userAttachFailedKeys.get(item.key) !== historyAtts.map((att) => att.path).join('|')
    ) {
      void this.resolveUserAttachments(item.key, historyAtts)
    }
    // 桌面端 submitTurn 只收路径数组，历史事件的 name 常常缺失（路径末段是随机 ID）。
    // 用本次会话发送时记下的原始文件名兜底，避免文件 chip 显示一串乱码。
    const localNames = new Map<string, string>()
    Object.keys(this.attachmentViews).forEach((key) => {
      for (const att of this.attachmentViews[key] ?? []) {
        if (att.name && att.path) localNames.set(att.path, att.name)
      }
    })
    const views = historyAtts.map((att) => ({
      ...att,
      name: att.name || localNames.get(att.path),
      previewUrl: att.type === 'image' ? (this.userAttachPreviews[item.key]?.[att.path] ?? '') : '',
    }))
    return { ...item, attachments: views } as TimelineItem
  },

  /**
   * media 条图片解析：桌面路径 → 本地缓存路径，完成后回填对应渲染项的 previews。
   * 并发去重由 image-cache inflight 保证；mediaResolvedKeys 防流式全量重绘重复触发。
   */
  async resolveMediaItem(key: string, paths: string[]) {
    if (this.mediaResolvedKeys.has(key)) return
    if ((this.mediaPreviews.get(key)?.length ?? 0) >= paths.length) return
    this.mediaResolvedKeys.add(key)
    try {
      const deviceId = this.targetDeviceId()
      const resolved = await Promise.all(
        paths.map((path) => bridge.fetchRelayAttachmentTempPath(path, deviceId)),
      )
      const previews = resolved.filter((path): path is string => path != null)
      if (previews.length === 0) {
        // 全部解析失败：记下路径签名，不再自动重试；占位图变为可点击手动重试。
        // （旧实现失败即重置去重 key，每次重绘都重打一轮中继请求。）
        this.mediaFailedKeys.set(key, paths.join('|'))
        return
      }
      this.mediaPreviews.set(key, previews)
      this.scheduleSnapshot()
      this.flushTimeline(true, { keepScroll: !this.stickBottom })
    } catch {
      this.mediaFailedKeys.set(key, paths.join('|'))
    }
  },

  /** 点击「加载失败」占位：清失败记忆后重试一次解析 */
  onMediaRetry(e: WechatMiniprogram.BaseEvent<WechatMiniprogram.IAnyObject, { key: string }>) {
    const key = e.currentTarget.dataset.key
    if (typeof key !== 'string' || key.length === 0) return
    this.mediaFailedKeys.delete(key)
    this.mediaResolvedKeys.delete(key)
    const item = this.findMediaItem(key)
    if (item != null) void this.resolveMediaItem(key, item.paths)
  },

  /** 历史用户附件图片解析（同 media 条机制；解析结果按 key+path 记录） */
  async resolveUserAttachments(
    key: string,
    attachments: { type: 'image' | 'file'; path: string; name?: string; localPath?: string }[],
  ) {
    if (this.userAttachResolvedKeys.has(key)) return
    const images = attachments.filter((att) => att.type === 'image' && att.path.length > 0)
    if (images.length === 0) return
    this.userAttachResolvedKeys.add(key)
    const signature = images.map((att) => att.path).join('|')
    try {
      const deviceId = this.targetDeviceId()
      const resolved = await Promise.all(
        images.map((att) => bridge.fetchRelayAttachmentTempPath(att.path, deviceId)),
      )
      const byPath: Record<string, string> = {}
      images.forEach((att, i) => {
        const local = resolved[i]
        if (local != null) byPath[att.path] = local
      })
      if (Object.keys(byPath).length === 0) {
        // 失败记忆（同 media 条）：签名未变不再自动重试，防每帧重打中继
        this.userAttachFailedKeys.set(key, signature)
        return
      }
      this.userAttachPreviews = { ...this.userAttachPreviews, [key]: byPath }
      this.scheduleSnapshot()
      // 重刷渲染项（decorateItem 会按新 previews 重组 attachment views）
      if (this.latestTimeline != null) {
        this.flushTimeline(true, { keepScroll: !this.stickBottom })
      }
    } catch {
      this.userAttachFailedKeys.set(key, signature)
    }
  },

  /** 按 key 查找 media 渲染项（预览与保存共用） */
  findMediaItem(key: string): Extract<TimelineItem, { kind: 'media' }> | null {
    const item = this.data.items.find((it) => it.kind === 'media' && it.key === key)
    return item != null && item.kind === 'media' ? item : null
  },

  /** 缩略图点击 → 全屏预览（同条多图可左右滑动） */
  onMediaImageTap(
    e: WechatMiniprogram.BaseEvent<WechatMiniprogram.IAnyObject, { key: string; idx: number }>,
  ) {
    const key = e.currentTarget.dataset.key
    if (typeof key !== 'string' || key.length === 0) return
    const item = this.findMediaItem(key)
    const previews = item?.previews
    if (previews == null || previews.length === 0) return
    const idx = e.currentTarget.dataset.idx
    const current =
      typeof idx === 'number' && idx >= 0 && idx < previews.length ? previews[idx] : previews[0]
    wx.previewImage({ urls: previews, current })
  },

  /** 底部操作按钮组：保存整条图片到系统相册（移动端承载桌面端「复制/下载图片」） */
  async onMediaSave(e: WechatMiniprogram.BaseEvent<WechatMiniprogram.IAnyObject, { key: string }>) {
    const key = e.currentTarget.dataset.key
    if (typeof key !== 'string' || key.length === 0) return
    if (this.mediaSavingKeys.has(key)) return
    // saveImageToPhotosAlbum 属隐私接口「相册（仅写入）」，先取用户同意
    if (!(await ensurePrivacyAuthorized())) return
    const item = this.findMediaItem(key)
    const previews = item?.previews ?? []
    if (previews.length === 0) {
      wx.showToast({ title: '图片还在加载中，请稍后再试', icon: 'none' })
      return
    }

    this.mediaSavingKeys.add(key)
    this.setMediaItemSaving(key, true)
    let saved = 0
    let denied = false
    for (const filePath of previews) {
      try {
        await saveImageToPhotosAlbum(filePath)
        saved += 1
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        if (message.includes('auth deny') || message.includes('authorize')) {
          denied = true
        } else {
          logMobileError('mobile-chat', 'media-save-album', error)
        }
      }
    }
    this.mediaSavingKeys.delete(key)
    this.setMediaItemSaving(key, false)

    if (saved === 0 && denied) {
      wx.showModal({
        title: '需要相册权限',
        content: '保存图片需要「添加到相册」权限，请在设置中开启',
        confirmText: '去设置',
        success: (res) => {
          if (res.confirm) void wx.openSetting({})
        },
      })
      return
    }
    if (saved === 0) {
      wx.showToast({ title: '保存失败，请重试', icon: 'none' })
      return
    }
    wx.showToast({
      title:
        saved === previews.length
          ? `已保存 ${saved} 张到相册`
          : `已保存 ${saved}/${previews.length} 张`,
      icon: 'success',
    })
  },

  /** 回填单条 media 渲染项的 saving 态（按钮 busy 展示） */
  setMediaItemSaving(key: string, saving: boolean) {
    const index = this.data.items.findIndex((it) => it.kind === 'media' && it.key === key)
    if (index < 0) return
    this.setData({ [`items[${index}].saving`]: saving })
  },

  onThinkingToggle(e: WechatMiniprogram.BaseEvent<WechatMiniprogram.IAnyObject, { key: string }>) {
    const key = e.currentTarget.dataset.key
    if (typeof key !== 'string' || key.length === 0) return
    if (this.expandedThinkingKeys.has(key)) this.expandedThinkingKeys.delete(key)
    else this.expandedThinkingKeys.add(key)

    const expanded = this.expandedThinkingKeys.has(key)
    const items = this.data.items.map((item) =>
      item.kind === 'thinking' && item.key === key ? { ...item, expanded } : item,
    )
    this.setData({ items })
  },

  scrollToBottom() {
    // 用户上滑查看历史时不再抢滚动视口：仅贴底跟随态才回底；
    // 强制回底走 onJumpLatest / onSend（先恢复 stickBottom 再调本方法）。
    if (!this.stickBottom) return
    this.scrollTick += 1
    this.setData({ scrollTop: BOTTOM_SCROLL_VALUE + (this.scrollTick % 2) })
  },

  // ─── 轮次轨道（右侧刻度：当前轮高亮 + 点击跳转 + 长按预览） ─────────────────

  /**
   * 把轮次列表同步给轨道组件。
   *
   * 返回要合并进本轮 setData 的补丁。两个签名分开用：
   *   - turnSignature（整表 JSON）：摘要会随流式增长，结构没变也得把最新列表推给组件，
   *     否则长按预览看到的是上一轮的旧摘要；
   *   - turnAnchors（锚点集合）：只有增删轮次才会让旧锚点的偏移失效，才需要重量。
   * 流式期间每 100ms 都会走到这里，无脑重量会把轨道自身的滚动反复打断。
   */
  syncTurnRail(turns: TurnRailItem[]): Record<string, unknown> {
    const serialized = JSON.stringify(turns)
    const structureChanged = turns.map((turn) => turn.anchorId).join('|') !== this.turnAnchors
    if (serialized === this.turnSignature && !structureChanged) return {}
    this.turnSignature = serialized
    this.turnAnchors = turns.map((turn) => turn.anchorId).join('|')
    if (structureChanged) {
      // 等本轮 setData 落屏再量：锚点还没渲染出来时量不到
      setTimeout(() => this.measureTurnTops(turns), 0)
    }
    return { turns }
  },

  /**
   * 量一遍所有轮次锚点在滚动内容里的偏移。
   *
   * 只在轮次结构变化时调用：流式追加只往末尾长，旧轮的偏移不会变，
   * 没必要跟着 100ms 的 flush 反复量。
   */
  measureTurnTops(turns: TurnRailItem[]) {
    if (turns.length === 0) {
      this.turnTops = new Map()
      this.refreshActiveTurn()
      return
    }
    const query = wx.createSelectorQuery().in(this)
    query.select('.chat-scroll').boundingClientRect()
    query.select('.chat-scroll').scrollOffset()
    for (const turn of turns) query.select(`#${turn.anchorId}`).boundingClientRect()
    query.exec((res: Array<MeasuredRect | null | undefined>) => {
      const container = res[0]
      const offset = res[1]
      // 取成局部常量：属性上的收窄不会传进 forEach 回调，回调里再用会报 possibly undefined
      const containerTop = container?.top
      const baseScrollTop = offset?.scrollTop
      if (containerTop == null || baseScrollTop == null) return
      const tops = new Map<string, number>()
      turns.forEach((turn, index) => {
        const rect = res[index + 2]
        if (rect?.top == null) return
        tops.set(turn.anchorId, baseScrollTop + (rect.top - containerTop))
      })
      this.turnTops = tops
      this.refreshActiveTurn()
    })
  },

  /**
   * 按滚动位置重算当前轮并回填给轨道。
   *
   * 一次刷新只是「遍历轮次查 Map」，比 requestAnimationFrame 节流还便宜，
   * 而 setData 只在轮次真正切换时发生，所以直接跟着 scroll 调即可。
   *
   * 还没量到偏移时取最后一轮：用户进场就落在会话底部，先让刻度高亮在末轮，
   * 量完之后再由滚动位置接管。
   */
  refreshActiveTurn() {
    const { turns } = this.data
    if (turns.length === 0) return
    const key =
      this.turnTops.size === 0
        ? (turns[turns.length - 1]?.key ?? '')
        : (pickActiveTurnKey(turns, this.turnTops, this.lastScrollTop) ?? '')
    if (key !== '' && key !== this.data.activeTurnKey) this.setData({ activeTurnKey: key })
  },

  /** 点轨道刻度：量目标锚点位置后跳过去，并收起预览 */
  onTurnJump(e: WechatMiniprogram.CustomEvent<{ key: string }>) {
    const { key } = e.detail
    const turns = this.data.turns as TurnRailItem[]
    const index = turns.findIndex((turn) => turn.key === key)
    const turn = index >= 0 ? turns[index] : undefined
    if (turn == null) return
    this.closeTurnPreview()

    // 跳到最后一轮 = 回到「跟随」态；跳中间轮次则退出跟随，
    // 否则流式刷新会把视口重新抢回底部，跳转等于没跳。
    const isLast = index === turns.length - 1
    const query = wx.createSelectorQuery().in(this)
    query.select('.chat-scroll').boundingClientRect()
    query.select('.chat-scroll').scrollOffset()
    query.select(`#${turn.anchorId}`).boundingClientRect()
    query.exec((res: Array<MeasuredRect | null | undefined>) => {
      const container = res[0]
      const offset = res[1]
      const rect = res[2]
      // 同样取成局部常量：属性收窄进不了回调
      const containerTop = container?.top
      const baseScrollTop = offset?.scrollTop
      const anchorTop = rect?.top
      // 目标轮顶部留一点余量，别紧贴视口上沿
      const target =
        containerTop == null || baseScrollTop == null || anchorTop == null
          ? null
          : Math.max(0, baseScrollTop + (anchorTop - containerTop) - TURN_ACTIVATION_MARGIN_PX)
      this.stickBottom = isLast
      // 高亮立刻跟上（不等量位置），跳转目标算不出来时至少反馈已经在响应用户
      this.setData({
        activeTurnKey: turn.key,
        showJumpLatest: !isLast,
        ...(target != null ? { scrollTop: target } : {}),
      })
    })
  },

  /** 收起轮次预览（聊天区滚动 / 点消息时都要收，别让预览挂在失效位置） */
  closeTurnPreview() {
    // 少于两轮时组件整体不渲染，没必要去摸组件树
    if (this.data.turns.length < 2) return
    // 缓存实例：scroll 事件里每次 selectComponent 太浪费
    this.turnRailRef ??= this.selectComponent('#turn-rail') as TurnRailHandle | null
    this.turnRailRef?.closePreview?.()
  },

  // ─── 滚动意图跟踪（贴底跟随 / 上滑停止跟随 + 悬浮「最新」按钮） ─────────────

  /** 测量消息区视口高度（scroll 事件里算距底距离用） */
  measureScrollViewHeight() {
    wx.createSelectorQuery()
      .in(this)
      .select('.chat-scroll')
      .boundingClientRect((rect) => {
        if (rect != null && rect.height > 0) this.scrollViewHeight = rect.height
      })
      .exec()
  },

  /**
   * 用户滚动意图判定：距底 ≤ 阈值视为贴底（恢复跟随），超过则停止跟随并亮出「最新」按钮。
   * 只采信触摸驱动的 scroll 事件（拖拽中 / 松手惯性窗口内）：
   * 程序化回底与 scroll-anchoring 前插调整也会触发 scroll，但期间没有触摸，不算用户意图。
   */
  onChatScroll(e: WechatMiniprogram.CustomEvent<{ scrollTop: number; scrollHeight: number }>) {
    const { scrollTop, scrollHeight } = e.detail
    if (typeof scrollTop === 'number') this.lastScrollTop = scrollTop
    // 轮次高亮跟着滚动走；同时收起轮次预览——
    // 刻度都移走了，预览还挂在老位置会很违和。
    this.refreshActiveTurn()
    this.closeTurnPreview()
    const userDriven =
      this.scrollTouching || Date.now() - this.lastScrollTouchEndAt < SCROLL_MOMENTUM_WINDOW_MS
    if (!userDriven) return
    if (this.scrollViewHeight <= 0) return
    if (typeof scrollTop !== 'number' || typeof scrollHeight !== 'number') return
    const sticky = scrollHeight - scrollTop - this.scrollViewHeight <= BOTTOM_STICKY_THRESHOLD_PX
    if (sticky === this.stickBottom) return
    this.stickBottom = sticky
    if (sticky) {
      this.setData({ showJumpLatest: false })
    } else {
      // 数值 scroll-top 只在值变化时生效：不追随贴底回底，滚动位置完全交给用户
      this.setData({ showJumpLatest: true })
    }
  },

  onScrollTouchStart() {
    this.scrollTouching = true
  },

  onScrollTouchEnd() {
    this.scrollTouching = false
    this.lastScrollTouchEndAt = Date.now()
  },

  /** 悬浮「最新」：强制回底并恢复贴底跟随 */
  onJumpLatest() {
    this.stickBottom = true
    this.setData({ showJumpLatest: false })
    this.scrollToBottom()
  },

  // ─── 输入 ───────────────────────────────────────────────────────────────────

  onInput(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    const value = e.detail.value
    // WXML 表达式不支持字符串下标（inputText[0]），补全显隐在 TS 层算好；
    // 已敲空格进入参数区后不再弹补全
    this.setData({
      inputText: value,
      showCommands: value.startsWith('/') && !value.includes(' '),
    })
  },

  async onSend(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    if (this.data.running) return
    const rawText = (e.detail.value ?? this.data.inputText).trim()
    const attachments = this.data.attachments
    const uploadPending = attachments.some((item) => !item.uploaded)
    if (uploadPending) {
      wx.showToast({ title: '附件还在上传，稍等一下', icon: 'none' })
      return
    }
    if (!rawText && attachments.length === 0) return
    // 纯图片 / 纯文件消息：桌面端 text 强制非空，用零宽哨兵前缀过校验；
    // 渲染层识别前缀后只画附件条、不画文字气泡（见 chat-view displayTextOf）。
    const text = rawText || ATTACHMENT_ONLY_FALLBACK_TEXT
    this.setData({ inputText: '', showCommands: false, attachments: [] })
    // 发送即回到底部：恢复贴底跟随，新消息照常自动回底
    this.stickBottom = true
    this.setData({ showJumpLatest: false })

    // 斜杠命令：设置型命令主进程内直接生效；不识别时按普通消息发送
    if (rawText.startsWith('/')) {
      try {
        const result = await bridge.executeCommand(
          this.data.sessionId,
          rawText,
          this.targetDeviceId(),
        )
        if (result.isCommand) {
          if (result.queued === true) {
            wx.showToast({ title: '当前回合运行中，命令已排队', icon: 'none', duration: 2500 })
          } else if (!result.forwardToAgent) {
            wx.showToast({ title: '命令已执行', icon: 'success' })
          }
          return
        }
      } catch (error) {
        wx.showToast({ title: (error as Error).message || '命令执行失败', icon: 'none' })
        this.setData({ inputText: rawText })
        return
      }
    }

    const clientId = makeClientId()
    const sentAttachments: SentAttachmentView[] = attachments.map((item) => ({
      type: item.type,
      path: item.path,
      name: item.name,
      // 旧实现在这里丢掉 localPath，而 decorateItem 又按它取 previewUrl，
      // 导致本次发送的图片在气泡里根本不渲染。
      localPath: item.localPath,
    }))
    enqueueMessage(this.data.sessionId, {
      clientId,
      text,
      attachmentPaths: attachments.map((item) => item.path),
      attachments: sentAttachments,
      createdAt: Date.now(),
      status: 'sending',
      attempts: 0,
    } as QueuedMessage)
    this.flushTimeline(true)
    this.scrollToBottom()
    void this.drainSendQueue()
  },

  /**
   * 串行 drain 本地待发队列：一次只发一条，失败留在队列并可重试，
   * 中继重连 / 返回页面 / watchdog 都会再触发一次。
   */
  async drainSendQueue() {
    if (this.drainInFlight) return
    const { sessionId } = this.data
    if (!sessionId) return
    this.drainInFlight = true
    try {
      for (let guard = 0; guard < 20; guard += 1) {
        const next = nextSendable(loadSendQueue(sessionId))
        if (next == null) break
        patchQueuedMessage(sessionId, next.clientId, {
          status: 'sending',
          attempts: next.attempts + 1,
          error: undefined,
        })
        this.flushTimeline(true)
        try {
          const result = await bridge.submitTurn(
            sessionId,
            next.text,
            next.attachmentPaths.length > 0 ? next.attachmentPaths : undefined,
            this.targetDeviceId(),
            next.clientId,
          )
          // 会话有活跃回合时目标端会排队（起跑前没有 user_message 事件）：
          // 明确告诉用户「没丢，在排队」，不然看起来就像发了没反应
          if (result.started === false) {
            wx.showToast({ title: '已加入队列，当前回合结束后执行', icon: 'none', duration: 2500 })
          }
          dropQueuedMessage(sessionId, next.clientId)
          // 真实 user_message 可能还没推回来：先留一个普通气泡，避免消息闪一下消失；
          // 回合 id 记进占位：目标端排队时按它显示「排队中」（refreshQueue 对账）
          this.confirmedViews.push({
            key: `c:${next.clientId}`,
            text: next.text,
            attachments: next.attachments,
            createdAt: new Date(next.createdAt).toISOString(),
            turnId: result.turnId,
          })
          // 排队中的消息立即对一次队列：不用等下一轮轮询才亮出「排队中」
          if (result.started === false) void this.refreshQueue()
        } catch (error) {
          if (next.attempts + 1 >= MAX_SEND_ATTEMPTS) {
            patchQueuedMessage(sessionId, next.clientId, {
              status: 'failed',
              error: '重试次数已用完，请检查网络后手动重试',
            })
          } else {
            patchQueuedMessage(sessionId, next.clientId, {
              status: 'failed',
              error: sendFailureMessage(error),
            })
          }
          break
        }
      }
    } finally {
      this.drainInFlight = false
      this.flushTimeline(true)
    }
  },

  /** 点击「发送失败」气泡：清空错误后立刻重试 */
  onSendStateTap(
    e: WechatMiniprogram.BaseEvent<WechatMiniprogram.IAnyObject, { clientid: string }>,
  ) {
    const clientId = e.currentTarget.dataset.clientid
    if (typeof clientId !== 'string' || !clientId) return
    const item = loadSendQueue(this.data.sessionId).find((entry) => entry.clientId === clientId)
    if (item == null || item.status !== 'failed') return
    patchQueuedMessage(this.data.sessionId, clientId, {
      status: 'failed',
      attempts: 0,
      error: undefined,
    })
    this.flushTimeline(true)
    void this.drainSendQueue()
  },

  async onCancel() {
    // 旧实现完全等不可靠的终态事件回来才解锁；先本地复位，服务端对账再校正。
    this.serverRunning = false
    if (this.latestTimeline != null) {
      this.latestTimeline = withServerRunning(this.latestTimeline, false)
    }
    this.setData({ running: false })
    this.flushTimeline(true, { keepScroll: true })
    try {
      await bridge.cancelTurn(this.data.sessionId, this.targetDeviceId())
      wx.showToast({ title: '已请求停止', icon: 'success' })
    } catch (error) {
      wx.showToast({ title: (error as Error).message || '取消失败', icon: 'none' })
    }
  },

  // ─── 挂起交互（权限审批卡 + 问答卡；桌面端无下行推送，轮询对账） ─────────────

  /**
   * 拉取桌面端排队快照并刷新队列卡片与本地气泡排队态。
   * - 队列里的回合 id → queuedTurnIds：confirmed 气泡显示「排队中」；
   *   起跑后快照里消失，气泡自动恢复普通态（真实 user_message 随后到达并替换）。
   * - 旧版桌面端无该端点（404）：标记一次后不再拉，避免每个轮询 tick 白打。
   */
  async refreshQueue() {
    if (this.queueProbeUnsupported) return
    const { sessionId } = this.data
    if (!sessionId) return
    try {
      const snapshot: BridgeSessionQueue = await bridge.getSessionQueue(
        sessionId,
        this.targetDeviceId(),
      )
      const view = buildQueueView(snapshot, Date.now())
      this.queuedTurnIds = new Set(view.items.map((item) => item.turnId))
      this.setData({
        queueItems: view.items,
        queuePausedReason: view.pausedReason,
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (message.includes('404') || message.includes('接口不存在')) {
        this.queueProbeUnsupported = true
      }
      // 网络抖动静默等下一轮；不弹错误打断阅读
    }
  },

  /** 轮询一次挂起交互并按结果刷新卡片；随后自适应安排下一轮 */
  async pollInteractions() {
    if (this.interactionPollStopped) return
    if (this.interactionTimer) {
      clearTimeout(this.interactionTimer)
      this.interactionTimer = 0
    }
    if (!this.data.deviceOffline) {
      try {
        const snapshot = await bridge.getPendingInteractions(
          this.data.sessionId,
          this.targetDeviceId(),
        )
        this.applyInteractions(snapshot)
      } catch {
        // 旧版桌面端没有该端点 / 网络抖动：静默等下一轮，不弹错误
      }
      // 队列快照与交互卡同节奏轮询：运行中才需要（空闲时队列必空，白打请求）
      if (this.data.running || this.queuedTurnIds.size > 0) void this.refreshQueue()
    }
    const active =
      this.data.running ||
      this.pendingApprovals.length > 0 ||
      this.pendingQuestions.length > 0 ||
      this.data.approvalCards.length > 0 ||
      this.data.questionCards.length > 0
    if (this.interactionPollStopped) return
    this.interactionTimer = setTimeout(
      () => void this.pollInteractions(),
      active ? INTERACTION_POLL_ACTIVE_MS : INTERACTION_POLL_IDLE_MS,
    )
  },

  /** 服务端快照 → 卡片视图；新出现的审批/问答轻微震动提醒 */
  applyInteractions(snapshot: bridge.BridgeInteractions) {
    const approvals = Array.isArray(snapshot.approvals) ? snapshot.approvals : []
    const questions = Array.isArray(snapshot.questions) ? snapshot.questions : []
    const knownApprovalIds = new Set(this.pendingApprovals.map((item) => item.requestId))
    const knownQuestionIds = new Set(this.pendingQuestions.map((item) => item.questionId))
    const hasNew =
      approvals.some((item) => !knownApprovalIds.has(item.requestId)) ||
      questions.some((item) => !knownQuestionIds.has(item.questionId))
    this.pendingApprovals = approvals
    this.pendingQuestions = questions
    // 已不在挂起列表的题目草稿一并回收，防止同一 questionId 复用后残留旧选择
    const liveDraftKeys = new Set<string>()
    for (const item of questions) {
      item.questions.forEach((_, index) =>
        liveDraftKeys.add(questionDraftKey(item.questionId, index)),
      )
    }
    for (const key of Object.keys(this.questionDrafts)) {
      if (!liveDraftKeys.has(key)) delete this.questionDrafts[key]
    }
    if (hasNew) wx.vibrateShort({ type: 'medium' })
    this.refreshInteractionCards()
  },

  /** 由挂起快照重建两张卡片列表（草稿驱动选中态；提交中渲染 busy） */
  refreshInteractionCards() {
    const approvalCards = buildApprovalCardViews(this.pendingApprovals).map((card) => ({
      ...card,
      busy: this.submittingKeys.has(card.requestId),
    }))
    const questionCards = buildQuestionCardViews(this.pendingQuestions, this.questionDrafts).map(
      (card) => ({
        ...card,
        busy: this.submittingKeys.has(card.questionId),
      }),
    )
    this.setData({ approvalCards, questionCards })
  },

  /** 审批卡应答：乐观移卡，失败回滚（下一轮轮询会按服务端真实状态兜底） */
  async onApprovalDecide(
    e: WechatMiniprogram.BaseEvent<WechatMiniprogram.IAnyObject, { id: string; decision: string }>,
  ) {
    const requestId = e.currentTarget.dataset.id
    const decision = e.currentTarget.dataset.decision
    if (
      !requestId ||
      (decision !== 'allow-once' && decision !== 'allow-session' && decision !== 'deny')
    ) {
      return
    }
    if (this.submittingKeys.has(requestId)) return
    this.submittingKeys.add(requestId)
    this.refreshInteractionCards()
    try {
      await bridge.resolveApproval(this.data.sessionId, requestId, decision, this.targetDeviceId())
      this.pendingApprovals = this.pendingApprovals.filter((item) => item.requestId !== requestId)
      wx.showToast({
        title: decision === 'deny' ? '已拒绝' : '已允许',
        icon: 'success',
      })
    } catch (error) {
      wx.showToast({ title: (error as Error).message || '操作失败', icon: 'none' })
    } finally {
      this.submittingKeys.delete(requestId)
      this.refreshInteractionCards()
    }
  },

  /** 选项点击：单选替换 / 多选切换（与桌面端 UserQuestionDock.handleSelectOption 同语义） */
  onQuestionOptionTap(
    e: WechatMiniprogram.BaseEvent<
      WechatMiniprogram.IAnyObject,
      { qid: string; index: number; label: string }
    >,
  ) {
    const { qid, index, label } = e.currentTarget.dataset
    if (!qid || typeof index !== 'number' || typeof label !== 'string') return
    const key = questionDraftKey(qid, index)
    const question = this.findQuestion(qid, index)
    if (question == null) return
    const draft = this.questionDrafts[key] ?? emptyQuestionDraft()
    const multi = this.isMultiChoiceQuestion(question)
    let next: QuestionDraft
    if (multi) {
      const selected = draft.selectedLabels.includes(label)
      next = {
        ...draft,
        skipped: false,
        text: '',
        selectedLabels: selected
          ? draft.selectedLabels.filter((item) => item !== label)
          : [...draft.selectedLabels, label],
        selectedValues: selected
          ? draft.selectedValues.filter((_, i) => draft.selectedLabels[i] !== label)
          : [...draft.selectedValues, this.optionValue(question, label)],
      }
    } else {
      const allowsFreeText = (question.options ?? []).some(
        (option) => option.label === label && option.allowsFreeText === true,
      )
      next = {
        ...draft,
        skipped: false,
        text: '',
        selectedLabels: [label],
        selectedValues: [this.optionValue(question, label)],
        // allowsFreeText 选项保留已输入的其他文本（与桌面端一致），其余选项清空
        otherText: allowsFreeText ? draft.otherText : '',
      }
    }
    this.questionDrafts = { ...this.questionDrafts, [key]: next }
    this.refreshInteractionCards()
  },

  /** 「其他」自由输入：单选视为选中「其他」，多选仅记录文本（与桌面端 handleOtherTextChange 同语义） */
  onQuestionOtherInput(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    const qid = e.currentTarget.dataset.qid as string | undefined
    const index = e.currentTarget.dataset.index as number | undefined
    if (!qid || typeof index !== 'number') return
    const key = questionDraftKey(qid, index)
    const question = this.findQuestion(qid, index)
    if (question == null) return
    const draft = this.questionDrafts[key] ?? emptyQuestionDraft()
    const value = e.detail.value ?? ''
    const next: QuestionDraft = this.isMultiChoiceQuestion(question)
      ? { ...draft, skipped: false, otherText: value, text: '' }
      : {
          ...draft,
          skipped: false,
          selectedLabels: [this.otherLabelOf(question)],
          selectedValues: [this.otherLabelOf(question)],
          otherText: value,
          text: '',
        }
    this.questionDrafts = { ...this.questionDrafts, [key]: next }
    this.refreshInteractionCards()
  },

  /** 文本型题目输入 */
  onQuestionTextInput(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
    const qid = e.currentTarget.dataset.qid as string | undefined
    const index = e.currentTarget.dataset.index as number | undefined
    if (!qid || typeof index !== 'number') return
    const key = questionDraftKey(qid, index)
    const draft = this.questionDrafts[key] ?? emptyQuestionDraft()
    this.questionDrafts = {
      ...this.questionDrafts,
      [key]: { ...draft, text: e.detail.value ?? '' },
    }
    this.refreshInteractionCards()
  },

  /** 提交整卡（一次 AskUserQuestion 的全部题目一次提交，载荷与桌面端渲染端同构） */
  async onQuestionSubmit(
    e: WechatMiniprogram.BaseEvent<WechatMiniprogram.IAnyObject, { qid: string }>,
  ) {
    const questionId = e.currentTarget.dataset.qid
    if (!questionId || this.submittingKeys.has(questionId)) return
    const item = this.pendingQuestions.find((entry) => entry.questionId === questionId)
    if (item == null) return
    // 与桌面端同语义：必答题未就绪不允许提交（WXML 按钮置灰，这里兜底防连点）
    const card = this.data.questionCards.find((entry) => entry.questionId === questionId)
    if (card == null || card.canSubmit !== true || card.busy === true) return
    this.submittingKeys.add(questionId)
    this.refreshInteractionCards()
    try {
      const answers = buildQuestionAnswerPayload(item.questions, this.questionDrafts, questionId)
      await bridge.answerQuestion(this.data.sessionId, questionId, answers, this.targetDeviceId())
      this.pendingQuestions = this.pendingQuestions.filter(
        (entry) => entry.questionId !== questionId,
      )
      wx.showToast({ title: '已回答', icon: 'success' })
    } catch (error) {
      wx.showToast({ title: (error as Error).message || '提交失败', icon: 'none' })
    } finally {
      this.submittingKeys.delete(questionId)
      this.refreshInteractionCards()
    }
  },

  /** 跳过整卡 */
  async onQuestionSkip(
    e: WechatMiniprogram.BaseEvent<WechatMiniprogram.IAnyObject, { qid: string }>,
  ) {
    const questionId = e.currentTarget.dataset.qid
    if (!questionId || this.submittingKeys.has(questionId)) return
    const item = this.pendingQuestions.find((entry) => entry.questionId === questionId)
    if (item == null) return
    this.submittingKeys.add(questionId)
    this.refreshInteractionCards()
    try {
      const answers = buildQuestionSkipPayload(item.questions, this.questionDrafts, questionId)
      await bridge.answerQuestion(this.data.sessionId, questionId, answers, this.targetDeviceId())
      this.pendingQuestions = this.pendingQuestions.filter(
        (entry) => entry.questionId !== questionId,
      )
      wx.showToast({ title: '已跳过', icon: 'none' })
    } catch (error) {
      wx.showToast({ title: (error as Error).message || '操作失败', icon: 'none' })
    } finally {
      this.submittingKeys.delete(questionId)
      this.refreshInteractionCards()
    }
  },

  findQuestion(questionId: string, index: number): bridge.BridgeQuestionPrompt | null {
    const item = this.pendingQuestions.find((entry) => entry.questionId === questionId)
    const question = item?.questions[index]
    return question ?? null
  },

  isMultiChoiceQuestion(question: bridge.BridgeQuestionPrompt): boolean {
    const type = question.type ?? (question.multiSelect === true ? 'multi_choice' : 'single_choice')
    return type === 'multi_choice'
  },

  otherLabelOf(question: bridge.BridgeQuestionPrompt): string {
    return question.otherOptionLabel?.trim() || '其他'
  },

  optionValue(question: bridge.BridgeQuestionPrompt, label: string): string {
    const option = (question.options ?? []).find((item) => item.label === label)
    return option?.value ?? label
  },

  // ─── 配置目录与 chips ────────────────────────────────────────────────────────

  async loadCatalog() {
    try {
      const catalog = await bridge.getCatalog(this.targetDeviceId())
      this.catalog = catalog
      this.refreshChips()
    } catch {
      // 目录加载失败不阻塞对话；chips 隐藏（旧版桌面端兼容）
      this.catalog = null
      this.refreshChips()
    }
    try {
      const { projects } = await bridge.listProjects(100, this.targetDeviceId())
      this.projectOptionsCache = projects.map((project) => ({
        id: project.id,
        label: project.name,
        sub: project.rootPath || '',
      }))
      this.refreshChips()
    } catch {
      this.projectOptionsCache = []
    }
  },

  projectOptionsCache: [] as { id: string; label: string; sub?: string }[],

  async loadCommands() {
    try {
      const { commands } = await bridge.listCommands(this.data.sessionId, this.targetDeviceId())
      this.commandCatalog = commands
      this.setData({ commands })
    } catch {
      this.commandCatalog = []
    }
  },

  async refreshRuntime() {
    const { runtime } = await bridge.getSessionRuntime(this.data.sessionId, this.targetDeviceId())
    this.runtime = runtime
    this.refreshChips()
  },

  refreshChips() {
    const { catalog, runtime } = this
    if (catalog == null || runtime == null) {
      this.setData({ chips: [] })
      return
    }
    const agent = catalog.agents.find((item) => item.id === runtime.agentId)
    const provider = catalog.providers.find((item) => item.id === runtime.providerProfileId)
    const modelLabel =
      runtime.modelId ??
      (provider != null ? `${provider.name}${provider.isAutoRouter ? '·自动' : ''}` : '默认')
    const binding = runtime.workflowBinding
    const workflowLabel =
      binding == null || binding.mode === 'inherit'
        ? '跟随默认'
        : binding.mode === 'disabled'
          ? '已停用'
          : (catalog.workflows.find((wf) => wf.id === binding.workflowId)?.name ?? '已绑定')
    const chips: ChipView[] = [
      { key: 'agent', label: '助手', value: agent?.name ?? '默认' },
      { key: 'model', label: '模型', value: modelLabel },
      {
        key: 'permission',
        label: '权限',
        value: PERMISSION_LABELS[runtime.permissionMode ?? ''] ?? runtime.permissionMode ?? '默认',
      },
      {
        key: 'reasoning',
        label: '推理',
        value: REASONING_LABELS[runtime.reasoningEffort ?? ''] ?? runtime.reasoningEffort ?? '中',
      },
      { key: 'workflow', label: '工作流', value: workflowLabel },
    ]
    if (this.projectOptionsCache.length > 0) {
      const projectId = runtime.projectId ?? 'default'
      chips.push({
        key: 'project',
        label: '项目',
        value:
          projectId === 'default'
            ? '临时会话'
            : (this.projectOptionsCache.find((item) => item.id === projectId)?.label ?? '已归属'),
      })
    }
    this.setData({ chips })
  },

  // ─── 半屏面板 ───────────────────────────────────────────────────────────────

  onChipTap(e: WechatMiniprogram.CustomEvent<{ key: string }>) {
    const key = e.detail.key as PanelKind
    if (key === 'agent') this.openAgentPanel()
    else if (key === 'model') this.openModelPanel()
    else if (key === 'permission') this.openPermissionPanel()
    else if (key === 'reasoning') this.openReasoningPanel()
    else if (key === 'workflow') this.openWorkflowPanel()
    else if (key === 'project') this.openProjectPanel()
  },

  openPanel(config: {
    kind: PanelKind
    title: string
    mode?: 'list' | 'slider'
    options?: PanelOptionView[]
    sliderOptions?: string[]
    sliderIndex?: number
    empty?: string
    pinHint?: string
  }) {
    this.setData({
      panelShow: true,
      panelKind: config.kind,
      panelTitle: config.title,
      panelMode: config.mode ?? 'list',
      panelOptions: config.options ?? [],
      panelSliderOptions: config.sliderOptions ?? [],
      panelSliderIndex: config.sliderIndex ?? 0,
      panelEmpty: config.empty ?? '',
      panelPinHint: config.pinHint ?? '',
    })
  },

  /**
   * 长按模型行：置顶 / 取消置顶，就地重排当前打开的面板。
   * 模型面板有两个入口（chips 的 sheet-panel 与模型配置的 config-sheet），
   * 按各自正在打开的面板刷新对应选项。
   */
  onModelPinToggle(e: WechatMiniprogram.CustomEvent<{ id: string }>) {
    const id = e.detail.id
    const ref = parseComposerModelRef(id)
    if (ref == null) {
      wx.showToast({ title: '该项不支持置顶', icon: 'none' })
      return
    }
    toggleComposerModelPin(this.targetDeviceId(), ref)
    const pinned = readComposerModelCache(this.targetDeviceId()).pinned.some(
      (item) => item.providerProfileId === ref.providerProfileId && item.modelId === ref.modelId,
    )
    wx.showToast({ title: pinned ? '已置顶为常用' : '已取消置顶', icon: 'none', duration: 1200 })
    if (this.data.configShow) this.applyConfigSheet()
    if (this.data.panelShow && this.data.panelKind === 'model') {
      this.setData({ panelOptions: this.modelSheetOptions() })
    }
  },

  closePanel() {
    this.setData({ panelShow: false, panelKind: '' })
  },

  openAgentPanel() {
    const catalog = this.catalog
    if (catalog == null || catalog.agents.length === 0) {
      wx.showToast({ title: '助手目录为空', icon: 'none' })
      return
    }
    this.openPanel({
      kind: 'agent',
      title: '切换助手',
      options: catalog.agents.map((agent) => ({
        id: agent.id,
        label: agent.name,
        sub: agent.description,
        checked: this.runtime?.agentId === agent.id,
      })),
      empty: '没有可用助手',
    })
  },

  // ─── 模型配置弹层（模型 / 推理强度 / 权限，对齐设计稿） ──────────────────────

  onModelTap() {
    if (this.catalog == null) {
      wx.showToast({ title: '模型目录未就绪', icon: 'none' })
      return
    }
    this.applyConfigSheet()
    this.setData({ configShow: true })
  },

  /** 用当前 runtime 回显弹层（选完就地刷新，不关面板） */
  applyConfigSheet() {
    const catalog = this.catalog
    if (catalog == null) return
    const efforts = (catalog.reasoningEfforts ?? []).map((id) => ({
      id,
      label: REASONING_LABELS[id] ?? id,
    }))
    const current = this.runtime?.reasoningEffort ?? 'medium'
    const permissionMode = this.runtime?.permissionMode ?? ''
    this.setData({
      configModels: this.modelSheetOptions(),
      configEfforts: efforts,
      configEffortIndex: Math.max(
        efforts.findIndex((item) => item.id === current),
        0,
      ),
      configPermissionLabel: PERMISSION_LABELS[permissionMode] ?? permissionMode,
    })
  },

  onConfigClose() {
    this.setData({ configShow: false })
  },

  async onConfigModel(e: WechatMiniprogram.CustomEvent<{ id: string }>) {
    const id = e.detail.id
    const sep = id.indexOf('::')
    if (sep < 0) return
    const modelId = id.slice(sep + 2)
    try {
      await bridge.updateSession(
        this.data.sessionId,
        { providerProfileId: id.slice(0, sep), modelId: modelId !== '' ? modelId : null },
        this.targetDeviceId(),
      )
      // 记住这次选择：下次新建会话（首页 / 项目页）默认选中它
      rememberLastComposerModel(this.targetDeviceId(), {
        providerProfileId: id.slice(0, sep),
        modelId: modelId !== '' ? modelId : null,
      })
      await this.refreshRuntime()
      this.applyConfigSheet()
      wx.showToast({ title: '已切换模型', icon: 'success' })
    } catch (error) {
      wx.showToast({ title: (error as Error).message || '切换失败', icon: 'none' })
    }
  },

  async onConfigEffort(e: WechatMiniprogram.CustomEvent<{ index: number }>) {
    const effort = this.data.configEfforts[e.detail.index]?.id
    if (effort == null) return
    try {
      await bridge.updateSession(
        this.data.sessionId,
        { reasoningEffort: effort },
        this.targetDeviceId(),
      )
      await this.refreshRuntime()
      this.applyConfigSheet()
    } catch (error) {
      wx.showToast({ title: (error as Error).message || '切换失败', icon: 'none' })
    }
  },

  /** 权限项较多，收起模型弹层后单独一屏更稳 */
  onConfigPermission() {
    this.setData({ configShow: false })
    this.openPermissionPanel()
  },

  /** 模型弹层选项（弹层与旧面板同口径，抽取避免两处漂移）；置顶的常用模型排最前 */
  modelSheetOptions(): PanelOptionView[] {
    const catalog = this.catalog
    if (catalog == null) return []
    const cache = readComposerModelCache(this.targetDeviceId())
    const pinnedKeys = new Set(
      cache.pinned.map((ref) => `${ref.providerProfileId}::${ref.modelId ?? ''}`),
    )
    const options: PanelOptionView[] = []
    for (const provider of catalog.providers) {
      if (provider.isAutoRouter) {
        options.push({
          id: `${provider.id}::`,
          label: `${provider.name}（自动路由）`,
          sub: '按规则自动分流模型',
          checked: this.runtime?.providerProfileId === provider.id && this.runtime?.modelId == null,
        })
        continue
      }
      for (const model of provider.models) {
        const id = `${provider.id}::${model.id}`
        options.push({
          id,
          label: model.name,
          sub: provider.name,
          checked:
            this.runtime?.providerProfileId === provider.id && this.runtime?.modelId === model.id,
          pinned: pinnedKeys.has(id),
        })
      }
    }
    return sortComposerModelOptions(options, cache, (option) => parseComposerModelRef(option.id))
  },

  openModelPanel() {
    const catalog = this.catalog
    if (catalog == null || catalog.providers.length === 0) {
      wx.showToast({ title: '渠道目录为空', icon: 'none' })
      return
    }
    this.openPanel({
      kind: 'model',
      title: '切换模型',
      options: this.modelSheetOptions(),
      empty: '没有可用模型',
      pinHint: '长按模型可置顶为常用',
    })
  },

  openPermissionPanel() {
    const catalog = this.catalog
    const adapter = this.runtime?.agentAdapter ?? 'claude'
    const modes = catalog?.permissionModes[adapter] ?? []
    if (modes.length === 0) {
      wx.showToast({ title: '当前助手不支持切换权限', icon: 'none' })
      return
    }
    this.openPanel({
      kind: 'permission',
      title: '权限策略',
      options: modes.map((mode) => ({
        id: mode,
        label: PERMISSION_LABELS[mode] ?? mode,
        checked: this.runtime?.permissionMode === mode,
      })),
    })
  },

  openReasoningPanel() {
    const catalog = this.catalog
    const efforts = catalog?.reasoningEfforts ?? []
    if (efforts.length === 0) {
      wx.showToast({ title: '推理强度不可用', icon: 'none' })
      return
    }
    const current = this.runtime?.reasoningEffort ?? 'medium'
    this.openPanel({
      kind: 'reasoning',
      title: '推理强度',
      mode: 'slider',
      sliderOptions: efforts,
      sliderIndex: Math.max(efforts.indexOf(current), 0),
    })
  },

  openWorkflowPanel() {
    const catalog = this.catalog
    if (catalog == null) return
    const binding = this.runtime?.workflowBinding
    const options: PanelOptionView[] = [
      { id: 'inherit', label: '跟随默认', checked: binding == null || binding.mode === 'inherit' },
      { id: 'disabled', label: '停用工作流', checked: binding?.mode === 'disabled' },
      ...catalog.workflows.map((workflow) => ({
        id: workflow.id,
        label: workflow.name,
        sub: workflow.description,
        checked: binding?.mode === 'override' && binding.workflowId === workflow.id,
      })),
    ]
    this.openPanel({ kind: 'workflow', title: '工作流', options })
  },

  openProjectPanel() {
    const options = this.projectOptionsCache
    if (options.length === 0) {
      wx.showToast({ title: '项目列表为空', icon: 'none' })
      return
    }
    const currentProjectId = this.runtime?.projectId ?? 'default'
    this.openPanel({
      kind: 'project',
      title: '移动到项目',
      options: [
        {
          id: 'default',
          label: '临时会话',
          sub: '不归属任何项目',
          checked: currentProjectId === 'default',
        },
        ...options.map((option) => ({
          id: option.id,
          label: option.label,
          sub: option.sub,
          checked: currentProjectId === option.id,
        })),
      ],
      empty: '没有可用项目',
    })
  },

  async onPanelSelect(e: WechatMiniprogram.CustomEvent<{ id: string }>) {
    const kind = this.data.panelKind as PanelKind | ''
    const id = e.detail.id
    if (kind === '') return
    // 技能/命令是「插入输入框」型选择：不发起会话配置写请求
    if (kind === 'skill' || kind === 'command') {
      const name = kind === 'skill' ? this.skillNameById(id) : this.commandNameById(id)
      if (name != null) this.insertTextToken(kind === 'skill' ? `@${name} ` : `/${name} `)
      this.closePanel()
      return
    }
    // 分支列表：点选跳转子会话
    if (kind === 'branch') {
      this.closePanel()
      const child = this.lineageChildren.find((entry) => entry.childSessionId === id)
      this.navigateToSession(id, child?.childTitle ?? child?.sourceTitleSnapshot ?? '分支会话')
      return
    }
    this.setData({ panelLoading: true })
    try {
      if (kind === 'agent') {
        await bridge.updateSession(this.data.sessionId, { agentId: id }, this.targetDeviceId())
      } else if (kind === 'model') {
        const sep = id.indexOf('::')
        if (sep < 0) return
        const providerId = id.slice(0, sep)
        const modelId = id.slice(sep + 2)
        await bridge.updateSession(
          this.data.sessionId,
          {
            providerProfileId: providerId,
            ...(modelId !== '' ? { modelId } : { modelId: null }),
          },
          this.targetDeviceId(),
        )
        // 记住这次选择：下次新建会话（首页 / 项目页）默认选中它
        rememberLastComposerModel(this.targetDeviceId(), {
          providerProfileId: providerId,
          modelId: modelId !== '' ? modelId : null,
        })
      } else if (kind === 'permission') {
        await bridge.updateSession(
          this.data.sessionId,
          { permissionMode: id },
          this.targetDeviceId(),
        )
      } else if (kind === 'workflow') {
        if (id === 'inherit' || id === 'disabled') {
          await bridge.setWorkflowBinding(this.data.sessionId, id, undefined, this.targetDeviceId())
        } else {
          await bridge.setWorkflowBinding(
            this.data.sessionId,
            'override',
            id,
            this.targetDeviceId(),
          )
        }
      } else if (kind === 'project') {
        await bridge.updateSession(this.data.sessionId, { projectId: id }, this.targetDeviceId())
      }
      await this.refreshRuntime()
      this.closePanel()
      wx.showToast({ title: '已切换', icon: 'success' })
    } catch (error) {
      wx.showToast({ title: (error as Error).message || '切换失败', icon: 'none' })
    } finally {
      this.setData({ panelLoading: false })
    }
  },

  async onPanelSliderChange(e: WechatMiniprogram.CustomEvent<{ index: number }>) {
    const efforts = this.data.panelSliderOptions
    const effort = efforts[e.detail.index]
    if (effort == null) return
    try {
      await bridge.updateSession(
        this.data.sessionId,
        { reasoningEffort: effort },
        this.targetDeviceId(),
      )
      await this.refreshRuntime()
      this.closePanel()
      wx.showToast({ title: `推理强度：${REASONING_LABELS[effort] ?? effort}`, icon: 'success' })
    } catch (error) {
      wx.showToast({ title: (error as Error).message || '切换失败', icon: 'none' })
    }
  },

  // ─── 附件 ───────────────────────────────────────────────────────────────────

  onAddAttachment() {
    if (MAX_ATTACHMENTS - this.data.attachments.length <= 0) {
      wx.showToast({ title: `最多 ${MAX_ATTACHMENTS} 个附件`, icon: 'none' })
      return
    }
    // 菜单动态构建：旧版桌面端无 /v1/skills → 隐藏「技能」；命令目录为空 → 隐藏「命令」
    const items: AttachMenuItem[] = [
      { key: 'image', label: '照片', icon: 'icon-photo' },
      { key: 'file', label: '文件', sub: 'PDF、文本、代码…', icon: 'icon-paperclip' },
    ]
    if (this.data.skillsAvailable) {
      items.push({ key: 'skill', label: '技能', icon: 'icon-box' })
    }
    if (this.commandCatalog.length > 0) {
      items.push({ key: 'command', label: '命令', icon: 'icon-terminal' })
    }
    this.setData({ attachShow: true, attachItems: items })
  },

  onAttachClose() {
    this.setData({ attachShow: false })
  },

  async onAttachPick(e: WechatMiniprogram.CustomEvent<{ key: string }>) {
    const key = e.detail.key
    this.setData({ attachShow: false })
    if (key === 'skill') {
      this.openSkillPanel()
      return
    }
    if (key === 'command') {
      this.openCommandPanel()
      return
    }
    const remaining = MAX_ATTACHMENTS - this.data.attachments.length
    if (remaining <= 0) {
      wx.showToast({ title: `最多 ${MAX_ATTACHMENTS} 个附件`, icon: 'none' })
      return
    }
    try {
      // 照片：相册 + 拍照都由系统选择器承载（设计稿只有一个「照片」入口）
      const locals =
        key === 'file'
          ? await pickMessageFiles(remaining)
          : await pickImages(remaining, ['album', 'camera'])
      for (const local of locals) {
        await this.uploadOneAttachment(local)
      }
    } catch {
      /* 用户取消选择 */
    }
  },

  /** 上传单个附件：先插占位（图片可即时预览），桌面端落盘成功后回写白名单路径 */
  async uploadOneAttachment(input: LocalAttachment) {
    const placeholder: ComposerAttachmentView = {
      type: input.type,
      path: '',
      name: input.name,
      localPath: input.localPath,
      uploaded: false,
    }
    const attachments = [...this.data.attachments, placeholder]
    this.setData({ attachments })
    const index = attachments.length - 1
    try {
      // 体积拦截 + 中继抖动重试都在 attachment-flow 内统一处理
      const uploaded = await uploadAttachment(this.data.sessionId, input, this.targetDeviceId())
      this.setData({
        [`attachments[${index}]`]: {
          ...uploaded,
          localPath: input.localPath,
          uploaded: true,
        },
      })
    } catch (error) {
      // 上传失败：移除占位并给出可操作的原因
      this.setData({ attachments: this.data.attachments.filter((_, i) => i !== index) })
      wx.showToast({ title: sendFailureMessage(error) || '附件上传失败', icon: 'none' })
    }
  },

  onRemoveAttachment(e: WechatMiniprogram.CustomEvent<{ index: number }>) {
    const index = e.detail.index
    this.setData({ attachments: this.data.attachments.filter((_, i) => i !== index) })
  },

  onPreviewAttachment(e: WechatMiniprogram.BaseEvent) {
    const url = e.currentTarget.dataset.url as string | undefined
    if (url == null) return
    wx.previewImage({ urls: [url] })
  },

  // ─── 语音（按住说话 → 转写 → 填输入框） ──────────────────────────────────────

  onVoiceStart() {
    if (this.data.transcribing) return
    this.setData({ recording: true })
  },

  onVoiceEnd() {
    if (!this.data.recording) return
    // 松手到 recorder.onStop 之间有一小段空窗：直接切到转写态，
    // 避免工具条闪回「发送」再消失（转写失败/太短会在对应分支复位）
    this.setData({ recording: false, transcribing: true })
  },

  onVoiceFile(e: WechatMiniprogram.CustomEvent<{ tempFilePath: string; duration: number }>) {
    const { tempFilePath, duration } = e.detail
    // 录满上限（60s）会被录音管理器自动停止，此时手指还按着：先离开录音态再走转写
    if (this.data.recording) this.setData({ recording: false })
    // 松开太短视为误触
    if (duration != null && duration < 800) {
      this.setData({ transcribing: false })
      wx.showToast({ title: '说话时间太短', icon: 'none' })
      return
    }
    void this.transcribeVoice(tempFilePath)
  },

  async transcribeVoice(tempFilePath: string) {
    this.setData({ transcribing: true })
    try {
      const dataBase64 = await new Promise<string>((resolve, reject) => {
        wx.getFileSystemManager().readFile({
          filePath: tempFilePath,
          encoding: 'base64',
          success: (res) => resolve(String(res.data)),
          fail: (err) => reject(new Error(err.errMsg || '读取录音失败')),
        })
      })
      const { text } = await bridge.transcribeAudio(dataBase64, 'audio/mp3', this.targetDeviceId())
      if (!text.trim()) {
        wx.showToast({ title: '没有识别到内容', icon: 'none' })
        return
      }
      const merged = this.data.inputText
        ? `${this.data.inputText.trimEnd()} ${text.trim()}`
        : text.trim()
      this.setData({ inputText: merged })
    } catch (error) {
      wx.showToast({ title: (error as Error).message || '转写失败', icon: 'none' })
    } finally {
      this.setData({ transcribing: false })
    }
  },

  onVoiceError(e: WechatMiniprogram.CustomEvent<{ message: string }>) {
    this.setData({ recording: false, transcribing: false })
    wx.showToast({ title: e.detail.message || '录音失败', icon: 'none' })
  },

  // ─── 命令补全 ───────────────────────────────────────────────────────────────

  onCommandPick(e: WechatMiniprogram.CustomEvent<{ name: string }>) {
    this.setData({ inputText: `/${e.detail.name} `, showCommands: false })
  },

  // ─── 技能 / 命令选择（对齐桌面 Composer：纯文本 token 插入输入框） ─────────────

  async loadSkills() {
    try {
      const { skills } = await bridge.listSkills(this.data.sessionId, this.targetDeviceId())
      this.skillCatalog = skills
      this.setData({ skillsAvailable: true })
    } catch {
      // 旧版桌面端无 /v1/skills（404）：隐藏技能入口，不提示错误
      this.skillCatalog = []
      this.setData({ skillsAvailable: false })
    }
  },

  openSkillPanel() {
    const enabled = this.skillCatalog.filter((skill) => skill.enabled)
    if (enabled.length === 0) {
      wx.showToast({ title: '没有可用技能', icon: 'none' })
      return
    }
    const sourceLabel = (skill: bridge.BridgeSkillItem): string =>
      skill.source === 'project' ? '项目技能' : '技能'
    this.openPanel({
      kind: 'skill',
      title: '插入技能',
      options: enabled.map((skill) => ({
        id: skill.id,
        label: `@${skill.name}`,
        sub: skill.description
          ? `${skill.description}（${sourceLabel(skill)}）`
          : sourceLabel(skill),
      })),
      empty: '没有可用技能',
    })
  },

  openCommandPanel() {
    if (this.commandCatalog.length === 0) {
      wx.showToast({ title: '命令目录为空', icon: 'none' })
      return
    }
    this.openPanel({
      kind: 'command',
      title: '插入命令',
      options: this.commandCatalog.map((command) => ({
        id: command.name,
        label: `/${command.name}`,
        sub: command.usage ? `${command.description} · ${command.usage}` : command.description,
      })),
      empty: '没有可用命令',
    })
  },

  skillNameById(id: string): string | null {
    return this.skillCatalog.find((skill) => skill.id === id)?.name ?? null
  },

  commandNameById(name: string): string | null {
    return this.commandCatalog.some((command) => command.name === name) ? name : null
  },

  /** 在输入框光标语义末尾追加 token（与 onCommandPick 同机制：整体替换为已填内容 + token） */
  insertTextToken(token: string) {
    const current = this.data.inputText
    // 输入框已有斜杠命令草稿时追加到其后，否则追加到现有文本之后
    const base = current.trimEnd()
    this.setData({ inputText: base ? `${base} ${token}` : token, showCommands: false })
  },

  // ─── 会话分支（Session Fork：长按用户气泡从该轮创建子会话） ───────────────────

  async loadLineage() {
    try {
      const { lineage, children } = await bridge.getSessionLineage(
        this.data.sessionId,
        this.targetDeviceId(),
      )
      this.lineage = lineage
      this.lineageChildren = children
      this.setData({
        lineageSourceTitle: lineage?.sourceTitleSnapshot ?? '',
        lineageChildCount: children.length,
      })
    } catch {
      // 旧版桌面端无 /v1/sessions/:id/lineage（404）：静默隐藏横幅
      this.lineage = null
      this.lineageChildren = []
      this.setData({ lineageSourceTitle: '', lineageChildCount: 0 })
    }
  },

  /** 横幅「分支自《源》›」：跳回父会话 */
  onLineageSource() {
    const parent = this.lineage?.parentSessionId
    if (!parent) return
    this.navigateToSession(parent, this.lineage?.sourceTitleSnapshot ?? '来源会话')
  },

  /** 横幅「N 个分支」：sheet-panel 列出直接子分支，点选跳转 */
  onLineageChildren() {
    if (this.lineageChildren.length === 0) return
    const options = this.lineageChildren.map((child) => ({
      id: child.childSessionId,
      label: child.childTitle ?? child.sourceTitleSnapshot,
      sub: `分支自「${child.sourceTitleSnapshot}」 · ${formatRelativeTime(child.createdAt)}`,
    }))
    this.openPanel({ kind: 'branch', title: '分支列表', options })
  },

  /** 统一的复制入口（系统自带「已复制」提示，不再额外 toast） */
  copyText(text: string) {
    if (!text) return
    wx.setClipboardData({ data: text })
  },

  onUserBubbleLongPress(
    e: WechatMiniprogram.BaseEvent<WechatMiniprogram.IAnyObject, { turnid: string; text: string }>,
  ) {
    const { turnid: turnId, text } = e.currentTarget.dataset
    const hasTurn = typeof turnId === 'string' && turnId.length > 0
    const itemList = ['复制消息', ...(hasTurn ? ['从此处分支'] : [])]
    wx.showActionSheet({
      itemList,
      itemColor: getThemeTextColor(),
      success: (res) => {
        if (res.tapIndex === 0) this.copyText(displayTextOf(text))
        else if (res.tapIndex === 1 && hasTurn) void this.forkFromTurn(turnId as string)
      },
      fail: () => {
        /* 用户取消 */
      },
    })
  },

  /** AI 回复长按：复制纯文本或 Markdown 原文；纯文本段本身支持系统选区复制 */
  onAssistantLongPress(
    e: WechatMiniprogram.BaseEvent<WechatMiniprogram.IAnyObject, { text: string }>,
  ) {
    const text = e.currentTarget.dataset.text
    if (typeof text !== 'string' || !text) return
    wx.showActionSheet({
      itemList: ['复制为纯文本', '复制 Markdown 原文'],
      itemColor: getThemeTextColor(),
      success: (res) => {
        if (res.tapIndex === 0) this.copyText(markdownPlainText(text))
        else if (res.tapIndex === 1) this.copyText(text)
      },
      fail: () => {
        /* 用户取消 */
      },
    })
  },

  /** 文档式排版下方的「复制」按钮：一键复制纯文本 */
  onCopyMessage(e: WechatMiniprogram.BaseEvent<WechatMiniprogram.IAnyObject, { text: string }>) {
    const text = e.currentTarget.dataset.text
    if (typeof text !== 'string' || !text) return
    this.copyText(markdownPlainText(text))
  },

  /** 点击工具分块横线：临时展开 / 收起这段被折叠的执行记录 */
  onDividerTap(e: WechatMiniprogram.BaseEvent<WechatMiniprogram.IAnyObject, { key: string }>) {
    const key = e.currentTarget.dataset.key
    if (typeof key !== 'string' || !key) return
    if (this.expandedDividerKeys.has(key)) this.expandedDividerKeys.delete(key)
    else this.expandedDividerKeys.add(key)
    this.flushTimeline(true, { keepScroll: true })
  },

  /** 单条工具行展开摘要（工具名 / 调用结果） */
  onToolTap(e: WechatMiniprogram.BaseEvent<WechatMiniprogram.IAnyObject, { key: string }>) {
    const key = e.currentTarget.dataset.key
    if (typeof key !== 'string' || !key) return
    if (this.expandedToolKeys.has(key)) this.expandedToolKeys.delete(key)
    else this.expandedToolKeys.add(key)
    this.flushTimeline(true, { keepScroll: true })
  },

  /** 从指定回合 fork 子会话（可选自定义标题；错误原样透出，如锚点未完成） */
  async forkFromTurn(turnId: string) {
    wx.showModal({
      title: '从此处分支',
      content: '将复制该会话到此轮消息为止，生成一个独立子会话。',
      editable: true,
      placeholderText: '子会话标题（可留空）',
      success: async (res) => {
        if (!res.confirm) return
        const title = (res.content ?? '').trim()
        try {
          const result = await bridge.forkSession(
            this.data.sessionId,
            { anchorTurnId: turnId, ...(title ? { title } : {}) },
            this.targetDeviceId(),
          )
          if (result.sourceWasRunning) {
            wx.showToast({ title: '源会话仍在运行，已复制当前内容', icon: 'none', duration: 2500 })
          } else if (result.bindingWarning != null) {
            wx.showToast({
              title: '分支已创建，但复制的工作流绑定当前不可用',
              icon: 'none',
              duration: 2500,
            })
          } else {
            wx.showToast({ title: '分支已创建', icon: 'success' })
          }
          setTimeout(() => {
            this.navigateToSession(result.session.id, result.session.title)
          }, 600)
        } catch (error) {
          wx.showToast({ title: (error as Error).message || '分支创建失败', icon: 'none' })
        }
      },
    })
  },

  /** 跳转到指定会话（fork 跳转/分支列表共用；navigateTo 保留返回栈回到当前会话） */
  navigateToSession(sessionId: string, title: string) {
    const { deviceId } = this.data
    wx.navigateTo({
      url: `/pages/chat/index?sessionId=${encodeURIComponent(sessionId)}&deviceId=${encodeURIComponent(deviceId)}&title=${encodeURIComponent(title)}`,
    })
  },

  // ─── 会话操作（导航栏 ··· 菜单） ─────────────────────────────────────────────

  onMore() {
    wx.showActionSheet({
      itemList: [
        '重命名',
        '定时任务',
        '刷新配置',
        this.data.hideExecutionDetails ? '显示工具与思考记录' : '工具记录收成分块横线',
        '删除会话',
      ],
      itemColor: getThemeTextColor(),
      success: (res) => {
        if (res.tapIndex === 0) void this.onRename()
        if (res.tapIndex === 1) this.openSessionTasksPage()
        if (res.tapIndex === 2) void this.onRefreshConfig()
        if (res.tapIndex === 3) this.onToggleToolRecords()
        if (res.tapIndex === 4) void this.onDelete()
      },
      fail: () => {
        /* 用户取消 */
      },
    })
  },

  /** 定时任务独立管理页（替代旧半屏面板；列表/表单/空态都在新页面内） */
  openSessionTasksPage() {
    const { sessionId, deviceId, title } = this.data
    wx.navigateTo({
      url: `/pages/session-tasks/index?sessionId=${encodeURIComponent(sessionId)}&deviceId=${encodeURIComponent(deviceId)}&title=${encodeURIComponent(title)}`,
    })
  },

  /** 隐藏/显示工具与思考记录（本地持久化，立即重渲染） */
  onToggleToolRecords() {
    const next = !this.data.hideExecutionDetails
    this.setData({ hideExecutionDetails: next })
    setItem(StorageKeys.chatHideToolEvents, next)
    wx.showToast({ title: next ? '已收起为分块横线' : '已展开全部记录', icon: 'none' })
    if (this.latestTimeline != null) this.flushTimeline(true)
  },

  /** 输入框键盘高度变化（组件转发）：弹起时收起 dock 底部安全区，避免键盘上方出缝 */
  onComposerKeyboard(e: WechatMiniprogram.CustomEvent<{ height: number }>) {
    const open = e.detail.height > 0
    if (open !== this.data.keyboardOpen) {
      this.setData({ keyboardOpen: open }, () => this.measureScrollViewHeight())
    }
  },

  async onRefreshConfig() {
    try {
      await this.loadCatalog()
      await this.refreshRuntime()
      wx.showToast({ title: '配置已刷新', icon: 'success' })
    } catch (error) {
      wx.showToast({ title: (error as Error).message || '刷新失败', icon: 'none' })
    }
  },

  async onRename() {
    wx.showModal({
      title: '重命名会话',
      editable: true,
      placeholderText: this.data.title,
      success: async (res) => {
        if (!res.confirm) return
        const name = (res.content ?? '').trim()
        if (!name) return
        try {
          await bridge.renameSession(this.data.sessionId, name, this.targetDeviceId())
          this.setData({ title: name })
          wx.showToast({ title: '已重命名', icon: 'success' })
        } catch (error) {
          wx.showToast({ title: (error as Error).message || '重命名失败', icon: 'none' })
        }
      },
    })
  },

  async onDelete() {
    wx.showModal({
      title: '删除会话',
      content: '删除后桌面端该会话将移入回收站，无法在移动端恢复。',
      confirmColor: '#dc2626',
      success: async (res) => {
        if (!res.confirm) return
        try {
          await bridge.deleteSession(this.data.sessionId, this.targetDeviceId())
          wx.showToast({ title: '已删除', icon: 'success' })
          setTimeout(
            () => wx.navigateBack({ fail: () => wx.reLaunch({ url: '/pages/home/index' }) }),
            500,
          )
        } catch (error) {
          wx.showToast({ title: (error as Error).message || '删除失败', icon: 'none' })
        }
      },
    })
  },

  // WXML 未直接调用，但保留给列表页跳转来源展示
  updatedAtLabelView: formatRelativeTime,
})
