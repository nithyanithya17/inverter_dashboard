import { useEffect, useMemo, useRef, useState } from 'react'
import c3 from 'c3'
import 'c3/c3.css'
import ChartZoomToolbar from './ChartZoomToolbar'
import trendData from './dilmah_dust_trend_data.json'
import {
  WASH_AFTER_COLOR,
  WASH_BEFORE_COLOR,
  buildReadingDateXAxis,
  computeWashSplitCurves,
  detectWashDateFromSeries,
  downloadCsvFile,
  normalizeArrayTo100,
} from '../utils/washTrend'

const INVERTER_COLORS = [
  '#dc2626', // #1 Houpe D1 - Inv01
  '#ea580c', // #2 Houpe D1 - Inv02
  '#d97706', // #3 Kataboola - Inv01
  '#ca8a04', // #4 Kataboola - Inv02
  '#65a30d', // #5 F&W D1 - Inv02
  '#059669', // #6 F&W D2 - Inv01
  '#0d9488', // #7 F&W D1 - Inv01
  '#2563eb', // #8 Craighead - Inv02
  '#4f46e5', // #9 Craighead - Inv03
  '#7c3aed', // #10 Craighead - Inv01
]

const NAVY_FLUCT_COLOR = '#1e3a8a'
const PINK_TREND_COLOR = '#ec4899'
const AMBER_DRY_COLOR = '#d97706'

const LOCATION_FILTERS = [
  { key: 'ALL', label: 'All 4 Locations (10)' },
  { key: 'Kahawatta', label: 'Kahawatta • Houpe (#1–#2)' },
  { key: 'Kataboola', label: 'Kotmale • Kataboola (#3–#4)' },
  { key: 'Nawam Mawatha', label: 'Colombo • Nawam Mawatha (#5–#7)' },
  { key: 'Nawalapitiya', label: 'Nawalapitiya • Craighead (#8–#10)' },
]

function formatSigned(val, decimals = 2, suffix = '') {
  const num = Number(val)
  const sign = num > 0 ? '+' : ''
  return `${sign}${num.toFixed(decimals)}${suffix}`
}

function normalizeWithRef(arr, refArr) {
  const valid = (refArr || []).filter(
    (v) => v !== null && v !== undefined && Number.isFinite(Number(v))
  )
  if (valid.length === 0) return (arr || []).map(() => null)
  const min = Math.min(...valid)
  const max = Math.max(...valid)
  const span = max - min
  return (arr || []).map((v) => {
    if (v === null || v === undefined || !Number.isFinite(Number(v))) return null
    return span > 0 ? Number((((Number(v) - min) / span) * 100).toFixed(2)) : 50
  })
}

function getDeviceBlock(device, timeMode) {
  if (timeMode === 'daily') return device.dailyStrict || device.weekly
  if (timeMode === 'monthly') return device.monthlyStrict
  return device.weekly
}

function getMetricArrays(block, metric) {
  if (metric === 'normPct') {
    return {
      fluct: normalizeArrayTo100(block.fluctuationPct),
      trend: normalizeWithRef(block.trendPct, block.fluctuationPct),
      dryTrend: normalizeWithRef(block.dryTrendPct, block.fluctuationPct),
      rawFluct: block.fluctuationPct,
    }
  }
  if (metric === 'lossKw') {
    return {
      fluct: block.fluctuationKw,
      trend: block.trendKw,
      dryTrend: block.dryTrendKw,
      rawFluct: block.fluctuationKw,
    }
  }
  if (metric === 'actualKw') {
    return {
      fluct: block.fluctuationActualKw,
      trend: block.trendActualKw,
      dryTrend: block.dryTrendActualKw,
      rawFluct: block.fluctuationActualKw,
    }
  }
  return {
    fluct: block.fluctuationPct,
    trend: block.trendPct,
    dryTrend: block.dryTrendPct,
    rawFluct: block.fluctuationPct,
  }
}

