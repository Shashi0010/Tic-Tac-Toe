import { report } from './monitoring/diagnostics'

export type Seat = { token: string; code: string }
const prefix = 'ttt-seat-'
const last = 'ttt-last'
const day = 86400000
const valid = /^[A-Z2-9]{6}$/
function keys() {
  return Object.keys(localStorage).filter((k) => k.startsWith(prefix))
}
function parse(code: string) {
  const raw = localStorage.getItem(prefix + code)
  if (!raw || !valid.test(code)) return null
  try {
    const s = JSON.parse(raw)
    if (
      s?.code === code &&
      typeof s.token === 'string' &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        s.token,
      )
    )
      return {
        code,
        token: s.token as string,
        updated: Number.isSafeInteger(s.updated) ? Number(s.updated) : null,
        legacy: 'name' in s,
      }
  } catch {
    /* Invalid JSON is not a usable credential. */
  }
  return null
}

export function pruneSeats() {
  try {
    const now = Date.now()
    for (const k of keys()) {
      const s = parse(k.slice(prefix.length))
      if (!s || (s.updated !== null && now - s.updated > 7 * day))
        localStorage.removeItem(k)
      else if (s.legacy || s.updated === null || s.updated > now)
        localStorage.setItem(
          k,
          JSON.stringify({
            code: s.code,
            token: s.token,
            updated: Math.min(now, s.updated ?? now),
          }),
        )
    }
    const id = localStorage.getItem(last)
    if (id !== null && !parse(id)) localStorage.removeItem(last)
  } catch {
    report({ kind: 'storage_failure' })
  }
}
export function read(code?: string): Seat | null {
  try {
    const s = parse(code || localStorage.getItem(last) || '')
    return s ? { code: s.code, token: s.token } : null
  } catch {
    report({ kind: 'storage_failure' })
    return null
  }
}
export function save(s: Seat, fresh: boolean, resumed = false) {
  try {
    // Background sync must never recreate credentials cleared by another tab.
    const old = parse(s.code)
    if (!fresh && old?.token !== s.token) return false
    if (
      fresh ||
      resumed ||
      !old?.updated ||
      Date.now() - old.updated >= day / 24
    )
      localStorage.setItem(
        prefix + s.code,
        JSON.stringify({ code: s.code, token: s.token, updated: Date.now() }),
      )
    if (fresh || resumed) localStorage.setItem(last, s.code)
    return true
  } catch {
    report({ kind: 'storage_failure' })
    return false
  }
}
export function forget(s: Seat) {
  try {
    if (parse(s.code)?.token !== s.token) return
    localStorage.removeItem(prefix + s.code)
    if (localStorage.getItem(last) === s.code) localStorage.removeItem(last)
  } catch {
    report({ kind: 'storage_failure' })
  }
}
export function clearSeats() {
  try {
    for (const k of keys()) localStorage.removeItem(k)
    localStorage.removeItem(last)
    window.dispatchEvent(new Event('ttt-cleared'))
    return true
  } catch {
    report({ kind: 'storage_failure' })
    return false
  }
}
