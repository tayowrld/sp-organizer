export const themeStorageKey = 'sp-theme'
export const themeChangeEvent = 'sp-theme-change'

export const themeColors = { light: '#f7f3ef', dark: '#0e1013' }

export const themeBootstrap = `(() => {
  const key = '${themeStorageKey}'
  const change = '${themeChangeEvent}'
  const colors = ${JSON.stringify(themeColors)}
  let override
  const apply = value => {
    const theme = value === 'light' || value === 'dark' ? value : 'system'
    document.documentElement.dataset.theme = theme
    override?.remove()
    if (theme === 'system') return
    override = document.createElement('meta')
    override.name = 'theme-color'
    override.content = colors[theme]
    document.head.prepend(override)
  }
  const read = () => {
    try { return localStorage.getItem(key) } catch { return null }
  }
  apply(read())
  window.addEventListener(change, event => apply(event.detail))
  window.addEventListener('storage', event => {
    if (event.key === key || event.key === null) window.dispatchEvent(new CustomEvent(change, { detail: read() }))
  })
})()`
