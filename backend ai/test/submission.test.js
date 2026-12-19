import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import test from 'node:test'
import { createJavaWorkerApp } from '../src/worker/java-execution-worker.js'
import { javaEvaluationCases } from '../src/data/evaluation-cases.js'
import { buildSubmissionInput, SubmissionInputError } from '../src/models/submission.js'
import { SubmissionService, SubmissionServiceError } from '../src/services/submission-service.js'

const passingResults = { status: 'completed', results: Array.from({ length: 6 }, () => ({ passed: true })) }
const makeResponse = (payload, ok = true) => ({ ok, text: async () => JSON.stringify(payload) })

test('submission validation rejects malformed and oversized source', () => {
  assert.throws(() => buildSubmissionInput({ assignmentId: 'pf-assignment-1', source: '' }), SubmissionInputError)
  assert.throws(() => buildSubmissionInput({ assignmentId: 'pf-assignment-1', source: 'x'.repeat(24001) }), SubmissionInputError)
  assert.deepEqual(buildSubmissionInput({ assignmentId: 'pf-assignment-1', source: 'class Solution {}' }), {
    assignmentId: 'pf-assignment-1',
    source: 'class Solution {}',
    language: 'java',
  })
})

test('passing evaluation checks samples and additional cases without returning fixtures', async () => {
  let workerRequest
  const service = new SubmissionService({
    sandboxUrl: 'https://sandbox.example.test/v1',
    sandboxToken: 'test-only-token',
    fetchImpl: async (url, options) => {
      workerRequest = { url: url.toString(), options, payload: JSON.parse(options.body) }
      return makeResponse(passingResults)
    },
  })

  const result = await service.evaluate({ assignmentId: 'pf-assignment-1', source: 'class Solution {}' })

  assert.equal(result.status, 'passed')
  assert.deepEqual(result.sampleTests, { passed: 2, total: 2 })
  assert.equal(result.additionalTestsPassed, true)
  assert.equal(workerRequest.url, 'https://sandbox.example.test/v1/evaluate')
  assert.equal(workerRequest.options.redirect, 'error')
  assert.equal(workerRequest.payload.testCases.length, 6)
  assert.ok(workerRequest.payload.testCases.some((testCase) => testCase.visibility === 'additional'))
  assert.equal(result.passedTests, 6)
  assert.equal(result.totalTests, 6)
  assert.match(workerRequest.options.headers.Authorization, /^Bearer /)
  assert.doesNotMatch(JSON.stringify(result), /referenceSolution|answerKey|hidden|values|expected/)
})

test('evaluation sends all registered sample and additional cases without returning fixture data', async () => {
  for (const [assignmentId, fixture] of Object.entries(javaEvaluationCases)) {
    let submittedCases
    const service = new SubmissionService({
      sandboxUrl: 'https://sandbox.example.test',
      sandboxToken: 'test-token',
      fetchImpl: async (_url, options) => {
        submittedCases = JSON.parse(options.body).testCases
        return makeResponse({
          status: 'completed',
          results: submittedCases.map(() => ({ passed: true })),
        })
      },
    })

    const result = await service.evaluate({ assignmentId, source: fixture.starterCode })
    const expectedTotal = fixture.samples.length + fixture.additional.length

    assert.equal(submittedCases.length, expectedTotal, `${assignmentId} should evaluate every fixture case`)
    assert.equal(result.totalTests, expectedTotal)
    assert.equal(result.passedTests, expectedTotal)
    assert.equal(result.sampleTests.total, fixture.samples.length)
    assert.doesNotMatch(JSON.stringify(result), /referenceSolution|answerKey|hidden|expected|values/)
  }
})

test('failed hidden checks return no case inputs or expected values', async () => {
  const service = new SubmissionService({
    sandboxUrl: 'https://sandbox.example.test',
    sandboxToken: 'test-token',
    fetchImpl: async () => makeResponse({
      status: 'completed',
      results: [{ passed: true }, { passed: true }, { passed: false }, { passed: true }, { passed: true }, { passed: true }],
    }),
  })

  const result = await service.evaluate({ assignmentId: 'pf-assignment-1', source: 'class Solution {}' })

  assert.equal(result.status, 'failed')
  assert.equal(result.sampleTests.passed, 2)
  assert.equal(result.additionalTestsPassed, false)
  assert.match(result.feedback, /additional checks failed/i)
  assert.doesNotMatch(JSON.stringify(result), /referenceSolution|answerKey|hidden|expected|values/)
})

