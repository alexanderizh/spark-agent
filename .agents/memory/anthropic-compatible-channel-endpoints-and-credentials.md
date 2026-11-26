# Anthropic 兼容渠道：端点写法与凭据投放经验

> 记录日期: 2026-09-20（2026-11-27 补第八节：OpenAI 兼容端点）
> 适用范围: Claude 适配器（claude-sdk-executor）、spark 引擎 / spark CLI anthropic 路由、渠道连接探测、模型列表、会话标题/分支名/画布文本生成、桌面端 CLI 桥与子应用网关；第八节覆盖 Codex 执行器与全部 OpenAI 兼容直连调用点

## 一、端点有三种合法写法，用之前必须归一化

渠道 `apiEndpoint` 允许三种写法，历史上各调用点各写一套判断，导致同一份渠道配置在
不同功能里表现不一致：

| 写法                                 | 示例                                            |
| ------------------------------------ | ----------------------------------------------- |
| 根地址（推荐，Claude Code 文档写法） | `https://api.stepfun.com/step_plan`             |
| 版本地址                             | `https://openrouter.ai/api/v1`                  |
| 完整 messages 地址                   | `https://api.stepfun.com/step_plan/v1/messages` |

规则（`@spark/shared/anthropic-endpoint.ts`）：

- **`ANTHROPIC_BASE_URL`（claude CLI / Agent SDK）必须传裸根地址**：SDK 会自行追加
  `/v1/messages`。把完整 messages 地址原样塞进去会请求
  `…/v1/messages/v1/messages` → 404 空体，而 CLI 的错误信息会误导为
  「There's an issue with the selected model (xxx). It may not exist or you may not have access
  to it.」——表现为「claude 适配器不可用」，但根因是端点没归一化。
  用 `resolveAnthropicBaseUrl()`。
- **直连 HTTP 调用**需要「恰好一个 `/v1/messages`」→ `resolveAnthropicMessagesUrl()`。
  多数老调用点已有 `if (base.endsWith('/v1/messages')) return base` 去重逻辑，
  新代码不要再手写这段判断。
- 模型列表候选 URL 也要先摘掉 `…/v1/messages`，否则会派生
  `…/v1/messages/v1/models` 这类必然 404 的候选。

## 二、凭据投放：第三方渠道双投放，官方渠道单投放

- `ANTHROPIC_API_KEY` → HTTP `x-api-key`；`ANTHROPIC_AUTH_TOKEN` → `Authorization: Bearer`。
- 国产端点官方文档（阶跃 `step_plan`、GLM、Kimi、MiniMax）多写 `ANTHROPIC_AUTH_TOKEN`，
  中转站多写 `ANTHROPIC_API_KEY`，只投一种会出现「key 正确但 401」。
- 规则（`@spark/shared/anthropic-auth.ts`）：
  - 非 `*.anthropic.com` 端点：两个环境变量/两个请求头同时投放，渠道按自己支持的那个取用。
  - 官方端点：单投放，`sk-ant-oat*`（OAuth token）走 Bearer，其余走 `x-api-key`。
- 依据：claude CLI 在同时设置两个环境变量时，客户端也是同时发送 `X-Api-Key` 与
  `Authorization: Bearer`（内置 SDK `authHeaders()` 合并两组头）；CLI 自身还会在
  TUI 提示「Both … set · auth may not work as expected」，官方把双凭据视为「可能不符合
  预期但可用」。
- 注入前先清掉 customEnv/宿主继承里残留的同名认证键，避免残留 token 与新凭据并存
  （历史上 401 的常见来源）。
- `useLocalConfig`（本地 CLI provider）路径不注入任何认证键，保持宿主配置。

## 三、实测方法与陷阱

- 用真实凭据对自己的端点做最小 `max_tokens: 1` 的 `/v1/messages` POST，可以区分
  401（鉴权）、404（路径/模型）、429（限流）。注意 429 经常是账号级并发限制
  （阶跃会返回 `scene-global concurrency reached`），不代表渠道配错。
