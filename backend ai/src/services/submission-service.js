import { assignmentExtensions } from '../data/assignment-extensions.js'
import { javaEvaluationCases } from '../data/evaluation-cases.js'
import { dsaTopics } from '../data/topics.js'
import { buildSubmissionInput, SubmissionInputError } from '../models/submission.js'

const MAX_ACTIVE_EVALUATIONS = 4
const MAX_WORKER_RESPONSE_BYTES = 32000
const SUPPORTED_EVALUATION_ASSIGNMENTS = new Set(Object.keys(javaEvaluationCases))

function isLoopbackUrl(url = '') {
  try {
    const target = new URL(url)
    return ['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname)
  } catch {
    return false
  }
}

function getAssignmentsList() {
  const assignments = [
    ...dsaTopics.flatMap((topic) => (topic.status === 'published' ? topic.assignments : [])),
    ...Object.values(assignmentExtensions).flat(),
  ]
  const assignmentIds = new Set(assignments.map((assignment) => assignment.id))
  const fixtureAssignments = Object.entries(javaEvaluationCases)
    .filter(([assignmentId]) => !assignmentIds.has(assignmentId))
    .map(([id, fixture]) => ({
      id,
      title: fixture.title,
      topic: fixture.topic,
      difficulty: fixture.difficulty,
    }))

  return [...assignments, ...fixtureAssignments]
}

export class SubmissionServiceError extends Error {
  constructor(message, statusCode = 503) {
    super(message)
    this.statusCode = statusCode
  }
}

export class SubmissionService {
  constructor(config = {}) {
    this.activeEvaluations = 0
    this.maxActiveEvaluations = config.maxActiveEvaluations ?? MAX_ACTIVE_EVALUATIONS
    this.fetchImpl = config.fetchImpl ?? globalThis.fetch.bind(globalThis)
    this.sandboxUrl = config.sandboxUrl ?? process.env.JAVA_SANDBOX_URL ?? ''
    this.sandboxToken = config.sandboxToken ?? process.env.JAVA_SANDBOX_TOKEN ?? ''
  }

  getSandboxUrl() {
    return (this.sandboxUrl || '').trim()
  }

  getSandboxToken() {
    return (this.sandboxToken || '').trim()
  }

  async getEvaluationStatus(assignmentId) {
    const fixture = javaEvaluationCases[assignmentId]
    const isKnownAssignment = getAssignmentsList().some((assignment) => assignment.id === assignmentId)
    if (!isKnownAssignment || !fixture || !SUPPORTED_EVALUATION_ASSIGNMENTS.has(assignmentId)) {
      return { available: false, message: 'Automated evaluation is not available for this assignment yet.' }
    }

    const sandboxUrl = this.getSandboxUrl()
    if (!sandboxUrl) {
      return { available: false, message: 'Set JAVA_SANDBOX_URL to enable isolated evaluation.' }
    }

    if (isLoopbackUrl(sandboxUrl) && !this.getSandboxToken()) {
      return { available: false, message: 'JAVA_SANDBOX_TOKEN is required to use the local Java evaluation worker.' }
    }

    try {
      const response = await this.fetchImpl(`${sandboxUrl.replace(/\/$/, '')}/health`, {
        signal: typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
          ? AbortSignal.timeout(1500)
          : undefined,
        redirect: 'error',
      })

      if (!response || response.ok === false) {
        return {
          available: false,
          message: 'Docker Desktop is unavailable. Run `docker info` to confirm the Docker daemon is healthy before evaluating Java assignments.',
        }
      }

      const payload = await response.json()
      if (payload?.available === false) {
        return {
          available: false,
          message: 'Docker Desktop is unavailable. Run `docker info` to confirm the Docker daemon is healthy before evaluating Java assignments.',
        }
      }

      return {
        available: true,
        message: `Automated ${fixture.entrypoint ? 'Java 21' : 'language'} evaluation is ready.`,
      }
    } catch (error) {
      if (isLoopbackUrl(sandboxUrl)) {
        return {
          available: false,
          message: `The Java evaluation worker at ${sandboxUrl.replace(/\/$/, '')} could not be reached. Start Docker Desktop and the worker before evaluating Java assignments.`,
        }
      }

      return {
        available: false,
        message: 'The Java evaluation service could not be reached. Check the sandbox configuration and network connection.',
      }
    }
  }

  async isEvaluationAvailable(assignmentId) {
    return (await this.getEvaluationStatus(assignmentId)).available === true
  }

  async run(payload = {}) {
    const { assignmentId, source, language } = buildSubmissionInput(payload)
    const customInput = payload.customInput ?? null

    const assignmentExists = getAssignmentsList().some((assignment) => assignment.id === assignmentId)
    if (!assignmentExists) {
      throw new SubmissionInputError('Published assignment was not found', 404)
    }

    if (!javaEvaluationCases[assignmentId]) {
      throw new SubmissionInputError('Execution tests are not available for this assignment yet', 501)
    }
    if (language === 'java' && !SUPPORTED_EVALUATION_ASSIGNMENTS.has(assignmentId)) {
      throw new SubmissionInputError('Java evaluation tests are not available for this assignment yet', 501)
    }

    const sandboxUrl = this.getSandboxUrl()
    if (!sandboxUrl || !this.getSandboxToken()) {
      throw new SubmissionServiceError('Execution service unavailable. Set the same JAVA_SANDBOX_TOKEN for the backend and isolated worker, then start the worker.', 503)
    }
    if (sandboxUrl.startsWith('http://') && !isLoopbackUrl(sandboxUrl)) {
      throw new SubmissionServiceError('Remote Java execution requires HTTPS for secure transport.', 503)
    }

    try {
      const endpoint = language === 'java' ? '/run' : '/execute'
      const response = await this.fetchImpl(`${sandboxUrl.replace(/\/$/, '')}${endpoint}`, {
        method: 'POST',
        redirect: 'error',
        signal: typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
          ? AbortSignal.timeout(10000)
          : undefined,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.getSandboxToken()}`,
        },
        body: JSON.stringify(language === 'java' ? {
          assignmentId,
          language,
          entrypoint: javaEvaluationCases[assignmentId].entrypoint,
          methodName: javaEvaluationCases[assignmentId].methodName,
          source,
          customInput,
        } : {
          assignmentId,
          language,
          source,
          customInput,
        }),
      })
      if (!response || response.ok === false) {
        if (response?.status === 401) {
          throw new SubmissionServiceError('The worker rejected JAVA_SANDBOX_TOKEN. Ensure the backend and worker use the same token.', 502)
        }
        const errorText = await this.readWorkerError(response)
        throw new SubmissionServiceError(errorText || 'The Java execution service is unavailable.', response?.status || 502)
      }
      const body = await response.text()
      if (body.length > MAX_WORKER_RESPONSE_BYTES) {
        throw new SubmissionServiceError('The Java execution service returned an oversized response.', 502)
      }
      const result = JSON.parse(body)
      return this.normalizeRunResult(result, language)
    } catch (error) {
      if (error instanceof SubmissionServiceError) throw error
      if (error instanceof SyntaxError) throw new SubmissionServiceError('The Java execution service returned an invalid response.', 502)
      throw new SubmissionServiceError('The Java execution service could not be reached.', 502)
    }
  }

  async evaluate(payload = {}) {
    const { assignmentId, source, language } = buildSubmissionInput(payload)

    const assignmentExists = getAssignmentsList().some((assignment) => assignment.id === assignmentId)
    if (!assignmentExists) {
      throw new SubmissionInputError('Published assignment was not found', 404)
    }

    const fixture = javaEvaluationCases[assignmentId]
    if (!fixture || !SUPPORTED_EVALUATION_ASSIGNMENTS.has(assignmentId)) {
      throw new SubmissionInputError('Evaluation tests are not available for this assignment yet', 501)
    }

    const sandboxUrl = this.getSandboxUrl()
    if (!sandboxUrl) {
      throw new SubmissionServiceError('JAVA_SANDBOX_URL is not configured. Set JAVA_SANDBOX_URL to enable Java evaluation.', 503)
    }

    if (sandboxUrl.startsWith('http://') && !isLoopbackUrl(sandboxUrl)) {
      throw new SubmissionServiceError('Remote Java evaluation requires HTTPS for secure transport.', 503)
    }

    if (!this.getSandboxToken()) {
      throw new SubmissionServiceError('Remote Java evaluation requires a bearer token in JAVA_SANDBOX_TOKEN.', 503)
    }

    if (this.activeEvaluations >= this.maxActiveEvaluations) {
      throw new SubmissionServiceError('Java evaluation is busy. Please try again in a moment.', 503)
    }

    this.activeEvaluations += 1

    try {
      const sampleCases = Array.isArray(fixture.samples) ? fixture.samples : []
      const extraCases = Array.isArray(fixture.additional) ? fixture.additional : []
      const testCases = [
        ...sampleCases.map((item) => ({ ...item, visibility: 'sample' })),
        ...extraCases.map((item) => ({ ...item, visibility: 'additional' })),
      ]

      const response = await this.fetchImpl(`${sandboxUrl.replace(/\/$/, '')}/evaluate`, {
        method: 'POST',
        redirect: 'error',
        signal: typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
          ? AbortSignal.timeout(12000)
          : undefined,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.getSandboxToken()}`,
        },
        body: JSON.stringify({
          assignmentId,
          language: payload.language || 'java',
          entrypoint: fixture.entrypoint,
          methodName: fixture.methodName,
          source,
          testCases,
        }),
      })

      if (!response || response.ok === false) {
        if (response?.status === 503 || String(response?.status || '').includes('503')) {
          throw new SubmissionServiceError('Docker Desktop is unavailable. Run `docker info` to confirm the Docker daemon is healthy before evaluating Java assignments.', 503)
        }
        if (response?.status === 401) {
          throw new SubmissionServiceError('The worker rejected JAVA_SANDBOX_TOKEN. Ensure the backend and worker use the same token.', 502)
        }

        const errorText = await this.readWorkerError(response)
        if (String(errorText).match(/docker|daemon|unavailable/i)) {
          throw new SubmissionServiceError('Docker Desktop is unavailable. Run `docker info` to confirm the Docker daemon is healthy before evaluating Java assignments.', 503)
        }
        throw new SubmissionServiceError(
          errorText || 'The Java evaluation service is unavailable right now.',
          response?.status || 502,
        )
      }

      const body = await response.text()
      if (body.length > MAX_WORKER_RESPONSE_BYTES) {
        throw new SubmissionServiceError('The Java evaluation service returned an oversized response.', 502)
      }

      let payloadResult
      try {
        payloadResult = JSON.parse(body)
      } catch {
        throw new SubmissionServiceError('The Java evaluation service returned an invalid response.', 502)
      }

      return this.normalizeEvaluationResult(payloadResult, {
        language,
        sampleTestCount: sampleCases.length,
        totalTestCount: testCases.length,
      })
    } catch (error) {
      if (error instanceof SubmissionServiceError) {
        throw error
      }

      if (error?.name === 'TimeoutError') {
        throw new SubmissionServiceError('The Java evaluation service timed out while completing the request.', 504)
      }

      if (error instanceof TypeError) {
        throw new SubmissionServiceError('The Java evaluation service could not be reached. Check the sandbox URL and network connection.', 502)
      }

      throw new SubmissionServiceError(error?.message || 'The Java evaluation service failed unexpectedly.', error?.statusCode || 502)
    } finally {
      this.activeEvaluations = Math.max(0, this.activeEvaluations - 1)
    }
  }

  async readWorkerError(response) {
    if (!response) {
      return 'The Java evaluation service is unavailable right now.'
    }

    try {
      const payload = await response.json()
      return payload?.error || payload?.reason || payload?.message || `HTTP ${response.status || 'unknown'}`
    } catch {
      return `HTTP ${response.status || 'unknown'}`
    }
  }

  normalizeEvaluationResult(result, { language = 'java', sampleTestCount = 0, totalTestCount = 0 } = {}) {
    const languageName = { c: 'C', cpp: 'C++', java: 'Java', python: 'Python' }[language] || 'code'
    if (result?.status === 'compile_error') {
      const diagnostics = Array.isArray(result.diagnostics) ? result.diagnostics.slice(0, 3).map((entry) => ({
        line: Number(entry?.line) || 1,
        message: this.sanitizeCompilerMessage(entry, language),
      })) : []

      return {
        status: 'compile_error',
        passed: false,
        passedTests: 0,
        totalTests: totalTestCount,
        executionTimeMs: 0,
        results: [],
        diagnostics,
        feedback: `Compilation failed. Fix the ${languageName} errors and try again.`,
        message: `${languageName} compilation failed.`,
      }
    }

    if (result?.status === 'runtime_error') {
      return {
        status: 'runtime_error',
        passed: false,
        passedTests: 0,
        totalTests: totalTestCount,
        executionTimeMs: 0,
        results: [],
        feedback: `The ${languageName} program hit a runtime error. Check the edge cases and input handling in your solution.`,
        message: 'The program hit a runtime error.',
      }
    }

    if (result?.status === 'timeout' || result?.status === 'time_limit_exceeded') {
      return {
        status: 'time_limit_exceeded',
        passed: false,
        passedTests: 0,
        totalTests: totalTestCount,
        executionTimeMs: 8000,
        results: [],
        feedback: 'The solution exceeded the time limit during execution.',
        message: 'The solution exceeded the time limit.',
      }
    }

    if (result?.status === 'completed' || Array.isArray(result?.results)) {
      const allResults = Array.isArray(result.results) ? result.results : []
      if (allResults.length !== totalTestCount || totalTestCount < 1) {
        throw new SubmissionServiceError('The Java evaluation service returned an invalid result payload.', 502)
      }

      const sampleResults = allResults.slice(0, sampleTestCount)
      const extraResults = allResults.slice(sampleTestCount)
      const sampleTests = {
        passed: sampleResults.filter((item) => item?.passed === true).length,
        total: sampleResults.length,
      }
      const additionalTestsPassed = extraResults.length === 0 || extraResults.every((item) => item?.passed === true)
      const passed = (sampleTests.total === 0 || sampleTests.passed === sampleTests.total) && additionalTestsPassed

      return {
        status: passed ? 'passed' : 'failed',
        passed,
        passedTests: allResults.filter((item) => item?.passed === true).length,
        totalTests: allResults.length,
        executionTimeMs: Number.isFinite(result.executionTimeMs) ? result.executionTimeMs : 0,
        results: allResults.map((item, index) => ({
          passed: item?.passed === true,
          testNumber: index + 1,
        })),
        sampleTests,
        additionalTestsPassed,
        feedback: passed
          ? 'All visible checks passed.'
          : (sampleTests.passed === sampleTests.total ? 'Some additional checks failed. Review your method for edge cases.' : 'The sample checks failed. Re-check your core logic and output format.'),
        message: passed ? 'All checks passed.' : 'One or more checks failed.',
      }
    }

    throw new SubmissionServiceError('The Java evaluation service returned an invalid result payload.', 502)
  }

  normalizeRunResult(result, language = 'java') {
    const languageName = { c: 'C', cpp: 'C++', java: 'Java', python: 'Python' }[language] || 'code'
    if (result?.status === 'compile_error') {
      const diagnostics = Array.isArray(result.diagnostics) ? result.diagnostics.slice(0, 3).map((entry) => ({
        line: Number(entry?.line) || null,
        message: this.sanitizeCompilerMessage(entry, language),
      })) : []
      return {
        status: 'compile_error',
        passed: false,
        passedTests: 0,
        totalTests: 0,
        executionTimeMs: 0,
        results: [],
        output: '',
        diagnostics,
        feedback: `Compilation failed. Fix the highlighted ${languageName} errors and try again.`,
        message: 'Compilation failed.',
      }
    }
    if (result?.status === 'runtime_error') {
      return {
        status: 'runtime_error',
        passed: false,
        passedTests: 0,
        totalTests: 0,
        executionTimeMs: 0,
        results: [],
        output: '',
        feedback: 'The program hit a runtime error.',
        message: 'Runtime error.',
      }
    }
    if (result?.status === 'timeout' || result?.status === 'time_limit_exceeded') {
      return {
        status: 'time_limit_exceeded',
        passed: false,
        passedTests: 0,
        totalTests: 0,
        executionTimeMs: 8000,
        results: [],
        output: '',
        feedback: 'The solution exceeded the time limit.',
        message: 'Time limit exceeded.',
      }
    }
    if (result?.status === 'completed' || result?.status === 'passed') {
      return {
        status: 'passed',
        passed: true,
        passedTests: 1,
        totalTests: 1,
        executionTimeMs: Number.isFinite(result.executionTimeMs) ? result.executionTimeMs : 0,
        results: [],
        output: typeof result.output === 'string' ? result.output.slice(0, 16000) : '',
        feedback: 'The program executed successfully.',
        message: 'Execution completed.',
      }
    }
    throw new SubmissionServiceError('The Java execution service returned an invalid response.', 502)
  }

  sanitizeCompilerMessage(entry = {}, language = 'java') {
    const code = String(entry.code || '')
    const message = String(entry.message || entry.raw || 'A compile error was found in the Java source.')
    const languageName = { c: 'C', cpp: 'C++', java: 'Java', python: 'Python' }[language] || 'source'

    if (language === 'java' && (/CANNOT_FIND_SYMBOL|cannot resolve/i.test(code) || /cannot resolve|symbol/i.test(message))) {
      return 'This source cannot resolve a symbol. Check the method names, imports, and variable scope.'
    }

    if (language === 'java' && (/MISMATCHED|incompatible|illegal start of expression|bad operand/i.test(code) || /incompatible|illegal|mismatched|bad operand/i.test(message))) {
      return 'This source has a Java type or syntax issue. Check the method signature and value types.'
    }

    return `A compile error was found in the ${languageName} source. Check the syntax and required program interface.`
  }
}

