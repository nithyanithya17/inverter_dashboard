import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Router } from 'express'
import { ObjectId } from 'mongodb'
import { config } from '../config.js'

const DEFAULT_LIMIT = 5000
const MAX_LIMIT = 20000
const MIN_POINTS = 10
const MAX_POINTS = 5000
const AGGREGATIONS = { avg: '$avg', last: '$last', min: '$min', max: '$max' }
const INTERVAL_MS = {
  '1m': 60 * 1000,
  '5m': 5 * 60 * 1000,
  '15m': 15 * 60 * 1000,
  '30m': 30 * 60 * 1000,
  '1h': 60 * 60 * 1000,
  '1d': 24 * 60 * 60 * 1000,
}
const IDENTIFIER = /^[A-Za-z0-9_.:/\s-]{1,80}$/
const MAX_TIME_MS = 60000
const CACHE_TTL_MS = 5 * 60 * 1000
const CACHE_MAX_ENTRIES = 160
const responseCache = new Map()
const inflightRequests = new Map()
const DATA_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../data')

let localRefCache = null
function loadLocalReferenceMetadata() {
  if (localRefCache) return localRefCache
  const deviceMeta = new Map()
  const sensorTitles = new Map()
  try {
    const devPath = path.join(DATA_DIR, 'devicePulse.device.json')
    if (fs.existsSync(devPath)) {
      const docs = JSON.parse(fs.readFileSync(devPath, 'utf8'))
      for (const doc of docs) {
        if (doc && doc._id) {
          deviceMeta.set(String(doc._id), {
            name: doc.name ?? String(doc._id),
            productType: doc.productType ?? null,
            sensorCodes: Array.isArray(doc.sensorCodes) ? doc.sensorCodes : null,
          })
        }
      }
    }
  } catch {
    // Ignore optional local fallback errors
  }
  try {
    const codePath = path.join(DATA_DIR, 'devicePulse.sensorCode.json')
    if (fs.existsSync(codePath)) {
      const docs = JSON.parse(fs.readFileSync(codePath, 'utf8'))
      for (const doc of docs) {
        if (doc && doc._id && doc.codeValue) {
          sensorTitles.set(String(doc._id), String(doc.codeValue))
        }
      }
    }
  } catch {
    // Ignore optional local fallback errors
  }
  localRefCache = { deviceMeta, sensorTitles }
  return localRefCache
}

class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

function parseIdentifier(value, name) {
  if (typeof value !== 'string' || !IDENTIFIER.test(value)) {
    throw new HttpError(400, `"${name}" is required and may only contain letters, digits, "_", "-" and "."`)
  }
  return value
}

function parseDate(value, name) {
  if (value === undefined || value === '') return undefined
  const date = new Date(value)
  if (typeof value !== 'string' || Number.isNaN(date.getTime())) {
    throw new HttpError(400, `"${name}" must be a valid ISO 8601 date`)
  }
  return date
}

function parseInteger(value, name, { min, max, fallback }) {
  if (value === undefined || value === '') return fallback
  const number = Number(value)
  if (!Number.isInteger(number) || number < min || number > max) {
    throw new HttpError(400, `"${name}" must be an integer between ${min} and ${max}`)
  }
  return number
}

function encodeCursor(doc) {
  return Buffer.from(JSON.stringify({ t: doc.time.getTime(), id: String(doc._id) })).toString('base64url')
}

function decodeCursor(cursor) {
  try {
    const { t, id } = JSON.parse(Buffer.from(cursor, 'base64url').toString())
    if (!Number.isFinite(t)) throw new Error('bad time')
    return { time: new Date(t), id: new ObjectId(id) }
  } catch {
    throw new HttpError(400, '"cursor" is invalid')
  }
}

