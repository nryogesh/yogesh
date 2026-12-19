import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import cors from 'cors'
import express from 'express'
import { config, resolveJwtSecret } from './config.js'
import { createVerifyToken } from './middleware/auth.js'
import { createAuthRouter } from './routes/auth.js'
import { chatRouter } from './routes/chat.js'
import { curriculumRouter } from './routes/curriculum.js'
import { healthRouter } from './routes/health.js'
import { hintsRouter } from './routes/hints.js'
import { problemsRouter } from './routes/problems.js'
import { submissionsRouter } from './routes/submissions.js'

const localDevelopmentOrigins = [
  'http://localhost:5173',
  'http://localhost:5174',
  'http://127.0.0.1:5173',
  'http://127.0.0.1:5174',
  'http://localhost:3001',
  'http://127.0.0.1:3001',
]

export class CorsOriginError extends Error {
  constructor(message = 'Origin not allowed by CORS') {
    super(message)
    this.statusCode = 403
  }
}

export function createRateLimiter({
  windowMs = 60_000,
  max = 30,
  keyGenerator = (request) => request.ip || request.socket?.remoteAddress || 'unknown',
  now = () => Date.now(),
} = {}) {
  const hits = new Map()

  return (request, response, next) => {
    const key = keyGenerator(request)
    const timestamp = now()
    const current = hits.get(key)
    const windowStart = timestamp - windowMs
    const timestamps = current ? current.filter((value) => value > windowStart) : []

    if (timestamps.length >= max) {
      response.setHeader('Retry-After', String(Math.ceil(windowMs / 1000)))
      return response.status(429).json({
        success: false,
        error: 'Too many requests. Please wait before trying again.',
      })
    }

    timestamps.push(timestamp)
    hits.set(key, timestamps)
    return next()
  }
}

export function getAllowedOrigins({
  clientOrigin = config.clientOrigin,
  port = config.port,
  nodeEnv = process.env.NODE_ENV,
} = {}) {
  const configuredOrigins = String(clientOrigin || '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean)
    .filter((origin) => origin !== '*')

  const sameHostOrigins = [
    `http://localhost:${port}`,
    `http://127.0.0.1:${port}`,
  ]

  const isProduction = String(nodeEnv || '').toLowerCase() === 'production'
  const allowed = new Set([
    ...configuredOrigins,
    ...sameHostOrigins,
    ...(isProduction ? [] : localDevelopmentOrigins),
  ])

  return allowed
}

export function createApp({
  secretProvider = () => resolveJwtSecret(),
  allowedOrigins = getAllowedOrigins(),
  routers = {},
} = {}) {
  const getSecret = typeof secretProvider === 'function' ? secretProvider : () => secretProvider
  // Fail fast at app startup if required JWT configuration (e.g. production JWT_SECRET) is invalid.
  getSecret()

  const app = express()
  const frontendDist = resolve(dirname(fileURLToPath(import.meta.url)), '../../frontend ai/dist')
  const frontendIndex = resolve(frontendDist, 'index.html')
  const verifyToken = createVerifyToken(getSecret)
  const authRouter = routers.authRouter || createAuthRouter({ secretProvider: getSecret })

  app.use((request, _response, next) => {
    console.log(`[${new Date().toISOString()}] ${request.method} ${request.path}`)
    next()
  })

  app.use(cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.has(origin)) {
        return callback(null, true)
      }
      return callback(new CorsOriginError())
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Authorization', 'Content-Type'],
    optionsSuccessStatus: 204,
  }))
  app.use(express.json({ limit: '32kb' }))

  app.use('/api/auth/login', createRateLimiter({ windowMs: 15 * 60_000, max: 10 }))
  app.use('/api/chat', createRateLimiter({ windowMs: 60_000, max: 30 }))
  app.use('/api/hints', createRateLimiter({ windowMs: 60_000, max: 30 }))
  app.use('/api/submissions', createRateLimiter({ windowMs: 60_000, max: 40 }))

  app.get('/api', (_request, response) => {
    response.json({
      name: 'DSA Mentor Backend',
      status: 'ok',
      provider: config.aiProvider,
    })
  })

  app.use('/api/health', routers.healthRouter || healthRouter)
  app.use('/api/auth', authRouter)
  app.use('/api/curriculum', verifyToken, routers.curriculumRouter || curriculumRouter)
  app.use('/api/chat', verifyToken, routers.chatRouter || chatRouter)
  app.use('/api/hints', verifyToken, routers.hintsRouter || hintsRouter)
  app.use('/api/problems', verifyToken, routers.problemsRouter || problemsRouter)
  app.use('/api/submissions', verifyToken, routers.submissionsRouter || submissionsRouter)

  if (existsSync(frontendIndex)) {
    app.use(express.static(frontendDist))
    app.get('/{*path}', (request, response, next) => {
      if (request.path === '/api' || request.path.startsWith('/api/')) {
        return next()
      }

      response.sendFile(frontendIndex, (error) => {
        if (error) {
          next(error)
        }
      })
    })
  }

  app.get('/', (_request, response) => {
    response.json({
      name: 'DSA Mentor Backend',
      status: 'ok',
      provider: config.aiProvider,
    })
  })

  app.use((error, _request, response, _next) => {
    if (error instanceof CorsOriginError) {
      return response.status(403).json({
        success: false,
        error: error.message,
      })
    }

    if (error?.type === 'entity.too.large') {
      return response.status(413).json({
        success: false,
        error: 'Request body exceeds the 32 KB limit',
      })
    }

    console.error('Unhandled error:', error)
    response.status(500).json({
      success: false,
      error: 'Unexpected server error',
    })
  })

  return app
}
