import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Excalidraw } from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';
import '@fontsource/instrument-serif';
import '@fontsource-variable/josefin-sans';
import { Slides } from './slides';
import './style.css';

function App() {
  const [assistantOpen, setAssistantOpen] = useState(false);
  return <main aria-label="Lectura student workspace">
    <div className="board" aria-label="Whiteboard">
      <Excalidraw initialData={{ appState: { gridSize: 20, gridStep: 5, gridModeEnabled: true } }} />
    </div>
    <Slides />
    {assistantOpen ? <aside className="assistant" aria-labelledby="assistant-title">
      <header><h1 id="assistant-title">Lectura assistant</h1><button type="button" aria-label="Close assistant" onClick={() => setAssistantOpen(false)}>×</button></header>
      <p>The whiteboard stays in place while you work. Pi is installed on the server, but a model hasn’t been connected yet.</p>
    </aside> : <button className="ask" type="button" onClick={() => setAssistantOpen(true)}>Ask AI</button>}
  </main>;
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
