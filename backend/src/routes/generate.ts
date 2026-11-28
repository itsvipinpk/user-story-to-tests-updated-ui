import express from 'express'
import { LangChainModelRouter, ModelConfigurationError } from '../llm/modelRouter'
import { GenerateRequestSchema, GenerateResponseSchema, GenerateResponse } from '../schemas'
import { SYSTEM_PROMPT, buildPrompt } from '../prompt'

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

    // Build prompts
    const userPrompt = buildPrompt(request)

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
        completionTokens: modelResponse.completionTokens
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
    console.error('Error in generate route:', error)
    res.status(500).json({
      error: 'Internal server error'
    })
  }
})