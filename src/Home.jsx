import { useEffect, useState } from 'react';

const ago = t => { const s = (Date.now() - t) / 1000; if (s < 60) return 'just now'; if (s < 3600) return `${Math.floor(s / 60)} min ago`; if (s < 86400) return `${Math.floor(s / 3600)} h ago`; return new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }); };

export default function Home({ theme, setTheme }) {
  const [boards, setBoards] = useState(null);
  const load = () => fetch('/api/boards').then(r => r.json()).then(setBoards);
  useEffect(() => { load(); }, []);
  const create = async () => { const b = await (await fetch('/api/boards', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).json(); location.hash = `#/b/${b.id}`; };
  const archive = async (e, b) => { e.preventDefault(); e.stopPropagation(); await fetch(`/api/boards/${b.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ archived: true }) }); load(); };
  return (
    <div className="home">
      <header>
        <div className="brand">
          <svg width="30" height="30" viewBox="0 0 64 64"><path d="M14 46c8-2 14-12 20-22s10-12 16-10" fill="none" stroke="var(--you)" strokeWidth="5" strokeLinecap="round" /><path d="M44 12l3 7 7 3-7 3-3 7-3-7-7-3 7-3z" fill="var(--agent)" /></svg>
          <span>Dinopad</span>
        </div>
        <button className="m-chip m-icon" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>{theme === 'dark' ? <svg width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="3" fill="none" stroke="currentColor" strokeWidth="1.5" /><path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M3.4 12.6l1.1-1.1M11.5 4.5l1.1-1.1" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg> : <svg width="16" height="16" viewBox="0 0 16 16"><path d="M13.5 9.6A5.8 5.8 0 0 1 6.4 2.5a5.8 5.8 0 1 0 7.1 7.1z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" /></svg>}</button>
      </header>
      <h1>Two pens, <em>one sheet of paper.</em></h1>
      <p className="lede">Write anywhere. dino comes over, sketches with you, and you circle what you like.</p>
      <div className="grid">
        <button className="card new" onClick={create}>
          <div className="thumb"><span>+</span></div>
          <div className="meta"><b>New board</b><small>start with a blank page</small></div>
        </button>
        {(boards || []).map(b => (
          <a key={b.id} className="card" href={`#/b/${b.id}`}>
            <div className="thumb">{b.thumb ? <img src={b.thumb} alt="" /> : <span className="blank">empty</span>}</div>
            <div className="meta"><b>{b.name}</b><small>{ago(b.updated)}</small></div>
            <button className="archive" title="Archive" onClick={e => archive(e, b)}>×</button>
          </a>
        ))}
      </div>
    </div>
  );
}
