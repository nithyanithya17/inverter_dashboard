import { MongoClient } from 'mongodb'
import { config } from './config.js'

let client

export async function connectDb() {
  if (!client) {
    client = new MongoClient(config.mongoUri, { serverSelectionTimeoutMS: 5000 })
    await client.connect()
  }
  return client.db(config.dbName)
}

export async function closeDb() {
  if (client) {
    await client.close()
    client = undefined
  }
}

// Idempotent. Covers the main query (one device + one code over a time range) including `value`.
export async function ensureIndexes(db) {
  await db
    .collection(config.sensorCollection)
    .createIndex({ deviceId: 1, code: 1, time: 1, value: 1 }, { name: 'deviceId_code_time_value' })
}
