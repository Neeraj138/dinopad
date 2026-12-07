// Tiny observable stores for UI state that lives outside tldraw.
import { useSyncExternalStore } from 'react';

export function createStore(initial) {
  let state = initial;
  const subs = new Set();
  return {
    get: () => state,
    set: patch => { state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) }; subs.forEach(f => f()); },
    subscribe: f => { subs.add(f); return () => subs.delete(f); },
  };
}
export const useStore = s => useSyncExternalStore(s.subscribe, s.get);

// dino's presence on the board.
export const presence = createStore({ visible: false, x: 0, y: 0, state: 'idle', label: '', bubble: null, running: false, model: '' });
// UI: following, region veil, lasso path, composer, new-work pill, toasts.
export const ui = createStore({ follow: true, veil: null, lasso: null, composer: null, fresh: [], toast: null, pending: 0, pulses: [], preview: [] });

export function toast(text, ms = 3500) {
  const t = Date.now();
  ui.set({ toast: { text, t } });
  setTimeout(() => { if (ui.get().toast?.t === t) ui.set({ toast: null }); }, ms);
}

// A brief ring on shapes dino is looking at, changing or answering.
export function pulse(ids, kind = 'look') {
  const t = Date.now() + Math.random();
  const add = [...new Set(ids)].filter(Boolean).map(id => ({ id: String(id).startsWith('shape:') ? id : `shape:${id}`, kind, t }));
  if (!add.length) return;
  ui.set(s => ({ pulses: [...s.pulses.filter(p => !add.some(a => a.id === p.id)), ...add] }));
  setTimeout(() => ui.set(s => ({ pulses: s.pulses.filter(p => p.t !== t) })), 1600);
}
