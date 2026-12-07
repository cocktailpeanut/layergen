// Applies the saved light/dark choice, or the system setting, before the page paints.
// A separate file because the studio's Content-Security-Policy blocks inline scripts.
;(() => {
  const key = "layergen.theme"
  const media = matchMedia("(prefers-color-scheme: dark)")
  const saved = () => {
    try {
      const value = localStorage.getItem(key)
      return value === "light" || value === "dark" ? value : null
    } catch {
      return null
    }
  }
  const apply = (theme) => {
    document.documentElement.dataset.theme = theme
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "dark" ? "#1c1c1a" : "#f8f7f3")
    window.dispatchEvent(new CustomEvent("layergen-theme", { detail: theme }))
  }
  window.layergenTheme = {
    get: () => document.documentElement.dataset.theme,
    set(theme) {
      try {
        localStorage.setItem(key, theme)
      } catch {}
      apply(theme)
    },
  }
  apply(saved() || (media.matches ? "dark" : "light"))
  // Follow the system until the user picks a theme in the studio.
  media.addEventListener("change", (e) => {
    if (!saved()) apply(e.matches ? "dark" : "light")
  })
})()
