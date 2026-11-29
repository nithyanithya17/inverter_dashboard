import { useMemo } from 'react'
import C3Chart from './C3Chart'
import { formatMeasurement } from '../utils/format'
import { MAX_CHART_POINTS } from '../config/sensors'
import { useSensorSeries } from '../hooks/useReadings'
import { toRangeIso } from '../utils/dateRange'

const STAT_LABELS = { latest: 'Latest', min: 'Min', max: 'Max', avg: 'Average', count: 'Samples' }
const MAX_STATUS_TICKS = 8

function formatBucket(ms) {
  if (ms < 1000) return `${ms} ms`
  if (ms < 60000) return `${(ms / 1000).toFixed(1)} s`
  return `${(ms / 60000).toFixed(1)} min`
}

export default function SensorChartCard({ sensor, deviceId, interval, startDate, endDate, refreshKey, enabled }) {
  const { start, end } = useMemo(() => toRangeIso(startDate, endDate), [startDate, endDate])
  const { status, points, summary, meta, error } = useSensorSeries({
    deviceId,
    code: sensor.code,
    start,
    end,
    maxPoints: MAX_CHART_POINTS,
    aggregation: sensor.aggregation,
    interval,
    refreshKey,
    enabled,
  })

  // Status values are plotted as-is; ticks are the distinct raw values actually observed.
  const statusTicks = useMemo(() => {
    if (sensor.chartType !== 'step') return undefined
    const distinct = [...new Set(points.map((point) => point.value))].sort((a, b) => a - b)
    return distinct.length > 0 && distinct.length <= MAX_STATUS_TICKS ? distinct : undefined
  }, [points, sensor.chartType])

  return (
    <section className="analytics-card" aria-busy={status === 'loading'}>
      <header className="analytics-card__header">
        <h2>{sensor.title}</h2>
        <span className="analytics-card__code">{sensor.code}</span>
      </header>

      {summary && (
        <dl className="analytics-stats">
          {sensor.stats.map((stat) => (
            <div key={stat}>
              <dt>{STAT_LABELS[stat]}</dt>
              <dd>{stat === 'count' ? summary.count.toLocaleString() : formatMeasurement(summary[stat])}</dd>
            </div>
          ))}
        </dl>
      )}

      <div className="analytics-card__body">
        {status === 'loading' && <p className="analytics-state">Loading readings…</p>}
        {status === 'error' && <p className="analytics-state analytics-state--error" role="alert">{error}</p>}
        {status === 'success' && points.length === 0 && (
          <p className="analytics-state">No {sensor.code} readings for this device and date range.</p>
        )}
        {status === 'success' && points.length > 0 && (
          <C3Chart
            points={points}
            seriesName={sensor.code}
            yLabel={sensor.chartType === 'step' ? `${sensor.code} (raw status value)` : `${sensor.code} (raw value)`}
            type={sensor.chartType}
            color={sensor.color}
            yTickValues={statusTicks}
          />
        )}
      </div>

      {status === 'success' && meta?.bucketMs > 1 && (
        <p className="analytics-card__note">
          {sensor.aggregation === 'last' ? 'Last value' : 'Average'} per {formatBucket(meta.bucketMs)} bucket
          ({points.length} of {summary?.count.toLocaleString()} readings shown).
        </p>
      )}
    </section>
  )
}
