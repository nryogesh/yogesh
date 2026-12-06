const STORAGE_KEY = 'dsa-mentor-learner-profile'
const AUTH_TOKEN_KEY = 'dsa-mentor-auth-token'
const CHANGE_EVENT = 'dsa-mentor-profile-change'

export const DEFAULT_DEMO_PROFILE = {
  id: 'demo-learner-01',
  displayName: 'Alex Rivers',
  email: 'alex.rivers@demo.mentor.ai',
  avatarInitials: 'AR',
  avatarGradient: 'linear-gradient(135deg, #f59e0b, #b45309)',
  learningGoal: 'Master Java Data Structures & Algorithms for Technical Interviews',
  level: 'Beginner Learner',
  targetCompany: 'Google, Amazon, Meta',
  badge: 'Java Knight 🛡️',
  xp: 0,
  streak: 0,
  solvedCount: 0,
  attemptedCount: 0,
  accuracy: null,
  createdAt: '2026-11-01T08:00:00.000Z',
  isDemo: true,
  sampleActivity: [],
  realActivity: [],
}

function getStorage() {
  return typeof localStorage !== 'undefined' ? localStorage : null
}

function notifyProfileChange() {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    const event = typeof Event === 'function'
      ? new Event(CHANGE_EVENT)
      : { type: CHANGE_EVENT }
    window.dispatchEvent(event)
  }
}

function decodeBase64Url(value) {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/')
  const padding = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4))
  const base64 = `${normalized}${padding}`

  if (typeof atob === 'function') {
    return atob(base64)
  }
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(base64, 'base64').toString('utf8')
  }
  return ''
}

export function isJwtExpired(token, nowMs = Date.now()) {
  if (typeof token !== 'string' || !token.trim()) return true
  const parts = token.trim().split('.')
  if (parts.length !== 3 || !parts[1]) return true

  try {
    const payload = JSON.parse(decodeBase64Url(parts[1]))
    if (!payload || typeof payload !== 'object') return true
    if (payload.exp !== undefined) {
      if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp)) return true
      return payload.exp * 1000 <= nowMs
    }
    return false
  } catch {
    return true
  }
}

export function getAuthToken(nowMs = Date.now()) {
  const storage = getStorage()
  if (!storage) return null

  const token = storage.getItem(AUTH_TOKEN_KEY)
  if (!token || typeof token !== 'string') return null

  if (isJwtExpired(token, nowMs)) {
    storage.removeItem(AUTH_TOKEN_KEY)
    return null
  }

  return token
}

export function saveAuthToken(token) {
  if (typeof token !== 'string' || !token.trim() || isJwtExpired(token)) {
    throw new Error('A valid authentication token is required.')
  }

  const storage = getStorage()
  if (storage) {
    storage.setItem(AUTH_TOKEN_KEY, token.trim())
  }
  notifyProfileChange()
  return token.trim()
}

export function clearAuthToken() {
  const storage = getStorage()
  if (storage) {
    storage.removeItem(AUTH_TOKEN_KEY)
  }
}

export function hasValidAuthSession(nowMs = Date.now()) {
  return Boolean(loadLearnerProfile() && getAuthToken(nowMs))
}

export function loadLearnerProfile() {
  const storage = getStorage()
  if (!storage) return null
  const stored = storage.getItem(STORAGE_KEY)
  if (!stored) return null

  try {
    const profile = JSON.parse(stored)
    if (!profile || typeof profile !== 'object' || profile.authenticated !== true) return null

    return {
      ...DEFAULT_DEMO_PROFILE,
      ...profile,
      displayName: typeof profile.displayName === 'string' && profile.displayName.trim() ? profile.displayName : DEFAULT_DEMO_PROFILE.displayName,
      learningGoal: typeof profile.learningGoal === 'string' && profile.learningGoal.trim() ? profile.learningGoal : DEFAULT_DEMO_PROFILE.learningGoal,
      level: typeof profile.level === 'string' ? profile.level : DEFAULT_DEMO_PROFILE.level,
      createdAt: typeof profile.createdAt === 'string' ? profile.createdAt : DEFAULT_DEMO_PROFILE.createdAt,
      realActivity: Array.isArray(profile.realActivity) ? profile.realActivity : [],
      sampleActivity: Array.isArray(profile.sampleActivity) ? profile.sampleActivity : DEFAULT_DEMO_PROFILE.sampleActivity,
    }
  } catch {
    return null
  }
}

