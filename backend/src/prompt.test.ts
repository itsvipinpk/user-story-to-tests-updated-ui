import assert from 'node:assert/strict'
import test from 'node:test'
import { buildPrompt } from './prompt'
import { GenerateRequestSchema } from './schemas'

test('includes the full user query and prior conversation in the generation prompt', () => {
  const request = GenerateRequestSchema.parse({
    storyTitle: 'Account access',
    summary: 'Users can sign in to their accounts.',
    acceptanceCriteria: 'Valid credentials grant access.'
  })

  const prompt = buildPrompt(request, 'User: Include password reset coverage')

  assert.match(prompt, /Summary:\s*Users can sign in to their accounts\./)
  assert.match(prompt, /Acceptance Criteria:\s*Valid credentials grant access\./)
  assert.match(prompt, /Previous conversation:\s*User: Include password reset coverage/)
})