function SingleInverterTrendCard({
  device,
  color,
  dates,
  metric,
  timeMode,
  showDryWindow,
  showWashCurves,
  showAllDates,
  customWashDate,
}) {
  const containerRef = useRef(null)
  const chartRef = useRef(null)
  const block = getDeviceBlock(device, timeMode)
  const ols = block.olsPct
  const dryOls = block.drySeasonOlsPct
  const unit = metric === 'lossPct' || metric === 'normPct' ? '%' : ' kW'
  const stepUnit = timeMode === 'daily' ? 'day' : timeMode === 'monthly' ? 'mo' : 'wk'

  const slopeValue = useMemo(() => {
    if (metric === 'lossPct' || metric === 'normPct') return ols.slope
    if (metric === 'lossKw') return (ols.slope * device.ratedKw) / 100
    return (-ols.slope * device.ratedKw) / 100
  }, [device.ratedKw, metric, ols.slope])

  const drySlopeValue = useMemo(() => {
    if (metric === 'lossPct' || metric === 'normPct') return dryOls.slope
    if (metric === 'lossKw') return (dryOls.slope * device.ratedKw) / 100
    return (-dryOls.slope * device.ratedKw) / 100
  }, [device.ratedKw, dryOls.slope, metric])

  const interceptValue = useMemo(() => {
    if (metric === 'lossPct' || metric === 'normPct') return ols.intercept
    if (metric === 'lossKw') return (ols.intercept * device.ratedKw) / 100
    return device.ratedKw - (ols.intercept * device.ratedKw) / 100
  }, [device.ratedKw, metric, ols.intercept])

  const effectiveWashDate = useMemo(() => {
    if (customWashDate) return customWashDate
    if (device.panelWashDate) return device.panelWashDate
    const rawPts = dates
      .map((d, idx) => {
        const val = block.fluctuationPct?.[idx]
        if (val === null || val === undefined) return null
        const iso = d.length === 7 ? `${d}-15` : d
        const ms = new Date(`${iso}T12:00:00Z`).getTime()
        return Number.isFinite(ms) ? { timeMs: ms, time: new Date(ms), value: Number(val) } : null
      })
      .filter(Boolean)
    const detected = detectWashDateFromSeries(rawPts, metric === 'actualKw' ? 'power' : 'loss')
    return detected ? new Date(detected).toISOString().slice(0, 10) : '2026-09-27'
  }, [block.fluctuationPct, customWashDate, dates, device.panelWashDate, metric])

  useEffect(() => {
    if (!containerRef.current) return

    const xDates = dates.map((d) => (d.length === 7 ? `${d}-15` : d))
    const { fluct, trend, dryTrend, rawFluct } = getMetricArrays(block, metric)

    const fluctLabel = `Actual Fluctuations (${unit.trim()})`
    const trendLabel = `6M Linear Trend (${unit.trim()})`
    const dryLabel = `Dry-Season Trend May–Sep (${unit.trim()})`

    const columns = [
      ['x', ...xDates],
      [fluctLabel, ...fluct],
      [trendLabel, ...trend],
    ]
    const types = {
      [fluctLabel]: 'line',
      [trendLabel]: 'line',
    }
    const colors = {
      [fluctLabel]: NAVY_FLUCT_COLOR,
      [trendLabel]: PINK_TREND_COLOR,
    }

    if (showDryWindow) {
      columns.push([dryLabel, ...dryTrend])
      types[dryLabel] = 'line'
      colors[dryLabel] = AMBER_DRY_COLOR
    }

    const washGridLines = []
    if (showWashCurves && effectiveWashDate) {
      const washMs = new Date(`${effectiveWashDate}T12:00:00Z`).getTime()
      if (Number.isFinite(washMs)) {
        const pts = xDates.map((iso, idx) => {
          const v = fluct[idx]
          const ms = new Date(`${iso}T12:00:00Z`).getTime()
          return {
            timeMs: ms,
            time: new Date(ms),
            value: v === null || v === undefined ? null : Number(v),
          }
        })
        const validPts = pts.filter((p) => p.value !== null && Number.isFinite(p.value))
        if (validPts.length >= 2) {
          const { before, after } = computeWashSplitCurves(validPts, washMs)
          const beforeByMs = new Map(before.map((p) => [p.timeMs, p.value]))
          const afterByMs = new Map(after.map((p) => [p.timeMs, p.value]))
          columns.push([
            'Trend before wash',
            ...pts.map((p) => (beforeByMs.has(p.timeMs) ? beforeByMs.get(p.timeMs) : null)),
          ])
          columns.push([
            'Trend after wash',
            ...pts.map((p) => (afterByMs.has(p.timeMs) ? afterByMs.get(p.timeMs) : null)),
          ])
          types['Trend before wash'] = 'spline'
          types['Trend after wash'] = 'spline'
          colors['Trend before wash'] = WASH_BEFORE_COLOR
          colors['Trend after wash'] = WASH_AFTER_COLOR
          washGridLines.push({ value: new Date(washMs), text: 'Panels washed', position: 'end' })
        }
      }
    }

    const xAxisConfig = buildReadingDateXAxis({
      dateValues: xDates,
      showAllDates,
      label:
        timeMode === 'daily'
          ? 'All Server Reading Dates'
          : timeMode === 'monthly'
            ? 'Monthly Dates'
            : 'Weekly Dates',
      format: timeMode === 'monthly' ? '%Y-%m' : '%Y-%m-%d',
      compact: true,
    })

    const chart = c3.generate({
      bindto: containerRef.current,
      size: { height: showAllDates ? 285 : 255 },
      padding: { top: 12, right: 24, bottom: showAllDates ? 52 : 28, left: 56 },
      data: {
        x: 'x',
        xFormat: '%Y-%m-%d',
        columns,
        types,
        colors,
      },
      line: {
        connectNull: true,
      },
      axis: {
        x: xAxisConfig,
        y: {
          min: 0,
          max: metric === 'normPct' ? 100 : undefined,
          padding: { top: 16, bottom: 0 },
          label: {
            text:
              metric === 'normPct'
                ? 'Normalized Loss (0–100%)'
                : metric === 'lossPct'
                  ? 'Dust Loss (%)'
                  : metric === 'lossKw'
                    ? 'Power Lost (kW)'
                    : 'Actual Peak (kW)',
            position: 'outer-middle',
          },
          tick: {
            format: (v) =>
              metric === 'lossPct' || metric === 'normPct'
                ? `${Number(v).toFixed(1)}%`
                : `${Number(v).toFixed(1)} kW`,
          },
        },
      },
      point: {
        show: true,
        r: (d) => (d.id === fluctLabel ? (timeMode === 'daily' ? 2.2 : 3.2) : 0),
        focus: { expand: { r: 5 } },
      },
      grid: {
        x: { lines: washGridLines },
        y: { show: true },
      },
      legend: { show: true },
      zoom: { enabled: true, rescale: true },
      transition: { duration: 0 },
      tooltip: {
        grouped: true,
        format: {
          value: (value, ratio, id, index) => {
            if (value === null || value === undefined) return 'N/A'
            if (metric === 'normPct' && id === fluctLabel) {
              const rawVal = rawFluct?.[index]
              if (rawVal !== null && rawVal !== undefined) {
                return `${Number(value).toFixed(1)}% norm (Raw: ${Number(rawVal).toFixed(1)}% loss)`
              }
            }
            return metric === 'lossPct' || metric === 'normPct'
              ? `${Number(value).toFixed(1)}%`
              : `${Number(value).toFixed(2)} kW`
          },
        },
      },
    })

    chartRef.current = chart
    return () => {
      chart.destroy()
      chartRef.current = null
    }
  }, [
    block,
    dates,
    effectiveWashDate,
    metric,
    showAllDates,
    showDryWindow,
    showWashCurves,
    timeMode,
    unit,
  ])

  return (
    <article className="analytics-card dilmah-single-card dilmah-trend-single-card">
      <div className="analytics-card__header">
        <div>
          <h3 className="dilmah-single-card__title">
            <span className="dilmah-color-dot" style={{ backgroundColor: color }} />
            #{device.index} {device.name} — Fluctuations vs. Trend
          </h3>
          <p className="dilmah-single-card__meta">
            <strong>{device.site}</strong> • <code>{device.deviceModel}</code> ({device.ratedKw} kW)
            • Server: <strong>{device.bsonTotalRecords.toLocaleString()}</strong> BSON +{' '}
            <strong>{device.dustAlerts6M}</strong> Dust RCA
          </p>
        </div>
        <span className="analytics-card__code">{device.id}</span>
      </div>

      <dl className="analytics-stats">
        <div>
          <dt>OLS Equation</dt>
          <dd className="dilmah-trend-mono">
            y = {formatSigned(slopeValue, 2)}t + {interceptValue.toFixed(1)}
            {unit}
          </dd>
        </div>
        <div>
          <dt>Dry-Season Slope (May–Sep)</dt>
          <dd className={metric === 'actualKw' ? 'analytics-eda-neg' : 'analytics-eda-neg'}>
            {formatSigned(drySlopeValue, metric === 'lossPct' ? 3 : 2, `${unit}/${stepUnit}`)}
          </dd>
        </div>
        <div>
          <dt>6M Net Slope (May–Nov)</dt>
          <dd
            className={
              (metric === 'actualKw' ? slopeValue < 0 : slopeValue > 0.1)
                ? 'analytics-eda-neg'
                : 'analytics-eda-pos'
            }
          >
            {formatSigned(slopeValue, metric === 'lossPct' ? 3 : 2, `${unit}/${stepUnit}`)}
          </dd>
        </div>
        <div>
          <dt>Action</dt>
          <dd>{device.action}</dd>
        </div>
      </dl>

      <div className="c3-chart-wrap">
        <ChartZoomToolbar chartRef={chartRef} compact />
        <div ref={containerRef} className="c3-chart" />
      </div>
    </article>
  )
}

