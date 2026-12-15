import express from 'express'
import { createProvider } from '../ai/provider-factory.js'
import { buildProviderStatus } from '../utils/provider-status.js'

export function createHealthRouter(providerFactory = createProvider) {
  const healthRouter = express.Router()

  const getProviderStatus = async () => {
    const provider = providerFactory()
    const available = await provider.checkAvailability()
    return buildProviderStatus({
      provider: provider?.name || 'local',
      available,
      fallback: provider?.name === 'local',
    })
  }

  const sendProviderStatus = async (response, includeOverallStatus = false) => {
    try {
      const status = await getProviderStatus()
      response.json(includeOverallStatus ? { status: 'ok', ...status } : status)
    } catch {
      response.status(503).json({
        status: 'error',
        success: false,
        error: 'AI provider status could not be determined',
      })
    }
  }

  healthRouter.get('/', async (_request, response) => {
    await sendProviderStatus(response, true)
  })

  healthRouter.get('/ai', async (_request, response) => {
    await sendProviderStatus(response)
  })

  healthRouter.get('/ai/live', async (_request, response) => {
    const provider = providerFactory()
    const available = await provider.checkAvailability()
    if (!available) {
      return response.status(503).json({
        provider: provider.name,
        available: false,
        configured: false,
        mode: 'unavailable',
        ready: false,
        label: 'AI provider is not configured.',
      })
    }

    try {
      const text = await provider.generateResponse('Reply with one short confirmation.', { maxOutputTokens: 16, timeoutMs: 15000 })
      if (typeof text === 'string' && text.trim()) {
        return response.json({
          provider: provider.name,
          available: true,
          configured: true,
          mode: 'ready',
          ready: true,
          label: 'AI provider is ready',
        })
      }
      return response.status(503).json({
        provider: provider.name,
        available: true,
        configured: true,
        mode: 'unavailable',
        ready: false,
        label: 'AI provider returned an empty response.',
      })
    } catch (error) {
      const label = error.code === 'CONFIGURATION_ERROR'
        ? 'Gemini rejected the API key.'
        : error.code === 'MODEL_UNAVAILABLE'
          ? 'The configured Gemini model is unavailable.'
          : error.code === 'REQUEST_REJECTED'
            ? 'Gemini rejected the request.'
            : error.code === 'TIMEOUT'
              ? 'Gemini is not responding within 15 seconds.'
              : 'AI provider is temporarily unavailable.'
      return response.status(503).json({
        provider: provider.name,
        available: false,
        configured: true,
        mode: 'unavailable',
        ready: false,
        label,
      })
    }
  })

  return healthRouter
}

export const healthRouter = createHealthRouter()
