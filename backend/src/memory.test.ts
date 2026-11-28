import assert from 'node:assert/strict'
import test from 'node:test'
import { AIMessage, HumanMessage } from '@langchain/core/messages'
import { formatConversationContext } from './memory'

test('formats persisted user and assistant messages as conversation context', () => {
  const context = formatConversationContext([
    new HumanMessage('Generate cases for login'),
    new AIMessage('[{"id":"TC-001"}]'),
    new HumanMessage('Add a password reset scenario')
  ])

  assert.equal(context, [
    'User: Generate cases for login',
    'Assistant: [{"id":"TC-001"}]',
    'User: Add a password reset scenario'
  ].join('\n\n'))
})

test('limits conversation context to the most recent messages', () => {
  const context = formatConversationContext([
    new HumanMessage('Earlier request'),
    new AIMessage('Earlier response'),
    new HumanMessage('Latest request')
  ], 1)

  assert.equal(context, 'User: Latest request')
})
