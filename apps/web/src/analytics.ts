import type { Socket } from 'socket.io-client'

const key = 'ttt-analytics'
export const available =
  import.meta.env.VITE_PRODUCT_ANALYTICS_ENABLED === '1' &&
  !navigator.doNotTrack?.startsWith('1') &&
  !Reflect.get(navigator, 'globalPrivacyControl')
const random = () => crypto.randomUUID().replaceAll('-', '')
export function preference() {
  try {
    const value = available && localStorage.getItem(key)
    return value && /^[a-f0-9]{32}$/.test(value) ? value : ''
  } catch {
    return ''
  }
}
const change = 'ttt-analytics-change'
export function choose(enabled: boolean) {
  try {
    if (enabled && available) localStorage.setItem(key, random())
    else localStorage.removeItem(key)
  } catch {
    return false
  }
  window.dispatchEvent(new Event(change))
  return true
}

let current: Socket | undefined
let visit = ''
let owner = ''
export function signal(
  event:
    | 'invite_shared'
    | 'invite_link_copied'
    | 'invite_code_copied'
    | 'resume_selected'
    | 'leave_selected',
) {
  if (current?.connected && owner && preference() === owner)
    current.emit('analytics_signal', event)
}

export function attach(
  socket: Socket,
  invited: boolean,
  update: (enabled: boolean) => void,
) {
  if (!available) return () => {}
  current = socket
  function refresh() {
    const browser = preference()
    update(!!browser)
    if (!browser) {
      if (owner && socket.connected) socket.emit('analytics_identity', null)
      owner = ''
      return
    }
    if (!socket.connected) return
    const first = browser !== owner
    if (first) visit = random()
    owner = browser
    socket.emit('analytics_identity', {
      browser,
      visit,
      device: innerWidth < 768 ? 'mobile' : 'desktop',
    })
    if (first) {
      socket.emit('analytics_signal', 'app_visited')
      if (invited) socket.emit('analytics_signal', 'invite_opened')
    }
  }
  socket.on('connect', refresh)
  window.addEventListener(change, refresh)
  window.addEventListener('storage', refresh)
  return () => {
    current = undefined
    socket.off('connect', refresh)
    window.removeEventListener(change, refresh)
    window.removeEventListener('storage', refresh)
  }
}
