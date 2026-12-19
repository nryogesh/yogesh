import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import test from 'node:test'
import express from 'express'
import { questionBank, TOPIC_QUESTION_VARIANTS } from '../src/data/question-bank.js'
import { problemsRouter } from '../src/routes/problems.js'

test('question bank contains exactly 19 questions for every existing topic', () => {
  assert.equal(Object.keys(TOPIC_QUESTION_VARIANTS).length, 19)
  assert.equal(questionBank.length, 361)

  for (const [topicId, variants] of Object.entries(TOPIC_QUESTION_VARIANTS)) {
    const questions = questionBank.filter((question) => question.topicId === topicId)
    assert.equal(questions.length, 19, topicId)
    assert.equal(questions.filter((question) => question.difficulty === 'normal').length, 10, topicId)
    assert.equal(questions.filter((question) => question.difficulty === 'easy').length, 3, topicId)
    assert.equal(questions.filter((question) => question.difficulty === 'medium').length, 3, topicId)
    assert.equal(questions.filter((question) => question.difficulty === 'hard').length, 3, topicId)
  }
})

test('every catalog question includes the required learning and execution metadata', () => {
  for (const question of questionBank) {
    assert.ok(question.id)
    assert.ok(question.title)
    assert.ok(question.topic)
    assert.ok(question.pattern)
    assert.ok(question.statement)
    assert.ok(question.inputDescription)
    assert.ok(question.outputDescription)
    assert.ok(question.examples.length > 0)
    assert.ok(question.constraints.length > 0)
    assert.ok(question.hints.length >= 3)
    assert.ok(question.approach)
    assert.ok(question.timeComplexity)
    assert.ok(question.spaceComplexity)
    assert.deepEqual(Object.keys(question.starterCode).sort(), ['c', 'cpp', 'java', 'python'])
    assert.ok(question.testCases.length > 0)
    assert.ok(question.hiddenTestCases.length > 0)
    assert.ok(question.visualizer)
  }
})

test('practice catalog API returns the complete 361-question inventory', async () => {
  const app = express()
  app.use('/', problemsRouter)
  const server = createServer(app)
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })

  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/catalog`)
    const payload = await response.json()
    assert.equal(response.status, 200)
    assert.equal(payload.success, true)
    assert.equal(payload.total, 361)
    assert.equal(payload.normal, 190)
    assert.equal(payload.easy, 57)
    assert.equal(payload.medium, 57)
    assert.equal(payload.hard, 57)
    assert.equal(payload.questions.length, 361)
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
})