test('compiler diagnostics are translated to safe feedback', async () => {
  const service = new SubmissionService({
    sandboxUrl: 'https://sandbox.example.test',
    sandboxToken: 'test-token',
    fetchImpl: async () => makeResponse({
      status: 'compile_error',
      diagnostics: [{ code: 'CANNOT_FIND_SYMBOL', line: 7, raw: 'private worker path /secret' }],
    }),
  })

  const result = await service.evaluate({ assignmentId: 'pf-assignment-1', source: 'class Solution {}' })

  assert.equal(result.status, 'compile_error')
  assert.equal(result.totalTests, 6)
  assert.equal(result.diagnostics[0].line, 7)
  assert.match(result.diagnostics[0].message, /cannot resolve/i)
  assert.doesNotMatch(JSON.stringify(result), /private worker path|secret/)
})

test('runtime errors and execution timeouts return bounded feedback', async () => {
  const runtimeService = new SubmissionService({
    sandboxUrl: 'https://sandbox.example.test',
    sandboxToken: 'test-token',
    fetchImpl: async () => makeResponse({ status: 'runtime_error', stderr: 'secret worker output' }),
  })
  const timeoutService = new SubmissionService({
    sandboxUrl: 'https://sandbox.example.test',
    sandboxToken: 'test-token',
    fetchImpl: async () => makeResponse({ status: 'timeout' }),
  })

  const runtime = await runtimeService.evaluate({ assignmentId: 'pf-assignment-1', source: 'class Solution {}' })
  const timeout = await timeoutService.evaluate({ assignmentId: 'pf-assignment-1', source: 'class Solution {}' })

  assert.equal(runtime.status, 'runtime_error')
  assert.doesNotMatch(JSON.stringify(runtime), /secret worker output/)
  assert.equal(timeout.status, 'time_limit_exceeded')
  assert.equal(timeout.totalTests, 6)
  assert.match(timeout.feedback, /time limit/i)
})

test('missing sandbox configuration and unconfigured assignments fail closed', async () => {
  const unconfiguredService = new SubmissionService({ fetchImpl: async () => assert.fail('worker should not be called') })
  await assert.rejects(
    unconfiguredService.evaluate({ assignmentId: 'pf-assignment-1', source: 'class Solution {}' }),
    (error) => error instanceof SubmissionServiceError && /JAVA_SANDBOX_URL/i.test(error.message)
  )

  const configuredService = new SubmissionService({ sandboxUrl: 'https://sandbox.example.test' })
  await assert.rejects(
    configuredService.evaluate({ assignmentId: 'arrays-assignment-2', source: 'class Solution {}' }),
    (error) => error instanceof SubmissionInputError && error.statusCode === 501
  )

  const missingTokenService = new SubmissionService({ sandboxUrl: 'http://127.0.0.1:3002' })
  await assert.rejects(
    missingTokenService.run({ assignmentId: 'pf-assignment-1', source: 'class Solution {}' }),
    (error) => error instanceof SubmissionServiceError && /same JAVA_SANDBOX_TOKEN/i.test(error.message)
  )
})

test('loopback worker availability checks public worker health', async () => {
  const availableService = new SubmissionService({
    sandboxUrl: 'http://127.0.0.1:3002',
    sandboxToken: 'test-worker-token',
    fetchImpl: async (url, options) => {
      assert.equal(url.toString(), 'http://127.0.0.1:3002/health')
      assert.equal(options.headers, undefined)
      return { ok: true, json: async () => ({ available: true }) }
    },
  })
  const unavailableService = new SubmissionService({
    sandboxUrl: 'http://127.0.0.1:3002',
    sandboxToken: 'test-worker-token',
    fetchImpl: async () => ({
      ok: false,
      status: 503,
      json: async () => ({ available: false, reason: 'docker_daemon_unavailable' }),
    }),
  })

  assert.equal(await availableService.isEvaluationAvailable('pf-assignment-1'), true)
  assert.equal(await unavailableService.isEvaluationAvailable('pf-assignment-1'), false)
  assert.equal(await availableService.isEvaluationAvailable('arrays-assignment-1'), true)
  assert.match((await unavailableService.getEvaluationStatus('pf-assignment-1')).message, /Docker Desktop is unavailable/i)
})

test('backend reaches the worker with its configured bearer token', async () => {
  const sharedToken = 'integration-worker-token-that-is-at-least-32-characters'
  let receivedSource = ''
  const app = createJavaWorkerApp({
    token: sharedToken,
    dockerCommand: async () => ({ exitCode: 0, stdout: 'Docker server', stderr: '', timedOut: false, failedToStart: false }),
    run: async (payload) => {
      receivedSource = payload.source
      return { status: 'completed', output: '15' }
    },
  })
  const server = createServer(app)
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))

  try {
    const url = `http://127.0.0.1:${server.address().port}`
    const service = new SubmissionService({
      sandboxUrl: url,
      sandboxToken: sharedToken,
    })
    const source = 'class Solution { public int sum(int[] values) { return 15; } }'

    const health = await fetch(`${url}/health`)
    assert.equal(health.status, 200)

    await assert.rejects(
      new SubmissionService({ sandboxUrl: url, sandboxToken: 'different-token-that-is-also-long-enough-123' })
        .run({ assignmentId: 'pf-assignment-1', source }),
      (error) => error instanceof SubmissionServiceError && /backend and worker use the same token/i.test(error.message)
    )

    const result = await service.run({ assignmentId: 'pf-assignment-1', source, customInput: '{"values":[3,5,7]}' })
    assert.equal(result.status, 'passed')
    assert.equal(result.output, '15')
    assert.equal(receivedSource, source)
  } finally {
    const closed = new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
    server.closeAllConnections()
    await closed
  }
})

