/**
 * 用户服务协议 / 隐私政策（本地静态页，不发任何网络请求）。
 *
 * 为什么放在小程序内而不是 web-view：web-view 需要后台额外配置「业务域名」并把
 * 校验文件放到域名根目录，漏配就是白屏；审核员点开白屏会被判「页面无法访问」。
 * 这里把与 edu-web `/terms`、`/privacy` 一致的条款内置，零依赖、离线可读。
 *
 * 入口：登录/注册页底部两个书名号（?tab=terms|privacy）、我的 → 关于。
 */

import { syncPageTheme } from '../../utils/theme'

type LegalTab = 'terms' | 'privacy'

interface LegalSection {
  title: string
  paragraphs: string[]
  items?: string[]
}

const UPDATED_AT = '最后更新：2026年5月23日'

const TERMS_SECTIONS: LegalSection[] = [
  {
    title: '一、服务说明',
    paragraphs: [
      'Spark Work 打通在线内容创作与桌面端本地工作流，Web 端、桌面端与小程序共享同一套 Spark 账号体系。其中 Web 端面向在线创作，桌面端面向本地协作，小程序是桌面端的移动伴侣（查看并接管你电脑上正在运行的会话）。',
    ],
  },
  {
    title: '二、账户注册与安全',
    paragraphs: [
      '1. 注册账户时，你须提供真实、准确、完整的注册信息，并对账户的安全性负责。',
      '2. 你的账户不得转让给他人使用；若发现账户被盗用，请立即联系我们。',
      '3. 未满 18 周岁的未成年人需在监护人知情并同意的情况下方可使用本平台。',
    ],
  },
  {
    title: '三、用户行为规范',
    paragraphs: ['你在使用本平台时，不得从事以下行为：'],
    items: [
      '生成违反中华人民共和国法律法规的内容；',
      '生成侵犯他人知识产权、隐私权的内容；',
      '生成危害国家安全、社会公共利益或他人合法权益的内容；',
      '利用本平台传播谣言、虚假信息；',
      '以任何方式干扰本平台正常运营；',
      '使用自动化工具批量生成内容进行商业牟利（需另行申请企业授权）。',
    ],
  },
  {
    title: '四、内容归属与授权',
    paragraphs: [
      '1. 你上传的原始素材，版权归你所有。',
      '2. 本平台生成的内容，在你遵守本协议的前提下，你可将其用于个人或商业用途。',
      '3. 你同意本平台可将匿名化的内容数据用于模型改进和服务优化。',
    ],
  },
  {
    title: '五、免责声明',
    paragraphs: [
      '1. 本平台通过调用第三方大语言模型 API 提供服务，生成内容可能存在不准确、不完整或过时的情况，仅供参考，不构成专业建议。',
      '2. 本平台对生成内容的准确性、完整性不提供保证，你应自行核实并承担使用后果。',
      '3. 因不可抗力、第三方服务故障、网络中断等原因导致服务中断，本平台不承担责任。',
    ],
  },
  {
    title: '六、服务变更与终止',
    paragraphs: [
      '本平台保留随时修改、暂停或终止服务的权利，并尽合理努力提前告知用户。',
      '你可以随时在「我的 → 账号与安全 → 注销账号」主动注销账户。注销后账号状态标记为「已注销」且不可再登录，历史数据按合规要求保留，不提供自助恢复；如需恢复请发邮件至 support@yiqibyte.com，核实身份后处理。',
    ],
  },
  {
    title: '七、隐私保护',
    paragraphs: [
      '我们高度重视用户隐私。请查看「隐私政策」标签页，了解我们如何收集、使用和保护你的信息。',
    ],
  },
  {
    title: '八、争议解决',
    paragraphs: [
      '本协议适用中华人民共和国法律。如发生争议，双方应协商解决；协商不成的，提交本平台注册地有管辖权的人民法院诉讼解决。',
    ],
  },
  {
    title: '九、协议更新',
    paragraphs: [
      '本平台有权在必要时修改本协议，修改后将通过平台通知或邮件的方式告知用户，继续使用即视为同意修改后的协议。',
    ],
  },
  {
    title: '十、联系我们',
    paragraphs: [
      '如对本协议、产品或服务有任何疑问、建议或投诉，请发邮件至 support@yiqibyte.com，我们会在收到后尽快回复。',
    ],
  },
]

