import { describe, it, expect } from 'vitest'
import { APICallError, RetryError } from 'ai'
import { LLMError, normalizeLLMError, providerOutage } from './errors'

const apiError = (statusCode: number, message = 'provider said no', responseBody?: string) =>
  new APICallError({ message, statusCode, responseBody, url: 'https://api.example.com', requestBodyValues: {} })

const retried = (err: unknown) => new RetryError({ message: 'Failed after 3 attempts', reason: 'maxRetriesExceeded', errors: [err, err] })

describe('normalizeLLMError', () => {
  it.each([
    [429, 'rate_limit'],
    [500, 'unavailable'],
    [529, 'unavailable'],
    [401, 'auth'],
  ])('unwraps a retried %i to %s', (status, kind) => {
    const inner = apiError(status)
    const out = normalizeLLMError(retried(inner))
    expect(out.kind).toBe(kind)
    expect(out.cause).toBe(inner)
  })
})

describe('providerOutage', () => {
  const outage = (err: unknown) => providerOutage(normalizeLLMError(err))

  it.each([
    apiError(402),
    apiError(400, 'Your credit balance is too low to access the Anthropic API.'),
    apiError(400, 'You have reached your specified API usage limits.'),
    retried(apiError(429, 'You exceeded your current quota, please check your plan.')),
    retried(apiError(429, 'Too Many Requests', '{"error":{"code":"insufficient_quota"}}')),
    apiError(400, 'Bad Request', '{"error":{"type":"billing_error"}}'),
  ])('reads an exhausted balance or spend limit as quota (%#)', (err) => {
    expect(outage(err)).toBe('quota')
  })

  it('reads 429 as rate_limit and 5xx as unavailable, retried or not', () => {
    expect(outage(apiError(429))).toBe('rate_limit')
    expect(outage(retried(apiError(429)))).toBe('rate_limit')
    expect(outage(apiError(503))).toBe('unavailable')
    expect(outage(retried(apiError(529)))).toBe('unavailable')
  })

  it.each([
    apiError(401),
    apiError(403, 'billing_error'),
    apiError(400, 'max_tokens is too large'),
    new Error('credit balance is too low'),
  ])('is null for other failures (%#)', (err) => {
    expect(outage(err)).toBeNull()
  })

  it.each(['auth', 'not_configured', 'config', 'timeout', 'invalid_output', 'safety', 'unsupported'] as const)('is null for %s', (kind) => {
    expect(providerOutage(new LLMError('x', kind))).toBeNull()
  })
})
