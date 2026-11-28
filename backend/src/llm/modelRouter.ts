import { ChatOpenAI } from '@langchain/openai'
import { GenerateResponse } from '../schemas'

export interface ModelCandidate {
  provider: string
  model: string
  apiKey?: string
  baseURL?: string
}

export interface ModelRouterConfig {
  primary: ModelCandidate
  fallbacks: ModelCandidate[]
  taskModels: Record<string, ModelCandidate>
}

export interface ModelResult {
  content: string
  model: string
  promptTokens: number
  completionTokens: number
}

type ModelFailureReason = 'rate_limited' | 'model_unavailable' | 'provider_unavailable' | 'network_error'

export class ModelConfigurationError extends Error {
  constructor(provider: string) {
    const keyName = `${providerKey(provider)}_API_KEY`
    const legacyHint = provider.toLowerCase() === 'groq' ? ' (or groq_API_KEY)' : ''
    super(`No API key configured for provider "${provider}". Set ${keyName}${legacyHint} in the backend .env or choose a model with a configured key.`)
    this.name = 'ModelConfigurationError'
  }
}

type ModelInvoker = (
  candidate: ModelCandidate,
  systemPrompt: string,
  userPrompt: string
) => Promise<ModelResult>

type Environment = Record<string, string | undefined>

function providerKey(provider: string): string {
  return provider.toUpperCase().replace(/-/g, '_')
}

function candidateFromSpec(spec: string, defaultProvider: string, env: Environment): ModelCandidate {
  const separator = spec.indexOf(':')
  const provider = separator === -1 ? defaultProvider : spec.slice(0, separator).trim()
  const model = (separator === -1 ? spec : spec.slice(separator + 1)).trim()

  if (!/^[a-zA-Z0-9_-]+$/.test(provider) || !model) {
    throw new Error(`Invalid model specification "${spec}". Use provider:model.`)
  }

  const prefix = providerKey(provider)
  const isGroq = provider.toLowerCase() === 'groq'
  const apiKey = env[`${prefix}_API_KEY`] || (isGroq ? env.groq_API_KEY : undefined)
  const baseURL = env[`${prefix}_API_BASE`] || (isGroq ? env.groq_API_BASE : undefined)

  return {
    provider,
    model,
    apiKey,
    baseURL: baseURL || (isGroq ? 'https://api.groq.com/openai/v1' : undefined)
  }
}

export function loadModelRouterConfig(env: Environment = process.env): ModelRouterConfig {
  const primaryProvider = env.LLM_PROVIDER || 'groq'
  const primaryModel = env.LLM_MODEL || env.groq_MODEL || 'openai/gpt-oss-20b'
  const primary = candidateFromSpec(`${primaryProvider}:${primaryModel}`, primaryProvider, env)

  let taskModels: Record<string, ModelCandidate> = {}
  if (env.LLM_TASK_MODELS_JSON) {
    let parsed: unknown
    try {
      parsed = JSON.parse(env.LLM_TASK_MODELS_JSON)
    } catch {
      throw new Error('LLM_TASK_MODELS_JSON must be valid JSON.')
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('LLM_TASK_MODELS_JSON must be a JSON object of task profiles to model specifications.')
    }

    for (const [task, spec] of Object.entries(parsed)) {
      if (typeof spec !== 'string' || !spec.trim()) {
        throw new Error(`LLM_TASK_MODELS_JSON entry "${task}" must be a non-empty model specification.`)
      }
      taskModels[task] = candidateFromSpec(spec.trim(), primaryProvider, env)
    }
  }

  const fallbacks = (env.LLM_FALLBACK_MODELS || '')
    .split(',')
    .map((spec) => spec.trim())
    .filter(Boolean)
    .map((spec) => candidateFromSpec(spec, primaryProvider, env))

  return { primary, fallbacks, taskModels }
}

