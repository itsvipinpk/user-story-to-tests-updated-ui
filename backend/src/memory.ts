import { MongoDBChatMessageHistory } from '@langchain/mongodb'
import { AIMessage, BaseMessage, HumanMessage } from '@langchain/core/messages'
import { Collection, Document, MongoClient } from 'mongodb'
import { GenerateRequest, TestCase } from './schemas'

export class MemoryConfigurationError extends Error {
  constructor() {
    super('MongoDB is not configured. Set MONGODB_URI in the backend .env file.')
    this.name = 'MemoryConfigurationError'
  }
}

interface ConversationDocument extends Document {
  sessionId?: string
  messages?: unknown[]
  generations?: Document[]
}

let collectionPromise: Promise<Collection<ConversationDocument>> | undefined

async function getHistoryCollection(): Promise<Collection<ConversationDocument>> {
  const uri = process.env.MONGODB_URI
  if (!uri) {
    throw new MemoryConfigurationError()
  }

  if (!collectionPromise) {
    const client = new MongoClient(uri)
    collectionPromise = client.connect()
      .then(() => client.db(process.env.MONGODB_DB_NAME || 'rag_test_generator')
        .collection<ConversationDocument>(process.env.MONGODB_HISTORY_COLLECTION || 'test_case_generation_history'))
      .catch((error: unknown) => {
        collectionPromise = undefined
        throw error
      })
  }

  return collectionPromise
}

export async function getConversationHistory(conversationId: string): Promise<MongoDBChatMessageHistory> {
  const collection = await getHistoryCollection()
  return new MongoDBChatMessageHistory({ collection, sessionId: conversationId })
}

function messageText(message: BaseMessage): string {
  if (typeof message.content === 'string') return message.content
  return message.content.map((part) => {
    if (typeof part === 'string') return part
    return 'text' in part && typeof part.text === 'string' ? part.text : ''
  }).filter(Boolean).join('\n')
}

export function formatConversationContext(messages: BaseMessage[], maxMessages = 10): string {
  return messages.slice(-maxMessages).map((message) => {
    const role = message.getType() === 'ai' ? 'Assistant' : message.getType() === 'human' ? 'User' : 'Context'
    return `${role}: ${messageText(message)}`
  }).join('\n\n')
}

export interface GenerationRecordInput {
  conversationId: string
  executionId: string
  memoryRecordId: string
  request: GenerateRequest
  userQuery: string
  generatedTestCases: TestCase[]
  model: string
  promptTokens: number
  completionTokens: number
  generatedAt: Date
}

export async function persistGeneration(
  history: MongoDBChatMessageHistory,
  input: GenerationRecordInput
): Promise<void> {
  await history.addMessage(new HumanMessage(input.userQuery))
  await history.addMessage(new AIMessage(JSON.stringify(input.generatedTestCases)))

  const collection = await getHistoryCollection()
  const generationRecord: Document = {
    memoryRecordId: input.memoryRecordId,
    conversationId: input.conversationId,
    executionId: input.executionId,
    userQuery: input.request,
    prompt: input.userQuery,
    generatedTestCases: input.generatedTestCases,
    model: input.model,
    promptTokens: input.promptTokens,
    completionTokens: input.completionTokens,
    generatedAt: input.generatedAt
  }
  await collection.updateOne(
    { sessionId: input.conversationId },
    [{
      $set: {
        generations: {
          $concatArrays: [
            { $ifNull: ['$generations', []] },
            [{ $literal: generationRecord }]
          ]
        }
      }
    }],
    { upsert: true }
  )
}