export default function DilmahDustTrendAnalysisCard() {
  const [chartStyle, setChartStyle] = useState('all10_trends') // 'all10_trends' | 'fleet_fluct_vs_trend'
  const [showFluctOverlay, setShowFluctOverlay] = useState(true)
  const [showDryWindow, setShowDryWindow] = useState(true)
  const [timeMode, setTimeMode] = useState('daily') // 'daily' | 'weekly' | 'monthly'
  const [metric, setMetric] = useState('normPct') // 'normPct' | 'lossPct' | 'lossKw' | 'actualKw'
  const [locationFilter, setLocationFilter] = useState('ALL')
  const [maxInverterCount, setMaxInverterCount] = useState(10)
  const [showWashCurves, setShowWashCurves] = useState(true)
  const [showAllDates, setShowAllDates] = useState(true)
  const [customWashDate, setCustomWashDate] = useState('')

  const mainTrendChartRef = useRef(null)
  const mainTrendChartInstanceRef = useRef(null)

  const filteredDevices = useMemo(() => {
    const sliced = trendData.devices.slice(0, maxInverterCount)
    if (locationFilter === 'ALL') return sliced
    return sliced.filter((d) => d.locationKey === locationFilter)
  }, [locationFilter, maxInverterCount])

  const activeDates = useMemo(() => {
    if (timeMode === 'daily') return trendData.dailyDates || trendData.dates
    if (timeMode === 'monthly') return trendData.months
    return trendData.dates
  }, [timeMode])
  const stepUnit = timeMode === 'daily' ? 'day' : timeMode === 'monthly' ? 'mo' : 'wk'
  const unitLabel = metric === 'lossPct' || metric === 'normPct' ? '%' : ' kW'

  const fleetAggregate = useMemo(() => {
    const len = activeDates.length
    const dryLen = timeMode === 'daily' ? 128 : timeMode === 'monthly' ? 5 : 18
    const fluctSeries = Array.from({ length: len }, (_, idx) => {
      const vals = filteredDevices
        .map((d) => {
          const b = getDeviceBlock(d, timeMode)
          const arr = getMetricArrays(b, metric).fluct
          return arr[idx]
        })
        .filter((v) => v !== null && v !== undefined)
      if (vals.length === 0) return null
      if (metric === 'lossPct' || metric === 'normPct') {
        return Number((vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(2))
      }
      return Number(vals.reduce((a, b) => a + b, 0).toFixed(2))
    })

    const rawLossSeries = Array.from({ length: len }, (_, idx) => {
      const vals = filteredDevices
        .map((d) => getDeviceBlock(d, timeMode).fluctuationPct?.[idx])
        .filter((v) => v !== null && v !== undefined)
      if (vals.length === 0) return null
      return Number((vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(2))
    })

    const fitSimple = (arr) => {
      const pts = []
      arr.forEach((v, i) => {
        if (v !== null && v !== undefined) pts.push([i, v])
      })
      const n = pts.length
      if (n < 2) {
        const single = pts[0]?.[1] ?? 0
        return { slope: 0, intercept: single, mean: single, std: 0, start: single, end: single }
      }
      const mx = pts.reduce((a, p) => a + p[0], 0) / n
      const my = pts.reduce((a, p) => a + p[1], 0) / n
      const sxx = pts.reduce((a, p) => a + (p[0] - mx) ** 2, 0)
      const sxy = pts.reduce((a, p) => a + (p[0] - mx) * (p[1] - my), 0)
      const slope = sxx > 0 ? sxy / sxx : 0
      const intercept = my - slope * mx
      const std = Math.sqrt(pts.reduce((a, p) => a + (p[1] - (slope * p[0] + intercept)) ** 2, 0) / n)
      return {
        slope,
        intercept,
        mean: my,
        std,
        start: slope * pts[0][0] + intercept,
        end: slope * pts[n - 1][0] + intercept,
      }
    }

    const fullFit = fitSimple(fluctSeries)
    const dryFit = fitSimple(fluctSeries.slice(0, dryLen))
    const trendSeries = fluctSeries.map((v, i) =>
      v === null ? null : Number((fullFit.slope * i + fullFit.intercept).toFixed(2))
    )
    const drySeries = fluctSeries.map((v, i) =>
      i < dryLen && v !== null ? Number((dryFit.slope * i + dryFit.intercept).toFixed(2)) : null
    )

    return { fluctSeries, rawLossSeries, trendSeries, drySeries, fullFit, dryFit }
  }, [activeDates.length, filteredDevices, metric, timeMode])

  const effectiveMainWashDate = useMemo(() => {
    if (customWashDate) return customWashDate
    if (filteredDevices.length === 1 && filteredDevices[0].panelWashDate) {
      return filteredDevices[0].panelWashDate
    }
    const pts = activeDates
      .map((d, idx) => {
        const val = fleetAggregate.fluctSeries[idx]
        if (val === null || val === undefined) return null
        const iso = d.length === 7 ? `${d}-15` : d
        const ms = new Date(`${iso}T12:00:00Z`).getTime()
        return Number.isFinite(ms) ? { timeMs: ms, time: new Date(ms), value: Number(val) } : null
      })
      .filter(Boolean)
    const detected = detectWashDateFromSeries(pts, metric === 'actualKw' ? 'power' : 'loss')
    return detected ? new Date(detected).toISOString().slice(0, 10) : filteredDevices[0]?.panelWashDate || '2026-09-27'
  }, [activeDates, customWashDate, filteredDevices, fleetAggregate.fluctSeries, metric])

  const handleDownloadCsv = () => {
    const headers = [
      'Server Reading Date',
      'Fleet Mean Value',
      'Fleet Mean Raw Dust Loss (%)',
      ...filteredDevices.map((d) => `#${d.index} ${d.shortName}`),
    ]
    const rows = activeDates.map((d, idx) => [
      d,
      fleetAggregate.fluctSeries[idx] ?? '',
      fleetAggregate.rawLossSeries[idx] ?? '',
      ...filteredDevices.map((dev) => {
        const arr = getMetricArrays(getDeviceBlock(dev, timeMode), metric).fluct
        return arr[idx] ?? ''
      }),
    ])
    downloadCsvFile(`dilmah-dust-trend-${timeMode}-${metric}.csv`, headers, rows)
  }

  useEffect(() => {
    if (!mainTrendChartRef.current) return

    const xDates = activeDates.map((d) => (d.length === 7 ? `${d}-15` : d))
    const columns = [['x', ...xDates]]
    const types = {}
    const colors = {}
    const dashedRegions = {}

    if (chartStyle === 'fleet_fluct_vs_trend') {
      const fluctName = `Selected Inverters Actual Fluctuations (${unitLabel.trim()})`
      const trendName = `6-Month OLS Linear Trendline (${unitLabel.trim()})`
      const dryName = `Dry-Season Build-Up Trend May–Sep (${unitLabel.trim()})`

      columns.push([fluctName, ...fleetAggregate.fluctSeries])
      columns.push([trendName, ...fleetAggregate.trendSeries])
      types[fluctName] = 'line'
      types[trendName] = 'line'
      colors[fluctName] = NAVY_FLUCT_COLOR
      colors[trendName] = PINK_TREND_COLOR

      if (showDryWindow) {
        columns.push([dryName, ...fleetAggregate.drySeries])
        types[dryName] = 'line'
        colors[dryName] = AMBER_DRY_COLOR
        dashedRegions[dryName] = [{ style: 'dashed' }]
      }
    } else {
      filteredDevices.forEach((dev) => {
        const color = INVERTER_COLORS[(dev.index - 1) % INVERTER_COLORS.length]
        const block = getDeviceBlock(dev, timeMode)
        const { fluct, trend } = getMetricArrays(block, metric)
        const ols = block.olsPct
        const slopeVal =
          metric === 'lossPct' || metric === 'normPct'
            ? ols.slope
            : metric === 'lossKw'
              ? (ols.slope * dev.ratedKw) / 100
              : (-ols.slope * dev.ratedKw) / 100

        const trendLabel = `#${dev.index} ${dev.shortName} Trend (${formatSigned(slopeVal, timeMode === 'daily' ? 3 : 2)}${unitLabel}/${stepUnit})`
        columns.push([trendLabel, ...trend])
        types[trendLabel] = 'line'
        colors[trendLabel] = color

        if (showFluctOverlay) {
          const fluctLabel = `#${dev.index} ${dev.shortName} Actual`
          columns.push([fluctLabel, ...fluct])
          types[fluctLabel] = 'spline'
          colors[fluctLabel] = color
          dashedRegions[fluctLabel] = [{ style: 'dashed' }]
        }
      })
    }

    const washGridLines = []
    if (showWashCurves && effectiveMainWashDate) {
      const washMs = new Date(`${effectiveMainWashDate}T12:00:00Z`).getTime()
      if (Number.isFinite(washMs)) {
        const pts = xDates.map((iso, idx) => {
          const v = fleetAggregate.fluctSeries[idx]
          const ms = new Date(`${iso}T12:00:00Z`).getTime()
          return {
            timeMs: ms,
            time: new Date(ms),
            value: v === null || v === undefined ? null : Number(v),
          }
        })
        const validPts = pts.filter((p) => p.value !== null && Number.isFinite(p.value))
        if (validPts.length >= 2) {
          const { before, after } = computeWashSplitCurves(validPts, washMs)
          const beforeByMs = new Map(before.map((p) => [p.timeMs, p.value]))
          const afterByMs = new Map(after.map((p) => [p.timeMs, p.value]))
          columns.push([
            'Trend before wash',
            ...pts.map((p) => (beforeByMs.has(p.timeMs) ? beforeByMs.get(p.timeMs) : null)),
          ])
          columns.push([
            'Trend after wash',
            ...pts.map((p) => (afterByMs.has(p.timeMs) ? afterByMs.get(p.timeMs) : null)),
          ])
          types['Trend before wash'] = 'spline'
          types['Trend after wash'] = 'spline'
          colors['Trend before wash'] = WASH_BEFORE_COLOR
          colors['Trend after wash'] = WASH_AFTER_COLOR
          washGridLines.push({ value: new Date(washMs), text: 'Panels washed', position: 'end' })
        }
      }
    }

    const yAxisLabel =
      metric === 'normPct'
        ? 'Normalized Trended vs. Actual Dust Loss (0–100%)'
        : metric === 'lossPct'
          ? 'Trended vs. Actual Dust Power Loss (% of Rated Capacity)'
          : metric === 'lossKw'
            ? 'Trended vs. Actual Power Lost (kW)'
            : 'Trended vs. Actual Soiled Peak Power (kW)'

    const xAxisConfig = buildReadingDateXAxis({
      dateValues: xDates,
      showAllDates,
      label:
        timeMode === 'daily'
          ? `All ${xDates.length} Server Reading Dates (May – November 2026)`
          : '6-Month Server Telemetry Timeline (May – November 2026)',
      format: timeMode === 'monthly' ? '%Y-%m' : '%Y-%m-%d',
      compact: false,
    })

    const chart = c3.generate({
      bindto: mainTrendChartRef.current,
      size: { height: showAllDates ? 450 : 420 },
      padding: { top: 16, right: 32, bottom: showAllDates ? 58 : 28, left: 68 },
      data: {
        x: 'x',
        xFormat: '%Y-%m-%d',
        columns,
        types,
        colors,
        regions: dashedRegions,
      },
      line: {
        connectNull: true,
      },
      axis: {
        x: xAxisConfig,
        y: {
          min: 0,
          max: metric === 'normPct' ? 100 : metric === 'lossPct' ? 65 : undefined,
          padding: { top: 18, bottom: 0 },
          label: {
            text: yAxisLabel,
            position: 'outer-middle',
          },
          tick: {
            format: (v) =>
              metric === 'lossPct' || metric === 'normPct'
                ? `${Number(v).toFixed(1)}%`
                : `${Number(v).toFixed(1)} kW`,
          },
        },
      },
      point: {
        show: true,
        r: (d) => {
          if (chartStyle === 'fleet_fluct_vs_trend') {
            return d.id.includes('Actual') ? (timeMode === 'daily' ? 2.4 : 3.6) : 0
          }
          return d.id.endsWith('Actual') ? (timeMode === 'daily' ? 2.0 : 2.6) : 0
        },
        focus: { expand: { r: 5 } },
      },
      grid: {
        x: { lines: washGridLines },
        y: { show: true },
      },
      legend: { show: true, position: 'bottom' },
      zoom: { enabled: true, rescale: true },
      transition: { duration: 0 },
      tooltip: {
        grouped: true,
        format: {
          value: (value, ratio, id, index) => {
            if (value === null || value === undefined) return 'N/A'
            if (metric === 'normPct') {
              const rawFleet = fleetAggregate.rawLossSeries[index]
              if (id.includes('Actual') || id.includes('Fluctuations')) {
                const matchDev = filteredDevices.find((dev) =>
                  id.startsWith(`#${dev.index} `)
                )
                const rawVal = matchDev
                  ? getDeviceBlock(matchDev, timeMode).fluctuationPct?.[index]
                  : rawFleet
                if (rawVal !== null && rawVal !== undefined) {
                  return `${Number(value).toFixed(1)}% norm (Raw: ${Number(rawVal).toFixed(1)}% loss)`
                }
              }
            }
            return metric === 'lossPct' || metric === 'normPct'
              ? `${Number(value).toFixed(1)}%`
              : `${Number(value).toFixed(2)} kW`
          },
        },
      },
    })

    mainTrendChartInstanceRef.current = chart
    return () => {
      chart.destroy()
      mainTrendChartInstanceRef.current = null
    }
  }, [
    activeDates,
    chartStyle,
    effectiveMainWashDate,
    filteredDevices,
    fleetAggregate,
    metric,
    showAllDates,
    showDryWindow,
    showFluctOverlay,
    showWashCurves,
    stepUnit,
    timeMode,
    unitLabel,
  ])

  return (
    <section className="analytics-card analytics-main-card dilmah-dust-trend-section">
      <div className="analytics-card__header analytics-main-card__header">
        <div>
          <h2>
            Top 10 Dust-Affected Dilmah Inverters (#1–#10) — Linear Trend Analysis (Existing Server
            Data Only)
          </h2>
          <p className="analytics-main-card__subtitle">
            Separate Ordinary Least Squares (OLS) linear trend graph (<code>y = m·t + b</code>)
            computed strictly from your existing server telemetry (<code>sensor.bson</code>,{' '}
            <code>devicePulse.device.json</code>,{' '}
            <code>devicePulse.rootCauseDeviceResults.dataanaysis.csv</code>, and{' '}
            <code>devicePulse.sensorCode.json</code>) without collapsing the graph above.
          </p>
        </div>
      </div>

      <div className="dilmah-controls-bar">
        <div className="analytics-scale-toggle" role="group" aria-label="Trend chart view mode">
          <button
            type="button"
            aria-pressed={chartStyle === 'all10_trends'}
            onClick={() => setChartStyle('all10_trends')}
          >
            All 10 Inverter Trendlines (#1–#10)
          </button>
          <button
            type="button"
            aria-pressed={chartStyle === 'fleet_fluct_vs_trend'}
            onClick={() => setChartStyle('fleet_fluct_vs_trend')}
          >
            Combined Fluctuations (Navy) vs. Trend (Pink)
          </button>
        </div>

        <div className="analytics-scale-toggle" role="group" aria-label="Server data resolution">
          <button
            type="button"
            aria-pressed={timeMode === 'daily'}
            onClick={() => setTimeMode('daily')}
          >
            Daily All Dates ({(trendData.dailyDates || []).length} Server Dates)
          </button>
          <button
            type="button"
            aria-pressed={timeMode === 'weekly'}
            onClick={() => setTimeMode('weekly')}
          >
            Weekly Server Series (27 Wks BSON + RCA)
          </button>
          <button
            type="button"
            aria-pressed={timeMode === 'monthly'}
            onClick={() => setTimeMode('monthly')}
          >
            Monthly Server Series (7 Mos BSON + RCA)
          </button>
        </div>

        <label className="wash-toggle-check">
          <input
            type="checkbox"
            checked={showWashCurves}
            onChange={(e) => setShowWashCurves(e.target.checked)}
          />
          <span>Show wash trend curves</span>
        </label>

        {showWashCurves && (
          <label className="wash-date-inline">
            <span>Wash date:</span>
            <input
              type="date"
              value={effectiveMainWashDate}
              onChange={(e) => setCustomWashDate(e.target.value)}
            />
          </label>
        )}

        <label className="wash-toggle-check">
          <input
            type="checkbox"
            checked={showAllDates}
            onChange={(e) => setShowAllDates(e.target.checked)}
          />
          <span>Point all reading dates</span>
        </label>

        {chartStyle === 'all10_trends' ? (
          <button
            type="button"
            className={`dilmah-rain-btn ${showFluctOverlay ? 'dilmah-rain-btn--active' : ''}`}
            aria-pressed={showFluctOverlay}
            onClick={() => setShowFluctOverlay((v) => !v)}
          >
            📉 Actual Fluctuation Curves Overlay: {showFluctOverlay ? 'ON' : 'OFF'}
          </button>
        ) : (
          <button
            type="button"
            className={`dilmah-rain-btn ${showDryWindow ? 'dilmah-rain-btn--active' : ''}`}
            aria-pressed={showDryWindow}
            onClick={() => setShowDryWindow((v) => !v)}
          >
            📈 Dry-Season Build-Up Slope (May–Sep): {showDryWindow ? 'ON' : 'OFF'}
          </button>
        )}

        <button type="button" className="analytics-download-btn" onClick={handleDownloadCsv}>
          Download CSV
        </button>
      </div>

      <div className="dilmah-controls-bar">
        <div className="analytics-scale-toggle" role="group" aria-label="Trend metric selector">
          <button
            type="button"
            aria-pressed={metric === 'normPct'}
            onClick={() => setMetric('normPct')}
          >
            Normalized (0–100% + Raw Tooltip)
          </button>
          <button
            type="button"
            aria-pressed={metric === 'lossPct'}
            onClick={() => setMetric('lossPct')}
          >
            Dust Power Loss (%)
          </button>
          <button
            type="button"
            aria-pressed={metric === 'lossKw'}
            onClick={() => setMetric('lossKw')}
          >
            Power Lost (kW)
          </button>
          <button
            type="button"
            aria-pressed={metric === 'actualKw'}
            onClick={() => setMetric('actualKw')}
          >
            Actual Peak Power (kW)
          </button>
        </div>

        <div className="analytics-scale-toggle" role="group" aria-label="Trend location filter">
          {LOCATION_FILTERS.map((loc) => (
            <button
              key={loc.key}
              type="button"
              aria-pressed={locationFilter === loc.key}
              onClick={() => setLocationFilter(loc.key)}
            >
              {loc.label}
            </button>
          ))}
        </div>
      </div>

      <div className="dilmah-slider-row">
        <label htmlFor="dilmah-trend-range-slider">
          Inverter Range (1 to 10):
          <input
            id="dilmah-trend-range-slider"
            type="range"
            min="1"
            max="10"
            value={maxInverterCount}
            onChange={(e) => setMaxInverterCount(Number(e.target.value))}
          />
        </label>
        <strong>
          Showing Trend Analysis for 1 to {maxInverterCount} of 10 Dilmah Inverters
          {locationFilter !== 'ALL'
            ? ` (${locationFilter}: ${filteredDevices.length} inverters)`
            : ''}
        </strong>
      </div>

      <dl className="analytics-stats dilmah-trend-kpis">
        <div>
          <dt>Selected Mean</dt>
          <dd>
            {fleetAggregate.fullFit.mean.toFixed(2)}
            {unitLabel}
          </dd>
        </div>
        <div>
          <dt>Dry-Season Build-Up Slope (May–Sep)</dt>
          <dd
            className={
              (metric === 'actualKw'
                ? fleetAggregate.dryFit.slope < 0
                : fleetAggregate.dryFit.slope > 0.1)
                ? 'analytics-eda-neg'
                : 'analytics-eda-pos'
            }
          >
            {formatSigned(
              fleetAggregate.dryFit.slope,
              metric === 'lossPct' ? 3 : 2,
              `${unitLabel}/${stepUnit}`
            )}
          </dd>
        </div>
        <div>
          <dt>Full 6-Month Net Slope (May–Nov)</dt>
          <dd
            className={
              (metric === 'actualKw'
                ? fleetAggregate.fullFit.slope < 0
                : fleetAggregate.fullFit.slope > 0.1)
                ? 'analytics-eda-neg'
                : 'analytics-eda-pos'
            }
          >
            {formatSigned(
              fleetAggregate.fullFit.slope,
              metric === 'lossPct' ? 3 : 2,
              `${unitLabel}/${stepUnit}`
            )}{' '}
            ({fleetAggregate.fullFit.start.toFixed(1)}
            {unitLabel} → {fleetAggregate.fullFit.end.toFixed(1)}
            {unitLabel})
          </dd>
        </div>
        <div>
          <dt>Residual Fluctuation (±1σ)</dt>
          <dd>
            ±{fleetAggregate.fullFit.std.toFixed(2)}
            {unitLabel}
          </dd>
        </div>
      </dl>

      <div className="analytics-card__body analytics-main-card__body">
        <div className="c3-chart-wrap">
          <ChartZoomToolbar chartRef={mainTrendChartInstanceRef} />
          <div ref={mainTrendChartRef} className="c3-chart" />
        </div>
        <p className="analytics-card__note">
          <strong>100% Server-Only Trend Interpretation:</strong> Computed strictly from{' '}
          <strong>{(trendData.totalBsonRecordsTop10 ?? 15581054).toLocaleString()}</strong> raw{' '}
          <code>sensor.bson</code> telemetry records, <code>devicePulse.device.json</code>,{' '}
          <code>devicePulse.rootCauseDeviceResults.dataanaysis.csv</code>, and{' '}
          <code>devicePulse.sensorCode.json</code> (zero external weather data; pre-commissioning and
          storm-only weeks kept as <code>null</code>). Kataboola (<code>#3–#4</code>: <code>+1.08%</code>{' '}
          to <code>+1.59%/wk</code>) and Colombo F&amp;W (<code>#5–#6</code>: <code>+0.04%</code> to{' '}
          <code>+0.98%/wk</code>) show sustained upward dust build-up, while Houpe <code>#2 Inv02</code>{' '}
          maintains a <code>+6.4%</code> higher chronic loss floor (<code>31.0%</code> vs.{' '}
          <code>24.6%</code> on <code>#1 Inv01</code>) and Craighead <code>#8 Inv02</code> holds a{' '}
          <code>40.6%</code> chronic plateau from its <code>2026-06-26</code> commissioning date onward.
        </p>
      </div>

      <div className="analytics-eda-table-wrap dilmah-summary-table-wrap">
        <table className="analytics-eda-table">
          <thead>
            <tr>
              <th>Rank</th>
              <th>Device ID</th>
              <th>Inverter Name</th>
              <th>Rated kW</th>
              <th>Server Coverage</th>
              <th>OLS Trend Equation ({unitLabel.trim()})</th>
              <th>Dry-Season Slope (May–Sep)</th>
              <th>6M Net Slope (May–Nov)</th>
              <th>Start → End Trend</th>
              <th>Mean ± Volatility</th>
              <th>Trend Diagnosis &amp; O&amp;M Action</th>
            </tr>
          </thead>
          <tbody>
            {filteredDevices.map((dev) => {
              const color = INVERTER_COLORS[(dev.index - 1) % INVERTER_COLORS.length]
              const b = getDeviceBlock(dev, timeMode)
              const o = b.olsPct
              const dryO = b.drySeasonOlsPct
              const mVal =
                metric === 'lossPct' || metric === 'normPct'
                  ? o.slope
                  : metric === 'lossKw'
                    ? (o.slope * dev.ratedKw) / 100
                    : (-o.slope * dev.ratedKw) / 100
              const dryMVal =
                metric === 'lossPct' || metric === 'normPct'
                  ? dryO.slope
                  : metric === 'lossKw'
                    ? (dryO.slope * dev.ratedKw) / 100
                    : (-dryO.slope * dev.ratedKw) / 100
              const bVal =
                metric === 'lossPct' || metric === 'normPct'
                  ? o.intercept
                  : metric === 'lossKw'
                    ? (o.intercept * dev.ratedKw) / 100
                    : dev.ratedKw - (o.intercept * dev.ratedKw) / 100
              const startV =
                metric === 'lossPct' || metric === 'normPct'
                  ? o.startVal
                  : metric === 'lossKw'
                    ? (o.startVal * dev.ratedKw) / 100
                    : dev.ratedKw - (o.startVal * dev.ratedKw) / 100
              const endV =
                metric === 'lossPct' || metric === 'normPct'
                  ? o.endVal
                  : metric === 'lossKw'
                    ? (o.endVal * dev.ratedKw) / 100
                    : dev.ratedKw - (o.endVal * dev.ratedKw) / 100
              const meanV =
                metric === 'lossPct' || metric === 'normPct'
                  ? o.mean
                  : metric === 'lossKw'
                    ? (o.mean * dev.ratedKw) / 100
                    : dev.ratedKw - (o.mean * dev.ratedKw) / 100
              const stdV =
                metric === 'lossPct' || metric === 'normPct'
                  ? o.stdResidual
                  : (o.stdResidual * dev.ratedKw) / 100

              return (
                <tr key={dev.id}>
                  <td>
                    <span className="analytics-eda-badge" style={{ borderLeftColor: color }}>
                      #{dev.index}
                    </span>
                  </td>
                  <td>
                    <code>{dev.id}</code>
                  </td>
                  <td>
                    <strong>{dev.shortName}</strong>
                  </td>
                  <td>{dev.ratedKw} kW</td>
                  <td>
                    {dev.bsonTotalRecords.toLocaleString()} BSON • {dev.dustAlerts6M} RCA (
                    {timeMode === 'daily'
                      ? `${o.n}/${activeDates.length} days`
                      : timeMode === 'monthly'
                        ? `${o.n}/7 mos`
                        : `${o.n}/27 wks`}
                    )
                  </td>
                  <td className="dilmah-trend-mono">
                    y = {formatSigned(mVal, 2)}t + {bVal.toFixed(1)}
                    {unitLabel}
                  </td>
                  <td className="analytics-eda-neg">
                    {formatSigned(dryMVal, metric === 'lossPct' ? 3 : 2, `${unitLabel}/${stepUnit}`)}
                  </td>
                  <td
                    className={
                      (metric === 'actualKw' ? mVal < 0 : mVal > 0.1)
                        ? 'analytics-eda-neg'
                        : 'analytics-eda-pos'
                    }
                  >
                    {formatSigned(mVal, metric === 'lossPct' ? 3 : 2, `${unitLabel}/${stepUnit}`)}
                  </td>
                  <td>
                    {startV.toFixed(1)}
                    {unitLabel} → {endV.toFixed(1)}
                    {unitLabel}
                  </td>
                  <td>
                    <strong>
                      {meanV.toFixed(1)}
                      {unitLabel}
                    </strong>{' '}
                    ± {stdV.toFixed(1)}
                    {unitLabel}
                  </td>
                  <td>
                    <strong>{dev.direction}</strong> — {dev.action}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      <div className="dilmah-separate-section">
        <h3 className="dilmah-separate-section__heading">
          Individual Fluctuations (Navy) vs. Linear Trend (Pink) Graphs (#1 to #{maxInverterCount})
        </h3>
        <div className="analytics-grid">
          {filteredDevices.map((dev) => (
            <SingleInverterTrendCard
              key={dev.id}
              device={dev}
              color={INVERTER_COLORS[(dev.index - 1) % INVERTER_COLORS.length]}
              dates={activeDates}
              metric={metric}
              timeMode={timeMode}
              showDryWindow={showDryWindow}
              showWashCurves={showWashCurves}
              showAllDates={showAllDates}
              customWashDate={customWashDate}
            />
          ))}
        </div>
      </div>
    </section>
  )
}
