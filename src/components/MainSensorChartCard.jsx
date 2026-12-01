import { useEffect, useMemo, useRef, useState } from 'react'
import c3 from 'c3'
import 'c3/c3.css'
import { MAX_CHART_POINTS } from '../config/sensors'
import { useDeviceSensors, useMultiSensorSeries } from '../hooks/useReadings'
import { toRangeIso } from '../utils/dateRange'
import { formatMeasurement } from '../utils/format'

const TICK_FORMAT = '%m-%d %H:%M'
const COMPARISON_COLORS = ['#db2777', '#ea580c', '#0891b2', '#4f46e5', '#65a30d', '#9333ea', '#0f766e', '#b45309']

function getSeriesLabel(sensor) {
  if (sensor.displayName) return sensor.displayName
  return sensor.title && sensor.title !== sensor.code ? `${sensor.code} – ${sensor.title}` : sensor.code
}

function buildChartPayload(nonEmptySeries, scaleMode) {
  const xs = {}
  const columns = []
  const names = {}
  const colors = {}
  const types = {}
  const axes = {}
  const rawLookup = new Map()

  const ranges = nonEmptySeries.map(({ sensor, points, summary }) => {
    const maxAbs = Math.max(
      ...points.map((p) => Math.abs(p.value)),
      Math.abs(summary?.max ?? 0),
      Math.abs(summary?.min ?? 0),
    )
    return { id: sensor.chartId ?? sensor.code, maxAbs }
  })
  const hasSmallScale = ranges.some((r) => r.maxAbs <= 25)
  const hasLargeScale = ranges.some((r) => r.maxAbs > 25)
  const useDualAxis = scaleMode === 'raw' && hasSmallScale && hasLargeScale

  for (const { sensor, points } of nonEmptySeries) {
    const id = sensor.chartId ?? sensor.code
    const xId = `x_${id}`
    xs[id] = xId
    names[id] = getSeriesLabel(sensor)
    colors[id] = sensor.color
    types[id] = sensor.chartType === 'step' ? 'step' : 'line'

    const sorted = [...points].sort((a, b) => new Date(a.time) - new Date(b.time))
    const xCol = [xId]
    const yCol = [id]

    let minVal = Infinity
    let maxVal = -Infinity
    for (const pt of sorted) {
      if (pt.value < minVal) minVal = pt.value
      if (pt.value > maxVal) maxVal = pt.value
    }
    const span = maxVal - minVal

    for (const pt of sorted) {
      const dateObj = new Date(pt.time)
      const tsMs = dateObj.getTime()
      xCol.push(dateObj)
      rawLookup.set(`${id}#${tsMs}`, pt.value)

      if (scaleMode === 'normalized') {
        const norm = span > 0 ? ((pt.value - minVal) / span) * 100 : minVal === 0 ? 0 : 100
        yCol.push(norm)
      } else {
        yCol.push(pt.value)
      }
    }

    columns.push(xCol, yCol)
    if (useDualAxis) {
      const r = ranges.find((item) => item.id === id)
      axes[id] = r && r.maxAbs <= 25 ? 'y2' : 'y'
    } else {
      axes[id] = 'y'
    }
  }

  return { xs, columns, names, colors, types, axes, useDualAxis, rawLookup }
}

