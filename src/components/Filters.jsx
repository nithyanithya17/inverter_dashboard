import { AGGREGATION_INTERVALS } from '../config/sensors'

export default function Filters({
  devices,
  deviceId,
  onDeviceChange,
  sensors,
  selectedSensorCodes,
  allSensorsSelected,
  onSensorChange,
  onSelectAllSensors,
  onClearSensors,
  interval,
  onIntervalChange,
  startDate,
  endDate,
  onStartDateChange,
  onEndDateChange,
  rangeError,
  onRefresh,
  onAddComparison,
  hasComparison,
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

      <div className="analytics-filters__actions">
        <button type="button" onClick={onRefresh} disabled={disabled}>
          Refresh
        </button>
        <button
          className="analytics-filters__add-comparison"
          type="button"
          onClick={onAddComparison}
          aria-label={hasComparison ? 'Edit device comparison' : 'Add device comparison'}
          title={hasComparison ? 'Edit device comparison' : 'Add device comparison'}
        >
          +
        </button>
      </div>

      <fieldset className="analytics-filters__sensor-picker">
        <legend>
          Sensors ({sensors.filter((item) => item.hasDataForDevice !== false).length} active / {sensors.length} total)
          {' · '}{selectedSensorCodes.length} selected
        </legend>
        <div className="analytics-filters__sensor-actions">
          <button type="button" onClick={onSelectAllSensors}>Select all</button>
          <button type="button" onClick={onClearSensors}>Clear all</button>
          {!allSensorsSelected && selectedSensorCodes.length === 0 && (
            <span className="analytics-filters__sensor-hint">Choose one or more sensors to show their charts.</span>
          )}
        </div>
        <div className="analytics-filters__sensor-options">
          {sensors
            .filter((item) => item.hasDataForDevice !== false)
            .map((item) => (
              <label key={item.code} className="analytics-filters__sensor-option">
                <input
                  type="checkbox"
                  checked={allSensorsSelected || selectedSensorCodes.includes(item.code)}
                  onChange={(event) => onSensorChange(item.code, event.target.checked)}
                />
                <span>{item.code === item.title ? item.code : `${item.code} – ${item.title}`}</span>
              </label>
            ))}
        </div>
      </fieldset>

      {rangeError && <p className="analytics-state analytics-state--error analytics-filters__error" role="alert">{rangeError}</p>}
    </form>
  )
}
