// Dinopad's look: tldraw's own fonts, soft ink colours, pink reserved for the human.
import { DEFAULT_THEME } from 'tldraw';

const L = DEFAULT_THEME.colors.light;
const D = DEFAULT_THEME.colors.dark;

const tint = (base, over) => ({ ...base, ...over });

const pinkLight = tint(L.red, { solid: '#d6336c', fill: '#d6336c', linedFill: '#e64980', semi: '#ffdeeb', pattern: '#f06595', noteFill: '#fcc2d7', frameStroke: '#e64980', frameHeadingStroke: '#e64980', highlightSrgb: '#ff8cc6', highlightP3: 'color(display-p3 1 0.55 0.78)' });
const pinkDark = tint(D.red, { solid: '#f06595', fill: '#f06595', linedFill: '#e64980', semi: '#3d2530', pattern: '#c2255c', noteFill: '#7a2048', frameStroke: '#c2255c', frameHeadingStroke: '#c2255c', highlightSrgb: '#ff5fa8', highlightP3: 'color(display-p3 0.95 0.4 0.68)' });

export const DINOPAD_THEME = {
  ...DEFAULT_THEME,
  id: 'default',
  colors: {
    light: {
      ...L,
      background: '#fbfaf7', negativeSpace: '#fbfaf7', text: '#1e1e1e',
      selectionStroke: '#6965db', selectionFill: 'rgba(105,101,219,0.14)',
      black: tint(L.black, { solid: '#1e1e1e', fill: '#1e1e1e' }),
      violet: tint(L.violet, { solid: '#7048e8', fill: '#7048e8', semi: '#e5dbff', pattern: '#9775fa', linedFill: '#845ef7' }),
      'light-violet': tint(L['light-violet'], { solid: '#9775fa', fill: '#9775fa', semi: '#f3f0ff' }),
      blue: tint(L.blue, { solid: '#1971c2', fill: '#1971c2', semi: '#d0ebff' }),
      green: tint(L.green, { solid: '#2f9e44', fill: '#2f9e44', semi: '#d3f9d8' }),
      orange: tint(L.orange, { solid: '#f08c00', fill: '#f08c00', semi: '#fff3bf' }),
      yellow: tint(L.yellow, { solid: '#f59f00', fill: '#fab005', semi: '#fff3bf' }),
      red: tint(L.red, { solid: '#e03131', fill: '#e03131', semi: '#ffe3e3' }),
      grey: tint(L.grey, { solid: '#868e96', fill: '#868e96', semi: '#f1f3f5' }),
      pink: pinkLight,
    },
    dark: {
      ...D,
      background: '#121212', negativeSpace: '#121212',
      selectionStroke: '#a5a1ff', selectionFill: 'rgba(165,161,255,0.16)',
      violet: tint(D.violet, { solid: '#9775fa', fill: '#9775fa', semi: '#2b2540' }),
      'light-violet': tint(D['light-violet'], { solid: '#b197fc', fill: '#b197fc', semi: '#262236' }),
      pink: pinkDark,
    },
  },
};