function parseQuery(query) {
  const deviceId = parseIdentifier(query.deviceId, 'deviceId')
  const code = parseIdentifier(query.code, 'code')
  const start = parseDate(query.start, 'start')
  const end = parseDate(query.end, 'end')
  if (start && end && start > end) throw new HttpError(400, '"start" must not be after "end"')

  const agg = query.agg ?? 'avg'
  if (!Object.hasOwn(AGGREGATIONS, agg)) {
    throw new HttpError(400, `"agg" must be one of: ${Object.keys(AGGREGATIONS).join(', ')}`)
  }

  const interval = query.interval && query.interval !== 'auto' ? String(query.interval) : undefined
  if (interval !== undefined && !Object.hasOwn(INTERVAL_MS, interval)) {
    throw new HttpError(400, `"interval" must be one of: auto, ${Object.keys(INTERVAL_MS).join(', ')}`)
  }

  return {
    deviceId,
    code,
    start,
    end,
    agg,
    interval,
    limit: parseInteger(query.limit, 'limit', { min: 1, max: MAX_LIMIT, fallback: DEFAULT_LIMIT }),
    maxPoints: parseInteger(query.maxPoints, 'maxPoints', { min: MIN_POINTS, max: MAX_POINTS, fallback: undefined }),
    cursor: query.cursor ? decodeCursor(String(query.cursor)) : undefined,
  }
}

function buildMatch({ deviceId, code, start, end }) {
  const match = { deviceId, code }
  if (start || end) {
    match.time = {}
    if (start) match.time.$gte = start
    if (end) match.time.$lte = end
  }
  return match
}

// Sensor values are stored as strings; return null for anything that is not a finite number.
function toFiniteNumber(raw) {
  if (raw === null || raw === undefined || raw === '') return null
  const number = Number(raw)
  return Number.isFinite(number) ? number : null
}

// Cursor-paginated raw readings, strictly filtered on the server.
async function findRawReadings(collection, params) {
  const match = buildMatch(params)
  const filter = params.cursor
    ? {
        $and: [
          match,
          {
            $or: [
              { time: { $gt: params.cursor.time } },
              { time: params.cursor.time, _id: { $gt: params.cursor.id } },
            ],
          },
        ],
      }
    : match

  const docs = await collection
    .find(filter, { projection: { time: 1, value: 1 } })
    .sort({ time: 1, _id: 1 })
    .limit(params.limit + 1)
    .maxTimeMS(MAX_TIME_MS)
    .toArray()

  const hasMore = docs.length > params.limit
  const page = hasMore ? docs.slice(0, params.limit) : docs
  const data = []
  let invalid = 0
  for (const doc of page) {
    const value = toFiniteNumber(doc.value)
    if (value === null) invalid += 1
    else data.push({ time: doc.time.toISOString(), value })
  }

  return {
    data,
    nextCursor: hasMore ? encodeCursor(page[page.length - 1]) : null,
    meta: { mode: 'raw', count: data.length, invalid },
  }
}

