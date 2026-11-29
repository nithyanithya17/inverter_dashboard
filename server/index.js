import express from 'express'
import { config } from './config.js'
import { closeDb, connectDb, ensureIndexes } from './db.js'
import { createReadingsRouter, errorHandler } from './routes/readings.js'

const db = await connectDb()
await ensureIndexes(db)

const app = express()
app.disable('x-powered-by')
app.get('/api/health', (req, res) => res.json({ status: 'ok', database: config.dbName }))
app.use('/api', createReadingsRouter(db))
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }))
app.use(errorHandler)

// Bound to loopback only; the Vite dev server proxies /api here.
const server = app.listen(config.port, '127.0.0.1', () => {
  console.log(`API listening on http://127.0.0.1:${config.port} (db: ${config.dbName})`)
})

async function shutdown() {
  server.close()
  await closeDb()
  process.exit(0)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
