import { useState } from 'react'
import DilmahDustPowerLossCard from './DilmahDustPowerLossCard'
import Filters from './Filters'
import MainSensorChartCard from './MainSensorChartCard'
import SensorChartCard from './SensorChartCard'
import ValueChangeAnalysisPanel from './ValueChangeAnalysisPanel'
import { ALL_SENSORS } from '../config/sensors'
import { useDevices, useDeviceSensors } from '../hooks/useReadings'
import { validateRange } from '../utils/dateRange'
import './InverterAnalytics.css'

export default function InverterAnalytics() {
  const [selectedDeviceId, setSelectedDeviceId] = useState('')
  const [sensor, setSensor] = useState(ALL_SENSORS)
  const [interval, setInterval] = useState('auto')
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [refreshKey, setRefreshKey] = useState(0)

  const { status, devices, error } = useDevices(refreshKey)
  // Default to the first device that has full multi-sensor telemetry (e.g. NUC_* or SAL26MO0002)
  const defaultDevice = devices.find((d) => d.id === 'SAL26MO0002') ?? devices[0]
  const deviceId = devices.some((device) => device.id === selectedDeviceId) ? selectedDeviceId : (defaultDevice?.id ?? '')
  const { sensors: availableSensors } = useDeviceSensors(deviceId, refreshKey)
  const activeSensor = sensor !== ALL_SENSORS && availableSensors.some((s) => s.code === sensor) ? sensor : ALL_SENSORS
  const rangeError = validateRange(startDate, endDate)
  const deviceActiveSensors = availableSensors.filter((item) => item.hasDataForDevice !== false)
  const visibleSensors =
    activeSensor === ALL_SENSORS
      ? deviceActiveSensors
      : availableSensors.filter((item) => item.code === activeSensor)

  return (
    <main className="analytics">
      <h1>Inverter Analytics</h1>
      <p className="analytics__subtitle">Historical AC voltage, current, power and power status from MongoDB.</p>

      <DilmahDustPowerLossCard />

      <Filters
        devices={devices}
        deviceId={deviceId}
        onDeviceChange={setSelectedDeviceId}
        sensors={availableSensors}
        sensor={activeSensor}
        onSensorChange={setSensor}
        interval={interval}
        onIntervalChange={setInterval}
        startDate={startDate}
        endDate={endDate}
        onStartDateChange={setStartDate}
        onEndDateChange={setEndDate}
        rangeError={rangeError}
        onRefresh={() => setRefreshKey((key) => key + 1)}
        disabled={status === 'loading'}
      />

      {status === 'loading' && <p className="analytics-state">Loading inverters…</p>}
      {status === 'error' && <p className="analytics-state analytics-state--error" role="alert">Unable to load inverters: {error}</p>}
      {status === 'success' && devices.length === 0 && <p className="analytics-state">No inverters with sensor readings were found.</p>}

      {deviceId && (
        <>
          <MainSensorChartCard
            deviceId={deviceId}
            deviceName={devices.find((d) => d.id === deviceId)?.name ?? deviceId}
            sensors={deviceActiveSensors}
            interval={interval}
            startDate={startDate}
            endDate={endDate}
            refreshKey={refreshKey}
            enabled={!rangeError}
          />
          <ValueChangeAnalysisPanel
            deviceId={deviceId}
            deviceName={devices.find((d) => d.id === deviceId)?.name ?? deviceId}
            sensors={deviceActiveSensors}
            interval={interval}
            startDate={startDate}
            endDate={endDate}
            refreshKey={refreshKey}
            enabled={!rangeError}
          />
          <div className="analytics-grid">
            {visibleSensors.map((item) => (
              <SensorChartCard
                key={item.code}
                sensor={item}
                deviceId={deviceId}
                interval={interval}
                startDate={startDate}
                endDate={endDate}
                refreshKey={refreshKey}
                enabled={!rangeError}
              />
            ))}
          </div>
        </>
      )}
    </main>
  )
}
