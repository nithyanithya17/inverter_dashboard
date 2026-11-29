// Sensor codes the analytics dashboard visualises. Descriptions come from the project requirements.
// Units and PS status meanings are intentionally absent: they are not documented in the dataset
// (devicePulse.sensorCode.json does not list these codes), so raw values are shown.
const PALETTE = ['#2563eb', '#d97706', '#059669', '#7c3aed', '#dc2626', '#0891b2', '#4f46e5', '#be185d']
const STEP_CODES = new Set(['PS', 'STATUS', 'OS', 'CC', 'S_D', 'S_PV', 'S_ECP', 'S_M', 'S_U', 'PIDST', 'DERATINGMODE'])

const KNOWN_TITLES = {
  AC_V: 'AC Voltage',
  AC_C: 'AC Current',
  AC_P: 'AC Power',
  PS: 'Power Status',
}

export const SENSORS = [
  { code: 'AC_V', title: 'AC Voltage', chartType: 'line', aggregation: 'avg', color: '#2563eb', stats: ['latest', 'min', 'max', 'avg', 'count'] },
  { code: 'AC_C', title: 'AC Current', chartType: 'line', aggregation: 'avg', color: '#d97706', stats: ['latest', 'min', 'max', 'avg', 'count'] },
  { code: 'AC_P', title: 'AC Power', chartType: 'line', aggregation: 'avg', color: '#059669', stats: ['latest', 'min', 'max', 'avg', 'count'] },
  { code: 'PS', title: 'Power Status', chartType: 'step', aggregation: 'last', color: '#7c3aed', stats: ['latest', 'min', 'max', 'count'] },
]

export function buildSensorConfig(code, titleFromDb, index = 0) {
  const preset = SENSORS.find((s) => s.code === code)
  if (preset) {
    return titleFromDb ? { ...preset, title: titleFromDb } : preset
  }
  const isStep = STEP_CODES.has(code)
  return {
    code,
    title: titleFromDb || KNOWN_TITLES[code] || code,
    chartType: isStep ? 'step' : 'line',
    aggregation: isStep ? 'last' : 'avg',
    color: PALETTE[index % PALETTE.length],
    stats: isStep ? ['latest', 'min', 'max', 'count'] : ['latest', 'min', 'max', 'avg', 'count'],
  }
}

export const ALL_SENSORS = 'ALL'

// Maximum simultaneous charts rendered when "All sensors" is selected on a device with 30-75 codes.
export const MAX_SIMULTANEOUS_CHARTS = 8

// Upper bound of points the API returns per chart; the server buckets longer ranges.
export const MAX_CHART_POINTS = 1000

export const AGGREGATION_INTERVALS = [
  { value: 'auto', label: 'Auto (adaptive)' },
  { value: '1m', label: '1 minute' },
  { value: '5m', label: '5 minutes' },
  { value: '15m', label: '15 minutes' },
  { value: '30m', label: '30 minutes' },
  { value: '1h', label: '1 hour' },
  { value: '1d', label: '1 day' },
]

