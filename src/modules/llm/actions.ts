'use server'

import { Prisma } from '@prisma/client'
import { revalidatePath } from 'next/cache'
import { prisma } from '@/lib/db'
import { requireProfile } from '@/lib/session'
import { encrypt, decrypt } from '@/lib/encryption'
import { SUPPORTED_PROVIDERS } from './client'
import { fetchProviderModels, type ProviderModel } from './models'
import { availableModelIds, isConfigurableRole, normalizeModelRoleChoices, resolveChatModel, type ConfigurableRole } from './roles'

export type SaveLLMApiKeyInput = {
  provider: string
  apiKey: string
}

/**
 * Validates the API key by fetching models from the provider, then writes
 * both the encrypted key and the model list atomically. If the key is
 * invalid or the provider is unreachable, nothing is written.
 */
export async function saveLLMApiKey(
  input: SaveLLMApiKeyInput,
): Promise<{ models: ProviderModel[] }> {
  const { profile } = await requireProfile()

  const provider = input.provider.trim()
  if (!SUPPORTED_PROVIDERS.includes(provider as typeof SUPPORTED_PROVIDERS[number])) {
    throw new Error(`Unsupported provider "${provider}"`)
  }
  if (!input.apiKey.trim()) throw new Error('API key is required')

  const models = await fetchProviderModels(provider, input.apiKey.trim())

  // Per-task model choices name another provider's models after a switch.
  const existing = await prisma.userSettings.findUnique({
    where: { profileId: profile.id },
    select: { llmProvider: true },
  })
  const providerChanged = existing !== null && existing.llmProvider !== provider

  await prisma.userSettings.upsert({
    where: { profileId: profile.id },
    update: {
      llmProvider: provider,
      ...(providerChanged ? { llmModelRoles: Prisma.JsonNull } : {}),
      llmApiKey: encrypt(input.apiKey.trim()),
      availableModels: models,
      availableModelsUpdatedAt: new Date(),
    },
    create: {
      profileId: profile.id,
      llmProvider: provider,
      llmApiKey: encrypt(input.apiKey.trim()),
      availableModels: models,
      availableModelsUpdatedAt: new Date(),
    },
  })

  revalidatePath('/dashboard/settings/llm')
  return { models }
}

export async function saveLLMModel(model: string): Promise<void> {
  const { profile } = await requireProfile()
  if (!model.trim()) throw new Error('Model is required')

  await prisma.userSettings.update({
    where: { profileId: profile.id },
    data: { llmModel: model.trim() },
  })

  revalidatePath('/dashboard/settings/llm')
}

/**
 * Sets the model for one task role, or clears it (null = "Same as my default
 * model" — the recommended model, if any, still applies). The model must be in
 * the user's cached model list when one is cached.
 */
export async function saveLLMModelRole(role: ConfigurableRole, model: string | null): Promise<void> {
  const { profile } = await requireProfile()
  if (!isConfigurableRole(role)) throw new Error(`Unknown model role "${role}"`)

  const settings = await prisma.userSettings.findUnique({
    where: { profileId: profile.id },
    select: { llmModelRoles: true, availableModels: true },
  })
  if (!settings) throw new Error('No LLM settings yet. Save an API key first.')

  const id = model?.trim() || null
  const ids = availableModelIds(settings.availableModels)
  if (id && ids) {
    if (!ids.includes(id)) throw new Error('That model is not available for your key. Refresh the model list.')
  }

  const choices = normalizeModelRoleChoices(settings.llmModelRoles)
  if (id) choices[role] = id
  else delete choices[role]

  await prisma.userSettings.update({
    where: { profileId: profile.id },
    data: { llmModelRoles: Object.keys(choices).length > 0 ? choices : Prisma.JsonNull },
  })

  revalidatePath('/dashboard/settings/llm')
}

export async function refreshModels(): Promise<ProviderModel[]> {
  const { profile } = await requireProfile()

  const settings = await prisma.userSettings.findUnique({
    where: { profileId: profile.id },
    select: { llmProvider: true, llmApiKey: true },
  })

  if (!settings?.llmApiKey) throw new Error('No API key configured.')

  const apiKey = decrypt(settings.llmApiKey)
  if (!apiKey) throw new Error('Stored API key could not be decrypted. Re-enter your key.')

  const models = await fetchProviderModels(settings.llmProvider, apiKey)

  await prisma.userSettings.update({
    where: { profileId: profile.id },
    data: { availableModels: models, availableModelsUpdatedAt: new Date() },
  })

  revalidatePath('/dashboard/settings/llm')
  return models
}

export async function clearLLMApiKey(): Promise<void> {
  const { profile } = await requireProfile()

  await prisma.userSettings.update({
    where: { profileId: profile.id },
    data: {
      llmApiKey: null,
      availableModels: Prisma.JsonNull,
      availableModelsUpdatedAt: null,
    },
  })

  revalidatePath('/dashboard/settings/llm')
}

export async function saveChatModel(model: string): Promise<void> {
  const { profile } = await requireProfile()
  if (!model.trim()) throw new Error('Model is required')
  await prisma.userSettings.update({
    where: { profileId: profile.id },
    data: { chatModel: model.trim() },
  })
}

export async function getChatSettings(): Promise<{
  chatModel: string | null
  llmModel: string
  /** The model a coach turn runs on; see resolveChatModel. */
  effectiveModel: string
  availableModels: { id: string; name: string }[] | null
  configured: boolean
}> {
  const { profile } = await requireProfile()
  const settings = await prisma.userSettings.findUnique({
    where: { profileId: profile.id },
    select: { llmProvider: true, chatModel: true, llmModel: true, availableModels: true, llmApiKey: true },
  })
  const chatModel = settings?.chatModel ?? null
  const llmModel = settings?.llmModel ?? 'claude-sonnet-4-5-20251001'
  return {
    chatModel,
    llmModel,
    effectiveModel: resolveChatModel({
      provider: settings?.llmProvider ?? '',
      chatModel,
      defaultModel: llmModel,
      availableModels: availableModelIds(settings?.availableModels),
    }),
    availableModels: (settings?.availableModels as { id: string; name: string }[] | null) ?? null,
    configured: !!settings?.llmApiKey,
  }
}

const WRITING_BRIEF_MAX_LENGTH = 2000

export async function updateWritingBrief(brief: string): Promise<void> {
  const { profile } = await requireProfile()
  if (brief.length > WRITING_BRIEF_MAX_LENGTH) {
    throw new Error(`Writing brief must be ${WRITING_BRIEF_MAX_LENGTH} characters or fewer.`)
  }
  const trimmed = brief.trim() || null
  await prisma.userSettings.upsert({
    where: { profileId: profile.id },
    update: { writingBrief: trimmed },
    create: { profileId: profile.id, writingBrief: trimmed },
  })
  revalidatePath('/dashboard/settings/ai-writing')
}
