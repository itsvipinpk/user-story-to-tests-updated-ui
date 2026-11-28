import { z } from 'zod'

export const GenerateRequestSchema = z.object({
  storyTitle: z.string().min(1, 'Story title is required'),
  acceptanceCriteria: z.string().min(1, 'Acceptance criteria is required'),
  summary: z.string().optional(),
  description: z.string().optional(),
  additionalInfo: z.string().optional(),
  taskType: z.enum(['standard', 'comprehensive', 'fast']).default('standard'),
  conversationId: z.string().uuid().optional()
})

export const TestCaseSchema = z.object({
  id: z.string(),
  title: z.string(),
  steps: z.array(z.string()),
  testData: z.string().optional(),
  expectedResult: z.string(),
  category: z.string()
})

export const GenerateResponseSchema = z.object({
  cases: z.array(TestCaseSchema),
  model: z.string().optional(),
  promptTokens: z.number(),
  completionTokens: z.number(),
  conversationId: z.string().uuid().optional(),
  executionId: z.string().uuid().optional(),
  memoryRecordId: z.string().uuid().optional(),
  generatedAt: z.string().datetime().optional()
})

// Type exports
export type GenerateRequest = z.infer<typeof GenerateRequestSchema>
export type TestCase = z.infer<typeof TestCaseSchema>
export type GenerateResponse = z.infer<typeof GenerateResponseSchema>