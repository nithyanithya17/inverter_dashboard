import { useEffect, useState } from 'react'
import { fetchDevices, fetchDeviceSensors, fetchReadings } from '../services/readingsApi'
import { buildSensorConfig, SENSORS } from '../config/sensors'

function isAbort(error) {
  return error?.name === 'AbortError'
}

// `requestKey` fully describes a request; while the stored result belongs to another key we are loading.
function deriveStatus(requestKey, result) {
  if (!requestKey) return 'idle'
  if (result.key !== requestKey) return 'loading'
  return result.error ? 'error' : 'success'
}

export function useDevices(refreshKey) {
  const [result, setResult] = useState({ key: null })
  const requestKey = String(refreshKey)

  useEffect(() => {
    const controller = new AbortController()
    fetchDevices({ signal: controller.signal, cacheKey: requestKey })
      .then((body) => setResult({ key: requestKey, devices: body.data }))
      .catch((error) => {
        if (!isAbort(error)) setResult({ key: requestKey, error: error.message })
      })
    return () => controller.abort()
  }, [requestKey])

  return {
    status: deriveStatus(requestKey, result),
    devices: result.key === requestKey ? (result.devices ?? []) : [],
    error: result.key === requestKey ? result.error : null,
  }
}

export function useDeviceSensors(deviceId, refreshKey) {
  const [result, setResult] = useState({ key: null })
  const requestKey = deviceId ? `${deviceId}#${refreshKey}` : null

  useEffect(() => {
    if (!requestKey) return undefined
    const controller = new AbortController()
    fetchDeviceSensors(deviceId, { signal: controller.signal, cacheKey: requestKey })
      .then((body) => {
        const list = (body.data ?? []).map((item, idx) => ({
          ...buildSensorConfig(item.code, item.title, idx),
          hasDataForDevice: item.hasDataForDevice ?? true,
        }))
        setResult({ key: requestKey, sensors: list.length > 0 ? list : SENSORS })
      })
      .catch((error) => {
        if (!isAbort(error)) setResult({ key: requestKey, sensors: SENSORS, error: error.message })
      })
    return () => controller.abort()
  }, [deviceId, requestKey])

  return {
    status: deriveStatus(requestKey, result),
    sensors: result.key === requestKey ? (result.sensors ?? SENSORS) : SENSORS,
    error: result.key === requestKey ? result.error : null,
  }
}

export function useSensorSeries({ deviceId, code, start, end, maxPoints, aggregation, interval, refreshKey, enabled }) {
  const [result, setResult] = useState({ key: null })
  const requestKey = enabled && deviceId
    ? JSON.stringify({ deviceId, code, start, end, maxPoints, aggregation, interval, refreshKey })
    : null

  useEffect(() => {
    if (!requestKey) return undefined
    const { refreshKey: cacheKey, ...params } = JSON.parse(requestKey)
    const controller = new AbortController()
    fetchReadings(params, { signal: controller.signal, cacheKey })
      .then((body) => setResult({ key: requestKey, points: body.data, summary: body.summary, meta: body.meta }))
      .catch((error) => {
        if (!isAbort(error)) setResult({ key: requestKey, error: error.message })
      })
    return () => controller.abort()
  }, [requestKey])

  const current = result.key === requestKey
  return {
    status: deriveStatus(requestKey, result),
    points: current ? (result.points ?? []) : [],
    summary: current ? (result.summary ?? null) : null,
    meta: current ? (result.meta ?? null) : null,
    error: current ? result.error : null,
  }
}

export function useMultiSensorSeries({ deviceId, sensors, start, end, maxPoints, interval, refreshKey, enabled }) {
  const [result, setResult] = useState({ key: null })
  const codesKey = sensors.map((s) => `${s.code}:${s.aggregation}`).join('|')
  const requestKey =
    enabled && deviceId && sensors.length > 0
      ? JSON.stringify({ deviceId, codesKey, start, end, maxPoints, interval, refreshKey })
      : null

  useEffect(() => {
    if (!requestKey) return undefined
    let cancelled = false
    const { refreshKey: cacheKey } = JSON.parse(requestKey)

    Promise.all(
      sensors.map(async (sensor) => {
        const body = await fetchReadings(
          {
            deviceId,
            code: sensor.code,
            start,
            end,
            maxPoints,
            aggregation: sensor.aggregation,
            interval,
          },
          { cacheKey },
        )
        return {
          sensor,
          points: body.data ?? [],
          summary: body.summary ?? null,
          meta: body.meta ?? null,
        }
      }),
    )
      .then((seriesList) => {
        if (!cancelled) setResult({ key: requestKey, series: seriesList })
      })
      .catch((error) => {
        if (!cancelled && !isAbort(error)) setResult({ key: requestKey, error: error.message })
      })

    return () => {
      cancelled = true
    }
  }, [requestKey, deviceId, sensors, start, end, maxPoints, interval])

  const current = result.key === requestKey
  return {
    status: deriveStatus(requestKey, result),
    series: current ? (result.series ?? []) : [],
    error: current ? result.error : null,
  }
}
