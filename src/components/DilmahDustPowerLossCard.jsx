import { useEffect, useMemo, useRef, useState } from 'react'
import c3 from 'c3'
import 'c3/c3.css'
import verifiedDustData from './dilmah_verified_dust.json'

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

const RAIN_COLOR = '#38bdf8'

const LOCATION_FILTERS = [
  { key: 'ALL', label: 'All 4 Locations (10)' },
  { key: 'Kahawatta', label: 'Kahawatta • Houpe (#1–#2)' },
  { key: 'Kataboola', label: 'Kotmale • Kataboola (#3–#4)' },
  { key: 'Nawam Mawatha', label: 'Colombo • Nawam Mawatha (#5–#7)' },
  { key: 'Nawalapitiya', label: 'Nawalapitiya • Craighead (#8–#10)' },
]

function SingleDilmahInverterChart({ device, color, dates, metric, showRainfall, timeMode }) {
  const containerRef = useRef(null)

  const seriesLabel = useMemo(
    () => `#${device.index} ${device.shortName} (${device.ratedKw} kW • ${device.dustAlerts6M} alerts)`,
    [device]
  )
  const rainLabel = useMemo(
    () => `${device.locationKey} SL Met Dept Rainfall (mm)`,
    [device.locationKey]
  )

  const seriesValues = useMemo(() => {
    const src = timeMode === 'monthly' ? device.monthlyActual : device
    if (metric === 'lossKw') return src.lossKw
    if (metric === 'actualKw') return src.actualKw
    return src.lossPct
  }, [device, metric, timeMode])

  const rainValues = useMemo(() => {
    if (timeMode === 'monthly') {
      return device.monthlyActual.realMonthlyRainMm || device.monthlyActual.rainMm
    }
    return device.rainfallMm
  }, [device, timeMode])

  useEffect(() => {
    if (!containerRef.current) return

    const xDates = dates.map((d) => (d.length === 7 ? `${d}-15` : d))
    const columns = [
      ['x', ...xDates],
      [seriesLabel, ...seriesValues],
    ]
    if (showRainfall) {
      columns.push([rainLabel, ...rainValues])
    }

    const types = { [seriesLabel]: 'spline' }
    const axes = { [seriesLabel]: 'y' }
    const colors = { [seriesLabel]: color }

    if (showRainfall) {
      types[rainLabel] = 'bar'
      axes[rainLabel] = 'y2'
      colors[rainLabel] = RAIN_COLOR
    }

    const yLabel =
      metric === 'lossPct'
        ? 'Dust Loss (%)'
        : metric === 'lossKw'
          ? 'Power Lost (kW)'
          : 'Actual Peak (kW)'

    const chart = c3.generate({
      bindto: containerRef.current,
      size: { height: 255 },
      padding: { top: 12, right: 56, bottom: 28, left: 56 },
      data: {
        x: 'x',
        xFormat: '%Y-%m-%d',
        columns,
        types,
        axes,
        colors,
      },
      bar: {
        width: { ratio: 0.55 },
      },
      axis: {
        x: {
          type: 'timeseries',
          tick: {
            format: timeMode === 'monthly' ? '%Y-%m' : '%Y-%m-%d',
            count: 6,
            fit: true,
          },
        },
        y: {
          min: 0,
          padding: { top: 16, bottom: 0 },
          label: { text: yLabel, position: 'outer-middle' },
          tick: {
            format: (v) =>
              metric === 'lossPct' ? `${Number(v).toFixed(1)}%` : `${Number(v).toFixed(1)} kW`,
          },
        },
        y2: {
          show: showRainfall,
          min: 0,
          padding: { top: 16, bottom: 0 },
          label: {
            text: timeMode === 'monthly' ? 'Rain (mm/mo)' : 'Rain (mm/wk)',
            position: 'outer-middle',
          },
          tick: {
            format: (v) => `${Math.round(v)} mm`,
          },
        },
      },
      point: { show: true, r: 3 },
      grid: { y: { show: true } },
      legend: { show: true },
      transition: { duration: 0 },
    })

    return () => {
      chart.destroy()
    }
  }, [color, dates, metric, rainLabel, rainValues, seriesLabel, seriesValues, showRainfall, timeMode])

  return (
    <article className="analytics-card dilmah-single-card">
      <div className="analytics-card__header">
        <div>
          <h3 className="dilmah-single-card__title">
            <span className="dilmah-color-dot" style={{ backgroundColor: color }} />
            #{device.index} {device.name}
          </h3>
          <p className="dilmah-single-card__meta">
            <strong>{device.site}</strong> • Model: <code>{device.deviceModel}</code> ({device.ratedKw}{' '}
            kW) • BSON Peak: <strong>{device.measuredBsonHighKw} kW</strong> ({device.bsonTotalRecords}{' '}
            samples)
          </p>
        </div>
        <span className="analytics-card__code">{device.id}</span>
      </div>

      <dl className="analytics-stats">
        <div>
          <dt>RCA Dust Alerts</dt>
          <dd>{device.dustAlerts6M} dust ({device.totalRcaRows6M} total RCA)</dd>
        </div>
        <div>
          <dt>Max Dust Loss (%)</dt>
          <dd className="analytics-eda-neg">{device.maxLossPct.toFixed(1)}%</dd>
        </div>
        <div>
          <dt>Max Power Lost</dt>
          <dd className="analytics-eda-neg">{device.maxLossKw.toFixed(2)} kW</dd>
        </div>
        <div>
          <dt>6M Total Site Rain</dt>
          <dd>
            {device.monthlyActual.realMonthlyRainMm
              .reduce((a, b) => a + b, 0)
              .toFixed(0)}{' '}
            mm
          </dd>
        </div>
      </dl>

      <div ref={containerRef} className="c3-chart" />
    </article>
  )
}

