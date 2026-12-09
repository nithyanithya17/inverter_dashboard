function zoomChartByFactor(chart, scaleFactor) {
  if (!chart) return
  const domain = chart.zoom?.()
  if (!Array.isArray(domain) || domain.length !== 2) return
  const t0 = domain[0] instanceof Date ? domain[0].getTime() : Number(domain[0])
  const t1 = domain[1] instanceof Date ? domain[1].getTime() : Number(domain[1])
  if (!Number.isFinite(t0) || !Number.isFinite(t1) || t1 <= t0) return

  const span = t1 - t0
  const nextSpan = span * scaleFactor
  if (nextSpan < 60 * 1000) return // Prevent collapsing below 1 minute

  const mid = (t0 + t1) / 2
  const nextStart = new Date(mid - nextSpan / 2)
  const nextEnd = new Date(mid + nextSpan / 2)
  chart.zoom([nextStart, nextEnd])
}

export default function ChartZoomToolbar({ chartRef, compact = false }) {
  return (
    <div className={`chart-zoom-bar ${compact ? 'chart-zoom-bar--compact' : ''}`} role="group" aria-label="Chart zoom controls">
      <span className="chart-zoom-bar__hint">
        {compact ? 'Scroll/drag to zoom & pan' : 'Wheel to zoom • Drag to pan'}
      </span>
      <div className="chart-zoom-bar__actions">
        <button
          type="button"
          onClick={() => zoomChartByFactor(chartRef.current, 0.55)}
          title="Zoom in on time axis"
        >
          + Zoom In
        </button>
        <button
          type="button"
          onClick={() => zoomChartByFactor(chartRef.current, 1.8)}
          title="Zoom out on time axis"
        >
          − Zoom Out
        </button>
        <button
          type="button"
          onClick={() => chartRef.current?.unzoom?.()}
          title="Reset chart to full time range"
        >
          Reset
        </button>
      </div>
    </div>
  )
}
