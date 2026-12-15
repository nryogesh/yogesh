const STORAGE_KEY = 'dsa-mentor-learner-profile'
const AUTH_TOKEN_KEY = 'dsa-mentor-auth-token'
const CHANGE_EVENT = 'dsa-mentor-profile-change'

export const DEFAULT_LEARNER_PROFILE = {
  id: 'learner',
  displayName: 'Learner',
  learningGoal: '',
  level: 'Beginner',
  selectedLanguage: 'Java',
  createdAt: null,
  isDemo: false,
  realActivity: [],
}

export const DEFAULT_DEMO_PROFILE = DEFAULT_LEARNER_PROFILE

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

export function getActiveAccountId() {
  const token = getAuthToken()
  if (!token) return 'local'
  const parts = token.split('.')
  if (parts.length !== 3 || !parts[1]) return 'local'
  try {
    const payload = JSON.parse(decodeBase64Url(parts[1]))
    const accountId = payload?.userId || payload?.sub
    return typeof accountId === 'string' && accountId.trim()
      ? accountId.trim()
      : 'local'
  } catch {
    return 'local'
  }
}

function getProfileStorageKey() {
  const accountId = getActiveAccountId()
  return accountId === 'local' ? STORAGE_KEY : `${STORAGE_KEY}:${accountId}`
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
  const stored = storage.getItem(getProfileStorageKey())
  if (!stored) return null

  try {
    const profile = JSON.parse(stored)
    if (!profile || typeof profile !== 'object' || profile.authenticated !== true) return null

    return {
      ...DEFAULT_LEARNER_PROFILE,
      ...profile,
      displayName: typeof profile.displayName === 'string' && profile.displayName.trim() ? profile.displayName : getActiveAccountId(),
      learningGoal: typeof profile.learningGoal === 'string' ? profile.learningGoal : '',
      level: typeof profile.level === 'string' ? profile.level : DEFAULT_LEARNER_PROFILE.level,
      selectedLanguage: typeof profile.selectedLanguage === 'string' ? profile.selectedLanguage : 'Java',
      createdAt: typeof profile.createdAt === 'string' ? profile.createdAt : null,
      realActivity: Array.isArray(profile.realActivity) ? profile.realActivity : [],
    }
  } catch {
    return null
  }
}

export function saveLearnerProfile(updates = {}) {
  const existing = loadLearnerProfile() || {
    ...DEFAULT_LEARNER_PROFILE,
    id: getActiveAccountId(),
    authenticated: true,
    displayName: getActiveAccountId(),
    createdAt: new Date().toISOString(),
  }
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
    displayName: normalizedName || getActiveAccountId(),
    learningGoal: normalizedGoal,
    avatarInitials: (normalizedName || getActiveAccountId())
      .split(' ')
      .map((part) => part[0])
      .join('')
      .toUpperCase()
      .slice(0, 2),
    updatedAt: new Date().toISOString(),
  }

  const storage = getStorage()
  if (storage) {
    storage.setItem(getProfileStorageKey(), JSON.stringify(profile))
  }
  notifyProfileChange()
  return profile
}

export function createLearnerProfile(customName) {
  const accountId = getActiveAccountId()
  const safeName = String(customName || accountId).trim() || 'Learner'
  const profile = {
    ...DEFAULT_LEARNER_PROFILE,
    id: accountId,
    authenticated: true,
    displayName: safeName,
    avatarInitials: safeName.split(' ').map((p) => p[0]).join('').toUpperCase().slice(0, 2),
    createdAt: new Date().toISOString(),
  }
  const storage = getStorage()
  if (storage) {
    storage.setItem(getProfileStorageKey(), JSON.stringify(profile))
  }
  notifyProfileChange()
  return profile
}

export function createDefaultDemoProfile(customName) {
  return createLearnerProfile(customName)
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

  return saveLearnerProfile({
    realActivity,
  })
}

export function clearLearnerProfile() {
  const profileStorageKey = getProfileStorageKey()
  clearAuthToken()
  const storage = getStorage()
  if (storage) {
    storage.removeItem(profileStorageKey)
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
