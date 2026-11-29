import 'dotenv/config'

// Server-only configuration. Credentials come from .env and are never sent to the browser.
export const config = {
  mongoUri: process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017',
  dbName: process.env.MONGODB_DB || 'devicePulse',
  sensorCollection: process.env.MONGODB_COLLECTION || 'sensor',
  deviceCollection: 'device',
  sensorCodeCollection: 'sensorCode',
  port: Number(process.env.PORT) || 4000,
}
