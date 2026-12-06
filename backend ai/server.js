import 'dotenv/config'
import { createApp } from './src/app.js'
import { config } from './src/config.js'

const app = createApp()

app.listen(config.port, '0.0.0.0', () => {
  console.log(`Mentor AI backend listening on http://0.0.0.0:${config.port}`)
  console.log(`Configured AI provider: ${config.aiProvider}`)
})