export function getJavaSubmissionStarter(assignmentId) {
  const fixture = javaEvaluationCases[assignmentId]
  if (!fixture?.starterCode) return null

  const methodName = fixture.methodName
  const methodPattern = new RegExp(`public\\s+([\\w.<>, ?\\[\\]]+)\\s+${methodName}\\s*\\(([^)]*)\\)\\s*\\{`)
  const method = methodPattern.exec(fixture.starterCode)
  if (!method) {
    throw new SubmissionServiceError(`Could not create a safe starter template for ${assignmentId}.`, 500)
  }


  const returnType = method[1].trim()
  const imports = fixture.starterCode
    .split(/\r?\n/)
    .filter((line) => /^\s*import\s+[^;]+;\s*$/.test(line))
  const defaultReturn = {
    boolean: 'return false;',
    byte: 'return 0;',
    short: 'return 0;',
    int: 'return 0;',
    long: 'return 0L;',
    float: 'return 0.0f;',
    double: 'return 0.0;',
    char: "return '\\0';",
  }[returnType]
  const body = returnType === 'void'
    ? '// TODO: implement this method.'
    : `// TODO: implement this method.\n        ${defaultReturn || 'return null;'}`

  return `${imports.length ? `${imports.join('\n')}\n\n` : ''}class Solution {\n    public ${returnType} ${methodName}(${method[2]}) {\n        ${body}\n    }\n}`
}