export function saveLearnerProfile(updates = {}) {
  const existing = loadLearnerProfile() || DEFAULT_DEMO_PROFILE
  const normalizedName = String(updates.displayName ?? existing.displayName).trim()
  const normalizedGoal = String(updates.learningGoal ?? existing.learningGoal).trim()
  if (!normalizedName) throw new Error('A display name is required.')
  if (normalizedName.length > 60) throw new Error('Display name must be 60 characters or fewer.')
  if (!normalizedGoal) throw new Error('A learning goal is required.')
  if (normalizedGoal.length > 120) throw new Error('Learning goal must be 120 characters or fewer.')

  const profile = {
    ...existing,
    ...updates,
    authenticated: true,
    displayName: normalizedName || DEFAULT_DEMO_PROFILE.displayName,
    learningGoal: normalizedGoal || DEFAULT_DEMO_PROFILE.learningGoal,
    avatarInitials: (normalizedName || DEFAULT_DEMO_PROFILE.displayName)
      .split(' ')
      .map((part) => part[0])
      .join('')
      .toUpperCase()
      .slice(0, 2),
    updatedAt: new Date().toISOString(),
  }

  const storage = getStorage()
  if (storage) {
    storage.setItem(STORAGE_KEY, JSON.stringify(profile))
  }
  notifyProfileChange()
  return profile
}

export function createDefaultDemoProfile(customName = 'Alex Rivers') {
  const safeName = String(customName || 'Alex Rivers').trim() || 'Alex Rivers'
  const profile = {
    ...DEFAULT_DEMO_PROFILE,
    authenticated: true,
    displayName: safeName,
    avatarInitials: safeName.split(' ').map((p) => p[0]).join('').toUpperCase().slice(0, 2),
    createdAt: new Date().toISOString(),
  }
  const storage = getStorage()
  if (storage) {
    storage.setItem(STORAGE_KEY, JSON.stringify(profile))
  }
  notifyProfileChange()
  return profile
}

export function recordUserActivity({ type, id, title, topic, status = 'passed' }) {
  const profile = loadLearnerProfile() || createDefaultDemoProfile()
  const newEntry = {
    id: `${id}-${Date.now()}`,
    type,
    title,
    topic,
    status,
    at: new Date().toISOString(),
    isSample: false,
  }

  const realActivity = [newEntry, ...(profile.realActivity || [])].slice(0, 50)
  const solvedDelta = type === 'assignment-passed' ? 1 : 0
  const attemptedDelta = type === 'assignment-passed' || type === 'assignment-failed' ? 1 : 0

  return saveLearnerProfile({
    realActivity,
    solvedCount: (profile.solvedCount || 0) + solvedDelta,
    attemptedCount: (profile.attemptedCount || 0) + attemptedDelta,
    xp: (profile.xp ?? 0) + (status === 'passed' ? 50 : 10),
  })
}

export function clearLearnerProfile() {
  clearAuthToken()
  const storage = getStorage()
  if (storage) {
    storage.removeItem(STORAGE_KEY)
  }
  notifyProfileChange()
}

export function subscribeToLearnerProfile(onChange) {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
    return () => {}
  }

  const handleChange = () => onChange()
  window.addEventListener(CHANGE_EVENT, handleChange)
  window.addEventListener('storage', handleChange)

  return () => {
    window.removeEventListener(CHANGE_EVENT, handleChange)
    window.removeEventListener('storage', handleChange)
  }
}
