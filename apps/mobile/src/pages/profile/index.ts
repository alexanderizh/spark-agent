/**
 * 我的（tab）。
 *
 * 个人中心：头像/昵称管理、账号信息、修改密码入口、同步与设备入口、退出登录。
 */

import * as authApi from '../../api/auth'
import * as bridge from '../../api/bridge'
import { getConfig } from '../../config'
import { getState, logout, patchUser, subscribe } from '../../store/auth'
import { ensureAuthenticated } from '../../utils/auth-guard'
import { formatFullTime, maskAccount } from '../../utils/format'
import type { AuthUserInfo } from '../../types'
import { isFresh, readListCache, writeListCache, invalidateListCache } from '../../utils/list-cache'
import { ensurePrivacyAuthorized, openPrivacyContract } from '../../utils/privacy'
import { setThemePreference, syncPageTheme, type ThemePreference } from '../../utils/theme'

const PROFILE_CACHE_KEY = 'profile:view'

interface ProfileCache {
  user: AuthUserInfo | null
  accountMasked: string
  createdAtLabel: string
  avatarInitial: string
  serverUrl: string
  appVersion: string
}

interface ProfilePageData {
  user: AuthUserInfo | null
  accountMasked: string
  /** 注册时间展示文案（WXML 不能调 formatFullTime，预计算） */
  createdAtLabel: string
  /** 头像占位首字母（WXML 不支持 .slice()，预计算） */
  avatarInitial: string
  serverUrl: string
  uploadingAvatar: boolean
  /** 小程序版本号（正式/体验版取后台版本，开发环境显示 dev） */
  appVersion: string
  // ── 远程会话（云端中继是唯一传输） ──
  /** 中继长连接是否已建立 */
  relayConnected: boolean
  /** 电脑端是否经中继在线（null = 还没收到服务端状态） */
  relayDesktopOnline: boolean | null
  /** WXML 不支持三元以外的表达，状态文案在这里预计算 */
  relayStatusLabel: string
  desktopStatusLabel: string
  /** 外观偏好与实际生效主题（由全局主题模块同步） */
  themePreference: ThemePreference
  themeModeLabel: string
  themeResolvedLabel: string
  /** 短信服务停用期间：修改密码入口置灰禁用（client-config 下发，默认禁用） */
  smsDisabled: boolean
}

/** 读取小程序版本号；getAccountInfoSync 在低版本基础库可能缺失，失败回退 em dash */
function resolveAppVersion(): string {
  try {
    const account = wx.getAccountInfoSync()
    const { version, envVersion } = account.miniProgram
    if (version) return `v${version}`
    return envVersion === 'develop' ? 'dev' : '—'
  } catch {
    return '—'
  }
}

let unsubscribeUserUpdated: (() => void) | null = null

/**
 * 是否开发者工具环境。
 * 服务端地址只在开发环境展示：正式版把内部接口域名摆在「关于」里，容易被审核
 * 看作「内部测试工具」，也会让普通用户困惑。
 */
function isDevEnv(): boolean {
  try {
    return wx.getAccountInfoSync().miniProgram.envVersion === 'develop'
  } catch {
    return false
  }
}

