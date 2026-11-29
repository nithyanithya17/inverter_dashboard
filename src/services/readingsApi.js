const API_BASE = '/api'
const CACHE_LIMIT = 150
const cache = new Map()
const inflight = new Map()

async function getJson(path, params, { signal, cacheKey } = {}) {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params ?? {})) {
    if (value !== undefined && value !== null && value !== '') query.set(key, String(value))
  }
  const url = `${API_BASE}${path}${query.size ? `?${query}` : ''}`
  const key = cacheKey === undefined ? null : `${url}#${cacheKey}`
  if (key && cache.has(key)) return cache.get(key)
  if (key && inflight.has(key)) return inflight.get(key)

  const request = (async () => {
    // Only share in-flight promises across multiple callers without binding to a single card's AbortSignal
    const response = await fetch(url, key ? undefined : { signal })
    const body = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(body.error || `Request failed (${response.status})`)

    if (key) {
      if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value)
      cache.set(key, body)
    }
    return body
  })()

  if (key) {
    inflight.set(key, request)
    request.finally(() => inflight.delete(key)).catch(() => {})
  }
  return request
}

// `cacheKey` changes on Refresh, so identical requests are reused until the user asks for fresh data.
export function fetchDevices({ signal, cacheKey } = {}) {
  return getJson('/devices', {}, { signal, cacheKey })
}

export function fetchDeviceSensors(deviceId, { signal, cacheKey } = {}) {
  return getJson('/sensors', { deviceId }, { signal, cacheKey })
}

export function fetchReadings({ deviceId, code, start, end, maxPoints, aggregation, interval }, { signal, cacheKey } = {}) {
  return getJson('/readings', { deviceId, code, start, end, maxPoints, agg: aggregation, interval }, { signal, cacheKey })
}
