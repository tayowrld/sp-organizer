'use client'

import { useSyncExternalStore } from 'react'
import { themeChangeEvent, themeStorageKey } from './theme'

const choices = { system: 'Системная', light: 'Светлая', dark: 'Тёмная' }

function subscribe(callback: () => void) {
  window.addEventListener(themeChangeEvent, callback)
  return () => window.removeEventListener(themeChangeEvent, callback)
}

function selectTheme(value: string) {
  try { localStorage.setItem(themeStorageKey, value) } catch {}
  window.dispatchEvent(new CustomEvent(themeChangeEvent, { detail: value }))
}

export default function ThemeSettings() {
  const theme = useSyncExternalStore(subscribe, () => document.documentElement.dataset.theme ?? 'system', () => 'system')

  return <section className='content-card'>
    <h2 id='theme-heading'>Тема</h2>
    <div className='segmented-control theme-settings' role='group' aria-labelledby='theme-heading'>
      {Object.entries(choices).map(([value, label]) => <button key={value} type='button' aria-pressed={theme === value} onClick={() => selectTheme(value)}>{label}</button>)}
    </div>
  </section>
}
