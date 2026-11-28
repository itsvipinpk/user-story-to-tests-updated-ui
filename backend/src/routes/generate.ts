import express from 'express'
import { LangChainModelRouter, ModelConfigurationError } from '../llm/modelRouter'
import { GenerateRequestSchema, GenerateResponseSchema, GenerateResponse } from '../schemas'
import { SYSTEM_PROMPT, buildPrompt } from '../prompt'
import { randomUUID } from 'crypto'
import { MongoError } from 'mongodb'
import {
  formatConversationContext,
  getConversationHistory,
  MemoryConfigurationError,
  persistGeneration
} from '../memory'

export const generateRouter = express.Router()

generateRouter.post('/', async (req: express.Request, res: express.Response): Promise<void> => {
  try {
    // Validate request body
    const validationResult = GenerateRequestSchema.safeParse(req.body)
    
    if (!validationResult.success) {
      res.status(400).json({
        error: `Validation error: ${validationResult.error.message}`
      })
      return
    }

    const request = validationResult.data
    const conversationId = request.conversationId || randomUUID()
    const executionId = randomUUID()
    const memoryRecordId = randomUUID()
    const history = await getConversationHistory(conversationId)
    const previousMessages = await history.getMessages()
    const conversationContext = formatConversationContext(previousMessages)

    // Build prompts
    const userQuery = buildPrompt(request)
    const userPrompt = buildPrompt(request, conversationContext)

    const modelRouter = new LangChainModelRouter()

    // Generate tests using the configured task profile and fallback models.
    try {
      const modelResponse = await modelRouter.generateTests(SYSTEM_PROMPT, userPrompt, request.taskType)
      
      // Parse the JSON content
      let parsedResponse: GenerateResponse
      try {
        parsedResponse = JSON.parse(modelResponse.content)
      } catch (parseError) {
        res.status(502).json({
          error: 'LLM returned invalid JSON format'
        })
        return
      }

      // Validate the response schema
      const responseValidation = GenerateResponseSchema.safeParse(parsedResponse)
      if (!responseValidation.success) {
        res.status(502).json({
          error: 'LLM response does not match expected schema'
        })
        return
      }

      // Add token usage info if available
      const finalResponse = {
        ...responseValidation.data,
        model: modelResponse.model,
        promptTokens: modelResponse.promptTokens,
        completionTokens: modelResponse.completionTokens,
        conversationId,
        executionId,
        memoryRecordId,
        generatedAt: new Date().toISOString()
      }

      try {
        await persistGeneration(history, {
          conversationId,
          executionId,
          memoryRecordId,
          request,
          userQuery,
          generatedTestCases: responseValidation.data.cases,
          model: modelResponse.model,
          promptTokens: modelResponse.promptTokens,
          completionTokens: modelResponse.completionTokens,
          generatedAt: new Date(finalResponse.generatedAt)
        })
      } catch (memoryError) {
        console.error('[Memory] Failed to persist the generated test cases and conversation history.')
        res.status(503).json({ error: 'Test cases were generated but could not be saved. Check MongoDB configuration and try again.' })
        return
      }

      res.json(finalResponse)
    } catch (llmError) {
      if (llmError instanceof ModelConfigurationError) {
        res.status(503).json({ error: llmError.message })
        return
      }
      console.error('[LLM] Generation failed; see sanitized model-router logs for attempt details.')
      res.status(502).json({
        error: 'Failed to generate tests from LLM service'
      })
      return
    }
  } catch (error) {
    if (error instanceof MemoryConfigurationError) {
      res.status(503).json({ error: error.message })
      return
    }
    if (error instanceof MongoError) {
      console.error('[Memory] MongoDB is unavailable; verify the configured connection.')
      res.status(503).json({ error: 'MongoDB is unavailable. Verify MONGODB_URI and database connectivity.' })
      return
    }
    console.error('Error in generate route:', error)
    res.status(500).json({
      error: 'Internal server error'
    })
  }
})