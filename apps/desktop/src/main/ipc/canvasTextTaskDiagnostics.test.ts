import { describe, expect, it } from 'vitest'
import { resolveProviderContextWindow } from '@spark/shared'
import {
  buildCanvasTextRawResponse,
  CANVAS_TEXT_CONTEXT_SAFETY_TOKENS,
  CANVAS_TEXT_OUTPUT_TIERS,
  CanvasTextContextBudgetError,
  resolveCanvasTextMaxTokens,
  resolveCanvasTextTokenBudget,
} from './canvasTextTaskDiagnostics.js'

describe('canvasTextTaskDiagnostics', () => {
  it('uses the long-output tier for storyboard generation', () => {
    expect(
      resolveCanvasTextTokenBudget({
        operation: 'text_generate',
        providerContextWindow: 1_000_000,
        taskPipelineRole: 'shot',
        prompt: '短场次剧本',
      }),
    ).toMatchObject({
      maxTokens: CANVAS_TEXT_OUTPUT_TIERS.long,
      desiredMaxTokens: CANVAS_TEXT_OUTPUT_TIERS.long,
      source: 'task_default',
      providerContextWindow: 1_000_000,
      contextWindow: 1_000_000,
      contextSafetyTokens: CANVAS_TEXT_CONTEXT_SAFETY_TOKENS,
    })
  })

  it('uses the long-output tier for screenplay rewriting', () => {
    expect(
      resolveCanvasTextTokenBudget({
        operation: 'text_rewrite',
        taskPipelineRole: 'screenplay',
        prompt: '把章节改写成剧本',
      }),
    ).toMatchObject({
      maxTokens: CANVAS_TEXT_OUTPUT_TIERS.long,
      source: 'task_default',
    })
  })

  it('uses 32K for ordinary canvas text generation', () => {
    const budget = resolveCanvasTextTokenBudget({
      operation: 'text_generate',
      prompt: '短文本',
    })

    expect(budget.source).toBe('task_default')
    // 未显式指定时窗口取 Provider 默认回落值（2026-09 由 200K 提升到 256K），
    // 断言跟随同一事实源，避免默认值调整后这里再次过期。
    expect(budget.contextWindow).toBe(resolveProviderContextWindow())
    expect(budget.maxTokens).toBe(CANVAS_TEXT_OUTPUT_TIERS.standard)
  })

  it('uses 16K for prompt optimization', () => {
    expect(
      resolveCanvasTextMaxTokens({
        operation: 'prompt_optimize',
        prompt: '优化这段提示词',
      }),
    ).toBe(CANVAS_TEXT_OUTPUT_TIERS.minimum)
  })

  it('raises explicit maxTokens overrides below the 16K minimum tier', () => {
    expect(
      resolveCanvasTextMaxTokens({
        requestedMaxTokens: 2048,
        taskPipelineRole: 'shot',
        prompt: '任意',
      }),
    ).toBe(CANVAS_TEXT_OUTPUT_TIERS.minimum)
  })

  it('clamps an explicit request to the 128K explicit maximum', () => {
    expect(
      resolveCanvasTextMaxTokens({
        requestedMaxTokens: 200_000,
        prompt: '普通文本生成',
      }),
    ).toBe(CANVAS_TEXT_OUTPUT_TIERS.explicitMaximum)
  })

  it('clamps an explicit request to the provider output cap', () => {
    expect(
      resolveCanvasTextTokenBudget({
        requestedMaxTokens: 131_072,
        providerContextWindow: 200_000,
        providerMaxTokens: 128_000,
        prompt: '长文改写',
      }),
    ).toMatchObject({
      source: 'provider_profile',
      maxTokens: 128_000,
      providerMaxTokens: 128_000,
      contextWindow: 200_000,
    })
  })

  it('applies learned and low provider caps below the normal 16K floor', () => {
    expect(
      resolveCanvasTextTokenBudget({
        operation: 'text_generate',
        learnedMaxTokens: 8_192,
        providerMaxTokens: 128_000,
        prompt: '普通文本',
      }),
    ).toMatchObject({
      maxTokens: 8_192,
      source: 'learned_model_cap',
    })

    expect(
      resolveCanvasTextTokenBudget({
        operation: 'text_generate',
        providerMaxTokens: 4_096,
        prompt: '旧模型',
      }),
    ).toMatchObject({
      maxTokens: 4_096,
      source: 'provider_profile',
    })
  })

  it('exempts long-output roles from the shared learned cap', () => {
    // learned cap 是跨任务共享、只减不增的保守值；剧本/分镜这类长输出任务若被
    // 小任务降级学到的上限压死，大 JSON 必然截断。真实上限交给 provider 4xx
    // 触发的自适应降档重试兜底。
    expect(
      resolveCanvasTextTokenBudget({
        operation: 'text_generate',
        taskPipelineRole: 'shot',
        learnedMaxTokens: 8_192,
        providerMaxTokens: 128_000,
        prompt: '分镜',
      }),
    ).toMatchObject({
      maxTokens: CANVAS_TEXT_OUTPUT_TIERS.long,
      source: 'task_default',
    })

    expect(
      resolveCanvasTextTokenBudget({
        operation: 'text_generate',
        taskPipelineRole: 'screenplay',
        learnedMaxTokens: 8_192,
        providerMaxTokens: 128_000,
        prompt: '剧本',
      }),
    ).toMatchObject({
      maxTokens: CANVAS_TEXT_OUTPUT_TIERS.long,
      source: 'task_default',
    })
  })

  it('keeps a model-specific 1M context while applying the provider output cap', () => {
    expect(
      resolveCanvasTextTokenBudget({
        modelId: 'deepseek-v4-pro',
        requestedMaxTokens: 131_072,
        providerMaxTokens: 128_000,
        prompt: '长篇剧本',
      }),
    ).toMatchObject({
      source: 'provider_profile',
      maxTokens: 128_000,
      providerMaxTokens: 128_000,
      providerContextWindow: 1_000_000,
      contextWindow: 1_000_000,
    })
  })

  it('uses a fixed 16K safety buffer when the prompt consumes most of the context', () => {
    expect(
      resolveCanvasTextTokenBudget({
        operation: 'text_generate',
        providerContextWindow: 100_000,
        prompt: '文'.repeat(74_999),
      }),
    ).toMatchObject({
      maxTokens: 23_616,
      source: 'context_remaining',
      promptTokensEstimate: 60_000,
      remainingContextTokens: 23_616,
      contextSafetyTokens: CANVAS_TEXT_CONTEXT_SAFETY_TOKENS,
    })
  })

  it('counts hidden system instructions in the context budget', () => {
    const withoutSystem = resolveCanvasTextTokenBudget({
      operation: 'text_generate',
      providerContextWindow: 100_000,
      prompt: '短剧本',
    })
    const withSystem = resolveCanvasTextTokenBudget({
      operation: 'text_generate',
      providerContextWindow: 100_000,
      prompt: '短剧本',
      systemPrompt: '电影级分镜约束'.repeat(5_000),
    })

    expect(withSystem.promptTokensEstimate ?? 0).toBeGreaterThan(
      withoutSystem.promptTokensEstimate ?? 0,
    )
    expect(withSystem.remainingContextTokens ?? 0).toBeLessThan(
      withoutSystem.remainingContextTokens ?? 0,
    )
  })

  it('fails locally when the prompt leaves no safe output context', () => {
    expect(() =>
      resolveCanvasTextTokenBudget({
        operation: 'text_generate',
        providerContextWindow: 20_000,
        prompt: '超长文本'.repeat(5_000),
      }),
    ).toThrow(CanvasTextContextBudgetError)
  })

  it('stores output diagnostics without duplicating system prompt or compiled prompt', () => {
    const raw = buildCanvasTextRawResponse({
      providerProfileId: 'provider-1',
      provider: 'openai-compatible',
      providerName: 'DeepSeek',
      model: 'deepseek-v4-flash',
      apiKind: 'chat',
      agentId: 'agent-1',
      agentName: '分镜师',
      skillIds: ['storyboard'],
      relationManifest: [],
      taskPipelineRole: 'shot',
      outputText: '{"shots":[{"index":1},{"index":2}',
      desiredMaxTokens: CANVAS_TEXT_OUTPUT_TIERS.long,
      effectiveMaxTokens: CANVAS_TEXT_OUTPUT_TIERS.long,
      maxTokensSource: 'task_default',
      contextWindow: 1_000_000,
      remainingContextTokens: 983_000,
      contextSafetyTokens: CANVAS_TEXT_CONTEXT_SAFETY_TOKENS,
      learnedOutputCap: 32_768,
      outputLimitRetryCount: 1,
      outputLimitAttempts: [65_536, 32_768],
      outputLimitEvidence: 'max_tokens is above the maximum',
      requestTimeoutMs: 600_000,
      providerFinishReason: 'length',
      reasoningContentChars: 24_000,
    })

    expect(raw).not.toHaveProperty('prompt')
    expect(raw).not.toHaveProperty('systemPrompt')
    expect(raw).toMatchObject({
      providerProfileId: 'provider-1',
      model: 'deepseek-v4-flash',
      desiredMaxTokens: CANVAS_TEXT_OUTPUT_TIERS.long,
      maxTokens: CANVAS_TEXT_OUTPUT_TIERS.long,
      maxTokensSource: 'task_default',
      contextWindow: 1_000_000,
      remainingContextTokens: 983_000,
      contextSafetyTokens: CANVAS_TEXT_CONTEXT_SAFETY_TOKENS,
      learnedOutputCap: 32_768,
      outputLimitRetryCount: 1,
      outputLimitAttempts: [65_536, 32_768],
      outputLimitEvidence: 'max_tokens is above the maximum',
      requestTimeoutMs: 600_000,
      providerFinishReason: 'length',
      reasoningContentChars: 24_000,
      truncation: {
        suspected: true,
        reason: 'provider_finish_reason_length',
      },
    })
  })

  it('marks Anthropic max_tokens responses as suspected storyboard truncation', () => {
    const raw = buildCanvasTextRawResponse({
      providerProfileId: 'provider-1',
      provider: 'anthropic',
      providerName: '火山方舟 Coding Plan',
      model: 'glm-5.2',
      apiKind: 'chat',
      relationManifest: [],
      taskPipelineRole: 'shot',
      outputText: '{"shots":[{"index":11}',
      providerFinishReason: 'max_tokens',
    })

    expect(raw).toMatchObject({
      providerFinishReason: 'max_tokens',
      truncation: {
        suspected: true,
        reason: 'provider_finish_reason_max_tokens',
      },
    })
  })
})
