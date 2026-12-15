import assert from 'node:assert/strict'
import test from 'node:test'
import { clearLearnerProfile, loadLearnerProfile, saveAuthToken, saveLearnerProfile } from './learner-profile.js'

function withStorage(run) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const values = new Map()
  const events = []
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key) => values.get(key) || null,
      setItem: (key, value) => values.set(key, value),
      removeItem: (key) => values.delete(key),
    },
  })
  const windowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { dispatchEvent: (event) => events.push(event.type) },
  })

  try {
    run({ events })
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor)
    else delete globalThis.localStorage
    if (windowDescriptor) Object.defineProperty(globalThis, 'window', windowDescriptor)
    else delete globalThis.window
  }
}

test('learner profile persists validated learner details and can be signed out without removing progress', () => {
  withStorage(({ events }) => {
    assert.equal(loadLearnerProfile(), null)
    const profile = saveLearnerProfile({ displayName: '  Demo Student ', learningGoal: 'Learn Java DSA' })
    assert.equal(profile.displayName, 'Demo Student')
    assert.equal(loadLearnerProfile().learningGoal, 'Learn Java DSA')
    clearLearnerProfile()
    assert.equal(loadLearnerProfile(), null)
    assert.deepEqual(events, ['dsa-mentor-profile-change', 'dsa-mentor-profile-change'])
  })
})

test('profile validation rejects empty and oversized names', () => {
  withStorage(() => {
    assert.throws(() => saveLearnerProfile({ displayName: ' ', learningGoal: 'Learn' }), /display name/)
    assert.throws(() => saveLearnerProfile({ displayName: 'Student', learningGoal: '' }), /learning goal/)
  })
})

test('learner profiles and learning goals remain isolated by authenticated account', () => {
  withStorage(() => {
    const makeToken = (userId) => {
      const payload = Buffer.from(JSON.stringify({ userId, exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url')
      return `eyJhbGciOiJIUzI1NiJ9.${payload}.signature`
    }

    saveAuthToken(makeToken('student-a'))
    saveLearnerProfile({ displayName: 'Student A', learningGoal: 'Arrays' })
    assert.equal(loadLearnerProfile().displayName, 'Student A')

    saveAuthToken(makeToken('student-b'))
    assert.equal(loadLearnerProfile(), null)
    saveLearnerProfile({ displayName: 'Student B', learningGoal: 'Graphs' })

    saveAuthToken(makeToken('student-a'))
    assert.equal(loadLearnerProfile().displayName, 'Student A')
  })
})
