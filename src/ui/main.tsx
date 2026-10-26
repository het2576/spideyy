import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource/pixelify-sans/500.css'
import '@fontsource/pixelify-sans/700.css'
import './styles/app.css'
import { PanelApp } from './panel/PanelApp'
import { PetApp } from './pet/PetApp'

// One bundle, two windows, picked by the URL hash: #pet (the overlay) and #panel.
const route = window.location.hash.replace(/^#/, '') || 'pet'
document.documentElement.dataset.window = route

const container = document.getElementById('root')
if (!container) throw new Error('Root container #root not found')

createRoot(container).render(<StrictMode>{route === 'panel' ? <PanelApp /> : <PetApp />}</StrictMode>)
