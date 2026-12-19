import dotenv from 'dotenv'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createJavaWorkerApp } from './java-execution-worker.js'

dotenv.config({ path: resolve(dirname(fileURLToPath(import.meta.url)), '../../.env') })

const port = Number(process.env.JAVA_WORKER_PORT || 3002)
try {
  const app = createJavaWorkerApp({ token: process.env.JAVA_SANDBOX_TOKEN })
  app.listen(port, '127.0.0.1', () => {
    console.log(`Isolated Java worker listening on http://127.0.0.1:${port}`)
  })
} catch (error) {
  console.error(`Worker startup failed: ${error.message}`)
  process.exitCode = 1
}