Page({
  data: {
    user: null,
    accountMasked: '',
    createdAtLabel: '—',
    avatarInitial: 'S',
    serverUrl: '',
    uploadingAvatar: false,
    appVersion: '—',
    relayConnected: false,
    relayDesktopOnline: null,
    relayStatusLabel: '未连接',
    desktopStatusLabel: '—',
    themePreference: 'system',
    themeModeLabel: '跟随系统',
    themeResolvedLabel: '浅色',
    smsDisabled: true,
  } as ProfilePageData,

  /** onHide 记录的离开时刻；> 0 表示本次 onShow 是「从别处返回」 */
  hiddenAt: 0,

  onLoad() {
    const cached = readListCache<ProfileCache>(PROFILE_CACHE_KEY)
    if (cached != null) this.setData(cached)
    // 拉取认证能力开关：短信服务停用期间「修改密码」入口置灰禁用（配置未到达前按禁用处理）
    authApi
      .getClientConfig()
      .then((cfg) => {
        this.setData({ smsDisabled: cfg.authCapabilities?.smsEnabled !== true })
      })
      .catch(() => undefined)
  },

  onShow() {
    syncPageTheme(this)
    if (!ensureAuthenticated()) return
    if (!unsubscribeUserUpdated) {
      unsubscribeUserUpdated = subscribe('user-updated', () => this.applyUser())
    }
    // 本页无网络重拉：onShow 仅做本地轻量状态刷新，始终执行
    this.applyUser()
    this.setData({
      serverUrl: isDevEnv() ? getConfig().baseUrl : '',
      appVersion: resolveAppVersion(),
    })
    this.applyRelayState()
    // 缓存展示快照供下次冷启动秒开；冷启动必写，快速返回仅在缓存陈旧时补写
    if (this.hiddenAt === 0 || !isFresh(PROFILE_CACHE_KEY)) {
      writeListCache(PROFILE_CACHE_KEY, {
        user: this.data.user,
        accountMasked: this.data.accountMasked,
        createdAtLabel: this.data.createdAtLabel,
        avatarInitial: this.data.avatarInitial,
        serverUrl: this.data.serverUrl,
        appVersion: this.data.appVersion,
      })
    }
  },

  onHide() {
    this.hiddenAt = Date.now()
  },

  /** 中继状态：连接状态与电脑端在线状态都只做展示，不阻塞页面 */
  applyRelayState() {
    const connected = bridge.isRelayConnected()
    const online = bridge.isRelayDesktopOnline()
    this.setData({
      relayConnected: connected,
      relayDesktopOnline: online,
      relayStatusLabel: connected ? '已连接' : '未连接',
      desktopStatusLabel: online == null ? '未知' : online ? '在线' : '离线',
    })
  },

  onUnload() {
    unsubscribeUserUpdated?.()
    unsubscribeUserUpdated = null
  },

  applyUser() {
    const user = getState().user
    const nickname = user?.nickname?.trim()
    const account = user?.account?.trim() || ''
    this.setData({
      user,
      accountMasked: user ? maskAccount(user.account) : '',
      createdAtLabel: user?.createdAt ? formatFullTime(user.createdAt) : '—',
      avatarInitial: nickname
        ? nickname.slice(0, 1)
        : account
          ? account.slice(0, 1).toUpperCase()
          : 'S',
    })
  },

  // ─── 隐私 ───────────────────────────────────────────────────────────────────

  /** 打开《用户隐私保护指引》（审核要求小程序内可自查隐私协议） */
  onOpenPrivacyContract() {
    openPrivacyContract()
  },

  /** 打开《用户服务协议》 */
  onOpenTerms() {
    wx.navigateTo({ url: '/pages/agreement/index?tab=terms' })
  },

  /** 打开《隐私政策》 */
  onOpenPrivacyPolicy() {
    wx.navigateTo({ url: '/pages/agreement/index?tab=privacy' })
  },

  // ─── 头像 ───────────────────────────────────────────────────────────────────

  onChangeAvatar() {
    if (this.data.uploadingAvatar) return
    void this.pickAvatar()
  },

  /** 头像选择前先过隐私授权（chooseMedia 属隐私接口「选中的照片或视频信息」） */
  async pickAvatar() {
    if (!(await ensurePrivacyAuthorized())) return
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sizeType: ['compressed'],
      sourceType: ['album', 'camera'],
      success: (res) => {
        const file = res.tempFiles[0]
        if (!file?.tempFilePath) return
        // 限制 5MB
        if (file.size && file.size > 5 * 1024 * 1024) {
          wx.showToast({ title: '图片不能超过 5MB', icon: 'none' })
          return
        }
        this.setData({ uploadingAvatar: true })
        authApi
          .uploadAvatar(file.tempFilePath)
          .then((data) => {
            patchUser({ avatarUrl: data.avatarUrl })
            wx.showToast({ title: '头像已更新', icon: 'success' })
          })
          .catch((error: Error) => {
            wx.showToast({ title: error.message || '上传失败', icon: 'none' })
          })
          .finally(() => this.setData({ uploadingAvatar: false }))
      },
    })
  },

  // ─── 昵称 ───────────────────────────────────────────────────────────────────

  onEditNickname() {
    const current = this.data.user?.nickname || ''
    wx.showModal({
      title: '修改昵称',
      editable: true,
      placeholderText: '请输入新昵称（20 字以内）',
      content: current,
      success: (res) => {
        if (!res.confirm) return
        const nickname = (res.content || '').trim()
        if (!nickname) {
          wx.showToast({ title: '昵称不能为空', icon: 'none' })
          return
        }
        authApi
          .updateMe({ nickname })
          .then(() => {
            patchUser({ nickname })
            wx.showToast({ title: '已更新', icon: 'success' })
          })
          .catch((error: Error) => {
            wx.showToast({ title: error.message || '更新失败', icon: 'none' })
          })
      },
    })
  },

  // ─── 导航 ───────────────────────────────────────────────────────────────────

  onGoSessions() {
    // 远程会话从电脑顶层开始，避免旧的全部会话入口绕过项目层级。
    wx.reLaunch({ url: '/pages/home/index' })
  },

  /** 设备管理（云端中继的桌面设备列表与吊销） */
  onGoBridgeDevices() {
    wx.navigateTo({ url: '/pages/bridge-devices/index' })
  },

  onGoSync() {
    wx.navigateTo({ url: '/pages/sync/index' })
  },

  onGoDevices() {
    wx.navigateTo({ url: '/pages/devices/index' })
  },

  onGoChangePassword() {
    // 短信服务停用期间：小程序改密走短信链路，入口置灰并引导到官网/桌面端
    if (this.data.smsDisabled) {
      wx.showToast({ title: '短信服务升级中，请前往官网或桌面端修改密码', icon: 'none' })
      return
    }
    wx.navigateTo({ url: '/pages/password/index' })
  },

  /** 注销账号：独立页面承载后果说明 + 二次确认，避免误触 */
  onGoCloseAccount() {
    wx.navigateTo({ url: '/pages/close-account/index' })
  },

  // ─── 外观 ───────────────────────────────────────────────────────────────────

  onSelectTheme(e: WechatMiniprogram.CustomEvent) {
    const preference = e.currentTarget.dataset.mode as ThemePreference | undefined
    if (preference !== 'system' && preference !== 'light' && preference !== 'dark') return
    setThemePreference(preference)
  },

  // ─── 退出 ───────────────────────────────────────────────────────────────────

  onLogout() {
    wx.showModal({
      title: '退出登录',
      content: '退出后本地保存的登录状态将被清除，可重新登录。',
      confirmText: '退出',
      confirmColor: '#ef4444',
      success: (res) => {
        if (!res.confirm) return
        invalidateListCache(PROFILE_CACHE_KEY)
        void logout()
      },
    })
  },
})
