import dotenv from 'dotenv'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

dotenv.config({ path: resolve(dirname(fileURLToPath(import.meta.url)), '../.env') })

export const DEV_JWT_SECRET_FALLBACK = 'dev-secret-key-change-me'
const MIN_PRODUCTION_JWT_SECRET_LENGTH = 32

function positiveInteger(value, fallback, maximum) {
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed > 0
    ? Math.min(parsed, maximum)
    : fallback
}

export function resolveJwtSecret(env = process.env) {
  const configured = typeof env.JWT_SECRET === 'string' ? env.JWT_SECRET.trim() : ''
  const isProduction = String(env.NODE_ENV || '').toLowerCase() === 'production'

  if (isProduction) {
    if (!configured || configured === DEV_JWT_SECRET_FALLBACK || configured.length < MIN_PRODUCTION_JWT_SECRET_LENGTH) {
      throw new Error(
        `FATAL: JWT_SECRET must be set to a strong secret of at least ${MIN_PRODUCTION_JWT_SECRET_LENGTH} characters in production.`
      )
    }
    return configured
  }

  return configured || DEV_JWT_SECRET_FALLBACK
}

export const config = {
  port: Number(process.env.BACKEND_PORT || process.env.PORT || 3000),
  clientOrigin: process.env.CLIENT_ORIGIN || 'http://127.0.0.1:5173',
  aiProvider: (process.env.AI_PROVIDER || (process.env.GEMINI_API_KEY ? 'gemini' : 'local')).toLowerCase(),
  anthropicApiKey: process.env.ANTHROPIC_API_KEY || '',
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  geminiModel: process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
  geminiRequestTimeoutMs: positiveInteger(process.env.GEMINI_REQUEST_TIMEOUT_MS, 25000, 60000),
  geminiMaxOutputTokens: Math.max(768, positiveInteger(process.env.GEMINI_MAX_OUTPUT_TOKENS, 2048, 2048)),
  localModelUrl: process.env.LOCAL_MODEL_URL || 'http://localhost:11434',
  localModelName: process.env.LOCAL_MODEL_NAME || 'llama3.1:8b',
  get jwtSecret() {
    return resolveJwtSecret()
  },
}
