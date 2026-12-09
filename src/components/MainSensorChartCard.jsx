import { useEffect, useMemo, useRef, useState } from 'react'
import c3 from 'c3'
import 'c3/c3.css'
import ChartZoomToolbar from './ChartZoomToolbar'
import { MAX_CHART_POINTS } from '../config/sensors'
import { useDeviceSensors, useMultiSensorSeries } from '../hooks/useReadings'
import { toRangeIso } from '../utils/dateRange'
import { formatMeasurement } from '../utils/format'
import {
  buildReadingDateXAxis,
  computeWashSplitCurves,
  detectWashDateFromSeries,
  downloadCsvFile,
  WASH_AFTER_COLOR,
  WASH_BEFORE_COLOR,
} from '../utils/washTrend'

const COMPARISON_COLORS = ['#db2777', '#ea580c', '#0891b2', '#4f46e5', '#65a30d', '#9333ea', '#0f766e', '#b45309']

function getSeriesLabel(sensor) {
  if (sensor.displayName) return sensor.displayName
  return sensor.title && sensor.title !== sensor.code ? `${sensor.code} – ${sensor.title}` : sensor.code
}

function buildChartPayload(nonEmptySeries, scaleMode, showWashTrend, customWashDate) {
  const xs = {}
  const columns = []
  const names = {}
  const colors = {}
  const types = {}
  const axes = {}
  const rawLookup = new Map()
  const hide = []
  const allDateObjs = []
  const washSourcePoints = []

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

  nonEmptySeries.forEach(({ sensor, points }, sIdx) => {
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
      allDateObjs.push(dateObj)
      xCol.push(dateObj)
      rawLookup.set(`${id}#${tsMs}`, pt.value)

      const plottedVal =
        scaleMode === 'normalized'
          ? span > 0
            ? ((pt.value - minVal) / span) * 100
            : minVal === 0
              ? 0
              : 100
          : pt.value
      yCol.push(plottedVal)

      if (sIdx === 0) {
        washSourcePoints.push({ timeMs: tsMs, time: dateObj, value: plottedVal })
      }
    }

    columns.push(xCol, yCol)
    if (useDualAxis) {
      const r = ranges.find((item) => item.id === id)
      axes[id] = r && r.maxAbs <= 25 ? 'y2' : 'y'
    } else {
      axes[id] = 'y'
    }
  })

  let washDateMs = null
  if (showWashTrend && washSourcePoints.length >= 4) {
    washDateMs = customWashDate
      ? new Date(`${customWashDate}T00:00:00`).getTime()
      : detectWashDateFromSeries(washSourcePoints, 'power')

    const { before, after } = computeWashSplitCurves(washSourcePoints, washDateMs)
    if (before.length > 0) {
      const beforeId = '__wash_before'
      xs[beforeId] = 'x___wash_before'
      names[beforeId] = 'Trend before wash'
      colors[beforeId] = WASH_BEFORE_COLOR
      types[beforeId] = 'line'
      axes[beforeId] = 'y'
      columns.push(['x___wash_before', ...before.map((p) => p.time)], [beforeId, ...before.map((p) => p.value)])
      if (nonEmptySeries.length === 1) {
        hide.push(nonEmptySeries[0].sensor.chartId ?? nonEmptySeries[0].sensor.code)
      }
    }
    if (after.length > 0) {
      const afterId = '__wash_after'
      xs[afterId] = 'x___wash_after'
      names[afterId] = 'Trend after wash'
      colors[afterId] = WASH_AFTER_COLOR
      types[afterId] = 'line'
      axes[afterId] = 'y'
      columns.push(['x___wash_after', ...after.map((p) => p.time)], [afterId, ...after.map((p) => p.value)])
    }
  }

  return { xs, columns, names, colors, types, axes, hide, useDualAxis, rawLookup, allDateObjs, washDateMs }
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
  const [showWashTrend, setShowWashTrend] = useState(true)
  const [washDateInput, setWashDateInput] = useState('')
  const [pointAllDates, setPointAllDates] = useState(true)
  const containerRef = useRef(null)
  const chartRef = useRef(null)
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
    () => buildChartPayload(chartSeries, scaleMode, showWashTrend, washDateInput),
    [chartSeries, scaleMode, showWashTrend, washDateInput],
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

    const xAxisCfg = buildReadingDateXAxis({
      dateValues: payload.allDateObjs,
      showAllDates: pointAllDates,
      label: 'Server reading date',
      format: '%Y-%m-%d',
    })

    const chart = c3.generate({
      bindto: containerRef.current,
      size: { height: 400 },
      padding: { bottom: 24 },
      data: {
        xs: payload.xs,
        columns: payload.columns,
        names: payload.names,
        colors: payload.colors,
        types: payload.types,
        axes: payload.axes,
        hide: payload.hide,
      },
      axis: {
        x: xAxisCfg,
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
      grid: {
        x: {
          show: false,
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

    chartRef.current = chart
    return () => {
      chart.destroy()
      chartRef.current = null
    }
  }, [chartSeries.length, payload, pointAllDates, scaleMode, showWashTrend])

  function handleDownloadCsv() {
    const rows = []
    chartSeries.forEach(({ sensor, points }) => {
      const id = sensor.chartId ?? sensor.code
      const label = payload.names[id] || sensor.code
      points.forEach((pt) => {
        const ms = new Date(pt.time).getTime()
        const washPhase = payload.washDateMs
          ? ms < payload.washDateMs
            ? 'Before wash'
            : 'After wash'
          : 'All'
        rows.push([pt.time, id, label, pt.value, washPhase, interval])
      })
    })
    downloadCsvFile(
      `${deviceId}_sensor_readings.csv`,
      ['timestamp', 'series_id', 'series_label', 'raw_value', 'wash_phase', 'interval'],
      rows,
    )
  }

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
          <label className="wash-toggle-check">
            <input
              type="checkbox"
              checked={showWashTrend}
              onChange={(e) => setShowWashTrend(e.target.checked)}
            />
            <span>Show wash trend curves</span>
          </label>
          {showWashTrend && (
            <label className="wash-date-inline" title="Pick exact panel wash split date or leave blank for auto-detection">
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
          {chartSeries.length > 0 && (
            <button
              type="button"
              className="dilmah-rain-btn dilmah-rain-btn--active"
              onClick={handleDownloadCsv}
            >
              Download CSV
            </button>
          )}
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
          <div className="c3-chart-wrap">
            <ChartZoomToolbar chartRef={chartRef} />
            <div
              ref={containerRef}
              className="c3-chart"
              role="img"
              aria-label={`Combined sensor readings over time for ${deviceId}`}
            />
          </div>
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
