/**
 * 注销账号。
 *
 * 服务端只标记不删数据（status=closed + closed_at）：历史会话、余额、任务数据
 * 全部保留，用于合规留存与人工申诉恢复；账号本身不可再登录，也不能用同一邮箱重注册。
 *
 * 二次确认二选一：登录密码 / 邮箱验证码；未勾选「已了解后果」不允许发送验证码或提交。
 */

import * as authApi from '../../api/auth'
import { forgetSession, getState } from '../../store/auth'
import { ensureAuthenticated } from '../../utils/auth-guard'
import { maskAccount } from '../../utils/format'
import { logMobileError } from '../../utils/logger'
import { syncPageTheme } from '../../utils/theme'

type VerifyType = 'password' | 'email_code'

const COUNTDOWN_SECONDS = 60

/** 平台支持邮箱，与官网「联系我们」保持一致；小程序内无法 mailto，改为点击复制 */
const SUPPORT_EMAIL = 'support@yiqibyte.com'

let countdownTimer: ReturnType<typeof setInterval> | null = null

interface CloseAccountData {
  themeClass: string
  maskedAccount: string
  /** 手机号注册账号没有邮箱，邮箱验证 tab 置灰 */
  hasEmail: boolean
  acknowledged: boolean
  verifyType: VerifyType
  password: string
  emailCode: string
  /** 脱敏后的收件邮箱（由服务端返回，前端不自行拼接） */
  sentEmail: string
  sending: boolean
  countdown: number
  submitting: boolean
  supportEmail: string
}

Page({
  data: {
    themeClass: 'theme-light',
    maskedAccount: '',
    hasEmail: false,
    acknowledged: false,
    verifyType: 'password',
    password: '',
    emailCode: '',
    sentEmail: '',
    sending: false,
    countdown: 0,
    submitting: false,
    supportEmail: SUPPORT_EMAIL,
  } as CloseAccountData,

  onLoad() {
    syncPageTheme(this)
    // 防御未登录直接跳转到本页（token 已失效时不应展示注销表单）
    if (!ensureAuthenticated()) return
    const account = getState().user?.account ?? ''
    this.setData({
      maskedAccount: account ? maskAccount(account) : '当前账号',
      hasEmail: account.includes('@'),
    })
  },

  /** 复制支持邮箱（小程序内不能直接 mailto，复制比让用户手抄友好） */
  onCopySupport() {
    wx.setClipboardData({
      data: this.data.supportEmail,
      success: () => wx.showToast({ title: '邮箱已复制', icon: 'none' }),
    })
  },

  onUnload() {
    if (countdownTimer) {
      clearInterval(countdownTimer)
      countdownTimer = null
    }
  },

  onToggleAck() {
    this.setData({ acknowledged: !this.data.acknowledged })
  },

  onSwitchVerify(e: WechatMiniprogram.TouchEvent) {
    const type = e.currentTarget.dataset.type
    if (type !== 'password' && type !== 'email_code') return
    if (type === 'email_code' && !this.data.hasEmail) {
      wx.showToast({ title: '该账号未绑定邮箱，请用密码验证', icon: 'none' })
      return
    }
    this.setData({ verifyType: type })
  },

  onPasswordInput(e: WechatMiniprogram.Input) {
    this.setData({ password: e.detail.value })
  },

  onEmailCodeInput(e: WechatMiniprogram.Input) {
    this.setData({ emailCode: e.detail.value })
  },

  onSendCode() {
    if (this.data.sending || this.data.countdown > 0) return
    if (!this.data.acknowledged) {
      wx.showToast({ title: '请先勾选「我已了解上述后果」', icon: 'none' })
      return
    }
    this.setData({ sending: true })
    authApi
      .sendCloseAccountCode()
      .then((res) => {
        this.setData({ sentEmail: res.email, countdown: COUNTDOWN_SECONDS })
        this.startCountdown()
        wx.showToast({ title: '验证码已发送', icon: 'success' })
      })
      .catch((error: Error) => {
        wx.showToast({ title: error.message || '发送失败，请稍后重试', icon: 'none' })
      })
      .finally(() => this.setData({ sending: false }))
  },

  startCountdown() {
    if (countdownTimer) clearInterval(countdownTimer)
    countdownTimer = setInterval(() => {
      const next = this.data.countdown - 1
      if (next <= 0) {
        if (countdownTimer) {
          clearInterval(countdownTimer)
          countdownTimer = null
        }
        this.setData({ countdown: 0 })
        return
      }
      this.setData({ countdown: next })
    }, 1000)
  },

  onSubmit() {
    if (this.data.submitting) return
    if (!this.data.acknowledged) {
      wx.showToast({ title: '请先勾选「我已了解上述后果」', icon: 'none' })
      return
    }
    const isPassword = this.data.verifyType === 'password'
    if (isPassword && !this.data.password.trim()) {
      wx.showToast({ title: '请输入登录密码', icon: 'none' })
      return
    }
    if (!isPassword && !this.data.emailCode.trim()) {
      wx.showToast({ title: '请输入邮箱验证码', icon: 'none' })
      return
    }
    // 二次确认：注销不可自助撤销，提交前再确认一次
    wx.showModal({
      title: '确认注销账号？',
      content: `账号 ${this.data.maskedAccount} 将被标记为「已注销」，之后的登录都会失败，数据仍会保留。`,
      confirmText: '确认注销',
      confirmColor: '#ef4444',
      success: (res) => {
        if (res.confirm) void this.doClose()
      },
    })
  },

  async doClose() {
    this.setData({ submitting: true })
    try {
      await authApi.closeAccount(
        this.data.verifyType === 'password'
          ? { verifyType: 'password', password: this.data.password }
          : { verifyType: 'email_code', emailCode: this.data.emailCode.trim() },
      )
      // 服务端已撤销全部 token，这里只清本地态，不再请求 /auth/logout
      forgetSession()
      wx.reLaunch({ url: '/pages/login/index?closed=1' })
    } catch (error) {
      logMobileError('mobile-close-account', 'close', error)
      wx.showToast({
        title: (error as Error).message || '注销失败，请稍后重试',
        icon: 'none',
      })
      this.setData({ submitting: false })
    }
  },
})
