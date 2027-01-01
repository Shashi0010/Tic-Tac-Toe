import { useEffect, useState } from 'react'
import { Moon, Sun } from 'lucide-react'

const key = 'ttt-theme'
const system = window.matchMedia('(prefers-color-scheme: dark)')
function preferred() {
  try {
    const choice = localStorage.getItem(key)
    if (choice === 'dark' || choice === 'light') return choice
  } catch {
    /* Private browsing can block storage. */
  }
  return system.matches ? 'dark' : 'light'
}
function apply(theme: string) {
  document.documentElement.dataset.theme = theme
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', theme === 'dark' ? '#10241f' : '#faf8ef')
}
apply(preferred())

export function ThemeSwitch() {
  const [dark, setDark] = useState(
    () => document.documentElement.dataset.theme === 'dark',
  )
  useEffect(() => {
    const sync = () => {
      const choice = preferred()
      apply(choice)
      setDark(choice === 'dark')
    }
    const onStorage = (e: StorageEvent) => {
      if (!e.key || e.key === key) sync()
    }
    system.addEventListener('change', sync)
    window.addEventListener('storage', onStorage)
    return () => {
      system.removeEventListener('change', sync)
      window.removeEventListener('storage', onStorage)
    }
  }, [])
  function toggle() {
    const next = dark ? 'light' : 'dark'
    try {
      localStorage.setItem(key, next)
    } catch {
      /* Still switch for this page. */
    }
    apply(next)
    setDark(!dark)
  }
  return (
    <button
      className="theme-switch"
      role="switch"
      aria-checked={dark}
      aria-label="Dark mode"
      title={dark ? 'Switch to light mode' : 'Switch to dark mode'}
      onClick={toggle}
    >
      <Sun size={19} aria-hidden="true" />
      <Moon size={18} aria-hidden="true" />
    </button>
  )
}