// Single-pass index-ordered aggregation:
// - Uses { deviceId: 1, code: 1, time: 1 } index order directly without a blocking $sort before $group.
// - Computes bucket series AND overall summary statistics from the single pass in O(buckets) memory.
async function findDownsampledReadings(collection, params) {
  const cacheKey = JSON.stringify({
    d: params.deviceId,
    c: params.code,
    s: params.start?.getTime() ?? null,
    e: params.end?.getTime() ?? null,
    m: params.maxPoints ?? 1000,
    a: params.agg,
    i: params.interval ?? 'auto',
  })

  const cached = responseCache.get(cacheKey)
  if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
    return cached.value
  }
  if (inflightRequests.has(cacheKey)) {
    return inflightRequests.get(cacheKey)
  }

  const task = (async () => {
    const match = buildMatch(params)

    let { start, end } = params
    if (!start || !end) {
      const [[first], [last]] = await Promise.all([
        collection.find(match, { projection: { _id: 0, time: 1 } }).sort({ time: 1 }).limit(1).toArray(),
        collection.find(match, { projection: { _id: 0, time: 1 } }).sort({ time: -1 }).limit(1).toArray(),
      ])
      if (!first || !last) return { data: [], nextCursor: null, summary: null, meta: { mode: 'downsampled', count: 0 } }
      start = start ?? first.time
      end = end ?? last.time
    }

    const autoBucketMs = Math.max(1, Math.ceil((end.getTime() - start.getTime() + 1) / (params.maxPoints ?? 1000)))
    const requestedBucketMs = params.interval ? INTERVAL_MS[params.interval] : autoBucketMs
    const bucketMs = Math.max(requestedBucketMs, autoBucketMs)

    const pipeline = [
      { $match: match },
      {
        $project: {
          _id: 0,
          time: 1,
          numericValue: { $convert: { input: '$value', to: 'double', onError: null, onNull: null } },
        },
      },
      { $match: { numericValue: { $gte: -1e300, $lte: 1e300 } } },
      {
        $group: {
          _id: { $dateTrunc: { date: '$time', unit: 'millisecond', binSize: bucketMs } },
          value: { [AGGREGATIONS[params.agg]]: '$numericValue' },
          min: { $min: '$numericValue' },
          max: { $max: '$numericValue' },
          sum: { $sum: '$numericValue' },
          count: { $sum: 1 },
          latest: { $last: '$numericValue' },
          latestTime: { $last: '$time' },
        },
      },
      { $sort: { _id: 1 } },
    ]

    const buckets = await collection
      .aggregate(pipeline, {
        allowDiskUse: true,
        maxTimeMS: MAX_TIME_MS,
      })
      .toArray()

    let globalMin = Infinity
    let globalMax = -Infinity
    let globalSum = 0
    let globalCount = 0
    let latestVal = null
    let latestTime = null

    const data = buckets.map((bucket) => {
      if (bucket.min < globalMin) globalMin = bucket.min
      if (bucket.max > globalMax) globalMax = bucket.max
      globalSum += bucket.sum
      globalCount += bucket.count
      if (!latestTime || bucket.latestTime >= latestTime) {
        latestTime = bucket.latestTime
        latestVal = bucket.latest
      }
      return {
        time: bucket._id.toISOString(),
        value: bucket.value,
        min: bucket.min,
        max: bucket.max,
        count: bucket.count,
      }
    })

    const result = {
      data,
      nextCursor: null,
      summary:
        globalCount > 0
          ? {
              min: globalMin,
              max: globalMax,
              avg: globalSum / globalCount,
              count: globalCount,
              latest: latestVal,
              latestTime: latestTime.toISOString(),
            }
          : null,
      meta: {
        mode: 'downsampled',
        aggregation: params.agg,
        interval: params.interval ?? 'auto',
        bucketMs,
        start: start.toISOString(),
        end: end.toISOString(),
        count: data.length,
      },
    }

    if (responseCache.size >= CACHE_MAX_ENTRIES) {
      responseCache.delete(responseCache.keys().next().value)
    }
    responseCache.set(cacheKey, { ts: Date.now(), value: result })
    return result
  })()

  inflightRequests.set(cacheKey, task)
  try {
    return await task
  } finally {
    inflightRequests.delete(cacheKey)
  }
}

