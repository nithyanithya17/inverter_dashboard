import { useMemo, useState } from 'react'
import { MAX_CHART_POINTS } from '../config/sensors'
import { useMultiSensorSeries } from '../hooks/useReadings'
import { toRangeIso } from '../utils/dateRange'
import { formatMeasurement } from '../utils/format'

const STEP_OR_STATE_CODES = new Set([
  'PS',
  'STATUS',
  'OS',
  'CC',
  'S_D',
  'S_PV',
  'S_ECP',
  'S_M',
  'S_U',
  'PIDST',
  'DERATINGMODE',
  'DS',
])
const CUMULATIVE_CODES = new Set([
  'AC_E',
  'EACT',
  'EACTO',
  'EPV1D',
  'EPV1T',
  'EPV2D',
  'EPV2T',
  'EPT',
  'ERD',
  'ERT',
  'RT',
  'PTT',
  'TT',
  'EQ',
])

function classifySensorBehaviour(sensor, points) {
  if (STEP_OR_STATE_CODES.has(sensor.code) || sensor.chartType === 'step') {
    return 'Discrete State / Status'
  }
  if (CUMULATIVE_CODES.has(sensor.code)) {
    return 'Cumulative / Counter'
  }
  if (points.length >= 5) {
    const distinct = new Set(points.map((p) => p.value))
    if (distinct.size <= 3 && [...distinct].every((v) => Number.isInteger(v))) {
      return 'Discrete State / Status'
    }
  }
  return 'Continuous Fluctuating'
}

function formatDurationSec(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0s'
  if (seconds < 60) return `${seconds.toFixed(1)}s`
  if (seconds < 3600) return `${(seconds / 60).toFixed(1)}m`
  if (seconds < 86400) return `${(seconds / 3600).toFixed(2)}h`
  return `${(seconds / 86400).toFixed(2)}d`
}

function pearsonCorrelation(xs, ys) {
  const n = xs.length
  if (n < 3) return null
  let sumX = 0
  let sumY = 0
  for (let i = 0; i < n; i += 1) {
    sumX += xs[i]
    sumY += ys[i]
  }
  const meanX = sumX / n
  const meanY = sumY / n
  let num = 0
  let denX = 0
  let denY = 0
  for (let i = 0; i < n; i += 1) {
    const dx = xs[i] - meanX
    const dy = ys[i] - meanY
    num += dx * dy
    denX += dx * dx
    denY += dy * dy
  }
  if (denX <= 1e-12 || denY <= 1e-12) return null
  return num / Math.sqrt(denX * denY)
}

