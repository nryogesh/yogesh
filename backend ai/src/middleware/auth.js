import jwt from 'jsonwebtoken'
import { resolveJwtSecret } from '../config.js'

export function extractBearerToken(authorizationHeader) {
  if (typeof authorizationHeader !== 'string') return ''
  const match = /^Bearer\s+(.+)$/i.exec(authorizationHeader.trim())
  return match ? match[1].trim() : ''
}

export function createVerifyToken(secretProvider = () => resolveJwtSecret()) {
  return function verifyToken(req, res, next) {
    const token = extractBearerToken(req.headers?.authorization)
    if (!token) {
      return res.status(401).json({
        success: false,
        error: 'Authentication required. Please log in.',
        code: 'MISSING_TOKEN',
      })
    }

    try {
      const secret = typeof secretProvider === 'function' ? secretProvider() : secretProvider
      const payload = jwt.verify(token, secret)
      req.user = {
        ...payload,
        userId: payload?.userId || payload?.sub || 'demo',
      }
      return next()
    } catch (error) {
      if (error?.name === 'TokenExpiredError') {
        return res.status(401).json({
          success: false,
          error: 'Your session has expired. Please log in again.',
          code: 'TOKEN_EXPIRED',
        })
      }

      return res.status(401).json({
        success: false,
        error: 'Invalid authentication token. Please log in again.',
        code: 'INVALID_TOKEN',
      })
    }
  }
}

export const verifyToken = createVerifyToken()
