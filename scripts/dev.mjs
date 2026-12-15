import { randomBytes } from 'node:crypto'
import { spawn } from 'node:child_process'
import { resolve } from 'node:path'
import dotenv from 'dotenv'

const root = resolve(import.meta.dirname, '..')
const backendDir = resolve(root, 'backend ai')
const backendEnv = dotenv.config({ path: resolve(backendDir, '.env'), quiet: true }).parsed || {}

const configuredToken = String(process.env.JAVA_SANDBOX_TOKEN || backendEnv.JAVA_SANDBOX_TOKEN || '').trim()
const sandboxToken = configuredToken.length >= 32
  ? configuredToken
  : randomBytes(32).toString('hex')
const sandboxUrl = 'http://127.0.0.1:3002'
const workerPort = '3002'

const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm'
const children = [
  ['Frontend', ['run', 'dev:frontend']],
  ['Backend', ['run', 'dev:backend']],
  ['Worker', ['run', 'worker']],
].map(([name, args]) => {
  const child = spawn(npmCommand, args, {
    cwd: root,
    shell: process.platform === 'win32',
    env: {
      ...process.env,
      JAVA_SANDBOX_URL: sandboxUrl,
      JAVA_SANDBOX_TOKEN: sandboxToken,
      JAVA_WORKER_PORT: workerPort,
    },
    stdio: 'inherit',
    windowsHide: true,
  })
  child.on('exit', (code, signal) => {
    if (signal || code !== 0) {
      console.error(`${name} stopped${signal ? ` (${signal})` : ` with exit code ${code}`}.`)
    }
  })
  return child
})

let stopping = false
const stop = () => {
  if (stopping) return
  stopping = true
  for (const child of children) {
    if (!child.killed) child.kill('SIGTERM')
  }
}

process.on('SIGINT', stop)
process.on('SIGTERM', stop)
