export function formatMeasurement(value) {
  return Number(value).toLocaleString(undefined, { maximumFractionDigits: 4 })
}
