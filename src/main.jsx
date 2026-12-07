import { createRoot } from 'react-dom/client';
import { useEffect, useState } from 'react';
import 'tldraw/tldraw.css';
import { getDefaultCdnBaseUrl } from 'tldraw';
import './styles.css';
import Home from './Home.jsx';
import Board from './Board.jsx';

const route = () => { const m = location.hash.match(/^#\/b\/([a-z0-9-]+)/); return m ? { board: m[1] } : { home: true }; };

// The canvas loads tldraw's fonts itself; the app's own UI (home, cards, notes) uses the same files.
const FONT_FILES = { tldraw_draw: ['Shantell_Sans-Informal_Regular', 'Shantell_Sans-Informal_Bold'], tldraw_sans: ['IBMPlexSans-Medium', 'IBMPlexSans-Bold'], tldraw_serif: ['IBMPlexSerif-Medium', 'IBMPlexSerif-Bold'], tldraw_mono: ['IBMPlexMono-Medium', 'IBMPlexMono-Bold'] };
for (const [family, [regular, bold]] of Object.entries(FONT_FILES)) {
  for (const [file, weight] of [[regular, '400'], [bold, '700']]) {
    const face = new FontFace(family, `url(${getDefaultCdnBaseUrl()}/fonts/${file}.woff2)`, { weight, style: 'normal' });
    document.fonts.add(face); face.load().catch(() => {});
  }
}

function App() {
  const [r, setR] = useState(route());
  const [theme, setTheme] = useState(() => localStorage.getItem('dinopad-theme') || 'light');
  useEffect(() => { const f = () => setR(route()); addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, []);
  useEffect(() => { localStorage.setItem('dinopad-theme', theme); document.documentElement.dataset.theme = theme; }, [theme]);
  return r.board ? <Board key={r.board} id={r.board} theme={theme} setTheme={setTheme} /> : <Home theme={theme} setTheme={setTheme} />;
}
createRoot(document.getElementById('root')).render(<App />);
