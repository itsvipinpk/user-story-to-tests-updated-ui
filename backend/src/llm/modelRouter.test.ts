import assert from 'node:assert/strict'
import test from 'node:test'
import {
  isRetryableModelError,
  LangChainModelRouter,
  loadModelRouterConfig,
  ModelCandidate,
  ModelConfigurationError
} from './modelRouter'

const groq: ModelCandidate = {
  provider: 'groq',
  model: 'primary-model',
  apiKey: 'test-key',
  baseURL: 'https://api.groq.com/openai/v1'
}

test('defaults to a currently supported Groq-hosted model', () => {
  const config = loadModelRouterConfig({})

  assert.equal(config.primary.provider, 'groq')
  assert.equal(config.primary.model, 'openai/gpt-oss-20b')
})

test('loads task profiles and provider fallbacks from configuration', () => {
  const config = loadModelRouterConfig({
    LLM_PROVIDER: 'groq',
    LLM_MODEL: 'default-model',
    groq_API_KEY: 'groq-key',
    OPENAI_API_KEY: 'openai-key',
    LLM_TASK_MODELS_JSON: '{"comprehensive":"openai:gpt-4o"}',
    LLM_FALLBACK_MODELS: 'openai:gpt-4o-mini,groq:backup-model'
  })

  assert.equal(config.primary.model, 'default-model')
  assert.equal(config.taskModels.comprehensive.provider, 'openai')
  assert.equal(config.taskModels.comprehensive.model, 'gpt-4o')
  assert.equal(config.taskModels.comprehensive.apiKey, 'openai-key')
  assert.deepEqual(config.fallbacks.map(({ provider, model }) => `${provider}:${model}`), [
    'openai:gpt-4o-mini',
    'groq:backup-model'
  ])
})

test('uses the task-specific primary model before configured fallbacks', async () => {
  const attempts: string[] = []
  const router = new LangChainModelRouter({
    primary: groq,
    taskModels: {
      comprehensive: { ...groq, provider: 'openai', model: 'quality-model' }
    },
    fallbacks: [{ ...groq, model: 'backup-model' }]
  }, async (candidate) => {
    attempts.push(candidate.model)
    if (candidate.model === 'quality-model') throw Object.assign(new Error('rate limit'), { status: 429 })
    return { content: '{"cases":[]}', model: candidate.model, promptTokens: 1, completionTokens: 2 }
  })

  const result = await router.generateTests('system', 'user', 'comprehensive')

  assert.deepEqual(attempts, ['quality-model', 'backup-model'])
  assert.equal(result.model, 'backup-model')
})

test('does not retry non-retryable authentication failures', async () => {
  const attempts: string[] = []
  const router = new LangChainModelRouter({
    primary: groq,
    taskModels: {},
    fallbacks: [{ ...groq, model: 'backup-model' }]
  }, async (candidate) => {
    attempts.push(candidate.model)
    throw Object.assign(new Error('Unauthorized'), { status: 401 })
  })

  await assert.rejects(router.generateTests('system', 'user'), /Unauthorized/)
  assert.deepEqual(attempts, ['primary-model'])
})

test('reports missing provider credentials with an actionable configuration error', async () => {
  const router = new LangChainModelRouter({
    primary: { provider: 'openai', model: 'gpt-4o' },
    taskModels: {},
    fallbacks: []
  })

  await assert.rejects(
    router.generateTests('system', 'user'),
    (error: unknown) => error instanceof ModelConfigurationError && /OPENAI_API_KEY/.test(error.message)
  )
})

test('recognizes rate limits and model availability errors as retryable', () => {
  assert.equal(isRetryableModelError(Object.assign(new Error('Too many requests'), { status: 429 })), true)
  assert.equal(isRetryableModelError(Object.assign(new Error('Model not found'), { status: 404 })), true)
  assert.equal(isRetryableModelError(Object.assign(new Error('Model not available'), { status: 400 })), true)
  assert.equal(isRetryableModelError(Object.assign(
    new Error('The model has been decommissioned'),
    { status: 400, code: 'model_decommissioned' }
  )), true)
  assert.equal(isRetryableModelError(Object.assign(new Error('Unauthorized'), { status: 401 })), false)
})

test('switches models when the provider reports a decommissioned model', async () => {
  const attempts: string[] = []
  const logs: string[] = []
  const router = new LangChainModelRouter({
    primary: groq,
    taskModels: {},
    fallbacks: [{ ...groq, model: 'replacement-model' }]
  }, async (candidate) => {
    attempts.push(candidate.model)
    if (candidate.model === 'primary-model') {
      throw Object.assign(new Error('The model has been decommissioned'), {
        status: 400,
        code: 'model_decommissioned'
      })
    }
    return { content: '{"cases":[]}', model: candidate.model, promptTokens: 1, completionTokens: 2 }
  }, {
    info: (message) => logs.push(message),
    warn: (message) => logs.push(message),
    error: (message) => logs.push(message)
  })

  const result = await router.generateTests('system', 'user')

  assert.deepEqual(attempts, ['primary-model', 'replacement-model'])
  assert.equal(result.model, 'replacement-model')
  assert.ok(logs.some((message) => message.includes('Switching groq/primary-model -> groq/replacement-model (reason=model_unavailable)')))
  assert.ok(logs.some((message) => message.includes('Selected groq/replacement-model')))
  assert.equal(logs.some((message) => message.includes('system') || message.includes('user')), false)
})

test('does not retry the same model when a task profile duplicates the fallback', async () => {
  const attempts: string[] = []
  const comprehensiveModel = { ...groq, model: 'quality-model' }
  const router = new LangChainModelRouter({
    primary: groq,
    taskModels: { comprehensive: comprehensiveModel },
    fallbacks: [comprehensiveModel]
  }, async (candidate) => {
    attempts.push(candidate.model)
    throw Object.assign(new Error('rate limit'), { status: 429 })
  })

  await assert.rejects(router.generateTests('system', 'user', 'comprehensive'), /All configured LLM models failed/)
  assert.deepEqual(attempts, ['quality-model'])
})