- 复现 claude 适配器问题时，直接用内置 CLI 复现最快：

  ```bash
  CLI=node_modules/@anthropic-ai/claude-agent-sdk-darwin-arm64/claude
  env -i PATH="$PATH" HOME="$HOME" \
    ANTHROPIC_BASE_URL='<裸根地址>' ANTHROPIC_API_KEY='<key>' ANTHROPIC_MODEL='<model>' \
    "$CLI" --print --setting-sources project "reply with exactly: ok"
  ```

  `--setting-sources project` 与 `claude-sdk-executor` 的 `settingSources: ['project']` 对齐；
  不加这个参数时 CLI 会读宿主 `~/.claude/settings.json` 的 env 块，把 `ANTHROPIC_BASE_URL`
  等覆盖掉，导致测试结果与 app 内行为不一致。

- 应用日志位于 `~/Library/Logs/@spark/desktop/main.log`；`provider.service` 的
  `testConnection` / `fetchModels` 日志是判断「渠道本身可用、还是 app 侧拼错了路径」的
  第一手证据（内置 testConnection 会去重 `/v1/messages`，因此它成功并不能证明适配器路径正确）。

## 四、CLI 侧（spark CLI / spark 引擎）同样的两个问题与处置

CLI 与桌面端走的是**不同**的两条 anthropic 调用链，但缺陷形态相同，修的时候要一起看：

| 链路                                                                | 上游调用                      | 凭据来源                                              | 端点归一化位置                                         |
| ------------------------------------------------------------------- | ----------------------------- | ----------------------------------------------------- | ------------------------------------------------------ |
| `spark` CLI（`spark-engine/src/llm/anthropic/messages.ts`）         | 自己发 HTTP                   | `api_key_env` 指向的环境变量                          | `messagesEndpoint()`                                   |
| 桌面端 spark 引擎（`packages/agent-runtime/src/sdk/spark-engine/`） | 同上，代码就是 `@spark/agent` | 渠道 Key（keystore）经 `registerHttp` 传入            | 同上                                                   |
| Claude 适配器（claude-sdk-executor → claude CLI）                   | SDK 子进程                    | `ANTHROPIC_API_KEY` / `ANTHROPIC_AUTH_TOKEN` 环境变量 | `buildIsolatedRuntimeEnv()` 写 `ANTHROPIC_BASE_URL` 前 |
| 桌面 Spark CLI 桥（`SparkCliBridgeService`）                        | 桥代 CLI 转发                 | 桥侧解析渠道 Key                                      | `upstreamUrl()`                                        |
| 本地 Claude CLI provider（`useLocalConfig`）                        | 宿主 `claude` CLI 自己发      | 宿主环境 / `~/.claude/settings.json`                  | **不注入**，保持宿主原样                               |

- **桌面 spark 引擎的代码就是 `spark-engine/dist`**（`apps/desktop/electron.vite.config.ts`
  把 `@spark/agent` 打进 main bundle，入口指向 `spark-engine/dist`）。
  改完 spark-engine 源码后**必须 `cd spark-engine && npm run build`**，否则 CLI 与桌面
  spark 引擎仍跑旧逻辑——这是「源码已修但现象还在」的最常见原因，排查时先比
  `dist/*.js` 与源码的 mtime，再 grep 产物里是否已有新分支。
- CLI 的凭据变量名历史上是「配什么用什么」：`api_key_env` 缺省为 `ANTHROPIC_API_KEY`，
  取不到就 fail closed，于是「按厂商文档只 export 了 `ANTHROPIC_AUTH_TOKEN`」会直接报
  `requires credential environment variable ANTHROPIC_API_KEY`。现在：
  - `api_key_env` 等于该协议默认名（anthropic-messages → `ANTHROPIC_API_KEY`）时，
    回退接受 `ANTHROPIC_AUTH_TOKEN`；
  - 显式写了别的变量名（如 `STEPFUN_TOKEN`）时**不回退**，保持字面语义；
  - 两个都没有时错误信息同时列出两个名字，用户不必猜。
- CLI 侧请求头已改为与桌面端同一套规则（`spark-engine/src/llm/anthropic/auth-headers.ts`，
  与 `@spark/shared/anthropic-auth` 等价实现——spark-engine 独立发布，不引 workspace 依赖）。
