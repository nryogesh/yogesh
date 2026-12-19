import { questionBank, TOPIC_QUESTION_VARIANTS } from '../backend ai/src/data/question-bank.js'

const requiredFields = ['id', 'title', 'topic', 'topicId', 'pattern', 'difficulty', 'statement', 'examples', 'constraints', 'hints', 'timeComplexity', 'spaceComplexity', 'starterCode', 'testCases', 'hiddenTestCases', 'visualizer']
const ids = new Set()
const failures = []

for (const [topicId, _variants] of Object.entries(TOPIC_QUESTION_VARIANTS)) {
  const questions = questionBank.filter((question) => question.topicId === topicId)
  const counts = {
    normal: questions.filter((question) => question.difficulty === 'normal').length,
    easy: questions.filter((question) => question.difficulty === 'easy').length,
    medium: questions.filter((question) => question.difficulty === 'medium').length,
    hard: questions.filter((question) => question.difficulty === 'hard').length,
  }

  if (questions.length !== 19) failures.push(`${topicId}: expected 19 questions, found ${questions.length}`)
  if (counts.normal !== 10 || counts.easy !== 3 || counts.medium !== 3 || counts.hard !== 3) {
    failures.push(`${topicId}: distribution normal=${counts.normal}, easy=${counts.easy}, medium=${counts.medium}, hard=${counts.hard}`)
  }

  for (const question of questions) {
    if (ids.has(question.id)) failures.push(`${question.id}: duplicate ID`)
    ids.add(question.id)

    for (const field of requiredFields) {
      const value = question[field]
      if (value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0)) {
        failures.push(`${question.id}: missing ${field}`)
      }
    }

    if (!question.examples?.length) failures.push(`${question.id}: missing examples`)
    if (!question.testCases?.length) failures.push(`${question.id}: missing test cases`)
    if (!question.hints || question.hints.length < 3) failures.push(`${question.id}: missing progressive hints`)
    if (!question.visualizer) failures.push(`${question.id}: missing visualizer`)
  }
}

if (failures.length) {
  console.error(`Question bank validation failed (${failures.length} issues):`)
  for (const failure of failures) console.error(`- ${failure}`)
  process.exit(1)
}

console.log(`Question bank validation passed: ${questionBank.length} questions across ${Object.keys(TOPIC_QUESTION_VARIANTS).length} topics/patterns.`)
