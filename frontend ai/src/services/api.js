import { clearLearnerProfile, getAuthToken } from './learner-profile.js'
import { readTutorChatResponse } from './tutor-chat-response.js'

const configuredEnvironment = import.meta.env || {}
const API_BASE_URL = configuredEnvironment.VITE_API_URL || ''

export class AuthenticationError extends Error {
  constructor(message = 'Your session has expired. Please log in again.') {
    super(message)
    this.name = 'AuthenticationError'
    this.status = 401
  }
}

export function buildAuthHeaders(customHeaders = {}, token = getAuthToken()) {
  const headers = { ...customHeaders }
  const hasAuthorization = Object.keys(headers).some((key) => key.toLowerCase() === 'authorization')
  if (token && !hasAuthorization) {
    headers.Authorization = `Bearer ${token}`
  }
  return headers
}

async function apiFetch(path, options = {}, { handleUnauthorized = true } = {}) {
  const token = getAuthToken()
  const headers = buildAuthHeaders(options.headers, token)
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers,
  })

  if (handleUnauthorized && response.status === 401) {
    const data = await response.clone().json().catch(() => null)
    clearLearnerProfile()
    throw new AuthenticationError(data?.error || 'Your session has expired. Please log in again.')
  }

  return response
}

export async function loginWithDemoCredentials({ userId, password }) {
  let response
  try {
    response = await fetch(`${API_BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: String(userId ?? '').trim(), password }),
    })
  } catch {
    throw new Error('Could not reach the authentication server. Please verify the backend is running.')
  }

  const data = await response.json().catch(() => null)
  if (!response.ok || data?.success !== true || typeof data.token !== 'string') {
    throw new Error(data?.error || 'The User ID or password is incorrect.')
  }

  return data
}

export async function verifyAuthSession() {
  const response = await apiFetch('/api/auth/me')
  const data = await response.json().catch(() => null)

  if (!response.ok || data?.success !== true) {
    throw new Error(data?.error || 'Could not verify authentication session')
  }

  return data
}

export async function logoutDemoSession() {
  const token = getAuthToken()
  clearLearnerProfile()

  if (!token) return
  try {
    await fetch(`${API_BASE_URL}/api/auth/logout`, {
      method: 'POST',
      headers: buildAuthHeaders({}, token),
    })
  } catch {
    // Local session is already cleared; network failure during logout notification is non-fatal.
  }
}

export async function fetchCurriculum(progress) {
  const response = progress
    ? await apiFetch('/api/curriculum/progression', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(progress),
    })
    : await apiFetch('/api/curriculum')
  const data = await response.json().catch(() => null)

  if (!response.ok || data?.success !== true || !Array.isArray(data.topics)) {
    throw new Error(data?.error || 'Could not load the curriculum')
  }

  return data.topics
}

export async function submitCurriculumQuiz({ topicId, quizId, answers, progress }) {
  const response = await apiFetch('/api/curriculum/quiz/submit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ topicId, quizId, answers, progress }),
  })
  const data = await response.json().catch(() => null)

  if (!response.ok || data?.success !== true) {
    throw new Error(data?.error || 'Could not submit the knowledge check')
  }

  return data
}

export async function fetchSubmissionStarter(assignmentId) {
  const response = await apiFetch(`/api/submissions/${encodeURIComponent(assignmentId)}`)
  const data = await response.json().catch(() => null)

  if (!response.ok || data?.success !== true) {
    throw new Error(data?.error || 'Could not load the Java starter code')
  }

  return data
}

export async function fetchSubmissionSolution(assignmentId) {
  const response = await apiFetch(`/api/submissions/${encodeURIComponent(assignmentId)}/solution`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirm: true }),
  })
  const data = await response.json().catch(() => null)

  if (!response.ok || data?.success !== true || typeof data.sourceCode !== 'string') {
    throw new Error(data?.error || 'Could not load the requested reference solution')
  }

  return data
}

export async function runJavaAssignment(assignmentId, source, customInput = null, language = 'java') {
  const response = await apiFetch(`/api/submissions/${encodeURIComponent(assignmentId)}/run`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source, customInput, language }),
  })
  const data = await response.json().catch(() => null)

  if (!response.ok || data?.success !== true) {
    throw new Error(data?.error || 'Could not run this Java solution')
  }

  return data
}

export async function submitJavaAssignment(assignmentId, source, language = 'java') {
  const response = await apiFetch(`/api/submissions/${encodeURIComponent(assignmentId)}/evaluate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source, language }),
  })
  const data = await response.json().catch(() => null)

  if (!response.ok || data?.success !== true) {
    throw new Error(data?.error || 'Could not evaluate this Java submission')
  }

  return data
}

export async function postChat(message, context = {}) {
  const payload = {
    message,
    topic: context.topic || 'Binary Search',
    difficulty: context.difficulty || 'beginner',
    language: context.language || 'Java',
    user_level: context.userLevel || 'beginner',
    conversation_history: context.conversationHistory || [],
    assignment_id: context.assignmentId,
  }

  const response = await apiFetch('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })

  return readTutorChatResponse(response)
}

export async function checkHealth() {
  const response = await fetch(`${API_BASE_URL}/api/health/ai/live`)
  const data = await response.json().catch(() => null)
  if (!response.ok) {
    return data || { provider: 'unknown', available: false, fallback: false, mode: 'unavailable', label: 'AI provider unavailable' }
  }

  return data
}

export async function postHint(context = {}) {
  const response = await apiFetch('/api/hints', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      topic: context.topic || 'Binary Search',
      difficulty: context.difficulty || 'beginner',
      conversation_history: context.conversationHistory || [],
      assignment_id: context.assignmentId,
      hint_stage: context.hintStage,
    }),
  })

  const data = await response.json()
  if (!response.ok) {
    throw new Error(data?.error || 'The mentor could not provide a hint')
  }

  return data
}

export async function fetchProblemCatalog() {
  const response = await apiFetch('/api/problems/catalog')
  const data = await response.json().catch(() => null)
  if (!response.ok || data?.success !== true) {
    throw new Error(data?.error || 'Could not load the practice question catalog')
  }
  return data
}

export async function generateProblem({ topic = 'Arrays', difficulty = 'easy', userLevel = 'beginner' } = {}) {
  const response = await apiFetch('/api/problems/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ topic, difficulty, user_level: userLevel }),
  })

  const data = await response.json()
  if (!response.ok) {
    throw new Error(data?.error || 'Could not generate a practice problem')
  }

  return data
}
