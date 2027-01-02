import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'

import "./styles/industrial-ide.css";import App from './App.tsx'

if (typeof window !== "undefined" && !window.localStorage.getItem("ma_ide_wb_v3")) {
  window.localStorage.setItem("ma_ide_wb_v3", "1");
  window.localStorage.setItem("ma-theme", "light");
  document.documentElement.setAttribute("data-theme", "light");
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
