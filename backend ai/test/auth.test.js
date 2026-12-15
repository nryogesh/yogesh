import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import express from 'express'
import jwt from 'jsonwebtoken'
import { createApp, getAllowedOrigins } from '../src/app.js'
import { DEV_JWT_SECRET_FALLBACK, resolveJwtSecret } from '../src/config.js'
import { DEMO_USER } from '../src/routes/auth.js'

const TEST_SECRET = 'test-secret-for-auth-suite-at-least-32-chars'
const backendRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')

async function withAppServer(run, options = {}) {
  const okRouter = () => {
    const router = express.Router()
    router.all('/{*sub}', (_req, res) => res.json({ success: true, topics: [] }))
    router.all('/', (_req, res) => res.json({ success: true, topics: [] }))
    return router
  }

  const app = createApp({
    secretProvider: () => TEST_SECRET,
    routers: {
      healthRouter: okRouter(),
      curriculumRouter: okRouter(),
      chatRouter: okRouter(),
      hintsRouter: okRouter(),
      problemsRouter: okRouter(),
      submissionsRouter: okRouter(),
      ...options.routers,
    },
    ...options,
  })

  const server = createServer(app)
  await new Promise((resolveListen, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolveListen)
  })

  try {
    await run(`http://127.0.0.1:${server.address().port}`)
  } finally {
    const closed = new Promise((resolveClose, reject) => {
      server.close((error) => (error ? reject(error) : resolveClose()))
    })
    server.closeAllConnections()
    await closed
  }
}

test('resolveJwtSecret enforces a strong secret in production and allows fallback only outside production', () => {
  assert.equal(resolveJwtSecret({ NODE_ENV: 'development' }), DEV_JWT_SECRET_FALLBACK)
  assert.equal(resolveJwtSecret({ NODE_ENV: 'test', JWT_SECRET: 'custom-test-secret' }), 'custom-test-secret')

  assert.throws(
    () => resolveJwtSecret({ NODE_ENV: 'production' }),
    /JWT_SECRET must be set/i
  )
  assert.throws(
    () => resolveJwtSecret({ NODE_ENV: 'production', JWT_SECRET: DEV_JWT_SECRET_FALLBACK }),
    /JWT_SECRET must be set/i
  )
  assert.throws(
    () => resolveJwtSecret({ NODE_ENV: 'production', JWT_SECRET: 'too-short-secret' }),
    /JWT_SECRET must be set/i
  )

  const strongSecret = 'prod-strong-jwt-secret-0123456789abcdef'
  assert.equal(resolveJwtSecret({ NODE_ENV: 'production', JWT_SECRET: strongSecret }), strongSecret)
})

test('createApp fails fast in production when JWT_SECRET is missing', () => {
  const previousNodeEnv = process.env.NODE_ENV
  const previousJwtSecret = process.env.JWT_SECRET
  process.env.NODE_ENV = 'production'
  delete process.env.JWT_SECRET

  try {
    assert.throws(() => createApp(), /JWT_SECRET must be set/i)
  } finally {
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV = previousNodeEnv
    if (previousJwtSecret === undefined) delete process.env.JWT_SECRET
    else process.env.JWT_SECRET = previousJwtSecret
  }
})

test('getAllowedOrigins excludes wildcard and dev origins in production', () => {
  const prodOrigins = getAllowedOrigins({
    clientOrigin: 'https://tutor.example.com, *',
    port: 3000,
    nodeEnv: 'production',
  })
  assert.equal(prodOrigins.has('https://tutor.example.com'), true)
  assert.equal(prodOrigins.has('*'), false)
  assert.equal(prodOrigins.has('http://localhost:5173'), false)

  const devOrigins = getAllowedOrigins({
    clientOrigin: 'http://127.0.0.1:5173',
    port: 3000,
    nodeEnv: 'development',
  })
  assert.equal(devOrigins.has('http://localhost:5173'), true)
  assert.equal(devOrigins.has('http://127.0.0.1:5173'), true)
  assert.equal(devOrigins.has('http://localhost:3001'), true)
  assert.equal(devOrigins.has('http://127.0.0.1:3001'), true)
})

test('demo login issues a JWT for valid demo credentials and rejects invalid credentials with 401', async () => {
  await withAppServer(async (baseUrl) => {
    const valid = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: DEMO_USER.userId, password: DEMO_USER.password }),
    })
    const validData = await valid.json()
    assert.equal(valid.status, 200)
    assert.equal(validData.success, true)
    assert.equal(validData.user?.userId, 'demo')
    assert.equal(typeof validData.token, 'string')
    const decoded = jwt.verify(validData.token, TEST_SECRET)
    assert.equal(decoded.userId, 'demo')

    const wrongPassword = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'demo', password: 'wrong-password' }),
    })
    const wrongPasswordData = await wrongPassword.json()
    assert.equal(wrongPassword.status, 401)
    assert.equal(wrongPasswordData.success, false)
    assert.equal(wrongPasswordData.token, undefined)

    const emptyCreds = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: '', password: '' }),
    })
    assert.equal(emptyCreds.status, 401)
  })
})