- 桥（`SparkCliBridgeService`）的 anthropic 上游地址改为复用
  `resolveAnthropicMessagesUrl()`：裸 `/messages` 也要收敛，否则会拼出
  `…/messages/v1/messages`。CLI 侧的令牌不会透传到上游——桥用 `headers.set()` 覆盖成渠道凭据。
- 排查 CLI 侧问题时的低成本自检：`spark models` 看路由、`spark doctor` 看桥连接状态；
  单元测试里可以用本地 `node:http` 起一个假上游，断言**实际请求路径**恰好是
  `<base>/v1/messages` 且同时带 `x-api-key` 与 `Authorization`（见
  `spark-engine/test/unit/model-config.test.ts`）。

## 五、Codex 引擎 × Anthropic 协议渠道：注定 403 的组合（2026-09-30 修复）

- 现象：语音会话报 `403 Unsupported zti authentication method ... url: …/api/coding/responses`
  ——URL 以 `/responses` 结尾即 OpenAI Responses API 风格，说明 Codex 引擎在打 Anthropic 协议渠道。
- 根因链：主进程惰性建会话入口（语音 `createVoiceAssistantSession`、远程连接）各自独立解析
  「渠道（默认渠道优先）」与「引擎（绑定 agent → 运行时默认）」，**不经过渲染端
  `isProviderCompatibleWithAdapter` 的引擎↔协议约束**；运行时默认引擎为 codex 时即产出
  codex+anthropic 会话。执行侧 `session.service` codex 分支对 anthropic 渠道**跳过**
  `codexCliProvider`（知道不可行）却仍把 `apiEndpoint` 写成 `openai_base_url`，Codex
  app-server 落到内置 OpenAI provider（wire_api=responses）→ 请求 `<端点>/responses`。
- 修复（2026-09-30）分三层：
  1. 主进程新增 `apps/desktop/src/main/services/session-adapter-compat.ts`
     （`resolveCompatibleSessionAdapter`，语义与渲染端 provider-adapter.ts 一致），
     语音/远程建会话按渠道协议校准引擎（anthropic → claude-sdk）；
     `resolveVoiceAssistantAgentInfo` 展示口径同步。
  2. `session-pure-utils.ts` 新增 `assertCodexEngineProviderCompatible`：Host 主循环与
     member 派发在引擎定值后硬校验，throw 会经 `handleQueuedTurnStartFailure` 转成
     带修复指引的 agent_error（替代误导性 403）。
  3. 判定要点：本地 CLI 行 provider_type 不是 anthropic、CLI 覆写有
     `isCliSparkOverrideCompatible` 拦截、auto-router 在引擎复算前已换执行器渠道，
     因此 turn 起点的 codex+anthropic 必为脏组合，可放心硬拦。
- 排查入口：语音 turn 报错先查 `agent_events`（turn_prompt_snapshot 的
  `adapterKind`/`permissionMode` 即创建时定格的引擎）；`app_settings` 的
  `runtime-permissions.defaults` 有 updated_at，可核对「当时」的默认引擎。

## 六、阶跃星辰预设端点（易错点）

- 无 Key 探测**无法**区分路径对错：`https://api.stepfun.com/v1/messages` 与
  `https://api.stepfun.com/step_plan/v1/messages` 都只回 401 `invalid_api_key`，
  而裸根 `https://api.stepfun.com/step_plan` 回 404（根上只有文档站）。
- 编码套餐（Claude Code 计划）的 Key 实测在 `…/step_plan/v1/messages` 返回 200；
  `https://api.stepfun.com` 裸根形式**未经实测**，因此渠道预设取
  `apiEndpoint = "https://api.stepfun.com/step_plan"`（`packages/protocol/src/provider-presets.ts`）。
  若以后确认通用 API 的 Key 也能在裸根 `/v1/messages` 工作，再按实测结果调整预设。
- 同类预设都要遵守「给根地址、由调用点补 `/v1/messages`」的约定，不要直接写完整
  messages 地址（虽然现在也能跑，但会让每次 review 都要重新确认一遍）。

## 七、远程会话「设置不同步」类故障（2026-10-01 修复）

