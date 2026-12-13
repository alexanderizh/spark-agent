/**
 * 小程序隐私授权（《用户隐私保护指引》）统一入口。
 *
 * 背景：只要代码里调用了隐私接口（chooseMedia / chooseMessageFile /
 * saveImageToPhotosAlbum / setClipboardData…），微信后台「设置 → 服务内容声明 →
 * 用户隐私保护指引」就必须先声明对应条目并审核生效，否则：
 *   1. 调用这些接口会直接 fail（用户侧表现为「点照片没反应」）；
 *   2. 代码审核以「请通过接口完善【用户隐私保护指引】后再重新提审」打回。
 *
 * 设计取舍：**不自建隐私弹窗**。只要不注册 wx.onNeedPrivacyAuthorization，
 * 微信会在首次调用隐私接口时弹出官方隐私弹窗，样式与合规文案由官方兜底，
 * 比自绘弹窗更稳（自绘漏掉「拒绝后不再询问」状态机是常见打回原因）。
 * 这里只负责「确保已同意」，用户拒绝后再弹一次引导。
 */

/** 隐私接口在当前基础库是否可用（低于 2.32.3 无此 API，此时放行） */
export function isPrivacySupported(): boolean {
  // 运行时能力探测：类型声明里该 API 一定存在，但低版本基础库实际没有
  const api = wx as unknown as { requirePrivacyAuthorize?: unknown }
  return typeof api.requirePrivacyAuthorize === 'function'
}

/** 打开《用户隐私保护指引》（后台配置生效后才有内容） */
export function openPrivacyContract(): void {
  if (typeof wx.openPrivacyContract !== 'function') {
    wx.showToast({ title: '当前微信版本过低，请升级后查看', icon: 'none' })
    return
  }
  wx.openPrivacyContract({
    fail: () => {
      wx.showToast({ title: '隐私保护指引暂不可用，请稍后重试', icon: 'none' })
    },
  })
}

/** 用户拒绝隐私授权后的引导：直接拉起指引，避免二次点击 */
function promptPrivacyContract(): void {
  wx.showModal({
    title: '需先同意隐私保护指引',
    content: '选择照片、上传文件等操作需要你先阅读并同意《用户隐私保护指引》。',
    confirmText: '查看指引',
    cancelText: '取消',
    success: (res) => {
      if (res.confirm) openPrivacyContract()
    },
  })
}

/**
 * 确保用户已同意《用户隐私保护指引》。
 * 返回 true 表示可继续调用隐私接口；false 表示用户拒绝（调用方应静默返回）。
 */
export function ensurePrivacyAuthorized(): Promise<boolean> {
  if (!isPrivacySupported()) return Promise.resolve(true)
  return new Promise<boolean>((resolve) => {
    wx.requirePrivacyAuthorize({
      success: () => resolve(true),
      fail: () => {
        promptPrivacyContract()
        resolve(false)
      },
    })
  })
}
