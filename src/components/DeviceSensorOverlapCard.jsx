import { useEffect, useMemo, useRef, useState } from 'react'
import c3 from 'c3'
import 'c3/c3.css'
import ChartZoomToolbar from './ChartZoomToolbar'
import { AGGREGATION_INTERVALS, buildSensorConfig, MAX_CHART_POINTS } from '../config/sensors'
import { fetchDeviceSensors, fetchReadings } from '../services/readingsApi'
import { toDateTimeRangeIso, toLocalDateTimeInput, validateDateTimeRange } from '../utils/dateRange'
import { formatMeasurement } from '../utils/format'
import {
  buildReadingDateXAxis,
  computeWashSplitCurves,
  detectWashDateFromSeries,
  downloadCsvFile,
  WASH_AFTER_COLOR,
  WASH_BEFORE_COLOR,
} from '../utils/washTrend'

const OVERLAP_PALETTE = [
  '#2563eb', // Royal blue
  '#ea580c', // Burnt orange
  '#059669', // Emerald
  '#db2777', // Pink-magenta
  '#7c3aed', // Violet
  '#0891b2', // Cyan
  '#dc2626', // Red
  '#ca8a04', // Amber-gold
  '#4f46e5', // Indigo
  '#0d9488', // Teal
  '#9333ea', // Purple
  '#65a30d', // Lime
]

const DEVICE_DASH_PATTERNS = [
  null, // solid
  [6, 4], // dashed
  [2, 3], // dotted
  [10, 4, 2, 4], // dash-dot
]

const PREFERRED_DEFAULT_CODES = ['AC', 'PAC', 'AC_P', 'EACT', 'AC_E', 'AC_V', 'VP_AN', 'DC_P']
const MAX_DEVICE_SLOTS = 8

function pickDefaultSensorCodes(activeSensors) {
  if (!activeSensors || activeSensors.length === 0) return []
  for (const preferred of PREFERRED_DEFAULT_CODES) {
    const match = activeSensors.find((s) => s.code === preferred)
    if (match) return [match.code]
  }
  return [activeSensors[0].code]
}

function resolveDefaultDeviceId(devices, slotIndex, usedIds = new Set()) {
  if (!devices || devices.length === 0) return ''
  const preferredBySlot = [
    ['NUC_G6AY118001YK_0', 'SAL26MO0002'],
    ['NUC_G6AY118001YK_1', 'NUC_G6JY1170037R_0', 'SAL26MO0003'],
    ['NUC_G6JY1170037R_0', 'NUC_G6AY118002K8_0'],
    ['NUC_G6AY1180022Y_1', 'NUC_G6AY118002K8_0'],
  ]
  const candidates = preferredBySlot[slotIndex] ?? []
  for (const cand of candidates) {
    if (!usedIds.has(cand) && devices.some((d) => d.id === cand)) {
      return cand
    }
  }
  const unused = devices.find((d) => !usedIds.has(d.id))
  return (unused ?? devices[0]).id
}

function pearsonR(xs, ys) {
  const n = xs.length
  if (n < 3) return null
  let sx = 0
  let sy = 0
  for (let i = 0; i < n; i += 1) {
    sx += xs[i]
    sy += ys[i]
  }
  const mx = sx / n
  const my = sy / n
  let num = 0
  let dx2 = 0
  let dy2 = 0
  for (let i = 0; i < n; i += 1) {
    const dx = xs[i] - mx
    const dy = ys[i] - my
    num += dx * dy
    dx2 += dx * dx
    dy2 += dy * dy
  }
  if (dx2 <= 1e-12 || dy2 <= 1e-12) return null
  return num / Math.sqrt(dx2 * dy2)
}

function buildOverlapPayload(seriesEntries, scaleMode, dashByDevice, showWashTrend, customWashDate) {
  const xs = {}
  const columns = []
  const names = {}
  const colors = {}
  const types = {}
  const axes = {}
  const regions = {}
  const hide = []
  const rawLookup = new Map()
  const allDateObjs = []
  const washSourcePoints = []

  const maxMagnitudes = seriesEntries.map((entry) => {
    let maxAbs = 0
    for (const pt of entry.points) {
      const a = Math.abs(pt.value)
      if (a > maxAbs) maxAbs = a
    }
    return { seriesId: entry.seriesId, maxAbs }
  })

  const nonZeroMaxes = maxMagnitudes.map((m) => m.maxAbs).filter((v) => v > 0)
  const globalPeak = nonZeroMaxes.length > 0 ? Math.max(...nonZeroMaxes) : 0
  const globalSmallestPeak = nonZeroMaxes.length > 0 ? Math.min(...nonZeroMaxes) : 0
  const useDualAxis =
    scaleMode === 'dual_raw' &&
    seriesEntries.length > 1 &&
    globalPeak > 0 &&
    globalSmallestPeak > 0 &&
    globalPeak / globalSmallestPeak >= 6

  const y1Threshold = globalPeak / 6

  seriesEntries.forEach((entry, entryIdx) => {
    const { seriesId, label, color, chartType, points, deviceSlotOrder } = entry
    const xId = `x_${seriesId}`
    xs[seriesId] = xId
    names[seriesId] = label
    colors[seriesId] = color
    types[seriesId] = chartType === 'step' ? 'step' : 'line'

    if (dashByDevice && deviceSlotOrder > 0) {
      const pattern = DEVICE_DASH_PATTERNS[deviceSlotOrder % DEVICE_DASH_PATTERNS.length]
      if (pattern) {
        regions[seriesId] = [{ style: 'dashed' }]
      }
    }

    const sorted = [...points].sort((a, b) => new Date(a.time) - new Date(b.time))
    const xCol = [xId]
    const yCol = [seriesId]

    let minVal = Infinity
    let maxVal = -Infinity
    for (const pt of sorted) {
      if (pt.value < minVal) minVal = pt.value
      if (pt.value > maxVal) maxVal = pt.value
    }
    const span = maxVal - minVal

    for (const pt of sorted) {
      const d = new Date(pt.time)
      const ms = d.getTime()
      allDateObjs.push(d)
      xCol.push(d)
      rawLookup.set(`${seriesId}#${ms}`, pt.value)
      const val =
        scaleMode === 'normalized'
          ? span > 0
            ? ((pt.value - minVal) / span) * 100
            : minVal === 0
              ? 0
              : 100
          : pt.value
      yCol.push(val)
      if (entryIdx === 0) {
        washSourcePoints.push({ timeMs: ms, time: d, value: val })
      }
    }

    columns.push(xCol, yCol)

    if (useDualAxis) {
      const mag = maxMagnitudes.find((m) => m.seriesId === seriesId)?.maxAbs ?? 0
      axes[seriesId] = mag < y1Threshold ? 'y2' : 'y'
    } else {
      axes[seriesId] = 'y'
    }
  })

  let washDateMs = null
  if (showWashTrend && washSourcePoints.length >= 6) {
    washDateMs = customWashDate
      ? new Date(`${customWashDate}T00:00:00`).getTime()
      : detectWashDateFromSeries(washSourcePoints, 'power')
    const { before, after } = computeWashSplitCurves(washSourcePoints, washDateMs)
    if (before.length > 0) {
      xs.__wash_before = 'x___wash_before'
      names.__wash_before = 'Trend before wash'
      colors.__wash_before = WASH_BEFORE_COLOR
      types.__wash_before = 'line'
      axes.__wash_before = 'y'
      columns.push(['x___wash_before', ...before.map((p) => p.time)], ['__wash_before', ...before.map((p) => p.value)])
      if (seriesEntries.length === 1) hide.push(seriesEntries[0].seriesId)
    }
    if (after.length > 0) {
      xs.__wash_after = 'x___wash_after'
      names.__wash_after = 'Trend after wash'
      colors.__wash_after = WASH_AFTER_COLOR
      types.__wash_after = 'line'
      axes.__wash_after = 'y'
      columns.push(['x___wash_after', ...after.map((p) => p.time)], ['__wash_after', ...after.map((p) => p.value)])
    }
  }

  return { xs, columns, names, colors, types, axes, regions, hide, useDualAxis, rawLookup, allDateObjs, washDateMs }
}