- 现象（dev 库远程 Telegram 会话 `7d8fd9e8`）：连发三 "hi" 三连败——
  ①`Provider profile not found`（渠道被删后会话悬空）②两连
  `Cannot read properties of undefined (reading 'trim')`（turn 起点同步崩溃，堆栈
  未落日志暂无法定位——已在 `handleQueuedTurnStartFailure` 补 stack 记录，复现即可定位）。
- 根因是**主进程远程链路与渲染端约束系统性脱节**（同类缺口共四处，均已收敛）：
  1. `deleteProvider` 不处理引用方 → provider:delete 现做级联：会话重绑默认对话渠道
     （`provider-delete-cascade.ts` 纯函数 + `SessionRepository.listByProviderProfileId`），
     引擎不匹配连带校准；远程默认值由 `RemoteConnectionService.clearDeletedProviderReferences` 清理。
  2. 远程 `/use-channel` 可把会话切到任意渠道（含多媒体/向量/协议不匹配）→ 现按
     `isConversationalProviderCandidate` 过滤 + 引擎校准（`isSameEngineKind` 防归一化误伤权限）。
  3. 远程 `/use-agent` 换引擎不校验会话渠道协议 → 同规则校准。
  4. 语音/远程建会话可在多媒体渠道上解析 → 同口径过滤。
- turn 起点守卫升级为双向：`assertEngineProviderCompatible`（原
  `assertCodexEngineProviderCompatible`），claude×OpenAI 系同样快速失败；
  CLI 覆写因 `isCliSparkOverrideCompatible` 预校验、auto-router 因执行器按引擎过滤，
  均不会误伤（守卫点在 provider 定值后、CLI 覆写换 provider 后）。
- 排查经验：远程报错先查 `agent_events`（user_message 带「本轮远程渠道」横幅）+
  `sessions` 行的 provider/adapter/effort 快照；`turn_requests.error_message` 也有留痕。
- 遗留：`.trim()` 崩溃精确行待复现（stack 日志已就位）；桌面端会话 UI 若正打开，
  级联重绑后列表展示可能滞后到下次刷新（DB 为事实源，未推事件，影响可忽略）。

## 八、OpenAI 兼容端点：同一类病、同一个药方（2026-11-27 修复）

### 现象与根因

- 现象：自部署 Ollama 渠道 `apiEndpoint` 填裸根 `http://1.14.159.152:13004`，
  配置阶段「测试连接」「拉模型」「地址预览」全绿，主对话却报
  `agent_error: 404 page not found, url: http://1.14.159.152:13004/responses`；
  同渠道会话标题生成也 404。
- 根因：仓库里「归一化 OpenAI 端点（补 `/v1`）」这段逻辑有 **9 份私有拷贝**
  （provider.service、canvas-text-generator、tool-package-built-in-capabilities、
  provider-vision-executor、model.service、ProvidersView、SparkCliBridgeService、
  canvasTextTaskRequestCall、codex-openai-executor），各写一套；而 **Codex 三执行器**
  （app-server `openai_base_url`、sdk `CodexOptions.baseUrl`、源头
  `buildCodexCliModelProviderConfig`）和标题 / 分支名 / wiki 三个生成器**完全不做归一化**，
  原样下发 `base_url`，Codex 自行追加 `/responses` → 裸根拼成 `…/responses` → 404。
  「预览补、下发不补」的不一致让配置阶段看不出问题。
- 为什么只有这条渠道坏：对照 CodexCN（正常）逐字段只差 URL 末尾有没有 `/v1`——
  它是**碰巧**带了版本段，不是配置得更对；两条渠道走的是同一行代码。
- 漏接线原因：`ceebfce05` 为渠道加了「完整 URL」开关 `apiEndpointFullUrl` 并声称
  「执行链路全量接线」，但清单漏掉了两个 Codex 执行器；
  `SDKExecutorConfig.apiEndpointFullUrl` 的注释（「Codex chat 适配器摘能力尾缀后自洽」）
  早已写好，实际从未接线。

### 规则（`@spark/shared/openai-endpoint.ts`，与第一节 Anthropic 侧对称）

