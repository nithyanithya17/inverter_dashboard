import { useEffect, useMemo, useRef, useState } from 'react'
import c3 from 'c3'
import 'c3/c3.css'
import ChartZoomToolbar from './ChartZoomToolbar'
import { formatMeasurement } from '../utils/format'
import {
  buildReadingDateXAxis,
  computeWashSplitCurves,
  detectWashDateFromSeries,
  WASH_AFTER_COLOR,
  WASH_BEFORE_COLOR,
} from '../utils/washTrend'

/**
 * Reusable time-series chart. `points` is [{ time: ISO string, value: number }].
 * Supports exact server reading-date X-axis ticks, 0-100% normalization with raw tooltips,
 * and before/after panel-wash trend curve splits.
 */
export default function C3Chart({ points, seriesName, yLabel, type = 'line', color, height = 300, yTickValues }) {
  const [scaleMode, setScaleMode] = useState('normalized')
  const [showWashTrend, setShowWashTrend] = useState(true)
  const [washDateInput, setWashDateInput] = useState('')
  const [pointAllDates, setPointAllDates] = useState(true)
  const containerRef = useRef(null)
  const chartRef = useRef(null)
  const rawLookupRef = useRef(new Map())
  const tickKey = yTickValues ? yTickValues.join(',') : ''

  const payload = useMemo(() => {
    const sorted = [...points].sort((a, b) => new Date(a.time) - new Date(b.time))
    const rawLookup = new Map()
    let minVal = Infinity
    let maxVal = -Infinity
    for (const pt of sorted) {
      if (pt.value < minVal) minVal = pt.value
      if (pt.value > maxVal) maxVal = pt.value
    }
    const span = maxVal - minVal

    const allDateObjs = []
    const xMain = ['x']
    const yMain = [seriesName]
    const washSource = []

    for (const pt of sorted) {
      const dt = new Date(pt.time)
      const ms = dt.getTime()
      allDateObjs.push(dt)
      rawLookup.set(ms, pt.value)
      xMain.push(dt)
      const val =
        scaleMode === 'normalized'
          ? span > 0
            ? ((pt.value - minVal) / span) * 100
            : minVal === 0
              ? 0
              : 100
          : pt.value
      yMain.push(val)
      washSource.push({ timeMs: ms, time: dt, value: val })
    }

    const xs = { [seriesName]: 'x' }
    const columns = [xMain, yMain]
    const types = { [seriesName]: type }
    const colors = { [seriesName]: color }
    const hide = []
    let washDateMs = null

    if (showWashTrend && type !== 'step' && washSource.length >= 6) {
      washDateMs = washDateInput
        ? new Date(`${washDateInput}T00:00:00`).getTime()
        : detectWashDateFromSeries(washSource, 'power')
      const { before, after } = computeWashSplitCurves(washSource, washDateMs)
      if (before.length > 0) {
        xs['Trend before wash'] = 'x_before'
        types['Trend before wash'] = 'line'
        colors['Trend before wash'] = WASH_BEFORE_COLOR
        columns.push(['x_before', ...before.map((p) => p.time)], ['Trend before wash', ...before.map((p) => p.value)])
        hide.push(seriesName)
      }
      if (after.length > 0) {
        xs['Trend after wash'] = 'x_after'
        types['Trend after wash'] = 'line'
        colors['Trend after wash'] = WASH_AFTER_COLOR
        columns.push(['x_after', ...after.map((p) => p.time)], ['Trend after wash', ...after.map((p) => p.value)])
      }
    }

    return { xs, columns, types, colors, hide, rawLookup, allDateObjs, washDateMs }
  }, [color, points, scaleMode, seriesName, showWashTrend, type, washDateInput])

  useEffect(() => {
    rawLookupRef.current = payload.rawLookup
  }, [payload.rawLookup])

  useEffect(() => {
    if (!containerRef.current || points.length === 0) return undefined

    const xAxisCfg = buildReadingDateXAxis({
      dateValues: payload.allDateObjs,
      showAllDates: pointAllDates,
      label: 'Server reading date',
      format: '%Y-%m-%d',
      compact: true,
    })

    const chart = c3.generate({
      bindto: containerRef.current,
      size: { height },
      padding: { bottom: 20 },
      data: {
        xs: payload.xs,
        columns: payload.columns,
        types: payload.types,
        colors: payload.colors,
        hide: payload.hide,
      },
      axis: {
        x: xAxisCfg,
        y: {
          label: {
            text: scaleMode === 'normalized' ? `${seriesName} (Normalized 0–100%)` : yLabel,
            position: 'outer-middle',
          },
          tick: {
            format: (v) => (scaleMode === 'normalized' ? `${Math.round(v)}%` : formatMeasurement(v)),
            values: scaleMode === 'normalized' ? undefined : tickKey ? tickKey.split(',').map(Number) : undefined,
          },
          min: scaleMode === 'normalized' ? 0 : undefined,
          max: scaleMode === 'normalized' ? 100 : undefined,
          padding: scaleMode === 'normalized' ? { top: 14, bottom: 10 } : tickKey ? { top: 20, bottom: 20 } : undefined,
        },
      },
      point: { show: false },
      grid: {
        x: {
          lines:
            showWashTrend && payload.washDateMs
              ? [{ value: new Date(payload.washDateMs), text: 'Panels washed', position: 'end' }]
              : [],
        },
        y: { show: true },
      },
      legend: { show: showWashTrend && type !== 'step' },
      zoom: { enabled: true, rescale: true },
      transition: { duration: 0 },
      tooltip: {
        format: {
          title: (time) => (time instanceof Date ? time.toLocaleString() : String(time)),
          value: (value, ratio, id, index) => {
            void ratio
            void id
            void index
            return scaleMode === 'normalized'
              ? `${Number(value).toFixed(1)}%`
              : formatMeasurement(value)
          },
        },
        contents: function (d, defaultTitleFormat, defaultValueFormat, swatchColor) {
          void defaultValueFormat
          if (!d || d.length === 0) return ''
          const pt = d[0]
          const tsMs = pt.x instanceof Date ? pt.x.getTime() : new Date(pt.x).getTime()
          const title = pt.x instanceof Date ? pt.x.toLocaleString() : defaultTitleFormat(pt.x)
          const rawVal = rawLookupRef.current.get(tsMs)
          const rows = d
            .map((item) => {
              const displayVal =
                rawVal !== undefined && scaleMode === 'normalized'
                  ? `${formatMeasurement(rawVal)} <span style="color:#6b7280;font-size:11px">(${Number(item.value).toFixed(1)}%)</span>`
                  : formatMeasurement(item.value)
              return `<tr><td class="name"><span style="background-color:${swatchColor(item.id)}"></span>${item.name}</td><td class="value">${displayVal}</td></tr>`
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
  }, [height, payload, pointAllDates, points.length, scaleMode, seriesName, showWashTrend, tickKey, type, yLabel])

  return (
    <div className="c3-chart-wrap">
      <div className="c3-compact-controls">
        {type !== 'step' && (
          <label className="wash-toggle-check">
            <input
              type="checkbox"
              checked={showWashTrend}
              onChange={(e) => setShowWashTrend(e.target.checked)}
            />
            <span>Wash trend</span>
          </label>
        )}
        {type !== 'step' && showWashTrend && (
          <input
            type="date"
            className="wash-date-compact"
            value={washDateInput}
            onChange={(e) => setWashDateInput(e.target.value)}
            title="Pick panel wash split date"
            aria-label={`Wash split date for ${seriesName}`}
          />
        )}
        <label className="wash-toggle-check">
          <input
            type="checkbox"
            checked={pointAllDates}
            onChange={(e) => setPointAllDates(e.target.checked)}
          />
          <span>All dates</span>
        </label>
        <div className="analytics-scale-toggle" role="group" aria-label={`Scale mode for ${seriesName}`}>
          <button
            type="button"
            aria-pressed={scaleMode === 'normalized'}
            onClick={() => setScaleMode('normalized')}
          >
            0–100%
          </button>
          <button
            type="button"
            aria-pressed={scaleMode === 'raw'}
            onClick={() => setScaleMode('raw')}
          >
            Raw
          </button>
        </div>
        <ChartZoomToolbar chartRef={chartRef} compact />
      </div>
      <div ref={containerRef} className="c3-chart" role="img" aria-label={`${seriesName} over time`} />
    </div>
  )
}