test('loopback worker status distinguishes missing token and unreachable worker', async () => {
  const missingTokenService = new SubmissionService({
    sandboxUrl: 'http://127.0.0.1:3002',
    fetchImpl: async () => assert.fail('health endpoint must not be called without a token'),
  })
  const unreachableService = new SubmissionService({
    sandboxUrl: 'http://127.0.0.1:3002',
    sandboxToken: 'test-worker-token',
    fetchImpl: async () => { throw new Error('connection refused') },
  })

  assert.match((await missingTokenService.getEvaluationStatus('pf-assignment-1')).message, /JAVA_SANDBOX_TOKEN/i)
  assert.match((await unreachableService.getEvaluationStatus('pf-assignment-1')).message, /could not be reached/i)
})

test('remote sandbox requires HTTPS and bearer authentication', async () => {
  const insecureService = new SubmissionService({ sandboxUrl: 'http://sandbox.example.test' })
  const missingTokenService = new SubmissionService({ sandboxUrl: 'https://sandbox.example.test' })

  await assert.rejects(
    insecureService.evaluate({ assignmentId: 'pf-assignment-1', source: 'class Solution {}' }),
    (error) => error instanceof SubmissionServiceError && /HTTPS/i.test(error.message)
  )
  await assert.rejects(
    missingTokenService.evaluate({ assignmentId: 'pf-assignment-1', source: 'class Solution {}' }),
    (error) => error instanceof SubmissionServiceError && /bearer token/i.test(error.message)
  )
})

test('worker network timeout, rejection, and invalid results become service errors', async () => {
  const timeoutService = new SubmissionService({
    sandboxUrl: 'https://sandbox.example.test',
    sandboxToken: 'test-token',
    fetchImpl: async () => { const error = new Error('timed out'); error.name = 'TimeoutError'; throw error },
  })
  const rejectedService = new SubmissionService({
    sandboxUrl: 'https://sandbox.example.test',
    sandboxToken: 'test-token',
    fetchImpl: async () => makeResponse({}, false),
  })
  const invalidResultService = new SubmissionService({
    sandboxUrl: 'https://sandbox.example.test',
    sandboxToken: 'test-token',
    fetchImpl: async () => makeResponse({ status: 'completed', results: [{ passed: true }] }),
  })

  await assert.rejects(timeoutService.evaluate({ assignmentId: 'pf-assignment-1', source: 'class Solution {}' }), (error) => error.statusCode === 504)
  await assert.rejects(rejectedService.evaluate({ assignmentId: 'pf-assignment-1', source: 'class Solution {}' }), (error) => error.statusCode === 502)
  await assert.rejects(invalidResultService.evaluate({ assignmentId: 'pf-assignment-1', source: 'class Solution {}' }), (error) => error.statusCode === 502)
})

test('oversized worker responses are rejected', async () => {
  const service = new SubmissionService({
    sandboxUrl: 'https://sandbox.example.test',
    sandboxToken: 'test-token',
    fetchImpl: async () => ({ ok: true, text: async () => 'x'.repeat(32001) }),
  })

  await assert.rejects(
    service.evaluate({ assignmentId: 'pf-assignment-1', source: 'class Solution {}' }),
    (error) => error instanceof SubmissionServiceError && error.statusCode === 502 && /oversized response/i.test(error.message)
  )
})

test('concurrent submissions are capped', async () => {
  let releaseWorker
  const workerGate = new Promise((resolve) => { releaseWorker = resolve })
  const service = new SubmissionService({
    sandboxUrl: 'https://sandbox.example.test',
    sandboxToken: 'test-token',
    fetchImpl: async () => {
      await workerGate
      return makeResponse(passingResults)
    },
  })

  const activeRequests = Array.from({ length: 4 }, () => service.evaluate({ assignmentId: 'pf-assignment-1', source: 'class Solution {}' }))
  await assert.rejects(
    service.evaluate({ assignmentId: 'pf-assignment-1', source: 'class Solution {}' }),
    (error) => error instanceof SubmissionServiceError && error.statusCode === 503 && /busy/i.test(error.message)
  )

  releaseWorker()
  await Promise.all(activeRequests)
})