function getModelFailureReason(error: unknown): ModelFailureReason | undefined {
  let status: number | undefined
  let code: string | undefined
  const visited = new Set<object>()
  const inspect = (value: unknown): void => {
    if (!value || typeof value !== 'object' || visited.has(value)) return
    visited.add(value)

    const record = value as Record<string, unknown>
    const candidateStatus = record.status ?? record.statusCode
    if (status === undefined && typeof candidateStatus === 'number') status = candidateStatus
    if (code === undefined && typeof record.code === 'string') code = record.code

    inspect(record.response)
    inspect(record.cause)
    inspect(record.error)
  }
  inspect(error)
  const message = error instanceof Error ? `${error.name} ${error.message}` : String(error)
  if (status === 429 || /rate.?limit/i.test(`${code || ''} ${message}`)) return 'rate_limited'
  if (
    status === 404
    || /model_(?:decommissioned|not_found|unavailable)/i.test(code || '')
    || /model.{0,80}(?:not found|unavailable|does not exist|not available|decommissioned|retired)/i.test(message)
  ) return 'model_unavailable'
  if (/\b(?:ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN)\b/i.test(`${code || ''} ${message}`)) return 'network_error'
  if (status === 408 || (status !== undefined && status >= 500)) return 'provider_unavailable'
  return undefined
}

export function isRetryableModelError(error: unknown): boolean {
  return getModelFailureReason(error) !== undefined
}

async function invokeWithLangChain(
  candidate: ModelCandidate,
  systemPrompt: string,
  userPrompt: string
): Promise<ModelResult> {
  if (!candidate.apiKey) {
    throw new ModelConfigurationError(candidate.provider)
  }

  const model = new ChatOpenAI({
    model: candidate.model,
    apiKey: candidate.apiKey,
    temperature: 0.2,
    ...(candidate.baseURL ? { configuration: { baseURL: candidate.baseURL } } : {})
  })
  const response = await model.invoke([
    ['system', systemPrompt],
    ['human', userPrompt]
  ])
  const content = typeof response.content === 'string'
    ? response.content
    : response.content.map((block) => typeof block === 'string' ? block : 'text' in block ? block.text : '').join('')

  if (!content) throw new Error(`Model "${candidate.model}" returned no content.`)

  const usage = response.usage_metadata
  const responseUsage = response.response_metadata.tokenUsage as
    | { promptTokens?: number; completionTokens?: number }
    | undefined

  return {
    content,
    model: candidate.model,
    promptTokens: usage?.input_tokens ?? responseUsage?.promptTokens ?? 0,
    completionTokens: usage?.output_tokens ?? responseUsage?.completionTokens ?? 0
  }
}

export class LangChainModelRouter {
  constructor(
    private readonly config: ModelRouterConfig = loadModelRouterConfig(),
    private readonly invokeModel: ModelInvoker = invokeWithLangChain,
    private readonly logger: Pick<Console, 'info' | 'warn' | 'error'> = console
  ) {}

  async generateTests(
    systemPrompt: string,
    userPrompt: string,
    taskType = 'standard'
  ): Promise<ModelResult> {
    const primary = this.config.taskModels[taskType] || this.config.primary
    const candidates = [primary, ...this.config.fallbacks].filter((candidate, index, all) =>
      all.findIndex((other) =>
        other.provider.toLowerCase() === candidate.provider.toLowerCase()
        && other.model === candidate.model
        && other.baseURL === candidate.baseURL
      ) === index
    )
    const failures: string[] = []

    for (let index = 0; index < candidates.length; index += 1) {
      const candidate = candidates[index]
      const modelLabel = `${candidate.provider}/${candidate.model}`
      this.logger.info(`[LLM] Attempt ${index + 1}/${candidates.length}: ${modelLabel} (profile=${taskType})`)
      try {
        const result = await this.invokeModel(candidate, systemPrompt, userPrompt)
        this.logger.info(`[LLM] Selected ${modelLabel} (profile=${taskType})`)
        return result
      } catch (error) {
        const reason = getModelFailureReason(error)
        if (!reason) {
          const failureType = error instanceof ModelConfigurationError ? 'missing_api_key' : 'non_retryable_error'
          this.logger.error(`[LLM] Request failed for ${modelLabel} (reason=${failureType})`)
          throw error
        }

        failures.push(`${modelLabel} failed (${reason})`)
        const nextCandidate = candidates[index + 1]
        if (nextCandidate) {
          this.logger.warn(
            `[LLM] Switching ${modelLabel} -> ${nextCandidate.provider}/${nextCandidate.model} (reason=${reason})`
          )
        } else {
          this.logger.warn(`[LLM] No further fallback model configured after ${modelLabel} (reason=${reason})`)
        }
      }
    }

    throw new Error(`All configured LLM models failed: ${failures.join('; ')}`)
  }
}
