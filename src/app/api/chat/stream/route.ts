import { streamText, stepCountIs, type LanguageModel, type LanguageModelUsage, type UIMessage } from 'ai'
import { after } from 'next/server'
import { requireProfile } from '@/lib/session'
import { resolveModelForChat, usageColumns, writeUsageLog } from '@/modules/llm/client'
import { LLMError, normalizeLLMError } from '@/modules/llm/errors'
import { newRunId, type LlmAttribution } from '@/modules/llm/attribution'
import { supportsCompaction } from '@/modules/llm/roles'
import { buildSystemPrompt } from '@/modules/chat/context'
import { createChatTools } from '@/modules/chat/tools'
import { toModelHistory } from '@/modules/chat/history'
import { PageContextSchema, type PageContext } from '@/modules/chat/schema'
import {
  HISTORY_WINDOW,
  MAX_TOOL_STEPS,
  SHORT_REPLY_NOTE,
  SHORT_REPLY_TOKENS,
  activeToolsFor,
  isShortReplyPage,
} from '@/modules/chat/limits'

export const maxDuration = 300

// These OpenAI models refuse a request for more than 4096 output tokens.
const SHORT_OUTPUT_MODELS = /^(?:gpt-3\.5|gpt-4(?:-(?:\d{4}|turbo|vision)|$)|gpt-4o-2024-05-13)/

// A document proposal carries the whole document in its tool input (#479).
function maxOutputTokensFor(contextType: PageContext['type'] | undefined, model: string): number {
  if (contextType === 'writing_desk' || contextType === 'cover_letter') {
    return SHORT_OUTPUT_MODELS.test(model) ? 4096 : 16000
  }
  return isShortReplyPage(contextType) ? SHORT_REPLY_TOKENS : 4096
}

/** The job and desk document a turn is about, from the page it was sent from. */
function attributionFor(context: PageContext | null): LlmAttribution {
  return {
    runId: newRunId(),
    jobApplicationId:
      context?.type === 'job_application' || context?.type === 'writing_desk' ? context.jobId : undefined,
    writingDeskDocumentId: context?.type === 'writing_desk' ? context.deskId : undefined,
  }
}

/** Running total over a turn's finished steps, for a turn that fails part way. */
function addUsage(total: LanguageModelUsage | undefined, step: LanguageModelUsage): LanguageModelUsage {
  if (!total) return step
  const add = (a: number | undefined, b: number | undefined) =>
    a === undefined && b === undefined ? undefined : (a ?? 0) + (b ?? 0)
  return {
    inputTokens: add(total.inputTokens, step.inputTokens),
    outputTokens: add(total.outputTokens, step.outputTokens),
    totalTokens: add(total.totalTokens, step.totalTokens),
    inputTokenDetails: {
      noCacheTokens: add(total.inputTokenDetails?.noCacheTokens, step.inputTokenDetails?.noCacheTokens),
      cacheReadTokens: add(total.inputTokenDetails?.cacheReadTokens, step.inputTokenDetails?.cacheReadTokens),
      cacheWriteTokens: add(total.inputTokenDetails?.cacheWriteTokens, step.inputTokenDetails?.cacheWriteTokens),
    },
    outputTokenDetails: {
      textTokens: add(total.outputTokenDetails?.textTokens, step.outputTokenDetails?.textTokens),
      reasoningTokens: add(total.outputTokenDetails?.reasoningTokens, step.outputTokenDetails?.reasoningTokens),
    },
  }
}

export async function POST(request: Request) {
  let profileId: string
  try {
    const { profile } = await requireProfile()
    profileId = profile.id
  } catch {
    return Response.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const body = await request.json()
  const messages = body.messages as UIMessage[]
  const pageContext = body.pageContext ?? null

  const ctxParsed = PageContextSchema.nullable().safeParse(pageContext)
  if (!ctxParsed.success) {
    return Response.json({ error: ctxParsed.error.flatten() }, { status: 400 })
  }

  let resolvedChat: { languageModel: LanguageModel; provider: string; model: string }
  try {
    resolvedChat = await resolveModelForChat(profileId)
  } catch (err) {
    const llmErr = err instanceof LLMError ? err : null
    if (llmErr?.kind === 'not_configured') {
      return Response.json({ error: 'not_configured' }, { status: 412 })
    }
    return Response.json(
      { error: llmErr?.message ?? (err instanceof Error ? err.message : 'LLM error') },
      { status: 503 },
    )
  }

  const contextType = ctxParsed.data?.type
  const basePrompt = await buildSystemPrompt(profileId, ctxParsed.data)
  const systemPrompt = isShortReplyPage(contextType) ? `${basePrompt}\n\n${SHORT_REPLY_NOTE}` : basePrompt

  // Cut the saved chat, not the model messages, so a tool call is never
  // separated from its result.
  const modelMessages = await toModelHistory(messages.slice(-HISTORY_WINDOW))

  const tools = createChatTools(profileId)
  const toolNames = Object.keys(tools) as (keyof typeof tools)[]

  // One usage row per turn, whether it succeeds or fails.
  const attribution = attributionFor(ctxParsed.data)
  const startedAt = Date.now()
  let stepUsage: LanguageModelUsage | undefined
  let logged = false
  const logTurn = (usage: LanguageModelUsage | undefined, errorKind?: string) => {
    if (logged) return
    logged = true
    const latencyMs = Date.now() - startedAt
    after(() =>
      writeUsageLog({
        profileId,
        provider: resolvedChat.provider,
        model: resolvedChat.model,
        feature: 'chat-turn',
        role: 'default',
        ...usageColumns(usage),
        latencyMs,
        attribution,
        status: errorKind ? 'error' : 'ok',
        errorKind: errorKind ?? null,
      }),
    )
  }

  const result = streamText({
    model: resolvedChat.languageModel,
    system: systemPrompt,
    messages: modelMessages,
    tools,
    stopWhen: stepCountIs(MAX_TOOL_STEPS),
    prepareStep: ({ stepNumber }) => ({ activeTools: activeToolsFor(toolNames, contextType, stepNumber) }),
    maxOutputTokens: maxOutputTokensFor(contextType, resolvedChat.model),
    // Anthropic-specific cost optimisations: cache the system prompt (~10% cost
    // on repeated turns) and, on models that support it, auto-compact the
    // conversation when it grows large, keeping a synthesised brief instead of
    // raw tool results.
    providerOptions: resolvedChat.provider === 'anthropic'
      ? {
          anthropic: {
            cacheControl: { type: 'ephemeral' },
            ...(supportsCompaction(resolvedChat.model)
              ? {
                  contextManagement: {
                    edits: [
                      {
                        type: 'compact_20260112' as const,
                        trigger: { type: 'input_tokens' as const, value: 50000 },
                        instructions:
                          'Compress the conversation into a concise working brief. ' +
                          'Preserve: key facts about the user\'s background, ' +
                          'any CV or job description content already discussed, ' +
                          'decisions or feedback given, and outstanding action items. ' +
                          'Drop raw document blobs — keep only the synthesised insights.',
                      },
                    ],
                  },
                }
              : {}),
          },
        }
      : undefined,
    onStepFinish: ({ usage }) => {
      stepUsage = addUsage(stepUsage, usage)
    },
    onError: ({ error }) => {
      console.error('[chat] turn failed', error)
      logTurn(stepUsage, normalizeLLMError(error).kind)
    },
    onFinish: ({ totalUsage }) => logTurn(totalUsage),
  })

  return result.toUIMessageStreamResponse()
}
