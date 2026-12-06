import assert from 'node:assert/strict'
import test from 'node:test'
import {
  AuthenticationError,
  buildAuthHeaders,
  fetchCurriculum,
  loginWithDemoCredentials,
  logoutDemoSession,
  postChat,
} from './api.js'
import {
  clearLearnerProfile,
  createDefaultDemoProfile,
  getAuthToken,
  hasValidAuthSession,
  isJwtExpired,
  loadLearnerProfile,
  saveAuthToken,
} from './learner-profile.js'

function createJwt(payload) {
  const encode = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url')
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(payload)}.signature`
}

async function withBrowserMocks(run) {
  const storageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const windowDesc = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const fetchDesc = Object.getOwnPropertyDescriptor(globalThis, 'fetch')
  const store = new Map()
  const events = []

  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key) => (store.has(key) ? store.get(key) : null),
      setItem: (key, value) => store.set(key, String(value)),
      removeItem: (key) => store.delete(key),
    },
  })

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      dispatchEvent: (event) => events.push(event.type),
      addEventListener: () => {},
      removeEventListener: () => {},
    },
  })

  try {
    return await run({ store, events })
  } finally {
    if (storageDesc) Object.defineProperty(globalThis, 'localStorage', storageDesc)
    else delete globalThis.localStorage
    if (windowDesc) Object.defineProperty(globalThis, 'window', windowDesc)
    else delete globalThis.window
    if (fetchDesc) Object.defineProperty(globalThis, 'fetch', fetchDesc)
    else delete globalThis.fetch
  }
}

test('token storage persists valid tokens across refreshes and rejects expired or malformed tokens', () => {
  withBrowserMocks(() => {
    const validToken = createJwt({ userId: 'demo', exp: Math.floor(Date.now() / 1000) + 3600 })
    const expiredToken = createJwt({ userId: 'demo', exp: Math.floor(Date.now() / 1000) - 60 })

    assert.equal(isJwtExpired(validToken), false)
    assert.equal(isJwtExpired(expiredToken), true)
    assert.equal(isJwtExpired('not-a-jwt'), true)

    assert.throws(() => saveAuthToken(expiredToken), /valid authentication token/i)

    saveAuthToken(validToken)
    createDefaultDemoProfile('Alex Rivers')
    assert.equal(getAuthToken(), validToken)
    assert.equal(hasValidAuthSession(), true)

    // Simulate expired token remaining in localStorage upon page refresh
    globalThis.localStorage.setItem('dsa-mentor-auth-token', expiredToken)
    assert.equal(getAuthToken(), null)
    assert.equal(hasValidAuthSession(), false)

    clearLearnerProfile()
    assert.equal(loadLearnerProfile(), null)
  })
})

test('buildAuthHeaders adds Bearer token while preserving custom headers', () => {
  const headers = buildAuthHeaders({ 'Content-Type': 'application/json', 'X-Trace': 'abc' }, 'tok-123')
  assert.deepEqual(headers, {
    'Content-Type': 'application/json',
    'X-Trace': 'abc',
    Authorization: 'Bearer tok-123',
  })

  const preserved = buildAuthHeaders({ Authorization: 'Bearer custom' }, 'tok-123')
  assert.equal(preserved.Authorization, 'Bearer custom')
})

test('loginWithDemoCredentials sends credentials to backend and handles valid and invalid responses', async () => {
  await withBrowserMocks(async () => {
    const validToken = createJwt({ userId: 'demo', exp: Math.floor(Date.now() / 1000) + 3600 })
    const calls = []

    globalThis.fetch = async (url, options) => {
      calls.push({ url, options })
      const body = JSON.parse(options.body)
      if (body.userId === 'demo' && body.password === 'Demo@123') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, token: validToken, user: { userId: 'demo' } }),
        }
      }
      return {
        ok: false,
        status: 401,
        json: async () => ({ success: false, error: 'Invalid User ID or password.' }),
      }
    }

    const result = await loginWithDemoCredentials({ userId: ' demo ', password: 'Demo@123' })
    assert.equal(result.token, validToken)
    assert.equal(calls[0].url, '/api/auth/login')
    assert.equal(JSON.parse(calls[0].options.body).userId, 'demo')

    await assert.rejects(
      loginWithDemoCredentials({ userId: 'demo', password: 'wrong' }),
      { message: 'Invalid User ID or password.' }
    )
  })
})

test('protected API requests attach Authorization header and clear session on 401', async () => {
  await withBrowserMocks(async () => {
    const validToken = createJwt({ userId: 'demo', exp: Math.floor(Date.now() / 1000) + 3600 })
    saveAuthToken(validToken)
    createDefaultDemoProfile('Alex Rivers')

    const seenHeaders = []
    let statusToReturn = 200
    globalThis.fetch = async (_url, options) => {
      seenHeaders.push(options.headers)
      if (statusToReturn === 401) {
        return {
          ok: false,
          status: 401,
          clone() { return this },
          json: async () => ({ success: false, error: 'Your session has expired. Please log in again.' }),
        }
      }
      return {
        ok: true,
        status: 200,
        clone() { return this },
        json: async () => ({ success: true, topics: [] }),
      }
    }

    await fetchCurriculum()
    assert.equal(seenHeaders[0].Authorization, `Bearer ${validToken}`)

    statusToReturn = 401
    await assert.rejects(
      postChat('Explain binary search', { topic: 'Binary Search' }),
      AuthenticationError
    )
    assert.equal(seenHeaders[1]['Content-Type'], 'application/json')
    assert.equal(seenHeaders[1].Authorization, `Bearer ${validToken}`)
    assert.equal(getAuthToken(), null)
    assert.equal(loadLearnerProfile(), null)
  })
})

test('logoutDemoSession clears stored token and profile and calls backend logout', async () => {
  await withBrowserMocks(async () => {
    const validToken = createJwt({ userId: 'demo', exp: Math.floor(Date.now() / 1000) + 3600 })
    saveAuthToken(validToken)
    createDefaultDemoProfile('Alex Rivers')

    let logoutCalledWith = null
    globalThis.fetch = async (url, options) => {
      logoutCalledWith = { url, options }
      return { ok: true, status: 200, json: async () => ({ success: true }) }
    }

    await logoutDemoSession()
    assert.equal(logoutCalledWith.url, '/api/auth/logout')
    assert.equal(logoutCalledWith.options.method, 'POST')
    assert.equal(logoutCalledWith.options.headers.Authorization, `Bearer ${validToken}`)
    assert.equal(getAuthToken(), null)
    assert.equal(loadLearnerProfile(), null)
    assert.equal(hasValidAuthSession(), false)
  })
})
