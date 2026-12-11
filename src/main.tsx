import { createRoot } from 'react-dom/client'
import { App } from './App'
import './styles.css'

// No StrictMode: its dev double-mount re-creates the `group:<id>` channel before
// realtime-js finishes removing the first one, and `channel()` returns the dying one.
createRoot(document.getElementById('root')!).render(<App />)
