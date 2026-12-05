/**
 * The light/dark switch. "auto" follows the system setting; "light" and "dark"
 * override it and are remembered in localStorage under THEME_KEY.
 *
 * `public/theme.js` applies a saved theme before the page draws (a plain script,
 * since the CSP allows no inline scripts). It repeats THEME_KEY and the two values,
 * so a test checks the two files agree.
 */

export type Theme = 'auto' | 'light' | 'dark'

export const THEMES: readonly Theme[] = ['auto', 'light', 'dark']

export const THEME_KEY = 'ghostink-theme'

/** The browser bar colour for each theme (the page background, `--paper`). */
export const THEME_COLORS = { light: '#f3f2f8', dark: '#17132b' } as const

/** A saved value back to a theme. Anything unknown (missing, old, edited) is "auto". */
export function parseTheme(value: unknown): Theme {
  return value === 'light' || value === 'dark' ? value : 'auto'
}