test('protected routes enforce JWT validation while health and auth endpoints remain public', async () => {
  await withAppServer(async (baseUrl) => {
    const protectedEndpoints = [
      { method: 'GET', path: '/api/auth/me' },
      { method: 'GET', path: '/api/curriculum' },
      { method: 'POST', path: '/api/curriculum/progression', body: {} },
      { method: 'POST', path: '/api/chat', body: { message: 'hi' } },
      { method: 'POST', path: '/api/hints', body: { topic: 'Arrays' } },
      { method: 'POST', path: '/api/problems/generate', body: { topic: 'Arrays' } },
      { method: 'GET', path: '/api/submissions/pf-assignment-1' },
    ]

    const expiredToken = jwt.sign({ userId: 'demo' }, TEST_SECRET, { expiresIn: -10 })
    const wrongSecretToken = jwt.sign({ userId: 'demo' }, 'wrong-secret', { expiresIn: '1h' })

    for (const endpoint of protectedEndpoints) {
      const missingRes = await fetch(`${baseUrl}${endpoint.path}`, {
        method: endpoint.method,
        headers: endpoint.body ? { 'Content-Type': 'application/json' } : {},
        body: endpoint.body ? JSON.stringify(endpoint.body) : undefined,
      })
      assert.equal(missingRes.status, 401, `Expected 401 for missing token on ${endpoint.path}`)

      const invalidRes = await fetch(`${baseUrl}${endpoint.path}`, {
        method: endpoint.method,
        headers: {
          Authorization: `Bearer ${wrongSecretToken}`,
          ...(endpoint.body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: endpoint.body ? JSON.stringify(endpoint.body) : undefined,
      })
      assert.equal(invalidRes.status, 401, `Expected 401 for invalid token on ${endpoint.path}`)

      const expiredRes = await fetch(`${baseUrl}${endpoint.path}`, {
        method: endpoint.method,
        headers: {
          Authorization: `Bearer ${expiredToken}`,
          ...(endpoint.body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: endpoint.body ? JSON.stringify(endpoint.body) : undefined,
      })
      assert.equal(expiredRes.status, 401, `Expected 401 for expired token on ${endpoint.path}`)
      assert.equal((await expiredRes.json()).code, 'TOKEN_EXPIRED')
    }

    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: DEMO_USER.userId, password: DEMO_USER.password }),
    })
    const { token } = await loginRes.json()

    for (const endpoint of protectedEndpoints) {
      const authedRes = await fetch(`${baseUrl}${endpoint.path}`, {
        method: endpoint.method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(endpoint.body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: endpoint.body ? JSON.stringify(endpoint.body) : undefined,
      })
      assert.equal(authedRes.status, 200, `Expected 200 with valid token on ${endpoint.path}`)
    }

    const healthRes = await fetch(`${baseUrl}/api/health/ai`)
    assert.equal(healthRes.status, 200)

    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, { method: 'POST' })
    assert.equal(logoutRes.status, 200)
    assert.deepEqual(await logoutRes.json(), { success: true })
  })
})

test('CORS allows configured origin and rejects disallowed origins', async () => {
  await withAppServer(async (baseUrl) => {
    const allowed = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'http://127.0.0.1:5173' },
    })
    assert.equal(allowed.status, 200)
    assert.equal(allowed.headers.get('access-control-allow-origin'), 'http://127.0.0.1:5173')

    const blocked = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'https://evil.example' },
    })
    assert.equal(blocked.status, 403)
    assert.deepEqual(await blocked.json(), {
      success: false,
      error: 'Origin not allowed by CORS',
    })

    const preflight = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://127.0.0.1:3001',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'authorization,content-type',
      },
    })
    assert.equal(preflight.status, 204)
    assert.equal(preflight.headers.get('access-control-allow-origin'), 'http://127.0.0.1:3001')
    assert.match(preflight.headers.get('access-control-allow-methods'), /POST/)
    assert.match(preflight.headers.get('access-control-allow-headers'), /Authorization|Content-Type/i)
  })
})

test('backend server starts cleanly and serves health and login endpoints', async () => {
  const port = 3987 + Math.floor(Math.random() * 500)
  const child = spawn(process.execPath, ['server.js'], {
    cwd: backendRoot,
    env: {
      ...process.env,
      NODE_ENV: 'development',
      BACKEND_PORT: String(port),
      AI_PROVIDER: 'local',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })

  try {
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => { stdout += chunk.toString('utf8') })
    child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8') })

    await new Promise((resolveReady, rejectReady) => {
      const timeout = setTimeout(() => {
        rejectReady(new Error(`Server startup timed out. stdout=${stdout} stderr=${stderr}`))
      }, 6000)

      child.on('exit', (code) => {
        clearTimeout(timeout)
        rejectReady(new Error(`Server exited early with code ${code}. stderr=${stderr}`))
      })

      const check = () => {
        if (stdout.includes('Mentor AI backend listening')) {
          clearTimeout(timeout)
          resolveReady()
        } else {
          setTimeout(check, 50)
        }
      }
      check()
    })

    const healthRes = await fetch(`http://127.0.0.1:${port}/api/health`)
    assert.equal(healthRes.status, 200)

    const unauthCurriculum = await fetch(`http://127.0.0.1:${port}/api/curriculum`)
    assert.equal(unauthCurriculum.status, 401)

    const loginRes = await fetch(`http://127.0.0.1:${port}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: DEMO_USER.userId, password: DEMO_USER.password }),
    })
    const loginData = await loginRes.json()
    assert.equal(loginRes.status, 200)
    assert.equal(typeof loginData.token, 'string')

    const authedCurriculum = await fetch(`http://127.0.0.1:${port}/api/curriculum`, {
      headers: { Authorization: `Bearer ${loginData.token}` },
    })
    assert.equal(authedCurriculum.status, 200)
  } finally {
    child.kill('SIGTERM')
    await new Promise((resolveExit) => child.once('exit', resolveExit))
  }
})