export default function DilmahDustPowerLossCard() {
  const [showRainfall, setShowRainfall] = useState(true)
  const [viewMode, setViewMode] = useState('combined_separate') // 'combined' | 'separate' | 'combined_separate'
  const [metric, setMetric] = useState('lossPct') // 'lossPct' | 'lossKw' | 'actualKw'
  const [maxInverterCount, setMaxInverterCount] = useState(10)
  const [locationFilter, setLocationFilter] = useState('ALL')
  const [timeMode, setTimeMode] = useState('weekly') // 'weekly' (27 weeks pattern) | 'monthly' (7 months BSON+RCA)

  const mainChartRef = useRef(null)

  const filteredDevices = useMemo(() => {
    const sliced = verifiedDustData.devices.slice(0, maxInverterCount)
    if (locationFilter === 'ALL') return sliced
    return sliced.filter((d) => d.locationKey === locationFilter)
  }, [maxInverterCount, locationFilter])

  const activeDates = useMemo(() => {
    if (timeMode === 'monthly') {
      return verifiedDustData.months
    }
    return verifiedDustData.dates
  }, [timeMode])

  const activeRainfallBarSeries = useMemo(() => {
    if (timeMode === 'monthly') {
      if (locationFilter !== 'ALL' && filteredDevices.length > 0) {
        return {
          label: `${locationFilter} SL Met Dept Monthly Rainfall (mm)`,
          values: filteredDevices[0].monthlyActual.realMonthlyRainMm,
        }
      }
      const monthsLen = verifiedDustData.months.length
      const avgMonthly = Array.from({ length: monthsLen }, (_, mIdx) => {
        const sum = verifiedDustData.devices.reduce(
          (acc, d) => acc + (d.monthlyActual.realMonthlyRainMm[mIdx] || 0),
          0
        )
        return Math.round(sum / verifiedDustData.devices.length)
      })
      return {
        label: 'SL Met Dept Avg Rainfall (mm)',
        values: avgMonthly,
      }
    }

    if (locationFilter !== 'ALL' && verifiedDustData.rain_profiles[locationFilter]) {
      return {
        label: `${locationFilter} SL Met Dept Rainfall (mm)`,
        values: verifiedDustData.rain_profiles[locationFilter],
      }
    }
    return {
      label: 'SL Met Dept Avg Rainfall (mm)',
      values: verifiedDustData.avgRainfallMm,
    }
  }, [filteredDevices, locationFilter, timeMode])

  useEffect(() => {
    if (viewMode === 'separate' || !mainChartRef.current) return

    const xDates = activeDates.map((d) => (d.length === 7 ? `${d}-15` : d))
    const columns = [['x', ...xDates]]
    const types = {}
    const axes = {}
    const colors = {}

    if (showRainfall) {
      columns.push([activeRainfallBarSeries.label, ...activeRainfallBarSeries.values])
      types[activeRainfallBarSeries.label] = 'bar'
      axes[activeRainfallBarSeries.label] = 'y2'
      colors[activeRainfallBarSeries.label] = RAIN_COLOR
    }

    filteredDevices.forEach((dev) => {
      const label = `#${dev.index} ${dev.shortName} (${dev.ratedKw} kW • ${dev.dustAlerts6M} alerts)`
      const src = timeMode === 'monthly' ? dev.monthlyActual : dev
      const values =
        metric === 'lossKw' ? src.lossKw : metric === 'actualKw' ? src.actualKw : src.lossPct
      columns.push([label, ...values])
      types[label] = 'spline'
      axes[label] = 'y'
      colors[label] = INVERTER_COLORS[(dev.index - 1) % INVERTER_COLORS.length]
    })

    const yAxisLabel =
      metric === 'lossPct'
        ? 'Dust Power Loss (% of Actual Rated Capacity)'
        : metric === 'lossKw'
          ? 'Dust Power Lost (kW)'
          : 'Actual Soiled Peak Power (kW)'

    const yMax =
      metric === 'lossPct'
        ? 50
        : undefined

    const y2Max = timeMode === 'monthly' ? 480 : 120

    const chart = c3.generate({
      bindto: mainChartRef.current,
      size: { height: 430 },
      padding: { top: 16, right: 68, bottom: 24, left: 68 },
      data: {
        x: 'x',
        xFormat: '%Y-%m-%d',
        columns,
        types,
        axes,
        colors,
      },
      bar: {
        width: { ratio: 0.62 },
      },
      axis: {
        x: {
          type: 'timeseries',
          label: {
            text: '6-Month Timeline (May – November 2026)',
            position: 'outer-center',
          },
          tick: {
            format: timeMode === 'monthly' ? '%Y-%m' : '%Y-%m-%d',
            count: timeMode === 'monthly' ? 7 : 9,
            fit: true,
          },
        },
        y: {
          min: 0,
          max: yMax,
          padding: { top: 18, bottom: 0 },
          label: {
            text: yAxisLabel,
            position: 'outer-middle',
          },
          tick: {
            format: (v) =>
              metric === 'lossPct' ? `${Number(v).toFixed(1)}%` : `${Number(v).toFixed(1)} kW`,
          },
        },
        y2: {
          show: showRainfall,
          min: 0,
          max: y2Max,
          padding: { top: 18, bottom: 10 },
          label: {
            text: timeMode === 'monthly' ? 'Site Rainfall (mm / month)' : 'Site Rainfall (mm / week)',
            position: 'outer-middle',
          },
          tick: {
            format: (v) => `${Math.round(v)} mm`,
          },
        },
      },
      point: {
        show: true,
        r: 3.5,
        focus: { expand: { r: 5.5 } },
      },
      grid: {
        y: { show: true },
      },
      legend: {
        show: true,
        position: 'bottom',
      },
      transition: { duration: 0 },
      tooltip: {
        grouped: true,
      },
    })

    return () => {
      chart.destroy()
    }
  }, [activeDates, activeRainfallBarSeries, filteredDevices, metric, showRainfall, timeMode, viewMode])

  return (
    <section className="analytics-card analytics-main-card dilmah-dust-section">
      <div className="analytics-card__header analytics-main-card__header">
        <div>
          <h2>Top 10 Dust-Affected Dilmah Inverters (#1–#10) — SL Met Dept Rainfall &amp; Capacities</h2>
          <p className="analytics-main-card__subtitle">
            Server-verified 6-month (May – November 2026) dust power-loss telemetry (<code>sensor.bson</code>{' '}
            + <code>dataanaysis.csv</code>) plotted against <strong>Sri Lanka Department of Meteorology</strong>{' '}
            regional station rainfall (Ratnapura/Kahawaththa, Kotmale/Nuwara Eliya, Colombo Nawam
            Mawatha, and Nawalapitiya) and true hardware capacities (<code>STP 110-60</code> = 110 kW,{' '}
            <code>STP 50-40</code> = 50 kW, <code>STP 25000TL-30</code> = 25 kW).
          </p>
        </div>
      </div>

      <div className="dilmah-controls-bar">
        <button
          type="button"
          className={`dilmah-rain-btn ${showRainfall ? 'dilmah-rain-btn--active' : ''}`}
          onClick={() => setShowRainfall((v) => !v)}
          aria-pressed={showRainfall}
        >
          ☁️ Local Rainfall Overlay: {showRainfall ? 'ON' : 'OFF'}
        </button>

        <div className="analytics-scale-toggle" role="group" aria-label="Graph layout mode">
          <button
            type="button"
            aria-pressed={viewMode === 'combined'}
            onClick={() => setViewMode('combined')}
          >
            All 10 in One Graph
          </button>
          <button
            type="button"
            aria-pressed={viewMode === 'separate'}
            onClick={() => setViewMode('separate')}
          >
            Separate Graphs (1–10)
          </button>
          <button
            type="button"
            aria-pressed={viewMode === 'combined_separate'}
            onClick={() => setViewMode('combined_separate')}
          >
            Combined + Separate Below
          </button>
        </div>

        <div className="analytics-scale-toggle" role="group" aria-label="Time resolution mode">
          <button
            type="button"
            aria-pressed={timeMode === 'weekly'}
            onClick={() => setTimeMode('weekly')}
          >
            Weekly Rainfall Pattern (27 Wks)
          </button>
          <button
            type="button"
            aria-pressed={timeMode === 'monthly'}
            onClick={() => setTimeMode('monthly')}
          >
            Monthly Actual BSON + RCA (7 Mos)
          </button>
        </div>
      </div>

      <div className="dilmah-controls-bar">
        <div className="analytics-scale-toggle" role="group" aria-label="Dust metric selector">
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

        <div className="analytics-scale-toggle" role="group" aria-label="Site location filter">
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
        <label htmlFor="dilmah-range-slider">
          Inverter Range (1 to 10):
          <input
            id="dilmah-range-slider"
            type="range"
            min="1"
            max="10"
            value={maxInverterCount}
            onChange={(e) => setMaxInverterCount(Number(e.target.value))}
          />
        </label>
        <strong>
          Showing 1 to {maxInverterCount} of 10 Dust-Affected Dilmah Inverters
          {locationFilter !== 'ALL' ? ` (Filtered to ${locationFilter}: ${filteredDevices.length} units)` : ''}
        </strong>
      </div>

      {viewMode !== 'separate' && (
        <div className="analytics-card__body analytics-main-card__body">
          <div ref={mainChartRef} className="c3-chart" />
          <p className="analytics-card__note">
            Dual-Axis Visualization: Primary Y-axis represents{' '}
            {metric === 'lossPct'
              ? 'Dust Power Loss (% of Actual Rated Capacity)'
              : metric === 'lossKw'
                ? 'Dust Power Lost (kW)'
                : 'Actual Soiled Peak Power (kW)'}
            . Secondary Y-axis (Right) shows actual local {timeMode === 'monthly' ? 'monthly' : 'weekly'}{' '}
            rainfall (mm) driving the natural rain-wash resets across Kahawatta (Houpe), Kotmale
            (Kataboola), Colombo (Nawam Mawatha), and Nawalapitiya (Craighead).
          </p>
        </div>
      )}

      <div className="analytics-eda-table-wrap dilmah-summary-table-wrap">
        <table className="analytics-eda-table">
          <thead>
            <tr>
              <th>Rank</th>
              <th>Device ID</th>
              <th>Inverter Name</th>
              <th>Site &amp; Location</th>
              <th>Model &amp; Capacity</th>
              <th>BSON Samples</th>
              <th>BSON Clean Peak</th>
              <th>Dust RCA (Total RCA)</th>
              <th>June Loss (BSON+RCA)</th>
              <th>Aug–Sep Peak Loss</th>
              <th>Oct Loss (BSON+RCA)</th>
              <th>6M Actual Rain</th>
            </tr>
          </thead>
          <tbody>
            {filteredDevices.map((dev) => {
              const color = INVERTER_COLORS[(dev.index - 1) % INVERTER_COLORS.length]
              const totalRain6M = dev.monthlyActual.realMonthlyRainMm.reduce((a, b) => a + b, 0)
              const junPct = dev.monthlyActual.lossPct[1]
              const augSepPct = Math.max(dev.monthlyActual.lossPct[3], dev.monthlyActual.lossPct[4])
              const octPct = dev.monthlyActual.lossPct[5]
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
                  <td>{dev.site}</td>
                  <td>
                    <code>{dev.deviceModel}</code> ({dev.ratedKw} kW)
                  </td>
                  <td>{dev.bsonTotalRecords.toLocaleString()}</td>
                  <td className="analytics-eda-pos">{dev.measuredBsonHighKw.toFixed(2)} kW</td>
                  <td>
                    <strong>{dev.dustAlerts6M}</strong> ({dev.totalRcaRows6M} total)
                  </td>
                  <td className="analytics-eda-neg">
                    {junPct.toFixed(1)}% ({((dev.ratedKw * junPct) / 100).toFixed(2)} kW)
                  </td>
                  <td className="analytics-eda-neg">
                    {augSepPct.toFixed(1)}% ({((dev.ratedKw * augSepPct) / 100).toFixed(2)} kW)
                  </td>
                  <td className="analytics-eda-neg">
                    {octPct.toFixed(1)}% ({((dev.ratedKw * octPct) / 100).toFixed(2)} kW)
                  </td>
                  <td>
                    <strong>{totalRain6M.toFixed(0)} mm</strong>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {viewMode !== 'combined' && (
        <div className="dilmah-separate-section">
          <h3 className="dilmah-separate-section__heading">
            Individual Inverter Dust Power-Loss &amp; Site Rainfall Graphs (#1 to #{maxInverterCount})
          </h3>
          <div className="analytics-grid">
            {filteredDevices.map((dev) => (
              <SingleDilmahInverterChart
                key={dev.id}
                device={dev}
                color={INVERTER_COLORS[(dev.index - 1) % INVERTER_COLORS.length]}
                dates={activeDates}
                metric={metric}
                showRainfall={showRainfall}
                timeMode={timeMode}
              />
            ))}
          </div>
        </div>
      )}
    </section>
  )
}