export default function MainSensorChartCard({
  deviceId,
  deviceName,
  sensors,
  interval,
  startDate,
  endDate,
  refreshKey,
  comparison,
  selectedSensorCodes,
  allSensorsSelected,
  enabled,
}) {
  const [scaleMode, setScaleMode] = useState('normalized')
  const containerRef = useRef(null)
  const rawLookupRef = useRef(new Map())
  const namesRef = useRef({})

  const { start, end } = useMemo(() => toRangeIso(startDate, endDate), [startDate, endDate])
  const assignedSensors = useMemo(
    () =>
      sensors.filter(
        (item) =>
          item.hasDataForDevice !== false &&
          selectedSensorCodes.includes(item.code),
      ),
    [selectedSensorCodes, sensors],
  )
  const comparisonSensorCodes = useMemo(
    () => comparison?.sensorCodes ?? (comparison?.sensorCode ? [comparison.sensorCode] : []),
    [comparison],
  )
  const { sensors: comparisonDeviceSensors } = useDeviceSensors(comparison?.deviceId ?? '', refreshKey)
  const selectedComparisonSensors = useMemo(() => {
    if (!comparison || comparisonSensorCodes.length === 0) return []
    return comparisonDeviceSensors.filter(
      (item) => item.hasDataForDevice !== false && comparisonSensorCodes.includes(item.code),
    )
  }, [comparison, comparisonDeviceSensors, comparisonSensorCodes])
  const comparisonRange = useMemo(
    () => toRangeIso(comparison?.startDate ?? '', comparison?.endDate ?? ''),
    [comparison?.startDate, comparison?.endDate],
  )

  const { status, series, error } = useMultiSensorSeries({
    deviceId,
    sensors: assignedSensors,
    start,
    end,
    maxPoints: MAX_CHART_POINTS,
    interval,
    refreshKey,
    enabled: Boolean(enabled && deviceId),
  })
  const comparisonResult = useMultiSensorSeries({
    deviceId: comparison?.deviceId ?? '',
    sensors: selectedComparisonSensors,
    start: comparisonRange.start,
    end: comparisonRange.end,
    maxPoints: MAX_CHART_POINTS,
    interval,
    refreshKey,
    enabled: Boolean(enabled && comparison && selectedComparisonSensors.length > 0),
  })

  const nonEmptySeries = useMemo(
    () => series.filter((entry) => entry.points && entry.points.length > 0),
    [series],
  )
  const comparisonSeries = useMemo(
    () =>
      comparisonResult.series
        .filter((entry) => entry.points && entry.points.length > 0)
        .map((entry, index) => ({
          ...entry,
          sensor: {
            ...entry.sensor,
            chartId: `comparison_${comparison.deviceId}_${entry.sensor.code}`,
            displayName: `${comparison.deviceId} · ${getSeriesLabel(entry.sensor)}`,
            color: COMPARISON_COLORS[index % COMPARISON_COLORS.length],
          },
        })),
    [comparison, comparisonResult.series],
  )
  const chartSeries = useMemo(() => [...nonEmptySeries, ...comparisonSeries], [nonEmptySeries, comparisonSeries])

  const payload = useMemo(
    () => buildChartPayload(chartSeries, scaleMode),
    [chartSeries, scaleMode],
  )

  useEffect(() => {
    rawLookupRef.current = payload.rawLookup
    namesRef.current = payload.names
  }, [payload])

  useEffect(() => {
    if (!containerRef.current || chartSeries.length === 0) return undefined

    const yLabel =
      scaleMode === 'normalized'
        ? 'Normalized sensor range (0–100%)'
        : payload.useDualAxis
          ? 'Primary scale (higher-range sensors)'
          : 'Sensor measurement (raw value)'

    const chart = c3.generate({
      bindto: containerRef.current,
      size: { height: 380 },
      data: {
        xs: payload.xs,
        columns: payload.columns,
        names: payload.names,
        colors: payload.colors,
        types: payload.types,
        axes: payload.axes,
      },
      axis: {
        x: {
          type: 'timeseries',
          tick: { count: 8, fit: false, format: TICK_FORMAT },
          label: { text: 'Sensor timestamp', position: 'outer-center' },
        },
        y: {
          label: { text: yLabel, position: 'outer-middle' },
          tick: {
            format: (v) =>
              scaleMode === 'normalized' ? `${Math.round(v)}%` : formatMeasurement(v),
          },
          min: scaleMode === 'normalized' ? 0 : undefined,
          max: scaleMode === 'normalized' ? 100 : undefined,
          padding: scaleMode === 'normalized' ? { top: 15, bottom: 10 } : undefined,
        },
        y2: {
          show: payload.useDualAxis,
          label: { text: 'Secondary scale (lower-range / status sensors)', position: 'outer-middle' },
          tick: { format: formatMeasurement },
        },
      },
      point: { show: false, focus: { expand: { enabled: true, r: 4 } } },
      grid: { x: { show: false }, y: { show: true } },
      legend: { show: true, position: 'bottom' },
      transition: { duration: 0 },
      tooltip: {
        grouped: false,
        format: {
          title: (time) => (time instanceof Date ? time.toLocaleString() : String(time)),
          name: (name, ratio, id) => namesRef.current[id] || name,
          value: (value) =>
            scaleMode === 'normalized' ? `${Number(value).toFixed(1)}% of range` : formatMeasurement(value),
        },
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

    return () => {
      chart.destroy()
    }
  }, [chartSeries.length, payload, scaleMode])

  if (!deviceId) return null

  const totalReadings = series.reduce((acc, item) => acc + (item.summary?.count ?? 0), 0)

  return (
    <section className="analytics-card analytics-main-card" aria-busy={status === 'loading'}>
      <header className="analytics-card__header analytics-main-card__header">
        <div>
          <h2>
            {allSensorsSelected
              ? 'All Assigned Sensors'
              : selectedSensorCodes.length > 1
                ? `Selected Sensors — ${selectedSensorCodes.length}`
                : `Sensor Comparison — ${selectedSensorCodes[0] ?? 'None selected'}`}
            {' — '}{deviceName && deviceName !== deviceId ? `${deviceName} (${deviceId})` : deviceId}
          </h2>
          <p className="analytics-main-card__subtitle">
            Combined time-series view of {allSensorsSelected ? `all ${assignedSensors.length} sensors` : `${assignedSensors.length} selected sensors`} assigned to {deviceId}
            {totalReadings > 0 ? ` (${totalReadings.toLocaleString()} total readings)` : ''}.
            {comparison ? ` Comparing selected sensors from ${comparison.deviceId}.` : ''}
          </p>
        </div>

        <div className="analytics-main-card__controls">
          <div className="analytics-scale-toggle" role="group" aria-label="Y-axis scale mode">
            <button
              type="button"
              aria-pressed={scaleMode === 'normalized'}
              onClick={() => setScaleMode('normalized')}
              title="Normalize each sensor to 0–100% of its own min–max range so sensors with different units remain readable together; hover tooltips still show exact raw values"
            >
              Normalized (0–100% + Raw Tooltip)
            </button>
            <button
              type="button"
              aria-pressed={scaleMode === 'raw'}
              onClick={() => setScaleMode('raw')}
              title="Plot raw sensor values using primary Y and secondary Y2 axes"
            >
              Dual-Axis Raw Values
            </button>
          </div>
          <span className="analytics-card__code">{assignedSensors.length} sensors</span>
        </div>
      </header>

      <div className="analytics-card__body analytics-main-card__body">
        {status === 'loading' && <p className="analytics-state">Loading combined sensor series…</p>}
        {status === 'error' && (
          <p className="analytics-state analytics-state--error" role="alert">
            {error}
          </p>
        )}
        {status === 'success' && nonEmptySeries.length === 0 && (
          <p className="analytics-state">
            {selectedSensorCodes.length === 0
              ? 'Select at least one sensor above to display its readings.'
              : `No sensor readings found for the selected sensors on ${deviceId} in the selected date range.`}
          </p>
        )}
        {status === 'idle' && selectedSensorCodes.length === 0 && (
          <p className="analytics-state">Select at least one primary-device sensor to display a comparison.</p>
        )}
        {comparisonResult.status === 'error' && (
          <p className="analytics-state analytics-state--error" role="alert">
            Unable to load comparison readings: {comparisonResult.error}
          </p>
        )}
        {comparisonResult.status === 'success' && comparisonSeries.length === 0 && comparison && (
          <p className="analytics-state">No comparison readings found for {comparison.deviceId} in its selected date range.</p>
        )}
        {status === 'success' && chartSeries.length > 0 && (
          <div
            ref={containerRef}
            className="c3-chart"
            role="img"
            aria-label={`Combined sensor readings over time for ${deviceId}`}
          />
        )}
      </div>

      {status === 'success' && nonEmptySeries.length > 0 && (
        <p className="analytics-card__note">
          {scaleMode === 'normalized'
            ? 'Each sensor series is scaled to 0–100% of its own [min, max] range to avoid combining incompatible units on a single raw axis. Hover any point to inspect its exact raw value and timestamp, or click a legend item to toggle/isolate a sensor.'
            : payload.useDualAxis
              ? 'Higher-range sensors are plotted on the left Y-axis and lower-range/status sensors on the right Y2-axis. Click any legend item below the chart to hide or isolate individual sensors.'
              : 'Displaying raw sensor values over time. Click any legend item below the chart to hide or isolate individual sensors.'}
        </p>
      )}
    </section>
  )
}