export default function DeviceSensorOverlapCard({
  devices,
  devicesStatus,
  devicesError,
  refreshKey,
}) {
  const nextSlotIdRef = useRef(3)
  const [slots, setSlots] = useState([
    { slotId: 1, deviceId: '', sensorCodes: null, search: '' },
    { slotId: 2, deviceId: '', sensorCodes: null, search: '' },
  ])
  const [startDateTime, setStartDateTime] = useState('')
  const [endDateTime, setEndDateTime] = useState('')
  const [interval, setInterval] = useState('auto')
  const [aggOverride, setAggOverride] = useState('auto')
  const [scaleMode, setScaleMode] = useState('normalized')
  const [dashByDevice, setDashByDevice] = useState(true)
  const [showWashTrend, setShowWashTrend] = useState(true)
  const [washDateInput, setWashDateInput] = useState('')
  const [pointAllDates, setPointAllDates] = useState(true)
  const [deviceSensorsMap, setDeviceSensorsMap] = useState({})
  const [readingsState, setReadingsState] = useState({ key: null, series: [], error: null })

  const chartContainerRef = useRef(null)
  const chartInstanceRef = useRef(null)
  const rawLookupRef = useRef(new Map())
  const namesRef = useRef({})

  // Resolve effective deviceId per slot without synchronous setState inside effects
  const resolvedSlots = useMemo(() => {
    const used = new Set()
    return slots.map((slot, idx) => {
      const isValid = slot.deviceId && devices.some((d) => d.id === slot.deviceId)
      const effectiveDeviceId = isValid ? slot.deviceId : resolveDefaultDeviceId(devices, idx, used)
      if (effectiveDeviceId) used.add(effectiveDeviceId)
      const deviceMeta = devices.find((d) => d.id === effectiveDeviceId) ?? null
      return {
        ...slot,
        effectiveDeviceId,
        deviceName: deviceMeta?.name ?? effectiveDeviceId,
        productType: deviceMeta?.productType ?? null,
      }
    })
  }, [devices, slots])

  const uniqueDeviceIdsKey = useMemo(
    () => [...new Set(resolvedSlots.map((s) => s.effectiveDeviceId).filter(Boolean))].sort().join('|'),
    [resolvedSlots],
  )

  // Load assigned/active sensors for every selected device
  useEffect(() => {
    const ids = uniqueDeviceIdsKey ? uniqueDeviceIdsKey.split('|') : []
    if (ids.length === 0) return undefined
    let cancelled = false

    Promise.all(
      ids.map(async (devId) => {
        const body = await fetchDeviceSensors(devId, { cacheKey: `overlap#${refreshKey}` })
        const configured = (body.data ?? [])
          .filter((item) => item.hasDataForDevice !== false)
          .map((item, idx) => ({
            ...buildSensorConfig(item.code, item.title, idx),
            hasDataForDevice: true,
          }))
        return [devId, configured]
      }),
    )
      .then((entries) => {
        if (cancelled) return
        setDeviceSensorsMap((prev) => {
          const next = { ...prev }
          for (const [devId, list] of entries) {
            next[devId] = list
          }
          return next
        })
      })
      .catch(() => {
        // Individual device sensor fetch errors are surfaced during readings query if needed
      })

    return () => {
      cancelled = true
    }
  }, [uniqueDeviceIdsKey, refreshKey])

  // Resolve active sensors and effective selected sensor codes per slot
  const slotsWithSensors = useMemo(() => {
    return resolvedSlots.map((slot) => {
      const activeSensors = deviceSensorsMap[slot.effectiveDeviceId] ?? []
      const activeSet = new Set(activeSensors.map((s) => s.code))
      const effectiveCodes =
        slot.sensorCodes === null
          ? pickDefaultSensorCodes(activeSensors)
          : slot.sensorCodes.filter((code) => activeSet.has(code))
      return {
        ...slot,
        activeSensors,
        sensorsLoaded: Object.hasOwn(deviceSensorsMap, slot.effectiveDeviceId),
        effectiveCodes,
      }
    })
  }, [deviceSensorsMap, resolvedSlots])

  // Compute shared sensors across the currently selected devices for 1-click multi-device overlap
  const sharedSensorChips = useMemo(() => {
    const countByCode = new Map()
    const titleByCode = new Map()
    for (const slot of slotsWithSensors) {
      const seenInSlot = new Set()
      for (const s of slot.activeSensors) {
        if (!seenInSlot.has(s.code)) {
          seenInSlot.add(s.code)
          countByCode.set(s.code, (countByCode.get(s.code) ?? 0) + 1)
          if (s.title && s.title !== s.code) titleByCode.set(s.code, s.title)
        }
      }
    }
    const minCount = slotsWithSensors.length >= 2 ? 2 : 1
    return [...countByCode.entries()]
      .filter(([, cnt]) => cnt >= minCount)
      .sort((a, b) => {
        const prefA = PREFERRED_DEFAULT_CODES.indexOf(a[0])
        const prefB = PREFERRED_DEFAULT_CODES.indexOf(b[0])
        if (prefA !== -1 || prefB !== -1) {
          return (prefA === -1 ? 999 : prefA) - (prefB === -1 ? 999 : prefB)
        }
        return b[1] - a[1] || a[0].localeCompare(b[0])
      })
      .slice(0, 18)
      .map(([code, deviceCount]) => {
        const activeOnAllSupporting = slotsWithSensors
          .filter((s) => s.activeSensors.some((item) => item.code === code))
          .every((s) => s.effectiveCodes.includes(code))
        return {
          code,
          title: titleByCode.get(code) ?? code,
          deviceCount,
          activeOnAllSupporting,
        }
      })
  }, [slotsWithSensors])

  const rangeError = validateDateTimeRange(startDateTime, endDateTime)
  const { start: startIso, end: endIso } = useMemo(
    () => toDateTimeRangeIso(startDateTime, endDateTime),
    [startDateTime, endDateTime],
  )

  // Flatten requested (slot, device, sensor) pairs
  const requestedPairs = useMemo(() => {
    const list = []
    let colorIdx = 0
    slotsWithSensors.forEach((slot, slotIdx) => {
      if (!slot.effectiveDeviceId) return
      for (const code of slot.effectiveCodes) {
        const sensorObj = slot.activeSensors.find((s) => s.code === code)
        if (!sensorObj) continue
        const seriesId = `slot${slot.slotId}_${slot.effectiveDeviceId}_${code}`.replace(/[^A-Za-z0-9_]/g, '_')
        const shortDev =
          slot.deviceName && slot.deviceName !== slot.effectiveDeviceId
            ? `${slot.deviceName} (${slot.effectiveDeviceId})`
            : slot.effectiveDeviceId
        const sensorTitle = sensorObj.title && sensorObj.title !== code ? `${code} – ${sensorObj.title}` : code
        list.push({
          seriesId,
          slotId: slot.slotId,
          deviceSlotOrder: slotIdx,
          deviceId: slot.effectiveDeviceId,
          deviceName: slot.deviceName,
          code,
          sensorTitle,
          label: `${shortDev} • ${sensorTitle}`,
          chartType: sensorObj.chartType,
          aggregation: aggOverride === 'auto' ? sensorObj.aggregation : aggOverride,
          color: OVERLAP_PALETTE[colorIdx % OVERLAP_PALETTE.length],
        })
        colorIdx += 1
      }
    })
    return list
  }, [aggOverride, slotsWithSensors])

  const readingsRequestKey = useMemo(() => {
    if (rangeError || requestedPairs.length === 0) return null
    return JSON.stringify({
      pairs: requestedPairs.map((p) => `${p.seriesId}:${p.aggregation}`),
      startIso,
      endIso,
      interval,
      refreshKey,
    })
  }, [endIso, interval, rangeError, refreshKey, requestedPairs, startIso])

  // Fetch server readings for all selected (device, sensor) pairs in the specified time range
  useEffect(() => {
    if (!readingsRequestKey) return undefined
    let cancelled = false

    Promise.all(
      requestedPairs.map(async (pair) => {
        const body = await fetchReadings(
          {
            deviceId: pair.deviceId,
            code: pair.code,
            start: startIso,
            end: endIso,
            maxPoints: MAX_CHART_POINTS,
            aggregation: pair.aggregation,
            interval,
          },
          { cacheKey: `overlap#${refreshKey}` },
        )
        return {
          ...pair,
          points: body.data ?? [],
          summary: body.summary ?? null,
          meta: body.meta ?? null,
        }
      }),
    )
      .then((seriesResults) => {
        if (!cancelled) {
          setReadingsState({ key: readingsRequestKey, series: seriesResults, error: null })
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setReadingsState({ key: readingsRequestKey, series: [], error: err.message || 'Failed to load readings' })
        }
      })

    return () => {
      cancelled = true
    }
  }, [endIso, interval, readingsRequestKey, refreshKey, requestedPairs, startIso])

  const queryStatus = !readingsRequestKey
    ? 'idle'
    : readingsState.key !== readingsRequestKey
      ? 'loading'
      : readingsState.error
        ? 'error'
        : 'success'

  const loadedSeries = useMemo(
    () => (readingsState.key === readingsRequestKey ? readingsState.series : []),
    [readingsRequestKey, readingsState.key, readingsState.series],
  )
  const nonEmptySeries = useMemo(
    () => loadedSeries.filter((s) => s.points && s.points.length > 0),
    [loadedSeries],
  )

  // Track observed min/max timestamp from loaded server data so quick time presets jump to real data
  const observedBounds = useMemo(() => {
    let minMs = Infinity
    let maxMs = -Infinity
    for (const s of nonEmptySeries) {
      if (s.meta?.start) {
        const ms = new Date(s.meta.start).getTime()
        if (ms < minMs) minMs = ms
      }
      if (s.meta?.end) {
        const ms = new Date(s.meta.end).getTime()
        if (ms > maxMs) maxMs = ms
      }
      for (const pt of s.points) {
        const ms = new Date(pt.time).getTime()
        if (ms < minMs) minMs = ms
        if (ms > maxMs) maxMs = ms
      }
    }
    return {
      minMs: Number.isFinite(minMs) ? minMs : null,
      maxMs: Number.isFinite(maxMs) ? maxMs : null,
    }
  }, [nonEmptySeries])

  const payload = useMemo(
    () => buildOverlapPayload(nonEmptySeries, scaleMode, dashByDevice, showWashTrend, washDateInput),
    [dashByDevice, nonEmptySeries, scaleMode, showWashTrend, washDateInput],
  )

  useEffect(() => {
    rawLookupRef.current = payload.rawLookup
    namesRef.current = payload.names
  }, [payload])

  // Render C3 overlapped chart
  useEffect(() => {
    if (!chartContainerRef.current || nonEmptySeries.length === 0) return undefined

    const xAxisCfg = buildReadingDateXAxis({
      dateValues: payload.allDateObjs,
      showAllDates: pointAllDates,
      label: 'Server reading date',
      format: '%Y-%m-%d',
    })

    const yLabel =
      scaleMode === 'normalized'
        ? 'Normalized Sensor Range (0–100%)'
        : payload.useDualAxis
          ? 'Primary Scale Y1 (Higher-Magnitude Series)'
          : 'Sensor Reading (Raw Server Value)'

    const chart = c3.generate({
      bindto: chartContainerRef.current,
      size: { height: 420 },
      padding: { bottom: 24 },
      data: {
        xs: payload.xs,
        columns: payload.columns,
        names: payload.names,
        colors: payload.colors,
        types: payload.types,
        axes: payload.axes,
        regions: payload.regions,
        hide: payload.hide,
      },
      axis: {
        x: xAxisCfg,
        y: {
          label: { text: yLabel, position: 'outer-middle' },
          tick: {
            format: (v) => (scaleMode === 'normalized' ? `${Math.round(v)}%` : formatMeasurement(v)),
          },
          min: scaleMode === 'normalized' ? 0 : undefined,
          max: scaleMode === 'normalized' ? 100 : undefined,
          padding: scaleMode === 'normalized' ? { top: 14, bottom: 10 } : undefined,
        },
        y2: {
          show: payload.useDualAxis,
          label: { text: 'Secondary Scale Y2 (Lower-Magnitude / Voltage / Status)', position: 'outer-middle' },
          tick: { format: formatMeasurement },
        },
      },
      point: { show: false, focus: { expand: { enabled: true, r: 4.5 } } },
      grid: {
        x: {
          show: true,
          lines:
            showWashTrend && payload.washDateMs
              ? [{ value: new Date(payload.washDateMs), text: 'Panels washed', position: 'end' }]
              : [],
        },
        y: { show: true },
      },
      legend: { show: true, position: 'bottom' },
      zoom: { enabled: true, rescale: true },
      transition: { duration: 0 },
      tooltip: {
        grouped: false,
        contents: function (d, defaultTitleFormat, defaultValueFormat, color) {
          void defaultValueFormat
          if (!d || d.length === 0) return ''
          const pt = d[0]
          const tsMs = pt.x instanceof Date ? pt.x.getTime() : new Date(pt.x).getTime()
          const title = pt.x instanceof Date ? pt.x.toLocaleString() : defaultTitleFormat(pt.x)
          const rows = d
            .map((item) => {
              const rawVal = rawLookupRef.current.get(`${item.id}#${tsMs}`)
              const rawText = rawVal !== undefined ? formatMeasurement(rawVal) : formatMeasurement(item.value)
              const normSuffix =
                scaleMode === 'normalized' && rawVal !== undefined
                  ? ` <span style="color:#6b7280;font-size:11px">(${Number(item.value).toFixed(1)}%)</span>`
                  : ''
              const label = namesRef.current[item.id] || item.name
              const swatch = color(item.id)
              return `<tr class="c3-tooltip-name-${item.id}">
                <td class="name"><span style="background-color:${swatch}"></span>${label}</td>
                <td class="value">${rawText}${normSuffix}</td>
              </tr>`
            })
            .join('')
          return `<table class="c3-tooltip"><tbody><tr><th colspan="2">${title}</th></tr>${rows}</tbody></table>`
        },
      },
    })

    chartInstanceRef.current = chart
    return () => {
      chart.destroy()
      chartInstanceRef.current = null
    }
  }, [nonEmptySeries.length, payload, pointAllDates, scaleMode, showWashTrend])

  function handleDownloadOverlapCsv() {
    const rows = []
    nonEmptySeries.forEach((entry) => {
      entry.points.forEach((pt) => {
        const ms = new Date(pt.time).getTime()
        const washPhase = payload.washDateMs
          ? ms < payload.washDateMs
            ? 'Before wash'
            : 'After wash'
          : 'All'
        rows.push([pt.time, entry.deviceId, entry.deviceName, entry.code, pt.value, washPhase])
      })
    })
    downloadCsvFile(
      'multi_device_sensor_overlap.csv',
      ['timestamp', 'device_id', 'device_name', 'sensor_code', 'raw_value', 'wash_phase'],
      rows,
    )
  }

  // Compute pairwise aligned correlation across overlapped device-sensor series
  const crossDeviceCorrelations = useMemo(() => {
    if (nonEmptySeries.length < 2) return []
    const maps = nonEmptySeries.map((entry) => {
      const m = new Map()
      for (const pt of entry.points) {
        m.set(new Date(pt.time).getTime(), pt.value)
      }
      return { entry, m }
    })
    const pairs = []
    for (let i = 0; i < maps.length; i += 1) {
      for (let j = i + 1; j < maps.length; j += 1) {
        const a = maps[i]
        const b = maps[j]
        const xs = []
        const ys = []
        for (const [ts, va] of a.m.entries()) {
          if (b.m.has(ts)) {
            xs.push(va)
            ys.push(b.m.get(ts))
          }
        }
        if (xs.length >= 4) {
          const r = pearsonR(xs, ys)
          if (r !== null) {
            pairs.push({
              id: `${a.entry.seriesId}__${b.entry.seriesId}`,
              labelA: `${a.entry.deviceName} (${a.entry.code})`,
              labelB: `${b.entry.deviceName} (${b.entry.code})`,
              sameDevice: a.entry.deviceId === b.entry.deviceId,
              alignedCount: xs.length,
              r,
            })
          }
        }
      }
    }
    pairs.sort((a, b) => Math.abs(b.r) - Math.abs(a.r))
    return pairs.slice(0, 10)
  }, [nonEmptySeries])

  // Handlers
  function handleAddSlot() {
    if (slots.length >= MAX_DEVICE_SLOTS) return
    const nextId = nextSlotIdRef.current
    nextSlotIdRef.current += 1
    setSlots((prev) => [...prev, { slotId: nextId, deviceId: '', sensorCodes: null, search: '' }])
  }

  function handleRemoveSlot(slotId) {
    setSlots((prev) => (prev.length > 1 ? prev.filter((s) => s.slotId !== slotId) : prev))
  }

  function handleDeviceChange(slotId, nextDeviceId) {
    setSlots((prev) =>
      prev.map((s) => (s.slotId === slotId ? { ...s, deviceId: nextDeviceId, sensorCodes: null } : s)),
    )
  }

  function handleSearchChange(slotId, search) {
    setSlots((prev) => prev.map((s) => (s.slotId === slotId ? { ...s, search } : s)))
  }

  function handleToggleSlotSensor(slotId, code, checked, currentEffectiveCodes) {
    setSlots((prev) =>
      prev.map((s) => {
        if (s.slotId !== slotId) return s
        const base = s.sensorCodes === null ? currentEffectiveCodes : s.sensorCodes
        const nextCodes = checked ? [...new Set([...base, code])] : base.filter((c) => c !== code)
        return { ...s, sensorCodes: nextCodes }
      }),
    )
  }

  function handleSetSlotSensors(slotId, codes) {
    setSlots((prev) => prev.map((s) => (s.slotId === slotId ? { ...s, sensorCodes: codes } : s)))
  }

  function handleToggleSharedSensor(code, currentlyAllActive) {
    setSlots((prev) =>
      prev.map((slot) => {
        const resolved = slotsWithSensors.find((s) => s.slotId === slot.slotId)
        if (!resolved) return slot
        const supportsCode = resolved.activeSensors.some((s) => s.code === code)
        if (!supportsCode) return slot
        const base = resolved.effectiveCodes
        const nextCodes = currentlyAllActive
          ? base.filter((c) => c !== code)
          : [...new Set([...base, code])]
        return { ...slot, sensorCodes: nextCodes }
      }),
    )
  }

  function applyQuickPreset(presetKey) {
    const hasDevice = (id) => devices.some((d) => d.id === id)
    if (presetKey === 'houpe_pair') {
      const ids = ['NUC_G6AY118001YK_0', 'NUC_G6AY118001YK_1'].filter(hasDevice)
      if (ids.length > 0) {
        setSlots(
          ids.map((id, idx) => ({
            slotId: idx + 1,
            deviceId: id,
            sensorCodes: ['AC'],
            search: '',
          })),
        )
        nextSlotIdRef.current = ids.length + 1
        setScaleMode('single_raw')
      }
    } else if (presetKey === 'four_sites') {
      const ids = [
        'NUC_G6AY118001YK_0',
        'NUC_G6JY1170037R_0',
        'NUC_G6AY118002K8_0',
        'NUC_G6AY1180022Y_1',
      ].filter(hasDevice)
      if (ids.length > 0) {
        setSlots(
          ids.map((id, idx) => ({
            slotId: idx + 1,
            deviceId: id,
            sensorCodes: ['AC'],
            search: '',
          })),
        )
        nextSlotIdRef.current = ids.length + 1
        setScaleMode('normalized')
      }
    } else if (presetKey === 'electrical_overlap') {
      const target = ['NUC_G6AY118001YK_0', 'NUC_G6JY1170037R_0', 'SAL26MO0002'].find(hasDevice) ?? devices[0]?.id
      if (target) {
        const codes = target.startsWith('SAL26') ? ['AC_P', 'AC_V', 'AC_C'] : ['AC', 'DC_P', 'VP_AN']
        setSlots([{ slotId: 1, deviceId: target, sensorCodes: codes, search: '' }])
        nextSlotIdRef.current = 2
        setScaleMode('normalized')
      }
    } else if (presetKey === 'sal_monitors') {
      const ids = ['SAL26MO0002', 'SAL26MO0003'].filter(hasDevice)
      if (ids.length > 0) {
        setSlots(
          ids.map((id, idx) => ({
            slotId: idx + 1,
            deviceId: id,
            sensorCodes: ['AC_P', 'AC_V'],
            search: '',
          })),
        )
        nextSlotIdRef.current = ids.length + 1
        setScaleMode('dual_raw')
      }
    }
  }

  function applyQuickTimeWindow(windowKey) {
    const anchorMs = observedBounds.maxMs ?? new Date('2026-11-15T18:00:00Z').getTime()
    if (windowKey === 'full') {
      setStartDateTime('')
      setEndDateTime('')
      setInterval('auto')
      return
    }
    if (windowKey === '24h') {
      setStartDateTime(toLocalDateTimeInput(new Date(anchorMs - 24 * 3600 * 1000)))
      setEndDateTime(toLocalDateTimeInput(new Date(anchorMs)))
      setInterval('5m')
      return
    }
    if (windowKey === '7d') {
      setStartDateTime(toLocalDateTimeInput(new Date(anchorMs - 7 * 24 * 3600 * 1000)))
      setEndDateTime(toLocalDateTimeInput(new Date(anchorMs)))
      setInterval('30m')
      return
    }
    if (windowKey === '30d') {
      setStartDateTime(toLocalDateTimeInput(new Date(anchorMs - 30 * 24 * 3600 * 1000)))
      setEndDateTime(toLocalDateTimeInput(new Date(anchorMs)))
      setInterval('1h')
      return
    }
    if (windowKey === 'solar_day') {
      const d = new Date(anchorMs - 24 * 3600 * 1000)
      const yyyy = d.getFullYear()
      const mm = String(d.getMonth() + 1).padStart(2, '0')
      const dd = String(d.getDate()).padStart(2, '0')
      setStartDateTime(`${yyyy}-${mm}-${dd}T06:00`)
      setEndDateTime(`${yyyy}-${mm}-${dd}T18:30`)
      setInterval('5m')
      return
    }
    if (windowKey === 'jun_dry') {
      setStartDateTime('2026-06-15T00:00')
      setEndDateTime('2026-06-30T23:59')
      setInterval('1h')
      return
    }
    if (windowKey === 'sep_wash') {
      setStartDateTime('2026-09-18T00:00')
      setEndDateTime('2026-09-30T23:59')
      setInterval('1h')
    }
  }

  const totalMatchedSamples = loadedSeries.reduce((sum, item) => sum + (item.summary?.count ?? 0), 0)
  const activeDevicesCount = new Set(requestedPairs.map((p) => p.deviceId)).size

  return (
    <section className="analytics-card overlap-sensor-card" aria-busy={queryStatus === 'loading'}>
      <header className="analytics-card__header analytics-main-card__header">
        <div>
          <h2>Multi-Device Sensor Overlap Analysis (Custom Time-Range Server Query)</h2>
          <p className="analytics-main-card__subtitle">
            Overlap any combination of devices and their assigned sensors from MongoDB across an exact date &amp; time
            window — keeping all existing dashboard graphs intact above and below.
          </p>
        </div>

        <div className="analytics-main-card__controls">
          <label className="wash-toggle-check">
            <input
              type="checkbox"
              checked={showWashTrend}
              onChange={(e) => setShowWashTrend(e.target.checked)}
            />
            <span>Show wash trend curves</span>
          </label>
          {showWashTrend && (
            <label className="wash-date-inline" title="Pick panel wash split date or leave blank for auto-detection">
              <span>Wash date:</span>
              <input
                type="date"
                value={washDateInput}
                onChange={(e) => setWashDateInput(e.target.value)}
              />
            </label>
          )}
          <label className="wash-toggle-check">
            <input
              type="checkbox"
              checked={pointAllDates}
              onChange={(e) => setPointAllDates(e.target.checked)}
            />
            <span>Point all reading dates</span>
          </label>
          <div className="analytics-scale-toggle" role="group" aria-label="Overlap Y-axis scale mode">
            <button
              type="button"
              aria-pressed={scaleMode === 'normalized'}
              onClick={() => setScaleMode('normalized')}
              title="Normalize every device-sensor curve to 0–100% of its range so mixed units overlap cleanly"
            >
              Normalized (0–100%)
            </button>
            <button
              type="button"
              aria-pressed={scaleMode === 'dual_raw'}
              onClick={() => setScaleMode('dual_raw')}
              title="Plot raw values using Y1 for large-scale sensors and Y2 for smaller-scale sensors"
            >
              Dual-Axis Raw (Y1/Y2)
            </button>
            <button
              type="button"
              aria-pressed={scaleMode === 'single_raw'}
              onClick={() => setScaleMode('single_raw')}
              title="Plot all selected series on one shared raw Y-axis for direct 1:1 magnitude comparison"
            >
              1:1 Shared Raw Axis
            </button>
          </div>

          <button
            type="button"
            className={`dilmah-rain-btn ${dashByDevice ? 'dilmah-rain-btn--active' : ''}`}
            onClick={() => setDashByDevice((v) => !v)}
            title="Distinguish overlapped devices using solid vs. dashed line styles in addition to color"
          >
            Device Line Styles: {dashByDevice ? 'ON' : 'OFF'}
          </button>

          {nonEmptySeries.length > 0 && (
            <button
              type="button"
              className="dilmah-rain-btn dilmah-rain-btn--active"
              onClick={handleDownloadOverlapCsv}
            >
              Download CSV
            </button>
          )}
        </div>
      </header>

      {/* Quick Multi-Device Overlap Presets */}
      <div className="overlap-preset-bar">
        <span className="overlap-bar-label">Quick Presets:</span>
        <button type="button" className="overlap-chip-btn" onClick={() => applyQuickPreset('houpe_pair')}>
          Houpe #1 vs #2 (AC Power)
        </button>
        <button type="button" className="overlap-chip-btn" onClick={() => applyQuickPreset('four_sites')}>
          4 Dilmah Sites (AC Power)
        </button>
        <button type="button" className="overlap-chip-btn" onClick={() => applyQuickPreset('electrical_overlap')}>
          Multi-Sensor Overlap (AC + DC + Voltage)
        </button>
        <button type="button" className="overlap-chip-btn" onClick={() => applyQuickPreset('sal_monitors')}>
          SAL26 Monitors (AC_P + AC_V)
        </button>
      </div>

      {/* Precision Specific Time Range + Interval + Aggregation Bar */}
      <div className="overlap-time-panel">
        <div className="overlap-time-grid">
          <label>
            Start Date &amp; Time
            <input
              type="datetime-local"
              value={startDateTime}
              max={endDateTime || undefined}
              onChange={(e) => setStartDateTime(e.target.value)}
            />
          </label>

          <label>
            End Date &amp; Time
            <input
              type="datetime-local"
              value={endDateTime}
              min={startDateTime || undefined}
              onChange={(e) => setEndDateTime(e.target.value)}
            />
          </label>

          <label>
            Bucket Interval
            <select value={interval} onChange={(e) => setInterval(e.target.value)}>
              {AGGREGATION_INTERVALS.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>

          <label>
            Bucket Aggregation
            <select value={aggOverride} onChange={(e) => setAggOverride(e.target.value)}>
              <option value="auto">Auto (Sensor Default)</option>
              <option value="avg">Average (avg)</option>
              <option value="max">Peak / Maximum (max)</option>
              <option value="min">Minimum (min)</option>
              <option value="last">Last Reading (last)</option>
            </select>
          </label>
        </div>

        <div className="overlap-quick-windows">
          <span className="overlap-bar-label">Time Window Shortcuts:</span>
          <button
            type="button"
            className={`overlap-chip-btn ${!startDateTime && !endDateTime ? 'overlap-chip-btn--active' : ''}`}
            onClick={() => applyQuickTimeWindow('full')}
          >
            Full Server Range
          </button>
          <button type="button" className="overlap-chip-btn" onClick={() => applyQuickTimeWindow('solar_day')}>
            Single Solar Day (06:00–18:30)
          </button>
          <button type="button" className="overlap-chip-btn" onClick={() => applyQuickTimeWindow('24h')}>
            Latest 24 Hours
          </button>
          <button type="button" className="overlap-chip-btn" onClick={() => applyQuickTimeWindow('7d')}>
            Latest 7 Days
          </button>
          <button type="button" className="overlap-chip-btn" onClick={() => applyQuickTimeWindow('30d')}>
            Latest 30 Days
          </button>
          <button type="button" className="overlap-chip-btn" onClick={() => applyQuickTimeWindow('jun_dry')}>
            Jun Dry Peak (Jun 15–30)
          </button>
          <button type="button" className="overlap-chip-btn" onClick={() => applyQuickTimeWindow('sep_wash')}>
            Sep Monsoon Recovery (Sep 18–30)
          </button>
        </div>

        {rangeError && (
          <p className="analytics-state analytics-state--error" role="alert" style={{ marginTop: 8 }}>
            {rangeError}
          </p>
        )}
      </div>

      {/* Shared Sensor Quick-Selector Across Selected Devices */}
      {sharedSensorChips.length > 0 && (
        <div className="overlap-shared-bar">
          <span className="overlap-bar-label">
            Toggle Common Sensor Across Selected Devices ({slotsWithSensors.length}):
          </span>
          <div className="overlap-shared-chips">
            {sharedSensorChips.map((chip) => (
              <button
                key={chip.code}
                type="button"
                className={`overlap-chip-btn ${chip.activeOnAllSupporting ? 'overlap-chip-btn--active' : ''}`}
                onClick={() => handleToggleSharedSensor(chip.code, chip.activeOnAllSupporting)}
                title={`${chip.title} — available on ${chip.deviceCount} of ${slotsWithSensors.length} selected device(s)`}
              >
                {chip.code}
                {chip.title !== chip.code ? ` (${chip.title})` : ''} · {chip.deviceCount}/{slotsWithSensors.length}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Per-Device Sensor Assignment Slots */}
      <div className="overlap-slots-header">
        <strong>
          Devices &amp; Device-Specific Sensors ({slotsWithSensors.length} of {MAX_DEVICE_SLOTS} device slots)
        </strong>
        <button
          type="button"
          className="overlap-add-device-btn"
          onClick={handleAddSlot}
          disabled={slots.length >= MAX_DEVICE_SLOTS || devices.length === 0}
        >
          + Add Another Device to Overlap
        </button>
      </div>

      {devicesStatus === 'loading' && <p className="analytics-state">Loading devices from server…</p>}
      {devicesStatus === 'error' && (
        <p className="analytics-state analytics-state--error" role="alert">
          Unable to load server devices: {devicesError}
        </p>
      )}

      {devices.length > 0 && (
        <div className="overlap-slots-grid">
          {slotsWithSensors.map((slot, idx) => {
            const q = slot.search.trim().toLowerCase()
            const filteredDevices = q
              ? devices.filter(
                  (d) =>
                    d.id.toLowerCase().includes(q) ||
                    (d.name && d.name.toLowerCase().includes(q)) ||
                    (d.productType && d.productType.toLowerCase().includes(q)) ||
                    d.id === slot.effectiveDeviceId,
                )
              : devices

            return (
              <div key={slot.slotId} className="overlap-slot-card">
                <div className="overlap-slot-card__top">
                  <span className="overlap-slot-badge">
                    Device #{idx + 1}{' '}
                    {dashByDevice && idx > 0 ? '(Dashed)' : '(Solid)'}
                  </span>
                  {slotsWithSensors.length > 1 && (
                    <button
                      type="button"
                      className="overlap-slot-remove"
                      onClick={() => handleRemoveSlot(slot.slotId)}
                      aria-label={`Remove device slot ${idx + 1}`}
                    >
                      Remove
                    </button>
                  )}
                </div>

                <div className="overlap-slot-device-controls">
                  <input
                    type="search"
                    placeholder={`Filter ${devices.length} devices by name or ID…`}
                    value={slot.search}
                    onChange={(e) => handleSearchChange(slot.slotId, e.target.value)}
                    aria-label={`Filter devices for slot ${idx + 1}`}
                  />
                  <select
                    value={slot.effectiveDeviceId}
                    onChange={(e) => handleDeviceChange(slot.slotId, e.target.value)}
                    aria-label={`Select device for slot ${idx + 1}`}
                  >
                    {filteredDevices.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name && d.name !== d.id ? `${d.name} (${d.id})` : d.id}
                        {d.productType ? ` · ${d.productType}` : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="overlap-slot-sensor-header">
                  <span>
                    Assigned Active Sensors ({slot.effectiveCodes.length} / {slot.activeSensors.length} selected)
                  </span>
                  <div className="overlap-slot-sensor-actions">
                    <button
                      type="button"
                      onClick={() =>
                        handleSetSlotSensors(
                          slot.slotId,
                          slot.activeSensors.slice(0, 6).map((s) => s.code),
                        )
                      }
                      title="Select up to 6 sensors for this device"
                    >
                      Top 6
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        handleSetSlotSensors(
                          slot.slotId,
                          slot.activeSensors.map((s) => s.code),
                        )
                      }
                    >
                      All ({slot.activeSensors.length})
                    </button>
                    <button type="button" onClick={() => handleSetSlotSensors(slot.slotId, [])}>
                      Clear
                    </button>
                  </div>
                </div>

                {!slot.sensorsLoaded ? (
                  <p className="overlap-slot-hint">Loading sensors for {slot.effectiveDeviceId}…</p>
                ) : slot.activeSensors.length === 0 ? (
                  <p className="overlap-slot-hint">No active sensors found for {slot.effectiveDeviceId}.</p>
                ) : (
                  <div className="overlap-slot-sensors-list">
                    {slot.activeSensors.map((sensor) => {
                      const checked = slot.effectiveCodes.includes(sensor.code)
                      const pairMatch = requestedPairs.find(
                        (p) => p.slotId === slot.slotId && p.code === sensor.code,
                      )
                      return (
                        <label
                          key={sensor.code}
                          className={`overlap-sensor-pill ${checked ? 'overlap-sensor-pill--checked' : ''}`}
                          style={checked && pairMatch ? { borderColor: pairMatch.color } : undefined}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) =>
                              handleToggleSlotSensor(
                                slot.slotId,
                                sensor.code,
                                e.target.checked,
                                slot.effectiveCodes,
                              )
                            }
                          />
                          {checked && pairMatch && (
                            <span
                              className="dilmah-color-dot"
                              style={{ backgroundColor: pairMatch.color }}
                            />
                          )}
                          <span>
                            <strong>{sensor.code}</strong>
                            {sensor.title && sensor.title !== sensor.code ? ` – ${sensor.title}` : ''}
                          </span>
                        </label>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {/* KPI Strip */}
      <dl className="analytics-stats dilmah-trend-kpis">
        <div>
          <dt>OVERLAPPED DEVICES</dt>
          <dd>{activeDevicesCount}</dd>
        </div>
        <div>
          <dt>OVERLAPPED SENSOR SERIES</dt>
          <dd>
            {nonEmptySeries.length} / {requestedPairs.length} active
          </dd>
        </div>
        <div>
          <dt>MATCHED SERVER SAMPLES</dt>
          <dd>{totalMatchedSamples.toLocaleString()}</dd>
        </div>
        <div>
          <dt>OBSERVED WINDOW</dt>
          <dd>
            {observedBounds.minMs && observedBounds.maxMs
              ? `${new Date(observedBounds.minMs).toLocaleDateString()} → ${new Date(observedBounds.maxMs).toLocaleDateString()}`
              : startDateTime || endDateTime
                ? 'Custom Filter'
                : 'Full History'}
          </dd>
        </div>
      </dl>

      {/* Overlapped C3 Graph */}
      <div className="analytics-card__body analytics-main-card__body">
        {queryStatus === 'idle' && requestedPairs.length === 0 && (
          <p className="analytics-state">
            Check at least one sensor in the device cards above to overlap their readings.
          </p>
        )}
        {queryStatus === 'loading' && (
          <p className="analytics-state">
            Querying MongoDB readings for {requestedPairs.length} device-sensor series…
          </p>
        )}
        {queryStatus === 'error' && (
          <p className="analytics-state analytics-state--error" role="alert">
            {readingsState.error}
          </p>
        )}
        {queryStatus === 'success' && nonEmptySeries.length === 0 && (
          <p className="analytics-state">
            No sensor readings found for the selected device-sensor pairs inside this time window. Click{' '}
            <strong>Full Server Range</strong> above to view their available timestamps.
          </p>
        )}
        {nonEmptySeries.length > 0 && (
          <div className="c3-chart-wrap">
            <ChartZoomToolbar chartRef={chartInstanceRef} />
            <div
              ref={chartContainerRef}
              className="c3-chart"
              role="img"
              aria-label="Overlapped multi-device sensor time-series graph"
            />
          </div>
        )}
      </div>

      {nonEmptySeries.length > 0 && (
        <p className="analytics-card__note">
          Scroll or drag on the chart to zoom further inside your selected time range; hover any timestamp to view exact
          raw server readings, or click legend items to isolate specific device-sensor pairs.
        </p>
      )}

      {/* Overlapped Series Statistics Table */}
      {nonEmptySeries.length > 0 && (
        <div className="analytics-eda-table-wrap dilmah-summary-table-wrap">
          <table className="analytics-eda-table">
            <thead>
              <tr>
                <th>Device</th>
                <th>Sensor Code &amp; Title</th>
                <th>Axis</th>
                <th>Bucket Points</th>
                <th>Raw Samples</th>
                <th>Min</th>
                <th>Max</th>
                <th>Mean</th>
                <th>Latest</th>
                <th>Series Span in Window</th>
              </tr>
            </thead>
            <tbody>
              {nonEmptySeries.map((item) => (
                <tr key={item.seriesId}>
                  <td>
                    <span className="analytics-eda-badge" style={{ borderLeftColor: item.color }}>
                      <strong>{item.deviceName}</strong>
                      {item.deviceName !== item.deviceId ? ` (${item.deviceId})` : ''}
                    </span>
                  </td>
                  <td>{item.sensorTitle}</td>
                  <td>{payload.axes[item.seriesId] === 'y2' ? 'Right (Y2)' : 'Left (Y1)'}</td>
                  <td>{item.points.length.toLocaleString()}</td>
                  <td>{(item.summary?.count ?? item.points.length).toLocaleString()}</td>
                  <td>{item.summary ? formatMeasurement(item.summary.min) : '—'}</td>
                  <td>{item.summary ? formatMeasurement(item.summary.max) : '—'}</td>
                  <td>{item.summary ? formatMeasurement(item.summary.avg) : '—'}</td>
                  <td>{item.summary ? formatMeasurement(item.summary.latest) : '—'}</td>
                  <td>
                    {item.points.length > 0
                      ? `${new Date(item.points[0].time).toLocaleString()} → ${new Date(item.points[item.points.length - 1].time).toLocaleString()}`
                      : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Cross-Device / Cross-Sensor Timestamp Alignment Correlation Table */}
      {crossDeviceCorrelations.length > 0 && (
        <div className="analytics-eda-table-wrap dilmah-summary-table-wrap">
          <table className="analytics-eda-table">
            <thead>
              <tr>
                <th>Overlapped Pair A</th>
                <th>Overlapped Pair B</th>
                <th>Scope</th>
                <th>Aligned Time Buckets</th>
                <th>Pearson Correlation (r)</th>
                <th>Overlap Relationship</th>
              </tr>
            </thead>
            <tbody>
              {crossDeviceCorrelations.map((row) => (
                <tr key={row.id}>
                  <td>
                    <strong>{row.labelA}</strong>
                  </td>
                  <td>
                    <strong>{row.labelB}</strong>
                  </td>
                  <td>{row.sameDevice ? 'Same Device' : 'Cross-Device'}</td>
                  <td>{row.alignedCount.toLocaleString()}</td>
                  <td className={row.r >= 0 ? 'analytics-eda-pos' : 'analytics-eda-neg'}>
                    {row.r >= 0 ? '+' : ''}
                    {row.r.toFixed(4)}
                  </td>
                  <td>
                    {row.r >= 0.85
                      ? 'Strong synchronous co-movement (track same irradiance / load profile)'
                      : row.r >= 0.4
                        ? 'Moderate positive overlap'
                        : row.r <= -0.4
                          ? 'Inverse movement (one drops as the other rises)'
                          : 'Independent / uncorrelated behaviour'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
