import { useEffect, useRef } from 'react'
import c3 from 'c3'
import 'c3/c3.css'
import { formatMeasurement } from '../utils/format'

const TICK_FORMAT = '%m-%d %H:%M'

function toColumns(points, seriesName) {
  return [
    ['x', ...points.map((point) => new Date(point.time))],
    [seriesName, ...points.map((point) => point.value)],
  ]
}

/**
 * Reusable time-series chart. `points` is [{ time: ISO string, value: number }].
 * The C3 instance is created once per static configuration, updated in place when data changes,
 * and destroyed on unmount (which also removes C3's window resize listener).
 */
export default function C3Chart({ points, seriesName, yLabel, type = 'line', color, height = 300, yTickValues }) {
  const containerRef = useRef(null)
  const chartRef = useRef(null)
  const pointsRef = useRef(points)
  const tickKey = yTickValues ? yTickValues.join(',') : ''

  useEffect(() => {
    pointsRef.current = points
  }, [points])

  useEffect(() => {
    const chart = c3.generate({
      bindto: containerRef.current,
      size: { height },
      data: { x: 'x', columns: toColumns(pointsRef.current, seriesName), type, colors: { [seriesName]: color } },
      axis: {
        x: { type: 'timeseries', tick: { count: 6, fit: false, format: TICK_FORMAT }, label: { text: 'Sensor timestamp', position: 'outer-center' } },
        y: {
          label: { text: yLabel, position: 'outer-middle' },
          tick: { format: formatMeasurement, values: tickKey ? tickKey.split(',').map(Number) : undefined },
          padding: tickKey ? { top: 20, bottom: 20 } : undefined,
        },
      },
      point: { show: false },
      grid: { y: { show: true } },
      legend: { show: false },
      transition: { duration: 0 },
      tooltip: { format: { title: (time) => time.toLocaleString(), value: formatMeasurement } },
    })
    chartRef.current = chart
    return () => {
      chart.destroy()
      chartRef.current = null
    }
  }, [seriesName, yLabel, type, color, height, tickKey])

  useEffect(() => {
    chartRef.current?.load({ columns: toColumns(points, seriesName), unload: true })
  }, [points, seriesName, yLabel, type, color, height, tickKey])

  return <div ref={containerRef} className="c3-chart" role="img" aria-label={`${seriesName} over time`} />
}
