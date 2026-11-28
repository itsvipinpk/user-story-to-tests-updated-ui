export interface GenerateRequest {
  storyTitle: string
  summary?: string
  acceptanceCriteria: string
  description?: string
  additionalInfo?: string
  taskType?: 'standard' | 'comprehensive' | 'fast'
  conversationId?: string
}

export interface JiraConnection {
  baseUrl: string
  projectKey: string
  email: string
  apiKey: string
}

export interface JiraUserStory {
  key: string
  title: string
  summary: string
  description: string
  acceptanceCriteria: string
  status: string
}

export interface TestCase {
  id: string
  title: string
  steps: string[]
  testData?: string
  expectedResult: string
  category: string
}

export interface GenerateResponse {
  cases: TestCase[]
  model?: string
  promptTokens: number
  completionTokens: number
  conversationId: string
  executionId: string
  memoryRecordId: string
  generatedAt: string
}