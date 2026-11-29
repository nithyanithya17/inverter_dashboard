import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import InverterAnalytics from './components/InverterAnalytics.jsx'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <InverterAnalytics />
  </StrictMode>,
)
