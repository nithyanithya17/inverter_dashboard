import { useEffect, useMemo, useRef, useState } from 'react'
import { useDeviceSensors } from '../hooks/useReadings'
import { validateRange } from '../utils/dateRange'

export default function ComparisonPanel({
  devices,
  primaryDeviceId,
  comparison,
  startDate: defaultStartDate,
  endDate: defaultEndDate,
  refreshKey,
  onApply,
  onRemove,
  onClose,
}) {
  const firstOtherDevice = devices.find((device) => device.id !== primaryDeviceId)
  const initialDeviceId = comparison?.deviceId ?? firstOtherDevice?.id ?? ''
  const [deviceId, setDeviceId] = useState(initialDeviceId)
  const [sensorCodes, setSensorCodes] = useState(
    comparison?.sensorCodes ?? (comparison?.sensorCode ? [comparison.sensorCode] : []),
  )
  const [startDate, setStartDate] = useState(comparison?.startDate ?? defaultStartDate)
  const [endDate, setEndDate] = useState(comparison?.endDate ?? defaultEndDate)
  const loadedDeviceRef = useRef('')
  const { status, sensors, error } = useDeviceSensors(deviceId, refreshKey)
  const activeSensors = useMemo(
    () => sensors.filter((sensor) => sensor.hasDataForDevice !== false),
    [sensors],
  )
  const rangeError = validateRange(startDate, endDate)
  const availableDevices = devices.filter((device) => device.id !== primaryDeviceId)

  useEffect(() => {
    if (status !== 'success' || loadedDeviceRef.current === deviceId) return
    loadedDeviceRef.current = deviceId
    setSensorCodes((current) => {
      const availableCodes = new Set(activeSensors.map((sensor) => sensor.code))
      const retained = current.filter((code) => availableCodes.has(code))
      return retained.length > 0 ? retained : (activeSensors[0] ? [activeSensors[0].code] : [])
    })
  }, [activeSensors, deviceId, status])

  function toggleSensor(code, checked) {
    setSensorCodes((current) =>
      checked ? [...new Set([...current, code])] : current.filter((item) => item !== code),
    )
  }

  function applyComparison(event) {
    event.preventDefault()
    if (!deviceId || sensorCodes.length === 0 || rangeError) return
    onApply({ deviceId, sensorCodes, startDate, endDate })
  }

  return (
    <form className="comparison-panel" onSubmit={applyComparison}>
      <header className="comparison-panel__header">
        <div>
          <h2>Compare another device</h2>
          <p>Choose one or more sensors and a date range to compare with the selected primary-device sensors.</p>
        </div>
        <button className="comparison-panel__close" type="button" onClick={onClose} aria-label="Close comparison settings">
          ×
        </button>
      </header>

      <div className="comparison-panel__fields">
        <label>
          Device
          <select
            value={deviceId}
            onChange={(event) => {
              setDeviceId(event.target.value)
              setSensorCodes([])
            }}
            disabled={availableDevices.length === 0}
          >
            {availableDevices.length === 0 && <option value="">No other devices available</option>}
            {availableDevices.map((device) => (
              <option key={device.id} value={device.id}>
                {device.name === device.id ? device.id : `${device.name} (${device.id})`}
              </option>
            ))}
          </select>
        </label>

        <label>
          Start date
          <input type="date" value={startDate} max={endDate || undefined} onChange={(event) => setStartDate(event.target.value)} />
        </label>

        <label>
          End date
          <input type="date" value={endDate} min={startDate || undefined} onChange={(event) => setEndDate(event.target.value)} />
        </label>
      </div>

      <fieldset className="comparison-panel__sensor-picker">
        <legend>Sensors to compare ({sensorCodes.length} selected)</legend>
        <div className="comparison-panel__sensor-actions">
          <button type="button" onClick={() => setSensorCodes(activeSensors.map((sensor) => sensor.code))}>
            Select all
          </button>
          <button type="button" onClick={() => setSensorCodes([])}>Clear all</button>
        </div>
        {status === 'loading' && <p className="comparison-panel__message">Loading device sensors…</p>}
        {status === 'error' && <p className="comparison-panel__message comparison-panel__message--error" role="alert">{error}</p>}
        {status === 'success' && activeSensors.length === 0 && (
          <p className="comparison-panel__message">No active sensors are available for this device.</p>
        )}
        <div className="comparison-panel__sensor-options">
          {activeSensors.map((sensor) => (
            <label key={sensor.code} className="comparison-panel__sensor-option">
              <input
                type="checkbox"
                checked={sensorCodes.includes(sensor.code)}
                onChange={(event) => toggleSensor(sensor.code, event.target.checked)}
              />
              <span>{sensor.code === sensor.title ? sensor.code : `${sensor.code} – ${sensor.title}`}</span>
            </label>
          ))}
        </div>
      </fieldset>

      {rangeError && <p className="comparison-panel__error" role="alert">{rangeError}</p>}

      <div className="comparison-panel__actions">
        {comparison && (
          <button className="comparison-panel__remove" type="button" onClick={onRemove}>
            Remove comparison
          </button>
        )}
        <button
          className="comparison-panel__apply"
          type="submit"
          disabled={
            !deviceId ||
            sensorCodes.length === 0 ||
            status !== 'success' ||
            rangeError ||
            availableDevices.length === 0
          }
        >
          {comparison ? 'Update comparison' : 'Add comparison'}
        </button>
      </div>
    </form>
  )
}