function analyzeSingleSeries(sensor, points, summary) {
  const sorted = [...points].sort((a, b) => new Date(a.time) - new Date(b.time))
  const n = sorted.length
  const behaviour = classifySensorBehaviour(sensor, sorted)

  if (n === 0) {
    return {
      code: sensor.code,
      title: sensor.title || sensor.code,
      color: sensor.color,
      behaviour,
      bucketCount: 0,
      rawSampleCount: summary?.count ?? 0,
    }
  }

  let zeroCount = 0
  let incSteps = 0
  let decSteps = 0
  let flatSteps = 0
  let currentFlatRun = 1
  let maxFlatRun = 1
  let sumAbsDv = 0
  let maxInc = 0
  let maxIncTime = null
  let maxDec = 0
  let maxDecTime = null
  let maxRatePerMin = 0
  const absDvs = []
  const dtSecs = []
  const topEvents = []

  // Hourly diurnal accumulator (UTC hours 0..23)
  const hourlySum = new Array(24).fill(0)
  const hourlyCnt = new Array(24).fill(0)

  for (let i = 0; i < n; i += 1) {
    const v = sorted[i].value
    const tObj = new Date(sorted[i].time)
    if (v === 0) zeroCount += 1
    const hr = tObj.getUTCHours()
    hourlySum[hr] += v
    hourlyCnt[hr] += 1

    if (i > 0) {
      const prevV = sorted[i - 1].value
      const prevT = new Date(sorted[i - 1].time)
      const dv = v - prevV
      const dtSec = Math.max(0.001, (tObj - prevT) / 1000)
      dtSecs.push(dtSec)
      const absDv = Math.abs(dv)
      absDvs.push(absDv)
      sumAbsDv += absDv

      if (dv > 0) {
        incSteps += 1
        currentFlatRun = 1
        if (dv > maxInc) {
          maxInc = dv
          maxIncTime = sorted[i].time
        }
      } else if (dv < 0) {
        decSteps += 1
        currentFlatRun = 1
        if (dv < maxDec) {
          maxDec = dv
          maxDecTime = sorted[i].time
        }
      } else {
        flatSteps += 1
        currentFlatRun += 1
        if (currentFlatRun > maxFlatRun) maxFlatRun = currentFlatRun
      }

      const ratePerMin = (absDv / dtSec) * 60
      if (ratePerMin > maxRatePerMin) maxRatePerMin = ratePerMin

      if (absDv > 0) {
        topEvents.push({
          code: sensor.code,
          title: sensor.title || sensor.code,
          time: sorted[i].time,
          prevValue: prevV,
          newValue: v,
          dv,
          absDv,
          dtSec,
        })
      }
    }
  }

  const sortedDt = [...dtSecs].sort((a, b) => a - b)
  const medianDtSec = sortedDt.length > 0 ? sortedDt[Math.floor(sortedDt.length / 2)] : 0
  const maxGapSec = sortedDt.length > 0 ? sortedDt[sortedDt.length - 1] : 0
  const irregularGapCount =
    medianDtSec > 0 ? dtSecs.filter((dt) => dt > medianDtSec * 2.2).length : 0

  const sortedAbsDv = [...absDvs].sort((a, b) => a - b)
  const p99AbsDv =
    sortedAbsDv.length > 0
      ? sortedAbsDv[Math.min(sortedAbsDv.length - 1, Math.floor(sortedAbsDv.length * 0.99))]
      : 0

  // Peak and trough UTC hours
  let peakHour = null
  let peakHourMean = -Infinity
  let minHour = null
  let minHourMean = Infinity
  for (let h = 0; h < 24; h += 1) {
    if (hourlyCnt[h] > 0) {
      const m = hourlySum[h] / hourlyCnt[h]
      if (m > peakHourMean) {
        peakHourMean = m
        peakHour = h
      }
      if (m < minHourMean) {
        minHourMean = m
        minHour = h
      }
    }
  }

  const netChange = sorted[n - 1].value - sorted[0].value
  topEvents.sort((a, b) => b.absDv - a.absDv)

  return {
    code: sensor.code,
    title: sensor.title || sensor.code,
    color: sensor.color,
    behaviour,
    bucketCount: n,
    rawSampleCount: summary?.count ?? n,
    mean: summary?.avg ?? sorted.reduce((acc, p) => acc + p.value, 0) / n,
    min: summary?.min ?? Math.min(...sorted.map((p) => p.value)),
    max: summary?.max ?? Math.max(...sorted.map((p) => p.value)),
    latest: summary?.latest ?? sorted[n - 1].value,
    zeroPct: (zeroCount / n) * 100,
    activePct: ((n - zeroCount) / n) * 100,
    incSteps,
    decSteps,
    flatSteps,
    flatPct: n > 1 ? (flatSteps / (n - 1)) * 100 : 100,
    maxFlatRun,
    meanAbsDv: absDvs.length > 0 ? sumAbsDv / absDvs.length : 0,
    p99AbsDv,
    maxInc,
    maxIncTime,
    maxDec,
    maxDecTime,
    netChange,
    maxRatePerMin,
    medianDtSec,
    maxGapSec,
    irregularGapCount,
    peakHour,
    peakHourMean: peakHour !== null ? peakHourMean : null,
    minHour,
    minHourMean: minHour !== null ? minHourMean : null,
    topEvents: topEvents.slice(0, 5),
  }
}

function computeCrossSensorCoMovements(seriesList) {
  const valid = seriesList.filter((s) => s.points && s.points.length >= 5)
  const byCode = new Map()
  for (const entry of valid) {
    const map = new Map()
    for (const pt of entry.points) {
      map.set(new Date(pt.time).getTime(), pt.value)
    }
    byCode.set(entry.sensor.code, { sensor: entry.sensor, map })
  }

  const codes = [...byCode.keys()]
  const relationships = []

  for (let i = 0; i < codes.length; i += 1) {
    for (let j = i + 1; j < codes.length; j += 1) {
      const a = byCode.get(codes[i])
      const b = byCode.get(codes[j])
      const xs = []
      const ys = []
      for (const [ts, valA] of a.map.entries()) {
        if (b.map.has(ts)) {
          xs.push(valA)
          ys.push(b.map.get(ts))
        }
      }
      if (xs.length >= 5) {
        const r = pearsonCorrelation(xs, ys)
        if (r !== null) {
          let interpretation = 'Weak / independent movement'
          if (r >= 0.85) interpretation = 'Strong positive co-movement (move up & down together)'
          else if (r >= 0.4) interpretation = 'Moderate positive co-movement'
          else if (r <= -0.85) interpretation = 'Strong inverse movement (one dips when the other spikes)'
          else if (r <= -0.3) interpretation = 'Moderate inverse movement (e.g. voltage sag under load)'
          relationships.push({
            pair: `${codes[i]} × ${codes[j]}`,
            codeA: codes[i],
            codeB: codes[j],
            alignedBuckets: xs.length,
            pearsonR: r,
            interpretation,
          })
        }
      }
    }
  }

  relationships.sort((a, b) => Math.abs(b.pearsonR) - Math.abs(a.pearsonR))
  return relationships.slice(0, 12)
}

