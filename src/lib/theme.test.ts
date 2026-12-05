import { describe, expect, it } from 'vitest'
import html from '../../index.html?raw'
import script from '../../public/theme.js?raw'
import { THEMES, THEME_COLORS, THEME_KEY, parseTheme } from './theme'

describe('parseTheme', () => {
  it.each(['light', 'dark'] as const)('keeps %j', (theme) => {
    expect(parseTheme(theme)).toBe(theme)
  })

  it.each([null, undefined, '', 'auto', 'Dark', 'blue', 1, {}])('treats %j as auto', (value) => {
    expect(parseTheme(value)).toBe('auto')
  })

  it('offers auto first', () => {
    expect(THEMES).toEqual(['auto', 'light', 'dark'])
  })
})

describe('public/theme.js, which runs before the page draws', () => {
  it('reads the same storage key and values as the switch', () => {
    expect(script.includes(`localStorage.getItem('${THEME_KEY}')`)).toBe(true)
    expect(script.includes("theme === 'light' || theme === 'dark'")).toBe(true)
  })

  it('is loaded in the head, before the page body', () => {
    const tag = html.indexOf('<script src="/theme.js"></script>')
    expect(tag > 0 && tag < html.indexOf('</head>')).toBe(true)
  })

  it('uses the same browser bar colours as the page', () => {
    expect(html.includes(`content="${THEME_COLORS.light}" media="(prefers-color-scheme: light)"`)).toBe(true)
    expect(html.includes(`content="${THEME_COLORS.dark}" media="(prefers-color-scheme: dark)"`)).toBe(true)
  })
})