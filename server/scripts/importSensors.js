// Streams a mongodump-style sensor.bson into MongoDB without loading it into memory.
//
//   node server/scripts/importSensors.js                      # sensors: SAL26* devices, AC_V/AC_C/AC_P/PS
//   node server/scripts/importSensors.js --codes=AC_V,PS --device-prefix=SAL26 --max-bytes=2000000000
//   node server/scripts/importSensors.js --all                # every record
//   node server/scripts/importSensors.js --docs               # device + sensorCode JSON files
//   node server/scripts/importSensors.js --reset              # ignore the saved checkpoint
//
// Re-runs are safe: original _id values are kept and duplicates are skipped.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { BSON, MongoClient } from 'mongodb'
import { config } from '../config.js'
import { ensureIndexes } from '../db.js'

const DATA_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../data')
const BSON_FILE = path.join(DATA_DIR, 'sensor.bson', 'sensor.bson')
const BSON_FILE_FALLBACK = path.join(DATA_DIR, 'sensor.bson')
const CHECKPOINT_FILE = path.join(DATA_DIR, '.import-checkpoint.json')
const BATCH_SIZE = 5000
const MAX_DOCUMENT_BYTES = 16 * 1024 * 1024

function parseArgs(argv) {
  const args = { codes: ['AC_V', 'AC_C', 'AC_P', 'PS'], devicePrefix: 'SAL26', all: false, docs: false, reset: false, maxBytes: Infinity }
  for (const arg of argv) {
    const [key, value] = arg.replace(/^--/, '').split('=')
    if (key === 'codes') args.codes = value.split(',').filter(Boolean)
    else if (key === 'device-prefix') args.devicePrefix = value ?? ''
    else if (key === 'max-bytes') args.maxBytes = Number(value)
    else if (key === 'all') args.all = true
    else if (key === 'docs') args.docs = true
    else if (key === 'reset') args.reset = true
    else throw new Error(`Unknown option: ${arg}`)
  }
  return args
}

function resolveBsonFile() {
  for (const candidate of [BSON_FILE, BSON_FILE_FALLBACK]) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate
  }
  throw new Error(`sensor.bson not found under ${DATA_DIR}`)
}

function readCheckpoint(file, reset) {
  if (reset || !fs.existsSync(CHECKPOINT_FILE)) return 0
  const saved = JSON.parse(fs.readFileSync(CHECKPOINT_FILE, 'utf8'))
  return saved.file === file ? saved.offset : 0
}

function isDuplicateKeyError(error) {
  return error.code === 11000 || error.writeErrors?.every((writeError) => writeError.code === 11000)
}

async function insertBatch(collection, batch) {
  try {
    await collection.insertMany(batch, { ordered: false })
    return batch.length
  } catch (error) {
    if (!isDuplicateKeyError(error)) throw error
    return error.result?.insertedCount ?? 0
  }
}

async function importSensors(db, args) {
  const file = resolveBsonFile()
  const size = fs.statSync(file).size
  const collection = db.collection(config.sensorCollection)
  const startOffset = readCheckpoint(file, args.reset)
  const endOffset = Math.min(size, startOffset + args.maxBytes)
  const codes = new Set(args.codes)
  const matches = (doc) =>
    args.all || ((!args.devicePrefix || String(doc.deviceId).startsWith(args.devicePrefix)) && codes.has(doc.code))

  console.log(`Reading ${file} from byte ${startOffset} (${(size / 1e9).toFixed(1)} GB total)`)
  console.log(args.all ? 'Filter: none (all records)' : `Filter: devices "${args.devicePrefix}*", codes ${[...codes].join(',')}`)

  const stream = fs.createReadStream(file, { start: startOffset, end: endOffset - 1, highWaterMark: 16 * 1024 * 1024 })
  let pending = Buffer.alloc(0)
  let consumed = startOffset
  let scanned = 0
  let inserted = 0
  let batch = []
  const startedAt = Date.now()

  const saveCheckpoint = () =>
    fs.writeFileSync(CHECKPOINT_FILE, JSON.stringify({ file, offset: consumed, updatedAt: new Date().toISOString() }))
  const flush = async () => {
    if (batch.length > 0) inserted += await insertBatch(collection, batch)
    batch = []
  }

  for await (const chunk of stream) {
    pending = pending.length ? Buffer.concat([pending, chunk]) : chunk
    let offset = 0
    while (pending.length - offset >= 4) {
      const length = pending.readInt32LE(offset)
      if (length < 5 || length > MAX_DOCUMENT_BYTES) {
        throw new Error(`Corrupt BSON length ${length} at byte ${consumed + offset}`)
      }
      if (pending.length - offset < length) break
      const doc = BSON.deserialize(pending.subarray(offset, offset + length))
      offset += length
      scanned += 1
      if (matches(doc)) {
        batch.push(doc)
        if (batch.length >= BATCH_SIZE) await flush()
      }
    }
    pending = pending.subarray(offset)
    consumed += offset
    await flush()
    saveCheckpoint()
    const seconds = (Date.now() - startedAt) / 1000
    console.log(`${((consumed / size) * 100).toFixed(2)}%  scanned ${scanned}  inserted ${inserted}  ${seconds.toFixed(0)}s`)
  }

  await ensureIndexes(db)
  console.log(`Done. Scanned ${scanned}, inserted ${inserted}. Stopped at byte ${consumed} of ${size}.`)
}

// The JSON exports use MongoDB Extended JSON ({"$date": ...}); EJSON restores real Date values.
async function importReferenceDocs(db) {
  const files = [
    ['devicePulse.device.json', config.deviceCollection],
    ['devicePulse.sensorCode.json', config.sensorCodeCollection],
  ]
  for (const [fileName, collectionName] of files) {
    const docs = BSON.EJSON.parse(fs.readFileSync(path.join(DATA_DIR, fileName), 'utf8'))
    await db.collection(collectionName).bulkWrite(
      docs.map((doc) => ({ replaceOne: { filter: { _id: doc._id }, replacement: doc, upsert: true } })),
    )
    console.log(`${collectionName}: upserted ${docs.length} documents`)
  }
}

const args = parseArgs(process.argv.slice(2))
const client = new MongoClient(config.mongoUri, { serverSelectionTimeoutMS: 5000 })
try {
  await client.connect()
  const db = client.db(config.dbName)
  if (args.docs) await importReferenceDocs(db)
  else await importSensors(db, args)
} finally {
  await client.close()
}