const PRIVACY_SECTIONS: LegalSection[] = [
  {
    title: '一、我们收集的信息',
    paragraphs: [
      '1. 账户信息：注册时你提供的邮箱地址、用户名、密码（加密存储）。',
      '2. 使用数据：你输入的内容、生成的任务记录、操作日志等，用于提供服务和改进产品。',
      '3. 设备与日志信息：访问时的 IP 地址、系统与客户端版本、访问时间等，用于安全防护和问题排查。',
      '4. 你主动选择的照片或文件：仅在你点击「照片」「文件」或更换头像时，读取你在系统选择器中选中的那一部分内容，用于上传为你自己的会话附件或头像；本小程序不会批量读取你的相册或文件列表，也不会在后台读取。',
      '5. 相册写入（仅写入）权限：仅在你点击「保存到相册」时，把图片写入系统相册；不会读取相册内容。',
    ],
  },
  {
    title: '二、信息的使用方式',
    paragraphs: ['我们会将上述信息用于以下目的：'],
    items: [
      '提供、维护和改进本平台服务；',
      '向你发送服务通知、验证码邮件；',
      '进行安全检测和欺诈预防；',
      '分析匿名化使用数据以优化产品体验；',
      '遵守法律法规要求。',
    ],
  },
  {
    title: '三、信息共享',
    paragraphs: ['我们不会出售你的个人信息。以下情况除外：'],
    items: [
      '第三方大模型服务商：你提交的内容将发送至第三方大模型 API 进行处理，这些服务商有其独立的隐私政策；',
      '法律要求：应政府机关依法要求提供相关信息。',
    ],
  },
  {
    title: '四、数据存储与安全',
    paragraphs: [
      '你的数据存储于中华人民共和国境内的服务器。我们采用 HTTPS 传输加密、密码哈希存储、访问权限控制等安全措施保护你的数据。',
    ],
  },
  {
    title: '五、你的权利',
    paragraphs: ['你有权：'],
    items: [
      '访问和查看你的个人信息（「我的」页可直接查看）；',
      '更正不准确的个人信息（「我的」页可修改昵称与头像）；',
      '注销你的账户：在「我的 → 账号与安全 → 注销账号」自助完成；注销后该账号不可再登录，历史数据按合规要求保留，如需恢复请发邮件至 support@yiqibyte.com；',
      '导出你生成的内容。',
    ],
  },
  {
    title: '六、本地存储',
    paragraphs: [
      '本小程序使用系统本地缓存保存登录状态、主题偏好与最近浏览记录，不用于跨设备追踪。退出登录会清理本机登录凭据。',
    ],
  },
  {
    title: '七、未成年人保护',
    paragraphs: [
      '本平台不面向 14 周岁以下未成年人。如发现未成年人在未经监护人同意的情况下注册，我们将尽快删除相关信息。',
    ],
  },
  {
    title: '八、政策更新',
    paragraphs: ['本政策如有重大修改，我们将通过平台通知或邮件提前告知。'],
  },
  {
    title: '九、联系我们',
    paragraphs: [
      '如对本政策或个人信息处理有任何疑问、建议或投诉，请发邮件至 support@yiqibyte.com，我们会在收到后尽快回复。',
    ],
  },
]

Page({
  data: {
    themeClass: 'theme-light',
    tab: 'terms' as LegalTab,
    heading: '用户服务协议',
    updatedAt: UPDATED_AT,
    sections: TERMS_SECTIONS,
  },

  onLoad(query: Record<string, string | undefined>) {
    syncPageTheme(this)
    this.applyTab(query?.tab === 'privacy' ? 'privacy' : 'terms')
  },

  onSwitchTab(e: WechatMiniprogram.TouchEvent) {
    const tab = e.currentTarget.dataset.tab
    if (tab !== 'terms' && tab !== 'privacy') return
    this.applyTab(tab)
  },

  applyTab(tab: LegalTab) {
    const isPrivacy = tab === 'privacy'
    this.setData({
      tab,
      heading: isPrivacy ? '隐私政策' : '用户服务协议',
      sections: isPrivacy ? PRIVACY_SECTIONS : TERMS_SECTIONS,
    })
    wx.setNavigationBarTitle({ title: isPrivacy ? '隐私政策' : '用户服务协议' })
  },
})
