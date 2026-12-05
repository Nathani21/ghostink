// Applies a saved light/dark choice before the page draws, so it never flashes the
// other theme. A plain script because the CSP allows no inline scripts.
// THEME_KEY and the values must match src/lib/theme.ts (theme.test.ts checks).
;(function () {
  try {
    var theme = localStorage.getItem('ghostink-theme')
    if (theme === 'light' || theme === 'dark') {
      document.documentElement.dataset.theme = theme
    }
  } catch (error) {
    // Storage blocked: follow the system setting
  }
})()