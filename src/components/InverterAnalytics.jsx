import { useState } from 'react'
import DilmahDustPowerLossCard from './DilmahDustPowerLossCard'
import DilmahDustTrendAnalysisCard from './DilmahDustTrendAnalysisCard'
import DeviceSensorOverlapCard from './DeviceSensorOverlapCard'
import ComparisonPanel from './ComparisonPanel'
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
  const [sensorSelection, setSensorSelection] = useState(ALL_SENSORS)
  const [interval, setInterval] = useState('auto')
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [refreshKey, setRefreshKey] = useState(0)
  const [comparison, setComparison] = useState(null)
  const [comparisonPanelOpen, setComparisonPanelOpen] = useState(false)

  const { status, devices, error } = useDevices(refreshKey)
  // Default to the first device that has full multi-sensor telemetry (e.g. NUC_* or SAL26MO0002)
  const defaultDevice = devices.find((d) => d.id === 'SAL26MO0002') ?? devices[0]
  const deviceId = devices.some((device) => device.id === selectedDeviceId) ? selectedDeviceId : (defaultDevice?.id ?? '')
  const { sensors: availableSensors } = useDeviceSensors(deviceId, refreshKey)
  const rangeError = validateRange(startDate, endDate)
  const deviceActiveSensors = availableSensors.filter((item) => item.hasDataForDevice !== false)
  const allSensorsSelected = sensorSelection === ALL_SENSORS
  const selectedSensorCodes = allSensorsSelected
    ? deviceActiveSensors.map((item) => item.code)
    : sensorSelection.filter((code) => deviceActiveSensors.some((item) => item.code === code))
  const visibleSensors = deviceActiveSensors.filter((item) => selectedSensorCodes.includes(item.code))

  return (
    <main className="analytics">
      <h1>Inverter Analytics</h1>
      <p className="analytics__subtitle">Historical AC voltage, current, power and power status from MongoDB.</p>

      <DilmahDustPowerLossCard />

      <DilmahDustTrendAnalysisCard />

      <DeviceSensorOverlapCard
        devices={devices}
        devicesStatus={status}
        devicesError={error}
        refreshKey={refreshKey}
      />

      <Filters
        devices={devices}
        deviceId={deviceId}
        onDeviceChange={(nextDeviceId) => {
          setSelectedDeviceId(nextDeviceId)
          setSensorSelection(ALL_SENSORS)
          if (comparison?.deviceId === nextDeviceId) setComparison(null)
        }}
        sensors={availableSensors}
        selectedSensorCodes={selectedSensorCodes}
        allSensorsSelected={allSensorsSelected}
        onSensorChange={(code, checked) => {
          const current = allSensorsSelected ? deviceActiveSensors.map((item) => item.code) : selectedSensorCodes
          const next = checked ? [...current, code] : current.filter((item) => item !== code)
          setSensorSelection(next.length === deviceActiveSensors.length ? ALL_SENSORS : next)
        }}
        onSelectAllSensors={() => setSensorSelection(ALL_SENSORS)}
        onClearSensors={() => setSensorSelection([])}
        interval={interval}
        onIntervalChange={setInterval}
        startDate={startDate}
        endDate={endDate}
        onStartDateChange={setStartDate}
        onEndDateChange={setEndDate}
        rangeError={rangeError}
        onRefresh={() => setRefreshKey((key) => key + 1)}
        onAddComparison={() => setComparisonPanelOpen(true)}
        hasComparison={Boolean(comparison)}
        disabled={status === 'loading'}
      />

      {comparison && !comparisonPanelOpen && (
        <p className="comparison-summary">
          Comparing {devices.find((device) => device.id === comparison.deviceId)?.name ?? comparison.deviceId}
          {' · '}{comparison.sensorCodes?.length ?? (comparison.sensorCode ? 1 : 0)} comparison sensor(s)
          <button type="button" onClick={() => setComparisonPanelOpen(true)}>Edit</button>
        </p>
      )}
      {comparisonPanelOpen && deviceId && (
        <ComparisonPanel
          devices={devices}
          primaryDeviceId={deviceId}
          comparison={comparison}
          startDate={startDate}
          endDate={endDate}
          refreshKey={refreshKey}
          onApply={(nextComparison) => {
            setComparison(nextComparison)
            setComparisonPanelOpen(false)
          }}
          onRemove={() => {
            setComparison(null)
            setComparisonPanelOpen(false)
          }}
          onClose={() => setComparisonPanelOpen(false)}
        />
      )}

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
            comparison={comparison}
            selectedSensorCodes={selectedSensorCodes}
            allSensorsSelected={allSensorsSelected}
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