export function getLanguageSubmissionStarter(assignmentId, language) {
  const fixture = javaEvaluationCases[assignmentId]
  if (!fixture?.methodName) return null

  const sampleInput = fixture.samples?.[0]?.input || {}
  const arrayKeys = Object.entries(sampleInput)
    .filter(([, value]) => Array.isArray(value))
    .map(([key]) => key)
  const stringKeys = Object.entries(sampleInput)
    .filter(([, value]) => typeof value === 'string')
    .map(([key]) => key)
  const integerKeys = Object.entries(sampleInput)
    .filter(([, value]) => Number.isInteger(value))
    .map(([key]) => key)

  if (language === 'c') {
    const declarations = [
      ...arrayKeys.map((key) => `int ${key}_count = 0;`),
      ...integerKeys.map((key) => `int ${key} = 0;`),
      ...stringKeys.map((key) => `char ${key}[4096];`),
    ].join('\n    ')
    const reads = [
      ...arrayKeys.map((key) => `if (scanf("%d", &${key}_count) != 1) return 0;\n    int ${key}[${key}_count + 1];\n    for (int i = 0; i < ${key}_count; i++) scanf("%d", &${key}[i]);`),
      ...integerKeys.map((key) => `if (scanf("%d", &${key}) != 1) return 0;`),
      ...stringKeys.map((key) => `scanf(" %[^\n]", ${key});`),
    ].join('\n    ')
    return `#include <stdio.h>\n\nint main(void) {\n    ${declarations}\n    ${reads}\n\n    // TODO: implement ${fixture.methodName} and print the result.\n    return 0;\n}`
  }

  if (language === 'cpp') {
    const declarations = [
      ...arrayKeys.map((key) => `int ${key}_count = 0;`),
      ...integerKeys.map((key) => `int ${key} = 0;`),
      ...stringKeys.map((key) => `string ${key};`),
    ].join('\n    ')
    const reads = [
      ...arrayKeys.map((key) => `if (!(cin >> ${key}_count)) return 0;\n    vector<int> ${key}(${key}_count);\n    for (int &value : ${key}) cin >> value;`),
      ...integerKeys.map((key) => `if (!(cin >> ${key})) return 0;`),
      ...stringKeys.map((key) => `getline(cin >> ws, ${key});`),
    ].join('\n    ')
    return `#include <iostream>\n#include <string>\n#include <vector>\nusing namespace std;\n\nint main() {\n    ${declarations}\n    ${reads}\n\n    // TODO: implement ${fixture.methodName} and print the result.\n    return 0;\n}`
  }

  if (language === 'python') {
    const arrayReads = arrayKeys.map((key) => `${key}_count = int(lines.pop(0)); ${key} = list(map(int, lines.pop(0).split()))[:${key}_count]`).join('\n')
    const integerReads = integerKeys.map((key) => `${key} = int(lines.pop(0))`).join('\n')
    const stringReads = stringKeys.map((key) => `${key} = lines.pop(0)`).join('\n')
    const reads = [arrayReads, integerReads, stringReads].filter(Boolean).join('\n')
    return `import sys\n\nlines = sys.stdin.read().splitlines()\n${reads}\n\n# TODO: implement ${fixture.methodName} and print the result.\n`
  }

  return null
}

export function getJavaSubmissionSolution(assignmentId) {
  return javaEvaluationCases[assignmentId]?.starterCode || null
}