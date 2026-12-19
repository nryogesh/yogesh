import express from 'express'
import { ProblemInputError } from '../models/problem.js'
import { ProblemService } from '../services/problem-service.js'
import { questionBank } from '../data/question-bank.js'

function createProblemsRouter(problemService = new ProblemService()) {
  const router = express.Router()

  router.get('/catalog', (_request, response) => {
    response.json({
      success: true,
      total: questionBank.length,
      normal: questionBank.filter((question) => question.difficulty === 'normal').length,
      easy: questionBank.filter((question) => question.difficulty === 'easy').length,
      medium: questionBank.filter((question) => question.difficulty === 'medium').length,
      hard: questionBank.filter((question) => question.difficulty === 'hard').length,
      topics: Object.groupBy
        ? Object.groupBy(questionBank, (question) => question.topicId)
        : questionBank.reduce((result, question) => {
            result[question.topicId] ||= []
            result[question.topicId].push(question)
            return result
          }, {}),
      questions: questionBank,
    })
  })

  router.post('/generate', async (request, response) => {
    try {
      const payload = request.body || {}
      const result = await problemService.generateProblem(payload)
      if (!result.success) {
        return response.status(503).json(result)
      }

      return response.json(result)
    } catch (error) {
      if (error instanceof ProblemInputError) {
        return response.status(400).json({
          success: false,
          error: error.message,
        })
      }

      console.error('Problem generation unavailable:', error?.code || 'GENERATION_ERROR')
      return response.status(503).json({
        success: false,
        error: 'Practice problem generation is temporarily unavailable. Please try again shortly.',
      })
    }
  })

  return router
}

export const problemsRouter = createProblemsRouter()
export { createProblemsRouter }