export default function ValueChangeAnalysisPanel({
  deviceId,
  deviceName,
  sensors,
  interval,
  startDate,
  endDate,
  refreshKey,
  enabled,
}) {
  const [expanded, setExpanded] = useState(true)
  const [activeTab, setActiveTab] = useState('matrix')

  const { start, end } = useMemo(() => toRangeIso(startDate, endDate), [startDate, endDate])
  const assignedSensors = useMemo(
    () => sensors.filter((item) => item.hasDataForDevice !== false),
    [sensors],
  )

  const { status, series } = useMultiSensorSeries({
    deviceId,
    sensors: assignedSensors,
    start,
    end,
    maxPoints: MAX_CHART_POINTS,
    interval,
    refreshKey,
    enabled: Boolean(enabled && deviceId),
  })

  const analyzedSeries = useMemo(
    () =>
      series
        .map((entry) => analyzeSingleSeries(entry.sensor, entry.points ?? [], entry.summary))
        .filter((row) => row.bucketCount > 0),
    [series],
  )

  const topChangeEvents = useMemo(() => {
    const all = analyzedSeries.flatMap((row) =>
      row.topEvents.map((ev) => ({
        ...ev,
        p99Ref: row.p99AbsDv,
        relativeRatio: row.p99AbsDv > 0 ? ev.absDv / row.p99AbsDv : ev.absDv,
      })),
    )
    all.sort((a, b) => b.relativeRatio - a.relativeRatio)
    return all.slice(0, 12)
  }, [analyzedSeries])

  const crossCorrelations = useMemo(() => computeCrossSensorCoMovements(series), [series])

  if (!deviceId || status !== 'success' || analyzedSeries.length === 0) return null

  return (
    <section className="analytics-card analytics-eda-card">
      <header className="analytics-card__header analytics-eda-card__header">
        <div>
          <h2>
            Value-Change, Sensor Code &amp; Time Analysis —{' '}
            {deviceName && deviceName !== deviceId ? `${deviceName} (${deviceId})` : deviceId}
          </h2>
          <p className="analytics-main-card__subtitle">
            Automated 5-layer analysis of behaviour type, consecutive value changes (Δv &amp; Δt), active vs.
            zero/flatline regimes, diurnal peak hours, and cross-sensor co-movement.
          </p>
        </div>

        <div className="analytics-main-card__controls">
          <div className="analytics-scale-toggle" role="tablist" aria-label="Analysis views">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'matrix'}
              aria-pressed={activeTab === 'matrix'}
              onClick={() => {
                setActiveTab('matrix')
                setExpanded(true)
              }}
            >
              1. Sensor Δv &amp; Δt Matrix ({analyzedSeries.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'events'}
              aria-pressed={activeTab === 'events'}
              onClick={() => {
                setActiveTab('events')
                setExpanded(true)
              }}
            >
              2. Top Sudden Value Changes ({topChangeEvents.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'correlations'}
              aria-pressed={activeTab === 'correlations'}
              onClick={() => {
                setActiveTab('correlations')
                setExpanded(true)
              }}
            >
              3. Cross-Sensor Co-Movement ({crossCorrelations.length})
            </button>
          </div>

          <button
            type="button"
            className="analytics-eda-card__toggle"
            onClick={() => setExpanded((prev) => !prev)}
          >
            {expanded ? 'Hide analysis' : 'Show analysis'}
          </button>
        </div>
      </header>

      {expanded && activeTab === 'matrix' && (
        <div className="analytics-eda-table-wrap">
          <table className="analytics-eda-table">
            <thead>
              <tr>
                <th>Sensor Code</th>
                <th>Behaviour Type</th>
                <th>Raw Samples</th>
                <th>Active / Zero %</th>
                <th>Steps (↑ / ↓ / =)</th>
                <th>Mean |Δv|</th>
                <th>P99 |Δv|</th>
                <th>Max Jump (+Δv / −Δv)</th>
                <th>Net Δv</th>
                <th>Peak UTC Hour</th>
                <th>Bucket Cadence / Max Gap</th>
              </tr>
            </thead>
            <tbody>
              {analyzedSeries.map((row) => (
                <tr key={row.code}>
                  <td>
                    <span className="analytics-eda-badge" style={{ borderLeftColor: row.color }}>
                      <strong>{row.code}</strong>
                      {row.title !== row.code ? ` – ${row.title}` : ''}
                    </span>
                  </td>
                  <td>{row.behaviour}</td>
                  <td>{row.rawSampleCount.toLocaleString()}</td>
                  <td>
                    {row.activePct.toFixed(1)}% active / {row.zeroPct.toFixed(1)}% zero
                  </td>
                  <td>
                    +{row.incSteps} / −{row.decSteps} / ={row.flatSteps} ({row.flatPct.toFixed(1)}% flat)
                  </td>
                  <td>{formatMeasurement(row.meanAbsDv)}</td>
                  <td>{formatMeasurement(row.p99AbsDv)}</td>
                  <td>
                    +{formatMeasurement(row.maxInc)} / {formatMeasurement(row.maxDec)}
                  </td>
                  <td>
                    {row.netChange > 0 ? '+' : ''}
                    {formatMeasurement(row.netChange)}
                  </td>
                  <td>
                    {row.peakHour !== null
                      ? `${String(row.peakHour).padStart(2, '0')}:00 UTC (avg ${formatMeasurement(row.peakHourMean)})`
                      : '—'}
                  </td>
                  <td>
                    {formatDurationSec(row.medianDtSec)} / max {formatDurationSec(row.maxGapSec)} (
                    {row.irregularGapCount} gaps)
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {expanded && activeTab === 'events' && (
        <div className="analytics-eda-table-wrap">
          {topChangeEvents.length === 0 ? (
            <p className="analytics-state">No non-zero step changes recorded in this range.</p>
          ) : (
            <table className="analytics-eda-table">
              <thead>
                <tr>
                  <th>Timestamp</th>
                  <th>Sensor Code</th>
                  <th>Previous Value</th>
                  <th>New Value</th>
                  <th>Value Change (Δv)</th>
                  <th>Time Step (Δt)</th>
                  <th>Rate of Change</th>
                </tr>
              </thead>
              <tbody>
                {topChangeEvents.map((ev, index) => (
                  <tr key={`${ev.code}-${ev.time}-${index}`}>
                    <td>{new Date(ev.time).toLocaleString()}</td>
                    <td>
                      <strong>{ev.code}</strong>
                      {ev.title !== ev.code ? ` – ${ev.title}` : ''}
                    </td>
                    <td>{formatMeasurement(ev.prevValue)}</td>
                    <td>{formatMeasurement(ev.newValue)}</td>
                    <td className={ev.dv >= 0 ? 'analytics-eda-pos' : 'analytics-eda-neg'}>
                      {ev.dv >= 0 ? '+' : ''}
                      {formatMeasurement(ev.dv)}
                    </td>
                    <td>{formatDurationSec(ev.dtSec)}</td>
                    <td>{formatMeasurement((ev.dv / ev.dtSec) * 60)} / min</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {expanded && activeTab === 'correlations' && (
        <div className="analytics-eda-table-wrap">
          {crossCorrelations.length === 0 ? (
            <p className="analytics-state">
              Select a device with multiple active fluctuating sensors to compare timestamp-aligned co-movement.
            </p>
          ) : (
            <table className="analytics-eda-table">
              <thead>
                <tr>
                  <th>Sensor Pair (Same Timestamp)</th>
                  <th>Aligned Time Buckets</th>
                  <th>Pearson Correlation (r)</th>
                  <th>Co-Movement Interpretation</th>
                </tr>
              </thead>
              <tbody>
                {crossCorrelations.map((item) => (
                  <tr key={item.pair}>
                    <td>
                      <strong>{item.pair}</strong>
                    </td>
                    <td>{item.alignedBuckets.toLocaleString()}</td>
                    <td>{item.pearsonR.toFixed(4)}</td>
                    <td>{item.interpretation}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </section>
  )
}
