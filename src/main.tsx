import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css'
import { ToastProvider } from '@knk1313/plain-ui/components'
import App from './App.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ToastProvider>
      <App />
    </ToastProvider>
  </StrictMode>,
)
