import { AGGREGATION_INTERVALS, ALL_SENSORS } from '../config/sensors'

export default function Filters({
  devices,
  deviceId,
  onDeviceChange,
  sensors,
  sensor,
  onSensorChange,
  interval,
  onIntervalChange,
  startDate,
  endDate,
  onStartDateChange,
  onEndDateChange,
  rangeError,
  onRefresh,
  disabled,
}) {
  return (
    <form className="analytics-filters" onSubmit={(event) => event.preventDefault()}>
      <label>
        Inverter
        <select value={deviceId} onChange={(event) => onDeviceChange(event.target.value)} disabled={disabled || devices.length === 0}>
          {devices.map((device) => (
            <option key={device.id} value={device.id}>
              {device.name === device.id ? device.id : `${device.name} (${device.id})`}
            </option>
          ))}
        </select>
      </label>

      <label>
        Sensor ({sensors.filter((s) => s.hasDataForDevice !== false).length} active / {sensors.length} total)
        <select value={sensor} onChange={(event) => onSensorChange(event.target.value)}>
          <option value={ALL_SENSORS}>
            All active sensors for this device ({sensors.filter((s) => s.hasDataForDevice !== false).length})
          </option>
          <optgroup label={`Active on ${deviceId} (${sensors.filter((s) => s.hasDataForDevice !== false).length})`}>
            {sensors
              .filter((item) => item.hasDataForDevice !== false)
              .map((item) => (
                <option key={item.code} value={item.code}>
                  {item.code === item.title ? item.code : `${item.code} – ${item.title}`}
                </option>
              ))}
          </optgroup>
          {sensors.some((item) => item.hasDataForDevice === false) && (
            <optgroup label={`Other dataset sensor codes (${sensors.filter((s) => s.hasDataForDevice === false).length})`}>
              {sensors
                .filter((item) => item.hasDataForDevice === false)
                .map((item) => (
                  <option key={item.code} value={item.code}>
                    {item.code === item.title ? item.code : `${item.code} – ${item.title}`} (no readings on {deviceId})
                  </option>
                ))}
            </optgroup>
          )}
        </select>
      </label>

      <label>
        Interval
        <select value={interval} onChange={(event) => onIntervalChange(event.target.value)}>
          {AGGREGATION_INTERVALS.map((item) => (
            <option key={item.value} value={item.value}>
              {item.label}
            </option>
          ))}
        </select>
      </label>

      <label>
        Start date
        <input type="date" value={startDate} max={endDate || undefined} onChange={(event) => onStartDateChange(event.target.value)} />
      </label>

      <label>
        End date
        <input type="date" value={endDate} min={startDate || undefined} onChange={(event) => onEndDateChange(event.target.value)} />
      </label>

      <button type="button" onClick={onRefresh} disabled={disabled}>
        Refresh
      </button>

      {rangeError && <p className="analytics-state analytics-state--error analytics-filters__error" role="alert">{rangeError}</p>}
    </form>
  )
}