export function createReadingsRouter(db) {
  const router = Router()
  const sensors = db.collection(config.sensorCollection)
  let devicesCache = { ts: 0, data: null }
  let allCodesCache = { ts: 0, codes: null, titles: null }
  const deviceCodesCache = new Map()

  // GET /api/devices -> devices that actually have readings, labelled from MongoDB + local devicePulse.device.json.
  router.get('/devices', async (req, res, next) => {
    try {
      if (devicesCache.data && Date.now() - devicesCache.ts < CACHE_TTL_MS) {
        res.json({ data: devicesCache.data })
        return
      }
      const ids = (await sensors.distinct('deviceId', {}, { maxTimeMS: MAX_TIME_MS })).sort()
      const named = await db
        .collection(config.deviceCollection)
        .find({ _id: { $in: ids } }, { projection: { name: 1, productType: 1, sensorCodes: 1 } })
        .toArray()
      const { deviceMeta } = loadLocalReferenceMetadata()
      const meta = new Map(deviceMeta)
      for (const doc of named) {
        const prev = meta.get(doc._id)
        meta.set(doc._id, {
          name: doc.name ?? prev?.name ?? doc._id,
          productType: doc.productType ?? prev?.productType ?? null,
          sensorCodes: Array.isArray(doc.sensorCodes) ? doc.sensorCodes : (prev?.sensorCodes ?? null),
        })
      }
      const data = ids.map((id) => ({
        id,
        name: meta.get(id)?.name ?? id,
        productType: meta.get(id)?.productType ?? null,
        assignedSensorCount: meta.get(id)?.sensorCodes?.length ?? null,
      }))
      devicesCache = { ts: Date.now(), data }
      res.json({ data })
    } catch (error) {
      next(error)
    }
  })

  // GET /api/sensors[?deviceId=] -> all sensor codes in the dataset, marking which ones have data for `deviceId`.
  router.get('/sensors', async (req, res, next) => {
    try {
      const deviceId = req.query.deviceId ? parseIdentifier(String(req.query.deviceId), 'deviceId') : null

      if (!allCodesCache.codes || Date.now() - allCodesCache.ts >= CACHE_TTL_MS) {
        const [allCodes, docs] = await Promise.all([
          sensors.distinct('code', {}, { maxTimeMS: MAX_TIME_MS }),
          db.collection(config.sensorCodeCollection).find({}, { projection: { codeValue: 1 } }).toArray(),
        ])
        const { sensorTitles } = loadLocalReferenceMetadata()
        const titles = new Map(sensorTitles)
        for (const doc of docs) {
          if (doc?._id && doc.codeValue) titles.set(doc._id, doc.codeValue)
        }
        allCodesCache = { ts: Date.now(), codes: allCodes, titles }
      }

      let deviceCodes = null
      if (deviceId) {
        const cachedDev = deviceCodesCache.get(deviceId)
        if (cachedDev && Date.now() - cachedDev.ts < CACHE_TTL_MS) {
          deviceCodes = cachedDev.codes
        } else {
          deviceCodes = await sensors.distinct('code', { deviceId }, { maxTimeMS: MAX_TIME_MS })
          if (deviceCodesCache.size >= 300) deviceCodesCache.delete(deviceCodesCache.keys().next().value)
          deviceCodesCache.set(deviceId, { ts: Date.now(), codes: deviceCodes })
        }
      }

      const { codes: allCodes, titles } = allCodesCache
      const { deviceMeta } = loadLocalReferenceMetadata()
      const registeredSet = new Set(deviceId ? (deviceMeta.get(deviceId)?.sensorCodes ?? []) : [])
      const deviceSet = new Set(deviceCodes ?? allCodes)
      const unionCodes = [...new Set([...allCodes, ...titles.keys()])].sort((a, b) => {
        const aHas = deviceSet.has(a) ? 0 : 1
        const bHas = deviceSet.has(b) ? 0 : 1
        return aHas - bHas || a.localeCompare(b)
      })
      res.json({
        data: unionCodes.map((code) => ({
          code,
          title: titles.get(code) ?? null,
          hasDataForDevice: deviceSet.has(code),
          isAssignedToDevice: deviceId ? (registeredSet.size > 0 ? registeredSet.has(code) : deviceSet.has(code)) : true,
        })),
      })
    } catch (error) {
      next(error)
    }
  })

  // GET /api/readings?deviceId=&code=&start=&end=[&maxPoints=&agg=&interval=] or [&limit=&cursor=]
  router.get('/readings', async (req, res, next) => {
    try {
      const params = parseQuery(req.query)
      const result = params.maxPoints || params.interval
        ? await findDownsampledReadings(sensors, params)
        : await findRawReadings(sensors, params)
      res.json({
        data: result.data,
        nextCursor: result.nextCursor,
        summary: result.summary ?? null,
        meta: { deviceId: params.deviceId, code: params.code, ...result.meta },
      })
    } catch (error) {
      next(error)
    }
  })

  return router
}

export function errorHandler(error, req, res, next) {
  void next
  if (error instanceof HttpError) {
    res.status(error.status).json({ error: error.message })
    return
  }
  console.error(error.message || 'Unhandled server error')
  res.status(500).json({ error: 'Internal server error' })
}
