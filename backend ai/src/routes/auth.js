import { createHash, timingSafeEqual } from 'node:crypto'
import { Router } from 'express'
import jwt from 'jsonwebtoken'
import { resolveJwtSecret } from '../config.js'
import { createVerifyToken } from '../middleware/auth.js'

export const DEMO_USER = Object.freeze({
  userId: process.env.DEMO_USER_ID || process.env.VITE_DEMO_USER_ID || 'demo',
  password: process.env.DEMO_PASSWORD || process.env.VITE_DEMO_PASSWORD || 'Demo@123',
})

function safeStringEqual(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string') return false
  const providedDigest = createHash('sha256').update(provided).digest()
  const expectedDigest = createHash('sha256').update(expected).digest()
  return timingSafeEqual(providedDigest, expectedDigest)
}

export function createAuthRouter({
  demoUser = DEMO_USER,
  secretProvider = () => resolveJwtSecret(),
  expiresIn = '7d',
} = {}) {
  const router = Router()
  const getSecret = typeof secretProvider === 'function' ? secretProvider : () => secretProvider
  const verifyToken = createVerifyToken(getSecret)

  router.post('/login', (req, res) => {
    const { userId, password } = req.body || {}
    const normalizedUserId = typeof userId === 'string' ? userId.trim() : ''

    if (!normalizedUserId || typeof password !== 'string' || !password) {
      return res.status(401).json({
        success: false,
        error: 'Enter both your demo User ID and password.',
      })
    }

    const validUser = safeStringEqual(normalizedUserId, demoUser.userId)
    const validPassword = safeStringEqual(password, demoUser.password)
    if (!validUser || !validPassword) {
      return res.status(401).json({
        success: false,
        error: 'Invalid User ID or password.',
      })
    }

    const token = jwt.sign(
      { sub: demoUser.userId, userId: demoUser.userId, role: 'learner' },
      getSecret(),
      { expiresIn }
    )

    return res.json({
      success: true,
      token,
      user: { userId: demoUser.userId },
    })
  })

  router.get('/me', verifyToken, (req, res) => {
    return res.json({
      success: true,
      user: { userId: req.user.userId },
    })
  })

  router.post('/logout', (_req, res) => {
    return res.json({ success: true })
  })

  return router
}

export const authRouter = createAuthRouter()
export default authRouter
