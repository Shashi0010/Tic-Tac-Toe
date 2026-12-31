import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './index.css'
import { Boundary } from './monitoring/Boundary'
import { installErrorReporting } from './monitoring/diagnostics'

installErrorReporting()

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <Boundary>
      <App />
    </Boundary>
  </React.StrictMode>,
)
