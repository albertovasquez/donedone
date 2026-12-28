import type { Row } from './ship'

/** Read on a light and on a dark app: an Svg cannot name a theme color. */
export const INK = { success: '#2ea043', warning: '#d9912b', inactive: '#8b8b8b' }
/** The filled buttons, the same on a light and on a dark app, as their icons have to be. */
export const FILL = { look: { back: '#b4532f', lit: '#9c4526' }, tick: { back: '#1f7a37', lit: '#18632c' }, ink: '#ffffff' }
export type Tone = keyof typeof INK
export const TONE: Record<Row['kind'], Tone> = { safe: 'success', open: 'warning', unsure: 'inactive', none: 'inactive' }

/** Line drawings in a 24 by 24 box. */
const LINES = {
  commit: '<circle cx="12" cy="12" r="4"/><path d="M2.5 12H8M16 12h5.5"/>',
  push: '<path d="M12 20V5M5.5 11.5L12 5l6.5 6.5"/>',
  merge: '<circle cx="6" cy="5.5" r="2.8"/><circle cx="18" cy="18" r="2.8"/><path d="M6 8.3V21M6 8.5c0 6 3.5 9.5 9.2 9.5"/>',
  phone: '<rect x="6.5" y="2.5" width="11" height="19" rx="2.5"/><path d="M11 18h2"/>',
  running: '<path d="M2.5 12H7l3-8 4.5 16 3-8h4"/>',
  clean: '<path d="M20 4l-7.5 7.5M8.5 9.5l6 6M8.5 9.5C7.5 13 5.5 15 3 16l5 5c4-.5 6-2.5 6.5-5.5"/>',
  stash: '<rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v11h14V9M10 13h4"/>',
  lost: '<path d="M12 3.5L22 20.5H2zM12 10v4.5M12 17.5v.1"/>',
  you: '<circle cx="12" cy="8" r="4.2"/><path d="M4 21c.6-4.6 3.6-7 8-7s7.4 2.4 8 7"/>',
  look: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L21 21"/>',
  ticket: '<path d="M3 6h18v4a2 2 0 0 0 0 4v4H3v-4a2 2 0 0 0 0-4zM14.5 6v12"/>',
  tick: '<path d="M4.5 12.5l5 5L19.5 7"/>',
  seen: '<path d="M2 12c2.5-4.5 6-6.5 10-6.5S19.5 7.5 22 12c-2.5 4.5-6 6.5-10 6.5S4.5 16.5 2 12z"/><circle cx="12" cy="12" r="2.8"/>',
}
export type IconName = keyof typeof LINES

const svg = (width: number, height: number, inside: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${inside}</svg>`
const line = (name: IconName, color: string, x: number, y: number, size: number) =>
  `<g transform="translate(${x} ${y}) scale(${size / 24})" fill="none" stroke="${color}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${LINES[name]}</g>`

export const icon = (name: IconName, tone: Tone | 'onFill') => svg(16, 16, line(name, tone === 'onFill' ? FILL.ink : INK[tone], 0, 0, 16))

const MARK: Record<Exclude<Row['kind'], 'none'>, string> = {
  safe: '<path d="M11 18.5l5 5 9.5-10.5"/>',
  open: '<path d="M18 9.5v10"/><path d="M18 26v.1"/>',
  unsure: '<path d="M14 14.4a4 4 0 1 1 5.8 3.5c-1.2.7-1.8 1.4-1.8 2.8"/><path d="M18 26v.1"/>',
}
/** The answer in one shape: a tick, an exclamation mark, a question mark, or a ring that turns while Claude works. */
export function badge(kind: Row['kind']): string {
  const ink = INK[TONE[kind]]
  const inside = kind === 'none'
    ? `<style>@media (prefers-reduced-motion: no-preference){g{animation:t 1.4s linear infinite;transform-origin:18px 18px}}@keyframes t{to{transform:rotate(360deg)}}</style><circle cx="18" cy="18" r="14" fill="none" stroke="${ink}" stroke-opacity=".3" stroke-width="4"/><g><path d="M18 4a14 14 0 0 1 14 14" fill="none" stroke="${ink}" stroke-width="4" stroke-linecap="round"/></g>`
    : `<circle cx="18" cy="18" r="18" fill="${ink}"/><g fill="none" stroke="#fff" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round">${MARK[kind]}</g>`
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36">${inside}</svg>`
}

export type Step = { name: string; icon: IconName; left: number; state: 'done' | 'stuck' | 'ahead' }
export const TINT: Record<Step['state'], Tone> = { done: 'success', stuck: 'warning', ahead: 'inactive' }