| 函数 | 给谁用 | 语义 |
| --- | --- | --- |
| `resolveOpenAiBaseUrl(endpoint, { fullUrl })` | 自行追加能力尾缀的客户端：Codex `base_url` / `openai_base_url`、openai SDK `baseURL` | 保证**不带**能力尾缀；裸根补 `/v1`；已带能力尾缀则摘掉；`fullUrl` 下仅摘标准尾缀、**不补版本段** |
| `resolveOpenAiEndpointUrl(capability, endpoint, { fullUrl })` | 直连 HTTP（fetch） | 保证**恰好一个**能力尾缀（`chat/completions` / `responses` / `embeddings`）；已带任一能力尾缀则换接且不补 `/v1`；`fullUrl` 下原样 |
| `normalizeOpenAiEndpoint` | 两者共用 | trim + 去尾斜杠；空值回落 `https://api.openai.com/v1` |

- **不变量**（未开 fullUrl）：`resolveOpenAiBaseUrl(x) + '/' + cap === resolveOpenAiEndpointUrl(cap, x)`，
  同一份渠道配置走 SDK 与直连收敛到同一地址——单测以输入矩阵 × 三能力全组合锁定。
- 版本段判定 `/^v\d+$/i`（含 `/v4`，智谱风格）；`/v3` 等非标版本段同样直接追加，不再补 `/v1`。
- 与 Anthropic 侧的关键差异：Anthropic SDK 追加的是**带版本**的 `/v1/messages`，
  所以 `resolveAnthropicBaseUrl` 要摘掉末尾版本段；Codex / openai SDK 追加的是
  **不带版本**的 `/responses`、`/chat/completions`，所以 `resolveOpenAiBaseUrl`
  **保留**版本段、只补不补裁。照抄 Anthropic 规则会把 `…/v1` 错摘成裸根。

### Codex 的 fullUrl 语义（逃生口）

- `fullUrl: false`（默认）：裸根补 `/v1`——本次修复的行为变化，只影响「末段无版本段」
  的端点，这类配置今天在对应链路上本就 404；已带 `/v1`、`/vN` 的既有配置逐字节不变。
- `fullUrl: true`：仅摘标准能力尾缀（`…/v3/responses` → `…/v3`，Codex 拼回自洽），
  裸根原样不补 `/v1`——极少数把 `/responses` 暴露在**根路径**的网关开这个开关即可。
- 透传链：渠道 `apiEndpointFullUrl` → `SDKExecutorConfig.apiEndpointFullUrl` →
  源头 `buildCodexCliModelProviderConfig({ apiEndpointFullUrl })`（主循环与团队成员
  `resolveCodexMemberExecutionProfile` 两处调用点都传）+ 两个直读 `config.apiEndpoint` 的叶子。

### 排查与复现要点

- 应用内 404 先看 URL **有没有 `/v1`**：`agent_events` 里 `agent_error` 的 `url:` 字段
  是 Codex 实际请求地址，与表单预览对比即可确认「预览补、下发不补」。
- 执行器级复现（不碰应用数据）：隔离 `CODEX_HOME` 用内置 Codex 对 base_url 直接
  `codex exec "reply with exactly: ok"`，不带 `/v1` 报错与应用内逐字一致，带上即通。
- `spark-engine` 自己的 `responsesEndpoint` 早已对裸根补 `/v1`，Spark 引擎路线没有此 bug；
  其版本段判断只认 `/v1`（不含 `v\d+`），与引擎 anthropic 侧一致，对齐属独立行为变更。
- 旁路超时（问候语 / 记忆抽取 12s、标题 / 测试连接 15s）对冷启动的自部署大模型
  （`gemma4:latest` 9.6GB 实测首字节 63s）必超时，与端点无关，Ollama 侧调大 `OLLAMA_KEEP_ALIVE`。
- 单测：`packages/shared/src/openai-endpoint.test.ts` 内联了收敛前 provider.service
  三个私有拷贝作为 oracle，断言逐字节一致（仅修正「`…/embeddings` 做 chat 拼出双重尾缀」
  一处必然 404 的边角）；`codex-endpoint-normalization.test.ts` 锁定源头 + 两叶子 + 两下游
  对同一输入收敛到同一 base。以后新增 OpenAI 直连调用点，**只准 import 共享规则**。
