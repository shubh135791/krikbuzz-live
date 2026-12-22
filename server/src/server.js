import app from './app.js'
import { config } from './config/env.js'

app.listen(config.port, '127.0.0.1', () => {
  console.log(`Krikbuzz API running at http://127.0.0.1:${config.port}`)
})
