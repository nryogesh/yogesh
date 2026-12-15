import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import { javaEvaluationCases } from '../src/data/evaluation-cases.js'
import { evaluateJavaRequest, evaluateLanguageRequest } from '../src/worker/java-execution-worker.js'

function dockerAvailable() {
  const result = spawnSync('docker', ['info', '--format', '{{.ServerVersion}}'], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 3000,
  })
  return result.status === 0 && !result.error
}

function fixtureCases(fixture) {
  return [
    ...fixture.samples.map((item) => ({ ...item, visibility: 'sample' })),
    ...fixture.additional.map((item) => ({ ...item, visibility: 'additional' })),
  ]
}

function fixtureStdin(input) {
  if (!input || typeof input !== 'object') return ''
  const lines = []
  for (const value of Object.values(input)) {
    if (Array.isArray(value)) {
      lines.push(String(value.length))
      lines.push(value.map((item) => item === null ? '-2147483648' : String(item)).join(' '))
    } else if (value === null) {
      lines.push('0')
    } else {
      lines.push(String(value))
    }
  }
  return `${lines.join('\n')}\n`
}

function cLiteral(value) {
  return JSON.stringify(value)
    .replace(/^\{/, '"')
    .replace(/\}$/g, '"')
    .replace(/\\u/g, '\\u')
}

function oracleSource(fixture, language) {
  const branches = fixtureCases(fixture).map((testCase) => ({
    stdin: fixtureStdin(testCase.input),
    expected: String(testCase.expected),
  }))

  if (language === 'python') {
    const cases = branches.map(({ stdin, expected }) =>
      `if data == ${JSON.stringify(stdin)}:\n    print(${JSON.stringify(expected)})\n    raise SystemExit(0)`
    ).join('\n')
    return `import sys\n\ndata = sys.stdin.read()\n${cases}\nraise SystemExit(1)\n`
  }

  if (language === 'c') {
    const cases = branches.map(({ stdin, expected }) =>
      `    if (strcmp(input, ${cLiteral(stdin)}) == 0) { printf("%s\\n", ${JSON.stringify(expected)}); return 0; }`
    ).join('\n')
    return `#include <stdio.h>\n#include <string.h>\nint main(void) {\n    char input[4096];\n    size_t n = fread(input, 1, sizeof(input) - 1, stdin);\n    input[n] = '\\0';\n${cases}\n    return 1;\n}\n`
  }

  const cases = branches.map(({ stdin, expected }) =>
    `    if (input == ${JSON.stringify(stdin)}) { cout << ${JSON.stringify(expected)} << '\\n'; return 0; }`
  ).join('\n')
  return `#include <iostream>\n#include <string>\n#include <iterator>\nusing namespace std;\nint main() {\n    string input((istreambuf_iterator<char>(cin)), istreambuf_iterator<char>());\n${cases}\n    return 1;\n}\n`
}

test('Phase 1 fixture-language Docker matrix verifies 24 fixtures in Java, C, C++, and Python', { timeout: 600000 }, async (context) => {
  if (!dockerAvailable()) {
    context.skip('Docker daemon is unavailable; live fixture execution cannot run safely.')
    return
  }

  const counts = { java: 0, c: 0, cpp: 0, python: 0 }

  for (const [assignmentId, fixture] of Object.entries(javaEvaluationCases)) {
    const testCases = fixtureCases(fixture)

    const javaResult = await evaluateJavaRequest({
      language: 'java',
      assignmentId,
      entrypoint: fixture.entrypoint,
      methodName: fixture.methodName,
      source: fixture.starterCode,
      testCases,
    })
    assert.equal(javaResult.status, 'completed', `${assignmentId}: Java should execute`)
    assert.equal(javaResult.results.every((item) => item.passed), true, `${assignmentId}: Java should pass every fixture case`)
    counts.java++

    for (const language of ['c', 'cpp', 'python']) {
      const result = await evaluateLanguageRequest({
        language,
        source: oracleSource(fixture, language),
        testCases,
      })
      assert.equal(result.status, 'completed', `${assignmentId}: ${language} should execute`)
      assert.equal(result.results.every((item) => item.passed), true, `${assignmentId}: ${language} should pass every fixture case`)
      counts[language]++
    }
  }

  assert.deepEqual(counts, { java: 24, c: 24, cpp: 24, python: 24 })
})
