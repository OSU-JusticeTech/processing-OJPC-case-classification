import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.jsx'
import { startApplication } from './pages/auth/bootstrap.js'
import './styles/index.css'

startApplication(() => {
  ReactDOM.createRoot(document.getElementById('root')).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  )
})
