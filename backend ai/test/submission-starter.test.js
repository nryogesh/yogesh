import assert from 'node:assert/strict'
import test from 'node:test'
import { javaEvaluationCases } from '../src/data/evaluation-cases.js'
import { getJavaSubmissionStarter, getLanguageSubmissionStarter } from '../src/services/submission-service.js'

test('every supported Java assignment receives an unfinished, signature-preserving starter', () => {
  for (const [assignmentId, fixture] of Object.entries(javaEvaluationCases)) {
    const starter = getJavaSubmissionStarter(assignmentId)
    assert.match(starter, /TODO: implement this method/, assignmentId)
    assert.match(starter, new RegExp(`\\b${fixture.methodName}\\s*\\(`), assignmentId)
    assert.notEqual(starter, fixture.starterCode, assignmentId)
  }
})

test('C, C++, and Python starters expose the fixture stdin contract', () => {
  for (const [assignmentId, fixture] of Object.entries(javaEvaluationCases)) {
    for (const language of ['c', 'cpp', 'python']) {
      const starter = getLanguageSubmissionStarter(assignmentId, language)
      assert.ok(starter, `${assignmentId} should have a ${language} starter`)
      assert.match(starter, /TODO: implement/, `${assignmentId} ${language}`)
      assert.match(starter, new RegExp(fixture.methodName), `${assignmentId} ${language}`)
    }
  }

  const cStarter = getLanguageSubmissionStarter('pf-assignment-1', 'c')
  assert.match(cStarter, /int values_count/)
  assert.match(cStarter, /scanf/)

  const cppStarter = getLanguageSubmissionStarter('searching-assignment-1', 'cpp')
  assert.match(cppStarter, /vector<int> values/)
  assert.match(cppStarter, /int target/)

  const pythonStarter = getLanguageSubmissionStarter('strings-assignment-1', 'python')
  assert.match(pythonStarter, /s = lines\.pop/)
})
